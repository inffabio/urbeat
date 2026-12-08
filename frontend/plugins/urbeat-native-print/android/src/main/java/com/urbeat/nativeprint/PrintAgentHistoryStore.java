package com.urbeat.nativeprint;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * What this phone printed, in the order it happened, kept for the standalone app to show.
 *
 * <p>{@link PrintAgentLedger} answers "may I print this cursor again?" and stores nothing but the
 * outcome of a cursor about to be retried. It cannot answer "show me what came out today", so the
 * agent records every finished job here before it acks: a printed ticket whose ack never reached the
 * server must still be visible on the phone.
 *
 * <p>Only local facts live here — cursor, order code, outcome, message and the instant — never the
 * device token, the claim or the job payload. The list survives restarts and is pruned by size,
 * because cursors are monotonic and an entry old enough to fall out is long past any lease.
 */
public final class PrintAgentHistoryStore {

    private static final String PREFERENCES = "print_agent_history";
    private static final String KEY_ENTRIES = "entries";

    public static final String OUTCOME_COMPLETED = "completed";
    public static final String OUTCOME_AMBIGUOUS = "ambiguous";
    public static final String OUTCOME_FAILED = "failed";

    /** What the app shows without asking; a page of twenty fills a phone screen. */
    public static final int DEFAULT_LIMIT = 20;
    /** The ceiling for one call, so a screen cannot make the agent serialize the whole store. */
    public static final int MAX_LIMIT = 100;
    /** The oldest entries fall out first; cursors are monotonic and past any lease by then. */
    public static final int MAX_ENTRIES = 200;

    /** Storage seam: a plain string on the device, a string in memory under test. */
    public interface Backing {
        String read();

        void write(String json);
    }

    /** One finished job, exactly as the app lists it. */
    public static final class Entry {
        public final long cursor;
        public final String orderCode;
        public final String outcome;
        public final String message;
        public final long timestampMillis;

        public Entry(long cursor, String orderCode, String outcome, String message, long timestampMillis) {
            this.cursor = cursor;
            this.orderCode = orderCode;
            this.outcome = outcome;
            this.message = message;
            this.timestampMillis = timestampMillis;
        }
    }

    /** Newest first: the cursor is monotonic per store, so it is the natural order. */
    private static final Comparator<Entry> NEWEST_FIRST = new Comparator<Entry>() {
        @Override
        public int compare(Entry left, Entry right) {
            int byCursor = Long.compare(right.cursor, left.cursor);
            return byCursor != 0 ? byCursor : Long.compare(right.timestampMillis, left.timestampMillis);
        }
    };

    private final Backing backing;

    public PrintAgentHistoryStore(Backing backing) {
        this.backing = backing;
    }

    public PrintAgentHistoryStore(Context context) {
        Context application = context.getApplicationContext();
        final SharedPreferences prefs = application.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        this.backing = new Backing() {
            @Override
            public String read() {
                return prefs.getString(KEY_ENTRIES, null);
            }

            @Override
            public void write(String json) {
                prefs.edit().putString(KEY_ENTRIES, json).apply();
            }
        };
    }

    public Backing backing() {
        return backing;
    }

    /**
     * Records a finished job. A cursor that was already recorded is updated in place instead of
     * appearing twice: a retried ack must not turn one ticket into two lines on the screen.
     */
    public void record(long cursor, String orderCode, String outcome, String message, long timestampMillis) {
        List<Entry> entries = readAll();
        String code = value(orderCode);
        String result = value(outcome);
        String detail = value(message);

        for (int index = 0; index < entries.size(); index++) {
            Entry previous = entries.get(index);
            if (previous.cursor != cursor) continue;

            // A recovery pass may only know the cursor; what the print itself learned stays.
            entries.set(index, new Entry(
                cursor,
                code.isEmpty() ? previous.orderCode : code,
                result.isEmpty() ? previous.outcome : result,
                detail.isEmpty() ? previous.message : detail,
                timestampMillis));
            writeAll(entries);
            return;
        }

        entries.add(new Entry(cursor, code, result, detail, timestampMillis));
        Collections.sort(entries, NEWEST_FIRST);
        if (entries.size() > MAX_ENTRIES) {
            entries = new ArrayList<>(entries.subList(0, MAX_ENTRIES));
        }
        writeAll(entries);
    }

    /**
     * The newest {@code limit} entries older than {@code beforeCursor}; zero pages from the newest.
     *
     * <p>A limit of zero or less means "the default", the way a screen that has not learned the
     * parameter yet asks; anything above the ceiling is clamped rather than refused.
     */
    public List<Entry> page(int limit, long beforeCursor) {
        int size = limit <= 0 ? DEFAULT_LIMIT : Math.min(limit, MAX_LIMIT);
        List<Entry> page = new ArrayList<>(size);
        for (Entry entry : readAll()) {
            if (beforeCursor > 0 && entry.cursor >= beforeCursor) continue;
            page.add(entry);
            if (page.size() == size) break;
        }
        return page;
    }

    public boolean isEmpty() {
        return readAll().isEmpty();
    }

    /** True when this cursor already has a line, so a re-claimed job does not overwrite its detail. */
    public boolean contains(long cursor) {
        for (Entry entry : readAll()) {
            if (entry.cursor == cursor) return true;
        }
        return false;
    }

    /**
     * Drops the history on unpair: the list describes this store's orders, and once the phone is
     * paired to another store its older lines would mislead the counter.
     */
    public void clear() {
        writeAll(new ArrayList<Entry>());
    }

    /** Re-reads on every call: an unreadable store reads as empty and is overwritten by the next job. */
    private List<Entry> readAll() {
        String json = backing.read();
        if (json == null || json.isEmpty()) return new ArrayList<>();

        List<Entry> entries = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(json);
            for (int index = 0; index < array.length(); index++) {
                JSONObject object = array.optJSONObject(index);
                if (object == null) continue;
                entries.add(new Entry(
                    object.optLong("cursor"),
                    object.optString("orderCode", ""),
                    object.optString("outcome", ""),
                    object.optString("message", ""),
                    object.optLong("timestampMillis")));
            }
        } catch (JSONException corrupted) {
            return new ArrayList<>();
        }

        Collections.sort(entries, NEWEST_FIRST);
        return entries;
    }

    private void writeAll(List<Entry> entries) {
        JSONArray array = new JSONArray();
        for (Entry entry : entries) {
            try {
                JSONObject object = new JSONObject();
                object.put("cursor", entry.cursor);
                object.put("orderCode", entry.orderCode);
                object.put("outcome", entry.outcome);
                object.put("message", entry.message);
                object.put("timestampMillis", entry.timestampMillis);
                array.put(object);
            } catch (JSONException impossible) {
                // Every value is a long or a string; there is nothing here the serializer can refuse.
            }
        }
        backing.write(array.toString());
    }

    private static String value(String text) {
        return text == null ? "" : text;
    }
}
