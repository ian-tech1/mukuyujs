# Native sync — Android integration contract (archive, guardian contacts, duplicates)

Server-side semantics for the Android offline client. Everything remains
OFF by default (`native_sync_settings`, switched on by the super admin in
portal Settings → Offline sync; `NATIVE_SYNC_ENABLED=false` is only a kill switch);
test-account-only enrolment still applies (see
`docs/test-enrolment-enablement.md`). Registry version stays 1: the
guardian-contacts entity is additive and lands before first real enrolment,
so already-bootstrapped test devices should re-bootstrap after this tranche.

## 1. Learner archive (tombstone op) and status changes

- A push operation `{entity: "learners", kind: "delete", key: "<learnerId>",
  data: null}` **archives** the learner. It never hard-deletes.
  - Permission re-check at apply time: school admin, or class teacher of the
    learner's current stream (mirrors web `deleteLearner`). Anyone else gets
    per-op `rejected` / `PERMISSION_DENIED`.
  - Effect: `learners.status = 'archived'`, linked logins deactivated
    (`users.active = false`, session version bumped), `learner_archived`
    audit row, staff-directory side effect captured.
  - Capture/result: the change log records an **upsert of the archived row**
    (not a tombstone), and the push result is `applied` with
    `data.status === "archived"`, new `version`/`hash`/`seq`. Other devices
    converge via pull/bootstrap on the archived row; the client should treat
    an applied delete-op result as "archived on server" and keep the local
    row with status `archived` (hidden from active lists), not purge it.
  - Already archived at the client's base version: convergent `applied`
    no-op (same version). Stale base version: explicit `VERSION_CONFLICT`
    (status is identity-class; it never field-merges).
- Status-change upserts are also accepted: send the full learner row with
  `status: "archived"` to archive (admin, or class teacher of current +
  target stream), or `status: "active"` to restore (**true super admin
  only**, mirroring web restore; admin/class-teacher restore is
  `PERMISSION_DENIED`). Restore reactivates linked logins.
  - New learners must be created `active`; create-archived and unknown
    status values are `VALIDATION_FAILED`.

## 2. Guardian contacts entity

`guardian_contacts` is now a registry entity (20th), pushable, with
bootstrap + delta pull + web/legacy capture.

- Fields (full row on upsert): `id`, `learnerId`, `name`, `relationship`,
  `phone`, `email`, `preferredChannel` (`phone` | `email` | `in_person`),
  `notes`. `created_by`/`updated_at` never sync.
- Access policy mirrors the web (`requireLearnerContactAccess`): **school
  admins and the learner's class teacher / DOS only**. Parents and students
  never receive contacts — not even for their own child — and cannot write
  them. A subject/HOD teacher without a class-teacher/DOS assignment to the
  learner's stream receives nothing for that learner.
- Bootstrap/pull scope is stream-based via scope columns populated from the
  learner row at capture/push/seed time.
- Push rules: upsert requires an **active** learner; a contact cannot move
  between learners (`VALIDATION_FAILED`; delete + create instead); delete is
  allowed for archived learners (cleanup) with the same permission check.
  Audit actions: `guardian_contact_saved` / `guardian_contact_deleted`.
- Web saves capture in the same transaction; class-learner hard delete
  captures contact tombstones (cascade) with stream scope preserved.
  Row-state seeding/reconciliation cover the entity like any other.

## 3. Duplicate confirmation and assigned admission number

Already supported server-side and now covered by an explicit contract test:

- Creating a learner whose name/grade/stream/gender matches an existing
  active learner returns per-op `conflict` / `POSSIBLE_DUPLICATE_LEARNER`
  (with the existing learner in `serverData` when the actor may view it).
- To proceed, resend as a **new operation id** with
  `confirmNotDuplicate: true` in the operation envelope (it is part of the
  idempotency payload hash, so reusing the old operation id with the flag
  flipped is `IDEMPOTENCY_KEY_REUSE`).
- If the create omits `admissionNumber` (or sends null), the server assigns
  one and returns it in **both** `assigned.admissionNumber` and
  `data.admissionNumber`; the stored row carries the same value. A manually
  requested number that is taken conflicts as `ADMISSION_NUMBER_TAKEN` with
  `assigned.admissionNumberSuggestion` — never silently renumbered.
