package com.mukuyujuniorschool.portal;

import android.database.sqlite.SQLiteException;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import java.security.GeneralSecurityException;
import java.security.UnrecoverableKeyException;
import javax.crypto.AEADBadTagException;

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
        if (hasCause(exception, OfflineCacheStore.KeyUnavailableException.class)
            || hasCause(exception, KeyPermanentlyInvalidatedException.class)
            || hasCause(exception, UnrecoverableKeyException.class)
            || hasCause(exception, AEADBadTagException.class)) {
            return "The original encryption key or saved-data check failed. Existing offline records and pending changes were not erased or re-keyed. Keep this app installed and contact Mukuyu support before clearing storage or reinstalling.";
        }
        if (hasCause(exception, SQLiteException.class)) {
            return "The local database could not confirm the authorization save. No success was reported. Keep the app installed and retry after checking available phone storage.";
        }
        if (exception instanceof GeneralSecurityException) {
            return "Android encrypted storage could not confirm the authorization save. No local records or pending changes were intentionally removed. Keep the app installed and retry after restarting the phone.";
        }
        return "Android could not confirm the encrypted authorization save. No success was reported. Check free phone storage, restart the app, and retry.";
    }

    /** A safe, low-cardinality diagnostic label; never includes exception messages or user data. */
    static String safeFailureCode(Exception exception) {
        for (Throwable current = exception; current != null; current = current.getCause()) {
            if (current instanceof OfflineCacheStore.KeyUnavailableException) {
                return ((OfflineCacheStore.KeyUnavailableException) current).reasonCode;
            }
            if (current instanceof KeyPermanentlyInvalidatedException) return "keystore_key_invalidated";
            if (current instanceof UnrecoverableKeyException) return "keystore_key_unrecoverable";
            if (current instanceof AEADBadTagException) return "ciphertext_authentication_failed";
            if (current instanceof SQLiteException) return "room_storage_failure";
            if (current instanceof GeneralSecurityException) return "cryptographic_operation_failed";
        }
        return "offline_storage_operation_failed";
    }

    private static boolean hasCause(Throwable failure, Class<?> type) {
        for (Throwable current = failure; current != null; current = current.getCause()) {
            if (type.isInstance(current)) return true;
        }
        return false;
    }

    static String messageForToast(String originalMessage, String diagnosticMessage) {
        if (GENERIC_SAVE_FAILURE.equals(originalMessage) && diagnosticMessage != null && !diagnosticMessage.isEmpty()) {
            return diagnosticMessage;
        }
        return originalMessage;
    }
}
