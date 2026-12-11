package com.mukuyujuniorschool.portal;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import androidx.test.runner.AndroidJUnit4;

import static org.junit.Assert.assertEquals;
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
    public void rejectedHandoffKeepsPreviousEncryptedWorkspaceAndOfflineSnapshotUntouched() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            JSONObject first = payload("staff-129");
            String firstJson = first.toString();
            String snapshot = "{\"offline\":true}";
            String token = "enrollment-token-test";
            store.saveAuthorizedWorkspace("staff-129", firstJson);
            store.saveSnapshot(snapshot, "2026-12-01T00:00:00Z", store.getCurrentAuthorizedActorHash());
            store.saveToken(token);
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

            OfflineCacheStore reopened = fixture.newStore();
            assertEquals(saved, reopened.getAuthorizedWorkspace());
            assertEquals(snapshot, reopened.getSnapshot());
            assertEquals(token, reopened.getToken());
            assertTrue(reopened.getAuthorizedWorkspaceSavedAt() != null);
        }
    }

    @Test
    public void authenticatedTokenCanBeSavedBeforeWorkspaceHandoff() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            String actorId = "staff-129";
            String token = "authenticated-enrollment-token-test";

            store.saveTokenForActor(token, actorId);
            assertNull(store.getTokenForActor(actorId));

            store.saveAuthorizedWorkspace(actorId, payload(actorId).toString());
            assertEquals(token, store.getTokenForActor(actorId));
        }
    }

    @Test
    public void queuedLocalFirstWorkCannotBeReboundWhenWorkspaceIsMissing() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            store.enqueueLocalFirstOperation("school-1", "staff-129", "learner", "learner-1",
                "update", new JSONObject().put("name", "Test learner"), null, null);

            try {
                store.saveTokenForActor("another-account-token", "staff-130");
                fail("A token for another account must not be saved while unbound edits remain queued.");
            } catch (java.security.GeneralSecurityException expected) {
                // The existing encrypted operation remains bound to its original actor.
            }

            assertEquals(1, store.countLocalFirstOperations(OfflineCacheStore.OP_PENDING));
            assertNull(store.getTokenForActor("staff-130"));
        }
    }

    @Test
    public void handoffCapturedBeforeExplicitClearCannotResurrectWorkspace() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            long handoffGeneration = OfflineCacheStore.currentAuthorizedWorkspaceGeneration();
            store.forgetAll();
            try {
                store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString(), handoffGeneration);
                fail("A pre-clear handoff must not restore deleted data.");
            } catch (java.security.GeneralSecurityException expected) {
                // The generation check rejects callbacks from a page loaded before the explicit clear.
            }
            assertNull(store.getAuthorizedWorkspace());
        }
    }

    @Test
    public void unboundLegacyTokenIsNeverAdoptedAndAccountlessSnapshotRestoreIsRejected() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            String legacyToken = "legacy-offline-token";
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
        }
    }

    @Test
    public void restoredSnapshotMustMatchTheCurrentlyVerifiedSchoolAccount() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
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
                // The account check preserves the current snapshot.
            }
            assertEquals("{\"current\":true}", store.getSnapshotForActor("staff-129"));

            store.saveRestoredSnapshot("{\"restored\":true}", "2026-12-03T00:00:00Z", actorHash);
            assertEquals("{\"restored\":true}", store.getSnapshotForActor("staff-129"));
        }
    }

    @Test
    public void independentlyLoadedModuleSnapshotsPersistEncryptedAndRemainActorBound() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            store.saveAuthorizedWorkspace("staff-129", payload("staff-129").toString());
            String workspaceSavedAt = store.getAuthorizedWorkspaceSavedAt();
            String feedback = "[{\"id\":\"fb-1\",\"learnerName\":\"Test Learner\",\"message\":\"Test only\"}]";
            store.saveAuthorizedModule("staff-129", "parent_feedback", feedback,
                OfflineCacheStore.currentAuthorizedWorkspaceGeneration());

            OfflineCacheStore reopened = fixture.newStore();
            JSONObject cached = new JSONObject(reopened.getAuthorizedModule("staff-129", "parent_feedback", 7L * 24L * 60L * 60L * 1000L));
            assertEquals("Test Learner", cached.getJSONArray("data").getJSONObject(0).getString("learnerName"));
            assertEquals(workspaceSavedAt, reopened.getAuthorizedWorkspaceSavedAt());
            assertNull(reopened.getAuthorizedModule("staff-130", "parent_feedback", 7L * 24L * 60L * 60L * 1000L));
            assertNull(reopened.getAuthorizedModule("staff-129", "unknown_module", 7L * 24L * 60L * 60L * 1000L));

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
