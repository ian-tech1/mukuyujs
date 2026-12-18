import type { Sql } from "../../db.ts";
import {
  appendChange,
  canonicalRowData,
  entityKeyFor,
  getSyncEntity,
  isNativeSyncCaptureEnabled,
  type AppendChangeResult,
  type SyncOrigin,
} from "../sync-registry.ts";

/**
 * Web-mutation change capture (Phase 1, package S6; design §2.5).
 *
 * The domain write and its `native_sync_change_log` / `native_sync_row_state`
 * capture must commit or roll back together, so web handlers wrap their
 * write section in `withSyncCapture` and call `captureRowAfterWrite` (or the
 * snapshot variants for bulk writes) inside it, after the domain statement.
 * The captured payload is re-read from the domain table through the registry
 * allow-list, never assembled from request input, so the change log always
 * carries exactly what was stored (including server-derived fields) and can
 * never carry a non-allow-listed column such as `learners.public_code`.
 *
 * Flag behaviour (enrolment/sync flags stay OFF in production):
 * - `NATIVE_SYNC_ENABLED` unset/not "true" (the default): `withSyncCapture`
 *   runs the work directly on the caller's `sql` with no transaction and no
 *   extra queries, and every capture helper is a no-op. Web behaviour is
 *   byte-for-byte the pre-S6 statements.
 * - Env switch on: the write section runs in one transaction and capture is
 *   enabled only if `native_sync_settings.sync_enabled` is also true,
 *   checked inside that transaction so a flag flip cannot split a domain
 *   write from its capture. Atomicity of the wrapped section is the only
 *   behaviour change in this state, and it is deliberate.
 *
 * Table/column identifiers interpolated into SQL below come only from the
 * static sync registry, never from request input; values are parameterised.
 */

export interface CaptureContext {
  actorId?: string | null;
  origin: SyncOrigin;
  deviceId?: string | null;
  operationId?: string | null;
}

export type CaptureEnv = Record<string, string | undefined>;

/**
 * Run a web write section with same-transaction capture when the env switch
 * is on; otherwise run it exactly as before (no transaction, no queries).
 * `work` receives the SQL handle to write through and whether capture is
 * enabled, and must pass both to the capture helpers. Call this on the root
 * `sql` handle only — transaction handles have no nested `transaction`.
 */
export async function withSyncCapture<T>(
  sql: Sql,
  work: (tx: Sql, captureEnabled: boolean) => Promise<T>,
  env: CaptureEnv = process.env,
): Promise<T> {
  if (env.NATIVE_SYNC_ENABLED !== "true") return work(sql, false);
  return sql.transaction(async (tx) =>
    work(tx, await isNativeSyncCaptureEnabled(tx, env)),
  );
}

/**
 * Capture-enabled check for handlers that already run inside a transaction
 * (for example `saveDailyAttendance`). No query is made while the env
 * switch is off.
 */
export async function syncCaptureEnabled(
  tx: Sql,
  env: CaptureEnv = process.env,
): Promise<boolean> {
  return isNativeSyncCaptureEnabled(tx, env);
}

function selectColumns(entityName: string): string {
  const def = getSyncEntity(entityName);
  return def.fields
    .map((f) =>
      f.type === "date"
        ? `${f.column}::text as "${f.name}"`
        : `${f.column} as "${f.name}"`,
    )
    .join(", ");
}

function keyWhere(entityName: string, startParam = 1): string {
  const def = getSyncEntity(entityName);
  const byName = new Map(def.fields.map((f) => [f.name, f]));
  return def.keyFields
    .map((keyField, index) => {
      const field = byName.get(keyField)!;
      const cast = field.type === "date" ? "::date" : "";
      return `${field.column} = $${startParam + index}${cast}`;
    })
    .join(" and ");
}

/**
 * Read one domain row through the registry allow-list, keyed by key-field
 * values in registry order. Returns canonical (allow-listed, explicit-null)
 * data, or null when the row does not exist. Used by capture below and by
 * the S7 push endpoint for current-state reads.
 */
export async function readSyncRow(
  tx: Sql,
  entityName: string,
  keyParts: readonly unknown[],
): Promise<Record<string, unknown> | null> {
  const def = getSyncEntity(entityName);
  if (keyParts.length !== def.keyFields.length) {
    throw new Error(
      `${entityName} key needs ${def.keyFields.length} parts, got ${keyParts.length}.`,
    );
  }
  const rows = await tx.query<Record<string, unknown>>(
    `select ${selectColumns(entityName)} from ${def.table} where ${keyWhere(entityName)}`,
    [...keyParts],
  );
  return rows[0] ? canonicalRowData(entityName, rows[0]) : null;
}

function keyData(
  entityName: string,
  keyParts: readonly unknown[],
): Record<string, unknown> {
  const def = getSyncEntity(entityName);
  const data: Record<string, unknown> = {};
  def.keyFields.forEach((keyField, index) => {
    data[keyField] = keyParts[index];
  });
  return data;
}

/**
 * Capture one row after its domain write, inside the same transaction.
 * Re-reads the row: present -> upsert capture, missing -> delete capture
 * (tombstone) scoped from `snapshotData` when given (bulk deletes snapshot
 * first so grade/stream/subject scope survives the row), else from the key
 * fields alone. With `deleteIfMissing: false`, a missing row captures
 * nothing — for update-only handlers whose statement may legitimately match
 * zero rows and must not tombstone a row that never existed.
 * No-op (no queries) when capture is disabled.
 */
export async function captureRowAfterWrite(
  tx: Sql,
  captureEnabled: boolean,
  entityName: string,
  keyParts: readonly unknown[],
  context: CaptureContext,
  options: {
    snapshotData?: Record<string, unknown> | null;
    deleteIfMissing?: boolean;
  } = {},
): Promise<AppendChangeResult | null> {
  if (!captureEnabled) return null;
  const row = await readSyncRow(tx, entityName, keyParts);
  if (!row && options.deleteIfMissing === false) return null;
  return appendChange(
    tx,
    {
      entity: entityName,
      operation: row ? "upsert" : "delete",
      data: row ?? options.snapshotData ?? keyData(entityName, keyParts),
      actorId: context.actorId ?? null,
      deviceId: context.deviceId ?? null,
      operationId: context.operationId ?? null,
      origin: context.origin,
    },
    { captureEnabled: true },
  );
}

/** Capture several rows by key after a batch write (same transaction). */
export async function captureRowsAfterWrite(
  tx: Sql,
  captureEnabled: boolean,
  entityName: string,
  keyPartSets: readonly (readonly unknown[])[],
  context: CaptureContext,
): Promise<void> {
  if (!captureEnabled) return;
  for (const keyParts of keyPartSets) {
    await captureRowAfterWrite(tx, true, entityName, keyParts, context);
  }
}

/**
 * Snapshot allow-listed rows matching an internal, literal WHERE fragment
 * (values parameterised) before a bulk update/delete, so each affected row
 * can be captured afterwards with its pre-write scope. Returns [] with no
 * query when capture is disabled. The fragment must be a code literal built
 * from fixed column names — never request input.
 */
export async function snapshotSyncRows(
  tx: Sql,
  captureEnabled: boolean,
  entityName: string,
  whereSql: string,
  params: readonly unknown[],
): Promise<Record<string, unknown>[]> {
  if (!captureEnabled) return [];
  const def = getSyncEntity(entityName);
  const rows = await tx.query<Record<string, unknown>>(
    `select ${selectColumns(entityName)} from ${def.table} where ${whereSql}`,
    [...params],
  );
  return rows.map((row) => canonicalRowData(entityName, row));
}

/**
 * Capture every snapshotted row after the bulk write: rows still present
 * capture as upserts with their new content, rows now missing capture as
 * tombstones scoped from the snapshot.
 */
export async function captureSnapshottedRows(
  tx: Sql,
  captureEnabled: boolean,
  entityName: string,
  snapshots: readonly Record<string, unknown>[],
  context: CaptureContext,
): Promise<void> {
  if (!captureEnabled) return;
  const def = getSyncEntity(entityName);
  for (const snapshot of snapshots) {
    await captureRowAfterWrite(
      tx,
      true,
      entityName,
      def.keyFields.map((keyField) => snapshot[keyField]),
      context,
      { snapshotData: snapshot },
    );
  }
}

/**
 * Restore epoch bump (design §2.7): a merge-restore rewrites rows outside
 * per-row capture, so instead of logging every restored row the sync epoch
 * advances, an `epoch` marker lands in the change log, the retention floor
 * moves past it, and devices are forced to re-bootstrap (epoch mismatch /
 * marker directive on pull, `EPOCH_CHANGED` on push). Pre-restore outbox
 * operations are never applied onto restored data. No-op when capture is
 * disabled. Call inside `withSyncCapture` after the restore writes; the
 * restore handler itself is not one transaction today (verified), so this
 * bump is its own transaction and a failure here surfaces to the super
 * admin rather than silently leaving devices on a stale epoch.
 */
export async function bumpSyncEpochAfterRestore(
  tx: Sql,
  captureEnabled: boolean,
  actor: { id: string; fullName: string; role: string } | null,
): Promise<number | null> {
  if (!captureEnabled) return null;
  const bumped = await tx.query<{ epoch: number | string }>(
    `insert into native_sync_state (id, epoch, min_available_seq, registry_version)
     values (1, 2, 0, 1)
     on conflict (id) do update set epoch = native_sync_state.epoch + 1, updated_at = now()
     returning epoch`,
  );
  const epoch = Number(bumped[0].epoch);
  const marker = await tx.query<{ seq: number | string }>(
    `insert into native_sync_change_log
       (school_id, epoch, entity_type, entity_key, operation, origin, actor_id, audience)
     values (1, $1, 'native_sync_state', $2, 'epoch', 'restore', $3, 'staff')
     returning seq`,
    [epoch, `epoch|${epoch}`, actor?.id ?? null],
  );
  await tx.query(
    "update native_sync_state set min_available_seq = $1, updated_at = now() where id = 1",
    [Number(marker[0].seq)],
  );
  // Devices must re-bootstrap against the restored data; clearing the
  // recorded bootstrap epoch/scope makes that state explicit server-side.
  await tx.query(
    "update native_devices set bootstrap_epoch = null, data_scope_version = null, updated_at = now() where revoked_at is null",
  );
  await tx.query(
    `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
     values ($1, $2, $3, $4, 'native_sync_epoch_bumped', 'native_sync_state', $5, $6)`,
    [
      `aud_epoch_${epoch}_${Date.now().toString(36)}`,
      actor?.id ?? null,
      actor?.fullName ?? "",
      actor?.role ?? "super_admin",
      String(epoch),
      `Backup restore advanced the native sync epoch to ${epoch}; enrolled devices must re-bootstrap.`,
    ],
  );
  return epoch;
}

export { entityKeyFor };
