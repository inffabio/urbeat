package com.urbeat.nativeprint;

import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;

/**
 * How this phone introduces itself: the seller sees the name on the dashboard and the server keeps
 * the app version, so both have to come from the host app rather than from this library module.
 */
public final class PrintAgentDevice {

    /** The server caps the name at 120 characters; a model name is far shorter, but trim anyway. */
    private static final int MAX_NAME_LENGTH = 60;
    private static final int MAX_VERSION_LENGTH = 40;

    private PrintAgentDevice() {
    }

    /** "SM-A125M" and the like — recognisable to the seller among their own phones. */
    public static String name() {
        String manufacturer = safe(Build.MANUFACTURER);
        String model = safe(Build.MODEL);
        String label = model.isEmpty() ? manufacturer : model;
        if (label.isEmpty()) return "Celular Android";
        return label.length() <= MAX_NAME_LENGTH ? label : label.substring(0, MAX_NAME_LENGTH);
    }

    /**
     * The host app's {@code versionName}. Inside a library, {@code BuildConfig} would report the
     * library's own version, which is not what the dashboard should show.
     */
    public static String versionName(Context context) {
        try {
            String version = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), 0)
                .versionName;
            if (version == null) return "";
            return version.length() <= MAX_VERSION_LENGTH ? version : version.substring(0, MAX_VERSION_LENGTH);
        } catch (PackageManager.NameNotFoundException error) {
            return "";
        }
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }
}
