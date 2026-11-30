package com.urbeat.nativeprint;

import org.json.JSONObject;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * One claimed job, exactly as the server handed it over.
 *
 * <p>The bytes are final: {@code EscPosRenderer} already expanded every copy and role into the
 * payload, so printing means writing {@link #payloadBase64} and nothing else. Multiplying by the
 * store's `copies` setting here would print each ticket twice.
 */
public final class PrintAgentJob {

    public final long cursor;
    public final String orderCode;
    public final int attemptCount;
    public final String claimToken;
    /** Lease expiry; 0 when the server's timestamp could not be read (see {@link #leaseExpired}). */
    public final long claimedUntilMillis;
    public final String payloadBase64;
    public final String payloadSha256;
    public final String targetSnapshotJson;

    private PrintAgentJob(
        long cursor,
        String orderCode,
        int attemptCount,
        String claimToken,
        long claimedUntilMillis,
        String payloadBase64,
        String payloadSha256,
        String targetSnapshotJson) {

        this.cursor = cursor;
        this.orderCode = orderCode;
        this.attemptCount = attemptCount;
        this.claimToken = claimToken;
        this.claimedUntilMillis = claimedUntilMillis;
        this.payloadBase64 = payloadBase64;
        this.payloadSha256 = payloadSha256;
        this.targetSnapshotJson = targetSnapshotJson;
    }

    /** {@code null} when the body is not a job, which the caller treats as an empty poll. */
    public static PrintAgentJob fromJson(JSONObject json) {
        if (json == null || !json.has("cursor") || !json.has("claimToken")) return null;

        return new PrintAgentJob(
            json.optLong("cursor", 0),
            json.optString("orderCode", ""),
            json.optInt("attemptCount", 0),
            json.optString("claimToken", ""),
            parseUtcMillis(json.optString("claimedUntilUtc", "")),
            json.optString("payloadBase64", ""),
            json.optString("payloadSha256", ""),
            json.optString("targetSnapshotJson", ""));
    }

    /**
     * The remains of a job whose printing was interrupted by the process dying: enough to
     * acknowledge it as ambiguous, and nothing else.
     */
    public static PrintAgentJob orphan(long cursor, String claimToken, long claimedUntilMillis) {
        return new PrintAgentJob(cursor, "", 0, claimToken, claimedUntilMillis, "", "", "");
    }

    /**
     * True when the lease is over, so an ack can only come back 409 and the job will be handed out
     * again. The local clock is not trusted for this decision on its own: phones drift, so the
     * server's timestamp is what counts and an unreadable one means "assume it still holds".
     */
    public boolean leaseExpired() {
        return claimedUntilMillis > 0 && System.currentTimeMillis() >= claimedUntilMillis;
    }

    /** Identifies this claim end to end; the server stores it, so it must be stable across retries. */
    public String operationKey() {
        return "print-agent:" + cursor + ":" + claimToken;
    }

    private static long parseUtcMillis(String iso) {
        if (iso == null || iso.isEmpty()) return 0;

        // System.Text.Json writes "2026-11-30T12:34:56.789Z"; some deployments trim the fraction or
        // use "+00:00". All four shapes are cheap to try and there is no java.time below API 26.
        String[] patterns = {
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
            "yyyy-MM-dd'T'HH:mm:ssXXX"
        };

        for (String pattern : patterns) {
            SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.US);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            format.setLenient(false);
            try {
                Date parsed = format.parse(iso);
                if (parsed != null) return parsed.getTime();
            } catch (ParseException ignored) {
                // Try the next shape.
            }
        }

        return 0;
    }
}
