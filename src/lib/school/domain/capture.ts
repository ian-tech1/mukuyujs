import type { Sql } from "../../db.ts";
import {
  appendChange,
  canonicalRowData,
  entityKeyFor,
  getSyncEntity,
  isNativeSyncCaptureEnabled,
  nativeSyncEnvKillSwitch,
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
 * Capture coverage: every registry entity's web mutations are wired
 * through these helpers (marks/learners/attendance in S6; structure,
 * settings, notes, remarks, mark controls and the staff-directory /
 * assignments projection in the consolidated tranche), plus the legacy
 * offline-sync path (`origin='legacy_sync'`). The grep guard in
 * `sync-registry.test.ts` keeps the direct-write baseline at zero, with
 * only the documented restore-epoch and legacy-helper exceptions.
 *
 * Flag behaviour (sync stays OFF until the super admin enables it in the
 * portal; `NATIVE_SYNC_ENABLED` is only an incident kill switch):
 * - Kill switch on (`NATIVE_SYNC_ENABLED=false`): `withSyncCapture` runs
 *   the work directly on the caller's `sql` with no transaction and no
 *   extra queries, and every capture helper is a no-op.
 * - Otherwise (env unset/`true`): the write section runs in one
 *   transaction and capture is enabled only if
 *   `native_sync_settings.sync_enabled` is true, checked inside that
 *   transaction so the super admin flipping the portal switch cannot
 *   split a domain write from its capture. While the database switch is
 *   off the only change is that atomicity (plus one settings read), which
 *   is deliberate: it is what lets one portal tap turn capture on with no
 *   environment change or redeploy.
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
 * Run a web write section with same-transaction capture governed by the
 * database settings; with the env kill switch on, run it exactly as
 * before (no transaction, no queries). `work` receives the SQL handle to
 * write through and whether capture is enabled, and must pass both to the
 * capture helpers. Call this on the root `sql` handle only — transaction
 * handles have no nested `transaction`.
 */
export async function withSyncCapture<T>(
  sql: Sql,
  work: (tx: Sql, captureEnabled: boolean) => Promise<T>,
  env: CaptureEnv = process.env,
): Promise<T> {
  if (nativeSyncEnvKillSwitch(env)) return work(sql, false);
  return sql.transaction(async (tx) =>
    work(tx, await isNativeSyncCaptureEnabled(tx, env)),
  );
}

/**
 * Run a write section that must stay in one transaction regardless
 * (handlers that already transacted before capture existed, e.g.
 * parent-code verification, user deletion, attendance). The
 * capture-enabled check runs inside that same transaction.
 */
export async function withExistingTransactionCapture<T>(
  sql: Sql,
  work: (tx: Sql, captureEnabled: boolean) => Promise<T>,
  env: CaptureEnv = process.env,
): Promise<T> {
  return sql.transaction(async (tx) =>
    work(tx, await isNativeSyncCaptureEnabled(tx, env)),
  );
}

/**
 * Capture-enabled check for handlers that already run inside a transaction
 * (for example the legacy offline-sync batch). No query is made while the
 * env kill switch is on.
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
 * Entities whose own table carries no grade/stream columns; pull scope
 * grade/stream is populated from the learner row at capture/push/seed
 * time. `documents` is included for learner-visibility documents
 * (school/staff documents have a null learner and simply get no
 * grade/stream scope, which their visibility clause does not need).
 */
export const LEARNER_SCOPED_ENTITIES: ReadonlySet<string> = new Set([
  // Term notes / subject remarks carry no grade/stream columns either;
  // without this their change-log scope columns were null and a class
  // teacher's delta pull could never match them.
  "term_notes",
  "subject_remarks",
  "guardian_contacts",
  "homework_progress",
  "textbook_assignments",
  "parent_meeting_requests",
  "qr_parent_feedback",
  "documents",
  "pathway_scores",
]);

/**
 * Grade/stream scope for learner-owned rows whose own table carries no
 * grade/stream columns (guardian_contacts). Pull scope for the class
 * teacher is stream-based, so capture/push/seed populate the change-log
 * grade/stream scope columns from the learner row. Returns a map keyed by
 * learner id; missing learners are absent (caller falls back to snapshot
 * scope captured before a cascade delete).
 */
export async function learnerScopeMap(
  tx: Sql,
  learnerIds: readonly string[],
): Promise<Map<string, { gradeId: string; streamId: string }>> {
  const map = new Map<string, { gradeId: string; streamId: string }>();
  const ids = [...new Set(learnerIds.filter((id) => id.length > 0))];
  if (ids.length === 0) return map;
  const rows = await tx.query<{ id: string; grade_id: string; stream_id: string }>(
    "select id, grade_id, stream_id from learners where id = any($1::text[])",
    [ids],
  );
  for (const row of rows) map.set(row.id, { gradeId: row.grade_id, streamId: row.stream_id });
  return map;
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
  // Learner-scoped entities carry no grade/stream: populate pull scope
  // from the learner row, falling back to the pre-delete snapshot scope
  // when the learner (and the row, by cascade) is already gone.
  let scopeOverride: { gradeId: string; streamId: string } | undefined;
  if (LEARNER_SCOPED_ENTITIES.has(entityName)) {
    const learnerId = String(row?.learnerId ?? options.snapshotData?.learnerId ?? "");
    const live = learnerId ? (await learnerScopeMap(tx, [learnerId])).get(learnerId) : undefined;
    const snapshotGrade = options.snapshotData?._scopeGradeId;
    const snapshotStream = options.snapshotData?._scopeStreamId;
    if (live) scopeOverride = live;
    else if (typeof snapshotGrade === "string" && typeof snapshotStream === "string") {
      scopeOverride = { gradeId: snapshotGrade, streamId: snapshotStream };
    }
  }
  return appendChange(
    tx,
    {
      entity: entityName,
      operation: row ? "upsert" : "delete",
      data: row ?? options.snapshotData ?? keyData(entityName, keyParts),
      ...(scopeOverride ? { scope: scopeOverride } : {}),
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
  options: { deleteIfMissing?: boolean } = {},
): Promise<void> {
  if (!captureEnabled) return;
  for (const keyParts of keyPartSets) {
    await captureRowAfterWrite(tx, true, entityName, keyParts, context, options);
  }
}

/**
 * Read every domain row of an entity through the registry allow-list
 * (canonical data, explicit nulls). Used by row-state seeding and drift
 * reconciliation; school-scale tables only, no pagination by design.
 */
export async function readAllSyncRows(
  tx: Sql,
  entityName: string,
): Promise<Record<string, unknown>[]> {
  const def = getSyncEntity(entityName);
  const rows = await tx.query<Record<string, unknown>>(
    `select ${selectColumns(entityName)} from ${def.table}`,
  );
  return rows.map((row) => canonicalRowData(entityName, row));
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
  const snapshots = rows.map((row) => canonicalRowData(entityName, row));
  if (LEARNER_SCOPED_ENTITIES.has(entityName) && snapshots.length > 0) {
    // Remember each row's learner grade/stream so a cascade-delete
    // tombstone keeps class-teacher pull scope after the learner is gone.
    // Underscore keys are not allow-listed fields and never enter payloads.
    const scopes = await learnerScopeMap(
      tx,
      snapshots.map((row) => String(row.learnerId ?? "")),
    );
    for (const snapshot of snapshots) {
      const scope = scopes.get(String(snapshot.learnerId ?? ""));
      if (scope) {
        snapshot._scopeGradeId = scope.gradeId;
        snapshot._scopeStreamId = scope.streamId;
      }
    }
  }
  return snapshots;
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
 * Capture a whole scope after a bulk rewrite (timetable generator,
 * period reorder/reset, version restore): every row currently matching
 * the literal WHERE fragment captures as an upsert, and every
 * pre-write snapshot row that no longer matches captures as a
 * tombstone. Snapshot with `snapshotSyncRows` before the write, using
 * the same fragment, so deletes keep their scope. Unchanged rows hash
 * as unchanged and produce no change-log entry.
 */
export async function captureScopeAfterWrite(
  tx: Sql,
  captureEnabled: boolean,
  entityName: string,
  whereSql: string,
  params: readonly unknown[],
  beforeSnapshots: readonly Record<string, unknown>[],
  context: CaptureContext,
): Promise<void> {
  if (!captureEnabled) return;
  const def = getSyncEntity(entityName);
  const current = await snapshotSyncRows(tx, true, entityName, whereSql, params);
  const currentKeys = new Set(
    current.map((row) => entityKeyFor(entityName, row)),
  );
  for (const row of current) {
    await captureRowAfterWrite(
      tx,
      true,
      entityName,
      def.keyFields.map((keyField) => row[keyField]),
      context,
      { snapshotData: row },
    );
  }
  for (const snapshot of beforeSnapshots) {
    if (!currentKeys.has(entityKeyFor(entityName, snapshot))) {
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
}

/**
 * Visibility-change marker: some web actions change WHICH rows a device
 * may hold without changing any row (timetable publish/unpublish flips
 * the published-scope predicate). A `rescope` change-log marker makes
 * every device's next pull carry `rebootstrap_required`, so it
 * re-baselines under the new visibility instead of silently missing
 * newly published lessons or retaining unpublished ones. No-op when
 * capture is disabled.
 */
export async function appendRescopeMarker(
  tx: Sql,
  captureEnabled: boolean,
  actorId: string | null,
  reason: string,
): Promise<void> {
  if (!captureEnabled) return;
  const stateRows = await tx.query<{ epoch: number | string }>(
    "select epoch from native_sync_state where id = 1",
  );
  const epoch = stateRows[0] ? Number(stateRows[0].epoch) : 1;
  await tx.query(
    `insert into native_sync_change_log
       (school_id, epoch, entity_type, entity_key, operation, origin, actor_id, audience)
     values (1, $1, 'native_sync_state', $2, 'rescope', 'web', $3, 'school')`,
    [epoch, `rescope|${reason}|${Date.now()}`, actorId],
  );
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
