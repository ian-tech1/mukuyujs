import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { SYNC_REGISTRY, nativeSyncRowHash } from "../school/sync-registry.ts";
import {
  pruneNativeSyncRetention,
  reconcileNativeSyncRowState,
  seedNativeSyncRowState,
} from "./maintenance.ts";

/**
 * S8 maintenance tests on embedded PGlite (DATABASE_URL unset). Domain
 * tables are generated from the registry allow-lists (no FKs), native
 * tables mirror 0062/0063/0064. All records are fake fixtures; flags are
 * opened only inside this throwaway test database.
 */

function pgliteSql(pg: PGlite): Sql {
  const make = (runner: {
    query: (statement: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  }): Sql => {
    const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      let statement = strings[0];
      for (let index = 0; index < values.length; index += 1) {
        statement += `$${index + 1}${strings[index + 1]}`;
      }
      return runner.query(statement, values).then((result) => result.rows);
    }) as unknown as Sql;
    sql.query = async <T = Record<string, unknown>>(
      statement: string,
      params: unknown[] = [],
    ) => (await runner.query(statement, params)).rows as T[];
    sql.transaction = (work) => pg.transaction(async (tx) => work(make(tx as never)));
    return sql;
  };
  return make(pg as never);
}

const ENV_ON = { NATIVE_SYNC_ENABLED: "true" };

const COLUMN_TYPES: Record<string, string> = {
  string: "text",
  number: "numeric",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamptz",
  json: "jsonb",
};

async function setup(syncEnabled = true) {
  const pg = new PGlite();
  const domainDdl = Object.values(SYNC_REGISTRY)
    .map((def) => {
      const columns = def.fields
        .map((f) => `${f.column} ${COLUMN_TYPES[f.type]}`)
        .join(", ");
      return `create table if not exists ${def.table} (${columns});`;
    })
    .join("\n");
  await pg.exec(`
    ${domainDdl}
    create table native_sync_settings (
      id smallint primary key, sync_enabled boolean not null default false,
      enrolment_test_accounts_only boolean not null default true,
      change_log_retention_days int not null default 180);
    insert into native_sync_settings (id, sync_enabled) values (1, ${syncEnabled});
    create table native_sync_state (
      id smallint primary key, epoch bigint not null default 1,
      min_available_seq bigint not null default 0, registry_version int not null default 1,
      updated_at timestamptz not null default now());
    insert into native_sync_state (id, epoch) values (1, 1);
    create table native_sync_row_state (
      entity_type text not null, entity_key text not null, school_id int not null default 1,
      version bigint not null, row_hash char(64), last_seq bigint, deleted_at timestamptz,
      learner_id text, grade_id text, stream_id text, subject_id text,
      owner_user_id text, audience text, updated_at timestamptz not null default now(),
      primary key (entity_type, entity_key));
    create table native_sync_change_log (
      seq bigserial primary key, school_id int not null default 1, epoch bigint not null default 1,
      entity_type text not null, entity_key text not null, operation text not null,
      row_version bigint, row_hash char(64), payload jsonb,
      learner_id text, grade_id text, stream_id text, subject_id text,
      owner_user_id text, audience text, actor_id text, device_id text,
      operation_id text, origin text not null, created_at timestamptz not null default now());
    create table native_devices (
      id text primary key, owner_id text not null, last_acked_seq bigint not null default 0,
      last_seen_at timestamptz, revoked_at timestamptz);
    create table local_first_operation_ledger (
      school_id int not null default 1, operation_id text not null,
      actor_id text, entity_type text, entity_id text, operation_kind text,
      payload_hash text, status text not null default 'processing', response jsonb,
      device_id text, change_seq bigint, completed_at timestamptz, expires_at timestamptz,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      primary key (school_id, operation_id));
    create table native_sync_rate_limits (
      bucket_key_hash char(64) not null, window_start timestamptz not null,
      request_count int not null default 0, expires_at timestamptz,
      primary key (bucket_key_hash, window_start));
    insert into subjects (id, name, short_name, sort) values ('sub_1', 'MATHEMATICS', 'MATH', 1);
    insert into learners (id, roll, full_name, gender, grade_id, stream_id, status, admission_number, cohort_year)
      values ('lrn_1', 1, 'TEST LEARNER', 'FEMALE', 'grd_1', 'str_1', 'active', 'ADM-001', '2026');
    insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id, status)
      values ('lrn_1', 'sub_1', 'exm_1', 74, 'yr_1', 'trm_1', 'grd_1', 'str_1', 'recorded');
  `);
  return { pg, sql: pgliteSql(pg) };
}

test("seeding creates version-1 row state with no change-log rows and is idempotent", async () => {
  const { pg, sql } = await setup();
  try {
    const first = await seedNativeSyncRowState(sql, { env: ENV_ON });
    assert.equal(first.seeded.subjects, 1);
    assert.equal(first.seeded.learners, 1);
    assert.equal(first.seeded.marks, 1);
    assert.equal(first.totalSeeded, 3);
    const log = await sql.query("select seq from native_sync_change_log");
    assert.equal(log.length, 0, "seeding must not flood the delta log");
    const state = await sql.query<{ version: number | string; row_hash: string; learner_id: string | null }>(
      "select version, row_hash, learner_id from native_sync_row_state where entity_type = 'marks'",
    );
    assert.equal(Number(state[0].version), 1);
    assert.equal(state[0].learner_id, "lrn_1");
    assert.equal(
      state[0].row_hash,
      nativeSyncRowHash("marks", {
        learnerId: "lrn_1", subjectId: "sub_1", examId: "exm_1", score: 74,
        yearId: "yr_1", termId: "trm_1", gradeId: "grd_1", streamId: "str_1",
        status: "recorded",
      }),
    );
    const second = await seedNativeSyncRowState(sql, { env: {} });
    assert.equal(second.totalSeeded, 0);
    await assert.rejects(
      seedNativeSyncRowState(sql, { env: { NATIVE_SYNC_ENABLED: "false" } }),
      /not enabled/,
    );
    assert.equal(second.alreadyPresent, 3);
    // Clean state reconciles with zero drift.
    const report = await reconcileNativeSyncRowState(sql, { env: ENV_ON });
    assert.equal(report.driftCount, 0);
  } finally {
    await pg.close();
  }
});

test("seeding and repair fail closed while capture flags are off; report-only still works", async () => {
  const { pg, sql } = await setup(false);
  try {
    await assert.rejects(seedNativeSyncRowState(sql, { env: ENV_ON }), /not enabled/);
    await assert.rejects(seedNativeSyncRowState(sql, { env: {} }), /not enabled/);
    await assert.rejects(
      reconcileNativeSyncRowState(sql, { env: ENV_ON, repair: true }),
      /not enabled/,
    );
    const report = await reconcileNativeSyncRowState(sql, { env: {} });
    assert.equal(report.driftCount, 3);
    assert.equal(report.byKind.missing_state, 3);
    assert.equal((await sql.query("select * from native_sync_row_state")).length, 0);
  } finally {
    await pg.close();
  }
});

test("reconciliation reports every drift kind and repair converges through the log", async () => {
  const { pg, sql } = await setup();
  try {
    await seedNativeSyncRowState(sql, { env: ENV_ON });
    // Hash drift: domain changed outside capture (manual SQL / missed path).
    await sql.query("update marks set score = 80 where learner_id = 'lrn_1'");
    // Missing state: new domain row with no row state.
    await sql.query(
      "insert into subjects (id, name, short_name, sort) values ('sub_2', 'ENGLISH', 'ENG', 2)",
    );
    // Tombstone over a live row.
    await sql.query(
      "update native_sync_row_state set deleted_at = now(), row_hash = null where entity_type = 'learners'",
    );
    // Orphan state: domain row gone, state still live.
    await sql.query(
      `insert into native_sync_row_state (entity_type, entity_key, version, row_hash, audience)
       values ('subjects', 'sub_gone', 3, repeat('a', 64), 'school')`,
    );

    const report = await reconcileNativeSyncRowState(sql, { env: ENV_ON });
    assert.equal(report.driftCount, 4);
    assert.deepEqual(report.byKind, {
      missing_state: 1,
      hash_drift: 1,
      tombstone_with_live_row: 1,
      orphan_state: 1,
    });
    assert.equal((await sql.query("select seq from native_sync_change_log")).length, 0,
      "report-only must not write");

    const repaired = await reconcileNativeSyncRowState(sql, {
      env: ENV_ON,
      repair: true,
      actorId: "usr_admin_test",
    });
    assert.equal(repaired.repaired, 4);
    const log = await sql.query<{ entity_type: string; operation: string; origin: string; payload: Record<string, unknown> | null }>(
      "select entity_type, operation, origin, payload from native_sync_change_log order by seq",
    );
    assert.equal(log.length, 4);
    assert.ok(log.every((row) => row.origin === "system"));
    const markLog = log.find((row) => row.entity_type === "marks");
    assert.equal(markLog?.payload?.score, 80);
    const orphanLog = log.find((row) => row.operation === "delete");
    assert.equal(orphanLog?.entity_type, "subjects");
    assert.equal(orphanLog?.payload, null);

    const after = await reconcileNativeSyncRowState(sql, { env: ENV_ON, repair: true });
    assert.equal(after.driftCount, 0);
    assert.equal(after.repaired, 0, "repair is idempotent");
  } finally {
    await pg.close();
  }
});

test("pruning advances the retention floor, keeps the high-water anchor, honours dry-run", async () => {
  const { pg, sql } = await setup();
  try {
    const now = Date.now();
    const old = new Date(now - 200 * 86_400_000).toISOString();
    const recent = new Date(now - 2 * 86_400_000).toISOString();
    await sql.query(
      `insert into native_sync_change_log
         (epoch, entity_type, entity_key, operation, row_version, row_hash, payload, origin, created_at)
       values (1, 'subjects', 'sub_1', 'upsert', 1, repeat('b', 64), '{}'::jsonb, 'web', $1),
              (1, 'subjects', 'sub_1', 'upsert', 2, repeat('c', 64), '{}'::jsonb, 'web', $1),
              (1, 'subjects', 'sub_1', 'upsert', 3, repeat('d', 64), '{}'::jsonb, 'web', $2)`,
      [old, recent],
    );
    await sql.query(
      `insert into native_sync_row_state (entity_type, entity_key, version, deleted_at, audience)
       values ('subjects', 'sub_old_tombstone', 2, $1, 'school'),
              ('subjects', 'sub_new_tombstone', 2, $2, 'school')`,
      [new Date(now - 400 * 86_400_000).toISOString(), recent],
    );
    await sql.query(
      `insert into local_first_operation_ledger (operation_id, status, expires_at)
       values ('op_expired', 'acknowledged', $1), ('op_live', 'acknowledged', $2)`,
      [old, new Date(now + 86_400_000).toISOString()],
    );
    await sql.query(
      `insert into native_sync_rate_limits (bucket_key_hash, window_start, expires_at)
       values (repeat('e', 64), $1, $1)`,
      [old],
    );
    await sql.query(
      "insert into native_devices (id, owner_id, last_acked_seq, last_seen_at) values ('dev_1', 'usr_1', 1, $1)",
      [recent],
    );

    const dry = await pruneNativeSyncRetention(sql, { dryRun: true, nowMs: now });
    assert.equal(dry.changeLogDeleted, 2);
    assert.equal(dry.tombstonesDeleted, 1);
    assert.equal(dry.ledgerDeleted, 1);
    assert.equal(dry.rateLimitsDeleted, 1);
    assert.equal(dry.minAvailableSeq, 0, "dry-run must not move the floor");
    assert.equal(dry.minAckedSeqRecentDevices, 1);
    assert.equal((await sql.query("select seq from native_sync_change_log")).length, 3);

    const pruned = await pruneNativeSyncRetention(sql, { nowMs: now });
    assert.equal(pruned.changeLogDeleted, 2);
    assert.equal(pruned.minAvailableSeq, 2);
    const remaining = await sql.query<{ seq: number | string }>(
      "select seq from native_sync_change_log order by seq",
    );
    assert.deepEqual(remaining.map((row) => Number(row.seq)), [3],
      "recent row retained as high-water anchor");
    const state = await sql.query<{ min_available_seq: number | string }>(
      "select min_available_seq from native_sync_state where id = 1",
    );
    assert.equal(Number(state[0].min_available_seq), 2);
    assert.equal(
      (await sql.query("select entity_key from native_sync_row_state where deleted_at is not null")).length,
      1,
      "only the 365-day-old tombstone is pruned",
    );
    // Second prune is a no-op and never moves the floor backwards.
    const again = await pruneNativeSyncRetention(sql, { nowMs: now });
    assert.equal(again.changeLogDeleted, 0);
    assert.equal(again.minAvailableSeq, 2);
  } finally {
    await pg.close();
  }
});

test("pruning past-epoch rows after a restore epoch bump", async () => {
  const { pg, sql } = await setup();
  try {
    await sql.query("update native_sync_state set epoch = 2, min_available_seq = 2 where id = 1");
    await sql.query(
      `insert into native_sync_change_log
         (epoch, entity_type, entity_key, operation, row_version, row_hash, payload, origin)
       values (1, 'subjects', 'sub_1', 'upsert', 1, repeat('b', 64), '{}'::jsonb, 'web'),
              (2, 'native_sync_state', 'epoch|2', 'epoch', null, null, null, 'restore'),
              (2, 'subjects', 'sub_1', 'upsert', 2, repeat('c', 64), '{}'::jsonb, 'web')`,
    );
    const pruned = await pruneNativeSyncRetention(sql, {});
    assert.equal(pruned.epoch, 2);
    assert.equal(pruned.changeLogDeleted, 1, "only the past-epoch row is pruned");
    assert.equal(pruned.minAvailableSeq, 2, "floor stays at the epoch marker");
    const remaining = await sql.query<{ seq: number | string }>(
      "select seq from native_sync_change_log order by seq",
    );
    assert.deepEqual(remaining.map((row) => Number(row.seq)), [2, 3]);
  } finally {
    await pg.close();
  }
});
