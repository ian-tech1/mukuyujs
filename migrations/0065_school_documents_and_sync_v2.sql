-- Rebuild tranche C: school documents + native sync registry v2 support.
--
-- Additive only: two new tables and indexes. No existing table, column or
-- row is changed, and nothing here enables sync by itself (the
-- native_sync_settings switch and the NATIVE_SYNC_ENABLED kill switch
-- still govern capture; registry-v2 entities are only sent to clients
-- that declare registryVersion 2, so the current Android release keeps
-- receiving exactly the 20 v1 entities).
--
-- Documents: metadata in school_documents (synced to native devices as
-- the `documents` registry entity), bytes in school_document_contents
-- (never bulk-synced; fetched on demand through the authenticated
-- document endpoint and cached on the device, verified by content_hash).
-- visibility: 'school' = every signed-in role, 'staff' = teacher/admin/
-- super_admin, 'learner' = staff with access to that learner plus the
-- learner's linked family. Size is capped in application code
-- (src/lib/school/documents.ts) and mirrored by the check below.
--
-- The build applies this file to production Neon, so merge only after an
-- off-database backup and a Neon-branch / Vercel Preview rehearsal.
-- Rollback is reverting the code; these additive structures stay.

create table if not exists school_documents (
  id text primary key,
  title text not null check (length(trim(title)) between 1 and 200),
  filename text not null check (length(filename) between 1 and 200),
  kind text not null check (kind in ('pdf', 'word', 'excel', 'powerpoint', 'image', 'text')),
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  content_hash text not null,
  visibility text not null default 'school'
    check (visibility in ('school', 'staff', 'learner')),
  learner_id text references learners(id) on delete cascade,
  uploaded_by text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (visibility <> 'learner' or learner_id is not null)
);
create index if not exists school_documents_visibility_idx
  on school_documents (visibility, created_at desc);
create index if not exists school_documents_learner_idx
  on school_documents (learner_id, created_at desc)
  where learner_id is not null;
create index if not exists school_documents_uploader_idx
  on school_documents (uploaded_by, created_at desc);

create table if not exists school_document_contents (
  document_id text primary key references school_documents(id) on delete cascade,
  content bytea not null
);

comment on table school_documents is
  'Uploaded school document metadata (PDF/Word/Excel/PowerPoint/image/text). Synced to native devices as the documents registry entity; bytes live in school_document_contents.';
comment on table school_document_contents is
  'Document bytes. Never bulk-synced; served only through the authenticated document download path.';

-- Scope-lookup indexes for the registry-v2 bootstrap/pull predicates.
create index if not exists homework_tasks_scope_idx
  on homework_tasks (grade_id, stream_id, subject_id);
create index if not exists homework_progress_learner_idx
  on homework_progress (learner_id);
create index if not exists textbook_assignments_subject_idx
  on learner_textbook_assignments (subject_id);
create index if not exists notifications_sender_idx
  on notifications (from_user, created_at desc);
create index if not exists parent_meeting_learner_idx
  on parent_meeting_requests (learner_id, created_at desc);
create index if not exists timetable_entries_scope_idx
  on timetable_entries (year_id, term_id, grade_id, stream_id);
