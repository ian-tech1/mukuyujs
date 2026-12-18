import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import {
  NATIVE_SYNC_REGISTRY_VERSION,
  SYNC_REGISTRY,
  canonicalJson,
  canonicalRowData,
  entityKeyFor,
  getSyncEntity,
  nativeSyncRowHash,
  parseEntityKey,
} from "../school/sync-registry.ts";
import {
  auditDeviceEvent,
  loadActorScope,
  requireEnabledDevice,
  type NativeSyncOptions,
} from "./auth.ts";
import { NativeSyncError, validationError } from "./errors.ts";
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
 * Row versions come from `native_sync_row_state` where capture has seeded
 * them; pre-capture rows report version 0 with a freshly computed canonical
 * hash (seeding/reconciliation is S6). Integrity: every page carries a
 * `pageHash` over its rows and the manifest hash over epoch/snapshot/
 * scope/counts, so the client can verify completeness before READY.
 */

export const BOOTSTRAP_DEFAULT_PAGE_SIZE = 500;
export const BOOTSTRAP_MAX_PAGE_SIZE = 500;
const BOOTSTRAP_MAX_PAGE_BYTES = 1024 * 1024;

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

/** Registry entities in bootstrap dependency order. */
export function bootstrapEntityOrder(): string[] {
  return Object.values(SYNC_REGISTRY)
    .sort((a, b) => a.dependencyRank - b.dependencyRank || a.entity.localeCompare(b.entity))
    .map((def) => def.entity);
}

interface BootstrapCursor {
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

function signCursor(secret: string, payload: string): string {
  return createHmac("sha256", secret)
    .update(`native-bootstrap-cursor:${payload}`)
    .digest("base64url");
}

function encodeCursor(secret: string, cursor: BootstrapCursor): string {
  const payload = Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
  return `${payload}.${signCursor(secret, payload)}`;
}

function decodeCursor(secret: string, raw: string): BootstrapCursor {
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
      Partial<BootstrapCursor>;
    if (
      parsed.v !== 1 ||
      typeof parsed.epoch !== "number" ||
      typeof parsed.snapshotSeq !== "number" ||
      typeof parsed.dataScopeVersion !== "string" ||
      typeof parsed.registryVersion !== "number" ||
      typeof parsed.entityIndex !== "number" ||
      !(parsed.lastKey === null || typeof parsed.lastKey === "string") ||
      !parsed.counts ||
      typeof parsed.counts !== "object" ||
      typeof parsed.manifestHash !== "string"
    ) {
      throw new Error("shape");
    }
    return parsed as BootstrapCursor;
  } catch {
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
} {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("Invalid bootstrap request.");
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!["cursor", "pageSize", "dataScopeVersion"].includes(key)) {
      throw validationError("Invalid bootstrap request.");
    }
  }
  const cursor = record.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 8192)) {
    throw validationError("Invalid bootstrap request.");
  }
  const dataScopeVersion = record.dataScopeVersion;
  if (
    dataScopeVersion !== undefined &&
    (typeof dataScopeVersion !== "string" || dataScopeVersion.length > 128)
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
  return { cursor, pageSize, dataScopeVersion };
}

export interface BootstrapRow {
  entity: string;
  key: string;
  version: number;
  hash: string;
  data: Record<string, unknown>;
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
  const entities = bootstrapEntityOrder().filter((entity) =>
    entityVisibleToActor(entity, auth.actor),
  );

  let cursor: BootstrapCursor;
  if (parsed.cursor) {
    cursor = decodeCursor(secret, parsed.cursor);
    if (cursor.dataScopeVersion !== scope.dataScopeVersion) {
      await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "scope_changed", {
        during: "bootstrap",
      });
      throw new NativeSyncError(
        "RESCOPE_REQUIRED",
        "Your access scope has changed. Please restart offline setup.",
        { details: { dataScopeVersion: scope.dataScopeVersion } },
      );
    }
    if (cursor.epoch !== state.epoch || cursor.registryVersion !== state.registryVersion) {
      await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "rebootstrap_forced", {
        reason: "epoch_or_registry_changed",
      });
      throw new NativeSyncError(
        "REBOOTSTRAP_REQUIRED",
        "School data was restored or updated. Please set up offline access again.",
        { details: { epoch: state.epoch } },
      );
    }
  } else {
    const counts: Record<string, number> = {};
    for (const entity of entities) {
      const def = getSyncEntity(entity);
      const clause = bootstrapScopeClause(entity, auth.actor, scope, 1);
      const rows = await sql.query<{ n: number | string }>(
        `select count(*) as n from ${def.table} t where ${clause.sql}`,
        clause.params,
      );
      counts[entity] = Number(rows[0]?.n ?? 0);
    }
    cursor = {
      v: 1,
      epoch: state.epoch,
      snapshotSeq: state.highWaterSeq,
      dataScopeVersion: scope.dataScopeVersion,
      registryVersion: state.registryVersion,
      entityIndex: 0,
      lastKey: null,
      counts,
      manifestHash: manifestHashFor(
        state.epoch,
        state.highWaterSeq,
        scope.dataScopeVersion,
        counts,
      ),
    };
  }

  const rows: BootstrapRow[] = [];
  let entityIndex = cursor.entityIndex;
  let lastKey = cursor.lastKey;
  let pageBytes = 0;
  while (rows.length < parsed.pageSize && entityIndex < entities.length) {
    const entity = entities[entityIndex];
    const def = getSyncEntity(entity);
    const keyColumns = def.keyFields.map(
      (keyField) => def.fields.find((f) => f.name === keyField)!.column,
    );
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
        return `$${params.length}`;
      });
      keyset =
        keyColumns.length === 1
          ? ` and t.${keyColumns[0]}::text > ${placeholders[0]}`
          : ` and (${keyColumns.map((c) => `t.${c}::text`).join(", ")}) > (${placeholders.join(", ")})`;
    }
    const remaining = parsed.pageSize - rows.length;
    params.push(remaining + 1);
    const fetched = await sql.query<Record<string, unknown>>(
      `select ${selectList} from ${def.table} t
        where ${clause.sql}${keyset}
        order by ${keyColumns.map((c) => `t.${c}::text`).join(", ")}
        limit $${params.length}`,
      params,
    );
    const pageRows = fetched.slice(0, remaining);
    let rowsInEntity = 0;
    for (const raw of pageRows) {
      const data = canonicalRowData(entity, raw);
      const row: BootstrapRow = {
        entity,
        key: entityKeyFor(entity, data),
        version: 0,
        hash: nativeSyncRowHash(entity, data),
        data,
      };
      const rowBytes = JSON.stringify(row).length;
      if (rowsInEntity > 0 && pageBytes + rowBytes > BOOTSTRAP_MAX_PAGE_BYTES) {
        // Byte cap reached mid-entity: resume from the previous row.
        entityIndex = entities.indexOf(entity);
        lastKey = rows[rows.length - 1].key;
        return finishPage(false);
      }
      pageBytes += rowBytes;
      rowsInEntity += 1;
      rows.push(row);
      lastKey = row.key;
    }
    if (fetched.length > remaining) {
      // More rows remain in this entity.
      return finishPage(false);
    }
    entityIndex += 1;
    lastKey = null;
  }
  return finishPage(entityIndex >= entities.length);

  async function finishPage(complete: boolean) {
    // Attach captured row versions where row_state has them.
    if (rows.length > 0) {
      const keys = rows.map((row) => row.key);
      const states = await sql
        .query<{ entity_type: string; entity_key: string; version: number | string }>(
          `select entity_type, entity_key, version from native_sync_row_state
            where entity_key = any($1::text[]) and deleted_at is null`,
          [keys],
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
        : encodeCursor(secret, { ...cursor, entityIndex, lastKey }),
      complete,
      counts: cursor.counts,
      manifestHash: cursor.manifestHash,
      pageHash,
    };
  }
}
