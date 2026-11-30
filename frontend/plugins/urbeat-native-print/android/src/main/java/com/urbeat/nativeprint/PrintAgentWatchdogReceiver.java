package com.urbeat.nativeprint;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

/**
 * Answers the watchdog's alarm: if the phone is still paired and the agent is not running, start it
 * again — then book the next check.
 *
 * <p>The re-arm lives here rather than in the service because the whole case it exists for is the
 * one where {@code onDestroy} never runs. A service that has to schedule its own wake-up cannot
 * recover a process that was killed; a one-shot alarm owned by the system can.
 */
public class PrintAgentWatchdogReceiver extends BroadcastReceiver {

    static final String ACTION_CHECK = "com.urbeat.nativeprint.action.WATCHDOG";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!ACTION_CHECK.equals(action)) return;

        if (!new PrintAgentTokenStore(context).isPaired()) {
            // Unpaired phones have nothing to print and no reason to wake up.
            PrintAgentWatchdog.disarm(context);
            return;
        }

        // Static in the process: true means this very process still owns a running loop, so the
        // alarm only has to reschedule itself.
        if (!PrintAgentState.isRunning()) {
            Intent start = new Intent(context, PrintAgentService.class)
                .setAction(PrintAgentService.ACTION_START);
            try {
                ContextCompat.startForegroundService(context, start);
            } catch (RuntimeException blocked) {
                // Android 12+ refuses a foreground service started from the background unless the
                // app is exempt from battery optimization — which is the grant the pairing screen
                // asks for. Keeping the alarm armed means the next window retries; the seller can
                // also fix it by opening the app once.
                PrintAgentState.setRunning(false);
            }
        }

        PrintAgentWatchdog.arm(context);
    }
}
