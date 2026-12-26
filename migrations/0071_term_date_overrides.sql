-- Super-admin edited Kenya term dates (2026-12-26). One JSON row: edited
-- years replace the built-in Ministry years in term-dates.ts everywhere
-- (calendar, downloads, term notices, report auto-dates). Empty = built-in.
create table if not exists term_date_overrides(
  id integer primary key,
  overrides jsonb not null default '[]'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
