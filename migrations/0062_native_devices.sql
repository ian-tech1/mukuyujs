-- Native sync v2 (Phase 1, package S1): enrolled native devices.
--
-- Additive only: one new table, no changes to existing tables or behaviour.
-- Nothing reads or writes this table yet; enrolment endpoints land in a later
-- package and every native-sync flag seeds OFF (see 0063). Merging this file
-- therefore changes no user-visible behaviour, but the build applies it to
-- production Neon, so merge only after an off-database backup and a
-- Neon-branch / Vercel Preview rehearsal. Rollback is reverting the code;
-- this additive table stays.
--
-- A new table (rather than extending desktop_sync_devices) keeps the legacy
-- desktop/Android snapshot-sync contract untouched: legacy devices re-enrol
-- under native sync, and device tokens never transfer between the systems.
-- Only SHA-256 token hashes are stored, never a raw token, raw installation
-- ID, password, or offline-unlock secret.

create table if not exists native_devices (
  id text primary key check (left(id, 4) = 'dev_'),
  owner_id text not null references users(id) on delete cascade,
  -- SHA-256 hex of the client installation ID; the raw ID is never stored.
  installation_id_hash char(64) not null
    check (installation_id_hash ~ '^[a-f0-9]{64}$'),
  name text not null default '',
  platform text not null default 'android',
  app_version_code int check (app_version_code is null or app_version_code >= 0),
  protocol_version int not null default 1 check (protocol_version >= 1),
  -- SHA-256 hex of the current bearer token, shown to the device once.
  token_hash char(64) not null unique
    check (token_hash ~ '^[a-f0-9]{64}$'),
  -- Rotation grace: the previous token stays valid until this instant so a
  -- lost refresh response cannot strand the device.
  previous_token_hash char(64)
    check (previous_token_hash is null or previous_token_hash ~ '^[a-f0-9]{64}$'),
  previous_token_valid_until timestamptz,
  token_issued_at timestamptz not null default now(),
  token_expires_at timestamptz,
  -- Offline authorisation grant issued at login / renewed at refresh. The
  -- grant is an expiry instrument only; no password material is stored here.
  offline_grant_id text,
  offline_grant_valid_until timestamptz,
  data_scope_version text,
  capability_version text,
  bootstrap_epoch bigint check (bootstrap_epoch is null or bootstrap_epoch >= 1),
  last_acked_seq bigint not null default 0 check (last_acked_seq >= 0),
  last_seen_at timestamptz,
  last_sync_at timestamptz,
  revoked_at timestamptz,
  revoked_by text references users(id) on delete set null,
  revoke_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One active device per (owner, installation); revoked rows are history.
create unique index if not exists native_devices_owner_installation_active_idx
  on native_devices (owner_id, installation_id_hash)
  where revoked_at is null;
create index if not exists native_devices_owner_idx
  on native_devices (owner_id, created_at desc);
create index if not exists native_devices_token_expiry_idx
  on native_devices (token_expires_at)
  where revoked_at is null and token_expires_at is not null;
create index if not exists native_devices_previous_token_idx
  on native_devices (previous_token_hash)
  where previous_token_hash is not null;

comment on table native_devices is
  'Native sync v2 enrolled devices. Token and installation IDs stored only as SHA-256 hashes.';
