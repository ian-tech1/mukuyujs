package com.mukuyujuniorschool.portal;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.AndroidJUnit4;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.File;
import java.security.KeyStore;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

@RunWith(AndroidJUnit4.class)
public final class AuthorizedWorkspaceCacheTest {
    private JSONObject emptySnapshot() throws JSONException {
        JSONObject snapshot = new JSONObject();
        String[] groups = {"grades", "streams", "subjects", "exams", "academicYears", "terms", "termDates", "gradingBands", "learners", "marks", "dailyAttendance", "learnerTermNotes"};
        for (String group : groups) snapshot.put(group, new JSONArray());
        return snapshot;
    }

    private JSONObject payload(String actorId) throws JSONException {
        JSONObject me = new JSONObject().put("id", actorId).put("active", true).put("role", "teacher").put("mustChangePassword", false);
        JSONObject workspace = new JSONObject().put("me", me).put("roleAccess", new JSONObject()).put("profile", new JSONObject());
        String[] arrays = {"grades", "streams", "subjects", "exams", "bands", "years", "terms", "termAssessments", "markControls", "calendars", "learners", "placements", "marks", "assignments", "subjectTeacherSlots", "termNotes", "subjectRemarks", "timetablePeriods", "timetableEntries", "timetableRooms", "timetableAvailability", "timetableRequirements", "subjectConstraints", "teacherContracts", "classConstraints", "lessonRelations", "timetableVersions", "timetableStates", "staff", "childIds"};
        for (String field : arrays) workspace.put(field, new JSONArray());
        workspace.put("familyReports", JSONObject.NULL);
        workspace.put("timetableAdminsCanEdit", false).put("timetableStaffAssignmentsEnabled", false);
        return new JSONObject().put("actorId", actorId).put("workspace", workspace).put("offlineSnapshot", emptySnapshot());
    }

    @Test
    public void validatorAcceptsAnActiveAccountAndRejectsAccountMismatchAndCredentials() throws Exception {
        String valid = payload("staff-129").toString();
        assertNotNull(AuthorizedWorkspaceValidator.validate("staff-129", valid));
        assertInvalid("staff-999", valid);

        JSONObject withCredential = payload("staff-129");
        withCredential.getJSONObject("workspace").getJSONObject("me").put("password", "should-never-be-cached");
        assertInvalid("staff-129", withCredential.toString());

        JSONObject inactive = payload("staff-129");
        inactive.getJSONObject("workspace").getJSONObject("me").put("active", false);
        assertInvalid("staff-129", inactive.toString());
    }

    @Test
    public void missingKeystoreKeyIsNotRegeneratedWhenEncryptedWorkspaceExists() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        try {
            store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString());
            long databaseBytesBefore = context.getDatabasePath("mukuyu_offline_cache.db").length();

            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            keyStore.deleteEntry("mukuyu.offline.cache.v1");

            try {
                store.getAuthorizedWorkspace();
                fail("A missing key must not be replaced while encrypted data exists.");
            } catch (java.security.GeneralSecurityException expected) {
                assertTrue(expected.getMessage().contains("key is missing"));
            }
            keyStore.load(null);
            assertFalse("The missing key must remain missing until explicit recovery.", keyStore.containsAlias("mukuyu.offline.cache.v1"));
            assertEquals(databaseBytesBefore, context.getDatabasePath("mukuyu_offline_cache.db").length());
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void legacyCiphertextEnvelopeRemainsReadable() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        String original = payload("staff-129").toString();
        try {
            store.saveAuthorizedWorkspace("staff-129", original);
            File databaseFile = context.getDatabasePath("mukuyu_offline_cache.db");
            SQLiteDatabase raw = SQLiteDatabase.openDatabase(databaseFile.getPath(), null, SQLiteDatabase.OPEN_READWRITE);
            try {
                byte[] versioned;
                try (Cursor cursor = raw.rawQuery("SELECT payload_cipher FROM authorized_workspace_cache WHERE id = 1", null)) {
                    assertTrue(cursor.moveToFirst());
                    versioned = cursor.getBlob(0);
                }
                assertEquals(1, versioned[0] & 0xff);
                assertEquals(12, versioned[1] & 0xff);
                byte[] legacy = new byte[versioned.length - 1];
                legacy[0] = versioned[1];
                System.arraycopy(versioned, 2, legacy, 1, versioned.length - 2);
                raw.execSQL("UPDATE authorized_workspace_cache SET payload_cipher = ? WHERE id = 1", new Object[]{legacy});
            } finally {
                raw.close();
            }
            assertEquals(original, store.getAuthorizedWorkspace());
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void tamperedCiphertextIsRejectedWithoutDeletingTheEncryptedRow() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        try {
            store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString());
            File databaseFile = context.getDatabasePath("mukuyu_offline_cache.db");
            SQLiteDatabase raw = SQLiteDatabase.openDatabase(databaseFile.getPath(), null, SQLiteDatabase.OPEN_READWRITE);
            byte[] cipher;
            try {
                try (Cursor cursor = raw.rawQuery("SELECT payload_cipher FROM authorized_workspace_cache WHERE id = 1", null)) {
                    assertTrue(cursor.moveToFirst());
                    cipher = cursor.getBlob(0);
                }
                cipher[cipher.length - 1] ^= 1;
                raw.execSQL("UPDATE authorized_workspace_cache SET payload_cipher = ? WHERE id = 1", new Object[]{cipher});
                try (Cursor updated = raw.rawQuery("SELECT payload_cipher FROM authorized_workspace_cache WHERE id = 1", null)) {
                    assertTrue(updated.moveToFirst());
                    assertArrayEquals("The modified ciphertext must be persisted before it is read.", cipher, updated.getBlob(0));
                }
            } finally {
                raw.close();
            }
            java.lang.reflect.Field databaseField = OfflineCacheStore.class.getDeclaredField("databaseInstance");
            databaseField.setAccessible(true);
            OfflineRoomDatabase activeDatabase = (OfflineRoomDatabase) databaseField.get(null);
            if (activeDatabase != null) activeDatabase.close();
            databaseField.set(null, null);
            store = new OfflineCacheStore(context);
            try {
                store.getAuthorizedWorkspace();
                fail("AES-GCM authentication must reject modified ciphertext.");
            } catch (java.security.GeneralSecurityException expected) {
                assertTrue(expected.getMessage() != null);
            }
            raw = SQLiteDatabase.openDatabase(databaseFile.getPath(), null, SQLiteDatabase.OPEN_READONLY);
            try (Cursor cursor = raw.rawQuery("SELECT payload_cipher FROM authorized_workspace_cache WHERE id = 1", null)) {
                assertTrue(cursor.moveToFirst());
                assertTrue(cursor.getBlob(0).length > 16);
            } finally {
                raw.close();
            }
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void forgetAllRemovesPendingGenericOutboxAndEncryptedWorkspace() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        try {
            store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString());
            store.enqueueLocalFirstOperation("school-1", "staff-129", "learner", "learner-7",
                "update", new JSONObject().put("name", "Test only"), null, null);
            assertEquals(1, store.countLocalFirstOperations("pending"));
            assertNotNull(store.getAuthorizedWorkspace());

            store.forgetAll();

            assertEquals(0, store.countLocalFirstOperations("pending"));
            assertNull(store.getAuthorizedWorkspace());
            assertEquals(0, store.pendingOperationCount());
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void rejectedHandoffKeepsPreviousEncryptedWorkspaceAndOfflineDataUntouched() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        JSONObject first = payload("staff-129");
        String firstJson = first.toString();
        String offlineSnapshot = "{\"offline\":true}";
        String enrollmentToken = "enrollment-token-test";
        try {
            store.saveAuthorizedWorkspace("staff-129", firstJson);
            store.saveSnapshot(offlineSnapshot, "2026-12-01T00:00:00Z", store.getCurrentAuthorizedActorHash());
            store.saveToken(enrollmentToken);
            String saved = store.getAuthorizedWorkspace();
            assertNotNull(saved);

            JSONObject invalid = payload("staff-129");
            invalid.getJSONObject("workspace").getJSONObject("me").put("password_hash", "not-allowed");
            try {
                store.saveAuthorizedWorkspace("staff-129", invalid.toString());
                fail("Credential-bearing handoff should be rejected.");
            } catch (JSONException expected) {
                // Validation fails before Room replacement.
            }

            OfflineCacheStore reopened = new OfflineCacheStore(context);
            assertEquals(saved, reopened.getAuthorizedWorkspace());
            assertEquals(offlineSnapshot, reopened.getSnapshot());
            assertEquals(enrollmentToken, reopened.getToken());
            assertTrue(reopened.getAuthorizedWorkspaceSavedAt() != null);
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void handoffCapturedBeforeClearCannotResurrectAuthorizedWorkspace() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        long handoffGeneration = OfflineCacheStore.currentAuthorizedWorkspaceGeneration();
        try {
            store.forgetAll();
            try {
                store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString(), handoffGeneration);
                fail("A pre-clear handoff must not restore deleted data.");
            } catch (java.security.GeneralSecurityException expected) {
                // The epoch check rejects queued callbacks from a page loaded before the clear.
            }
            assertEquals(null, store.getAuthorizedWorkspace());
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void unboundLegacyTokenIsNeverAdoptedAndAccountlessSnapshotRestoreIsRejected() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        try {
            String legacyToken = "legacy-enrollment-token";
            try {
                store.saveSnapshot("{\"legacy\":true}", "2026-12-01T00:00:00Z", null);
                fail("A snapshot must not be restored without a verified account workspace.");
            } catch (java.security.GeneralSecurityException expected) {
                // Unassigned backups cannot be installed as this phone's active account snapshot.
            }
            store.saveToken(legacyToken);

            store.saveAuthorizedWorkspace("staff-130", payload("staff-130").toString());

            assertNull(store.getSnapshot());
            assertNull(store.getSnapshotForActor("staff-130"));
            assertNull(store.getSavedAtForActor("staff-130"));
            assertNull(store.getToken());
            assertNull(store.getTokenForActor("staff-130"));
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void restoredSnapshotMustMatchTheCurrentlyVerifiedSchoolAccount() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        try {
            store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString());
            String actorHash = store.getCurrentAuthorizedActorHash();
            assertNotNull(actorHash);
            store.saveSnapshot("{\"current\":true}", "2026-12-01T00:00:00Z", actorHash);
            String otherActorHash = "0000000000000000000000000000000000000000000000000000000000000000";
            if (otherActorHash.equals(actorHash)) otherActorHash = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

            try {
                store.saveRestoredSnapshot("{\"foreign\":true}", "2026-12-02T00:00:00Z", otherActorHash);
                fail("A backup for another account must not replace this account's snapshot.");
            } catch (java.security.GeneralSecurityException expected) {
                // The comparison and write gate preserve the current offline snapshot.
            }
            assertEquals("{\"current\":true}", store.getSnapshotForActor("staff-129"));

            store.saveRestoredSnapshot("{\"restored\":true}", "2026-12-03T00:00:00Z", actorHash);
            assertEquals("{\"restored\":true}", store.getSnapshotForActor("staff-129"));
        } finally {
            store.forgetAll();
        }
    }

    @Test
    public void independentlyLoadedModuleSnapshotsPersistEncryptedAndRemainActorBound() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        OfflineCacheStore store = new OfflineCacheStore(context);
        store.forgetAll();
        try {
            store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString());
            String workspaceSavedAt = store.getAuthorizedWorkspaceSavedAt();
            String feedback = "[{\"id\":\"fb-1\",\"learnerName\":\"Test Learner\",\"message\":\"Test only\"}]";
            store.saveAuthorizedModule("staff-129", "parent_feedback", feedback,
                OfflineCacheStore.currentAuthorizedWorkspaceGeneration());

            OfflineCacheStore reopened = new OfflineCacheStore(context);
            JSONObject cached = new JSONObject(reopened.getAuthorizedModule("staff-129", "parent_feedback", 7L * 24L * 60L * 60L * 1000L));
            assertEquals("Test Learner", cached.getJSONArray("data").getJSONObject(0).getString("learnerName"));
            assertEquals(workspaceSavedAt, reopened.getAuthorizedWorkspaceSavedAt());
            assertEquals(null, reopened.getAuthorizedModule("staff-130", "parent_feedback", 7L * 24L * 60L * 60L * 1000L));
            assertEquals(null, reopened.getAuthorizedModule("staff-129", "unknown_module", 7L * 24L * 60L * 60L * 1000L));

            reopened.saveAuthorizedModule("staff-129", "communications_inbox", "[]",
                OfflineCacheStore.currentAuthorizedWorkspaceGeneration());
            reopened.saveAuthorizedModule("staff-129", "communications_sent", "[]",
                OfflineCacheStore.currentAuthorizedWorkspaceGeneration());
            assertNotNull(reopened.getAuthorizedModule("staff-129", "communications_inbox", 7L * 24L * 60L * 60L * 1000L));
            assertNotNull(reopened.getAuthorizedModule("staff-129", "communications_sent", 7L * 24L * 60L * 60L * 1000L));

            try {
                reopened.saveAuthorizedModule("staff-129", "unknown_module", "{}",
                    OfflineCacheStore.currentAuthorizedWorkspaceGeneration());
                fail("Unapproved module keys must not enter the local cache.");
            } catch (JSONException expected) {
                // The allowlist rejects unknown module names before writing.
            }
        } finally {
            store.forgetAll();
        }
    }

    private static void assertInvalid(String actorId, String raw) throws Exception {
        try {
            AuthorizedWorkspaceValidator.validate(actorId, raw);
            fail("Unsafe authorized workspace payload should be rejected.");
        } catch (JSONException expected) {
            // Expected fail-closed validation.
        }
    }
}
