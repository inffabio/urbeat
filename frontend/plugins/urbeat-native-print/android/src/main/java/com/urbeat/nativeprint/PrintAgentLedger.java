package com.urbeat.nativeprint;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The jobs this phone already finished, so a lost ack cannot print the same ticket twice.
 *
 * <p>The server hands a job out under a three-minute lease. If the network drops exactly between
 * the printer finishing and the ack arriving, the lease expires, the job goes back to
 * {@code Pending}, and the next poll returns the very same cursor — the receipt would come out a
 * second time, in front of the customer. The server cannot tell the difference, so this phone has
 * to: a cursor that is already finished locally is answered from here instead of being reprinted.
 *
 * <p>Only the last {@value #MAX_ENTRIES} cursors are kept. Cursors are monotonic per store, so the
 * list is pruned by size and a job old enough to fall out of it is long past any lease.
 */
public final class PrintAgentLedger {

    private static final String PREFERENCES = "print_agent_ledger";
    private static final int MAX_ENTRIES = 200;

    public static final String OUTCOME_COMPLETED = "completed";
    public static final String OUTCOME_AMBIGUOUS = "ambiguous";
    public static final String OUTCOME_FAILED = "failed";

    private final SharedPreferences prefs;

    public PrintAgentLedger(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    /** The final outcome recorded for this cursor, or {@code null} when it was never seen. */
    public String outcomeFor(long cursor) {
        return prefs.getString(String.valueOf(cursor), null);
    }

    /**
     * Remembers how a job ended. Kept even after the ack succeeds until the server proves it knows
     * the job is final, so a retried ack is answered without reprinting.
     */
    public void record(long cursor, String outcome) {
        SharedPreferences.Editor editor = prefs.edit();
        editor.putString(String.valueOf(cursor), outcome);
        editor.apply();
        prune();
    }

    /** Drops the entry once the server confirmed a terminal state; the cursor cannot come back. */
    public void forget(long cursor) {
        prefs.edit().remove(String.valueOf(cursor)).apply();
    }

    public boolean isEmpty() {
        return prefs.getAll().isEmpty();
    }

    /** Drops every cursor; used when the phone is unpaired and the history stops applying. */
    public void clear() {
        prefs.edit().clear().apply();
    }

    private void prune() {
        Map<String, ?> entries = prefs.getAll();
        if (entries.size() <= MAX_ENTRIES) return;

        List<Long> cursors = new ArrayList<>(entries.size());
        for (String key : entries.keySet()) {
            try {
                cursors.add(Long.parseLong(key));
            } catch (NumberFormatException ignored) {
                // Not ours; leave it for the next prune rather than deleting blindly.
            }
        }
        Collections.sort(cursors);

        SharedPreferences.Editor editor = prefs.edit();
        for (int i = 0; i < cursors.size() - MAX_ENTRIES; i++) {
            editor.remove(String.valueOf(cursors.get(i)));
        }
        editor.apply();
    }
}
