package com.urbeat.nativeprint;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import static java.util.Collections.singletonList;

/**
 * The screen's half of the Android print agent: pair, unpair, start, stop, and watch.
 *
 * <p>The printing itself happens in {@link PrintAgentService}, out of reach of this class — the
 * service keeps running after the WebView is destroyed, and the whole point of the agent is that the
 * dashboard can be closed. So this plugin never owns state: it writes the pairing, starts and stops
 * the service, and relays what {@link PrintAgentState} reports.
 */
@CapacitorPlugin(
    name = "PrintAgent",
    permissions = {
        @Permission(alias = PrintAgentPlugin.ALIAS_NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = PrintAgentPlugin.ALIAS_BLUETOOTH, strings = { Manifest.permission.BLUETOOTH_CONNECT })
    }
)
public class PrintAgentPlugin extends Plugin implements PrintAgentState.Listener {

    static final String ALIAS_NOTIFICATIONS = "notifications";
    static final String ALIAS_BLUETOOTH = "bluetooth";

    /**
     * Android 13 is where the notification the foreground service shows became something the user
     * has to allow. Below it the permission is install-time and asking would be a no-op error.
     */
    private static final int NOTIFICATION_PERMISSION_SDK = Build.VERSION_CODES.TIRAMISU;

    /**
     * Android 12 is where {@code BLUETOOTH_CONNECT} became a runtime permission. Below it the app
     * holds the install-time {@code BLUETOOTH} permission and there is nothing to ask for. Only
     * CONNECT is needed: the agent connects to a MAC the seller typed, so it never scans.
     */
    private static final int BLUETOOTH_PERMISSION_SDK = Build.VERSION_CODES.S;

    private PrintAgentTokenStore store;

    @Override
    public void load() {
        store = new PrintAgentTokenStore(getContext());
        // The Bluetooth transport needs an app context to reach the adapter; handing it over here,
        // while the WebView is alive, means the background service never has to ask for one.
        EscPosBluetoothSender.installAppContext(getContext());
        PrintAgentState.addListener(this);
    }

    @Override
    protected void handleOnDestroy() {
        // The bridge is going away; the service is not. Dropping the listener is what keeps a dead
        // WebView from being called into on the next status change.
        PrintAgentState.removeListener(this);
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------------------------------------
    // Pairing

    /**
     * Exchanges the six-character code from the dashboard for a device token.
     *
     * <p>Runs off the main thread: it is one HTTPS round trip, and a resolved pair has to reach the
     * keystore before the screen believes it.
     */
    @PluginMethod
    public void pair(PluginCall call) {
        String code = call.getString("code", "").trim().toUpperCase();
        String apiBaseUrl = trimToEmpty(call.getString("apiBaseUrl"));

        if (code.length() != 6) {
            call.reject("Informe o codigo de 6 caracteres exibido no painel.", "INVALID_CODE");
            return;
        }

        if (apiBaseUrl.isEmpty()) {
            call.reject("O endereco do servidor nao foi informado.", "NOT_CONFIGURED");
            return;
        }

        String deviceName = PrintAgentDevice.name();
        String appVersion = PrintAgentDevice.versionName(getContext());

        Context context = getContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                PrintAgentApi api = new PrintAgentApi();
                PrintAgentApi.Response response;
                try {
                    response = api.pair(
                        apiBaseUrl,
                        new PrintAgentApi.PairRequest(code, deviceName, "android", appVersion));
                } catch (IOException error) {
                    call.reject("Nao foi possivel falar com o servidor. Confira a internet do celular.",
                        "NETWORK");
                    return;
                }

                if (response.isUnauthorized() || response.status == 400) {
                    // The server refuses unknown, expired and already-used codes with the same
                    // message on purpose, so the screen shows exactly that.
                    call.reject(pairingError(response), "INVALID_CODE");
                    return;
                }

                if (!response.isSuccess()) {
                    call.reject("O servidor respondeu " + response.status + ". Tente de novo.",
                        "SERVER_UNAVAILABLE");
                    return;
                }

                JSONObject body = response.json();
                String token = readString(body, "Token", "token");
                String deviceId = readString(body, "DeviceId", "deviceId");
                String storeId = readString(body, "StoreId", "storeId");
                String name = readString(body, "DeviceName", "deviceName");
                // Comes with the pairing so the screen can ask for the Bluetooth grant while the
                // seller is still looking at it; later the agent prints with nobody at the phone.
                String connectionType = readString(body, "ConnectionType", "connectionType");
                if (token.isEmpty()) {
                    call.reject("O servidor nao devolveu o token do aparelho.", "INVALID_RESPONSE");
                    return;
                }

                PrintAgentTokenStore tokenStore = new PrintAgentTokenStore(context);
                if (!tokenStore.save(token, deviceId, storeId, name.isEmpty() ? deviceName : name,
                    apiBaseUrl, connectionType)) {
                    call.reject(
                        "O Android nao deixou guardar a credencial com seguranca neste aparelho.",
                        "TOKEN_UNREADABLE");
                    return;
                }

                PrintAgentState.clearError();
                call.resolve(describeStatus());
            }
        }, "urbeat-print-agent-pair").start();
    }

    /** Forgets the token on this phone. The server side is disconnected from the dashboard. */
    @PluginMethod
    public void unpair(PluginCall call) {
        stopAgentService();
        new PrintAgentTokenStore(getContext()).clear();
        // A different store may be paired next; cursors remembered for this one would only make the
        // agent skip jobs that were never printed.
        new PrintAgentLedger(getContext()).clear();
        // Same reason: the list describes this store's orders, and lines from a previous pairing
        // would be read as if they belonged to the new one.
        new PrintAgentHistoryStore(getContext()).clear();
        PrintAgentState.historyChanged();
        PrintAgentState.clearError();
        call.resolve(describeStatus());
    }

    // ---------------------------------------------------------------------------------------------
    // Lifecycle

    @PluginMethod
    public void startAgent(PluginCall call) {
        String apiBaseUrl = trimToEmpty(call.getString("apiBaseUrl"));
        if (apiBaseUrl.isEmpty()) {
            call.reject("O endereco do servidor nao foi informado.", "NOT_CONFIGURED");
            return;
        }

        PrintAgentTokenStore tokenStore = new PrintAgentTokenStore(getContext());
        if (!tokenStore.isPaired()) {
            call.reject("Este celular ainda nao esta pareado com a loja.", "NOT_PAIRED");
            return;
        }

        tokenStore.saveApiBaseUrl(apiBaseUrl);

        Intent intent = new Intent(getContext(), PrintAgentService.class)
            .setAction(PrintAgentService.ACTION_START)
            .putExtra(PrintAgentService.EXTRA_API_BASE_URL, apiBaseUrl);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
        } catch (RuntimeException error) {
            // Android 12+ refuses a foreground service started from the background. Reaching here
            // means the screen was not in front, which the seller can fix by opening the app.
            call.reject(
                "O Android so deixa iniciar a impressao com o app aberto. Abra o app e tente de novo.",
                "BACKGROUND_START_BLOCKED");
            return;
        }

        PrintAgentState.setRunning(true);
        call.resolve(describeStatus());
    }

    @PluginMethod
    public void stopAgent(PluginCall call) {
        stopAgentService();
        call.resolve(describeStatus());
    }

    /** Everything the screen shows, read from the process rather than from this plugin instance. */
    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(describeStatus());
    }

    // ---------------------------------------------------------------------------------------------
    // History

    /**
     * The tickets this phone printed, newest first — the list the standalone app opens on.
     *
     * <p>Read straight from the preference store instead of the service, so the screen works with
     * the agent stopped, and shows what came out before the last restart.
     */
    @PluginMethod
    public void getHistory(PluginCall call) {
        Integer limit = call.getInt("limit", PrintAgentHistoryStore.DEFAULT_LIMIT);
        Long beforeCursor = call.getLong("beforeCursor", 0L);

        List<JSObject> items = new ArrayList<>();
        for (PrintAgentHistoryStore.Entry entry : new PrintAgentHistoryStore(getContext())
            .page(limit == null ? 0 : limit, beforeCursor == null ? 0L : beforeCursor)) {
            JSObject item = new JSObject();
            // Cursors of the same job never repeat; the screen pages with the oldest it holds.
            item.put("cursor", entry.cursor);
            item.put("orderCode", entry.orderCode);
            item.put("outcome", entry.outcome);
            item.put("message", entry.message);
            item.put("timestampUtc", PrintAgentTimestamps.toIsoUtc(entry.timestampMillis));
            items.add(item);
        }

        JSObject result = new JSObject();
        result.put("items", new JSArray(items));
        call.resolve(result);
    }

    // ---------------------------------------------------------------------------------------------
    // Notification permission

    /** Reports the current grant without showing a dialog. */
    @PluginMethod
    public void checkNotificationPermission(PluginCall call) {
        call.resolve(describeNotifications());
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < NOTIFICATION_PERMISSION_SDK) {
            // Install-time on older versions, so there is nothing to ask.
            call.resolve(describeNotifications());
            return;
        }

        if (getPermissionState(ALIAS_NOTIFICATIONS) == PermissionState.GRANTED) {
            call.resolve(describeNotifications());
            return;
        }

        requestPermissionForAlias(ALIAS_NOTIFICATIONS, call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        call.resolve(describeNotifications());
    }

    // ---------------------------------------------------------------------------------------------
    // Bluetooth permission

    /** Reports the current grant without showing a dialog. */
    @PluginMethod
    public void checkBluetoothPermission(PluginCall call) {
        call.resolve(describeBluetooth());
    }

    /**
     * Asks for {@code BLUETOOTH_CONNECT} so the agent can print with the panel closed.
     *
     * <p>Without it {@code createRfcommSocketToServiceRecord} throws on Android 12+ — and by the
     * time the agent prints there is no screen to ask on, which is why the pairing screen asks
     * here, right after the code is accepted.
     */
    @PluginMethod
    public void requestBluetoothPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < BLUETOOTH_PERMISSION_SDK) {
            // Install-time below Android 12, so there is nothing to ask.
            call.resolve(describeBluetooth());
            return;
        }

        if (getPermissionState(ALIAS_BLUETOOTH) == PermissionState.GRANTED) {
            call.resolve(describeBluetooth());
            return;
        }

        requestPermissionForAlias(ALIAS_BLUETOOTH, call, "bluetoothPermissionCallback");
    }

    @PermissionCallback
    private void bluetoothPermissionCallback(PluginCall call) {
        call.resolve(describeBluetooth());
    }

    // ---------------------------------------------------------------------------------------------
    // Battery exemption

    /** Reports whether Android may still kill this app to save power, without opening any screen. */
    @PluginMethod
    public void checkBatteryExemption(PluginCall call) {
        call.resolve(describeBattery());
    }

    /**
     * Opens the one Android dialog that answers "may this app keep running with the screen off?".
     *
     * <p>Without the exemption, Doze and the OEM power managers stop a foreground service from
     * getting network, which is indistinguishable from the printer breaking: the store accepts
     * orders and nothing comes out. The seller is asked right after pairing, the only moment with
     * the context to answer it.
     *
     * <p>The dialog is asynchronous — the app loses focus while it is up and the answer only exists
     * after the seller comes back — so this resolves with the state as it is now and the screen
     * re-reads it when it becomes visible again.
     */
    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        if (isBatteryExempt()) {
            call.resolve(describeBattery());
            return;
        }

        Context context = getContext();
        Intent ask = new Intent(
            Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
            Uri.parse("package:" + context.getPackageName()));
        ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            context.startActivity(ask);
        } catch (ActivityNotFoundException | SecurityException noDirectDialog) {
            // Some OEM ROMs removed the direct dialog. The list is worse — the seller has to find
            // the app and pick "no restrictions" — but it is better than a button that does nothing.
            Intent settings = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                context.startActivity(settings);
            } catch (ActivityNotFoundException | SecurityException noSettings) {
                call.reject(
                    "O Android nao abriu a tela de bateria. Libere em Configuracoes > Apps > urbeat > Bateria.",
                    "BATTERY_SETTINGS_UNAVAILABLE");
                return;
            }
        }

        call.resolve(describeBattery());
    }

    // ---------------------------------------------------------------------------------------------
    // PrintAgentState.Listener

    @Override
    public void onStatusChanged() {
        notifyListeners("agentStatus", statusSnapshot());
    }

    @Override
    public void onHistoryChanged() {
        // Empty payload on purpose: the screen asks for the list itself, so the page it already
        // shows decides whether the new line belongs on top.
        notifyListeners("historyChanged", new JSObject());
    }

    @Override
    public void onJobFinished(long cursor, String orderCode, String outcome, String message) {
        JSObject payload = new JSObject();
        payload.put("cursor", cursor);
        payload.put("orderCode", orderCode);
        payload.put("outcome", outcome);
        payload.put("message", message);

        if (PrintAgentExecutor.OUTCOME_COMPLETED.equals(outcome)) {
            notifyListeners("printed", payload);
        } else {
            notifyListeners("agentError", payload);
        }
    }

    // ---------------------------------------------------------------------------------------------

    private void stopAgentService() {
        Intent intent = new Intent(getContext(), PrintAgentService.class)
            .setAction(PrintAgentService.ACTION_STOP);
        // stopService rather than startService: an ACTION_STOP sent through startService would work
        // too, but this one also stops a service that is not currently in the foreground. Because it
        // goes straight to onDestroy, `stopEverything()` never runs here — so the watchdog has to be
        // disarmed explicitly, or fifteen minutes later it would start the agent back up and undo the
        // pause the seller just asked for.
        PrintAgentWatchdog.disarm(getContext());
        getContext().stopService(intent);
        PrintAgentState.setRunning(false);
    }

    private JSObject describeStatus() {
        PrintAgentTokenStore.Session session = session();

        JSObject result = new JSObject();
        result.put("paired", session != null);
        result.put("deviceName", session == null ? "" : session.deviceName);
        result.put("storeId", session == null ? "" : session.storeId);
        result.put("apiBaseUrl", session == null ? "" : session.apiBaseUrl);
        // The screen asks for the Bluetooth grant only when the store prints over it.
        result.put("connectionType", session == null ? "" : session.connectionType);

        result.put("running", PrintAgentState.isRunning());
        result.put("lastErrorCode", nullToEmpty(PrintAgentState.lastErrorCode()));
        result.put("lastErrorMessage", nullToEmpty(PrintAgentState.lastErrorMessage()));
        result.put("lastSeenAtUtc", PrintAgentState.lastSeenAtMillis() == 0
            ? ""
            : PrintAgentTimestamps.toIsoUtc(PrintAgentState.lastSeenAtMillis()));
        result.put("lastPrintedCursor", PrintAgentState.lastPrintedCursor());
        result.put("lastOutcome", nullToEmpty(PrintAgentState.lastOutcome()));
        return result;
    }

    private JSObject statusSnapshot() {
        JSObject result = new JSObject();
        result.put("running", PrintAgentState.isRunning());
        result.put("lastErrorCode", nullToEmpty(PrintAgentState.lastErrorCode()));
        result.put("lastErrorMessage", nullToEmpty(PrintAgentState.lastErrorMessage()));
        result.put("lastSeenAtUtc", PrintAgentState.lastSeenAtMillis() == 0
            ? ""
            : PrintAgentTimestamps.toIsoUtc(PrintAgentState.lastSeenAtMillis()));
        result.put("lastPrintedCursor", PrintAgentState.lastPrintedCursor());
        result.put("lastOutcome", nullToEmpty(PrintAgentState.lastOutcome()));
        return result;
    }

    /** The stored pairing, read fresh so a write from another thread is always seen. */
    private PrintAgentTokenStore.Session session() {
        return store == null
            ? new PrintAgentTokenStore(getContext()).load()
            : store.load();
    }

    private JSObject describeNotifications() {
        boolean granted;
        if (Build.VERSION.SDK_INT < NOTIFICATION_PERMISSION_SDK) {
            granted = true;
        } else {
            granted = getPermissionState(ALIAS_NOTIFICATIONS) == PermissionState.GRANTED;
        }

        JSObject result = new JSObject();
        result.put("granted", granted);
        result.put("sdkInt", Build.VERSION.SDK_INT);
        result.put("missing", new JSArray(granted ? new ArrayList<>() : singletonList("POST_NOTIFICATIONS")));
        return result;
    }

    private JSObject describeBluetooth() {
        boolean granted;
        if (Build.VERSION.SDK_INT < BLUETOOTH_PERMISSION_SDK) {
            granted = true;
        } else {
            granted = getPermissionState(ALIAS_BLUETOOTH) == PermissionState.GRANTED;
        }

        JSObject result = new JSObject();
        result.put("granted", granted);
        result.put("sdkInt", Build.VERSION.SDK_INT);
        result.put("missing", new JSArray(granted ? new ArrayList<>() : singletonList("BLUETOOTH_CONNECT")));
        return result;
    }

    private JSObject describeBattery() {
        JSObject result = new JSObject();
        result.put("exempt", isBatteryExempt());
        result.put("sdkInt", Build.VERSION.SDK_INT);
        return result;
    }

    /**
     * Below Android 6 there is no battery optimization to be exempt from; from 6 on the app is
     * either on the system's doze allowlist or it is not.
     */
    private boolean isBatteryExempt() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return power != null && power.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private String pairingError(PrintAgentApi.Response response) {
        String detail = problemDetail(response.body);
        return detail.isEmpty()
            ? "Codigo invalido ou expirado. Gere um novo codigo no painel."
            : detail;
    }

    /**
     * The controller writes {@code { error: ... }} but the problem-details middleware moves it to
     * {@code detail}; both are read so the seller sees the server's sentence, not a generic one.
     */
    private String problemDetail(String body) {
        if (body == null || body.trim().isEmpty()) return "";
        try {
            JSONObject json = new JSONObject(body);
            String detail = readString(json, "detail", "Detail");
            return detail.isEmpty() ? readString(json, "error", "Error") : detail;
        } catch (org.json.JSONException error) {
            return "";
        }
    }

    private static String readString(JSONObject json, String first, String second) {
        String value = json.optString(first, "");
        if (value.isEmpty()) value = json.optString(second, "");
        return value == null ? "" : value;
    }

    private static String trimToEmpty(String value) {
        return value == null ? "" : value.trim();
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
