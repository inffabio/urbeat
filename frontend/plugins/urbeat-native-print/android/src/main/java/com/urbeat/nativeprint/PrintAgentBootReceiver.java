package com.urbeat.nativeprint;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

/**
 * Brings the print agent back without anyone opening the app.
 *
 * <p>Android restarts a killed process on its own (the service returns START_STICKY), but a reboot
 * starts nothing: without this receiver the phone would sit there paired, on the store's Wi-Fi, and
 * print nothing until somebody remembered to open the app. {@code BOOT_COMPLETED} and
 * {@code MY_PACKAGE_REPLACED} are both on the system's list of allowed reasons to start a foreground
 * service from the background, and {@code specialUse} is not one of the types Android 15 forbids a
 * boot receiver from starting.
 *
 * <p>Deliberately not direct-boot aware. Before the first unlock the AndroidKeyStore key cannot be
 * read, and {@link PrintAgentTokenStore#load()} clears a session it cannot decrypt — starting at
 * locked boot would wipe the pairing. The agent waits for the unlocked boot instead, which is also
 * when the store's Wi-Fi is normally back.
 */
public class PrintAgentBootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        boolean bootLike = Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action);

        PrintAgentTokenStore store = new PrintAgentTokenStore(context);
        if (!PrintAgentBootPolicy.decide(bootLike, store.isPaired()).startsAgent()) return;

        // No apiBaseUrl extra on purpose: the service reads the one saved at pairing time, which the
        // WebView is not around to supply after a reboot.
        Intent start = new Intent(context, PrintAgentService.class).setAction(PrintAgentService.ACTION_START);
        try {
            ContextCompat.startForegroundService(context, start);
        } catch (RuntimeException error) {
            // ForegroundServiceStartNotAllowedException, or an OEM power policy refusing the start.
            // There is no UI to show from here and the notification would be misleading, so the
            // seller's fallback stays "Voltar a imprimir" on the pairing screen, which reports the
            // real state. The heartbeat stays booked anyway: the next window is another chance to
            // start the agent, and one alarm every fifteen minutes costs nothing.
            PrintAgentState.setRunning(false);
            PrintAgentWatchdog.arm(context);
        }
    }
}
