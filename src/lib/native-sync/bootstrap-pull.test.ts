import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { SYNC_REGISTRY } from "../school/sync-registry.ts";
import { nativeLogin, nativeSyncSecret } from "./auth.ts";
import { bootstrapEntityOrder, nativeBootstrap, type BootstrapRow } from "./bootstrap.ts";
import { NATIVE_RATE_LIMITS } from "./ratelimit.ts";
import { NativeSyncError } from "./errors.ts";
import { nativeCheckpoint, nativePull } from "./pull.ts";

/**
 * S5 bootstrap/pull tests on embedded PGlite (DATABASE_URL unset).
 * Domain tables are generated from the sync registry allow-lists (the real
 * schema is migrations/*.sql); native tables mirror 0062/0063 without FKs.
 * All accounts/records are fake fixtures. Enrolment flags are opened only
 * inside this throwaway test database to exercise scope rules per role.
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

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

const ENV_ON = {
  NATIVE_SYNC_ENABLED: "true",
  SESSION_SECRET: "test-only-session-secret",
  NODE_ENV: "test",
};
const ENV_KILL = { SESSION_SECRET: "test-only-session-secret", NODE_ENV: "test" , NATIVE_SYNC_ENABLED: "false" };

const TYPE_SQL: Record<string, string> = {
  string: "text",
  number: "numeric",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamptz",
  json: "jsonb",
};

async function setup() {
  const pg = new PGlite();
  const ddl: string[] = [];
  for (const def of Object.values(SYNC_REGISTRY)) {
    if (def.table === "users") continue;
    const columns = def.fields
      .map((f) =>
        def.entity === "qr_parent_feedback" && f.column === "teacher_user_ids"
          ? `${f.column} text[] not null default '{}'`
          : `${f.column} ${TYPE_SQL[f.type]}`,
      )
      .join(", ");
    ddl.push(`create table ${def.table} (${columns});`);
  }
  await pg.exec(`
    create table users (
      id text primary key, email text not null unique, password_hash text not null,
      full_name text not null, role text not null, active boolean not null default true,
      learner_id text, session_version int not null default 1, initials text,
      priv_settings boolean not null default false, priv_staff boolean not null default false,
      priv_import boolean not null default false, priv_calendar boolean not null default false,
      is_deputy boolean not null default false,
      delegated_responsibilities text[] not null default array['settings','staff','import','calendar'],
      must_change_password boolean not null default false);
    create table parent_links (parent_user_id text not null, learner_id text not null,
      primary key (parent_user_id, learner_id));
    create table login_attempt_limits (
      key text primary key, window_started_at timestamptz not null default now(),
      failure_count int not null default 0, locked_until timestamptz,
      last_locked_at timestamptz, updated_at timestamptz not null default now());
    create table native_devices (
      id text primary key, owner_id text not null, installation_id_hash char(64) not null,
      name text not null default '', platform text not null default 'android',
      app_version_code int, protocol_version int not null default 1,
      token_hash char(64) not null unique, previous_token_hash char(64),
      previous_token_valid_until timestamptz,
      token_issued_at timestamptz not null default now(), token_expires_at timestamptz,
      offline_grant_id text, offline_grant_valid_until timestamptz,
      data_scope_version text, capability_version text, bootstrap_epoch bigint,
      last_acked_seq bigint not null default 0, last_seen_at timestamptz,
      last_sync_at timestamptz, revoked_at timestamptz, revoked_by text,
      revoke_reason text, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
    create unique index native_devices_owner_installation_active_idx
      on native_devices (owner_id, installation_id_hash) where revoked_at is null;
    create table native_sync_settings (
      id smallint primary key, sync_enabled boolean not null default true,
      enrolment_super_admin boolean not null default true,
      enrolment_admin boolean not null default true,
      enrolment_teacher boolean not null default true,
      enrolment_parent boolean not null default true,
      enrolment_test_accounts_only boolean not null default false,
      enrolment_student boolean not null default true,
      offline_window_staff_days int not null default 30,
      offline_window_family_days int not null default 14,
      min_protocol_version int not null default 1,
      min_app_version_code int not null default 0,
      change_log_retention_days int not null default 180);
    insert into native_sync_settings (id) values (1);
    create table native_sync_state (
      id smallint primary key, epoch bigint not null default 1,
      min_available_seq bigint not null default 0, registry_version int not null default 1);
    insert into native_sync_state (id) values (1);
    create table native_sync_change_log (
      seq bigserial primary key, school_id int not null default 1,
      epoch bigint not null default 1, entity_type text not null, entity_key text not null,
      operation text not null, row_version bigint, row_hash char(64), payload jsonb,
      learner_id text, grade_id text, stream_id text, subject_id text,
      owner_user_id text, audience text, actor_id text, device_id text,
      operation_id text, origin text not null default 'web',
      created_at timestamptz not null default now());
    create table native_sync_row_state (
      entity_type text not null, entity_key text not null, school_id int not null default 1,
      version bigint not null, row_hash char(64), last_seq bigint, deleted_at timestamptz,
      learner_id text, grade_id text, stream_id text, subject_id text,
      owner_user_id text, audience text, updated_at timestamptz not null default now(),
      primary key (entity_type, entity_key));
    create table native_device_events (
      id bigserial primary key, device_id text, owner_id text,
      event_type text not null, detail jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now());
    create table native_sync_rate_limits (
      bucket_key_hash char(64) not null, window_start timestamptz not null,
      request_count int not null default 0, expires_at timestamptz,
      updated_at timestamptz not null default now(),
      primary key (bucket_key_hash, window_start));
    create table timetable_state (
      year_id text, term_id text, published boolean not null default false);
    create table timetable_admin_permissions (
      id smallint primary key, admins_can_edit boolean not null default false);
    ${ddl.join("\n")}
  `);
  const sql = pgliteSql(pg);

  const insert = async (entity: string, data: Record<string, unknown>) => {
    const def = SYNC_REGISTRY[entity];
    const fields = def.fields.filter((f) => data[f.name] !== undefined);
    const columns = fields.map((f) => f.column).join(", ");
    const placeholders = fields
      .map((f, index) => (f.type === "json" ? `$${index + 1}::jsonb` : `$${index + 1}`))
      .join(", ");
    await sql.query(
      `insert into ${def.table} (${columns}) values (${placeholders})`,
      fields.map((f) =>
        f.type === "json" ? JSON.stringify(data[f.name]) : data[f.name],
      ),
    );
  };

  const users: [string, string, string, string | null][] = [
    ["usr_sa", "sa@example.test", "super_admin", null],
    ["usr_admin", "admin@example.test", "admin", null],
    ["usr_teacher", "teacher@example.test", "teacher", null],
    ["usr_parent", "parent@example.test", "parent", null],
    ["usr_student", "student@example.test", "student", "lrn_a"],
  ];
  for (const [id, email, role, learnerId] of users) {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, learner_id, initials)
       values ($1, $2, $3, $4, $5, $6, 'T')`,
      [id, email, hashPassword("correct-test-password"), `Test ${role}`, role, learnerId],
    );
  }
  await sql.query(
    "insert into parent_links (parent_user_id, learner_id) values ('usr_parent', 'lrn_a')",
  );
  await insert("assignments", {
    id: "asg_1", userId: "usr_teacher", kind: "subject_teacher",
    gradeId: "grd_1", streamId: "str_1", subjectId: "sub_1",
  });

  await insert("grades", { id: "grd_1", name: "Grade 1", level: 1, reportTitle: "G1" });
  await insert("grades", { id: "grd_2", name: "Grade 2", level: 2, reportTitle: "G2" });
  await insert("streams", { id: "str_1", gradeId: "grd_1", name: "A", classTeacherLabel: "", sort: 1 });
  await insert("streams", { id: "str_2", gradeId: "grd_2", name: "B", classTeacherLabel: "", sort: 1 });
  await insert("subjects", { id: "sub_1", name: "Maths", shortName: "MAT", sort: 1 });
  await insert("subjects", { id: "sub_2", name: "English", shortName: "ENG", sort: 2 });
  await insert("exams", { id: "exm_1", name: "CAT", code: "CAT", sort: 1 });
  await insert("academic_years", { id: "yr_1", name: "2026", sort: 1 });
  await insert("terms", { id: "trm_1", name: "Term 1", sort: 1 });

  const learner = (id: string, gradeId: string, streamId: string, roll: number) => ({
    id, roll, fullName: `Learner ${id}`, gender: "F", gradeId, streamId,
    status: "active", admissionNumber: `ADM-${id}`, cohortYear: "yr_1",
  });
  await insert("learners", learner("lrn_a", "grd_1", "str_1", 1));
  await insert("learners", learner("lrn_b", "grd_2", "str_2", 2));
  await insert("learners", learner("lrn_c", "grd_1", "str_1", 3));

  const mark = (learnerId: string, gradeId: string, streamId: string, score: number) => ({
    learnerId, subjectId: "sub_1", examId: "exm_1", score, yearId: "yr_1",
    termId: "trm_1", gradeId, streamId, status: "recorded",
  });
  await insert("marks", mark("lrn_a", "grd_1", "str_1", 80));
  await insert("marks", mark("lrn_b", "grd_2", "str_2", 70));
  await insert("marks", mark("lrn_c", "grd_1", "str_1", 60));
  await insert("daily_attendance", {
    learnerId: "lrn_a", attendanceDate: "2026-01-05", yearId: "yr_1", termId: "trm_1",
    gradeId: "grd_1", streamId: "str_1", status: "present", note: "",
  });
  await insert("daily_attendance", {
    learnerId: "lrn_b", attendanceDate: "2026-01-05", yearId: "yr_1", termId: "trm_1",
    gradeId: "grd_2", streamId: "str_2", status: "absent", note: "",
  });
  await insert("term_notes", {
    learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
    daysPresent: 10, daysExpected: 12, conduct: "Good", comment: "Well done",
  });
  await insert("term_notes", {
    learnerId: "lrn_b", yearId: "yr_1", termId: "trm_1",
    daysPresent: 8, daysExpected: 12, conduct: "Fair", comment: "Keep trying",
  });
  await insert("subject_remarks", {
    learnerId: "lrn_a", subjectId: "sub_1", yearId: "yr_1", termId: "trm_1", remark: "Strong",
  });
  await insert("subject_remarks", {
    learnerId: "lrn_b", subjectId: "sub_1", yearId: "yr_1", termId: "trm_1", remark: "Improving",
  });

  const login = async (email: string, installationId: string) =>
    nativeLogin(
      sql,
      {
        protocolVersion: 1, email, password: "correct-test-password",
        installationId, deviceName: "Test phone", appVersionCode: 100, platform: "android",
      },
      { env: ENV_ON },
    );
  const tokens = {
    sa: (await login("sa@example.test", "install-sa01")).deviceToken,
    admin: (await login("admin@example.test", "install-ad01")).deviceToken,
    teacher: (await login("teacher@example.test", "install-te01")).deviceToken,
    parent: (await login("parent@example.test", "install-pa01")).deviceToken,
    student: (await login("student@example.test", "install-st01")).deviceToken,
  };
  return { pg, sql, insert, tokens };
}

async function bootstrapAll(
  sql: Sql,
  token: string,
  pageSize = 3,
): Promise<{ rows: BootstrapRow[]; counts: Record<string, number>; manifestHash: string; snapshotSeq: number }> {
  const rows: BootstrapRow[] = [];
  let cursor: string | undefined;
  let counts: Record<string, number> = {};
  let manifestHash = "";
  let snapshotSeq = 0;
  for (let page = 0; page < 100; page += 1) {
    const result = await nativeBootstrap(sql, token, { cursor, pageSize }, { env: ENV_ON });
    rows.push(...result.rows);
    counts = result.counts;
    manifestHash = result.manifestHash;
    snapshotSeq = result.snapshotSeq;
    assert.match(result.pageHash, /^[a-f0-9]{64}$/);
    if (result.complete) {
      assert.equal(result.nextCursor, null);
      return { rows, counts, manifestHash, snapshotSeq };
    }
    assert.ok(result.nextCursor);
    cursor = result.nextCursor ?? undefined;
  }
  throw new Error("bootstrap did not complete");
}

function keysOf(rows: BootstrapRow[], entity: string): string[] {
  return rows.filter((row) => row.entity === entity).map((row) => row.key).sort();
}

function codeOf(error: unknown): string {
  assert.ok(error instanceof NativeSyncError, String(error));
  return error.code;
}

test("bootstrap scope: parent own children only, no staff entities", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const { rows, counts, manifestHash } = await bootstrapAll(sql, tokens.parent);
    assert.deepEqual(keysOf(rows, "learners"), ["lrn_a"]);
    assert.deepEqual(keysOf(rows, "marks"), ["lrn_a|sub_1|exm_1|yr_1|trm_1"]);
    assert.deepEqual(keysOf(rows, "daily_attendance"), ["lrn_a|2026-01-05"]);
    assert.deepEqual(keysOf(rows, "term_notes"), ["lrn_a|yr_1|trm_1"]);
    assert.deepEqual(keysOf(rows, "subject_remarks"), ["lrn_a|sub_1|yr_1|trm_1"]);
    // Structure is school-wide; staff entities never reach a parent device.
    assert.deepEqual(keysOf(rows, "grades"), ["grd_1", "grd_2"]);
    assert.deepEqual(keysOf(rows, "staff_directory"), []);
    assert.deepEqual(keysOf(rows, "assignments"), []);
    assert.deepEqual(keysOf(rows, "role_access_policy"), []);
    assert.equal(counts.learners, 1);
    assert.equal(counts.marks, 1);
    assert.match(manifestHash, /^[a-f0-9]{64}$/);
    // No other learner's identity anywhere in the payload.
    assert.ok(!JSON.stringify(rows).includes("lrn_b"));
    assert.ok(!JSON.stringify(rows).includes("lrn_c"));
  } finally {
    await pg.close();
  }
});

test("bootstrap scope: student self only; teacher assigned scope only", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const student = await bootstrapAll(sql, tokens.student);
    assert.deepEqual(keysOf(student.rows, "learners"), ["lrn_a"]);
    assert.deepEqual(keysOf(student.rows, "marks"), ["lrn_a|sub_1|exm_1|yr_1|trm_1"]);
    assert.deepEqual(keysOf(student.rows, "staff_directory"), []);

    const teacher = await bootstrapAll(sql, tokens.teacher);
    assert.deepEqual(keysOf(teacher.rows, "learners"), ["lrn_a", "lrn_c"]);
    assert.deepEqual(keysOf(teacher.rows, "marks"), [
      "lrn_a|sub_1|exm_1|yr_1|trm_1",
      "lrn_c|sub_1|exm_1|yr_1|trm_1",
    ]);
    // Attendance/notes are class-teacher/DOS scope: subject teacher gets none.
    assert.deepEqual(keysOf(teacher.rows, "daily_attendance"), []);
    assert.deepEqual(keysOf(teacher.rows, "term_notes"), []);
    assert.deepEqual(keysOf(teacher.rows, "subject_remarks"), ["lrn_a|sub_1|yr_1|trm_1"]);
    // Own assignment only; staff directory is staff-visible.
    assert.deepEqual(keysOf(teacher.rows, "assignments"), ["asg_1"]);
    assert.ok(keysOf(teacher.rows, "staff_directory").length >= 5);
    assert.ok(!JSON.stringify(teacher.rows).includes("lrn_b"));
  } finally {
    await pg.close();
  }
});

test("bootstrap scope: admin whole school, marks gated by view flag; SA ungated", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const admin = await bootstrapAll(sql, tokens.admin);
    assert.deepEqual(keysOf(admin.rows, "learners"), ["lrn_a", "lrn_b", "lrn_c"]);
    assert.equal(keysOf(admin.rows, "marks").length, 3);

    // Bootstrap materialised the default (open) control row; restrict
    // it in place, as a saved admin control would.
    await sql.query(
      "update mark_controls set admins_can_view_marks = false where year_id = 'yr_1' and term_id = 'trm_1' and exam_id = 'exm_1'",
    );
    const adminAfter = await bootstrapAll(sql, tokens.admin);
    // Restrictive mark-control view flags are part of the data scope.
    const versionBefore = (await nativeBootstrap(sql, tokens.sa, { pageSize: 1 }, { env: ENV_ON })).dataScopeVersion;
    await sql.query("update mark_controls set admins_can_view_marks = true");
    const versionAfter = (await nativeBootstrap(sql, tokens.sa, { pageSize: 1 }, { env: ENV_ON })).dataScopeVersion;
    assert.notEqual(versionBefore, versionAfter);
    assert.deepEqual(keysOf(adminAfter.rows, "marks"), []);
    const sa = await bootstrapAll(sql, tokens.sa);
    assert.equal(keysOf(sa.rows, "marks").length, 3);
    assert.deepEqual(keysOf(sa.rows, "learners"), ["lrn_a", "lrn_b", "lrn_c"]);
  } finally {
    await pg.close();
  }
});

test("family-results policy off empties parent learner records", async () => {
  const { pg, sql, insert, tokens } = await setup();
  try {
    await insert("role_access_policy", {
      id: 1,
      policy: { parent: { familyResults: { view: false, download: false } } },
    });
    const parent = await bootstrapAll(sql, tokens.parent);
    assert.deepEqual(keysOf(parent.rows, "learners"), []);
    assert.deepEqual(keysOf(parent.rows, "marks"), []);
    assert.deepEqual(keysOf(parent.rows, "grades"), ["grd_1", "grd_2"]);
  } finally {
    await pg.close();
  }
});

test("bootstrap resume, tampered cursor and mid-bootstrap rescope", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const first = await nativeBootstrap(sql, tokens.parent, { pageSize: 2 }, { env: ENV_ON });
    assert.equal(first.complete, false);
    assert.ok(first.nextCursor);
    const tampered = `${first.nextCursor!.slice(0, -2)}xx`;
    await assert.rejects(
      nativeBootstrap(sql, tokens.parent, { cursor: tampered }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "VALIDATION_FAILED",
    );
    // Scope changes mid-bootstrap: resume must fail, not leak the old scope.
    await sql.query("delete from parent_links where parent_user_id = 'usr_parent'");
    await assert.rejects(
      nativeBootstrap(sql, tokens.parent, { cursor: first.nextCursor }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "RESCOPE_REQUIRED",
    );
  } finally {
    await pg.close();
  }
});

async function seedChangeLog(sql: Sql) {
  const hash = "a".repeat(64);
  const rows: [string, string, string, unknown, string | null, string | null, string | null, string | null][] = [
    // entity, key, op, payload, learner, grade, stream, subject
    ["grades", "grd_1", "upsert", { id: "grd_1", name: "Grade 1", level: 1, reportTitle: "G1" }, null, null, null, null],
    ["marks", "lrn_a|sub_1|exm_1|yr_1|trm_1", "upsert",
      { learnerId: "lrn_a", subjectId: "sub_1", examId: "exm_1", score: 81, yearId: "yr_1", termId: "trm_1", gradeId: "grd_1", streamId: "str_1", status: "recorded" },
      "lrn_a", "grd_1", "str_1", "sub_1"],
    ["marks", "lrn_b|sub_1|exm_1|yr_1|trm_1", "upsert",
      { learnerId: "lrn_b", subjectId: "sub_1", examId: "exm_1", score: 71, yearId: "yr_1", termId: "trm_1", gradeId: "grd_2", streamId: "str_2", status: "recorded" },
      "lrn_b", "grd_2", "str_2", "sub_1"],
    ["marks", "lrn_b|sub_1|exm_1|yr_1|trm_1", "delete", null, "lrn_b", "grd_2", "str_2", "sub_1"],
    ["learners", "lrn_b", "upsert",
      { id: "lrn_b", roll: 2, fullName: "Learner lrn_b", gender: "F", gradeId: "grd_2", streamId: "str_2", status: "active", admissionNumber: "ADM-lrn_b", cohortYear: "yr_1" },
      "lrn_b", "grd_2", "str_2", null],
    ["staff_directory", "usr_teacher", "upsert",
      { id: "usr_teacher", fullName: "Test teacher", role: "teacher", initials: "T", active: true, isDeputy: false },
      null, null, null, null],
  ];
  for (const [entity, key, op, payload, learner, grade, stream, subject] of rows) {
    await sql.query(
      `insert into native_sync_change_log
         (entity_type, entity_key, operation, row_version, row_hash, payload,
          learner_id, grade_id, stream_id, subject_id, audience, actor_id, origin)
       values ($1, $2, $3, 2, $4, $5::jsonb, $6, $7, $8, $9, $10, 'usr_sa', 'web')`,
      [
        entity, key, op, op === "delete" ? null : hash,
        payload ? JSON.stringify(payload) : null,
        learner, grade, stream, subject,
        entity === "staff_directory" ? "staff" : "school",
      ],
    );
  }
}

test("delta pull scope, tombstones, paging and nextSeq", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await seedChangeLog(sql);
    const parent = await nativePull(sql, tokens.parent, { sinceSeq: 0 }, { env: ENV_ON });
    assert.deepEqual(
      parent.changes.map((c) => `${c.entity}:${c.key}`),
      [
        "grades:grd_1",
        "marks:lrn_a|sub_1|exm_1|yr_1|trm_1",
        // Default mark-entry settings row, materialised+captured by the
        // pull self-heal (structure scope reaches parents too).
        "mark_controls:yr_1|trm_1|exm_1",
      ],
    );
    assert.equal(parent.hasMore, false);
    assert.equal(parent.nextSeq, parent.highWaterSeq);
    assert.ok(!JSON.stringify(parent.changes).includes("lrn_b"));

    const teacher = await nativePull(sql, tokens.teacher, { sinceSeq: 0 }, { env: ENV_ON });
    assert.ok(teacher.changes.some((c) => c.entity === "staff_directory"));
    assert.ok(!JSON.stringify(teacher.changes).includes("lrn_b"));

    const admin = await nativePull(sql, tokens.admin, { sinceSeq: 0 }, { env: ENV_ON });
    const tombstone = admin.changes.find((c) => c.op === "delete");
    assert.ok(tombstone);
    assert.equal(tombstone.data, null);
    assert.equal(tombstone.hash, null);
    assert.equal(admin.changes.length, 7);

    // Paging: limit 2 walks the log without repeats.
    const seen: number[] = [];
    let since = 0;
    for (let page = 0; page < 10; page += 1) {
      const result = await nativePull(
        sql, tokens.admin, { sinceSeq: since, limit: 2 }, { env: ENV_ON },
      );
      seen.push(...result.changes.map((c) => c.seq));
      since = result.nextSeq;
      if (!result.hasMore) break;
    }
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7]);
    assert.match(admin.pageHash, /^[a-f0-9]{64}$/);
  } finally {
    await pg.close();
  }
});

test("pull rescope, seq regression, retention floor and epoch guards", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await seedChangeLog(sql);
    await assert.rejects(
      nativePull(sql, tokens.parent, { sinceSeq: 0, dataScopeVersion: "stale" }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "RESCOPE_REQUIRED",
    );
    await assert.rejects(
      nativePull(sql, tokens.parent, { sinceSeq: 9999 }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "REBOOTSTRAP_REQUIRED",
    );
    await assert.rejects(
      nativePull(sql, tokens.parent, { sinceSeq: 0, epoch: 99 }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "REBOOTSTRAP_REQUIRED",
    );
    await sql.query("update native_sync_state set min_available_seq = 4 where id = 1");
    await assert.rejects(
      nativePull(sql, tokens.parent, { sinceSeq: 2 }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "REBOOTSTRAP_REQUIRED",
    );
    const ok = await nativePull(sql, tokens.parent, { sinceSeq: 4 }, { env: ENV_ON });
    assert.equal(ok.hasMore, false);
    const events = await sql.query<{ event_type: string }>(
      "select event_type from native_device_events where event_type = 'rebootstrap_forced'",
    );
    assert.equal(events.length, 3);
  } finally {
    await pg.close();
  }
});

test("checkpoint acks monotonically and rejects regression", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await seedChangeLog(sql);
    const ack = await nativeCheckpoint(
      sql, tokens.parent, { epoch: 1, appliedSeq: 6, bootstrapComplete: true }, { env: ENV_ON },
    );
    assert.equal(ack.ackedSeq, 6);
    const again = await nativeCheckpoint(
      sql, tokens.parent, { epoch: 1, appliedSeq: 3 }, { env: ENV_ON },
    );
    assert.equal(again.ackedSeq, 6);
    await assert.rejects(
      nativeCheckpoint(sql, tokens.parent, { epoch: 1, appliedSeq: 9999 }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "REBOOTSTRAP_REQUIRED",
    );
    await assert.rejects(
      nativeCheckpoint(sql, tokens.parent, { epoch: 2, appliedSeq: 6 }, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "REBOOTSTRAP_REQUIRED",
    );
  } finally {
    await pg.close();
  }
});

test("bootstrap/pull/checkpoint close under the env kill switch", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await assert.rejects(
      nativeBootstrap(sql, tokens.parent, {}, { env: ENV_KILL }),
      (error: unknown) => codeOf(error) === "SYNC_DISABLED",
    );
    await assert.rejects(
      nativePull(sql, tokens.parent, { sinceSeq: 0 }, { env: ENV_KILL }),
      (error: unknown) => codeOf(error) === "SYNC_DISABLED",
    );
    await assert.rejects(
      nativeCheckpoint(sql, tokens.parent, { epoch: 1, appliedSeq: 0 }, { env: ENV_KILL }),
      (error: unknown) => codeOf(error) === "SYNC_DISABLED",
    );
  } finally {
    await pg.close();
  }
});

// ---------------------------------------------------------------------------
// Bootstrap completeness hardening: never short-complete.
// ---------------------------------------------------------------------------

function detailsOf(error: unknown): Record<string, unknown> {
  assert.ok(error instanceof NativeSyncError, String(error));
  return error.details ?? {};
}

async function expectBootstrapError(
  promise: Promise<unknown>,
  code: string,
): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (error) {
    assert.equal(codeOf(error), code);
    return detailsOf(error);
  }
  assert.fail(`expected ${code}`);
}

test("bootstrap start rejects duplicate and null entity keys", async () => {
  const dup = await setup();
  try {
    await dup.insert("learners", {
      id: "lrn_a", roll: 99, fullName: "Duplicate", gender: "F",
      gradeId: "grd_1", streamId: "str_1", status: "active",
      admissionNumber: "ADM-dup", cohortYear: "yr_1",
    });
    const details = await expectBootstrapError(
      nativeBootstrap(dup.sql, dup.tokens.sa, {}, { env: ENV_ON }),
      "INTERNAL",
    );
    assert.equal(details.entity, "learners");
    assert.equal(details.reason, "duplicate_key");
  } finally {
    await dup.pg.close();
  }

  const nul = await setup();
  try {
    await nul.insert("learners", {
      id: null, roll: 98, fullName: "No key", gender: "F",
      gradeId: "grd_1", streamId: "str_1", status: "active",
      admissionNumber: "ADM-null", cohortYear: "yr_1",
    });
    const details = await expectBootstrapError(
      nativeBootstrap(nul.sql, nul.tokens.sa, {}, { env: ENV_ON }),
      "INTERNAL",
    );
    assert.equal(details.entity, "learners");
    assert.equal(details.reason, "null_key");
  } finally {
    await nul.pg.close();
  }
});

test("bootstrap count mismatch on delete/insert between pages", async () => {
  for (const mutate of ["delete", "insert"] as const) {
    const { pg, sql, insert, tokens } = await setup();
    try {
      const first = await nativeBootstrap(sql, tokens.sa, { pageSize: 2 }, { env: ENV_ON });
      assert.ok(first.nextCursor);
      if (mutate === "delete") {
        await sql.query("delete from learners where id = 'lrn_b'");
      } else {
        await insert("learners", {
          id: "lrn_z", roll: 26, fullName: "Late", gender: "F",
          gradeId: "grd_1", streamId: "str_1", status: "active",
          admissionNumber: "ADM-z", cohortYear: "yr_1",
        });
      }
      const details = await expectBootstrapError(
        nativeBootstrap(sql, tokens.sa, { cursor: first.nextCursor, pageSize: 500 }, { env: ENV_ON }),
        "REBOOTSTRAP_REQUIRED",
      );
      assert.equal(details.reason, "bootstrap_count_mismatch");
      assert.equal(details.entity, "learners");
      assert.equal(details.expected, 3);
      assert.equal(details.received, mutate === "delete" ? 2 : 4);
      const events = await sql.query<{ detail: { reason?: string } }>(
        "select detail from native_device_events where event_type = 'rebootstrap_forced'",
      );
      assert.ok(events.some((e) => e.detail.reason === "bootstrap_count_mismatch"));
    } finally {
      await pg.close();
    }
  }
});

test("bootstrap poison row mid-run is a structured error naming the entity", async () => {
  const { pg, sql, insert, tokens } = await setup();
  try {
    const first = await nativeBootstrap(sql, tokens.sa, { pageSize: 2 }, { env: ENV_ON });
    await insert("learners", {
      id: null, roll: 97, fullName: "Poison", gender: "F",
      gradeId: "grd_1", streamId: "str_1", status: "active",
      admissionNumber: "ADM-poison", cohortYear: "yr_1",
    });
    const details = await expectBootstrapError(
      nativeBootstrap(sql, tokens.sa, { cursor: first.nextCursor, pageSize: 500 }, { env: ENV_ON }),
      "INTERNAL",
    );
    assert.equal(details.entity, "learners");
    assert.equal(details.reason, "row_serialisation_failed");
  } finally {
    await pg.close();
  }
});

test("bootstrap byte cap counts UTF-8 bytes across entity boundaries", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    // ~48KB (UTF-8) grade names fill a page; ~60KB learner names then hit
    // the cap on the first row of the learners entity, and mid-entity.
    await sql.query(
      `insert into grades (id, name, level, report_title)
       select 'grd_big_' || g, repeat('😀', 12000), g, 'Big'
         from generate_series(1, 20) as g`,
    );
    await sql.query(
      `insert into learners (id, roll, full_name, gender, grade_id, stream_id, status, admission_number, cohort_year)
       select 'lrn_big_' || lpad(g::text, 3, '0'), 100 + g, repeat('😀', 15000), 'F',
              'grd_1', 'str_1', 'active', 'ADM-big-' || g, 'yr_1'
         from generate_series(1, 40) as g`,
    );
    const rows: BootstrapRow[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const result = await nativeBootstrap(sql, tokens.sa, { cursor, pageSize: 500 }, { env: ENV_ON });
      pages += 1;
      const pageBytes = result.rows.reduce(
        (sum, row) => sum + Buffer.byteLength(JSON.stringify(row), "utf8"),
        0,
      );
      assert.ok(pageBytes <= 1024 * 1024, `page ${pages} is ${pageBytes} bytes`);
      rows.push(...result.rows);
      if (result.complete) {
        assert.equal(rows.length, Object.values(result.counts).reduce((a, b) => a + b, 0));
        assert.equal(new Set(rows.map((r) => `${r.entity}|${r.key}`)).size, rows.length);
        break;
      }
      cursor = result.nextCursor ?? undefined;
      assert.ok(pages < 50);
    }
    assert.ok(pages >= 3, `expected byte-cap paging, got ${pages} pages`);
  } finally {
    await pg.close();
  }
});

test("bootstrap cursor is device-bound and expires after 24h", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const first = await nativeBootstrap(sql, tokens.sa, { pageSize: 2 }, { env: ENV_ON });
    assert.ok(first.nextCursor);
    const otherDevice = await nativeLogin(
      sql,
      {
        protocolVersion: 1, email: "sa@example.test", password: "correct-test-password",
        installationId: "install-sa02", deviceName: "Other phone",
        appVersionCode: 100, platform: "android",
      },
      { env: ENV_ON },
    );
    await expectBootstrapError(
      nativeBootstrap(sql, otherDevice.deviceToken, { cursor: first.nextCursor }, { env: ENV_ON }),
      "VALIDATION_FAILED",
    );
    const details = await expectBootstrapError(
      nativeBootstrap(
        sql, tokens.sa, { cursor: first.nextCursor },
        { env: ENV_ON, nowMs: Date.now() + 25 * 60 * 60 * 1000 },
      ),
      "REBOOTSTRAP_REQUIRED",
    );
    assert.equal(details.reason, "bootstrap_cursor_expired");
    // The same cursor still resumes on its own device inside the window.
    const resumed = await nativeBootstrap(
      sql, tokens.sa, { cursor: first.nextCursor, pageSize: 500 }, { env: ENV_ON },
    );
    assert.equal(resumed.complete, true);
  } finally {
    await pg.close();
  }
});

test("in-flight v1 bootstrap cursor resumes and completes exactly", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const manifest = await nativeBootstrap(sql, tokens.sa, { pageSize: 500 }, { env: ENV_ON });
    assert.equal(manifest.complete, true);
    const signV1 = (entityIndex: number, lastKey: string | null) => {
      const payload = Buffer.from(JSON.stringify({
        v: 1,
        epoch: manifest.epoch,
        snapshotSeq: manifest.snapshotSeq,
        dataScopeVersion: manifest.dataScopeVersion,
        registryVersion: manifest.registryVersion,
        entityIndex,
        lastKey,
        counts: manifest.counts,
        manifestHash: manifest.manifestHash,
      }), "utf8").toString("base64url");
      const signature = createHmac("sha256", nativeSyncSecret(ENV_ON))
        .update(`native-bootstrap-cursor:${payload}`)
        .digest("base64url");
      return `${payload}.${signature}`;
    };
    // Mid-entity v1 cursor: lrn_a already delivered, rest must follow and
    // the reconstructed received counts must still prove completeness.
    const learnersIndex = bootstrapEntityOrder().indexOf("learners");
    const rows: BootstrapRow[] = [];
    let cursor: string | undefined = signV1(learnersIndex, "lrn_a");
    for (let page = 0; page < 20; page += 1) {
      const result = await nativeBootstrap(sql, tokens.sa, { cursor, pageSize: 2 }, { env: ENV_ON });
      rows.push(...result.rows);
      if (result.complete) break;
      cursor = result.nextCursor ?? undefined;
      assert.ok(cursor);
    }
    assert.deepEqual(keysOf(rows, "learners"), ["lrn_b", "lrn_c"]);
  } finally {
    await pg.close();
  }
});

test("bootstrap exact multiples of page size complete without loss", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await sql.query(
      `insert into learners (id, roll, full_name, gender, grade_id, stream_id, status, admission_number, cohort_year)
       select 'lrn_x' || g, 50 + g, 'Extra ' || g, 'F', 'grd_1', 'str_1', 'active',
              'ADM-x' || g, 'yr_1'
         from generate_series(1, 7) as g`,
    );
    // 10 learners, page size 5: entity ends exactly on a page boundary.
    const byFive = await bootstrapAll(sql, tokens.sa, 5);
    assert.equal(byFive.counts.learners, 10);
    assert.equal(new Set(keysOf(byFive.rows, "learners")).size, 10);
    assert.equal(byFive.rows.length, Object.values(byFive.counts).reduce((a, b) => a + b, 0));
    // Whole snapshot exactly one page.
    const total = byFive.rows.length;
    const onePage = await nativeBootstrap(sql, tokens.sa, { pageSize: total }, { env: ENV_ON });
    assert.equal(onePage.complete, true);
    assert.equal(onePage.rows.length, total);
    assert.equal(onePage.nextCursor, null);
  } finally {
    await pg.close();
  }
});

test("bootstrap over 7618 rows: SA counts exact, nothing skipped or repeated", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await sql.query(
      `insert into learners (id, roll, full_name, gender, grade_id, stream_id, status, admission_number, cohort_year)
       select 'lrn_bulk_' || lpad(g::text, 5, '0'), 1000 + g, 'Bulk ' || g, 'F',
              'grd_1', 'str_1', 'active', 'ADM-bulk-' || g, 'yr_1'
         from generate_series(1, 7700) as g`,
    );
    const { rows, counts } = await bootstrapAll(sql, tokens.sa, 500);
    assert.equal(counts.learners, 7703);
    assert.ok(rows.length > 7618);
    assert.equal(rows.length, Object.values(counts).reduce((a, b) => a + b, 0));
    for (const [entity, expected] of Object.entries(counts)) {
      assert.equal(new Set(keysOf(rows, entity)).size, expected, entity);
    }
  } finally {
    await pg.close();
  }
});

test("bootstrap-start rate limit leaves room for restart retries", () => {
  assert.equal(NATIVE_RATE_LIMITS.bootstrap.limit, 30);
  assert.equal(NATIVE_RATE_LIMITS.bootstrap.windowMs, 60 * 60 * 1000);
});

test("registry v3 pathway scores and report profile fields and cohort flag", async () => {
  const { pg, sql, insert, tokens } = await setup();
  try {
    await insert("school_profile", {
      id: 1, name: "Test School", poBox: "", mission: "Mission text",
      vision: "Vision text", motto: "", headTeacher: "", dos: "", location: "",
      contact: "", email: "", academicYear: "2026", termName: "Term 1",
      reportTitle: "Report", closingDate: "", resumptionDate: "", catNote: "",
      activeYearId: "yr_1", activeTermId: "trm_1", showRemarks: true,
      showPositions: true, requirements: "", greeting: "", homeNote: "",
      publicBaseUrl: "", logoData: "data:image/png;base64,LOGO",
      showQr: true, showChart: true, reportExamCount: 2,
      showTeacherInitials: true, showSubjectTeacherInitials: false,
      showSubjectRank: true, showMarkLevels: true, showMarkPoints: false,
      showSubjectSpotlight: false, showPreviousTerm: true,
      showAttendance: true, showCustomRemarks: true,
      term1Color: "#111111", term2Color: "#222222", term3Color: "#333333",
      reportMarksColor: "#444444", reportTotalMarksColor: "#555555",
      reportPointsColor: "#666666", reportLevelsColor: "#777777",
      reportPositionColor: "#888888", reportCatPositionColor: "#999999",
      underlineCatPositions: true, catPositionLineStyle: "solid",
      reportLevelColors: { EE1: "#00aa00" },
      reportPrimaryDomain: "https://example.test",
      reportBackupDomain: "https://backup.example.test",
      showReportLinksOnCard: true, showReportPrimaryLink: true,
      showReportBackupLink: false,
    });
    await insert("term_dates", {
      yearId: "yr_1", termId: "trm_1", closingDate: "", openingDate: "",
      reportTitle: "Report", requirements: "Calculator",
      catNote: "CAT note", greeting: "Happy holiday",
    });
    await insert("pathway_scores", {
      learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
      artsSports: 41.5, socialSciences: null, stem: 62.25,
    });
    await insert("pathway_scores", {
      learnerId: "lrn_b", yearId: "yr_1", termId: "trm_1",
      artsSports: 30, socialSciences: 35, stem: 40,
    });

    const sa = await nativeBootstrap(
      sql, tokens.sa, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.equal(sa.complete, true);
    assert.equal(sa.reportCohortComplete, true);
    assert.deepEqual(keysOf(sa.rows, "pathway_scores"), [
      "lrn_a|yr_1|trm_1",
      "lrn_b|yr_1|trm_1",
    ]);
    const pathway = sa.rows.find(
      (row) => row.entity === "pathway_scores" && row.key.startsWith("lrn_a"),
    );
    assert.equal(pathway?.data.artsSports, 41.5);
    assert.equal(pathway?.data.socialSciences, null);
    assert.equal(pathway?.data.stem, 62.25);
    const profile = sa.rows.find((row) => row.entity === "school_profile");
    assert.equal(profile?.data.logoData, "data:image/png;base64,LOGO");
    assert.equal(profile?.data.vision, "Vision text");
    assert.equal(profile?.data.mission, "Mission text");
    assert.equal(profile?.data.showQr, true);
    assert.equal(profile?.data.term1Color, "#111111");
    assert.deepEqual(profile?.data.reportLevelColors, { EE1: "#00aa00" });
    const termDates = sa.rows.find((row) => row.entity === "term_dates");
    assert.equal(termDates?.data.catNote, "CAT note");
    assert.equal(termDates?.data.greeting, "Happy holiday");

    // A v2 client never receives the v3 entity (exact v2 entity set).
    const v2 = await nativeBootstrap(
      sql, tokens.sa, { pageSize: 500, registryVersion: 2 }, { env: ENV_ON },
    );
    assert.equal(v2.counts.pathway_scores, undefined);
    assert.deepEqual(keysOf(v2.rows, "pathway_scores"), []);

    // Family scope: parent sees only the linked child's pathway row and
    // a partial-cohort flag (positions must not be computed offline).
    const parent = await nativeBootstrap(
      sql, tokens.parent, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.deepEqual(keysOf(parent.rows, "pathway_scores"), ["lrn_a|yr_1|trm_1"]);
    assert.equal(parent.reportCohortComplete, false);

    // Teacher: subject-teacher assignment alone gets no pathway rows;
    // class-teacher of the stream gets that stream's rows. Cohort partial.
    const teacherBefore = await nativeBootstrap(
      sql, tokens.teacher, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.deepEqual(keysOf(teacherBefore.rows, "pathway_scores"), []);
    assert.equal(teacherBefore.reportCohortComplete, false);
    await insert("assignments", {
      id: "asg_ct", userId: "usr_teacher", kind: "class_teacher",
      gradeId: "grd_1", streamId: "str_1", subjectId: null,
    });
    const teacherAfter = await nativeBootstrap(
      sql, tokens.teacher, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.deepEqual(keysOf(teacherAfter.rows, "pathway_scores"), ["lrn_a|yr_1|trm_1"]);

    // Admin cohort is complete until a mark control hides marks from admins.
    const admin = await nativeBootstrap(
      sql, tokens.admin, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.equal(admin.reportCohortComplete, true);
    // The default row was materialised by the earlier bootstraps;
    // restrict it in place (as a saved admin control would).
    await sql.query(
      "update mark_controls set admins_can_view_marks = false where year_id = 'yr_1' and term_id = 'trm_1' and exam_id = 'exm_1'",
    );
    const adminRestricted = await nativeBootstrap(
      sql, tokens.admin, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.equal(adminRestricted.reportCohortComplete, false);
    const pull = await nativePull(
      sql, tokens.admin,
      { sinceSeq: 0, epoch: 1, registryVersion: 3 },
      { env: ENV_ON },
    );
    assert.equal(pull.reportCohortComplete, false);
  } finally {
    await pg.close();
  }
});

test("mark-entry settings: default row bootstraps to all roles; READY device self-heals via pull", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    // No mark_controls row was saved in the fixture: online that means
    // entry is OPEN. Bootstrap must deliver an explicit default row
    // (structure scope: every role) plus the explicit default payload.
    for (const [role, token] of Object.entries(tokens)) {
      const page = await nativeBootstrap(
        sql, token, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
      );
      assert.deepEqual(
        keysOf(page.rows, "mark_controls"),
        ["yr_1|trm_1|exm_1"],
        `${role} receives the default mark-entry settings row`,
      );
      const control = page.rows.find((row) => row.entity === "mark_controls");
      assert.equal(control?.data.entryAllowed, true);
      assert.equal(control?.data.editAllowed, true);
      assert.equal(control?.data.deadlineAt, null);
      assert.equal(control?.data.subjectTeachersCanEnter, true);
      assert.equal(control?.data.classTeachersCanEnter, true);
      assert.equal(page.markControlDefault.entryAllowed, true);
      assert.equal(page.markControlDefault.editAllowed, true);
    }

    // Simulate an already-READY device from before the fix: the row and
    // its capture vanish server-side, the device pulls from its cursor,
    // and the default row must arrive in that same pull (no rebootstrap).
    const before = await nativePull(
      sql, tokens.teacher, { sinceSeq: 0, epoch: 1, registryVersion: 3 },
      { env: ENV_ON },
    );
    const cursor = before.highWaterSeq;
    await sql.query("delete from mark_controls");
    await sql.query(
      "delete from native_sync_row_state where entity_type = 'mark_controls'",
    );
    const healed = await nativePull(
      sql, tokens.teacher, { sinceSeq: cursor, epoch: 1, registryVersion: 3 },
      { env: ENV_ON },
    );
    const change = healed.changes.find((row) => row.entity === "mark_controls");
    assert.ok(change, "default mark_controls row arrives via delta pull");
    assert.equal(change?.key, "yr_1|trm_1|exm_1");
    assert.equal(change?.op, "upsert");
    assert.equal(change?.data?.entryAllowed, true);
    assert.equal(healed.markControlDefault.entryAllowed, true);
    // Idempotent: the next pull does not re-emit it.
    const again = await nativePull(
      sql, tokens.teacher,
      { sinceSeq: healed.nextSeq, epoch: 1, registryVersion: 3 },
      { env: ENV_ON },
    );
    assert.deepEqual(
      again.changes.filter((row) => row.entity === "mark_controls"),
      [],
    );
  } finally {
    await pg.close();
  }
});
