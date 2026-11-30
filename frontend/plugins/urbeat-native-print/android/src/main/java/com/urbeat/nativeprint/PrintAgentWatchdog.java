package com.urbeat.nativeprint;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

/**
 * The heartbeat that outlives the service: an alarm that wakes the phone and asks whether printing
 * is still running.
 *
 * <p>{@code START_STICKY} covers a process the system decides to kill; it does not cover everything
 * that actually happens on a store counter. A swipe that takes the whole app away, an OEM
 * "battery saver" that clears background services, or a process killed with {@code onDestroy}
 * never reached — none of those leave anything behind to restart the loop, and a phone lying
 * behind the counter is exactly where the seller will not notice for hours.
 *
 * <p>Inexact on purpose: {@link AlarmManager#setAndAllowWhileIdle} needs no {@code SCHEDULE_EXACT_ALARM}
 * grant and still fires in Doze, which is the only thing this needs. Being a full fifteen minutes
 * late costs one delayed ticket, while asking for an exact-alarm permission costs a Play policy
 * review for a watchdog.
 */
final class PrintAgentWatchdog {

    /**
     * Calibration: frequent enough that a dead agent is found while the store is still busy, rare
     * enough that a woken CPU every quarter hour is invisible next to the five-second poll the live
     * agent runs anyway.
     */
    static final long INTERVAL_MS = 15 * 60_000;

    /** The alarm is booked as a wake-up, so it uses elapsed time and not the wall clock. */
    private static final long FIRST_DELAY_MS = INTERVAL_MS;

    private static final int REQUEST_CODE = 7301;

    private PrintAgentWatchdog() {
    }

    /** Books the next check, replacing any pending one. Safe to call from every start path. */
    static void arm(Context context) {
        AlarmManager alarms = alarms(context);
        if (alarms == null) return;

        long triggerAt = SystemClock.elapsedRealtime() + FIRST_DELAY_MS;
        try {
            alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pending(context));
        } catch (SecurityException noAlarmPermission) {
            // Every supported Android version allows this call; a ROM that does not has nothing to
            // retry, and the agent's own loop is unaffected.
            PrintAgentState.setError(
                "WATCHDOG_UNAVAILABLE",
                "O Android nao deixou agendar a verificacao periodica. Mantenha o app aberto para imprimir.");
        }
    }

    /**
     * Stops the heartbeat. Called whenever the seller deliberately stops printing: a pause must stay
     * a pause, and an alarm that resurrects the service would undo the one action the notification
     * offers.
     */
    static void disarm(Context context) {
        AlarmManager alarms = alarms(context);
        if (alarms == null) return;
        alarms.cancel(pending(context));
    }

    private static PendingIntent pending(Context context) {
        Intent intent = new Intent(context, PrintAgentWatchdogReceiver.class)
            .setAction(PrintAgentWatchdogReceiver.ACTION_CHECK);
        // FLAG_IMMUTABLE is required from Android 12 and `minSdk 24` is close enough that the
        // conditional overload would be dead code. FLAG_UPDATE_CURRENT keeps one PendingIntent for
        // the fixed request code: arming twice must move the same alarm, not stack a second one.
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static AlarmManager alarms(Context context) {
        return (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    }
}
