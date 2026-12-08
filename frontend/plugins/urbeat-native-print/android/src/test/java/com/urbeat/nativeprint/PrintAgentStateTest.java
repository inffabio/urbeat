package com.urbeat.nativeprint;

import static org.junit.Assert.assertEquals;

import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Test;

/**
 * The bridge between the background service and the screen: the standalone app asks the history to
 * be re-read whenever a ticket is recorded, even while the service runs with no screen attached.
 */
public class PrintAgentStateTest {

    @Test
    public void tellsEveryListenerWhenTheHistoryChanged() {
        AtomicInteger calls = new AtomicInteger();
        PrintAgentState.Listener listener = new PrintAgentState.Listener() {
            @Override
            public void onStatusChanged() {
            }

            @Override
            public void onJobFinished(long cursor, String orderCode, String outcome, String message) {
            }

            @Override
            public void onHistoryChanged() {
                calls.incrementAndGet();
            }
        };

        PrintAgentState.addListener(listener);
        try {
            PrintAgentState.historyChanged();
        } finally {
            PrintAgentState.removeListener(listener);
        }

        assertEquals(1, calls.get());
    }
}
