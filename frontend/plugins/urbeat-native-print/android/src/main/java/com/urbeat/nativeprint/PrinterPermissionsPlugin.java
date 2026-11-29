package com.urbeat.nativeprint;

import android.Manifest;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Grants the Bluetooth runtime permissions before the Cordova Bluetooth Serial plugin is used.
 *
 * <p>The Cordova plugin asks for {@code ACCESS_COARSE_LOCATION} and nothing else, so on Android 12+
 * — where {@code BLUETOOTH_SCAN} and {@code BLUETOOTH_CONNECT} became runtime permissions and
 * stopped being covered by the location group — every call it makes fails with a
 * {@code SecurityException} even though the app manifest declares them. The grant is per process,
 * so asking here is enough for {@code isEnabled}, {@code list}, {@code connect} and {@code write}
 * to work at the Cordova plugin without touching its sources, which {@code npx cap sync}
 * regenerates anyway.
 *
 * <p>Denial is reported, never thrown: the seller can say no, and the screen is the place that
 * explains what to do about it.
 */
@CapacitorPlugin(
    name = "PrinterPermissions",
    permissions = {
        @Permission(alias = PrinterPermissionsPlugin.ALIAS_CONNECT, strings = { Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = PrinterPermissionsPlugin.ALIAS_SCAN, strings = { Manifest.permission.BLUETOOTH_SCAN }),
        @Permission(alias = PrinterPermissionsPlugin.ALIAS_LOCATION, strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class PrinterPermissionsPlugin extends Plugin {

    static final String ALIAS_CONNECT = "btConnect";
    static final String ALIAS_SCAN = "btScan";
    static final String ALIAS_LOCATION = "location";

    /**
     * Android 12 is where Bluetooth became a runtime permission and left the location group. The
     * manifest caps {@code ACCESS_FINE_LOCATION} at the same constant, so the two cannot drift.
     */
    private static final int BLUETOOTH_RUNTIME_PERMISSIONS_SDK = Build.VERSION_CODES.S;

    /** The platform this code is running on — a device API level, not the app's target SDK. */
    @PluginMethod
    public void getAndroidSdkInt(PluginCall call) {
        JSObject result = new JSObject();
        result.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(result);
    }

    /** Answers without showing a dialog, so the caller can skip the prompt when it is not needed. */
    @PluginMethod
    public void checkBluetoothPermissions(PluginCall call) {
        call.resolve(describe(getPermissionStates()));
    }

    @PluginMethod
    public void ensureBluetoothPermissions(PluginCall call) {
        Map<String, PermissionState> states = getPermissionStates();

        if (missingAliases(states).isEmpty()) {
            call.resolve(describe(states));
            return;
        }

        // Capacitor rejects the call when no method carries this callback name, so the annotated
        // method below is not optional.
        requestPermissionForAliases(requiredAliases(), call, "bluetoothPermissionCallback");
    }

    @PermissionCallback
    private void bluetoothPermissionCallback(PluginCall call) {
        call.resolve(describe(getPermissionStates()));
    }

    /**
     * The aliases this Android version needs. Requesting the others would be harmless but noisy:
     * asking for location on 12+ is a permission the app no longer holds or needs.
     */
    private String[] requiredAliases() {
        if (Build.VERSION.SDK_INT >= BLUETOOTH_RUNTIME_PERMISSIONS_SDK) {
            return new String[] { ALIAS_CONNECT, ALIAS_SCAN };
        }
        // Android 11 and below: Bluetooth is install-time, and discovery is guarded by location.
        return new String[] { ALIAS_LOCATION };
    }

    private List<String> missingAliases(Map<String, PermissionState> states) {
        List<String> missing = new ArrayList<>();
        for (String alias : requiredAliases()) {
            if (states.get(alias) != PermissionState.GRANTED) {
                missing.add(alias);
            }
        }
        return missing;
    }

    /** Public permission names, not aliases, so the screen can tell the seller what to allow. */
    private List<String> missingPublicNames(Map<String, PermissionState> states) {
        List<String> names = new ArrayList<>();
        for (String alias : missingAliases(states)) {
            names.add(publicName(alias));
        }
        return names;
    }

    private String publicName(String alias) {
        switch (alias) {
            case ALIAS_CONNECT:
                return "BLUETOOTH_CONNECT";
            case ALIAS_SCAN:
                return "BLUETOOTH_SCAN";
            default:
                return "ACCESS_FINE_LOCATION";
        }
    }

    private JSObject describe(Map<String, PermissionState> states) {
        JSObject result = new JSObject();
        result.put("granted", missingAliases(states).isEmpty());
        result.put("missing", new JSArray(missingPublicNames(states)));
        result.put("sdkInt", Build.VERSION.SDK_INT);
        return result;
    }
}
