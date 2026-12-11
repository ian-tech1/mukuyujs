package com.mukuyujuniorschool.portal;

import org.junit.Test;
import java.security.GeneralSecurityException;
import javax.crypto.AEADBadTagException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class OfflineEnrollmentDiagnosticsTest {
    @Test
    public void staleNonceGetsActionableMessageAndGenericToastIsReplaced() {
        String diagnostic = OfflineEnrollmentDiagnostics.forRejection("stale page nonce");
        assertTrue(diagnostic.contains("Reload the portal"));
        assertEquals(diagnostic, OfflineEnrollmentDiagnostics.messageForToast(
            OfflineEnrollmentDiagnostics.GENERIC_SAVE_FAILURE, diagnostic));
    }

    @Test
    public void accountSwitchWithPendingEditsExplainsHowToRecover() {
        String diagnostic = OfflineEnrollmentDiagnostics.forException(new GeneralSecurityException(
            "The signed-in account changed while offline edits are pending."));
        assertTrue(diagnostic.contains("different account"));
        assertTrue(diagnostic.contains("sync them"));
    }

    @Test
    public void unrelatedToastIsNotReplacedByEnrollmentDetails() {
        String original = "A document could not be downloaded.";
        assertEquals(original, OfflineEnrollmentDiagnostics.messageForToast(original, "private diagnostic"));
    }

    @Test
    public void messagesNeverIncludeTokenOrAccountValues() {
        String token = "SECRET-TOKEN-VALUE";
        String account = "private-user-id";
        String diagnostic = OfflineEnrollmentDiagnostics.forRejection("invalid token format: " + token + account);
        assertFalse(diagnostic.contains(token));
        assertFalse(diagnostic.contains(account));
        assertTrue(diagnostic.contains("Reload the portal"));
    }

    @Test
    public void encryptedStorageFailuresUseSafeSpecificCategoriesAndPreserveDataGuidance() {
        OfflineCacheStore.KeyUnavailableException missingKey =
            new OfflineCacheStore.KeyUnavailableException("keystore_key_missing_with_saved_data");
        String message = OfflineEnrollmentDiagnostics.forException(missingKey);
        assertTrue(message.contains("pending changes were not erased or re-keyed"));
        assertTrue(message.contains("Keep this app installed"));
        assertEquals("keystore_key_missing_with_saved_data", OfflineEnrollmentDiagnostics.safeFailureCode(missingKey));

        Exception invalidTag = new Exception("SECRET-ROW-CONTENT", new AEADBadTagException("private payload"));
        assertEquals("ciphertext_authentication_failed", OfflineEnrollmentDiagnostics.safeFailureCode(invalidTag));
        assertFalse(OfflineEnrollmentDiagnostics.forException(invalidTag).contains("SECRET-ROW-CONTENT"));
        assertFalse(OfflineEnrollmentDiagnostics.forException(invalidTag).contains("private payload"));
    }
}
