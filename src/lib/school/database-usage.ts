/** Database usage / remaining-space helpers (Ian 2026-12-28: "the issue of
 * database — see in settings the usage and remaining was not added, I can't
 * see it on settings").
 *
 * Pure module: formatting + quota maths only. The live numbers come from
 * `database-usage-server.ts` (super-admin-only server function); nothing
 * here reads the environment, the database, or any secret.
 *
 * Default limit: Neon Free plan storage is 1 GB per project (checked
 * 2026-12-28). It is only a default — the server function overrides it
 * from DATABASE_STORAGE_LIMIT_BYTES / NEON_STORAGE_LIMIT_MB when Ian's
 * plan differs, and the card labels which limit it used. "Remaining" is
 * therefore an estimate against that limit: Neon also counts branch /
 * restore history in project storage, so the Neon console stays final. */

export const DEFAULT_DATABASE_LIMIT_BYTES = 1_000_000_000; // Neon Free: 1 GB/project

export type DatabaseTableUsage = {
  name: string;
  totalBytes: number;
  tableBytes: number;
  indexBytes: number;
  /** Planner estimate (pg_class.reltuples), not an exact count. */
  approxRows: number;
};

/** Live compute/activity estimate (Ian 2026-12-28: "can you show the
 * compute too"). Honest limit: Neon bills compute in CU-hours in its own
 * console — that figure is NOT readable from inside Postgres, so this is
 * live activity measured from pg_stat_activity / pg_stat_database
 * (connections by state, longest running query, cache-hit ratio,
 * transactions since stats reset). The Neon console remains final for
 * CU-hours used/remaining, exactly like branch history for storage. */
export type DatabaseCompute = {
  activeConnections: number;
  idleConnections: number;
  idleInTransaction: number;
  longestQuerySeconds: number;
  cacheHitPercent: number | null;
  transactionsSinceReset: number;
  tempBytesSinceReset: number;
  deadlocksSinceReset: number;
  statsResetAt: string | null;
};

export type DatabaseUsage = {
  backend: "neon" | "pglite";
  databaseBytes: number;
  limitBytes: number;
  limitSource: "env" | "neon-free-default";
  remainingBytes: number;
  usedPercent: number;
  tableCount: number;
  tablesBytes: number;
  connections: number;
  maxConnections: number;
  tables: DatabaseTableUsage[];
  compute: DatabaseCompute;
  checkedAt: string;
};

/** Cache-hit ratio from pg_stat_database block counters; null when the
 * database has not read any blocks yet (avoids a fake 0%/100%). */
export function cacheHitPercent(blksHit: number, blksRead: number): number | null {
  const hit = Number.isFinite(blksHit) ? Math.max(0, blksHit) : 0;
  const read = Number.isFinite(blksRead) ? Math.max(0, blksRead) : 0;
  if (hit + read === 0) return null;
  return (hit / (hit + read)) * 100;
}

export function formatSeconds(seconds: number): string {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  if (value < 60) return `${value}s`;
  if (value < 3600) return `${Math.floor(value / 60)}m ${value % 60}s`;
  return `${Math.floor(value / 3600)}h ${Math.floor((value % 3600) / 60)}m`;
}

export function formatBytes(bytes: number): string {
  const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (value < 1_000) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1_000;
  let unit = units[0];
  for (let i = 1; i < units.length && size >= 1_000; i += 1) {
    size /= 1_000;
    unit = units[i];
  }
  return `${size >= 100 ? size.toFixed(0) : size >= 10 ? size.toFixed(1) : size.toFixed(2)} ${unit}`;
}

export function usageSummary(databaseBytes: number, limitBytes: number) {
  const used = Number.isFinite(databaseBytes) ? Math.max(0, databaseBytes) : 0;
  const limit = Number.isFinite(limitBytes) && limitBytes > 0 ? limitBytes : DEFAULT_DATABASE_LIMIT_BYTES;
  const remainingBytes = Math.max(0, limit - used);
  const usedPercent = Math.min(999, (used / limit) * 100);
  const level: "ok" | "watch" | "warning" | "critical" =
    usedPercent >= 95 ? "critical" : usedPercent >= 85 ? "warning" : usedPercent >= 70 ? "watch" : "ok";
  return { usedBytes: used, limitBytes: limit, remainingBytes, usedPercent, level };
}

/** Parse a storage limit from env-style values (names only in the UI).
 * DATABASE_STORAGE_LIMIT_BYTES wins; NEON_STORAGE_LIMIT_MB is decimal MB. */
export function parseStorageLimit(env: Record<string, string | undefined>): {
  limitBytes: number;
  limitSource: DatabaseUsage["limitSource"];
} {
  const bytes = Number(env.DATABASE_STORAGE_LIMIT_BYTES);
  if (Number.isFinite(bytes) && bytes > 0) return { limitBytes: Math.floor(bytes), limitSource: "env" };
  const mb = Number(env.NEON_STORAGE_LIMIT_MB);
  if (Number.isFinite(mb) && mb > 0) return { limitBytes: Math.floor(mb * 1_000_000), limitSource: "env" };
  return { limitBytes: DEFAULT_DATABASE_LIMIT_BYTES, limitSource: "neon-free-default" };
}

/** Safe database cleanup (Ian 2026-12-28: "how to clean it to reduce").
 * Brian/BRITECH ideas applied: preview before delete, retention windows,
 * server-authoritative allowlist, never touch core records. Only these
 * categories can ever be cleaned — the server builds SQL from this list,
 * never from client-supplied table names. Learners, marks, reports,
 * documents, staff, fees and the offline-sync change log are protected:
 * deleting sync history would break devices that have not synced yet. */
export const DATABASE_CLEANUP_CATEGORIES = [
  { id: "expired_codes", label: "Expired / used sign-in & pairing codes", caution: "safe" as const, defaultSelected: true, retentionDays: null as number[] | null, defaultDays: 0, detail: "Parent login codes, password-reset codes and desktop pairing codes that have expired or already been used." },
  { id: "stale_login_limits", label: "Stale login-attempt counters", caution: "safe" as const, defaultSelected: true, retentionDays: [30, 90, 180], defaultDays: 90, detail: "Rate-limit counters untouched for the chosen period and not currently locking anyone." },
  { id: "read_notifications", label: "Old read notifications", caution: "safe" as const, defaultSelected: false, retentionDays: [90, 180, 365], defaultDays: 180, detail: "Notifications already read and older than the chosen period. Unread notifications are never removed." },
  { id: "old_mail_log", label: "Old sent-email log (mail outbox)", caution: "careful" as const, defaultSelected: false, retentionDays: [90, 180, 365], defaultDays: 180, detail: "Email delivery history older than the chosen period. You lose the record that those emails were sent." },
  { id: "old_parent_login_events", label: "Old parent login history", caution: "careful" as const, defaultSelected: false, retentionDays: [180, 365, 730], defaultDays: 365, detail: "Parent sign-in audit entries older than the chosen period." },
  { id: "old_holiday_deliveries", label: "Old holiday-wishes delivery records", caution: "careful" as const, defaultSelected: false, retentionDays: [365, 730], defaultDays: 730, detail: "Wishes sent/failed records older than the chosen period. Recent records stay, so wishes cannot accidentally resend." },
  { id: "excess_snapshots", label: "Excess backup snapshots", caution: "careful" as const, defaultSelected: false, retentionDays: null as number[] | null, defaultDays: 0, detail: "Keeps the newest snapshots of each kind (scheduled 10, manual 5, pre-restore 5, pre-delete 5) and removes older ones. Download a school backup first." },
  { id: "old_audit_logs", label: "Very old audit logs", caution: "careful" as const, defaultSelected: false, retentionDays: [365, 730, 1095], defaultDays: 730, detail: "School and mark-change audit entries older than the chosen period. This is your accountability history — keep it unless space is critical." },
] as const;

export type DatabaseCleanupCategoryId = (typeof DATABASE_CLEANUP_CATEGORIES)[number]["id"];

export type DatabaseCleanupPreviewItem = {
  id: DatabaseCleanupCategoryId;
  label: string;
  detail: string;
  caution: "safe" | "careful";
  rows: number;
  approxBytes: number;
  available: boolean;
  /** Per-category preview failure reason; other categories still show. */
  error?: string;
};

export type DatabaseCleanupPreview = {
  items: DatabaseCleanupPreviewItem[];
  totalRows: number;
  totalApproxBytes: number;
  protectedNote: string;
  checkedAt: string;
};

export type DatabaseCleanupSelection = { id: DatabaseCleanupCategoryId; days: number };

/** Validate a client selection against the allowlist + retention options.
 * Unknown ids are dropped; days are clamped to an offered option. */
export function normalizeCleanupSelection(input: unknown): DatabaseCleanupSelection[] {
  if (!Array.isArray(input)) return [];
  const out: DatabaseCleanupSelection[] = [];
  for (const entry of input) {
    const id = (entry as { id?: unknown })?.id;
    const category = DATABASE_CLEANUP_CATEGORIES.find((c) => c.id === id);
    if (!category || out.some((s) => s.id === category.id)) continue;
    const wanted = Number((entry as { days?: unknown })?.days);
    const days = category.retentionDays
      ? ((category.retentionDays as readonly number[]).includes(wanted) ? wanted : category.defaultDays)
      : 0;
    out.push({ id: category.id, days });
  }
  return out;
}

export const DATABASE_CLEANUP_PROTECTED =
  "Protected — never cleaned here: learners, marks, report cards, documents, staff, parent accounts and the offline-sync change log (devices that have not synced yet still need it).";
