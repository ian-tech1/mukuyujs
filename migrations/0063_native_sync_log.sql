-- Native sync v2 (Phase 1, package S1): change log, row state, settings,
-- device events, rate limits, and additive operation-ledger columns.
--
-- Additive only: new tables plus `add column if not exists` on
-- local_first_operation_ledger (created by 0052). No drops, renames, type
-- changes, or backfill. Flags seed OFF (sync_enabled = false; teacher /
-- parent / student enrolment false; super-admin / admin enrolment true), so
-- merging changes no user-visible behaviour. The build applies this file to
-- production Neon, so merge only after an off-database backup and a
-- Neon-branch / Vercel Preview rehearsal. Rollback is reverting the code;
-- these additive structures stay.
--
-- Payload snapshots in the change log are allow-listed registry fields only
-- (see the sync-registry package). Credentials, backups, mail outbox, and
-- audit tables are never sync entities and never enter this log.

-- Singleton sync state: current epoch (bumped on restore), the retention
-- floor below which delta pull must demand a re-bootstrap, and the registry
-- version devices were bootstrapped against.
create table if not exists native_sync_state (
  id smallint primary key check (id = 1),
  epoch bigint not null default 1 check (epoch >= 1),
  min_available_seq bigint not null default 0 check (min_available_seq >= 0),
  registry_version int not null default 1 check (registry_version >= 1),
  updated_at timestamptz not null default now()
);
insert into native_sync_state (id, epoch, min_available_seq, registry_version)
values (1, 1, 0, 1)
on conflict (id) do nothing;

-- Append-only delta log. One row per captured mutation, written in the same
-- transaction as the domain write. Deletes carry a null payload/hash and act
-- as tombstones. Scope columns let delta pull filter per actor with a single
-- indexed scan. actor_id / device_id are plain text (no foreign key) so log
-- history survives account or device removal.
create table if not exists native_sync_change_log (
  seq bigserial primary key,
  school_id int not null default 1 references school_profile(id) on delete cascade,
  epoch bigint not null default 1 check (epoch >= 1),
  entity_type text not null,
  entity_key text not null,
  operation text not null
    check (operation in ('upsert', 'delete', 'rescope', 'epoch')),
  row_version bigint check (row_version is null or row_version >= 1),
  row_hash char(64)
    check (row_hash is null or row_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb,
  learner_id text,
  grade_id text,
  stream_id text,
  subject_id text,
  owner_user_id text,
  audience text,
  actor_id text,
  device_id text,
  operation_id text,
  origin text not null
    check (origin in ('web', 'native', 'import', 'restore', 'system', 'legacy_sync')),
  created_at timestamptz not null default now(),
  check (
    (operation = 'upsert' and payload is not null and row_hash is not null
      and row_version is not null)
    or (operation = 'delete' and payload is null and row_hash is null
      and row_version is not null)
    or operation in ('rescope', 'epoch')
  )
);
create index if not exists native_sync_change_log_entity_idx
  on native_sync_change_log (entity_type, entity_key, seq desc);
create index if not exists native_sync_change_log_epoch_seq_idx
  on native_sync_change_log (epoch, seq);
create index if not exists native_sync_change_log_learner_idx
  on native_sync_change_log (learner_id, seq)
  where learner_id is not null;
create index if not exists native_sync_change_log_owner_idx
  on native_sync_change_log (owner_user_id, seq)
  where owner_user_id is not null;
create index if not exists native_sync_change_log_audience_idx
  on native_sync_change_log (audience, seq)
  where audience is not null;
create index if not exists native_sync_change_log_created_idx
  on native_sync_change_log (created_at);

-- Version / tombstone authority per synced row. `deleted_at` marks a
-- tombstone; row_hash is null while tombstoned. Tombstones are retained
-- longer than the change log so a late offline push conflicts instead of
-- resurrecting a deleted row.
create table if not exists native_sync_row_state (
  entity_type text not null,
  entity_key text not null,
  school_id int not null default 1 references school_profile(id) on delete cascade,
  version bigint not null check (version >= 1),
  row_hash char(64)
    check (row_hash is null or row_hash ~ '^[a-f0-9]{64}$'),
  last_seq bigint check (last_seq is null or last_seq >= 1),
  deleted_at timestamptz,
  learner_id text,
  grade_id text,
  stream_id text,
  subject_id text,
  owner_user_id text,
  audience text,
  updated_at timestamptz not null default now(),
  primary key (entity_type, entity_key)
);
create index if not exists native_sync_row_state_learner_idx
  on native_sync_row_state (learner_id)
  where learner_id is not null;
create index if not exists native_sync_row_state_tombstone_idx
  on native_sync_row_state (deleted_at)
  where deleted_at is not null;

-- Singleton settings. Seeded OFF: no sync and no teacher/parent/student
-- enrolment until later packages pass acceptance and a reviewed change flips
-- these. The NATIVE_SYNC_ENABLED=false environment kill switch overrides
-- this table. Offline windows: 30 days staff, 14 days parent/student.
-- min_app_version_code 0 means no minimum enforced yet.
create table if not exists native_sync_settings (
  id smallint primary key check (id = 1),
  sync_enabled boolean not null default false,
  enrolment_super_admin boolean not null default true,
  enrolment_admin boolean not null default true,
  enrolment_teacher boolean not null default false,
  enrolment_parent boolean not null default false,
  enrolment_student boolean not null default false,
  offline_window_staff_days int not null default 30
    check (offline_window_staff_days between 1 and 365),
  offline_window_family_days int not null default 14
    check (offline_window_family_days between 1 and 365),
  min_protocol_version int not null default 1 check (min_protocol_version >= 1),
  min_app_version_code int not null default 0 check (min_app_version_code >= 0),
  change_log_retention_days int not null default 180
    check (change_log_retention_days >= 1),
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into native_sync_settings (
  id, sync_enabled,
  enrolment_super_admin, enrolment_admin,
  enrolment_teacher, enrolment_parent, enrolment_student,
  offline_window_staff_days, offline_window_family_days,
  min_protocol_version, min_app_version_code, change_log_retention_days
) values (1, false, true, true, false, false, false, 30, 14, 1, 0, 180)
on conflict (id) do nothing;

-- Device lifecycle audit. detail must never contain secrets or learner data.
create table if not exists native_device_events (
  id bigserial primary key,
  device_id text references native_devices(id) on delete set null,
  owner_id text references users(id) on delete set null,
  event_type text not null
    check (event_type in (
      'enrolled', 'refreshed', 'revoked', 'login_failed',
      'scope_changed', 'rebootstrap_forced', 'upgrade_forced'
    )),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists native_device_events_device_idx
  on native_device_events (device_id, created_at desc)
  where device_id is not null;
create index if not exists native_device_events_owner_idx
  on native_device_events (owner_id, created_at desc)
  where owner_id is not null;
create index if not exists native_device_events_created_idx
  on native_device_events (created_at);

-- Postgres-backed rate-limit buckets (serverless has no shared memory).
-- bucket_key_hash is an HMAC of the bucket identity; raw IPs, emails, and
-- device tokens are never stored.
create table if not exists native_sync_rate_limits (
  bucket_key_hash char(64) not null
    check (bucket_key_hash ~ '^[a-f0-9]{64}$'),
  window_start timestamptz not null,
  request_count int not null default 0 check (request_count >= 0),
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (bucket_key_hash, window_start)
);
create index if not exists native_sync_rate_limits_window_idx
  on native_sync_rate_limits (window_start);
create index if not exists native_sync_rate_limits_expires_idx
  on native_sync_rate_limits (expires_at)
  where expires_at is not null;

-- Reuse the existing local-first operation ledger (0052: primary key
-- (school_id, operation_id), payload_hash, status, stored response) as the
-- native-push idempotency ledger. Additive columns only; device_id is plain
-- text so ledger history survives device removal. Retention target is 180
-- days via expires_at, exceeding the maximum offline window.
alter table local_first_operation_ledger
  add column if not exists device_id text;
alter table local_first_operation_ledger
  add column if not exists change_seq bigint;
alter table local_first_operation_ledger
  add column if not exists completed_at timestamptz;
alter table local_first_operation_ledger
  add column if not exists expires_at timestamptz;
create index if not exists local_first_operation_expires_idx
  on local_first_operation_ledger (expires_at)
  where expires_at is not null;
create index if not exists local_first_operation_device_idx
  on local_first_operation_ledger (device_id, created_at desc)
  where device_id is not null;

comment on table native_sync_change_log is
  'Native sync v2 append-only delta log; allow-listed payloads only, null payload on delete.';
comment on table native_sync_row_state is
  'Native sync v2 per-row version and tombstone authority.';
comment on table native_sync_settings is
  'Native sync v2 singleton settings; seeded with sync and teacher/parent/student enrolment OFF.';
