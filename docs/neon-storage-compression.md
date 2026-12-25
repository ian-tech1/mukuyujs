# Neon storage compression audit (2026-12-25)

Goal: keep the Neon free database small so it is not suspended. Note Neon
free limits are BOTH storage (~0.5 GiB/project) and compute (CU-hours);
compression helps storage, it does not reduce compute. Idle compute
auto-suspends by design and wakes on the next query — that is normal.

## Where space actually goes (by design, largest first)
1. `office_backups.payload` — up to 60 full-school JSON snapshots kept
   (30 scheduled daily + 10 manual + 10 pre-restore + 10 pre-delete).
   Was plain JSON text. **Now gzip-compressed** (`gz1:` prefix,
   `src/lib/school/backup-storage.ts`); legacy rows still restore.
   Expect each new snapshot ~8–15% of its former logical size.
2. `school_document_contents.content` — uploaded files, capped 10 MB each
   in app + DB check. PDFs/images barely compress; count of uploads is
   the risk. LZ4 set for new writes (migration 0069).
3. `native_sync_change_log.payload` (jsonb, 180-day retention, daily
   prune cron already exists) + `native_sync_row_state`.
4. `desktop_sync_baselines` local/remote row jsonb per device.
5. `timetable_versions` / `timetable_sync_snapshots` payload_json,
   `local_first_operation_ledger.response`, logo_data (base64 image in
   school_profile + welcome_page), mail_outbox/notifications body.
   All now LZ4 for new/updated large values (migration 0069, PG14+,
   no rewrite/lock; existing rows shrink as retention replaces them).
6. Core records (learners/marks/attendance) are small rows; indexes are
   the overhead, not worth dropping (they keep queries/compute low).

Postgres already TOAST-compresses values >~2 KB; the wins above are
gzip-before-store for snapshots (biggest, repeated) + faster LZ4.

## Check real sizes (read-only, Neon SQL editor)
```sql
select relname, pg_size_pretty(pg_total_relation_size(oid)) as total,
       pg_size_pretty(pg_relation_size(oid)) as table_only
from pg_class where relkind='r' and relnamespace='public'::regnamespace
order by pg_total_relation_size(oid) desc limit 20;
select pg_size_pretty(pg_database_size(current_database()));
select kind, count(*), pg_size_pretty(sum(octet_length(payload))::bigint)
from office_backups group by kind;
```

## Optional further savings — need Ian approval (they delete history)
- Scheduled snapshots 30 → 14, manual/pre-restore/pre-delete 10 → 5
  (halves backup storage again; fewer restore points).
- Change-log retention 180 → 90 days (still > 30-day offline window;
  older devices re-bootstrap). Settings value, no migration.
- Document cap 10 MB → 5 MB for new uploads.
- One-off `VACUUM (ANALYZE)` after old snapshots age out; never
  VACUUM FULL during school hours (table lock).
