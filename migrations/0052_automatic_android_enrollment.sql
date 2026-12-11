-- Automatic Android enrollment replaces the user-facing pairing-code step.
-- The installation identifier is only a stable public handle; the bearer credential
-- remains random and is stored server-side only as a hash.
alter table desktop_sync_devices
  add column if not exists client_instance_hash char(64);

create unique index if not exists desktop_sync_devices_owner_instance_idx
  on desktop_sync_devices (owner_id, client_instance_hash)
  where client_instance_hash is not null and revoked_at is null;
