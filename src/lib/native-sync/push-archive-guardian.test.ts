import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { appendChange, SYNC_REGISTRY } from "../school/sync-registry.ts";
import { nativeLogin } from "./auth.ts";
import { nativeBootstrap } from "./bootstrap.ts";
import { nativePull } from "./pull.ts";
import { nativePush } from "./push.ts";

/**
 * Integration tests (Android findings): learner archive tombstone ops,
 * status-change upserts, guardian_contacts as a staff-audience sync entity
 * (registry/bootstrap/pull/push + web contact policy), and the
 * confirmNotDuplicate / assigned-admission-number contract. PGlite only,
 * fake records, flags opened only inside this throwaway database.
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
  SESSION_SECRET: "test-session-secret-for-archive-guardian",
  NODE_ENV: "test",
};

const COLUMN_TYPES: Record<string, string> = {
  string: "text",
  number: "numeric",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamptz",
  json: "jsonb",
};

async function setup() {
  const pg = new PGlite();
  // Domain tables generated from the registry allow-lists, except users /
  // learners / guardian_contacts which need their real extra columns.
  const domainDdl = Object.values(SYNC_REGISTRY)
    .filter((def) => !["users", "learners", "guardian_contacts"].includes(def.table))
    .map((def) => {
      const columns = def.fields
        .map((f) => `${f.column} ${COLUMN_TYPES[f.type]}`)
        .join(", ");
      const extra =
        def.table === "school_profile" &&
        !def.fields.some((f) => f.column === "academic_year")
          ? ", academic_year text default '2026'"
          : "";
      return `create table if not exists ${def.table} (${columns}${extra});`;
    })
    .join("\n");
  await pg.exec(`
    ${domainDdl}
    create table users (
      id text primary key, email text not null unique, password_hash text not null,
      full_name text not null, role text not null, active boolean not null default true,
      learner_id text, session_version int not null default 1, initials text,
      priv_settings boolean not null default false, priv_staff boolean not null default false,
      priv_import boolean not null default false, priv_calendar boolean not null default false,
      is_deputy boolean not null default false,
      delegated_responsibilities text[] not null default array['settings','staff','import','calendar'],
      must_change_password boolean not null default false);
    create table learners (
      id text primary key, roll numeric not null, full_name text not null, gender text not null,
      grade_id text not null, stream_id text not null, status text not null default 'active',
      public_code text not null default '', admission_number text, cohort_year text not null default '2026');
    create table guardian_contacts (
      id text primary key, learner_id text not null, name text not null,
      relationship text not null default '', phone text not null default '',
      email text not null default '',
      preferred_channel text not null default 'phone'
        check (preferred_channel in ('phone','email','in_person')),
      notes text not null default '', created_by text,
      updated_at timestamptz not null default now());
    create table parent_links (parent_user_id text not null, learner_id text not null,
      primary key (parent_user_id, learner_id));
    create table login_attempt_limits (
      key text primary key, window_started_at timestamptz not null default now(),
      failure_count int not null default 0, locked_until timestamptz,
      last_locked_at timestamptz, updated_at timestamptz not null default now());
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
    insert into grades (id, name, level, report_title) values ('grd_1','Grade 1',1,'G1'),('grd_2','Grade 2',2,'G2');
    insert into streams (id, grade_id, name, class_teacher_label, sort) values ('str_1','grd_1','A','',1),('str_2','grd_2','B','',1);
    insert into school_profile (id, name) values (1, 'Test School');
    insert into admission_number_settings (id, prefix, include_year, number_digits) values (1, 'ADM', false, 4);
    insert into learners (id, roll, full_name, gender, grade_id, stream_id, admission_number)
      values ('lrn_a',1,'LEARNER A','FEMALE','grd_1','str_1','ADM-A'),
             ('lrn_b',2,'LEARNER B','MALE','grd_2','str_2','ADM-B');
    insert into guardian_contacts (id, learner_id, name, relationship, phone, email, preferred_channel, notes)
      values ('gct_a','lrn_a','Guardian A','Mother','0700000001','','phone',''),
             ('gct_b','lrn_b','Guardian B','Father','0700000002','','phone','');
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
       ('asg_1','usr_teacher','class_teacher','grd_1','str_1',null),
       ('asg_2','usr_teacher2','subject_teacher','grd_2','str_2','sub_2')`,
  );
  // Seed captured state for both learners + contacts (as web capture would).
  for (const learner of [
    { id: "lrn_a", roll: 1, fullName: "LEARNER A", gender: "FEMALE", gradeId: "grd_1", streamId: "str_1", status: "active", admissionNumber: "ADM-A", cohortYear: "2026" },
    { id: "lrn_b", roll: 2, fullName: "LEARNER B", gender: "MALE", gradeId: "grd_2", streamId: "str_2", status: "active", admissionNumber: "ADM-B", cohortYear: "2026" },
  ]) {
    await appendChange(sql, { entity: "learners", operation: "upsert", data: learner, actorId: "usr_admin", origin: "web" }, { env: ENV_ON });
  }
  for (const contact of [
    { id: "gct_a", learnerId: "lrn_a", name: "Guardian A", relationship: "Mother", phone: "0700000001", email: "", preferredChannel: "phone", notes: "" },
    { id: "gct_b", learnerId: "lrn_b", name: "Guardian B", relationship: "Father", phone: "0700000002", email: "", preferredChannel: "phone", notes: "" },
  ]) {
    const learner = contact.learnerId === "lrn_a"
      ? { gradeId: "grd_1", streamId: "str_1" }
      : { gradeId: "grd_2", streamId: "str_2" };
    await appendChange(
      sql,
      {
        entity: "guardian_contacts", operation: "upsert", data: contact,
        scope: { learnerId: contact.learnerId, ...learner },
        actorId: "usr_admin", origin: "web",
      },
      { env: ENV_ON },
    );
  }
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
  };
  return { pg, sql, tokens };
}

let opCounter = 0;
function opId(): string {
  opCounter += 1;
  return `op_ag_${String(opCounter).padStart(4, "0")}`;
}

async function push(sql: Sql, token: string, operations: unknown[]) {
  return nativePush(sql, token, { epoch: 1, operations }, { env: ENV_ON });
}

function learnerData(overrides: Record<string, unknown> = {}) {
  return {
    id: "lrn_a", roll: 1, fullName: "LEARNER A", gender: "FEMALE",
    gradeId: "grd_1", streamId: "str_1", status: "active",
    admissionNumber: "ADM-A", cohortYear: "2026",
    ...overrides,
  };
}

function contactData(overrides: Record<string, unknown> = {}) {
  return {
    id: "gct_new", learnerId: "lrn_a", name: "Guardian New",
    relationship: "Aunt", phone: "0700000003", email: "",
    preferredChannel: "phone", notes: "",
    ...overrides,
  };
}

test("learner delete op archives with permission re-checks; convergent and stale handling", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    // Subject teacher of another stream and parent cannot archive.
    for (const token of [tokens.teacher2, tokens.parent]) {
      const denied = await push(sql, token, [
        { operationId: opId(), entity: "learners", kind: "delete", key: "lrn_a", baseVersion: 1, baseHash: null, data: null, dependsOn: [] },
      ]);
      assert.equal(denied.results[0].status, "rejected");
      assert.equal(denied.results[0].code, "PERMISSION_DENIED");
    }
    // Class teacher archives: applied, archived row returned, row retained,
    // linked student login deactivated, capture is an upsert, audit written.
    const archived = await push(sql, tokens.teacher, [
      { operationId: opId(), entity: "learners", kind: "delete", key: "lrn_a", baseVersion: 1, baseHash: null, data: null, dependsOn: [] },
    ]);
    assert.equal(archived.results[0].status, "applied");
    assert.equal(archived.results[0].version, 2);
    assert.equal(archived.results[0].data?.status, "archived");
    assert.deepEqual(
      await sql.query("select status from learners where id = 'lrn_a'"),
      [{ status: "archived" }],
    );
    assert.deepEqual(
      await sql.query("select active from users where id = 'usr_student'"),
      [{ active: false }],
    );
    const log = await sql.query<{ operation: string; payload: { status: string } }>(
      "select operation, payload from native_sync_change_log where entity_type = 'learners' and entity_key = 'lrn_a' order by seq desc limit 1",
    );
    assert.equal(log[0].operation, "upsert");
    assert.equal(log[0].payload.status, "archived");
    const staffLog = await sql.query(
      "select * from native_sync_change_log where entity_type = 'staff_directory' and entity_key = 'usr_student'",
    );
    assert.equal(staffLog.length, 1, "staff-directory side effect captured");
    const audits = await sql.query(
      "select * from school_audit_log where action = 'learner_archived'",
    );
    assert.equal(audits.length, 1);

    // Re-archive at the current version is a convergent no-op.
    const again = await push(sql, tokens.teacher, [
      { operationId: opId(), entity: "learners", kind: "delete", key: "lrn_a", baseVersion: 2, baseHash: null, data: null, dependsOn: [] },
    ]);
    assert.equal(again.results[0].status, "applied");
    assert.equal(again.results[0].version, 2);

    // Stale archive against a newer server version conflicts explicitly.
    const stale = await push(sql, tokens.admin, [
      { operationId: opId(), entity: "learners", kind: "delete", key: "lrn_b", baseVersion: 0, baseHash: null, data: null, dependsOn: [] },
    ]);
    assert.equal(stale.results[0].status, "conflict");
    assert.equal(stale.results[0].code, "VERSION_CONFLICT");
    assert.deepEqual(
      await sql.query("select status from learners where id = 'lrn_b'"),
      [{ status: "active" }],
    );
  } finally {
    await pg.close();
  }
});

test("status-change upserts: archive by admin/class teacher, restore super-admin only", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const archived = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_a",
        baseVersion: 1, baseHash: null, dependsOn: [],
        data: learnerData({ status: "archived" }),
      },
    ]);
    assert.equal(archived.results[0].status, "applied");
    assert.equal(archived.results[0].data?.status, "archived");

    // Admin and class teacher cannot restore; only the true super admin.
    for (const token of [tokens.admin, tokens.teacher]) {
      const denied = await push(sql, token, [
        {
          operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_a",
          baseVersion: 2, baseHash: null, dependsOn: [],
          data: learnerData({ status: "active" }),
        },
      ]);
      assert.equal(denied.results[0].status, "rejected");
      assert.equal(denied.results[0].code, "PERMISSION_DENIED");
    }
    const restored = await push(sql, tokens.sa, [
      {
        operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_a",
        baseVersion: 2, baseHash: null, dependsOn: [],
        data: learnerData({ status: "active" }),
      },
    ]);
    assert.equal(restored.results[0].status, "applied");
    assert.equal(restored.results[0].data?.status, "active");
    assert.deepEqual(
      await sql.query("select active from users where id = 'usr_student'"),
      [{ active: true }],
    );

    // Invalid status and create-archived are validation failures.
    const invalid = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_a",
        baseVersion: 3, baseHash: null, dependsOn: [],
        data: learnerData({ status: "deleted" }),
      },
    ]);
    assert.equal(invalid.results[0].code, "VALIDATION_FAILED");
    const createArchived = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_new",
        baseVersion: 0, baseHash: null, dependsOn: [],
        data: learnerData({ id: "lrn_new", fullName: "NEW ONE", admissionNumber: "ADM-NEW", status: "archived" }),
      },
    ]);
    assert.equal(createArchived.results[0].code, "VALIDATION_FAILED");
  } finally {
    await pg.close();
  }
});

test("guardian contacts push mirrors web contact policy with scoped capture", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    // Class teacher creates a contact for their learner.
    const created = await push(sql, tokens.teacher, [
      {
        operationId: opId(), entity: "guardian_contacts", kind: "upsert", key: "gct_new",
        baseVersion: 0, baseHash: null, dependsOn: [], data: contactData(),
      },
    ]);
    assert.equal(created.results[0].status, "applied");
    assert.equal(created.results[0].data?.name, "Guardian New");
    const log = await sql.query<{ grade_id: string; stream_id: string; learner_id: string; audience: string }>(
      "select grade_id, stream_id, learner_id, audience from native_sync_change_log where entity_type = 'guardian_contacts' and entity_key = 'gct_new'",
    );
    assert.deepEqual(log, [
      { grade_id: "grd_1", stream_id: "str_1", learner_id: "lrn_a", audience: "staff" },
    ]);

    // Subject teacher of another stream, and the parent, cannot write contacts.
    for (const token of [tokens.teacher2, tokens.parent]) {
      const denied = await push(sql, token, [
        {
          operationId: opId(), entity: "guardian_contacts", kind: "upsert", key: "gct_denied",
          baseVersion: 0, baseHash: null, dependsOn: [],
          data: contactData({ id: "gct_denied" }),
        },
      ]);
      assert.equal(denied.results[0].status, "rejected");
      assert.equal(denied.results[0].code, "PERMISSION_DENIED");
      assert.equal(denied.results[0].serverData, undefined);
    }

    // Contact cannot move between learners; invalid channel rejected.
    const moved = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "guardian_contacts", kind: "upsert", key: "gct_a",
        baseVersion: 1, baseHash: null, dependsOn: [],
        data: contactData({ id: "gct_a", learnerId: "lrn_b", name: "Guardian A" }),
      },
    ]);
    assert.equal(moved.results[0].code, "VALIDATION_FAILED");
    const badChannel = await push(sql, tokens.teacher, [
      {
        operationId: opId(), entity: "guardian_contacts", kind: "upsert", key: "gct_bad",
        baseVersion: 0, baseHash: null, dependsOn: [],
        data: contactData({ id: "gct_bad", preferredChannel: "sms" }),
      },
    ]);
    assert.equal(badChannel.results[0].code, "VALIDATION_FAILED");

    // Admin updates, class teacher deletes; tombstone keeps stream scope.
    const updated = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "guardian_contacts", kind: "upsert", key: "gct_a",
        baseVersion: 1, baseHash: null, dependsOn: [],
        data: contactData({ id: "gct_a", name: "Guardian A", phone: "0700000099" }),
      },
    ]);
    assert.equal(updated.results[0].status, "applied");
    const deleted = await push(sql, tokens.teacher, [
      {
        operationId: opId(), entity: "guardian_contacts", kind: "delete", key: "gct_a",
        baseVersion: 2, baseHash: null, data: null, dependsOn: [],
      },
    ]);
    assert.equal(deleted.results[0].status, "applied");
    assert.deepEqual(await sql.query("select id from guardian_contacts where id = 'gct_a'"), []);
    const tombstone = await sql.query<{ operation: string; stream_id: string }>(
      "select operation, stream_id from native_sync_change_log where entity_type = 'guardian_contacts' and entity_key = 'gct_a' order by seq desc limit 1",
    );
    assert.deepEqual(tombstone, [{ operation: "delete", stream_id: "str_1" }]);
    const audits = await sql.query<{ action: string }>(
      "select action from school_audit_log where action like 'guardian_contact%' order by created_at, action",
    );
    assert.ok(audits.some((row) => row.action === "guardian_contact_saved"));
    assert.ok(audits.some((row) => row.action === "guardian_contact_deleted"));
  } finally {
    await pg.close();
  }
});

test("guardian contacts bootstrap/pull scope: class teacher stream only, never parent", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const bootstrapKeys = async (token: string) => {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 50; page += 1) {
        const result = await nativeBootstrap(
          sql, token, { cursor, pageSize: 100 }, { env: ENV_ON },
        );
        for (const row of result.rows) {
          if (row.entity === "guardian_contacts") keys.push(row.key);
        }
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      return keys.sort();
    };
    assert.deepEqual(await bootstrapKeys(tokens.teacher), ["gct_a"]);
    assert.deepEqual(await bootstrapKeys(tokens.teacher2), []);
    assert.deepEqual(await bootstrapKeys(tokens.admin), ["gct_a", "gct_b"]);
    assert.deepEqual(await bootstrapKeys(tokens.parent), []);

    const teacherPull = await nativePull(sql, tokens.teacher, { sinceSeq: 0 }, { env: ENV_ON });
    assert.deepEqual(
      teacherPull.changes.filter((c) => c.entity === "guardian_contacts").map((c) => c.key),
      ["gct_a"],
    );
    const parentPull = await nativePull(sql, tokens.parent, { sinceSeq: 0 }, { env: ENV_ON });
    assert.deepEqual(
      parentPull.changes.filter((c) => c.entity === "guardian_contacts"),
      [],
    );
  } finally {
    await pg.close();
  }
});

test("confirmNotDuplicate transmission and assigned admission number in push response", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const duplicate = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_dup",
        baseVersion: 0, baseHash: null, dependsOn: [],
        data: learnerData({ id: "lrn_dup", roll: 9, admissionNumber: null }),
      },
    ]);
    assert.equal(duplicate.results[0].status, "conflict");
    assert.equal(duplicate.results[0].code, "POSSIBLE_DUPLICATE_LEARNER");

    // Same learner, new operation id, explicit confirmation: applies and
    // the server-assigned admission number returns in both places.
    const confirmed = await push(sql, tokens.admin, [
      {
        operationId: opId(), entity: "learners", kind: "upsert", key: "lrn_dup",
        baseVersion: 0, baseHash: null, dependsOn: [], confirmNotDuplicate: true,
        data: learnerData({ id: "lrn_dup", roll: 9, admissionNumber: null }),
      },
    ]);
    assert.equal(confirmed.results[0].status, "applied");
    const assigned = confirmed.results[0].assigned?.admissionNumber;
    assert.equal(typeof assigned, "string");
    assert.equal(confirmed.results[0].data?.admissionNumber, assigned);
    const stored = await sql.query<{ admission_number: string }>(
      "select admission_number from learners where id = 'lrn_dup'",
    );
    assert.equal(stored[0].admission_number, assigned);
  } finally {
    await pg.close();
  }
});
