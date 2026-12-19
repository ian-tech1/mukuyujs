import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { appendChange } from "../school/sync-registry.ts";
import { nativeCapabilities, nativeLogin, nativeSyncSecret } from "./auth.ts";
import { NativeSyncError } from "./errors.ts";
import { nativePush } from "./push.ts";
import { rateLimitBucketHash } from "./ratelimit.ts";

/**
 * S7 push tests on embedded PGlite (DATABASE_URL unset, fake records).
 * Domain tables mirror the real schema columns push touches; native tables
 * mirror 0052/0062/0063 without FKs. Enrolment flags are opened only inside
 * this throwaway test database — in production they stay off, and teacher
 * enrolment stays closed until S7 acceptance.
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
  SESSION_SECRET: "push-test-fixture-secret",
  NODE_ENV: "test",
};
const ENV_KILL = { SESSION_SECRET: "push-test-fixture-secret", NODE_ENV: "test" , NATIVE_SYNC_ENABLED: "false" };

async function setup() {
  const pg = new PGlite();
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
    create table grades (id text primary key, name text, level numeric, report_title text);
    create table streams (id text primary key, grade_id text, name text, class_teacher_label text, sort numeric);
    create table subjects (id text primary key, name text, short_name text, sort numeric);
    create table exams (id text primary key, name text, code text, sort numeric);
    create table academic_years (id text primary key, name text, sort numeric);
    create table terms (id text primary key, name text, sort numeric);
    create table learners (
      id text primary key, roll numeric not null, full_name text not null, gender text not null,
      grade_id text not null, stream_id text not null, status text not null default 'active',
      public_code text not null default '', admission_number text, cohort_year text not null default '2026');
    create table learner_year_placements (
      learner_id text not null, year_id text not null, grade_id text not null, stream_id text not null,
      primary key (learner_id, year_id));
    create table marks (
      learner_id text not null, subject_id text not null, exam_id text not null, score numeric,
      year_id text not null, term_id text not null, grade_id text not null, stream_id text not null,
      status text not null default 'recorded', updated_by text, updated_at timestamptz,
      primary key (learner_id, subject_id, exam_id, year_id, term_id));
    create table daily_attendance (
      id text primary key, learner_id text not null, attendance_date date not null,
      year_id text not null, term_id text not null, grade_id text not null, stream_id text not null,
      status text not null, note text not null default '', recorded_by text,
      updated_at timestamptz not null default now(), unique (learner_id, attendance_date));
    create table assignments (
      id text primary key, user_id text not null, kind text not null,
      grade_id text, stream_id text, subject_id text);
    create table mark_controls (
      year_id text not null, term_id text not null, exam_id text not null,
      entry_allowed boolean not null default true, edit_allowed boolean not null default true,
      reason text not null default '', deadline_at timestamptz,
      admins_can_enter boolean not null default true,
      subject_teachers_can_enter boolean not null default true,
      class_teachers_can_enter boolean not null default true,
      class_teachers_all_subjects boolean not null default true,
      admins_can_view_marks boolean not null default true,
      subject_teachers_can_view_marks boolean not null default true,
      class_teachers_can_view_marks boolean not null default true,
      admins_can_edit_locked boolean not null default false,
      subject_teachers_can_edit_locked boolean not null default false,
      class_teachers_can_edit_locked boolean not null default false,
      primary key (year_id, term_id, exam_id));
    create table role_access_policy (id int primary key, policy_json jsonb);
    create table school_profile (id int primary key, academic_year text not null default '2026');
    insert into school_profile (id) values (1);
    create table admission_number_settings (
      id int primary key, prefix text not null default 'ADM',
      include_year boolean not null default false, number_digits int not null default 4);
    insert into admission_number_settings (id) values (1);
    create table mark_audit_log (
      id text primary key, actor_id text, actor_name text not null default '',
      actor_role text not null default '', action text not null, source text not null default 'manual',
      learner_id text not null, learner_name text not null default '', subject_id text not null,
      subject_name text not null default '', exam_id text not null, year_id text not null,
      term_id text not null, old_score int, new_score int, reason text not null default '',
      created_at timestamptz not null default now());
    create table school_audit_log (
      id text primary key, actor_id text, actor_name text not null default '',
      actor_role text not null default '', action text not null, target_type text not null,
      target_id text not null default '', summary text not null default '',
      created_at timestamptz not null default now());
    create table local_first_operation_ledger (
      school_id int not null, operation_id text not null, actor_id text not null,
      entity_type text not null, entity_id text not null, operation_kind text not null,
      payload_hash char(64) not null,
      status text not null check (status in ('processing','acknowledged','conflict','rejected'))
        default 'processing',
      response jsonb, device_id text, change_seq bigint, completed_at timestamptz,
      expires_at timestamptz, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (school_id, operation_id));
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
    insert into grades values ('grd_1','Grade 1',1,'G1'),('grd_2','Grade 2',2,'G2');
    insert into streams values ('str_1','grd_1','A','',1),('str_2','grd_2','B','',1);
    insert into subjects values ('sub_1','Maths','MAT',1),('sub_2','English','ENG',2);
    insert into exams values ('exm_1','CAT','CAT',1);
    insert into academic_years values ('yr_1','2026',1);
    insert into terms values ('trm_1','Term 1',1);
    insert into learners (id, roll, full_name, gender, grade_id, stream_id, admission_number)
      values ('lrn_a',1,'LEARNER A','FEMALE','grd_1','str_1','ADM-A'),
             ('lrn_b',2,'LEARNER B','MALE','grd_2','str_2','ADM-B');
  `);
  const sql = pgliteSql(pg);
  const users: [string, string, string, string | null][] = [
    ["usr_sa", "sa@example.test", "super_admin", null],
    ["usr_admin", "admin@example.test", "admin", null],
    ["usr_teacher", "teacher@example.test", "teacher", null],
    ["usr_teacher2", "teacher2@example.test", "teacher", null],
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
  await sql.query("insert into parent_links values ('usr_parent','lrn_a')");
  await sql.query(
    `insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id) values
       ('asg_1','usr_teacher','subject_teacher','grd_1','str_1','sub_1'),
       ('asg_2','usr_teacher','class_teacher','grd_1','str_1',null),
       ('asg_3','usr_teacher2','subject_teacher','grd_2','str_2','sub_2')`,
  );
  const login = async (email: string, installationId: string) =>
    (
      await nativeLogin(
        sql,
        {
          protocolVersion: 1,
          email,
          password: "correct-test-password",
          installationId,
          deviceName: "Test phone",
          appVersionCode: 100,
          platform: "android",
        },
        { env: ENV_ON },
      )
    ).deviceToken;
  const tokens = {
    sa: await login("sa@example.test", "install-sa01"),
    admin: await login("admin@example.test", "install-ad01"),
    teacher: await login("teacher@example.test", "install-te01"),
    teacher2: await login("teacher2@example.test", "install-te02"),
    parent: await login("parent@example.test", "install-pa01"),
    student: await login("student@example.test", "install-st01"),
  };
  return { pg, sql, tokens };
}

let opCounter = 0;
function opId(): string {
  opCounter += 1;
  return `op_test_${String(opCounter).padStart(4, "0")}`;
}

function markOp(overrides: Record<string, unknown> = {}) {
  const { data: dataOverrides, ...rest } = overrides;
  const data = {
    learnerId: "lrn_a",
    subjectId: "sub_1",
    examId: "exm_1",
    yearId: "yr_1",
    termId: "trm_1",
    score: 74,
    ...(dataOverrides as Record<string, unknown> | undefined),
  };
  return {
    operationId: opId(),
    entity: "marks",
    kind: "upsert",
    key: `${data.learnerId}|${data.subjectId}|${data.examId}|${data.yearId}|${data.termId}`,
    baseVersion: 0,
    baseHash: null,
    dependsOn: [],
    clientCreatedAt: "2026-12-18T00:00:00.000Z",
    ...rest,
    data,
  };
}

async function push(
  sql: Sql,
  token: string,
  operations: unknown[],
  env: Record<string, string | undefined> = ENV_ON,
) {
  return nativePush(sql, token, { epoch: 1, operations }, { env });
}

/** Simulate a web write + S6 capture between device syncs. */
async function webMarkChange(sql: Sql, score: number, status = "recorded") {
  await sql.query(
    `insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id, status)
     values ('lrn_a','sub_1','exm_1',$1,'yr_1','trm_1','grd_1','str_1',$2)
     on conflict (learner_id, subject_id, exam_id, year_id, term_id)
     do update set score = excluded.score, status = excluded.status`,
    [score, status],
  );
  await appendChange(
    sql,
    {
      entity: "marks",
      operation: "upsert",
      data: {
        learnerId: "lrn_a", subjectId: "sub_1", examId: "exm_1", score,
        yearId: "yr_1", termId: "trm_1", gradeId: "grd_1", streamId: "str_1", status,
      },
      actorId: "usr_admin",
      origin: "web",
    },
    { env: ENV_ON },
  );
}

test("kill switch on: push is closed and capabilities do not advertise it", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await assert.rejects(
      push(sql, tokens.teacher, [markOp()], ENV_KILL),
      (error: unknown) => error instanceof NativeSyncError && error.code === "SYNC_DISABLED",
    );
    const off = await nativeCapabilities(sql, { env: ENV_KILL });
    assert.equal(off.features.push, false);
    const on = await nativeCapabilities(sql, { env: ENV_ON });
    assert.equal(on.features.push, true);
    assert.deepEqual(await sql.query("select * from marks"), []);
  } finally {
    await pg.close();
  }
});

test("teacher mark applies once; duplicate retry replays; key reuse is rejected without leaking", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const operation = markOp();
    const first = await push(sql, tokens.teacher, [operation]);
    assert.equal(first.results[0].status, "applied");
    assert.equal(first.results[0].version, 1);
    assert.equal(first.results[0].data?.score, 74);

    const retry = await push(sql, tokens.teacher, [operation]);
    assert.equal(retry.results[0].status, "duplicate");
    assert.equal(retry.results[0].originalStatus, "applied");
    assert.equal(retry.results[0].version, 1);

    const log = await sql.query("select * from native_sync_change_log where entity_type = 'marks'");
    assert.equal(log.length, 1, "exactly one change-log row");
    const audits = await sql.query("select * from mark_audit_log");
    assert.equal(audits.length, 1, "exactly one mark audit row");
    const batchAudits = await sql.query<{ summary: string }>(
      "select summary from school_audit_log where action = 'native_sync_push'",
    );
    assert.equal(batchAudits.length, 2);

    const reused = await push(sql, tokens.teacher, [
      { ...operation, data: { ...operation.data, score: 99 } },
    ]);
    assert.equal(reused.results[0].status, "rejected");
    assert.equal(reused.results[0].code, "IDEMPOTENCY_KEY_REUSE");
    const otherActor = await push(sql, tokens.admin, [operation]);
    assert.equal(otherActor.results[0].code, "IDEMPOTENCY_KEY_REUSE");
    assert.equal(otherActor.results[0].data, undefined);
    const marks = await sql.query<{ score: number }>("select score from marks");
    assert.equal(Number(marks[0].score), 74);
  } finally {
    await pg.close();
  }
});

test("locked marks and passed deadlines reject teachers; powerful actor bypasses; unchanged is a no-op", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await sql.query(
      `insert into mark_controls (year_id, term_id, exam_id, entry_allowed, edit_allowed, reason)
       values ('yr_1','trm_1','exm_1', false, false, 'CAT closed')`,
    );
    const locked = await push(sql, tokens.teacher, [markOp()]);
    assert.equal(locked.results[0].status, "rejected");
    assert.equal(locked.results[0].code, "PERMISSION_DENIED");
    assert.match(locked.results[0].message ?? "", /locked.*CAT closed/);
    assert.deepEqual(await sql.query("select * from marks"), []);

    const sa = await push(sql, tokens.sa, [markOp()]);
    assert.equal(sa.results[0].status, "applied");

    // Unchanged score under lock: convergent no-op, mirroring the web rule.
    const unchanged = await push(sql, tokens.teacher, [markOp({ baseVersion: 1 })]);
    assert.equal(unchanged.results[0].status, "applied");
    assert.equal(unchanged.results[0].version, 1);

    // Deadline passed (server time) locks entry even with flags open.
    await sql.query(
      "update mark_controls set entry_allowed = true, edit_allowed = true, deadline_at = now() - interval '1 hour'",
    );
    const deadline = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 1, data: { score: 80 } }),
    ]);
    assert.equal(deadline.results[0].status, "rejected");
    assert.match(deadline.results[0].message ?? "", /locked/);
    const marks = await sql.query<{ score: number }>("select score from marks");
    assert.equal(Number(marks[0].score), 74);
  } finally {
    await pg.close();
  }
});

test("wrong teacher, parent and student scope: writes denied, no server row leaked", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await webMarkChange(sql, 88);
    // Subject/class scope: this teacher has no assignment for Grade 2 English.
    const wrongSubject = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 0, data: { learnerId: "lrn_b", subjectId: "sub_2", score: 50 } }),
    ]);
    assert.equal(wrongSubject.results[0].status, "rejected");
    assert.equal(wrongSubject.results[0].serverData, undefined);

    const wrongClass = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 0, data: { learnerId: "lrn_b", score: 50 } }),
    ]);
    assert.equal(wrongClass.results[0].status, "rejected");

    const otherTeacher = await push(sql, tokens.teacher2, [
      markOp({ baseVersion: 1, data: { score: 10 } }),
    ]);
    assert.equal(otherTeacher.results[0].status, "rejected");
    assert.equal(otherTeacher.results[0].serverData, undefined);

    const parentLinked = await push(sql, tokens.parent, [
      markOp({ baseVersion: 1, data: { score: 100 } }),
    ]);
    assert.equal(parentLinked.results[0].status, "rejected");
    assert.equal(parentLinked.results[0].code, "PERMISSION_DENIED");

    const parentOther = await push(sql, tokens.parent, [
      markOp({ data: { learnerId: "lrn_b", score: 100 } }),
    ]);
    assert.equal(parentOther.results[0].status, "rejected");
    assert.equal(parentOther.results[0].serverData, undefined);

    const student = await push(sql, tokens.student, [
      markOp({ baseVersion: 1, data: { score: 100 } }),
    ]);
    assert.equal(student.results[0].status, "rejected");

    const marks = await sql.query<{ score: number }>("select score from marks");
    assert.equal(Number(marks[0].score), 88, "no denied write landed");
  } finally {
    await pg.close();
  }
});

test("mark conflict is explicit, never last-writer-wins; resolution on the new base applies", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const first = await push(sql, tokens.teacher, [markOp({ data: { score: 70 } })]);
    assert.equal(first.results[0].version, 1);
    await webMarkChange(sql, 90); // web edit -> version 2 while device offline

    const stale = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 1, data: { score: 85 } }),
    ]);
    assert.equal(stale.results[0].status, "conflict");
    assert.equal(stale.results[0].code, "VERSION_CONFLICT");
    assert.equal(stale.results[0].serverVersion, 2);
    assert.equal(stale.results[0].serverData?.score, 90);
    let marks = await sql.query<{ score: number }>("select score from marks");
    assert.equal(Number(marks[0].score), 90, "server value not overwritten");

    const resolved = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 2, data: { score: 85 } }),
    ]);
    assert.equal(resolved.results[0].status, "applied");
    assert.equal(resolved.results[0].version, 3);
    marks = await sql.query<{ score: number }>("select score from marks");
    assert.equal(Number(marks[0].score), 85);
  } finally {
    await pg.close();
  }
});

test("approved marks: teacher edit rejected, push cannot approve, super admin edit resets to recorded", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    await webMarkChange(sql, 88, "approved");
    const teacherEdit = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 1, data: { score: 91 } }),
    ]);
    assert.equal(teacherEdit.results[0].status, "rejected");
    assert.match(teacherEdit.results[0].message ?? "", /approved/);

    const approveAttempt = await push(sql, tokens.admin, [
      markOp({ baseVersion: 1, data: { score: 88, status: "approved" } }),
    ]);
    assert.equal(approveAttempt.results[0].status, "rejected");

    const saEdit = await push(sql, tokens.sa, [markOp({ baseVersion: 1, data: { score: 91 } })]);
    assert.equal(saEdit.results[0].status, "applied");
    assert.equal(saEdit.results[0].data?.status, "recorded");
  } finally {
    await pg.close();
  }
});

test("attendance: status conflict is explicit; note-only change field-merges", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const attendanceOp = (overrides: Record<string, unknown> = {}) => {
      const { data: dataOverrides, ...rest } = overrides;
      const data = {
        learnerId: "lrn_a", attendanceDate: "2026-01-05", yearId: "yr_1", termId: "trm_1",
        status: "present", note: "",
        ...(dataOverrides as Record<string, unknown> | undefined),
      };
      return {
        operationId: opId(), entity: "daily_attendance", kind: "upsert",
        key: "lrn_a|2026-01-05", baseVersion: 0, baseHash: null, dependsOn: [],
        ...rest, data,
      };
    };
    const first = await push(sql, tokens.teacher, [attendanceOp()]);
    assert.equal(first.results[0].status, "applied");
    assert.equal(first.results[0].version, 1);

    // Web changes status present -> absent (version 2) while device offline.
    await sql.query("update daily_attendance set status = 'absent' where learner_id = 'lrn_a'");
    await appendChange(
      sql,
      {
        entity: "daily_attendance", operation: "upsert",
        data: {
          learnerId: "lrn_a", attendanceDate: "2026-01-05", yearId: "yr_1", termId: "trm_1",
          gradeId: "grd_1", streamId: "str_1", status: "absent", note: "",
        },
        actorId: "usr_admin", origin: "web",
      },
      { env: ENV_ON },
    );

    const statusClash = await push(sql, tokens.teacher, [
      attendanceOp({ baseVersion: 1, data: { status: "late" } }),
    ]);
    assert.equal(statusClash.results[0].status, "conflict");
    assert.equal(statusClash.results[0].serverData?.status, "absent");

    const noteMerge = await push(sql, tokens.teacher, [
      attendanceOp({ baseVersion: 1, data: { status: "present", note: "Bus was late" } }),
    ]);
    assert.equal(noteMerge.results[0].status, "applied");
    assert.equal(noteMerge.results[0].data?.status, "absent", "server status preserved");
    assert.equal(noteMerge.results[0].data?.note, "Bus was late");
    const rows = await sql.query<{ status: string; note: string }>(
      "select status, note from daily_attendance where learner_id = 'lrn_a'",
    );
    assert.deepEqual(rows, [{ status: "absent", note: "Bus was late" }]);

    // Parent can never write attendance, even for a linked child.
    const parent = await push(sql, tokens.parent, [
      attendanceOp({ baseVersion: 3, data: { status: "present" } }),
    ]);
    assert.equal(parent.results[0].status, "rejected");
  } finally {
    await pg.close();
  }
});

test("learner identity: server-assigned admission, identity conflict, non-identity merge, duplicate guard", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const learnerOp = (overrides: Record<string, unknown> = {}) => {
      const { data: dataOverrides, ...rest } = overrides;
      const data = {
        id: "lrn_c00000000000000000000000000001", roll: 5, fullName: "NEW LEARNER",
        gender: "FEMALE", gradeId: "grd_1", streamId: "str_1",
        ...(dataOverrides as Record<string, unknown> | undefined),
      };
      return {
        operationId: opId(), entity: "learners", kind: "upsert", key: data.id,
        baseVersion: 0, baseHash: null, dependsOn: [],
        ...rest, data,
      };
    };
    const created = await push(sql, tokens.admin, [learnerOp()]);
    assert.equal(created.results[0].status, "applied");
    assert.equal(created.results[0].version, 1);
    const assignedAdmission = created.results[0].assigned?.admissionNumber;
    assert.equal(typeof assignedAdmission, "string");
    assert.equal(created.results[0].data?.admissionNumber, assignedAdmission);

    // Web renames the learner (identity) -> version 2.
    await sql.query("update learners set full_name = 'RENAMED LEARNER' where id = $1", [
      "lrn_c00000000000000000000000000001",
    ]);
    await appendChange(
      sql,
      {
        entity: "learners", operation: "upsert",
        data: {
          id: "lrn_c00000000000000000000000000001", roll: 5, fullName: "RENAMED LEARNER",
          gender: "FEMALE", gradeId: "grd_1", streamId: "str_1", status: "active",
          admissionNumber: assignedAdmission, cohortYear: "2026",
        },
        actorId: "usr_admin", origin: "web",
      },
      { env: ENV_ON },
    );

    const identityClash = await push(sql, tokens.admin, [
      learnerOp({
        baseVersion: 1,
        data: { fullName: "DEVICE NAME", admissionNumber: assignedAdmission, cohortYear: "2026" },
      }),
    ]);
    assert.equal(identityClash.results[0].status, "conflict");
    assert.equal(identityClash.results[0].serverData?.fullName, "RENAMED LEARNER");

    const rollMerge = await push(sql, tokens.admin, [
      learnerOp({
        baseVersion: 1,
        data: { roll: 6, admissionNumber: assignedAdmission, cohortYear: "2026" },
      }),
    ]);
    assert.equal(rollMerge.results[0].status, "applied");
    assert.equal(rollMerge.results[0].data?.fullName, "RENAMED LEARNER");
    assert.equal(rollMerge.results[0].data?.roll, 6);

    // Manual admission number already taken: conflict + suggestion, no renumber.
    const taken = await push(sql, tokens.admin, [
      learnerOp({
        data: {
          id: "lrn_c00000000000000000000000000002", fullName: "OTHER LEARNER",
          admissionNumber: "ADM-A",
        },
      }),
    ]);
    assert.equal(taken.results[0].status, "conflict");
    assert.equal(taken.results[0].code, "ADMISSION_NUMBER_TAKEN");
    assert.equal(typeof taken.results[0].assigned?.admissionNumberSuggestion, "string");
    assert.deepEqual(
      await sql.query("select id from learners where id = 'lrn_c00000000000000000000000000002'"),
      [],
    );

    // Possible duplicate guard + explicit override.
    const duplicate = await push(sql, tokens.admin, [
      learnerOp({ data: { id: "lrn_c00000000000000000000000000003", fullName: "LEARNER A" } }),
    ]);
    assert.equal(duplicate.results[0].status, "conflict");
    assert.equal(duplicate.results[0].code, "POSSIBLE_DUPLICATE_LEARNER");
    const confirmed = await push(sql, tokens.admin, [
      learnerOp({
        data: { id: "lrn_c00000000000000000000000000003", fullName: "LEARNER A" },
        confirmNotDuplicate: true,
      }),
    ]);
    assert.equal(confirmed.results[0].status, "applied");

    // Learner delete from a device archives (never hard-deletes): the
    // result carries the archived row and the domain row is retained.
    const deleted = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "learners", kind: "delete", key: "lrn_a",
        baseVersion: 0, baseHash: null, data: null, dependsOn: [],
      },
    ]);
    assert.equal(deleted.results[0].status, "applied");
    assert.equal(deleted.results[0].data?.status, "archived");
    const archivedRows = await sql.query<{ status: string }>(
      "select status from learners where id = 'lrn_a'",
    );
    assert.deepEqual(archivedRows, [{ status: "archived" }]);
  } finally {
    await pg.close();
  }
});

test("dependencies defer without claiming, then apply after the dependency lands", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const learnerCreate = {
      operationId: "op_dep_learner1", entity: "learners", kind: "upsert",
      key: "lrn_c00000000000000000000000000009", baseVersion: 0, baseHash: null,
      data: {
        id: "lrn_c00000000000000000000000000009", roll: 9, fullName: "DEP LEARNER",
        gender: "MALE", gradeId: "grd_1", streamId: "str_1",
      },
      dependsOn: [],
    };
    const dependentMark = markOp({
      data: { learnerId: "lrn_c00000000000000000000000000009", score: 66 },
      dependsOn: ["op_dep_learner1"],
    });
    const early = await push(sql, tokens.admin, [dependentMark]);
    assert.equal(early.results[0].status, "deferred");
    assert.equal(early.results[0].code, "DEPENDENCY_FAILED");
    assert.deepEqual(
      await sql.query("select * from local_first_operation_ledger where operation_id = $1", [
        dependentMark.operationId,
      ]),
      [],
      "deferred operations are not claimed",
    );

    // Same batch, mark listed first: topological order applies learner first.
    const batch = await push(sql, tokens.admin, [dependentMark, learnerCreate]);
    assert.deepEqual(
      batch.results.map((result) => result.status),
      ["applied", "applied"],
    );
  } finally {
    await pg.close();
  }
});

test("delete tombstone: stale recreate conflicts, recreate on the tombstone base applies", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const created = await push(sql, tokens.teacher, [markOp()]);
    assert.equal(created.results[0].version, 1);
    const deleted = await push(sql, tokens.teacher, [
      { ...markOp(), kind: "delete", baseVersion: 1, data: null },
    ]);
    assert.equal(deleted.results[0].status, "applied");
    assert.equal(deleted.results[0].version, 2);
    assert.deepEqual(await sql.query("select * from marks"), []);

    const staleRecreate = await push(sql, tokens.teacher, [markOp({ baseVersion: 1 })]);
    assert.equal(staleRecreate.results[0].status, "conflict");
    assert.equal(staleRecreate.results[0].code, "DELETED_ON_SERVER");

    const recreate = await push(sql, tokens.teacher, [
      markOp({ baseVersion: 2, data: { score: 81 } }),
    ]);
    assert.equal(recreate.results[0].status, "applied");
    assert.equal(recreate.results[0].version, 3);
  } finally {
    await pg.close();
  }
});

test("partial success, unknown/read-only entities, epoch guard and rate limit", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const batch = await push(sql, tokens.teacher, [
      markOp(),
      {
        operationId: opId(), entity: "grades", kind: "upsert", key: "grd_1",
        baseVersion: 0, baseHash: null,
        data: { id: "grd_1", name: "Grade 1", level: 1, reportTitle: "G1" }, dependsOn: [],
      },
      {
        operationId: opId(), entity: "staff_directory", kind: "upsert", key: "usr_teacher",
        baseVersion: 0, baseHash: null, data: { id: "usr_teacher" }, dependsOn: [],
      },
      {
        operationId: opId(), entity: "users", kind: "upsert", key: "usr_teacher",
        baseVersion: 0, baseHash: null, data: { id: "usr_teacher" }, dependsOn: [],
      },
      markOp({ data: { score: 140 } }),
    ]);
    assert.deepEqual(
      batch.results.map((result) => [result.status, result.code ?? null]),
      [
        ["applied", null],
        ["rejected", "ENTITY_NOT_SYNCABLE"],
        ["rejected", "READ_ONLY_OFFLINE_ENTITY"],
        ["rejected", "ENTITY_NOT_SYNCABLE"],
        ["rejected", "VALIDATION_FAILED"],
      ],
    );

    await assert.rejects(
      nativePush(sql, tokens.teacher, { epoch: 99, operations: [markOp()] }, { env: ENV_ON }),
      (error: unknown) => error instanceof NativeSyncError && error.code === "EPOCH_CHANGED",
    );

    // Exhaust the push bucket for this device, then expect 429.
    const deviceRows = await sql.query<{ id: string }>(
      "select id from native_devices where owner_id = 'usr_teacher'",
    );
    const bucketHash = rateLimitBucketHash("push", deviceRows[0].id, nativeSyncSecret(ENV_ON));
    const windowStart = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
    await sql.query(
      `insert into native_sync_rate_limits (bucket_key_hash, window_start, request_count, expires_at)
       values ($1, $2, 30, now() + interval '1 minute')
       on conflict (bucket_key_hash, window_start) do update set request_count = 30`,
      [bucketHash, windowStart],
    );
    await assert.rejects(
      push(sql, tokens.teacher, [markOp({ baseVersion: 1, data: { score: 75 } })]),
      (error: unknown) =>
        error instanceof NativeSyncError && error.code === "RATE_LIMITED" && error.status === 429,
    );
  } finally {
    await pg.close();
  }
});
