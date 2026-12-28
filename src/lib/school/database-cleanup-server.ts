import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { isTrueSuper } from "@/lib/school/actor";
import {
  DATABASE_CLEANUP_CATEGORIES,
  DATABASE_CLEANUP_PROTECTED,
  normalizeCleanupSelection,
  type DatabaseCleanupCategoryId,
  type DatabaseCleanupPreview,
  type DatabaseCleanupSelection,
} from "@/lib/school/database-usage";

/** Safe database cleanup for Settings (Ian 2026-12-28: "how to clean it
 * to reduce", applying Brian/BRITECH ideas).
 *
 * Safety model — preview first, delete second, allowlist always:
 *  - Super admin only, for both preview and run.
 *  - The client can only pick category ids + a retention option from
 *    DATABASE_CLEANUP_CATEGORIES; SQL is built here from fixed fragments,
 *    never from client-supplied table/column names.
 *  - Core records are unreachable: learners, marks, reports, documents,
 *    staff, parent accounts and native_sync_change_log have no category.
 *    The sync change log is deliberately protected — deleting it would
 *    break offline devices that have not synced yet.
 *  - Run requires the typed confirmation "CLEAN" and re-checks counts
 *    inside one transaction; any failure rolls everything back.
 *  - Tables/columns are checked against information_schema first, so a
 *    database missing an optional table previews as "not available"
 *    instead of erroring.
 *  - Freed space returns gradually (autovacuum; Neon also counts branch /
 *    restore history), so the card tells Ian to re-check usage later
 *    rather than promising an instant drop. */

type Part = { table: string; columns: string[]; where: string; usesDays: boolean };

const PARTS: Record<DatabaseCleanupCategoryId, Part[]> = {
  expired_codes: [
    { table: "parent_login_codes", columns: ["expires_at", "consumed_at"], where: "expires_at < now() or consumed_at is not null", usesDays: false },
    { table: "parent_password_reset_codes", columns: ["expires_at"], where: "expires_at < now()", usesDays: false },
    { table: "desktop_sync_pairing_codes", columns: ["expires_at", "used_at", "revoked_at"], where: "expires_at < now() or used_at is not null or revoked_at is not null", usesDays: false },
  ],
  stale_login_limits: [
    { table: "login_attempt_limits", columns: ["updated_at", "locked_until"], where: "updated_at < now() - ($1 || ' days')::interval and (locked_until is null or locked_until < now())", usesDays: true },
  ],
  read_notifications: [
    { table: "notifications", columns: ["created_at", "read_at"], where: "read_at is not null and created_at < now() - ($1 || ' days')::interval", usesDays: true },
  ],
  old_mail_log: [
    { table: "mail_outbox", columns: ["created_at"], where: "created_at < now() - ($1 || ' days')::interval", usesDays: true },
  ],
  old_parent_login_events: [
    { table: "parent_login_events", columns: ["logged_in_at"], where: "logged_in_at < now() - ($1 || ' days')::interval", usesDays: true },
  ],
  old_holiday_deliveries: [
    { table: "holiday_wish_deliveries", columns: ["created_at"], where: "created_at < now() - ($1 || ' days')::interval", usesDays: true },
  ],
  excess_snapshots: [
    // Keep newest per kind; $1 is unused (fixed keep-counts in the SQL).
    // Outer table is aliased `t` in both preview and delete queries, so the
    // correlated reference must be t.kind — office_backups.kind raised
    // 'invalid reference to FROM-clause entry for table "office_backups"'
    // in preview (Ian's screenshot 2026-12-28).
    { table: "office_backups", columns: ["id", "kind", "created_at"], where: "(t.kind = 'scheduled' and t.id not in (select id from office_backups where kind = 'scheduled' order by created_at desc limit 10)) or (t.kind in ('manual','pre-restore','pre-delete') and t.id not in (select id from office_backups b2 where b2.kind = t.kind order by b2.created_at desc limit 5))", usesDays: false },
  ],
  old_audit_logs: [
    { table: "school_audit_log", columns: ["created_at"], where: "created_at < now() - ($1 || ' days')::interval", usesDays: true },
    { table: "mark_audit_log", columns: ["created_at"], where: "created_at < now() - ($1 || ' days')::interval", usesDays: true },
  ],
};

async function existingColumns(sql: Sql): Promise<Map<string, Set<string>>> {
  const tables = [...new Set(Object.values(PARTS).flat().map((p) => p.table))];
  const rows = await sql.query<{ table_name: string; column_name: string }>(
    "select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name = any($1)",
    [tables],
  );
  const map = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!map.has(row.table_name)) map.set(row.table_name, new Set());
    map.get(row.table_name)!.add(row.column_name);
  }
  return map;
}

function usableParts(id: DatabaseCleanupCategoryId, columns: Map<string, Set<string>>): Part[] {
  return PARTS[id].filter((part) => {
    const have = columns.get(part.table);
    return have && part.columns.every((c) => have.has(c));
  });
}

async function previewItem(sql: Sql, selection: DatabaseCleanupSelection, columns: Map<string, Set<string>>) {
  const parts = usableParts(selection.id, columns);
  let rows = 0;
  let approxBytes = 0;
  let error = "";
  for (const part of parts) {
    const params = part.usesDays ? [String(selection.days)] : [];
    try {
      const [row] = await sql.query<{ rows: number; bytes: number }>(
        `select count(*)::int as rows, coalesce(sum(pg_column_size(t)), 0)::bigint as bytes from ${part.table} t where ${part.where}`,
        params,
      );
      rows += Number(row?.rows ?? 0);
      approxBytes += Number(row?.bytes ?? 0);
    } catch (err) {
      // One broken category must not kill the whole preview (that is how
      // the office_backups alias bug hid every other count). Surface the
      // reason on that item only; it stays unselectable in the UI.
      error = err instanceof Error ? err.message : String(err);
    }
  }
  return { rows, approxBytes, available: parts.length > 0 && !error, error };
}

async function requireSuper() {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can clean the database.");
  return me;
}

/** Preview only — counts and approximate sizes, deletes nothing. */
export const previewDatabaseCleanup = createServerFn({ method: "POST" })
  .validator((input: { selections?: unknown }) => ({
    selections: normalizeCleanupSelection(input?.selections),
  }))
  .handler(async ({ data }): Promise<DatabaseCleanupPreview> => {
    await requireSuper();
    const sql = await getSql();
    const columns = await existingColumns(sql);
    // Preview every category (defaults where Ian has not chosen a window)
    // so he sees the full picture before selecting anything.
    const chosen = new Map(data.selections.map((s) => [s.id, s.days]));
    const items = [];
    for (const category of DATABASE_CLEANUP_CATEGORIES) {
      const days = chosen.get(category.id) ?? category.defaultDays;
      const result = await previewItem(sql, { id: category.id, days }, columns);
      items.push({
        id: category.id,
        label: category.label,
        detail: category.detail,
        caution: category.caution,
        rows: result.rows,
        approxBytes: result.approxBytes,
        available: result.available,
        ...(result.error ? { error: result.error } : {}),
      });
    }
    return {
      items,
      totalRows: items.reduce((sum, i) => sum + i.rows, 0),
      totalApproxBytes: items.reduce((sum, i) => sum + i.approxBytes, 0),
      protectedNote: DATABASE_CLEANUP_PROTECTED,
      checkedAt: new Date().toISOString(),
    };
  });

export type DatabaseCleanupResult = {
  deleted: { id: DatabaseCleanupCategoryId; label: string; rows: number }[];
  totalRows: number;
  finishedAt: string;
};

/** Run the selected cleanup in one transaction. Requires typed "CLEAN". */
export const runDatabaseCleanup = createServerFn({ method: "POST" })
  .validator((input: { selections?: unknown; confirm?: unknown }) => ({
    selections: normalizeCleanupSelection(input?.selections),
    confirm: typeof input?.confirm === "string" ? input.confirm : "",
  }))
  .handler(async ({ data }): Promise<DatabaseCleanupResult> => {
    await requireSuper();
    if (data.confirm !== "CLEAN") {
      throw new Error('Type CLEAN to confirm — nothing was deleted.');
    }
    if (data.selections.length === 0) {
      throw new Error("Select at least one cleanup option — nothing was deleted.");
    }
    const sql = await getSql();
    const columns = await existingColumns(sql);
    const deleted = await sql.transaction(async (tx) => {
      const out: DatabaseCleanupResult["deleted"] = [];
      for (const selection of data.selections) {
        const category = DATABASE_CLEANUP_CATEGORIES.find((c) => c.id === selection.id)!;
        let rows = 0;
        for (const part of usableParts(selection.id, columns)) {
          const params = part.usesDays ? [String(selection.days)] : [];
          const [row] = await tx.query<{ rows: number }>(
            `with d as (delete from ${part.table} t where ${part.where} returning 1) select count(*)::int as rows from d`,
            params,
          );
          rows += Number(row?.rows ?? 0);
        }
        out.push({ id: selection.id, label: category.label, rows });
      }
      return out;
    });
    return {
      deleted,
      totalRows: deleted.reduce((sum, d) => sum + d.rows, 0),
      finishedAt: new Date().toISOString(),
    };
  });
