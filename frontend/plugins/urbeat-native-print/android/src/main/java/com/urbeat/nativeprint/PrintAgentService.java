package com.urbeat.nativeprint;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import java.io.IOException;

/**
 * Keeps printing while the dashboard is closed.
 *
 * <p>The seller accepts the order on an iPad; the iPad cannot reach the store's printer, and nobody
 * wants a browser tab to be the thing standing between an order and the paper. So this phone, once
 * paired, asks the server for pending jobs, prints them over the store's Wi-Fi and acknowledges
 * what the printer did. Everything here runs in a foreground service because Android suspends a
 * background process within minutes, and the whole point is that a receipt prints ten minutes after
 * the screen went dark.
 *
 * <p>The loop's shape — how fast to ask, when to give up, what a lost lease means — is the part
 * that decides whether a kitchen gets duplicate tickets, so it is spelled out below rather than
 * spread across callbacks.
 */
public class PrintAgentService extends Service {

    public static final String ACTION_START = "com.urbeat.nativeprint.action.START";
    public static final String ACTION_STOP = "com.urbeat.nativeprint.action.STOP";
    public static final String EXTRA_API_BASE_URL = "apiBaseUrl";

    /**
     * An idle queue is not a failure: five seconds is the difference between a receipt and a
     * receipt the customer has to ask about. One phone per store makes the request rate irrelevant.
     */
    private static final long IDLE_POLL_MS = 5_000;

    /** `jobs/next` already refreshes the heartbeat; this only keeps `appVersion` current. */
    private static final long HEARTBEAT_INTERVAL_MS = 5 * 60_000;

    private static final long ACK_RETRY_BASE_MS = 2_000;
    private static final int ACK_MAX_ATTEMPTS = 4;

    private static final String CHANNEL_ID = "urbeat_print_agent";
    private static final int NOTIFICATION_ID = 4711;

    private static final String INFLIGHT_PREFERENCES = "print_agent_inflight";
    private static final String INFLIGHT_CURSOR = "cursor";
    private static final String INFLIGHT_CLAIM = "claim_token";
    private static final String INFLIGHT_UNTIL = "claimed_until";
    private static final String INFLIGHT_ORDER = "order_code";

    private volatile boolean keepRunning;
    private Thread worker;
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        // This service outlives the WebView: the system restarts it after a process kill
        // (START_STICKY), and PrintAgentBootReceiver starts it after a reboot, when the plugin has
        // never loaded. So it installs the Bluetooth context itself instead of trusting the app.
        EscPosBluetoothSender.installAppContext(this);
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();

        if (ACTION_STOP.equals(action)) {
            stopEverything();
            return START_NOT_STICKY;
        }

        PrintAgentTokenStore store = new PrintAgentTokenStore(this);
        String apiBaseUrl = intent == null ? null : intent.getStringExtra(EXTRA_API_BASE_URL);
        if (apiBaseUrl != null && !apiBaseUrl.trim().isEmpty()) {
            // Persisted so a restart by the system (START_STICKY, null intent) still knows the host.
            store.saveApiBaseUrl(apiBaseUrl.trim());
        }

        startForegroundCompat();

        if (!store.isPaired()) {
            PrintAgentState.setError(
                PrintAgentState.ERROR_NOT_PAIRED,
                "Este celular nao esta mais pareado com a loja. Gere um novo codigo no painel e pareie de novo.");
            stopEverything();
            return START_NOT_STICKY;
        }

        PrintAgentState.clearError();
        PrintAgentState.setRunning(true);
        ensureWorker();
        // Booked on every start path (screen, boot receiver, watchdog itself): one PendingIntent, so
        // this moves the same alarm instead of adding another.
        PrintAgentWatchdog.arm(this);
        updateNotification("Aguardando pedidos aceitos.");
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        keepRunning = false;
        Thread running = worker;
        if (running != null) running.interrupt();
        releaseWakeLock();

        PrintAgentState.setRunning(false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /**
     * Swiping the app away must not stop printing. The process usually survives a foreground
     * service, but there is no cost in making sure the loop is alive if it did not.
     */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        ensureWorker();
        super.onTaskRemoved(rootIntent);
    }

    private void ensureWorker() {
        Thread current = worker;
        if (current != null && current.isAlive() && keepRunning) return;

        keepRunning = true;
        worker = new Thread(new Runnable() {
            @Override
            public void run() {
                loop();
            }
        }, "urbeat-print-agent");
        worker.start();
    }

    private void loop() {
        PrintAgentTokenStore store = new PrintAgentTokenStore(this);
        PrintAgentLedger ledger = new PrintAgentLedger(this);
        PrintAgentHistoryStore history = new PrintAgentHistoryStore(this);
        PrintAgentApi api = new PrintAgentApi();

        int failures = 0;
        long lastHeartbeat = 0;
        boolean recovered = false;

        while (keepRunning) {
            PrintAgentTokenStore.Session session = store.load();
            if (session == null) {
                PrintAgentState.setError(
                    PrintAgentState.ERROR_NOT_PAIRED,
                    "Este celular nao esta mais pareado com a loja. Gere um novo codigo no painel e pareie de novo.");
                break;
            }

            String base = session.apiBaseUrl == null ? "" : session.apiBaseUrl.trim();
            if (base.isEmpty()) {
                PrintAgentState.setError(
                    "NOT_CONFIGURED",
                    "Falta o endereco do servidor. Abra a tela de impressao do app e inicie o agente de novo.");
                break;
            }

            if (!recovered) {
                recovered = true;
                recoverInterruptedPrint(base, session.token, api, ledger, history);
            }

            long delay;
            boolean stop = false;

            acquireWakeLock();
            try {
                long now = System.currentTimeMillis();
                if (now - lastHeartbeat >= HEARTBEAT_INTERVAL_MS) {
                    lastHeartbeat = now;
                    PrintAgentApi.Response beat = api.heartbeat(base, session.token, PrintAgentDevice.versionName(this));
                    if (beat.isUnauthorized()) {
                        markUnauthorized();
                        stop = true;
                    } else if (beat.isSuccess()) {
                        PrintAgentState.markSeen();
                    }
                }

                if (stop) {
                    delay = 0;
                } else {
                    PrintAgentApi.Response response = api.claimNext(base, session.token);

                    if (response.isUnauthorized()) {
                        markUnauthorized();
                        stop = true;
                        delay = 0;
                    } else if (response.status == 204) {
                        failures = 0;
                        PrintAgentState.markSeen();
                        updateNotification("Aguardando pedidos aceitos.");
                        delay = IDLE_POLL_MS;
                    } else if (!response.isSuccess()) {
                        failures = PrintAgentBackoff.afterFailure(failures);
                        PrintAgentState.setError(
                            "SERVER_UNAVAILABLE",
                            "O servidor respondeu " + response.status + ". Tentando de novo.");
                        delay = PrintAgentBackoff.delayMillis(failures, Math.random());
                    } else {
                        failures = 0;
                        PrintAgentState.markSeen();
                        PrintAgentState.clearError();

                        PrintAgentJob job = PrintAgentJob.fromJson(response.json());
                        if (job != null) {
                            processJob(base, session.token, job, api, ledger, history);
                            // Drain: the next job is asked for immediately, while there may be more.
                            delay = 0;
                        } else {
                            // A 200 the app cannot read is treated as a failed poll, not as an empty
                            // queue: polling tight against a malformed body would spin the phone.
                            failures = PrintAgentBackoff.afterFailure(failures);
                            PrintAgentState.setError(
                                "INVALID_JOB", "O servidor enviou um pedido ilegivel. Tentando de novo.");
                            delay = PrintAgentBackoff.delayMillis(failures, Math.random());
                        }
                    }
                }
            } catch (IOException error) {
                failures = PrintAgentBackoff.afterFailure(failures);
                PrintAgentState.setError("NETWORK", "Sem conexao com o servidor. Tentando de novo.");
                delay = PrintAgentBackoff.delayMillis(failures, Math.random());
            } finally {
                releaseWakeLock();
            }

            if (stop) break;
            if (delay > 0 && !sleepWhileRunning(delay)) break;
        }

        keepRunning = false;
        PrintAgentState.setRunning(false);
        stopEverything();
    }

    /** The server no longer knows this token: another phone paired, or the seller disconnected us. */
    private void markUnauthorized() {
        PrintAgentState.setError(
            PrintAgentState.ERROR_UNAUTHORIZED,
            "Este celular foi desconectado da loja (outro aparelho pode ter sido pareado). Gere um novo codigo no painel.");
    }

    /**
     * Prints one job and tells the server what happened.
     *
     * <p>The ledger check comes first: the server hands a job out again when an ack was lost with
     * the lease, and reprinting would put a second copy of the same ticket on the counter.
     */
    private void processJob(
        String base,
        String token,
        PrintAgentJob job,
        PrintAgentApi api,
        PrintAgentLedger ledger,
        PrintAgentHistoryStore history) {

        String knownOutcome = ledger.outcomeFor(job.cursor);
        String outcome;
        String message;

        if (knownOutcome != null) {
            outcome = knownOutcome;
            message = "Cupom ja processado por este celular.";
            // Installs that predate the history have ledger entries with nothing to show; the ticket
            // still belongs on the screen. An entry that is already there keeps its own detail.
            if (!history.contains(job.cursor)) {
                history.record(job.cursor, job.orderCode, outcome, message, System.currentTimeMillis());
                PrintAgentState.historyChanged();
            }
        } else if (job.leaseExpired()) {
            // The claim is already void, so nothing would be accepted; let the server hand it out
            // again rather than printing a ticket whose ack can never land.
            return;
        } else {
            beginInFlight(job);
            PrintAgentExecutor.Outcome result = PrintAgentExecutor.execute(job);
            outcome = result.outcome;
            message = result.message;
            ledger.record(job.cursor, outcome);
            endInFlight();
            // Before the ack, and never undone by it: the ticket is on paper even when the network
            // never lets the server hear about it, and the phone's own list has to say so.
            history.record(job.cursor, job.orderCode, outcome, message, System.currentTimeMillis());
            PrintAgentState.historyChanged();
        }

        if (acknowledge(base, token, job, outcome, message, api, ledger)) {
            // Only once the server holds a final status. Announcing a job as finished before that
            // would hide it from both sides: the ledger stops this phone from retrying and the
            // dashboard never learns the ticket needs attention.
            PrintAgentState.jobFinished(job.cursor, job.orderCode, outcome, message);
            updateNotification(notificationTextFor(outcome, job.orderCode, message));
        }
    }

    /** Acknowledges the job; true only when the server recorded a final status. */
    private boolean acknowledge(
        String base,
        String token,
        PrintAgentJob job,
        String outcome,
        String message,
        PrintAgentApi api,
        PrintAgentLedger ledger) {

        long delay = ACK_RETRY_BASE_MS;

        for (int attempt = 1; attempt <= ACK_MAX_ATTEMPTS && keepRunning; attempt++) {
            try {
                PrintAgentApi.Response response = api.acknowledge(
                    base, token, job.cursor, job.claimToken, outcome, message, job.operationKey());

                if (response.isSuccess()) {
                    // Terminal on the server; the cursor cannot come back.
                    ledger.forget(job.cursor);
                    PrintAgentState.clearError();
                    return true;
                }

                if (response.status == 404) {
                    ledger.forget(job.cursor);
                    return true;
                }

                if (response.status == 409) {
                    // The lease was lost while the ack was in flight, so the server never learned
                    // this job's outcome and may hand it out again. The ledger entry is kept on
                    // purpose: it is the only thing that stops that re-claim from printing the
                    // ticket a second time. It is dropped when the job comes back and is answered
                    // from the ledger instead of being printed again.
                    PrintAgentState.setError(
                        PrintAgentState.ERROR_LEASE_LOST,
                        "A reserva do pedido venceu antes da confirmacao. O cupom nao sera reimpresso sozinho.");
                    return false;
                }

                if (response.isUnauthorized()) {
                    markUnauthorized();
                    return false;
                }
            } catch (IOException ignored) {
                // Network hiccup: the ledger already holds the outcome, so a retry cannot reprint.
            }

            if (job.leaseExpired() && job.claimedUntilMillis > 0) {
                // Past the lease the ack is pointless; the ledger keeps the cursor from being
                // printed a second time if the same job is handed out again.
                PrintAgentState.setError(
                    PrintAgentState.ERROR_LEASE_LOST,
                    "A reserva do pedido venceu antes da confirmacao. O cupom nao sera reimpresso sozinho.");
                return false;
            }

            if (!sleepWhileRunning(delay)) return false;
            delay *= 2;
        }

        return false;
    }

    /**
     * The process can die between the first byte and the ack — Android kills services under memory
     * pressure, and a printer that wedges for ten seconds invites exactly that. The ticket may or may
     * not have come out, so the cursor is marked ambiguous before anything else happens: ambiguous
     * is never retried, and a duplicate is worse than a seller printing a receipt by hand.
     */
    private void recoverInterruptedPrint(
        String base,
        String token,
        PrintAgentApi api,
        PrintAgentLedger ledger,
        PrintAgentHistoryStore history) {

        SharedPreferences prefs = getSharedPreferences(INFLIGHT_PREFERENCES, Context.MODE_PRIVATE);
        long cursor = prefs.getLong(INFLIGHT_CURSOR, 0);
        if (cursor == 0) return;

        String claimToken = prefs.getString(INFLIGHT_CLAIM, "");
        long claimedUntil = prefs.getLong(INFLIGHT_UNTIL, 0);
        // Stored with the claim: after a kill the job is gone, and the screen would otherwise show
        // a line it cannot name.
        String orderCode = prefs.getString(INFLIGHT_ORDER, "");
        prefs.edit().clear().apply();

        if (ledger.outcomeFor(cursor) != null) return;

        ledger.record(cursor, PrintAgentExecutor.OUTCOME_AMBIGUOUS);
        history.record(cursor, orderCode, PrintAgentExecutor.OUTCOME_AMBIGUOUS,
            "A impressao foi interrompida e pode ter saido parcialmente.", System.currentTimeMillis());
        PrintAgentState.historyChanged();
        PrintAgentState.setError(
            PrintAgentState.ERROR_PRINT_INTERRUPTED,
            "A impressao de um cupom foi interrompida e pode ter saido parcialmente. Confira a impressora.");

        boolean leaseHolds = claimedUntil == 0 || System.currentTimeMillis() < claimedUntil;
        if (!leaseHolds || claimToken.isEmpty()) return;

        PrintAgentJob orphan = PrintAgentJob.orphan(cursor, claimToken, claimedUntil);
        acknowledge(base, token, orphan, PrintAgentExecutor.OUTCOME_AMBIGUOUS,
            "A impressao foi interrompida e pode ter saido parcialmente.", api, ledger);
    }

    private void beginInFlight(PrintAgentJob job) {
        getSharedPreferences(INFLIGHT_PREFERENCES, Context.MODE_PRIVATE)
            .edit()
            .putLong(INFLIGHT_CURSOR, job.cursor)
            .putString(INFLIGHT_CLAIM, job.claimToken)
            .putLong(INFLIGHT_UNTIL, job.claimedUntilMillis)
            .putString(INFLIGHT_ORDER, job.orderCode == null ? "" : job.orderCode)
            .apply();
    }

    private void endInFlight() {
        getSharedPreferences(INFLIGHT_PREFERENCES, Context.MODE_PRIVATE).edit().clear().apply();
    }

    /** Sleeps the loop; returns false when the service is stopping and the caller must exit. */
    private boolean sleepWhileRunning(long millis) {
        try {
            Thread.sleep(millis);
            return keepRunning;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private void stopEverything() {
        keepRunning = false;
        Thread running = worker;
        if (running != null) running.interrupt();
        releaseWakeLock();
        // Every caller is a deliberate stop — the seller's "Parar", an unpaired phone, a revoked
        // token — so the heartbeat goes with it. It is deliberately not in onDestroy: a service the
        // system kills is exactly the case the alarm exists to recover, and it has to stay booked.
        PrintAgentWatchdog.disarm(this);
        stopForegroundCompat();
        stopSelf();
    }

    // ---------------------------------------------------------------------------------------------
    // Notification and power

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Impressao automatica",
            NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Pedidos aceitos sao impressos mesmo com o painel fechado.");
        channel.setShowBadge(false);

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.createNotificationChannel(channel);
    }

    /**
     * The seller's only always-visible sign that printing is on: the channel's IMPORTANCE_LOW keeps
     * this silent but still puts the printer icon next to the battery. IMMEDIATE skips the ~10 s
     * delay Android applies to a foreground service started from the background, which is exactly
     * the boot path, and SHOW_WHEN off keeps it looking like state instead of an event.
     */
    private Notification buildNotification(String text) {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent open = launch == null
            ? null
            : PendingIntent.getActivity(
                this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        PendingIntent stop = PendingIntent.getService(
            this,
            1,
            new Intent(this, PrintAgentService.class).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Impressao automatica ativa")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_urbeat_print)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .addAction(0, "Parar", stop);

        if (open != null) builder.setContentIntent(open);
        return builder.build();
    }

    private void updateNotification(String text) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        manager.notify(NOTIFICATION_ID, buildNotification(text));
    }

    private void startForegroundCompat() {
        Notification notification = buildNotification("Aguardando pedidos aceitos.");

        if (Build.VERSION.SDK_INT >= 34) {
            // `specialUse` is what the manifest declares; the subtype explains it to the system and
            // to anyone reading the installed-app screen.
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void stopForegroundCompat() {
        // minSdk 24 is exactly N, so the deprecated boolean overload is never needed.
        stopForeground(STOP_FOREGROUND_REMOVE);
    }

    private String notificationTextFor(String outcome, String orderCode, String message) {
        switch (outcome) {
            case PrintAgentExecutor.OUTCOME_COMPLETED:
                return "Pedido " + orderCode + " impresso.";
            case PrintAgentExecutor.OUTCOME_AMBIGUOUS:
                return "Pedido " + orderCode + ": confira a impressora.";
            default:
                return "Pedido " + orderCode + " nao foi impresso: " + message;
        }
    }

    /**
     * Held only while a request or a print is in flight, and always with a timeout: a wakelock kept
     * for the loop's lifetime is how a printing app earns a battery complaint.
     */
    private void acquireWakeLock() {
        if (wakeLock == null) {
            PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
            if (power == null) return;
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "urbeat:print-agent");
            wakeLock.setReferenceCounted(false);
        }

        if (!wakeLock.isHeld()) wakeLock.acquire(120_000);
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }
}
