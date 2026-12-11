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
        if (detail != null && detail.contains("offline edits are pending")) {
            return "Offline changes for a different account are still pending. Sign in to that account and sync them before switching users.";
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
