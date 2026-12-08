package com.urbeat.nativeprint;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.List;

import org.junit.Before;
import org.junit.Test;

/**
 * The list the standalone app shows: what this phone printed, newest first, kept across restarts.
 *
 * <p>Backed by a plain string so the rules — ordering, dedup, pruning, paging — are exercised on the
 * JVM instead of behind an emulator.
 */
public class PrintAgentHistoryStoreTest {

    private String persisted;
    private PrintAgentHistoryStore store;

    @Before
    public void setUp() {
        persisted = null;
        store = new PrintAgentHistoryStore(new PrintAgentHistoryStore.Backing() {
            @Override
            public String read() {
                return persisted;
            }

            @Override
            public void write(String json) {
                persisted = json;
            }
        });
    }

    private void record(long cursor, String orderCode, String outcome) {
        store.record(cursor, orderCode, outcome, "Impresso em 192.168.0.50:9100.", 1_800_000_000_000L + cursor);
    }

    @Test
    public void listsTheNewestPrintFirst() {
        record(1, "URB-1001", PrintAgentHistoryStore.OUTCOME_COMPLETED);
        record(3, "URB-1003", PrintAgentHistoryStore.OUTCOME_COMPLETED);
        record(2, "URB-1002", PrintAgentHistoryStore.OUTCOME_FAILED);

        List<PrintAgentHistoryStore.Entry> entries = store.page(10, 0);

        assertEquals(3, entries.size());
        assertEquals(3, entries.get(0).cursor);
        assertEquals(1, entries.get(2).cursor);
        assertEquals("URB-1003", entries.get(0).orderCode);
    }

    @Test
    public void aCursorClaimedTwiceKeepsOneEntryWithTheLatestOutcome() {
        record(42, "URB-1042", PrintAgentHistoryStore.OUTCOME_FAILED);
        store.record(42, "URB-1042", PrintAgentHistoryStore.OUTCOME_COMPLETED, "Impresso.", 1_900_000_000_000L);

        List<PrintAgentHistoryStore.Entry> entries = store.page(10, 0);

        assertEquals(1, entries.size());
        assertEquals(PrintAgentHistoryStore.OUTCOME_COMPLETED, entries.get(0).outcome);
        assertEquals("Impresso.", entries.get(0).message);
        assertEquals(1_900_000_000_000L, entries.get(0).timestampMillis);
    }

    @Test
    public void keepsTheHistoryAcrossRestarts() {
        record(7, "URB-1007", PrintAgentHistoryStore.OUTCOME_COMPLETED);

        PrintAgentHistoryStore reopened = new PrintAgentHistoryStore(store.backing());

        assertEquals(1, reopened.page(10, 0).size());
        assertEquals("URB-1007", reopened.page(10, 0).get(0).orderCode);
    }

    @Test
    public void pagesOlderThanTheCursorTheScreenAlreadyHas() {
        for (int cursor = 1; cursor <= 5; cursor++) {
            record(cursor, "URB-100" + cursor, PrintAgentHistoryStore.OUTCOME_COMPLETED);
        }

        List<PrintAgentHistoryStore.Entry> older = store.page(2, 4);

        assertEquals(2, older.size());
        assertEquals(3, older.get(0).cursor);
        assertEquals(2, older.get(1).cursor);
    }

    @Test
    public void thePageSizeFallsBackForZeroAndStopsAtTheMaximum() {
        for (int cursor = 1; cursor <= 150; cursor++) {
            record(cursor, "URB-C" + cursor, PrintAgentHistoryStore.OUTCOME_COMPLETED);
        }

        assertEquals(PrintAgentHistoryStore.DEFAULT_LIMIT, store.page(0, 0).size());
        assertEquals(PrintAgentHistoryStore.DEFAULT_LIMIT, store.page(-3, 0).size());
        assertEquals(PrintAgentHistoryStore.MAX_LIMIT, store.page(10_000, 0).size());
    }

    @Test
    public void forgetsTheOldestEntriesOnceTheCapIsReached() {
        for (int cursor = 1; cursor <= PrintAgentHistoryStore.MAX_ENTRIES + 5; cursor++) {
            record(cursor, "URB-C" + cursor, PrintAgentHistoryStore.OUTCOME_COMPLETED);
        }

        List<PrintAgentHistoryStore.Entry> newest = store.page(PrintAgentHistoryStore.MAX_LIMIT, 0);
        assertEquals(PrintAgentHistoryStore.MAX_LIMIT, newest.size());
        assertEquals(PrintAgentHistoryStore.MAX_ENTRIES + 5, newest.get(0).cursor);

        // The rest, paged the way the screen asks for it, ends where the cap cut the five oldest.
        List<PrintAgentHistoryStore.Entry> rest = store.page(
            PrintAgentHistoryStore.MAX_LIMIT, newest.get(newest.size() - 1).cursor);
        assertEquals(PrintAgentHistoryStore.MAX_ENTRIES - PrintAgentHistoryStore.MAX_LIMIT, rest.size());
        assertEquals(6, rest.get(rest.size() - 1).cursor);
    }

    @Test
    public void anUnreadableStoreReadsAsAnEmptyHistoryInsteadOfCrashing() {
        persisted = "{not json at all";

        assertTrue(store.page(10, 0).isEmpty());
    }

    @Test
    public void knowsWhichCursorsItAlreadyLists() {
        record(5, "URB-1005", PrintAgentHistoryStore.OUTCOME_COMPLETED);

        assertTrue(store.contains(5));
        assertFalse(store.contains(6));
    }

    @Test
    public void clearDropsEverythingThereIsToShow() {
        record(1, "URB-1001", PrintAgentHistoryStore.OUTCOME_COMPLETED);

        store.clear();

        assertTrue(store.page(10, 0).isEmpty());
        assertTrue(store.isEmpty());
    }
}
