import { createServerFn } from "@tanstack/react-start";
import { dbSource, getSql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { isTrueSuper } from "@/lib/school/actor";
import {
  cacheHitPercent,
  parseStorageLimit,
  usageSummary,
  type DatabaseTableUsage,
  type DatabaseUsage,
} from "@/lib/school/database-usage";

/** Database usage & remaining space for Settings (Ian 2026-12-28).
 *
 * Super-admin-only, read-only, and secret-free by construction: it returns
 * sizes, counts and the backend kind only — never the connection string,
 * host, user, database name, or any credential. Works on Neon and on the
 * PGlite fallback (same Postgres catalogues).
 *
 * "Remaining" is measured against the storage limit (Neon Free 1 GB per
 * project by default; override with DATABASE_STORAGE_LIMIT_BYTES or
 * NEON_STORAGE_LIMIT_MB in the server environment). Neon project storage
 * also includes branch/restore history, so treat remaining as an estimate
 * and the Neon console as final. */
export const getDatabaseUsage = createServerFn({ method: "GET" }).handler(
  async (): Promise<DatabaseUsage> => {
    const me = await requireActor();
    if (!isTrueSuper(me)) {
      throw new Error("Only the super admin can view database usage.");
    }
    const sql = await getSql();

    const [size] = await sql<{ database_bytes: number }>`
      select pg_database_size(current_database())::bigint as database_bytes`;
    const [counts] = await sql<{
      table_count: number;
      tables_bytes: number;
      connections: number;
      max_connections: number;
    }>`
      select
        (select count(*)::int from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p', 'm')) as table_count,
        (select coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p', 'm')) as tables_bytes,
        (select count(*)::int from pg_stat_activity
          where datname = current_database()) as connections,
        current_setting('max_connections')::int as max_connections`;
    const tables = await sql<{
      name: string;
      total_bytes: number;
      table_bytes: number;
      approx_rows: number;
    }>`
      select c.relname as name,
             pg_total_relation_size(c.oid)::bigint as total_bytes,
             pg_relation_size(c.oid)::bigint as table_bytes,
             greatest(c.reltuples, 0)::bigint as approx_rows
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p', 'm')
       order by pg_total_relation_size(c.oid) desc
       limit 15`;

    // Compute/activity estimate. Neon CU-hours live only in the Neon
    // console; from inside Postgres we can honestly show live load:
    // connections by state, longest running query (duration only, never
    // query text), cache-hit ratio and counters since stats reset.
    const [compute] = await sql<{
      active_connections: number;
      idle_connections: number;
      idle_in_transaction: number;
      longest_query_seconds: number;
      blks_hit: number;
      blks_read: number;
      transactions: number;
      temp_bytes: number;
      deadlocks: number;
      stats_reset: string | null;
    }>`
      select
        (select count(*)::int from pg_stat_activity
          where datname = current_database() and state = 'active') as active_connections,
        (select count(*)::int from pg_stat_activity
          where datname = current_database() and state = 'idle') as idle_connections,
        (select count(*)::int from pg_stat_activity
          where datname = current_database() and state like 'idle in transaction%') as idle_in_transaction,
        (select coalesce(max(extract(epoch from (now() - query_start))), 0)::bigint
           from pg_stat_activity
          where datname = current_database() and state = 'active'
            and pid <> pg_backend_pid()) as longest_query_seconds,
        coalesce(d.blks_hit, 0)::bigint as blks_hit,
        coalesce(d.blks_read, 0)::bigint as blks_read,
        coalesce(d.xact_commit + d.xact_rollback, 0)::bigint as transactions,
        coalesce(d.temp_bytes, 0)::bigint as temp_bytes,
        coalesce(d.deadlocks, 0)::bigint as deadlocks,
        d.stats_reset::text as stats_reset
        from pg_stat_database d
       where d.datname = current_database()`;

    const { limitBytes, limitSource } = parseStorageLimit(
      typeof process !== "undefined" ? process.env : {},
    );
    const databaseBytes = Number(size?.database_bytes ?? 0);
    const summary = usageSummary(databaseBytes, limitBytes);
    const tableRows: DatabaseTableUsage[] = tables.map((row) => {
      const totalBytes = Number(row.total_bytes ?? 0);
      const tableBytes = Number(row.table_bytes ?? 0);
      return {
        name: String(row.name),
        totalBytes,
        tableBytes,
        indexBytes: Math.max(0, totalBytes - tableBytes),
        approxRows: Number(row.approx_rows ?? 0),
      };
    });

    return {
      backend: dbSource,
      databaseBytes,
      limitBytes: summary.limitBytes,
      limitSource,
      remainingBytes: summary.remainingBytes,
      usedPercent: summary.usedPercent,
      tableCount: Number(counts?.table_count ?? tableRows.length),
      tablesBytes: Number(counts?.tables_bytes ?? 0),
      connections: Number(counts?.connections ?? 0),
      maxConnections: Number(counts?.max_connections ?? 0),
      tables: tableRows,
      compute: {
        activeConnections: Number(compute?.active_connections ?? 0),
        idleConnections: Number(compute?.idle_connections ?? 0),
        idleInTransaction: Number(compute?.idle_in_transaction ?? 0),
        longestQuerySeconds: Number(compute?.longest_query_seconds ?? 0),
        cacheHitPercent: cacheHitPercent(
          Number(compute?.blks_hit ?? 0),
          Number(compute?.blks_read ?? 0),
        ),
        transactionsSinceReset: Number(compute?.transactions ?? 0),
        tempBytesSinceReset: Number(compute?.temp_bytes ?? 0),
        deadlocksSinceReset: Number(compute?.deadlocks ?? 0),
        statsResetAt: compute?.stats_reset ?? null,
      },
      checkedAt: new Date().toISOString(),
    };
  },
);
