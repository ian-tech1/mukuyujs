-- Authenticated, device-scoped offline synchronization. Tokens are stored only as hashes.
create table if not exists desktop_sync_pairing_codes (
  id text primary key,
  code_hash text not null unique,
  created_by text not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists desktop_sync_pairing_active_idx
  on desktop_sync_pairing_codes (created_by, expires_at)
  where used_at is null and revoked_at is null;

create table if not exists desktop_sync_devices (
  id text primary key,
  owner_id text not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
create index if not exists desktop_sync_devices_owner_idx
  on desktop_sync_devices (owner_id, created_at desc);

create table if not exists desktop_sync_baselines (
  device_id text not null references desktop_sync_devices(id) on delete cascade,
  entity_type text not null,
  record_key text not null,
  row_hash char(64) not null,
  updated_at timestamptz not null default now(),
  primary key (device_id, entity_type, record_key)
);

-- These three tables are used only by the local PGlite desktop instance.
create table if not exists desktop_sync_local_baselines (
  entity_type text not null,
  record_key text not null,
  row_hash char(64) not null,
  updated_at timestamptz not null default now(),
  primary key (entity_type, record_key)
);
create table if not exists desktop_sync_local_conflicts (
  entity_type text not null,
  record_key text not null,
  local_row jsonb not null,
  remote_row jsonb,
  remote_hash char(64),
  detected_at timestamptz not null default now(),
  primary key (entity_type, record_key)
);
create table if not exists desktop_sync_local_state (
  id integer primary key check (id = 1),
  initialized boolean not null default false,
  initialized_at timestamptz
);
