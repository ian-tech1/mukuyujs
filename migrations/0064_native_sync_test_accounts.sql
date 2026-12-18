-- Native sync v2: test-account-only enrolment gate (consolidated tranche).
--
-- Additive only. Two changes, both fail-closed:
--   1. `native_sync_settings.enrolment_test_accounts_only` defaults TRUE, so
--      when sync is first switched on for acceptance testing, only accounts
--      explicitly designated below can enrol a device -- real super-admin /
--      admin / teacher / parent / student accounts stay closed even if their
--      per-role enrolment flag is on. Opening enrolment to real accounts is
--      a later, separate, reviewed change that sets this column false.
--      `sync_enabled` itself still seeds/remains false and the
--      NATIVE_SYNC_ENABLED environment kill switch still applies, so merging
--      this file opens nothing.
--   2. `native_sync_test_accounts`: the designation allow-list. A row means
--      "this existing school account is a designated test account until
--      expires_at (or indefinitely when null)". No accounts are created or
--      designated by this migration; designation is an explicit admin action
--      (see docs/test-enrolment-enablement.md) and is audited.
--
-- The build applies this file to production Neon, so merge only after an
-- off-database backup and a Neon-branch / Vercel Preview rehearsal.
-- Rollback is reverting the code; these additive structures stay.

alter table native_sync_settings
  add column if not exists enrolment_test_accounts_only boolean not null default true;

create table if not exists native_sync_test_accounts (
  user_id text primary key references users(id) on delete cascade,
  designated_by text references users(id) on delete set null,
  note text not null default '',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists native_sync_test_accounts_expiry_idx
  on native_sync_test_accounts (expires_at)
  where expires_at is not null;

comment on table native_sync_test_accounts is
  'Designated native-sync test accounts. While enrolment_test_accounts_only is true, only these accounts may enrol/sync native devices.';
comment on column native_sync_settings.enrolment_test_accounts_only is
  'Fail-closed acceptance gate: true (default) means only designated test accounts may enrol, regardless of per-role flags.';
