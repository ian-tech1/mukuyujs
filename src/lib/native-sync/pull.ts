import { createHash } from "node:crypto";
import type { Sql } from "../db.ts";
import {
  canonicalJson,
  projectRowForRegistryVersion,
  projectedRowHash,
  syncEntitiesForRegistryVersion,
} from "../school/sync-registry.ts";
import {
  auditDeviceEvent,
  loadActorScope,
  requireEnabledDevice,
  type NativeSyncOptions,
} from "./auth.ts";
import { effectiveRegistryVersion, loadSyncState } from "./bootstrap.ts";
import { NativeSyncError, validationError } from "./errors.ts";
import { MARK_CONTROL_DEFAULT, ensureDefaultMarkControls } from "./mark-controls.ts";
import { checkNativeRateLimit } from "./ratelimit.ts";
import { entityVisibleToActor, pullScopeClause } from "./scope.ts";

/**
 * Native sync v2 delta pull + checkpoint (Phase 1, package S5; design §2.7).
 *
 * Delta is a single indexed scan of `native_sync_change_log` filtered by the
 * same scope rulebook as bootstrap (scope.ts), ordered by `seq`, with
 * tombstones (`op: "delete"`, null data/hash) so deletes propagate. Filtered
 * -out changes are skipped permanently: `nextSeq` advances to the high-water
 * mark when no more in-scope changes remain, and seq gaps are normal.
 *
 * Safety rails: a cursor below the retention floor, an epoch mismatch, or a
 * cursor above the server high-water mark (seq regression after a restore)
 * all fail with `REBOOTSTRAP_REQUIRED` — never an empty delta forever. A
 * scope-version mismatch fails with `RESCOPE_REQUIRED` (purge + rebootstrap,
 * provably leak-free) instead of diffing scopes incrementally.
 */

export const PULL_DEFAULT_LIMIT = 500;
export const PULL_MAX_LIMIT = 500;
const PULL_MAX_PAGE_BYTES = 1024 * 1024;

function strictRecord(
  input: unknown,
  allowed: readonly string[],
  label: string,
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError(`Invalid ${label} request.`);
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) throw validationError(`Invalid ${label} request.`);
  }
  return record;
}

function nonNegativeInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw validationError(`Invalid ${label} request.`);
  }
  return value;
}

async function rebootstrapRequired(
  sql: Sql,
  deviceId: string,
  ownerId: string,
  reason: string,
  epoch: number,
): Promise<NativeSyncError> {
  await auditDeviceEvent(sql, deviceId, ownerId, "rebootstrap_forced", { reason });
  return new NativeSyncError(
    "REBOOTSTRAP_REQUIRED",
    "Offline data must be set up again before syncing. Offline work on this device is kept for review.",
    { details: { epoch, reason } },
  );
}

export interface PullChange {
  seq: number;
  entity: string;
  key: string;
  op: "upsert" | "delete";
  version: number | null;
  hash: string | null;
  data: Record<string, unknown> | null;
  actorId: string | null;
  changedAt: string;
}

export async function nativePull(
  sql: Sql,
  token: string,
  input: unknown,
  options: NativeSyncOptions = {},
) {
  const nowMs = options.nowMs ?? Date.now();
  const { auth, secret } = await requireEnabledDevice(sql, token, options);
  await checkNativeRateLimit(sql, "pull", auth.device.id, secret, nowMs);
  const record = strictRecord(
    input,
    ["sinceSeq", "epoch", "dataScopeVersion", "limit", "registryVersion"],
    "pull",
  );
  const sinceSeq = nonNegativeInt(record.sinceSeq, "pull");
  const clientEpoch =
    record.epoch === undefined ? undefined : nonNegativeInt(record.epoch, "pull");
  const clientScope =
    record.dataScopeVersion === undefined
      ? undefined
      : typeof record.dataScopeVersion === "string" &&
          record.dataScopeVersion.length <= 128
        ? record.dataScopeVersion
        : (() => {
            throw validationError("Invalid pull request.");
          })();
  const limit =
    record.limit === undefined
      ? PULL_DEFAULT_LIMIT
      : Math.min(Math.max(nonNegativeInt(record.limit, "pull"), 1), PULL_MAX_LIMIT);

  const scope = await loadActorScope(sql, auth.actor);
  if (clientScope && clientScope !== scope.dataScopeVersion) {
    await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "scope_changed", {
      during: "pull",
    });
    throw new NativeSyncError(
      "RESCOPE_REQUIRED",
      "Your access scope has changed. Please refresh your offline data.",
      { details: { dataScopeVersion: scope.dataScopeVersion } },
    );
  }
  // Self-heal mark-entry settings before reading the high-water mark:
  // default rows materialised/captured here ride this same pull, so an
  // already-READY device receives them without a rebootstrap.
  await ensureDefaultMarkControls(sql, options.env ?? process.env);
  const state = await loadSyncState(sql);
  if (clientEpoch !== undefined && clientEpoch !== state.epoch) {
    throw await rebootstrapRequired(
      sql, auth.device.id, auth.actor.id, "epoch_changed", state.epoch,
    );
  }
  if (sinceSeq > state.highWaterSeq) {
    throw await rebootstrapRequired(
      sql, auth.device.id, auth.actor.id, "seq_regression", state.epoch,
    );
  }
  if (sinceSeq < state.minAvailableSeq) {
    throw await rebootstrapRequired(
      sql, auth.device.id, auth.actor.id, "below_retention_floor", state.epoch,
    );
  }

  // Per-entity scope branches over the change-log scope columns, limited
  // to entities the client's declared registry version can store (v1
  // when absent: the previous app release never sees v2 entities).
  const clientRegistryVersion = effectiveRegistryVersion(record.registryVersion);
  const entities = syncEntitiesForRegistryVersion(clientRegistryVersion).filter((entity) =>
    entityVisibleToActor(entity, auth.actor),
  );
  const params: unknown[] = [sinceSeq, state.epoch];
  const branches: string[] = [];
  for (const entity of entities) {
    const clause = pullScopeClause(entity, auth.actor, scope, params.length + 2);
    params.push(entity, ...clause.params);
    branches.push(`(c.entity_type = $${params.length - clause.params.length} and ${clause.sql})`);
  }
  params.push(limit + 1);
  const fetched = await sql.query<{
    seq: number | string;
    entity_type: string;
    entity_key: string;
    operation: string;
    row_version: number | string | null;
    row_hash: string | null;
    payload: Record<string, unknown> | null;
    actor_id: string | null;
    created_at: Date | string;
  }>(
    `select c.seq, c.entity_type, c.entity_key, c.operation, c.row_version,
            c.row_hash, c.payload, c.actor_id, c.created_at
       from native_sync_change_log c
      where c.seq > $1 and c.epoch = $2
        and c.operation in ('upsert', 'delete')
        and (${branches.join(" or ") || "false"})
      order by c.seq
      limit $${params.length}`,
    params,
  );

  const changes: PullChange[] = [];
  let pageBytes = 0;
  let truncated = false;
  for (const row of fetched.slice(0, limit)) {
    // The change log stores the full current-registry row; project to
    // the client's declared version and hash the projected row so an
    // older client verifies exactly what it received (v3+ fields on
    // school_profile/term_dates never reach a v1/v2 device).
    const projected =
      row.operation === "delete" || !row.payload
        ? null
        : projectRowForRegistryVersion(row.entity_type, row.payload, clientRegistryVersion);
    const change: PullChange = {
      seq: Number(row.seq),
      entity: row.entity_type,
      key: row.entity_key,
      op: row.operation === "delete" ? "delete" : "upsert",
      version: row.row_version != null ? Number(row.row_version) : null,
      hash: projected ? projectedRowHash(projected) : null,
      data: projected,
      actorId: row.actor_id,
      changedAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : new Date(row.created_at).toISOString(),
    };
    const changeBytes = JSON.stringify(change).length;
    if (changes.length > 0 && pageBytes + changeBytes > PULL_MAX_PAGE_BYTES) {
      truncated = true;
      break;
    }
    pageBytes += changeBytes;
    changes.push(change);
  }
  const hasMore = truncated || fetched.length > limit;
  const nextSeq = hasMore
    ? (changes[changes.length - 1]?.seq ?? sinceSeq)
    : state.highWaterSeq;

  const directives: string[] = [];
  if (auth.usedPreviousToken) directives.push("rotate_token");
  if (
    auth.device.capability_version &&
    auth.device.capability_version !== scope.capabilityVersion
  ) {
    directives.push("capabilities_changed");
  }
  // Restore/rescope marker rows in the pulled range force a rebootstrap
  // directive even when no entity change is in scope.
  const markers = await sql
    .query<{ operation: string }>(
      `select operation from native_sync_change_log
        where seq > $1 and seq <= $2 and operation in ('rescope', 'epoch') limit 1`,
      [sinceSeq, nextSeq],
    )
    .catch(() => [] as { operation: string }[]);
  if (markers.length > 0) directives.push("rebootstrap_required");

  const pageHash = createHash("sha256")
    .update(
      canonicalJson(
        changes.map((change) => ({
          seq: change.seq,
          entity: change.entity,
          key: change.key,
          op: change.op,
          version: change.version,
          hash: change.hash,
        })),
      ),
    )
    .digest("hex");

  return {
    epoch: state.epoch,
    changes,
    nextSeq,
    highWaterSeq: state.highWaterSeq,
    hasMore,
    directives,
    dataScopeVersion: scope.dataScopeVersion,
    capabilityVersion: scope.capabilityVersion,
    reportCohortComplete: scope.reportCohortComplete,
    markControlDefault: MARK_CONTROL_DEFAULT,
    pageHash,
  };
}

/**
 * Acknowledge applied cursor / bootstrap completion. Retention safety and
 * diagnostics only: the ack never moves backwards, and an ack beyond the
 * server high-water mark (restore regression) demands a rebootstrap.
 */
export async function nativeCheckpoint(
  sql: Sql,
  token: string,
  input: unknown,
  options: NativeSyncOptions = {},
) {
  const nowMs = options.nowMs ?? Date.now();
  const { auth, secret } = await requireEnabledDevice(sql, token, options);
  await checkNativeRateLimit(sql, "checkpoint", auth.device.id, secret, nowMs);
  const record = strictRecord(
    input,
    ["epoch", "appliedSeq", "bootstrapComplete"],
    "checkpoint",
  );
  const epoch = nonNegativeInt(record.epoch, "checkpoint");
  const appliedSeq = nonNegativeInt(record.appliedSeq, "checkpoint");
  const bootstrapComplete = record.bootstrapComplete === true;
  if (
    record.bootstrapComplete !== undefined &&
    typeof record.bootstrapComplete !== "boolean"
  ) {
    throw validationError("Invalid checkpoint request.");
  }
  const state = await loadSyncState(sql);
  if (epoch !== state.epoch) {
    throw await rebootstrapRequired(
      sql, auth.device.id, auth.actor.id, "epoch_changed", state.epoch,
    );
  }
  if (appliedSeq > state.highWaterSeq) {
    throw await rebootstrapRequired(
      sql, auth.device.id, auth.actor.id, "seq_regression", state.epoch,
    );
  }
  const rows = await sql.query<{ last_acked_seq: number | string }>(
    `update native_devices set
       last_acked_seq = greatest(last_acked_seq, $2),
       bootstrap_epoch = case when $3 then $4 else bootstrap_epoch end,
       last_sync_at = now(), last_seen_at = now(), updated_at = now()
     where id = $1 and revoked_at is null
     returning last_acked_seq`,
    [auth.device.id, appliedSeq, bootstrapComplete, epoch],
  );
  return {
    epoch: state.epoch,
    ackedSeq: rows[0] ? Number(rows[0].last_acked_seq) : appliedSeq,
    highWaterSeq: state.highWaterSeq,
  };
}
