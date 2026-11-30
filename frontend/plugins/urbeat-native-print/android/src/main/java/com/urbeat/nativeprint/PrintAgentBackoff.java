package com.urbeat.nativeprint;

/**
 * How long the agent waits after a failed poll.
 *
 * <p>A dropped poll is usually the store's router blinking, not a dead server, so the first retry
 * comes quickly and the interval doubles up to a minute. The random factor keeps a shop that lost
 * Wi-Fi from hammering the API in lockstep with every other shop when the link returns.
 *
 * <p>The waiting interval for an *empty* queue is fixed and lives in the service: an idle queue is
 * not a failure, and stretching it to a minute would mean the receipt arrives a minute after the
 * order was accepted.
 */
public final class PrintAgentBackoff {

    public static final long BASE_MS = 2_000;
    public static final long MAX_MS = 60_000;

    private PrintAgentBackoff() {
    }

    /**
     * Delay for the n-th consecutive failure (1 = first).
     *
     * @param failureAttempt how many polls have failed in a row, already incremented for this one
     * @param randomUnit     a value in [0, 1); callers pass {@code Math.random()} so the schedule is
     *                       testable without sleeping
     */
    public static long delayMillis(int failureAttempt, double randomUnit) {
        int exponent = Math.max(0, failureAttempt - 1);
        long base = BASE_MS;
        // 2^5 * 2 s is already above the ceiling; shifting further would overflow the long.
        for (int i = 0; i < exponent && base < MAX_MS; i++) {
            base *= 2;
        }
        long capped = Math.min(base, MAX_MS);

        double unit = Math.max(0d, Math.min(1d, randomUnit));
        long jittered = Math.round(capped * (0.8d + 0.4d * unit));
        return Math.max(BASE_MS / 2, Math.min(MAX_MS, jittered));
    }

    /** Resets the schedule after the first successful response. */
    public static int afterSuccess() {
        return 0;
    }

    public static int afterFailure(int currentAttempt) {
        return currentAttempt >= 30 ? currentAttempt : currentAttempt + 1;
    }
}
