package com.mukuyujuniorschool.portal;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Chooses a refreshed offline snapshot only when its account binding is verified and it is newer. */
final class OfflineSnapshotSelectionPolicy {
    private OfflineSnapshotSelectionPolicy() { }

    static boolean shouldUseNewerOfflineSnapshot(boolean actorMatches, String snapshotSavedAt, String workspaceSavedAt) {
        if (!actorMatches || snapshotSavedAt == null || snapshotSavedAt.trim().isEmpty()) return false;
        Long snapshotTime = parse(snapshotSavedAt);
        if (snapshotTime == null) return false;
        if (workspaceSavedAt == null || workspaceSavedAt.trim().isEmpty()) return true;
        Long workspaceTime = parse(workspaceSavedAt);
        return workspaceTime != null && snapshotTime > workspaceTime;
    }

    private static Long parse(String value) {
        try {
            SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            format.setLenient(false);
            Date parsed = format.parse(value);
            return parsed == null ? null : parsed.getTime();
        } catch (Exception invalidTimestamp) {
            return null;
        }
    }
}
