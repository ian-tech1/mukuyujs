-- Opportunistic holiday-wishes catch-up claim (2026-12-26).
-- Throttles the portal-shell trigger that sends due wishes if a Vercel cron
-- run is late/missed/failed: one claim per (Nairobi date, due-slot set),
-- reclaimable after 30 minutes so a crashed/failed attempt can retry.
-- Per-recipient dedupe stays in holiday_wish_deliveries; this table only
-- prevents repeated full scans. No wishes are sent by this migration.
create table if not exists holiday_wish_runs(
  run_key text primary key,
  claimed_at timestamptz not null default now()
);
