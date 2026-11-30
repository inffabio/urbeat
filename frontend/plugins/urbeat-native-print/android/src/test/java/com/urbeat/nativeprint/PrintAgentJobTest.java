package com.urbeat.nativeprint;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** Reading a claimed job off the wire, and the lease rule that decides whether an ack is pointless. */
public class PrintAgentJobTest {

    private static JSONObject jobJson() throws Exception {
        return new JSONObject("{"
            + "\"cursor\":42,"
            + "\"orderCode\":\"URB-1042\","
            + "\"attemptCount\":1,"
            + "\"claimToken\":\"claim-1\","
            + "\"claimedUntilUtc\":\"2099-01-01T00:00:00.000Z\","
            + "\"payloadBase64\":\"GkAb\","
            + "\"payloadSha256\":\"abc\","
            + "\"targetSnapshotJson\":\"{\\\"PrinterName\\\":\\\"POS-58\\\"}\""
            + "}");
    }

    @Test
    public void readsEveryFieldTheAckNeeds() throws Exception {
        PrintAgentJob job = PrintAgentJob.fromJson(jobJson());

        assertNotNull(job);
        assertEquals(42, job.cursor);
        assertEquals("URB-1042", job.orderCode);
        assertEquals(1, job.attemptCount);
        assertEquals("claim-1", job.claimToken);
        assertEquals("GkAb", job.payloadBase64);
        assertEquals("abc", job.payloadSha256);
        assertTrue(job.claimedUntilMillis > 0);
    }

    @Test
    public void treatsAnythingWithoutCursorAndClaimAsAnEmptyPoll() throws Exception {
        assertNull(PrintAgentJob.fromJson(null));
        assertNull(PrintAgentJob.fromJson(new JSONObject("{}")));
        assertNull(PrintAgentJob.fromJson(new JSONObject("{\"cursor\":1}")));
        assertNull(PrintAgentJob.fromJson(new JSONObject("{\"claimToken\":\"c\"}")));
    }

    @Test
    public void acceptsEveryTimestampShapeTheServerCanWrite() throws Exception {
        // The shapes without a fraction carry no milliseconds, so they land on the whole second.
        String[][] shapes = {
            { "2026-11-30T12:34:56.789Z", "1796042096789" },
            { "2026-11-30T12:34:56Z", "1796042096000" },
            { "2026-11-30T12:34:56.789+00:00", "1796042096789" },
            { "2026-11-30T12:34:56+00:00", "1796042096000" },
        };

        for (String[] shape : shapes) {
            JSONObject json = jobJson().put("claimedUntilUtc", shape[0]);
            PrintAgentJob job = PrintAgentJob.fromJson(json);
            assertNotNull("shape " + shape[0], job);
            assertEquals("shape " + shape[0], Long.parseLong(shape[1]), job.claimedUntilMillis);
        }
    }

    @Test
    public void anUnreadableTimestampMeansTheLeaseStillHolds() throws Exception {
        PrintAgentJob job = PrintAgentJob.fromJson(jobJson().put("claimedUntilUtc", "amanha de manha"));

        assertNotNull(job);
        assertEquals(0, job.claimedUntilMillis);
        assertFalse(job.leaseExpired());
    }

    @Test
    public void anElapsedLeaseIsExpiredButAFutureOneIsNot() {
        long past = System.currentTimeMillis() - 60_000;
        long future = System.currentTimeMillis() + 60_000;

        assertTrue(PrintAgentJob.orphan(1, "c", past).leaseExpired());
        assertFalse(PrintAgentJob.orphan(1, "c", future).leaseExpired());
    }

    @Test
    public void theOperationKeyStaysStableAcrossRetriesOfTheSameClaim() {
        PrintAgentJob first = PrintAgentJob.orphan(42, "claim-1", 0);
        PrintAgentJob again = PrintAgentJob.orphan(42, "claim-1", 0);
        PrintAgentJob newer = PrintAgentJob.orphan(42, "claim-2", 0);

        assertEquals("print-agent:42:claim-1", first.operationKey());
        assertEquals(first.operationKey(), again.operationKey());
        assertFalse(first.operationKey().equals(newer.operationKey()));
    }

    @Test
    public void theOrphanCarriesOnlyWhatAnAckNeeds() {
        PrintAgentJob orphan = PrintAgentJob.orphan(7, "claim-9", 1234);

        assertEquals(7, orphan.cursor);
        assertEquals("claim-9", orphan.claimToken);
        assertEquals(1234, orphan.claimedUntilMillis);
        assertEquals("", orphan.payloadBase64);
        assertEquals("", orphan.payloadSha256);
    }
}
