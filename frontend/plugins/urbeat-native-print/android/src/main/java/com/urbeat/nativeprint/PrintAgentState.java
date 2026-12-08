package com.urbeat.nativeprint;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * What the service is doing right now, and the bridge that reports it to the screen.
 *
 * <p>The {@link PrintAgentService} outlives the WebView: it keeps polling while the app is in the
 * background, and the Capacitor {@code Bridge} — with every plugin instance on it — is destroyed
 * when the activity goes away. State therefore cannot live on the plugin. It lives here, in the
 * process, and the plugin subscribes and unsubscribes as the bridge comes and goes.
 */
public final class PrintAgentState {

    /** The plugin forwards these to JavaScript; nothing else implements it. */
    public interface Listener {
        void onStatusChanged();

        void onJobFinished(long cursor, String orderCode, String outcome, String message);

        /** A ticket was added to the local history; the screen re-reads the list. */
        void onHistoryChanged();
    }

    public static final String ERROR_UNAUTHORIZED = "UNAUTHORIZED";
    public static final String ERROR_NOT_PAIRED = "NOT_PAIRED";
    public static final String ERROR_LEASE_LOST = "LEASE_LOST";
    public static final String ERROR_PRINT_INTERRUPTED = "PRINT_INTERRUPTED";

    private static final List<Listener> LISTENERS = new CopyOnWriteArrayList<>();

    private static volatile boolean running;
    private static volatile String lastErrorCode;
    private static volatile String lastErrorMessage;
    private static volatile long lastSeenAtMillis;
    private static volatile long lastPrintedCursor;
    private static volatile String lastOutcome;

    private PrintAgentState() {
    }

    public static void addListener(Listener listener) {
        if (listener != null) LISTENERS.add(listener);
    }

    public static void removeListener(Listener listener) {
        LISTENERS.remove(listener);
    }

    public static boolean isRunning() {
        return running;
    }

    public static void setRunning(boolean value) {
        if (running == value) return;
        running = value;
        notifyStatus();
    }

    public static String lastErrorCode() {
        return lastErrorCode;
    }

    public static String lastErrorMessage() {
        return lastErrorMessage;
    }

    public static void setError(String code, String message) {
        lastErrorCode = code;
        lastErrorMessage = message;
        notifyStatus();
    }

    public static void clearError() {
        if (lastErrorCode == null && lastErrorMessage == null) return;
        lastErrorCode = null;
        lastErrorMessage = null;
        notifyStatus();
    }

    /** Called after any request the server answered, so the screen can say "online". */
    public static void markSeen() {
        lastSeenAtMillis = System.currentTimeMillis();
        notifyStatus();
    }

    public static long lastSeenAtMillis() {
        return lastSeenAtMillis;
    }

    public static long lastPrintedCursor() {
        return lastPrintedCursor;
    }

    public static String lastOutcome() {
        return lastOutcome;
    }

    public static void jobFinished(long cursor, String orderCode, String outcome, String message) {
        if (PrintAgentExecutor.OUTCOME_COMPLETED.equals(outcome)) {
            lastPrintedCursor = cursor;
        }
        lastOutcome = outcome;
        for (Listener listener : LISTENERS) {
            listener.onJobFinished(cursor, orderCode, outcome, message);
        }
        notifyStatus();
    }

    /** A job was written to the local history; a screen showing it has to ask again. */
    public static void historyChanged() {
        for (Listener listener : LISTENERS) {
            listener.onHistoryChanged();
        }
    }

    private static void notifyStatus() {
        for (Listener listener : LISTENERS) {
            listener.onStatusChanged();
        }
    }
}
