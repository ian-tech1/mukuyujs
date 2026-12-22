import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { SYNC_REGISTRY, syncEntitiesForRegistryVersion } from "../school/sync-registry.ts";
import { nativeLogin } from "./auth.ts";
import { nativeBootstrap, type BootstrapRow } from "./bootstrap.ts";
import { nativePull } from "./pull.ts";
import { nativePush } from "./push.ts";
import {
  nativeDeleteDocument,
  nativeDownloadDocument,
  nativeUploadDocument,
} from "./documents.ts";

/**
 * Registry-v2 (tranche C) tests on embedded PGlite, fake records only:
 * version-gated bootstrap/pull, per-module scope, push permission
 * re-checks for the new entities, and document upload/download/delete.
 * Domain tables are generated from the registry allow-lists plus the
 * extra columns the real schema carries (mirrors bootstrap-pull.test).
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
  SESSION_SECRET: "test-session-secret-for-registry-v2",
  NODE_ENV: "test",
};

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
    // learner_year_placements is created manually below with its PK
    // (registry v4 entity; the generated DDL would duplicate it).
    if (def.table === "users" || def.table === "learner_year_placements") continue;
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
    create table school_audit_log (
      id text primary key, actor_id text, actor_name text not null default '',
      actor_role text not null default '', action text not null, target_type text not null,
      target_id text not null default '', summary text not null default '',
      created_at timestamptz not null default now());
    create table timetable_state (
      year_id text not null, term_id text not null, published boolean not null default false,
      effective_from date, published_at timestamptz, updated_at timestamptz not null default now(),
      primary key (year_id, term_id));
    create table timetable_admin_permissions (
      id int primary key, admins_can_edit boolean not null default false);
    insert into timetable_admin_permissions (id, admins_can_edit) values (1, false);
    create table school_document_contents (
      document_id text primary key, content bytea not null);
    create table learner_year_placements (
      learner_id text not null, year_id text not null, grade_id text not null,
      stream_id text not null, primary key (learner_id, year_id));
    ${ddl.join("\n")}
    alter table learners add column public_code text not null default '';
    alter table marks add column updated_by text, add column updated_at timestamptz;
    alter table daily_attendance add column id text, add column recorded_by text,
      add column updated_at timestamptz not null default now();
    alter table homework_tasks add column created_at timestamptz not null default now();
    alter table homework_progress add column updated_by text,
      add column updated_at timestamptz not null default now();
    alter table school_events add column created_by text,
      add column created_at timestamptz not null default now();
    alter table learner_textbook_assignments
      add column assigned_at timestamptz not null default now();
    alter table parent_meeting_requests add column handled_by text,
      add column updated_at timestamptz not null default now();
    alter table qr_parent_feedback add column learner_name text not null default '',
      add column grade_name text not null default '',
      add column stream_name text not null default '',
      add column parent_email text not null default '',
      add column replied_at timestamptz;
    alter table notifications alter column created_at set default now();
    alter table parent_meeting_requests alter column created_at set default now();
    alter table qr_parent_feedback alter column created_at set default now();
    alter table school_documents alter column created_at set default now();
    create unique index homework_progress_key_idx on homework_progress (task_id, learner_id);
    create unique index notification_recipients_key_idx
      on notification_recipients (notification_id, user_id);
  `);
  const sql = pgliteSql(pg);

  const insert = async (entity: string, data: Record<string, unknown>) => {
    const def = SYNC_REGISTRY[entity];
    const fields = def.fields.filter((f) => data[f.name] !== undefined);
    const columns = fields.map((f) => f.column).join(", ");
    const placeholders = fields
      .map((f, index) =>
        f.type === "json" && f.column !== "teacher_user_ids"
          ? `$${index + 1}::jsonb`
          : `$${index + 1}`,
      )
      .join(", ");
    await sql.query(
      `insert into ${def.table} (${columns}) values (${placeholders})`,
      fields.map((f) =>
        f.type === "json" && f.column !== "teacher_user_ids"
          ? JSON.stringify(data[f.name])
          : data[f.name],
      ),
    );
  };

  const users: [string, string, string, string | null, boolean][] = [
    ["usr_sa", "sa@example.test", "super_admin", null, false],
    ["usr_admin", "admin@example.test", "admin", null, true],
    ["usr_teacher", "teacher@example.test", "teacher", null, false],
    ["usr_teacher2", "teacher2@example.test", "teacher", null, false],
    ["usr_parent", "parent@example.test", "parent", null, false],
    ["usr_student", "student@example.test", "student", "lrn_a", false],
  ];
  for (const [id, email, role, learnerId, calendar] of users) {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, learner_id, initials, priv_calendar)
       values ($1, $2, $3, $4, $5, $6, 'T', $7)`,
      [id, email, hashPassword("correct-test-password"), `Test ${role}`, role, learnerId, calendar],
    );
  }
  await sql.query("insert into parent_links values ('usr_parent', 'lrn_a')");
  await insert("assignments", {
    id: "asg_1", userId: "usr_teacher", kind: "subject_teacher",
    gradeId: "grd_1", streamId: "str_1", subjectId: "sub_1",
  });
  await insert("assignments", {
    id: "asg_2", userId: "usr_teacher", kind: "class_teacher",
    gradeId: "grd_1", streamId: "str_1", subjectId: null,
  });
  await insert("assignments", {
    id: "asg_3", userId: "usr_teacher2", kind: "subject_teacher",
    gradeId: "grd_2", streamId: "str_2", subjectId: "sub_2",
  });

  await insert("grades", { id: "grd_1", name: "Grade 1", level: 1, reportTitle: "G1" });
  await insert("grades", { id: "grd_2", name: "Grade 2", level: 2, reportTitle: "G2" });
  await insert("streams", { id: "str_1", gradeId: "grd_1", name: "A", classTeacherLabel: "", sort: 1 });
  await insert("streams", { id: "str_2", gradeId: "grd_2", name: "B", classTeacherLabel: "", sort: 1 });
  await insert("subjects", { id: "sub_1", name: "Maths", shortName: "MAT", sort: 1 });
  await insert("subjects", { id: "sub_2", name: "English", shortName: "ENG", sort: 2 });
  await insert("academic_years", { id: "yr_1", name: "2026", sort: 1 });
  await insert("terms", { id: "trm_1", name: "Term 1", sort: 1 });
  const learner = (id: string, gradeId: string, streamId: string, roll: number) => ({
    id, roll, fullName: `Learner ${id}`, gender: "F", gradeId, streamId,
    status: "active", admissionNumber: `ADM-${id}`, cohortYear: "yr_1",
  });
  await insert("learners", learner("lrn_a", "grd_1", "str_1", 1));
  await insert("learners", learner("lrn_b", "grd_2", "str_2", 2));
  await insert("learners", learner("lrn_c", "grd_1", "str_1", 3));

  const login = async (email: string, installationId: string) =>
    (
      await nativeLogin(
        sql,
        {
          protocolVersion: 1, email, password: "correct-test-password",
          installationId, deviceName: "Test phone", appVersionCode: 100, platform: "android",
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
  return { pg, sql, insert, tokens };
}

async function bootstrapAll(
  sql: Sql,
  token: string,
  registryVersion?: number,
): Promise<{ rows: BootstrapRow[]; counts: Record<string, number> }> {
  const rows: BootstrapRow[] = [];
  let cursor: string | undefined;
  let counts: Record<string, number> = {};
  for (let page = 0; page < 100; page += 1) {
    const result = await nativeBootstrap(
      sql,
      token,
      { cursor, pageSize: 50, ...(registryVersion ? { registryVersion } : {}) },
      { env: ENV_ON },
    );
    rows.push(...result.rows);
    counts = result.counts;
    if (result.complete) return { rows, counts };
    cursor = result.nextCursor ?? undefined;
    assert.ok(cursor);
  }
  throw new Error("bootstrap did not complete");
}

function keysOf(rows: BootstrapRow[], entity: string): string[] {
  return rows.filter((row) => row.entity === entity).map((row) => row.key).sort();
}

let opCounter = 0;
function op(
  entity: string,
  kind: "upsert" | "delete",
  key: string,
  data: Record<string, unknown> | null,
  baseVersion = 0,
) {
  opCounter += 1;
  return {
    operationId: `op_v2_${String(opCounter).padStart(4, "0")}`,
    entity,
    kind,
    key,
    baseVersion,
    baseHash: null,
    data,
    dependsOn: [],
    clientCreatedAt: "2026-12-20T00:00:00.000Z",
  };
}

async function push(sql: Sql, token: string, operations: unknown[]) {
  return nativePush(sql, token, { epoch: 1, operations }, { env: ENV_ON });
}

test("migration 0065 is additive and creates the document store", async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const migration = readFileSync(
    join(here, "..", "..", "..", "migrations", "0065_school_documents_and_sync_v2.sql"),
    "utf8",
  );
  assert.ok(!/\b(drop\s+table|truncate|delete\s+from)\b/i.test(migration));
  const pg = new PGlite();
  try {
    await pg.exec(`
      create table learners (id text primary key);
      create table users (id text primary key);
      create table homework_tasks (id text primary key, grade_id text, stream_id text, subject_id text);
      create table homework_progress (task_id text, learner_id text);
      create table learner_textbook_assignments (id text primary key, subject_id text, assignment_group_id text);
      create table notifications (id text primary key, from_user text, created_at timestamptz not null default now());
      create table parent_meeting_requests (id text primary key, learner_id text, status text, created_at timestamptz not null default now());
      create table timetable_entries (id text primary key, year_id text, term_id text, teacher_user_id text, grade_id text, stream_id text);
    `);
    await pg.exec(migration);
    // Idempotent re-apply (build runs migrations on every deploy).
    await pg.exec(migration);
    const tables = await pg.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_name in ('school_documents', 'school_document_contents') order by 1`,
    );
    assert.deepEqual(tables.rows.map((row) => row.table_name), [
      "school_document_contents",
      "school_documents",
    ]);
    await assert.rejects(
      pg.query(
        `insert into school_documents
           (id, title, filename, kind, mime_type, size_bytes, content_hash, visibility)
         values ('doc_x', 'X', 'x.exe', 'pdf', 'application/pdf', 10, repeat('a', 64), 'learner')`,
      ),
      /check|violates/i,
    );
  } finally {
    await pg.close();
  }
});

test("bootstrap/pull registry-version gating: v1 clients never see v2 entities", async () => {
  const { pg, sql, insert, tokens } = await setup();
  try {
    await insert("school_events", {
      id: "evt_1", title: "Sports day", eventDate: "2026-02-01", audience: "all",
      venue: "Field", details: "",
    });
    await insert("homework_tasks", {
      id: "hw_1", title: "Sums", instructions: "Page 4", subjectId: "sub_1",
      gradeId: "grd_1", streamId: "str_1", yearId: "yr_1", termId: "trm_1",
      dueDate: "2026-02-02", assignedBy: "usr_teacher",
    });

    const v1 = await bootstrapAll(sql, tokens.sa);
    assert.deepEqual(Object.keys(v1.counts).sort(), [...syncEntitiesForRegistryVersion(1)].sort());
    assert.deepEqual(keysOf(v1.rows, "school_events"), []);
    assert.deepEqual(keysOf(v1.rows, "homework_tasks"), []);

    const v2 = await bootstrapAll(sql, tokens.sa, 2);
    assert.deepEqual(Object.keys(v2.counts).sort(), [...syncEntitiesForRegistryVersion(2)].sort());
    assert.deepEqual(keysOf(v2.rows, "school_events"), ["evt_1"]);
    assert.deepEqual(keysOf(v2.rows, "homework_tasks"), ["hw_1"]);

    // Resume cannot switch registry version mid-bootstrap.
    const first = await nativeBootstrap(sql, tokens.sa, { pageSize: 1, registryVersion: 2 }, { env: ENV_ON });
    assert.equal(first.complete, false);
    await assert.rejects(
      nativeBootstrap(
        sql,
        tokens.sa,
        { cursor: first.nextCursor, registryVersion: 1 },
        { env: ENV_ON },
      ),
      /invalid bootstrap cursor/i,
    );

    // Pull: a v2 change is invisible to a v1 client, visible to v2.
    const created = await push(sql, tokens.admin, [
      op("school_events", "upsert", "evt_2", {
        id: "evt_2", title: "Parents meeting", eventDate: "2026-02-03",
        audience: "parents", venue: "Hall", details: "",
      }),
    ]);
    assert.equal(created.results[0].status, "applied");
    const pullV1 = await nativePull(sql, tokens.parent, { sinceSeq: 0, epoch: 1 }, { env: ENV_ON });
    assert.ok(!pullV1.changes.some((change) => change.entity === "school_events"));
    const pullV2 = await nativePull(
      sql,
      tokens.parent,
      { sinceSeq: 0, epoch: 1, registryVersion: 2 },
      { env: ENV_ON },
    );
    assert.ok(
      pullV2.changes.some(
        (change) => change.entity === "school_events" && change.key === "evt_2",
      ),
    );
  } finally {
    await pg.close();
  }
});

test("v2 bootstrap scope mirrors each module's web rule", async () => {
  const { pg, sql, insert, tokens } = await setup();
  try {
    // Timetable: published yr_1/trm_1 only; teacher sees own/assigned.
    await sql.query(
      "insert into timetable_state (year_id, term_id, published) values ('yr_1', 'trm_1', true)",
    );
    await insert("timetable_periods", {
      id: "per_1", yearId: "yr_1", termId: "trm_1", label: "P1",
      startTime: "08:00", endTime: "08:40", sort: 1, isBreak: false,
    });
    await insert("timetable_entries", {
      id: "tte_own", yearId: "yr_1", termId: "trm_1", dayOfWeek: 1, periodId: "per_1",
      gradeId: "grd_1", streamId: "str_1", subjectId: "sub_1",
      teacherUserId: "usr_teacher", room: "", notes: "", blockLength: 1, locked: false,
    });
    await insert("timetable_entries", {
      id: "tte_other", yearId: "yr_1", termId: "trm_1", dayOfWeek: 1, periodId: "per_1",
      gradeId: "grd_2", streamId: "str_2", subjectId: "sub_2",
      teacherUserId: "usr_teacher2", room: "", notes: "", blockLength: 1, locked: false,
    });
    // Homework / progress / textbooks.
    await insert("homework_tasks", {
      id: "hw_1", title: "Sums", instructions: "", subjectId: "sub_1", gradeId: "grd_1",
      streamId: "str_1", yearId: "yr_1", termId: "trm_1", dueDate: "2026-02-02",
      assignedBy: "usr_teacher",
    });
    await insert("homework_tasks", {
      id: "hw_2", title: "Essay", instructions: "", subjectId: "sub_2", gradeId: "grd_2",
      streamId: "str_2", yearId: "yr_1", termId: "trm_1", dueDate: "2026-02-02",
      assignedBy: "usr_teacher2",
    });
    await insert("homework_progress", { taskId: "hw_1", learnerId: "lrn_a", status: "pending" });
    await insert("homework_progress", { taskId: "hw_1", learnerId: "lrn_c", status: "complete" });
    await insert("textbook_assignments", {
      id: "tbk_a", learnerId: "lrn_a", title: "Maths book", author: "", subjectId: "sub_1",
      dueDate: null, notes: "", assignedBy: "usr_teacher", assignmentGroupId: null,
    });
    await insert("textbook_assignments", {
      id: "tbk_b", learnerId: "lrn_b", title: "English book", author: "", subjectId: "sub_2",
      dueDate: null, notes: "", assignedBy: "usr_teacher2", assignmentGroupId: null,
    });
    // Events by audience.
    for (const [id, audience] of [
      ["evt_all", "all"],
      ["evt_parents", "parents"],
      ["evt_staff", "staff"],
      ["evt_students", "students"],
    ] as const) {
      await insert("school_events", {
        id, title: id, eventDate: "2026-02-01", audience, venue: "", details: "",
      });
    }
    // Notifications: recipient + sender only.
    await insert("notifications", {
      id: "ntf_1", fromUser: "usr_teacher", toRole: "parent", toUser: "usr_parent",
      title: "Hello", body: "Body", kind: "notification", scopeLabel: "Direct",
      createdAt: "2026-01-10T00:00:00.000Z",
    });
    await insert("notification_recipients", {
      notificationId: "ntf_1", userId: "usr_parent", readAt: null,
    });
    // Meeting + feedback + documents.
    await insert("parent_meeting_requests", {
      id: "mtg_1", learnerId: "lrn_a", parentUserId: "usr_parent", topic: "Progress",
      preferredMethod: "phone", preferredDate: null, status: "pending",
      staffResponse: "", createdAt: "2026-01-10T00:00:00.000Z",
    });
    await insert("qr_parent_feedback", {
      id: "qrf_1", learnerId: "lrn_a", parentName: "Parent A", teacherUserId: "usr_teacher",
      teacherUserIds: ["usr_teacher"], recipientScope: "teacher", message: "Thank you",
      status: "new", staffReply: "", createdAt: "2026-01-10T00:00:00.000Z",
    });
    await sql.query("update qr_parent_feedback set parent_email = 'hidden@example.test'");
    const doc = (id: string, visibility: string, learnerId: string | null) => ({
      id, title: id, filename: `${id}.pdf`, kind: "pdf", mimeType: "application/pdf",
      sizeBytes: 10, contentHash: "a".repeat(64), visibility, learnerId,
      uploadedBy: "usr_admin", createdAt: "2026-01-10T00:00:00.000Z",
    });
    await insert("documents", doc("doc_school", "school", null));
    await insert("documents", doc("doc_staff", "staff", null));
    await insert("documents", doc("doc_learner", "learner", "lrn_a"));
    await insert("documents", doc("doc_other", "learner", "lrn_b"));

    const parent = await bootstrapAll(sql, tokens.parent, 2);
    assert.deepEqual(keysOf(parent.rows, "timetable_periods"), ["per_1"]);
    assert.deepEqual(keysOf(parent.rows, "homework_tasks"), ["hw_1"]);
    assert.deepEqual(keysOf(parent.rows, "homework_progress"), ["hw_1|lrn_a"]);
    assert.deepEqual(keysOf(parent.rows, "textbook_assignments"), []); // web: parents none
    assert.deepEqual(keysOf(parent.rows, "school_events"), ["evt_all", "evt_parents"]);
    assert.deepEqual(keysOf(parent.rows, "notifications"), ["ntf_1"]);
    assert.deepEqual(keysOf(parent.rows, "notification_recipients"), ["ntf_1|usr_parent"]);
    assert.deepEqual(keysOf(parent.rows, "parent_meeting_requests"), ["mtg_1"]);
    assert.deepEqual(keysOf(parent.rows, "qr_parent_feedback"), []);
    assert.deepEqual(keysOf(parent.rows, "documents"), ["doc_learner", "doc_school"]);
    assert.ok(!JSON.stringify(parent.rows).includes("hidden@example.test"));

    const student = await bootstrapAll(sql, tokens.student, 2);
    assert.deepEqual(keysOf(student.rows, "textbook_assignments"), ["tbk_a"]);
    assert.deepEqual(keysOf(student.rows, "school_events"), ["evt_all", "evt_students"]);
    assert.deepEqual(keysOf(student.rows, "parent_meeting_requests"), []);
    assert.deepEqual(keysOf(student.rows, "documents"), ["doc_learner", "doc_school"]);

    const teacher = await bootstrapAll(sql, tokens.teacher, 2);
    assert.deepEqual(keysOf(teacher.rows, "timetable_entries"), ["tte_own"]);
    assert.deepEqual(keysOf(teacher.rows, "homework_tasks"), ["hw_1"]);
    assert.deepEqual(keysOf(teacher.rows, "homework_progress"), ["hw_1|lrn_a", "hw_1|lrn_c"]);
    assert.deepEqual(keysOf(teacher.rows, "textbook_assignments"), ["tbk_a"]);
    assert.deepEqual(keysOf(teacher.rows, "school_events"), ["evt_all", "evt_staff"]);
    assert.deepEqual(keysOf(teacher.rows, "notifications"), ["ntf_1"]); // sender
    assert.deepEqual(keysOf(teacher.rows, "notification_recipients"), []);
    assert.deepEqual(keysOf(teacher.rows, "parent_meeting_requests"), ["mtg_1"]);
    assert.deepEqual(keysOf(teacher.rows, "qr_parent_feedback"), ["qrf_1"]);
    assert.deepEqual(keysOf(teacher.rows, "documents"), ["doc_learner", "doc_school", "doc_staff"]);
    assert.ok(!JSON.stringify(teacher.rows).includes("hidden@example.test"));

    const teacher2 = await bootstrapAll(sql, tokens.teacher2, 2);
    assert.deepEqual(keysOf(teacher2.rows, "qr_parent_feedback"), []);
    assert.deepEqual(keysOf(teacher2.rows, "notifications"), []);
    assert.deepEqual(keysOf(teacher2.rows, "documents"), ["doc_school", "doc_staff"]);
  } finally {
    await pg.close();
  }
});

test("v2 push: homework, events, textbooks with permission re-checks", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    // Teacher creates homework for assigned class; progress is seeded+captured.
    const created = await push(sql, tokens.teacher, [
      op("homework_tasks", "upsert", "hw_new", {
        id: "hw_new", title: "Sums", instructions: "Page 4", subjectId: "sub_1",
        gradeId: "grd_1", streamId: "str_1", yearId: "yr_1", termId: "trm_1",
        dueDate: "2026-02-02", assignedBy: "usr_teacher",
      }),
    ]);
    assert.equal(created.results[0].status, "applied");
    const progress = await sql.query<{ learner_id: string }>(
      "select learner_id from homework_progress where task_id = 'hw_new' order by learner_id",
    );
    assert.deepEqual(progress.map((row) => row.learner_id), ["lrn_a", "lrn_c"]);
    const progressChanges = await sql.query<{ entity_key: string }>(
      "select entity_key from native_sync_change_log where entity_type = 'homework_progress' order by entity_key",
    );
    assert.deepEqual(progressChanges.map((row) => row.entity_key), ["hw_new|lrn_a", "hw_new|lrn_c"]);

    // Unassigned teacher cannot create for that class; parent cannot either.
    const denied = await push(sql, tokens.teacher2, [
      op("homework_tasks", "upsert", "hw_bad", {
        id: "hw_bad", title: "Sums", instructions: "", subjectId: "sub_1",
        gradeId: "grd_1", streamId: "str_1", yearId: "yr_1", termId: "trm_1",
        dueDate: "2026-02-02", assignedBy: "usr_teacher2",
      }),
    ]);
    assert.equal(denied.results[0].status, "rejected");
    assert.equal(denied.results[0].code, "PERMISSION_DENIED");

    // Family progress exception: own child yes, other learner no.
    const ownProgress = await push(sql, tokens.parent, [
      op("homework_progress", "upsert", "hw_new|lrn_a", {
        taskId: "hw_new", learnerId: "lrn_a", status: "complete",
      }, 1),
    ]);
    assert.equal(ownProgress.results[0].status, "applied");
    const otherProgress = await push(sql, tokens.parent, [
      op("homework_progress", "upsert", "hw_new|lrn_c", {
        taskId: "hw_new", learnerId: "lrn_c", status: "complete",
      }, 1),
    ]);
    assert.equal(otherProgress.results[0].status, "rejected");

    // Events need calendar privilege (admin has it, teacher does not).
    const teacherEvent = await push(sql, tokens.teacher, [
      op("school_events", "upsert", "evt_t", {
        id: "evt_t", title: "Trip", eventDate: "2026-03-01", audience: "all",
        venue: "", details: "",
      }),
    ]);
    assert.equal(teacherEvent.results[0].status, "rejected");
    const adminEvent = await push(sql, tokens.admin, [
      op("school_events", "upsert", "evt_a", {
        id: "evt_a", title: "Trip", eventDate: "2026-03-01", audience: "all",
        venue: "", details: "",
      }),
    ]);
    assert.equal(adminEvent.results[0].status, "applied");

    // Textbooks: assigned teacher creates; other teacher cannot delete it.
    const textbook = await push(sql, tokens.teacher, [
      op("textbook_assignments", "upsert", "tbk_new", {
        id: "tbk_new", learnerId: "lrn_a", title: "Maths book", author: "",
        subjectId: "sub_1", dueDate: null, notes: "", assignedBy: "usr_teacher",
        assignmentGroupId: null,
      }),
    ]);
    assert.equal(textbook.results[0].status, "applied");
    const deleteDenied = await push(sql, tokens.teacher2, [
      op("textbook_assignments", "delete", "tbk_new", null, 1),
    ]);
    assert.equal(deleteDenied.results[0].status, "rejected");
    const deleteOwn = await push(sql, tokens.teacher, [
      op("textbook_assignments", "delete", "tbk_new", null, 1),
    ]);
    assert.equal(deleteOwn.results[0].status, "applied");

    // Timetable stays read-only offline.
    const timetable = await push(sql, tokens.sa, [
      op("timetable_periods", "upsert", "per_new", {
        id: "per_new", yearId: "yr_1", termId: "trm_1", label: "P9",
        startTime: "15:00", endTime: "15:40", sort: 9, isBreak: false,
      }),
    ]);
    assert.equal(timetable.results[0].status, "rejected");
    assert.equal(timetable.results[0].code, "ENTITY_NOT_SYNCABLE");
  } finally {
    await pg.close();
  }
});

test("v2 push: notifications fan-out, mark-read, meetings, feedback", async () => {
  const { pg, sql, insert, tokens } = await setup();
  try {
    // Staff direct message: recipient row is created and captured.
    const sent = await push(sql, tokens.teacher, [
      op("notifications", "upsert", "ntf_new", {
        id: "ntf_new", fromUser: "usr_teacher", toRole: "parent", toUser: "usr_parent",
        title: "Hello", body: "Body", kind: "notification", scopeLabel: "Direct",
        createdAt: "2026-01-10T00:00:00.000Z",
      }),
    ]);
    assert.equal(sent.results[0].status, "applied");
    const recipients = await sql.query<{ user_id: string }>(
      "select user_id from notification_recipients where notification_id = 'ntf_new'",
    );
    assert.deepEqual(recipients.map((row) => row.user_id), ["usr_parent"]);
    const recipientChanges = await sql.query(
      "select 1 from native_sync_change_log where entity_type = 'notification_recipients' and entity_key = 'ntf_new|usr_parent'",
    );
    assert.equal(recipientChanges.length, 1);

    // Teacher cannot message a parent outside assigned classes (lrn_b's
    // parent does not exist here; use student direct as the denial).
    const studentDirect = await push(sql, tokens.teacher, [
      op("notifications", "upsert", "ntf_bad", {
        id: "ntf_bad", fromUser: "usr_teacher", toRole: "student", toUser: "usr_student",
        title: "Hello", body: "Body", kind: "notification", scopeLabel: "Direct",
        createdAt: "2026-01-10T00:00:00.000Z",
      }),
    ]);
    assert.equal(studentDirect.results[0].status, "rejected");

    // Class-parent compose is rejected offline (class not representable).
    const classParents = await push(sql, tokens.admin, [
      op("notifications", "upsert", "ntf_class", {
        id: "ntf_class", fromUser: "usr_admin", toRole: "parent", toUser: null,
        title: "Hello", body: "Body", kind: "notification",
        scopeLabel: "Parents · Grade 1 · A", createdAt: "2026-01-10T00:00:00.000Z",
      }),
    ]);
    assert.equal(classParents.results[0].status, "rejected");

    // Mark-read: own row only, monotonic.
    const read = await push(sql, tokens.parent, [
      op("notification_recipients", "upsert", "ntf_new|usr_parent", {
        notificationId: "ntf_new", userId: "usr_parent",
        readAt: "2026-01-11T00:00:00.000Z",
      }, 1),
    ]);
    assert.equal(read.results[0].status, "applied");
    const unread = await push(sql, tokens.parent, [
      op("notification_recipients", "upsert", "ntf_new|usr_parent", {
        notificationId: "ntf_new", userId: "usr_parent", readAt: null,
      }, 2),
    ]);
    assert.equal(unread.results[0].status, "applied");
    assert.equal(unread.results[0].data?.readAt, "2026-01-11T00:00:00.000Z");
    const otherRead = await push(sql, tokens.teacher, [
      op("notification_recipients", "upsert", "ntf_new|usr_parent", {
        notificationId: "ntf_new", userId: "usr_parent",
        readAt: "2026-01-12T00:00:00.000Z",
      }, 2),
    ]);
    assert.equal(otherRead.results[0].status, "rejected");

    // Parent meeting create + staff respond; parent cannot self-accept.
    const meeting = await push(sql, tokens.parent, [
      op("parent_meeting_requests", "upsert", "mtg_new", {
        id: "mtg_new", learnerId: "lrn_a", parentUserId: "usr_parent",
        topic: "Progress", preferredMethod: "phone", preferredDate: null,
        status: "pending", staffResponse: "", createdAt: "2026-01-10T00:00:00.000Z",
      }),
    ]);
    assert.equal(meeting.results[0].status, "applied");
    const selfAccept = await push(sql, tokens.parent, [
      op("parent_meeting_requests", "upsert", "mtg_new", {
        id: "mtg_new", learnerId: "lrn_a", parentUserId: "usr_parent",
        topic: "Progress", preferredMethod: "phone", preferredDate: null,
        status: "accepted", staffResponse: "Yes",
        createdAt: meeting.results[0].data?.createdAt,
      }, 1),
    ]);
    assert.equal(selfAccept.results[0].status, "rejected");
    const respond = await push(sql, tokens.teacher, [
      op("parent_meeting_requests", "upsert", "mtg_new", {
        id: "mtg_new", learnerId: "lrn_a", parentUserId: "usr_parent",
        topic: "Progress", preferredMethod: "phone", preferredDate: null,
        status: "accepted", staffResponse: "See you Friday",
        createdAt: meeting.results[0].data?.createdAt,
      }, 1),
    ]);
    assert.equal(respond.results[0].status, "applied", JSON.stringify(respond.results[0]));

    // Feedback reply: named teacher yes, other teacher no, create never.
    await insert("qr_parent_feedback", {
      id: "qrf_1", learnerId: "lrn_a", parentName: "Parent A", teacherUserId: "usr_teacher",
      teacherUserIds: ["usr_teacher"], recipientScope: "teacher", message: "Thank you",
      status: "new", staffReply: "", createdAt: "2026-01-10T00:00:00.000Z",
    });
    const feedbackData = {
      id: "qrf_1", learnerId: "lrn_a", parentName: "Parent A",
      teacherUserId: "usr_teacher", teacherUserIds: ["usr_teacher"],
      recipientScope: "teacher", message: "Thank you", status: "replied",
      staffReply: "You are welcome", createdAt: "2026-01-10T00:00:00.000Z",
    };
    const replyDenied = await push(sql, tokens.teacher2, [
      op("qr_parent_feedback", "upsert", "qrf_1", feedbackData, 0),
    ]);
    assert.equal(replyDenied.results[0].status, "rejected");
    const reply = await push(sql, tokens.teacher, [
      op("qr_parent_feedback", "upsert", "qrf_1", feedbackData, 0),
    ]);
    assert.equal(reply.results[0].status, "applied");
    const feedbackCreate = await push(sql, tokens.teacher, [
      op("qr_parent_feedback", "upsert", "qrf_new", { ...feedbackData, id: "qrf_new" }, 0),
    ]);
    assert.equal(feedbackCreate.results[0].status, "rejected");

    // Notification delete: super admin only, recipient tombstones captured.
    const deleteDenied = await push(sql, tokens.admin, [
      op("notifications", "delete", "ntf_new", null, 1),
    ]);
    assert.equal(deleteDenied.results[0].status, "rejected");
    const deleted = await push(sql, tokens.sa, [
      op("notifications", "delete", "ntf_new", null, 1),
    ]);
    assert.equal(deleted.results[0].status, "applied");
    const tombstones = await sql.query<{ entity_type: string }>(
      `select entity_type from native_sync_change_log
        where operation = 'delete' and entity_key in ('ntf_new', 'ntf_new|usr_parent')
        order by entity_type`,
    );
    assert.deepEqual(tombstones.map((row) => row.entity_type), [
      "notification_recipients",
      "notifications",
    ]);
  } finally {
    await pg.close();
  }
});

test("documents: native upload/download/delete with visibility and idempotency", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const pdf = Buffer.from("%PDF-1.4\n% test document\n", "utf8");
    const upload = {
      id: "doc_queued_1",
      title: "Circular",
      filename: "circular.pdf",
      visibility: "school",
      learnerId: null,
      contentBase64: pdf.toString("base64"),
    };
    const created = await nativeUploadDocument(sql, tokens.teacher, upload, { env: ENV_ON });
    assert.equal(created.document.kind, "pdf");
    assert.equal(created.document.sizeBytes, pdf.length);
    assert.match(created.document.contentHash, /^[a-f0-9]{64}$/);

    // Queued-upload retry with the same id/content returns the same row.
    const retry = await nativeUploadDocument(sql, tokens.teacher, upload, { env: ENV_ON });
    assert.equal(retry.document.id, "doc_queued_1");
    const rows = await sql.query("select id from school_documents where id = 'doc_queued_1'");
    assert.equal(rows.length, 1);
    // Metadata captured for pull; bytes are not in the payload.
    const changes = await sql.query<{ payload: Record<string, unknown> }>(
      "select payload from native_sync_change_log where entity_type = 'documents' and entity_key = 'doc_queued_1'",
    );
    assert.equal(changes.length, 1);
    assert.equal("content" in changes[0].payload, false);

    // Parent can download a school document; renamed executable rejected.
    const downloaded = await nativeDownloadDocument(sql, tokens.parent, "doc_queued_1", { env: ENV_ON });
    assert.deepEqual(Buffer.from(downloaded.bytes), pdf);
    await assert.rejects(
      nativeUploadDocument(
        sql,
        tokens.teacher,
        {
          title: "Bad",
          filename: "bad.pdf",
          visibility: "school",
          contentBase64: Buffer.from("MZ\x90\x00 executable", "binary").toString("base64"),
        },
        { env: ENV_ON },
      ),
      /do not match/,
    );
    // Family cannot upload.
    await assert.rejects(
      nativeUploadDocument(sql, tokens.parent, upload, { env: ENV_ON }),
      /Only teachers and administrators/,
    );

    // Learner-visibility document: linked parent yes, other teacher no.
    const learnerDoc = await nativeUploadDocument(
      sql,
      tokens.teacher,
      {
        id: "doc_learner_1",
        title: "Report",
        filename: "report.pdf",
        visibility: "learner",
        learnerId: "lrn_a",
        contentBase64: pdf.toString("base64"),
      },
      { env: ENV_ON },
    );
    assert.equal(learnerDoc.document.visibility, "learner");
    await nativeDownloadDocument(sql, tokens.parent, "doc_learner_1", { env: ENV_ON });
    await assert.rejects(
      nativeDownloadDocument(sql, tokens.teacher2, "doc_learner_1", { env: ENV_ON }),
      /do not have access/i,
    );

    // Metadata push create is rejected; delete via endpoint captures tombstone.
    const metadataPush = await push(sql, tokens.teacher, [
      op("documents", "upsert", "doc_fake", {
        id: "doc_fake", title: "Fake", filename: "fake.pdf", kind: "pdf",
        mimeType: "application/pdf", sizeBytes: 10, contentHash: "b".repeat(64),
        visibility: "school", learnerId: null, uploadedBy: "usr_teacher",
        createdAt: "2026-01-10T00:00:00.000Z",
      }),
    ]);
    assert.equal(metadataPush.results[0].status, "rejected");
    await nativeDeleteDocument(sql, tokens.teacher, "doc_queued_1", { env: ENV_ON });
    const tombstone = await sql.query(
      "select 1 from native_sync_change_log where entity_type = 'documents' and entity_key = 'doc_queued_1' and operation = 'delete'",
    );
    assert.equal(tombstone.length, 1);
    await assert.rejects(
      nativeDownloadDocument(sql, tokens.parent, "doc_queued_1", { env: ENV_ON }),
      /not found/i,
    );
  } finally {
    await pg.close();
  }
});
