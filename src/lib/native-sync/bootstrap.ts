import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import {
  NATIVE_SYNC_REGISTRY_VERSION,
  SYNC_REGISTRY,
  canonicalJson,
  entityKeyFor,
  getSyncEntity,
  projectRowForRegistryVersion,
  projectedRowHash,
  parseEntityKey,
  syncEntitiesForRegistryVersion,
} from "../school/sync-registry.ts";
import {
  auditDeviceEvent,
  loadActorScope,
  requireEnabledDevice,
  type NativeSyncOptions,
} from "./auth.ts";
import { NativeSyncError, validationError } from "./errors.ts";
import { MARK_CONTROL_DEFAULT, ensureDefaultMarkControls } from "./mark-controls.ts";
import { checkNativeRateLimit } from "./ratelimit.ts";
import { bootstrapScopeClause, entityVisibleToActor } from "./scope.ts";

/**
 * Native sync v2 scoped bootstrap (Phase 1, package S5; design §2.7).
 *
 * Paged, resumable snapshot of exactly the records the actor's scope allows,
 * in registry dependency order, with keyset pagination and an HMAC-signed
 * opaque cursor. The first page captures `snapshotSeq`/epoch/scope version
 * and per-entity scoped counts (the completeness manifest); changes during
 * bootstrap reconcile through the mandatory delta pull from `snapshotSeq`
 * before the client may mark itself ready, so no long transaction is held
 * across HTTP. A partial replica is never marked complete: `complete` is
 * true only on the final page, and scope/epoch/registry drift mid-bootstrap
 * fails with `RESCOPE_REQUIRED`/`REBOOTSTRAP_REQUIRED` instead of leaking.
 *
 * Completeness is proven, not assumed. The v2 cursor carries per-entity
 * `receivedCounts` (rows actually delivered so far); when an entity is
 * exhausted and again before `complete`, received must equal the manifest
 * count for every entity, otherwise the run fails with
 * `REBOOTSTRAP_REQUIRED` (entity/expected/received) instead of ever
 * short-completing. That catches inserts/deletes between pages (there is
 * no snapshot isolation across HTTP pages) and any keyset skip. Duplicate
 * or null entity keys — which keyset pagination would silently skip — are
 * rejected up front with a structured `INTERNAL` error naming the entity
 * (key values are logged server-side only, never returned). Keyset
 * comparisons and ordering use `COLLATE "C"` so pagination order is
 * deterministic byte order regardless of database collation.
 *
 * The v2 cursor is bound to the device and actor that started the run and
 * expires 24h after issue (absolute, not sliding). In-flight v1 cursors
 * from before this upgrade are still accepted once: duplicate/null keys
 * are re-checked and received counts are reconstructed (completed entities
 * from the manifest, the in-progress entity by counting scoped keys at or
 * before the cursor), then the run continues under a v2 cursor — a device
 * mid-bootstrap is not stranded, and any drift still surfaces as a count
 * mismatch rather than a short-complete.
 *
 * Row versions come from `native_sync_row_state` where capture has seeded
 * them; pre-capture rows report version 0 with a freshly computed canonical
 * hash (seeding/reconciliation is S6). Integrity: every page carries a
 * `pageHash` over its rows and the manifest hash over epoch/snapshot/
 * scope/counts, so the client can verify completeness before READY.
 */

export const BOOTSTRAP_DEFAULT_PAGE_SIZE = 500;
export const BOOTSTRAP_MAX_PAGE_SIZE = 500;
const BOOTSTRAP_MAX_PAGE_BYTES = 1024 * 1024;
const BOOTSTRAP_CURSOR_TTL_MS = 24 * 60 * 60 * 1000;

export interface NativeSyncState {
  epoch: number;
  minAvailableSeq: number;
  registryVersion: number;
  highWaterSeq: number;
}

export async function loadSyncState(sql: Sql): Promise<NativeSyncState> {
  const rows = await sql.query<{
    epoch: number | string;
    min_available_seq: number | string;
    registry_version: number | string;
  }>("select epoch, min_available_seq, registry_version from native_sync_state where id = 1");
  const seqRows = await sql.query<{ high: number | string | null }>(
    "select max(seq) as high from native_sync_change_log",
  );
  return {
    epoch: rows[0] ? Number(rows[0].epoch) : 1,
    minAvailableSeq: rows[0] ? Number(rows[0].min_available_seq) : 0,
    registryVersion: rows[0]
      ? Number(rows[0].registry_version)
      : NATIVE_SYNC_REGISTRY_VERSION,
    highWaterSeq: seqRows[0]?.high != null ? Number(seqRows[0].high) : 0,
  };
}

/**
 * Registry entities in bootstrap dependency order, filtered to what a
 * client declaring `registryVersion` can store (absent/invalid = v1, so
 * the previous app release never receives entities it cannot map).
 */
export function bootstrapEntityOrder(registryVersion?: number | null): string[] {
  const allowed = new Set(syncEntitiesForRegistryVersion(registryVersion));
  return Object.values(SYNC_REGISTRY)
    .filter((def) => allowed.has(def.entity))
    .sort((a, b) => a.dependencyRank - b.dependencyRank || a.entity.localeCompare(b.entity))
    .map((def) => def.entity);
}

/** Effective client registry version: declared, clamped, default v1. */
export function effectiveRegistryVersion(declared: unknown): number {
  return typeof declared === "number" &&
    Number.isInteger(declared) &&
    declared >= 1
    ? Math.min(declared, NATIVE_SYNC_REGISTRY_VERSION)
    : 1;
}

interface BootstrapCursorV1 {
  v: 1;
  epoch: number;
  snapshotSeq: number;
  dataScopeVersion: string;
  registryVersion: number;
  entityIndex: number;
  lastKey: string | null;
  counts: Record<string, number>;
  manifestHash: string;
}

interface BootstrapCursor extends Omit<BootstrapCursorV1, "v"> {
  v: 2;
  deviceId: string;
  actorId: string;
  issuedAtMs: number;
  receivedCounts: Record<string, number>;
}

function signCursor(secret: string, payload: string): string {
  return createHmac("sha256", secret)
    .update(`native-bootstrap-cursor:${payload}`)
    .digest("base64url");
}

function encodeCursor(secret: string, cursor: BootstrapCursor): string {
  const payload = Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
  return `${payload}.${signCursor(secret, payload)}`;
}

function isCountRecord(value: unknown): value is Record<string, number> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (entry) => typeof entry === "number" && Number.isInteger(entry) && entry >= 0,
    )
  );
}

function decodeCursor(
  secret: string,
  raw: string,
): BootstrapCursor | BootstrapCursorV1 {
  const separator = raw.lastIndexOf(".");
  if (separator <= 0) throw validationError("Invalid bootstrap cursor.");
  const payload = raw.slice(0, separator);
  const signature = raw.slice(separator + 1);
  const expected = Buffer.from(signCursor(secret, payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw validationError("Invalid bootstrap cursor.");
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as
      Partial<Omit<BootstrapCursor, "v">> & { v?: number };
    if (
      (parsed.v !== 1 && parsed.v !== 2) ||
      typeof parsed.epoch !== "number" ||
      !Number.isInteger(parsed.epoch) ||
      typeof parsed.snapshotSeq !== "number" ||
      !Number.isInteger(parsed.snapshotSeq) ||
      parsed.snapshotSeq < 0 ||
      typeof parsed.dataScopeVersion !== "string" ||
      typeof parsed.registryVersion !== "number" ||
      !Number.isInteger(parsed.registryVersion) ||
      typeof parsed.entityIndex !== "number" ||
      !Number.isInteger(parsed.entityIndex) ||
      !(parsed.lastKey === null || typeof parsed.lastKey === "string") ||
      !isCountRecord(parsed.counts) ||
      typeof parsed.manifestHash !== "string" ||
      (parsed.v === 2 &&
        (typeof parsed.deviceId !== "string" ||
          typeof parsed.actorId !== "string" ||
          typeof parsed.issuedAtMs !== "number" ||
          !Number.isFinite(parsed.issuedAtMs) ||
          !isCountRecord(parsed.receivedCounts)))
    ) {
      throw new Error("shape");
    }
    return parsed as BootstrapCursor;
  } catch {
    throw validationError("Invalid bootstrap cursor.");
  }
}

/** Counts/received records must name exactly the visible entities. */
function validateCountKeys(
  record: Record<string, number>,
  entities: string[],
): void {
  const keys = Object.keys(record);
  if (
    keys.length !== entities.length ||
    !entities.every((entity) => Object.hasOwn(record, entity))
  ) {
    throw validationError("Invalid bootstrap cursor.");
  }
}

function manifestHashFor(
  epoch: number,
  snapshotSeq: number,
  dataScopeVersion: string,
  counts: Record<string, number>,
): string {
  return createHash("sha256")
    .update(canonicalJson({ epoch, snapshotSeq, dataScopeVersion, counts }))
    .digest("hex");
}

function parseBootstrapInput(input: unknown): {
  cursor?: string;
  pageSize: number;
  dataScopeVersion?: string;
  registryVersion?: number;
} {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("Invalid bootstrap request.");
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!["cursor", "pageSize", "dataScopeVersion", "registryVersion"].includes(key)) {
      throw validationError("Invalid bootstrap request.");
    }
  }
  const cursor = record.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 16384)) {
    throw validationError("Invalid bootstrap request.");
  }
  const dataScopeVersion = record.dataScopeVersion;
  if (
    dataScopeVersion !== undefined &&
    (typeof dataScopeVersion !== "string" || dataScopeVersion.length > 128)
  ) {
    throw validationError("Invalid bootstrap request.");
  }
  const registryVersion = record.registryVersion;
  if (
    registryVersion !== undefined &&
    (typeof registryVersion !== "number" ||
      !Number.isInteger(registryVersion) ||
      registryVersion < 1)
  ) {
    throw validationError("Invalid bootstrap request.");
  }
  let pageSize = BOOTSTRAP_DEFAULT_PAGE_SIZE;
  if (record.pageSize !== undefined) {
    if (
      typeof record.pageSize !== "number" ||
      !Number.isInteger(record.pageSize) ||
      record.pageSize < 1
    ) {
      throw validationError("Invalid bootstrap request.");
    }
    pageSize = Math.min(record.pageSize, BOOTSTRAP_MAX_PAGE_SIZE);
  }
  return { cursor, pageSize, dataScopeVersion, registryVersion };
}

export interface BootstrapRow {
  entity: string;
  key: string;
  version: number;
  hash: string;
  data: Record<string, unknown>;
}

function keyColumnsFor(entity: string): string[] {
  const def = getSyncEntity(entity);
  return def.keyFields.map(
    (keyField) => def.fields.find((f) => f.name === keyField)!.column,
  );
}

/**
 * Structured server-data error: the response names only the entity and a
 * reason; offending key values go to server logs only.
 */
function bootstrapDataError(entity: string, reason: string): NativeSyncError {
  return new NativeSyncError(
    "INTERNAL",
    "Some school data needs attention before offline setup can finish. Please contact the school office.",
    { details: { entity, reason } },
  );
}

export async function nativeBootstrap(
  sql: Sql,
  token: string,
  input: unknown,
  options: NativeSyncOptions = {},
) {
  const nowMs = options.nowMs ?? Date.now();
  const { auth, secret } = await requireEnabledDevice(sql, token, options);
  const parsed = parseBootstrapInput(input);
  // Rate-limit bootstrap starts; resumed pages are part of the same run.
  if (!parsed.cursor) {
    await checkNativeRateLimit(sql, "bootstrap", auth.device.id, secret, nowMs);
    // Materialise default mark-entry settings rows before counts are
    // taken, so every (year, term, exam) has an explicit settings row
    // in the snapshot (missing row = open online; see mark-controls.ts).
    await ensureDefaultMarkControls(sql, options.env ?? process.env);
  }
  const scope = await loadActorScope(sql, auth.actor);
  if (parsed.dataScopeVersion && parsed.dataScopeVersion !== scope.dataScopeVersion) {
    throw new NativeSyncError(
      "RESCOPE_REQUIRED",
      "Your access scope has changed. Please refresh your offline data.",
      { details: { dataScopeVersion: scope.dataScopeVersion } },
    );
  }
  const state = await loadSyncState(sql);
  // Entity set is fixed by the client-declared registry version (v1 when
  // absent). On resume the signed cursor's version wins, so a run cannot
  // change shape mid-bootstrap; a conflicting declaration is rejected.
  let clientRegistryVersion = effectiveRegistryVersion(parsed.registryVersion);
  let entities = bootstrapEntityOrder(clientRegistryVersion).filter((entity) =>
    entityVisibleToActor(entity, auth.actor),
  );

  /**
   * Scoped count for one entity, rejecting duplicate/null keys that keyset
   * pagination would silently skip (short-complete) or crash on.
   */
  async function countEntityChecked(entity: string): Promise<number> {
    const def = getSyncEntity(entity);
    const keyColumns = keyColumnsFor(entity);
    const clause = bootstrapScopeClause(entity, auth.actor, scope, 1);
    const nullCondition = keyColumns.map((c) => `t.${c} is null`).join(" or ");
    const rows = await sql.query<{ n: number | string; null_keys: number | string }>(
      `select count(*) as n,
              coalesce(sum(case when (${nullCondition}) then 1 else 0 end), 0) as null_keys
         from ${def.table} t where ${clause.sql}`,
      clause.params,
    );
    const nullKeys = Number(rows[0]?.null_keys ?? 0);
    if (nullKeys > 0) {
      console.error(
        `[native-bootstrap] ${nullKeys} scoped ${entity} row(s) have a null key part`,
      );
      throw bootstrapDataError(entity, "null_key");
    }
    const keyExprs = keyColumns.map((c) => `t.${c}::text collate "C"`);
    const duplicates = await sql.query<Record<string, unknown>>(
      `select ${keyExprs.map((expr, i) => `${expr} as k${i}`).join(", ")}
         from ${def.table} t where ${clause.sql}
        group by ${keyExprs.join(", ")}
       having count(*) > 1
        limit 1`,
      clause.params,
    );
    if (duplicates.length > 0) {
      console.error(
        `[native-bootstrap] duplicate scoped ${entity} key:`,
        keyColumns.map((_, i) => String(duplicates[0][`k${i}`])).join("|"),
      );
      throw bootstrapDataError(entity, "duplicate_key");
    }
    return Number(rows[0]?.n ?? 0);
  }

  async function throwCountMismatch(
    entity: string,
    expected: number,
    received: number,
  ): Promise<never> {
    await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "rebootstrap_forced", {
      reason: "bootstrap_count_mismatch",
      entity,
      expected,
      received,
    });
    throw new NativeSyncError(
      "REBOOTSTRAP_REQUIRED",
      "School data changed during offline setup. Please set up offline access again.",
      { details: { reason: "bootstrap_count_mismatch", entity, expected, received } },
    );
  }

  let cursor: BootstrapCursor;
  if (parsed.cursor) {
    const decoded = decodeCursor(secret, parsed.cursor);
    if (decoded.v === 2) {
      if (decoded.deviceId !== auth.device.id || decoded.actorId !== auth.actor.id) {
        throw validationError("Invalid bootstrap cursor.");
      }
      if (nowMs - decoded.issuedAtMs > BOOTSTRAP_CURSOR_TTL_MS) {
        await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "rebootstrap_forced", {
          reason: "bootstrap_cursor_expired",
        });
        throw new NativeSyncError(
          "REBOOTSTRAP_REQUIRED",
          "Offline setup took too long. Please set up offline access again.",
          { details: { reason: "bootstrap_cursor_expired" } },
        );
      }
      if (decoded.issuedAtMs > nowMs + 5 * 60 * 1000) {
        throw validationError("Invalid bootstrap cursor.");
      }
    }
    if (decoded.dataScopeVersion !== scope.dataScopeVersion) {
      await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "scope_changed", {
        during: "bootstrap",
      });
      throw new NativeSyncError(
        "RESCOPE_REQUIRED",
        "Your access scope has changed. Please restart offline setup.",
        { details: { dataScopeVersion: scope.dataScopeVersion } },
      );
    }
    if (
      parsed.registryVersion !== undefined &&
      effectiveRegistryVersion(parsed.registryVersion) !==
        effectiveRegistryVersion(decoded.registryVersion)
    ) {
      throw validationError("Invalid bootstrap cursor.");
    }
    clientRegistryVersion = effectiveRegistryVersion(decoded.registryVersion);
    entities = bootstrapEntityOrder(clientRegistryVersion).filter((entity) =>
      entityVisibleToActor(entity, auth.actor),
    );
    if (decoded.epoch !== state.epoch) {
      await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "rebootstrap_forced", {
        reason: "epoch_or_registry_changed",
      });
      throw new NativeSyncError(
        "REBOOTSTRAP_REQUIRED",
        "School data was restored or updated. Please set up offline access again.",
        { details: { epoch: state.epoch } },
      );
    }
    if (decoded.entityIndex < 0 || decoded.entityIndex > entities.length) {
      throw validationError("Invalid bootstrap cursor.");
    }
    validateCountKeys(decoded.counts, entities);
    if (
      decoded.manifestHash !==
      manifestHashFor(
        decoded.epoch,
        decoded.snapshotSeq,
        decoded.dataScopeVersion,
        decoded.counts,
      )
    ) {
      throw validationError("Invalid bootstrap cursor.");
    }
    if (decoded.v === 2) {
      validateCountKeys(decoded.receivedCounts, entities);
      cursor = decoded;
    } else {
      // v1 resume (pre-upgrade in-flight run): re-check keys, then
      // reconstruct received counts so completeness is still proven.
      for (const entity of entities) {
        await countEntityChecked(entity);
      }
      const receivedCounts: Record<string, number> = {};
      for (let i = 0; i < entities.length; i += 1) {
        const entity = entities[i];
        if (i < decoded.entityIndex) {
          receivedCounts[entity] = decoded.counts[entity];
        } else if (i === decoded.entityIndex && decoded.lastKey !== null) {
          const def = getSyncEntity(entity);
          const keyColumns = keyColumnsFor(entity);
          const parts = parseEntityKey(decoded.lastKey);
          if (parts.length !== keyColumns.length) {
            throw validationError("Invalid bootstrap cursor.");
          }
          const clause = bootstrapScopeClause(entity, auth.actor, scope, 1);
          const params: unknown[] = [...clause.params];
          const placeholders = parts.map((part) => {
            params.push(part);
            return `$${params.length}::text collate "C"`;
          });
          const atOrBefore =
            keyColumns.length === 1
              ? `t.${keyColumns[0]}::text collate "C" <= ${placeholders[0]}`
              : `(${keyColumns.map((c) => `t.${c}::text collate "C"`).join(", ")}) <= (${placeholders.join(", ")})`;
          const rows = await sql.query<{ n: number | string }>(
            `select count(*) as n from ${def.table} t where ${clause.sql} and ${atOrBefore}`,
            params,
          );
          receivedCounts[entity] = Number(rows[0]?.n ?? 0);
        } else {
          receivedCounts[entity] = 0;
        }
      }
      cursor = {
        ...decoded,
        v: 2,
        deviceId: auth.device.id,
        actorId: auth.actor.id,
        issuedAtMs: nowMs,
        receivedCounts,
      };
    }
  } else {
    const counts: Record<string, number> = {};
    for (const entity of entities) {
      counts[entity] = await countEntityChecked(entity);
    }
    cursor = {
      v: 2,
      epoch: state.epoch,
      snapshotSeq: state.highWaterSeq,
      dataScopeVersion: scope.dataScopeVersion,
      registryVersion: clientRegistryVersion,
      entityIndex: 0,
      lastKey: null,
      counts,
      manifestHash: manifestHashFor(
        state.epoch,
        state.highWaterSeq,
        scope.dataScopeVersion,
        counts,
      ),
      deviceId: auth.device.id,
      actorId: auth.actor.id,
      issuedAtMs: nowMs,
      receivedCounts: Object.fromEntries(entities.map((entity) => [entity, 0])),
    };
  }

  const rows: BootstrapRow[] = [];
  const receivedCounts = { ...cursor.receivedCounts };
  let entityIndex = cursor.entityIndex;
  let lastKey = cursor.lastKey;
  let pageBytes = 0;
  while (rows.length < parsed.pageSize && entityIndex < entities.length) {
    const entity = entities[entityIndex];
    const def = getSyncEntity(entity);
    const keyColumns = keyColumnsFor(entity);
    const selectList = def.fields
      .map((f) => `t.${f.column} as "${f.name}"`)
      .join(", ");
    const clause = bootstrapScopeClause(entity, auth.actor, scope, 1);
    const params: unknown[] = [...clause.params];
    let keyset = "";
    if (lastKey !== null) {
      const parts = parseEntityKey(lastKey);
      if (parts.length !== keyColumns.length) {
        throw validationError("Invalid bootstrap cursor.");
      }
      const placeholders = parts.map((part) => {
        params.push(part);
        return `$${params.length}::text collate "C"`;
      });
      keyset =
        keyColumns.length === 1
          ? ` and t.${keyColumns[0]}::text collate "C" > ${placeholders[0]}`
          : ` and (${keyColumns.map((c) => `t.${c}::text collate "C"`).join(", ")}) > (${placeholders.join(", ")})`;
    }
    const remaining = parsed.pageSize - rows.length;
    params.push(remaining + 1);
    const fetched = await sql.query<Record<string, unknown>>(
      `select ${selectList} from ${def.table} t
        where ${clause.sql}${keyset}
        order by ${keyColumns.map((c) => `t.${c}::text collate "C"`).join(", ")}
        limit $${params.length}`,
      params,
    );
    const pageRows = fetched.slice(0, remaining);
    // Resume position within this entity if the byte cap stops the page:
    // the last key delivered from this entity, or where the entity started.
    let entityResumeKey = lastKey;
    let previousKey = lastKey;
    for (const raw of pageRows) {
      let row: BootstrapRow;
      try {
        // Project to the client's declared registry version and hash
        // exactly what is sent: a v1/v2 client must never receive (or
        // be asked to verify) v3+ fields it cannot store.
        const data = projectRowForRegistryVersion(entity, raw, clientRegistryVersion);
        row = {
          entity,
          key: entityKeyFor(entity, data),
          version: 0,
          hash: projectedRowHash(data),
          data,
        };
      } catch (error) {
        // Poison row (e.g. a null key inserted mid-bootstrap): structured
        // error naming the entity, never a bare 500 that loses the page.
        console.error(
          `[native-bootstrap] unserialisable ${entity} row, key parts:`,
          def.keyFields.map((f) => String(raw[f])).join("|"),
          error instanceof Error ? error.name : "unknown error",
        );
        throw bootstrapDataError(entity, "row_serialisation_failed");
      }
      if (row.key === previousKey) {
        console.error(`[native-bootstrap] duplicate scoped ${entity} key:`, row.key);
        throw bootstrapDataError(entity, "duplicate_key");
      }
      const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8");
      if (rows.length > 0 && pageBytes + rowBytes > BOOTSTRAP_MAX_PAGE_BYTES) {
        // Byte cap reached: resume from the last row of this entity
        // delivered so far (null if none yet — the next page starts it).
        lastKey = entityResumeKey;
        return finishPage(false);
      }
      pageBytes += rowBytes;
      rows.push(row);
      receivedCounts[entity] += 1;
      previousKey = row.key;
      entityResumeKey = row.key;
      lastKey = row.key;
    }
    if (fetched.length > remaining) {
      // More rows remain in this entity.
      return finishPage(false);
    }
    if (receivedCounts[entity] !== cursor.counts[entity]) {
      await throwCountMismatch(entity, cursor.counts[entity], receivedCounts[entity]);
    }
    entityIndex += 1;
    lastKey = null;
  }
  return finishPage(entityIndex >= entities.length);

  async function finishPage(complete: boolean) {
    if (complete) {
      for (const entity of entities) {
        if (receivedCounts[entity] !== cursor.counts[entity]) {
          await throwCountMismatch(entity, cursor.counts[entity], receivedCounts[entity]);
        }
      }
    }
    // Attach captured row versions where row_state has them.
    if (rows.length > 0) {
      const states = await sql
        .query<{ entity_type: string; entity_key: string; version: number | string }>(
          `select rs.entity_type, rs.entity_key, rs.version
             from native_sync_row_state rs
             join unnest($1::text[], $2::text[]) as wanted(entity_type, entity_key)
               on wanted.entity_type = rs.entity_type
              and wanted.entity_key = rs.entity_key
            where rs.deleted_at is null`,
          [rows.map((row) => row.entity), rows.map((row) => row.key)],
        )
        .catch(() => [] as { entity_type: string; entity_key: string; version: number | string }[]);
      const byKey = new Map(
        states.map((s) => [`${s.entity_type}|${s.entity_key}`, Number(s.version)]),
      );
      for (const row of rows) {
        row.version = byKey.get(`${row.entity}|${row.key}`) ?? 0;
      }
    }
    const pageHash = createHash("sha256")
      .update(
        canonicalJson(
          rows.map((row) => ({
            entity: row.entity,
            key: row.key,
            version: row.version,
            hash: row.hash,
          })),
        ),
      )
      .digest("hex");
    if (complete) {
      await sql
        .query(
          "update native_devices set bootstrap_epoch = $2, updated_at = now() where id = $1",
          [auth.device.id, cursor.epoch],
        )
        .catch(() => undefined);
    }
    return {
      epoch: cursor.epoch,
      snapshotSeq: cursor.snapshotSeq,
      dataScopeVersion: cursor.dataScopeVersion,
      registryVersion: cursor.registryVersion,
      rows,
      nextCursor: complete
        ? null
        : encodeCursor(secret, { ...cursor, entityIndex, lastKey, receivedCounts }),
      complete,
      // Positions may only be computed offline from a complete cohort.
      reportCohortComplete: scope.reportCohortComplete,
      markControlDefault: MARK_CONTROL_DEFAULT,
      counts: cursor.counts,
      manifestHash: cursor.manifestHash,
      pageHash,
    };
  }
}
