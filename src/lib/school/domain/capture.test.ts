import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../../db.ts";
import {
  bumpSyncEpochAfterRestore,
  captureRowAfterWrite,
  captureRowsAfterWrite,
  captureSnapshottedRows,
  readSyncRow,
  snapshotSyncRows,
  withSyncCapture,
} from "./capture.ts";

/**
 * S6 web-mutation capture tests on embedded PGlite (DATABASE_URL unset).
 * Domain tables mirror the registry allow-lists for marks/learners/
 * daily_attendance plus `public_code` on learners to prove it never enters
 * a change-log payload; native tables mirror 0062/0063 without FKs. All
 * records are fake fixtures. Flags are opened only inside this throwaway
 * test database.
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

const ENV_UNSET = {};
const ENV_KILL = { NATIVE_SYNC_ENABLED: "false" };

async function setup(syncEnabled: boolean): Promise<{ pg: PGlite; sql: Sql }> {
  const pg = new PGlite();
  await pg.exec(`
    create table learners (
      id text primary key, roll int not null, full_name text not null,
      gender text not null, grade_id text not null, stream_id text not null,
      status text not null default 'active', public_code text not null default '',
      admission_number text, cohort_year text not null default '2026');
    create table marks (
      learner_id text not null, subject_id text not null, exam_id text not null,
      score numeric, year_id text not null, term_id text not null,
      grade_id text not null, stream_id text not null,
      status text not null default 'recorded',
      primary key (learner_id, subject_id, exam_id, year_id, term_id));
    create table daily_attendance (
      id text primary key, learner_id text not null, attendance_date date not null,
      year_id text not null, term_id text not null, grade_id text not null,
      stream_id text not null, status text not null, note text not null default '',
      unique (learner_id, attendance_date));
    create table native_sync_settings (id smallint primary key, sync_enabled boolean not null default false);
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
      id text primary key, owner_id text not null, bootstrap_epoch bigint,
      data_scope_version text, revoked_at timestamptz,
      updated_at timestamptz not null default now());
    create table school_audit_log (
      id text primary key, actor_id text, actor_name text not null default '',
      actor_role text not null default '', action text not null,
      target_type text not null, target_id text not null default '',
      summary text not null default '', created_at timestamptz not null default now());
    insert into learners (id, roll, full_name, gender, grade_id, stream_id, public_code, admission_number)
      values ('lrn_test1', 1, 'TEST LEARNER', 'FEMALE', 'grd_1', 'str_1', 'secretcode', 'ADM-001');
  `);
  return { pg, sql: pgliteSql(pg) };
}

async function changeLog(sql: Sql) {
  return sql.query<{
    entity_type: string;
    entity_key: string;
    operation: string;
    row_version: number | string | null;
    payload: Record<string, unknown> | null;
    learner_id: string | null;
    grade_id: string | null;
    stream_id: string | null;
    origin: string;
    actor_id: string | null;
  }>(
    "select entity_type, entity_key, operation, row_version, payload, learner_id, grade_id, stream_id, origin, actor_id from native_sync_change_log order by seq",
  );
}

test("kill switch on: withSyncCapture runs unwrapped, helpers query nothing, no log rows", async () => {
  const { pg, sql } = await setup(true);
  try {
    let sawTransaction = false;
    const result = await withSyncCapture(
      sql,
      async (tx, capture) => {
        sawTransaction = tx !== sql;
        assert.equal(capture, false);
        await tx`insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id)
                 values ('lrn_test1', 'sub_1', 'exm_1', 74, 'yr_1', 'trm_1', 'grd_1', 'str_1')`;
        await captureRowAfterWrite(tx, capture, "marks", ["lrn_test1", "sub_1", "exm_1", "yr_1", "trm_1"], {
          actorId: "usr_test",
          origin: "web",
        });
        assert.deepEqual(await snapshotSyncRows(tx, capture, "marks", "learner_id = $1", ["lrn_test1"]), []);
        return "done";
      },
      ENV_KILL,
    );
    assert.equal(result, "done");
    assert.equal(sawTransaction, false, "kill-switch path must not open a transaction");
    assert.deepEqual(await changeLog(sql), []);
    const marks = await sql.query("select score from marks");
    assert.equal(marks.length, 1, "domain write still happened exactly as before");
  } finally {
    await pg.close();
  }
});

test("env unset but database settings off: write commits, capture stays silent", async () => {
  const { pg, sql } = await setup(false);
  try {
    await withSyncCapture(
      sql,
      async (tx, capture) => {
        assert.equal(capture, false);
        await tx`update learners set roll = 2 where id = 'lrn_test1'`;
        await captureRowAfterWrite(tx, capture, "learners", ["lrn_test1"], {
          actorId: "usr_test",
          origin: "web",
        });
      },
      ENV_UNSET,
    );
    assert.deepEqual(await changeLog(sql), []);
    const rows = await sql.query<{ roll: number }>("select roll from learners where id = 'lrn_test1'");
    assert.equal(Number(rows[0].roll), 2);
  } finally {
    await pg.close();
  }
});

test("database on, env unset: mark/learner/attendance writes log allow-listed payloads in the same transaction", async () => {
  const { pg, sql } = await setup(true);
  try {
    await withSyncCapture(
      sql,
      async (tx, capture) => {
        assert.equal(capture, true);
        await tx`insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id)
                 values ('lrn_test1', 'sub_1', 'exm_1', 74, 'yr_1', 'trm_1', 'grd_1', 'str_1')`;
        await captureRowAfterWrite(tx, capture, "marks", ["lrn_test1", "sub_1", "exm_1", "yr_1", "trm_1"], {
          actorId: "usr_test",
          origin: "web",
        });
        await tx`update learners set roll = 3 where id = 'lrn_test1'`;
        await captureRowAfterWrite(tx, capture, "learners", ["lrn_test1"], {
          actorId: "usr_test",
          origin: "import",
        });
        await tx`insert into daily_attendance (id, learner_id, attendance_date, year_id, term_id, grade_id, stream_id, status, note)
                 values ('att_1', 'lrn_test1', '2026-12-18'::date, 'yr_1', 'trm_1', 'grd_1', 'str_1', 'present', '')`;
        await captureRowsAfterWrite(tx, capture, "daily_attendance", [["lrn_test1", "2026-12-18"]], {
          actorId: "usr_test",
          origin: "web",
        });
      },
      ENV_UNSET,
    );
    const log = await changeLog(sql);
    assert.deepEqual(
      log.map((row) => [row.entity_type, row.operation, Number(row.row_version), row.origin]),
      [
        ["marks", "upsert", 1, "web"],
        ["learners", "upsert", 1, "import"],
        ["daily_attendance", "upsert", 1, "web"],
      ],
    );
    assert.equal(log[0].payload?.score, 74);
    assert.equal(log[0].learner_id, "lrn_test1");
    assert.equal(log[0].grade_id, "grd_1");
    // public_code is a report-access credential: never in the payload.
    assert.equal("publicCode" in (log[1].payload ?? {}), false);
    assert.equal(JSON.stringify(log[1].payload).includes("secretcode"), false);
    assert.equal(log[2].payload?.attendanceDate, "2026-12-18");
    assert.ok(log.every((row) => row.actor_id === "usr_test"));

    // Unchanged re-capture is a no-op (no version bump, no log row).
    await withSyncCapture(
      sql,
      async (tx, capture) => {
        await captureRowAfterWrite(tx, capture, "marks", ["lrn_test1", "sub_1", "exm_1", "yr_1", "trm_1"], {
          actorId: "usr_test",
          origin: "web",
        });
      },
      ENV_UNSET,
    );
    assert.equal((await changeLog(sql)).length, 3);
  } finally {
    await pg.close();
  }
});

test("capture failure rolls back the domain write (same transaction)", async () => {
  const { pg, sql } = await setup(true);
  try {
    await assert.rejects(
      withSyncCapture(
        sql,
        async (tx, capture) => {
          await tx`insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id)
                   values ('lrn_test1', 'sub_1', 'exm_1', 74, 'yr_1', 'trm_1', 'grd_1', 'str_1')`;
          await captureRowAfterWrite(tx, capture, "marks", ["lrn_test1", "sub_1", "exm_1", "yr_1", "trm_1"], {
            actorId: "usr_test",
            origin: "web",
          });
          throw new Error("simulated failure after capture");
        },
        ENV_UNSET,
      ),
      /simulated failure/,
    );
    assert.deepEqual(await sql.query("select * from marks"), []);
    assert.deepEqual(await changeLog(sql), []);
    assert.deepEqual(await sql.query("select * from native_sync_row_state"), []);
  } finally {
    await pg.close();
  }
});

test("bulk delete snapshots keep tombstone scope; deleteIfMissing false never tombstones", async () => {
  const { pg, sql } = await setup(true);
  try {
    await sql.query(
      `insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id)
       values ('lrn_test1', 'sub_1', 'exm_1', 74, 'yr_1', 'trm_1', 'grd_1', 'str_1'),
              ('lrn_test1', 'sub_2', 'exm_1', 80, 'yr_1', 'trm_1', 'grd_1', 'str_1')`,
    );
    await withSyncCapture(
      sql,
      async (tx, capture) => {
        const snapshots = await snapshotSyncRows(tx, capture, "marks", "exam_id = $1", ["exm_1"]);
        assert.equal(snapshots.length, 2);
        await tx`delete from marks where exam_id = 'exm_1'`;
        await captureSnapshottedRows(tx, capture, "marks", snapshots, {
          actorId: "usr_test",
          origin: "web",
        });
        // Update-only handler matching zero rows must not create a tombstone.
        const missing = await captureRowAfterWrite(
          tx,
          capture,
          "learners",
          ["lrn_missing"],
          { actorId: "usr_test", origin: "web" },
          { deleteIfMissing: false },
        );
        assert.equal(missing, null);
      },
      ENV_UNSET,
    );
    const log = await changeLog(sql);
    assert.equal(log.length, 2);
    assert.ok(log.every((row) => row.operation === "delete" && row.payload === null));
    assert.ok(log.every((row) => row.grade_id === "grd_1" && row.stream_id === "str_1"));
    const tombstones = await sql.query<{ deleted_at: unknown }>(
      "select deleted_at from native_sync_row_state where entity_type = 'marks'",
    );
    assert.equal(tombstones.length, 2);
    assert.ok(tombstones.every((row) => row.deleted_at !== null));
    assert.equal(await readSyncRow(sql, "learners", ["lrn_missing"]), null);
  } finally {
    await pg.close();
  }
});

test("restore epoch bump: marker, retention floor, device reset, audit; kill-switch no-op", async () => {
  const { pg, sql } = await setup(true);
  try {
    await sql.query(
      "insert into native_devices (id, owner_id, bootstrap_epoch, data_scope_version) values ('dev_test', 'usr_test', 1, 'scope-v1')",
    );
    const off = await withSyncCapture(
      sql,
      (tx, capture) => bumpSyncEpochAfterRestore(tx, capture, { id: "usr_test", fullName: "Test Admin", role: "super_admin" }),
      ENV_KILL,
    );
    assert.equal(off, null);
    const epoch = await withSyncCapture(
      sql,
      (tx, capture) => bumpSyncEpochAfterRestore(tx, capture, { id: "usr_test", fullName: "Test Admin", role: "super_admin" }),
      ENV_UNSET,
    );
    assert.equal(epoch, 2);
    const state = await sql.query<{ epoch: number | string; min_available_seq: number | string }>(
      "select epoch, min_available_seq from native_sync_state where id = 1",
    );
    assert.equal(Number(state[0].epoch), 2);
    assert.ok(Number(state[0].min_available_seq) >= 1);
    const log = await changeLog(sql);
    assert.equal(log.length, 1);
    assert.equal(log[0].operation, "epoch");
    assert.equal(log[0].origin, "restore");
    const device = await sql.query<{ bootstrap_epoch: unknown; data_scope_version: unknown }>(
      "select bootstrap_epoch, data_scope_version from native_devices where id = 'dev_test'",
    );
    assert.equal(device[0].bootstrap_epoch, null);
    assert.equal(device[0].data_scope_version, null);
    const audit = await sql.query<{ action: string }>("select action from school_audit_log");
    assert.deepEqual(audit.map((row) => row.action), ["native_sync_epoch_bumped"]);
  } finally {
    await pg.close();
  }
});
