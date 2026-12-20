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

## 4. Registry v2 entities (tranche C)

Server registry version is now **2**. Capabilities advertises
`registryVersion: 2` and `registryEntities` (31 names). Bootstrap and pull
accept an optional `registryVersion` declaration:

- **Absent/invalid declaration = v1.** The current Android release keeps
  receiving exactly the original 20 entities; v2 rows/changes are never
  sent to it. Do not declare `registryVersion: 2` until local tables and
  mapping for **all 11** v2 entities exist, or bootstrap completeness
  checks will fail.
- **Upgrade = one re-bootstrap.** Pre-existing v2 rows have seeded
  row-state but no change-log entries, so a v2 client must re-bootstrap
  once to baseline them (preserve PIN, outbox and local data as the
  existing self-heal does; queued v1 operations still push normally).
- A bootstrap run cannot switch registry version mid-run; the signed
  cursor carries the version and a conflicting declaration is rejected.

New entities (key fields in brackets):

| Entity | Key | Offline write |
| --- | --- | --- |
| `timetable_periods` | `[id]` | read-only this tranche |
| `timetable_entries` | `[id]` | read-only this tranche |
| `homework_tasks` | `[id]` | create; edit title/instructions/dueDate; delete (creator/admin) |
| `homework_progress` | `[taskId, learnerId]` | upsert status (staff, own student, linked parent) |
| `school_events` | `[id]` | create/edit/delete with calendar privilege; audience immutable |
| `textbook_assignments` | `[id]` | create; delete own/admin; no edit (delete + reassign) |
| `notifications` | `[id]` | compose direct/staff/all-parents/family-newsletter (see limits); delete super admin only |
| `notification_recipients` | `[notificationId, userId]` | mark own read only (monotonic, field-merges) |
| `parent_meeting_requests` | `[id]` | parent create; staff respond (status/staffResponse) |
| `qr_parent_feedback` | `[id]` | staff reply/status only; never create/delete |
| `documents` | `[id]` | metadata only; delete uploader/admin; upload via endpoint |

Mapping notes:

- **Timetable** arrives only for published year/term scopes (managers see
  drafts; teachers only own/assigned-class lessons). Publish/unpublish
  emits a `rescope` marker, so the next pull returns
  `rebootstrap_required` — handle it as a normal re-baseline, not an error.
  Lesson editing stays online until its conflict/published-state design.
- **Homework** create seeds `pending` progress for every active learner in
  the grade/stream server-side; those progress rows arrive via pull, so
  the creating device should not invent its own progress rows. Task
  grade/stream/subject/year/term are immutable offline.
- **Notifications inbox** = join `notifications` with own
  `notification_recipients` rows (read state lives on the recipient row).
  A recipient tombstone means the message was deleted: drop the inbox row
  even if the notification row itself is still held as sender. Offline
  compose limits: direct messages, all-staff, all-parents (admin),
  all-family newsletter (admin), and parent→assigned-teacher messages.
  Class-parent notices and class newsletters cannot be represented in the
  synced fields yet and are rejected with a clear message — keep those
  online-only in the UI. Sent messages are immutable.
- **Meetings**: parent creates `pending` with empty `staffResponse`;
  staff update only `status` (`accepted`/`declined`/`follow_up`) and
  `staffResponse`. Students receive none.
- **Feedback** is staff-only and `parentEmail` never syncs. An offline
  reply is recorded on sync but does **not** email the parent (the web
  reply flow sends email); surface that in the UI.
- **Documents**: metadata syncs (title, filename, kind, mimeType,
  sizeBytes, contentHash, visibility, learnerId, uploadedBy, createdAt);
  bytes never bulk-sync. Fetch content on demand:
  `GET /api/native/v1/documents/{id}/content` (device bearer token;
  `?disposition=inline` previews PDF/image/text only), cache it, and
  verify SHA-256 against `contentHash` before opening. Queued uploads:
  store the file + a client-generated document id locally, then
  `POST /api/native/v1/documents/` with JSON
  `{id, title, filename, visibility, learnerId, contentBase64}` when
  online (10 MiB cap; PDF/DOC/DOCX/XLS/XLSX/PPT/PPTX/PNG/JPG/GIF/WebP/
  TXT/CSV, checked by magic bytes server-side). Retrying the same id with
  the same content is idempotent. Do **not** push document metadata
  through sync push — it is rejected; metadata reaches other devices via
  pull after the upload succeeds. Uploads are staff-only this tranche.
  `DELETE /api/native/v1/documents/{id}/` (or a sync-push delete) removes
  metadata + content and tombstones other devices.
- **Mail log** (`mail_outbox`) intentionally never syncs: it contains
  recipient emails and credential-adjacent events. The mail tab stays
  online-only.
- **Fees** does not exist in the online portal yet; there is no fees
  entity to map. It needs a product decision/build first.
