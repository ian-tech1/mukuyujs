-- Neon storage compression (safe, additive, no data rewrite):
-- 1) New office_backups rows are gzip-compressed in application code
--    (src/lib/school/backup-storage.ts, "gz1:" prefix; legacy plain-JSON
--    rows still restore). This migration only sets LZ4 TOAST compression
--    on the large columns so NEW/updated large values compress faster and
--    smaller than default pglz. Existing rows are untouched (no table
--    rewrite, no lock beyond a brief catalog update); they shrink
--    naturally as retention replaces them. Do NOT VACUUM FULL in a
--    migration -- it locks tables; run manually off-peak if ever needed.
-- Guarded: SET COMPRESSION needs PostgreSQL 14+ (Neon is 15/16/17).
do $$
declare
  target record;
begin
  if current_setting('server_version_num')::int < 140000 then
    raise notice 'PostgreSQL < 14: skipping LZ4 compression settings';
    return;
  end if;
  for target in
    select * from (values
      ('office_backups', 'payload'),
      ('school_document_contents', 'content'),
      ('native_sync_change_log', 'payload'),
      ('local_first_operation_ledger', 'response'),
      ('desktop_sync_baselines', 'local_row'),
      ('desktop_sync_baselines', 'remote_row'),
      ('timetable_versions', 'payload_json'),
      ('timetable_sync_snapshots', 'payload_json'),
      ('school_profile', 'logo_data'),
      ('welcome_page', 'logo_data'),
      ('mail_outbox', 'body'),
      ('notifications', 'body')
    ) as t(table_name, column_name)
  loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = target.table_name
        and column_name = target.column_name
    ) then
      begin
        execute format(
          'alter table public.%I alter column %I set compression lz4',
          target.table_name, target.column_name
        );
      exception when others then
        -- e.g. local PGlite without LZ4: compression is an optimisation,
        -- never a reason to fail the migration/deploy.
        raise notice 'LZ4 skipped for %.%: %', target.table_name, target.column_name, sqlerrm;
      end;
    end if;
  end loop;
end $$;
