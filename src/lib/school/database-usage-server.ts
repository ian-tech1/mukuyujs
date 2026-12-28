import { createServerFn } from "@tanstack/react-start";
import { dbSource, getSql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { isTrueSuper } from "@/lib/school/actor";
import {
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
      checkedAt: new Date().toISOString(),
    };
  },
);
