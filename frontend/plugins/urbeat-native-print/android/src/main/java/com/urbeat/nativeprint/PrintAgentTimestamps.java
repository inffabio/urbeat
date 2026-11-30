package com.urbeat.nativeprint;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Timestamps as the dashboard reads them.
 *
 * <p>The screen formats São Paulo time through the app's own helpers, which take an instant; the
 * agent therefore reports "when" in UTC ISO-8601 and never a pre-formatted local string. minSdk 24
 * has no {@code java.time}, so this is the old formatter.
 */
public final class PrintAgentTimestamps {

    private static final String PATTERN = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'";

    private PrintAgentTimestamps() {
    }

    public static String toIsoUtc(long millis) {
        SimpleDateFormat format = new SimpleDateFormat(PATTERN, Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date(millis));
    }
}
