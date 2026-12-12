package com.mukuyujuniorschool.portal;

import java.security.GeneralSecurityException;

/** Converts internal enrollment failure categories into credential-safe UI guidance. */
final class OfflineEnrollmentDiagnostics {
    static final String GENERIC_SAVE_FAILURE = "The phone could not save its encrypted offline authorization.";

    private OfflineEnrollmentDiagnostics() { }

    static String forRejection(String reason) {
        if ("untrusted page".equals(reason)) {
            return "Open the official school portal inside the Mukuyu app, then try again.";
        }
        if ("stale page nonce".equals(reason)) {
            return "The secure portal link expired. Reload the portal in the app and try again.";
        }
        if ("missing account identifier".equals(reason)) {
            return "Your signed-in account was not available. Sign in again, reload the portal, and retry.";
        }
        if ("invalid token format".equals(reason)) {
            return "The server returned an invalid offline authorization. Check your connection and retry.";
        }
        if ("encrypted store unavailable".equals(reason)) {
            return "Encrypted offline storage is not ready. Restart the app and try again.";
        }
        return "Offline authorization could not be saved. Reload the portal in the app and retry.";
    }

    static String forException(Exception exception) {
        String detail = exception == null ? null : exception.getMessage();
        if (detail != null && detail.contains("local cache was cleared")) {
            return "Offline data was cleared on this phone. Reload the school portal and sign in again before saving offline records.";
        }
        if (detail != null && detail.contains("offline edits are pending")) {
            return "Offline changes for a different account are still pending. Sign in to that account and sync them before switching users.";
        }
        if (detail != null && detail.contains("key generation failed")) {
            return "Android could not initialize its secure storage key. Restart the phone and retry; existing local records were preserved.";
        }
        if (detail != null && detail.contains("key could not be opened")) {
            return "Android could not open its existing secure storage key. Existing local records were preserved; sign in again after restarting the phone.";
        }
        if (detail != null && (detail.toLowerCase(java.util.Locale.ROOT).contains("permanently invalidated")
            || detail.toLowerCase(java.util.Locale.ROOT).contains("key is invalid"))) {
            return "The phone's secure storage key changed or was invalidated by a device-security change. Existing local records were preserved; reconnect and sign in again to recover securely.";
        }
        if (detail != null && detail.toLowerCase(java.util.Locale.ROOT).contains("user not authenticated")) {
            return "Unlock the phone, reopen the app, and sign in again so Android can use secure offline storage.";
        }
        if (detail != null) {
            String lower = detail.toLowerCase(java.util.Locale.ROOT);
            if (lower.contains("database is locked") || lower.contains("database busy")) {
                return "The local offline database is busy finishing another operation. Keep the app open, then retry; saved records were preserved.";
            }
            if (lower.contains("disk full") || lower.contains("no space") || lower.contains("database or disk is full")) {
                return "The phone has insufficient storage for encrypted offline authorization. Free some space and retry; saved records were preserved.";
            }
            if (lower.contains("database") || lower.contains("sqlite") || lower.contains("room")) {
                return "The local offline database could not save the authorization. Restart the app and retry; saved records and pending edits were preserved.";
            }
        }
        if (detail != null && (detail.contains("encrypted offline cache is invalid")
            || detail.contains("encrypted offline cache is incomplete"))) {
            return "Existing encrypted offline data could not be verified. It was preserved; reconnect and sign in again without clearing the app data.";
        }
        if (detail != null && detail.contains("portal workspace")) {
            return "The authorized offline data was rejected by local validation. Refresh the school portal and try the automatic save again.";
        }
        if (exception instanceof GeneralSecurityException) {
            return "Android encrypted storage rejected the authorization. Restart the phone and try again.";
        }
        return "Android could not write the encrypted authorization. Check free phone storage, restart the app, and retry.";
    }

    static String messageForToast(String originalMessage, String diagnosticMessage) {
        if (GENERIC_SAVE_FAILURE.equals(originalMessage) && diagnosticMessage != null && !diagnosticMessage.isEmpty()) {
            return diagnosticMessage;
        }
        return originalMessage;
    }
}
