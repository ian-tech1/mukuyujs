import type { Sql } from "../db.ts";
import {
  LEARNER_SCOPED_ENTITIES,
  learnerScopeMap,
  readAllSyncRows,
} from "../school/domain/capture.ts";
import {
  SYNC_ENTITY_NAMES,
  appendChange,
  entityKeyFor,
  extractScope,
  getSyncEntity,
  isNativeSyncCaptureEnabled,
  nativeSyncRowHash,
} from "../school/sync-registry.ts";

/**
 * Native sync v2 maintenance (Phase 1, package S8; design §§2.5-2.7):
 * row-state seeding, drift reconciliation, and retention pruning.
 *
 * - Seeding gives every pre-capture domain row a `native_sync_row_state`
 *   version 1 + canonical hash WITHOUT a change-log row: bootstrap reads
 *   domain rows directly, so a seeded row needs no delta, and the log is
 *   not flooded with a whole-school replay. Idempotent
 *   (`on conflict do nothing`): rows already captured keep their version.
 *   Run it after switching sync on (test-accounts-only) and before opening
 *   enrolment, then reconcile.
 * - Reconciliation compares domain rows with row state and reports drift
 *   (missing state, hash drift, live row under a tombstone, orphan state
 *   whose domain row is gone). Report-only by default; repair mode fixes
 *   drift through `appendChange` (origin `system`) so enrolled devices
 *   receive the correction as a normal delta/tombstone. Repair is
 *   idempotent: a second run finds nothing to do.
 * - Pruning deletes aged change-log rows, expired operation-ledger rows,
 *   expired rate-limit buckets, and row-state tombstones older than the
 *   tombstone retention, advancing `min_available_seq` (the retention
 *   floor) so a device below the floor is told to re-bootstrap instead of
 *   silently missing changes. The highest-seq log row is always retained
 *   as the high-water anchor, so pruning can never look like a seq
 *   regression. Audit tables are never pruned here.
 *
 * Seeding and repair write sync state, so both fail closed unless capture
 * is enabled (`native_sync_settings.sync_enabled` on and the
 * `NATIVE_SYNC_ENABLED=false` kill switch not set), exactly like capture
 * itself. Pruning and report-only reconciliation are explicit
 * admin/cron actions and do not require the flags, so retention can still
 * run after sync is switched off.
 */

export type MaintenanceEnv = Record<string, string | undefined>;

// Result/option shapes are type aliases, not interfaces: they cross the
// TanStack Start server-function boundary (runNativeSyncMaintenance in
// api.ts), whose strict serializability check rejects interface types
// (no implicit index signature).

export type MaintenanceOptions = {
  env?: MaintenanceEnv;
  actorId?: string | null;
  /** Restrict to these registry entities (default: all). */
  entities?: readonly string[];
  nowMs?: number;
};

function entityNames(options: MaintenanceOptions): string[] {
  const names = options.entities ?? SYNC_ENTITY_NAMES;
  for (const name of names) getSyncEntity(name); // throws on unknown/never-sync
  return [...names];
}

async function requireCaptureEnabled(sql: Sql, env: MaintenanceEnv | undefined): Promise<void> {
  if (!(await isNativeSyncCaptureEnabled(sql, env))) {
    throw new Error(
      "Native sync capture is not enabled (turn on offline sync in Settings, and make sure NATIVE_SYNC_ENABLED is not set to false); seeding/repair refused.",
    );
  }
}

export type SeedResult = {
  seeded: Record<string, number>;
  totalSeeded: number;
  alreadyPresent: number;
};

/**
 * Seed row state (version 1, canonical hash, scope columns) for domain
 * rows that have none. Existing row state -- captured, seeded, or
 * tombstoned -- is never overwritten here; drift is reconciliation's job.
 */
export async function seedNativeSyncRowState(
  sql: Sql,
  options: MaintenanceOptions = {},
): Promise<SeedResult> {
  await requireCaptureEnabled(sql, options.env);
  const seeded: Record<string, number> = {};
  let totalSeeded = 0;
  let alreadyPresent = 0;
  for (const entity of entityNames(options)) {
    const rows = await readAllSyncRows(sql, entity);
    // Learner-scoped entities' grade/stream scope comes from the learner.
    const guardianScopes =
      LEARNER_SCOPED_ENTITIES.has(entity)
        ? await learnerScopeMap(sql, rows.map((row) => String(row.learnerId ?? "")))
        : null;
    // Batched multi-row inserts: seeding runs inside the super admin's
    // one "Enable offline sync" tap, so it must finish well within a
    // server-function timeout even for a whole school of rows.
    let count = 0;
    const SEED_BATCH = 500;
    for (let start = 0; start < rows.length; start += SEED_BATCH) {
      const batch = rows.slice(start, start + SEED_BATCH);
      const params: unknown[] = [];
      const tuples = batch.map((row) => {
        const scope = {
          ...extractScope(entity, row),
          ...(guardianScopes?.get(String(row.learnerId ?? "")) ?? {}),
        };
        params.push(
          entity,
          entityKeyFor(entity, row),
          nativeSyncRowHash(entity, row),
          scope.learnerId,
          scope.gradeId,
          scope.streamId,
          scope.subjectId,
          scope.ownerUserId,
          scope.audience,
        );
        const base = params.length - 9;
        return `($${base + 1}, $${base + 2}, 1, 1, $${base + 3}, null, null, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, now())`;
      });
      const inserted = await sql.query<{ entity_key: string }>(
        `insert into native_sync_row_state
           (entity_type, entity_key, school_id, version, row_hash, last_seq,
            deleted_at, learner_id, grade_id, stream_id, subject_id,
            owner_user_id, audience, updated_at)
         values ${tuples.join(", ")}
         on conflict (entity_type, entity_key) do nothing
         returning entity_key`,
        params,
      );
      count += inserted.length;
      alreadyPresent += batch.length - inserted.length;
    }
    seeded[entity] = count;
    totalSeeded += count;
  }
  return { seeded, totalSeeded, alreadyPresent };
}

export type DriftKind =
  | "missing_state"
  | "hash_drift"
  | "tombstone_with_live_row"
  | "orphan_state";

export type DriftItem = {
  entity: string;
  key: string;
  kind: DriftKind;
};

export type ReconcileResult = {
  /** Drift found, capped for reporting; `driftCount` is the true total. */
  drift: DriftItem[];
  driftCount: number;
  byKind: Record<DriftKind, number>;
  repaired: number;
  repair: boolean;
};

const DRIFT_REPORT_CAP = 200;

/**
 * Compare every registry domain row with its row state. With
 * `repair: false` (default) nothing is written. With `repair: true`,
 * missing/drifted/tombstoned-live rows are re-captured as upserts and
 * orphan state is tombstoned, all via `appendChange` in one transaction
 * per entity, so devices converge through ordinary delta pull.
 */
export async function reconcileNativeSyncRowState(
  sql: Sql,
  options: MaintenanceOptions & { repair?: boolean } = {},
): Promise<ReconcileResult> {
  const repair = options.repair === true;
  if (repair) await requireCaptureEnabled(sql, options.env);
  const drift: DriftItem[] = [];
  const byKind: Record<DriftKind, number> = {
    missing_state: 0,
    hash_drift: 0,
    tombstone_with_live_row: 0,
    orphan_state: 0,
  };
  let driftCount = 0;
  let repaired = 0;
  const note = (item: DriftItem) => {
    driftCount += 1;
    byKind[item.kind] += 1;
    if (drift.length < DRIFT_REPORT_CAP) drift.push(item);
  };

  for (const entity of entityNames(options)) {
    const domainRows = await readAllSyncRows(sql, entity);
    const domainByKey = new Map(domainRows.map((row) => [entityKeyFor(entity, row), row] as const));
    const stateRows = await sql.query<{
      entity_key: string;
      row_hash: string | null;
      deleted_at: Date | string | null;
      learner_id: string | null;
      grade_id: string | null;
      stream_id: string | null;
      subject_id: string | null;
      owner_user_id: string | null;
      audience: string | null;
    }>(
      `select entity_key, row_hash, deleted_at, learner_id, grade_id,
              stream_id, subject_id, owner_user_id, audience
         from native_sync_row_state where entity_type = $1`,
      [entity],
    );
    const stateByKey = new Map(stateRows.map((row) => [row.entity_key, row] as const));

    const upserts: Record<string, unknown>[] = [];
    const orphanDeletes: { key: string; scope: Record<string, unknown> }[] = [];
    for (const [key, row] of domainByKey) {
      const state = stateByKey.get(key);
      if (!state) {
        note({ entity, key, kind: "missing_state" });
        upserts.push(row);
      } else if (state.deleted_at !== null) {
        note({ entity, key, kind: "tombstone_with_live_row" });
        upserts.push(row);
      } else if (state.row_hash !== nativeSyncRowHash(entity, row)) {
        note({ entity, key, kind: "hash_drift" });
        upserts.push(row);
      }
    }
    for (const [key, state] of stateByKey) {
      if (!domainByKey.has(key) && state.deleted_at === null) {
        note({ entity, key, kind: "orphan_state" });
        orphanDeletes.push({
          key,
          scope: {
            learnerId: state.learner_id,
            gradeId: state.grade_id,
            streamId: state.stream_id,
            subjectId: state.subject_id,
            ownerUserId: state.owner_user_id,
            audience: state.audience ?? getSyncEntity(entity).scope.audience,
          },
        });
      }
    }

    if (repair && (upserts.length > 0 || orphanDeletes.length > 0)) {
      await sql.transaction(async (tx) => {
        const guardianScopes =
          LEARNER_SCOPED_ENTITIES.has(entity)
            ? await learnerScopeMap(tx, upserts.map((row) => String(row.learnerId ?? "")))
            : null;
        for (const row of upserts) {
          const scope = guardianScopes?.get(String(row.learnerId ?? ""));
          const result = await appendChange(
            tx,
            {
              entity,
              operation: "upsert",
              data: row,
              ...(scope ? { scope } : {}),
              actorId: options.actorId ?? null,
              origin: "system",
            },
            { captureEnabled: true },
          );
          if (result.applied) repaired += 1;
        }
        for (const orphan of orphanDeletes) {
          const result = await appendChange(
            tx,
            {
              entity,
              operation: "delete",
              key: orphan.key,
              actorId: options.actorId ?? null,
              origin: "system",
              scope: orphan.scope as never,
            },
            { captureEnabled: true },
          );
          if (result.applied) repaired += 1;
        }
      });
    }
  }
  return { drift, driftCount, byKind, repaired, repair };
}

export type PruneOptions = MaintenanceOptions & {
  dryRun?: boolean;
  /** Overrides settings; defaults to change_log_retention_days (180). */
  changeLogRetentionDays?: number;
  /** Row-state tombstone retention; design default 365 days. */
  tombstoneRetentionDays?: number;
};

export type PruneResult = {
  dryRun: boolean;
  changeLogRetentionDays: number;
  tombstoneRetentionDays: number;
  epoch: number;
  previousMinAvailableSeq: number;
  minAvailableSeq: number;
  changeLogDeleted: number;
  tombstonesDeleted: number;
  ledgerDeleted: number;
  rateLimitsDeleted: number;
  /** Diagnostic only: lowest ack among devices seen in the last 30 days. */
  minAckedSeqRecentDevices: number | null;
};

async function countRows(sql: Sql, query: string, params: unknown[]): Promise<number> {
  const rows = await sql.query<{ n: number | string }>(query, params);
  return Number(rows[0]?.n ?? 0);
}

/**
 * Retention pruning (design §2.7). Change-log rows older than the
 * retention window -- and rows from epochs before the current one, which
 * pull can no longer serve -- are deleted and the floor advances to the
 * highest pruned seq. The single highest-seq row overall is retained as
 * the high-water anchor. `dryRun` reports without deleting or moving the
 * floor. The recent-device ack guardrail is reported, not obeyed as a
 * veto: the retention cap wins and stale devices re-bootstrap, so no
 * device can pin the log forever.
 */
export async function pruneNativeSyncRetention(
  sql: Sql,
  options: PruneOptions = {},
): Promise<PruneResult> {
  const dryRun = options.dryRun === true;
  const nowMs = options.nowMs ?? Date.now();
  const settingsRows = await sql
    .query<{ change_log_retention_days: number | string }>(
      "select change_log_retention_days from native_sync_settings where id = 1",
    )
    .catch(() => [] as { change_log_retention_days: number | string }[]);
  const changeLogRetentionDays =
    options.changeLogRetentionDays ??
    (Number(settingsRows[0]?.change_log_retention_days) || 180);
  const tombstoneRetentionDays = options.tombstoneRetentionDays ?? 365;
  if (
    !Number.isInteger(changeLogRetentionDays) ||
    changeLogRetentionDays < 1 ||
    !Number.isInteger(tombstoneRetentionDays) ||
    tombstoneRetentionDays < 1
  ) {
    throw new Error("Retention days must be positive whole numbers.");
  }
  const logCutoff = new Date(nowMs - changeLogRetentionDays * 86_400_000).toISOString();
  const tombstoneCutoff = new Date(
    nowMs - tombstoneRetentionDays * 86_400_000,
  ).toISOString();

  const stateRows = await sql.query<{
    epoch: number | string;
    min_available_seq: number | string;
  }>("select epoch, min_available_seq from native_sync_state where id = 1");
  const epoch = stateRows[0] ? Number(stateRows[0].epoch) : 1;
  const previousMinAvailableSeq = stateRows[0]
    ? Number(stateRows[0].min_available_seq)
    : 0;

  // Highest seq that is prunable by age or by belonging to a past epoch.
  const floorRows = await sql.query<{ floor: number | string | null }>(
    `select max(seq) as floor from native_sync_change_log
      where created_at < $1 or epoch < $2`,
    [logCutoff, epoch],
  );
  const prunableFloor = floorRows[0]?.floor != null ? Number(floorRows[0].floor) : 0;
  const minAvailableSeq = Math.max(previousMinAvailableSeq, prunableFloor);

  const ackRows = await sql
    .query<{ min_ack: number | string | null }>(
      `select min(last_acked_seq) as min_ack from native_devices
        where revoked_at is null and last_seen_at > $1`,
      [new Date(nowMs - 30 * 86_400_000).toISOString()],
    )
    .catch(() => [] as { min_ack: number | string | null }[]);
  const minAckedSeqRecentDevices =
    ackRows[0]?.min_ack != null ? Number(ackRows[0].min_ack) : null;

  // Epoch markers are retained as the restore audit trail in the log.
  const deletableLog = `seq <= $1 and operation <> 'epoch'
    and seq < (select coalesce(max(seq), 0) from native_sync_change_log)`;
  let changeLogDeleted: number;
  let tombstonesDeleted: number;
  let ledgerDeleted: number;
  let rateLimitsDeleted: number;

  if (dryRun) {
    changeLogDeleted = await countRows(
      sql,
      `select count(*) as n from native_sync_change_log where ${deletableLog}`,
      [minAvailableSeq],
    );
    tombstonesDeleted = await countRows(
      sql,
      "select count(*) as n from native_sync_row_state where deleted_at is not null and deleted_at < $1",
      [tombstoneCutoff],
    );
    ledgerDeleted = await countRows(
      sql,
      "select count(*) as n from local_first_operation_ledger where expires_at is not null and expires_at < $1",
      [new Date(nowMs).toISOString()],
    ).catch(() => 0);
    rateLimitsDeleted = await countRows(
      sql,
      "select count(*) as n from native_sync_rate_limits where expires_at is not null and expires_at < $1",
      [new Date(nowMs).toISOString()],
    ).catch(() => 0);
  } else {
    const deleted = await sql.transaction(async (tx) => {
      const log = await tx.query<{ seq: number | string }>(
        `delete from native_sync_change_log where ${deletableLog} returning seq`,
        [minAvailableSeq],
      );
      if (minAvailableSeq > previousMinAvailableSeq) {
        await tx.query(
          `insert into native_sync_state (id, epoch, min_available_seq, registry_version)
           values (1, $1, $2, 1)
           on conflict (id) do update
             set min_available_seq = greatest(native_sync_state.min_available_seq, excluded.min_available_seq),
                 updated_at = now()`,
          [epoch, minAvailableSeq],
        );
      }
      const tombstones = await tx.query<{ entity_key: string }>(
        `delete from native_sync_row_state
          where deleted_at is not null and deleted_at < $1 returning entity_key`,
        [tombstoneCutoff],
      );
      // Ledger/rate-limit tables exist since 0052/0063; a failure here
      // aborts the whole prune transaction rather than half-pruning.
      const ledger = await tx.query<{ operation_id: string }>(
        `delete from local_first_operation_ledger
          where expires_at is not null and expires_at < $1 returning operation_id`,
        [new Date(nowMs).toISOString()],
      );
      const rateLimits = await tx.query<{ bucket_key_hash: string }>(
        `delete from native_sync_rate_limits
          where expires_at is not null and expires_at < $1 returning bucket_key_hash`,
        [new Date(nowMs).toISOString()],
      );
      return {
        log: log.length,
        tombstones: tombstones.length,
        ledger: ledger.length,
        rateLimits: rateLimits.length,
      };
    });
    changeLogDeleted = deleted.log;
    tombstonesDeleted = deleted.tombstones;
    ledgerDeleted = deleted.ledger;
    rateLimitsDeleted = deleted.rateLimits;
  }

  return {
    dryRun,
    changeLogRetentionDays,
    tombstoneRetentionDays,
    epoch,
    previousMinAvailableSeq,
    minAvailableSeq: dryRun ? previousMinAvailableSeq : minAvailableSeq,
    changeLogDeleted,
    tombstonesDeleted,
    ledgerDeleted,
    rateLimitsDeleted,
    minAckedSeqRecentDevices,
  };
}
