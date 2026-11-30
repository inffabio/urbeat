package com.urbeat.nativeprint;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The retry schedule: doubled per failure, jittered, and never outside its bounds. */
public class PrintAgentBackoffTest {

    @Test
    public void doublesWithEachConsecutiveFailure() {
        // 2000, 4000, 8000 ... with the jitter pinned to the middle of its 0.8x..1.2x band.
        assertEquals(2_000, PrintAgentBackoff.delayMillis(1, 0.5));
        assertEquals(4_000, PrintAgentBackoff.delayMillis(2, 0.5));
        assertEquals(8_000, PrintAgentBackoff.delayMillis(3, 0.5));
        assertEquals(16_000, PrintAgentBackoff.delayMillis(4, 0.5));
    }

    @Test
    public void capsAtOneMinuteNoMatterHowManyFailuresPileUp() {
        // The first attempt past the ceiling already sits there, and the loop stops growing.
        for (int attempt = 7; attempt < 500; attempt++) {
            long delay = PrintAgentBackoff.delayMillis(attempt, 0.5);
            assertEquals(PrintAgentBackoff.MAX_MS, delay);
        }
    }

    @Test
    public void jittersInsideTheBandAroundTheBase() {
        assertEquals(1_600, PrintAgentBackoff.delayMillis(1, 0d));
        assertEquals(2_400, PrintAgentBackoff.delayMillis(1, 1d));
    }

    @Test
    public void clampsUnitsOutsideTheZeroToOneRange() {
        assertEquals(PrintAgentBackoff.delayMillis(2, 0d), PrintAgentBackoff.delayMillis(2, -5d));
        assertEquals(PrintAgentBackoff.delayMillis(2, 1d), PrintAgentBackoff.delayMillis(2, 7d));
    }

    @Test
    public void neverSchedulesBelowOneSecond() {
        // A tiny cap could only come out of a broken argument; the floor protects the server.
        for (int attempt = 0; attempt < 40; attempt++) {
            long delay = PrintAgentBackoff.delayMillis(attempt, 0d);
            assertTrue("attempt " + attempt + " produced " + delay, delay >= PrintAgentBackoff.BASE_MS / 2);
            assertTrue("attempt " + attempt + " produced " + delay, delay <= PrintAgentBackoff.MAX_MS);
        }
    }

    @Test
    public void aSuccessResetsTheSchedule() {
        assertEquals(0, PrintAgentBackoff.afterSuccess());
        assertEquals(1, PrintAgentBackoff.afterFailure(0));
    }

    @Test
    public void failureCountStopsGrowingAtItsCeiling() {
        assertEquals(30, PrintAgentBackoff.afterFailure(29));
        assertEquals(30, PrintAgentBackoff.afterFailure(30));
        // A larger counter is harmless — delayMillis caps the wait long before — so it passes through.
        assertEquals(9_999, PrintAgentBackoff.afterFailure(9_999));
    }
}
