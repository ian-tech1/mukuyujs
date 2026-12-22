import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import {
  SYNC_REGISTRY,
  appendChange,
  canonicalJson,
  getSyncEntity,
} from "../school/sync-registry.ts";
import { captureRowAfterWrite } from "../school/domain/capture.ts";
import { nativeLogin } from "./auth.ts";
import { nativeBootstrap } from "./bootstrap.ts";
import { seedNativeSyncRowState } from "./maintenance.ts";
import { nativePull } from "./pull.ts";
import { nativePush } from "./push.ts";

/**
 * Mukuyu P0 server tranche (registry v4) on embedded PGlite
 * (DATABASE_URL unset, synthetic records only):
 * - per-version field projection on bootstrap + pull, hash over the
 *   projected row (21 school_profile fields + term_dates
 *   catNote/greeting are v3-only);
 * - term_notes / subject_remarks pushable with web-mirrored
 *   permissions, null -> "", field_merge conflicts;
 * - attendance year/term derivation/rescue + mismatch rejection;
 * - registry v4 term_assessments + learner_year_placements read-only
 *   capture/seed/scope; pathway_scores stays v3.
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
  SESSION_SECRET: "p0-server-test-fixture-secret",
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
    create table mark_audit_log (
      id text primary key, actor_id text, actor_name text not null default '',
      actor_role text not null default '', action text not null, source text not null default 'manual',
      learner_id text not null, learner_name text not null default '', subject_id text not null,
      subject_name text not null default '', exam_id text not null, year_id text not null,
      term_id text not null, old_score int, new_score int, reason text not null default '',
      created_at timestamptz not null default now());
    ${ddl.join("\n")}
    alter table daily_attendance add column id text;
    alter table daily_attendance add column recorded_by text;
    alter table daily_attendance add column updated_at timestamptz not null default now();
    alter table marks add column updated_by text;
    alter table marks add column updated_at timestamptz;
    alter table learners add column public_code text not null default '';
    alter table term_assessments add column id text;
    -- Real-schema uniqueness the push ON CONFLICT clauses rely on.
    create unique index learner_term_notes_key on learner_term_notes (learner_id, year_id, term_id);
    create unique index subject_remarks_key on subject_remarks (learner_id, subject_id, year_id, term_id);
    create unique index daily_attendance_key on daily_attendance (learner_id, attendance_date);
    create unique index marks_key on marks (learner_id, subject_id, exam_id, year_id, term_id);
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
      fields.map((f) => (f.type === "json" ? JSON.stringify(data[f.name]) : data[f.name])),
    );
  };

  const users: [string, string, string, string | null][] = [
    ["usr_sa", "sa@example.test", "super_admin", null],
    ["usr_teacher", "teacher@example.test", "teacher", null],
    ["usr_teacher2", "teacher2@example.test", "teacher", null],
    ["usr_parent", "parent@example.test", "parent", null],
  ];
  for (const [id, email, role, learnerId] of users) {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, learner_id, initials)
       values ($1, $2, $3, $4, $5, $6, 'T')`,
      [id, email, hashPassword("correct-test-password"), `Test ${role}`, role, learnerId],
    );
  }
  await sql.query("insert into parent_links values ('usr_parent','lrn_a')");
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
  await insert("exams", { id: "exm_1", name: "CAT", code: "CAT", sort: 1 });
  await insert("academic_years", { id: "yr_1", name: "2026", sort: 1 });
  await insert("terms", { id: "trm_1", name: "Term 1", sort: 1 });
  await insert("terms", { id: "trm_2", name: "Term 2", sort: 2 });
  await insert("learners", {
    id: "lrn_a", roll: 1, fullName: "Learner A", gender: "F", gradeId: "grd_1",
    streamId: "str_1", status: "active", admissionNumber: "ADM-A", cohortYear: "yr_1",
  });
  await insert("learners", {
    id: "lrn_b", roll: 2, fullName: "Learner B", gender: "M", gradeId: "grd_2",
    streamId: "str_2", status: "active", admissionNumber: "ADM-B", cohortYear: "yr_1",
  });
  await insert("school_profile", {
    id: 1, name: "Test School", activeYearId: "yr_1", activeTermId: "trm_1",
    logoData: "data:image/png;base64,LOGO", showQr: true, greeting: "Hello",
    requirements: "Calculator", homeNote: "Note", term1Color: "#111111",
  });
  await insert("term_dates", {
    yearId: "yr_1", termId: "trm_1", closingDate: "2026-03-31", openingDate: "",
    reportTitle: "Report", requirements: "Calculator",
    catNote: "CAT note", greeting: "Happy holiday",
  });
  await insert("term_dates", {
    yearId: "yr_1", termId: "trm_2", closingDate: "2026-07-31", openingDate: "",
    reportTitle: "Report", requirements: "", catNote: "", greeting: "",
  });
  await insert("term_assessments", {
    yearId: "yr_1", termId: "trm_1", examId: "exm_1", active: true,
  });
  await insert("learner_year_placements", {
    learnerId: "lrn_a", yearId: "yr_1", gradeId: "grd_1", streamId: "str_1",
  });
  await insert("learner_year_placements", {
    learnerId: "lrn_b", yearId: "yr_1", gradeId: "grd_2", streamId: "str_2",
  });
  await insert("pathway_scores", {
    learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
    artsSports: 41.5, socialSciences: null, stem: 62.25,
  });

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
    teacher: await login("teacher@example.test", "install-te01"),
    teacher2: await login("teacher2@example.test", "install-te02"),
    parent: await login("parent@example.test", "install-pa01"),
  };
  return { pg, sql, insert, tokens };
}

let opCounter = 0;
function op(
  entity: string,
  key: string,
  data: Record<string, unknown> | null,
  overrides: Record<string, unknown> = {},
) {
  opCounter += 1;
  return {
    operationId: `op_p0_${String(opCounter).padStart(4, "0")}`,
    entity,
    kind: data === null ? "delete" : "upsert",
    key,
    baseVersion: 0,
    baseHash: null,
    dependsOn: [],
    clientCreatedAt: "2026-12-22T00:00:00.000Z",
    data,
    ...overrides,
  };
}

async function push(sql: Sql, token: string, operations: unknown[]) {
  return nativePush(sql, token, { epoch: 1, operations }, { env: ENV_ON });
}

function projectedHash(data: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalJson(data)).digest("hex");
}

const V3_PROFILE_FIELDS = getSyncEntity("school_profile")
  .fields.filter((f) => (f.sinceRegistryVersion ?? 1) === 3)
  .map((f) => f.name);

test("bootstrap/pull project v3 fields out for v2 clients and hash the projected row", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    assert.equal(V3_PROFILE_FIELDS.length, 21);

    const v2 = await nativeBootstrap(
      sql, tokens.sa, { pageSize: 500, registryVersion: 2 }, { env: ENV_ON },
    );
    assert.equal(v2.complete, true);
    const profile2 = v2.rows.find((row) => row.entity === "school_profile");
    assert.ok(profile2);
    assert.equal(Object.keys(profile2.data).length, 34);
    for (const name of V3_PROFILE_FIELDS) {
      assert.equal(name in profile2.data, false, `v2 profile must not carry ${name}`);
    }
    assert.equal(profile2.hash, projectedHash(profile2.data));
    const termDates2 = v2.rows.find(
      (row) => row.entity === "term_dates" && row.key === "yr_1|trm_1",
    );
    assert.ok(termDates2);
    assert.deepEqual(Object.keys(termDates2.data).sort(), [
      "closingDate", "openingDate", "reportTitle", "requirements", "termId", "yearId",
    ]);
    assert.equal(termDates2.hash, projectedHash(termDates2.data));
    // v2 entity set unchanged: no pathway, no v4 entities.
    assert.equal(v2.counts.pathway_scores, undefined);
    assert.equal(v2.counts.term_assessments, undefined);
    assert.equal(v2.counts.learner_year_placements, undefined);

    const v4 = await nativeBootstrap(
      sql, tokens.sa, { pageSize: 500, registryVersion: 4 }, { env: ENV_ON },
    );
    const profile4 = v4.rows.find((row) => row.entity === "school_profile");
    assert.equal(Object.keys(profile4!.data).length, 55);
    assert.equal(profile4!.data.logoData, "data:image/png;base64,LOGO");
    assert.equal(profile4!.hash, projectedHash(profile4!.data));
    const termDates4 = v4.rows.find(
      (row) => row.entity === "term_dates" && row.key === "yr_1|trm_1",
    );
    assert.equal(termDates4!.data.catNote, "CAT note");
    assert.equal(termDates4!.data.greeting, "Happy holiday");
    assert.deepEqual(
      v4.rows.filter((r) => r.entity === "term_assessments").map((r) => r.key),
      ["yr_1|trm_1|exm_1"],
    );
    assert.deepEqual(
      v4.rows.filter((r) => r.entity === "learner_year_placements").map((r) => r.key).sort(),
      ["lrn_a|yr_1", "lrn_b|yr_1"],
    );
    assert.deepEqual(
      v4.rows.filter((r) => r.entity === "pathway_scores").map((r) => r.key),
      ["lrn_a|yr_1|trm_1"],
    );

    // v3 client: full profile/term_dates + pathway, but no v4 entities.
    const v3 = await nativeBootstrap(
      sql, tokens.sa, { pageSize: 500, registryVersion: 3 }, { env: ENV_ON },
    );
    assert.equal(v3.counts.term_assessments, undefined);
    assert.equal(v3.counts.learner_year_placements, undefined);
    assert.equal(
      Object.keys(v3.rows.find((r) => r.entity === "school_profile")!.data).length,
      55,
    );

    // Pull: a captured full-row change projects per client version.
    const fullProfile = Object.fromEntries(
      getSyncEntity("school_profile").fields.map((f) => [
        f.name,
        profile4!.data[f.name] ?? null,
      ]),
    );
    await appendChange(
      sql,
      {
        entity: "school_profile", operation: "upsert",
        data: { ...fullProfile, name: "Renamed School" },
        actorId: "usr_sa", origin: "web",
      },
      { env: ENV_ON },
    );
    await appendChange(
      sql,
      {
        entity: "term_dates", operation: "upsert",
        data: { ...termDates4!.data, catNote: "New CAT note" },
        actorId: "usr_sa", origin: "web",
      },
      { env: ENV_ON },
    );
    const pull2 = await nativePull(
      sql, tokens.sa, { sinceSeq: 0, epoch: 1, registryVersion: 2 }, { env: ENV_ON },
    );
    const pulledProfile2 = pull2.changes.find((c) => c.entity === "school_profile");
    assert.ok(pulledProfile2?.data);
    assert.equal(pulledProfile2.data.name, "Renamed School");
    assert.equal(Object.keys(pulledProfile2.data).length, 34);
    assert.equal(pulledProfile2.hash, projectedHash(pulledProfile2.data));
    const pulledDates2 = pull2.changes.find((c) => c.entity === "term_dates");
    assert.equal("catNote" in (pulledDates2!.data ?? {}), false);
    assert.equal(pulledDates2!.hash, projectedHash(pulledDates2!.data!));

    const pull4 = await nativePull(
      sql, tokens.sa, { sinceSeq: 0, epoch: 1, registryVersion: 4 }, { env: ENV_ON },
    );
    const pulledProfile4 = pull4.changes.find((c) => c.entity === "school_profile");
    assert.equal(Object.keys(pulledProfile4!.data!).length, 55);
    assert.equal(pulledProfile4!.hash, projectedHash(pulledProfile4!.data!));
    const pulledDates4 = pull4.changes.find((c) => c.entity === "term_dates");
    assert.equal(pulledDates4!.data!.catNote, "New CAT note");
  } finally {
    await pg.close();
  }
});

test("registry v4 entities: seed, capture, scope, read-only push", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const seeded = await seedNativeSyncRowState(sql, {
      env: ENV_ON,
      entities: ["term_assessments", "learner_year_placements"],
    });
    assert.equal(seeded.seeded.term_assessments, 1);
    assert.equal(seeded.seeded.learner_year_placements, 2);
    const placementState = await sql.query<{
      grade_id: string; stream_id: string; learner_id: string;
    }>(
      `select grade_id, stream_id, learner_id from native_sync_row_state
        where entity_type = 'learner_year_placements' and entity_key = 'lrn_a|yr_1'`,
    );
    assert.deepEqual(
      [placementState[0].learner_id, placementState[0].grade_id, placementState[0].stream_id],
      ["lrn_a", "grd_1", "str_1"],
    );

    // Capture wiring shape: a web write + captureRowAfterWrite lands in
    // the change log with scope columns (api.ts calls this in-tx).
    await sql.query(
      "update term_assessments set active = false where year_id = 'yr_1' and term_id = 'trm_1' and exam_id = 'exm_1'",
    );
    await captureRowAfterWrite(
      sql, true, "term_assessments", ["yr_1", "trm_1", "exm_1"],
      { actorId: "usr_sa", origin: "web" },
    );
    const log = await sql.query<{ payload: Record<string, unknown> }>(
      "select payload from native_sync_change_log where entity_type = 'term_assessments'",
    );
    assert.equal(log.length, 1);
    assert.equal(log[0].payload.active, false);

    // Scope: class teacher sees own-stream placements; parent sees the
    // linked child's; term_assessments is structure for both.
    const teacher = await nativeBootstrap(
      sql, tokens.teacher, { pageSize: 500, registryVersion: 4 }, { env: ENV_ON },
    );
    assert.deepEqual(
      teacher.rows.filter((r) => r.entity === "learner_year_placements").map((r) => r.key),
      ["lrn_a|yr_1"],
    );
    assert.deepEqual(
      teacher.rows.filter((r) => r.entity === "term_assessments").map((r) => r.key),
      ["yr_1|trm_1|exm_1"],
    );
    const parent = await nativeBootstrap(
      sql, tokens.parent, { pageSize: 500, registryVersion: 4 }, { env: ENV_ON },
    );
    assert.deepEqual(
      parent.rows.filter((r) => r.entity === "learner_year_placements").map((r) => r.key),
      ["lrn_a|yr_1"],
    );

    // Devices never write either entity.
    const rejected = await push(sql, tokens.sa, [
      op("term_assessments", "yr_1|trm_1|exm_1", {
        yearId: "yr_1", termId: "trm_1", examId: "exm_1", active: true,
      }),
      op("learner_year_placements", "lrn_a|yr_1", {
        learnerId: "lrn_a", yearId: "yr_1", gradeId: "grd_2", streamId: "str_2",
      }),
      op("pathway_scores", "lrn_a|yr_1|trm_1", {
        learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
        artsSports: 1, socialSciences: 2, stem: 3,
      }),
    ]);
    assert.deepEqual(
      rejected.results.map((r) => [r.status, r.code]),
      [
        ["rejected", "READ_ONLY_OFFLINE_ENTITY"],
        ["rejected", "READ_ONLY_OFFLINE_ENTITY"],
        ["rejected", "ENTITY_NOT_SYNCABLE"],
      ],
    );
  } finally {
    await pg.close();
  }
});

test("term_notes/subject_remarks push: apply, null->'', permissions, field merge", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    // Class teacher applies a term note; null conduct/comment -> "".
    const noteOp = op("term_notes", "lrn_a|yr_1|trm_1", {
      learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
      daysPresent: 10, daysExpected: 12, conduct: null, comment: null,
    });
    const applied = await push(sql, tokens.teacher, [noteOp]);
    assert.equal(applied.results[0].status, "applied");
    assert.equal(applied.results[0].version, 1);
    assert.equal(applied.results[0].data?.conduct, "");
    assert.equal(applied.results[0].data?.comment, "");
    const stored = await sql.query<{ conduct: string; comment: string }>(
      "select conduct, comment from learner_term_notes where learner_id = 'lrn_a'",
    );
    assert.deepEqual([stored[0].conduct, stored[0].comment], ["", ""]);
    // Change-log scope columns come from the learner row.
    const noteLog = await sql.query<{ grade_id: string; stream_id: string }>(
      "select grade_id, stream_id from native_sync_change_log where entity_type = 'term_notes'",
    );
    assert.deepEqual([noteLog[0].grade_id, noteLog[0].stream_id], ["grd_1", "str_1"]);

    // Duplicate replay is exactly-once.
    const replay = await push(sql, tokens.teacher, [noteOp]);
    assert.equal(replay.results[0].status, "duplicate");
    assert.equal(replay.results[0].originalStatus, "applied");

    // Permissions: other-stream teacher and parent are denied.
    const denied = await push(sql, tokens.teacher2, [
      op("term_notes", "lrn_a|yr_1|trm_1", {
        learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
        daysPresent: 1, daysExpected: 12, conduct: "X", comment: "Y",
      }, { baseVersion: 1 }),
    ]);
    assert.equal(denied.results[0].code, "PERMISSION_DENIED");
    const parentDenied = await push(sql, tokens.parent, [
      op("subject_remarks", "lrn_a|sub_1|yr_1|trm_1", {
        learnerId: "lrn_a", subjectId: "sub_1", yearId: "yr_1", termId: "trm_1",
        remark: "Parent remark",
      }),
    ]);
    assert.equal(parentDenied.results[0].code, "PERMISSION_DENIED");

    // Validation: present > expected; remark too long.
    const badDays = await push(sql, tokens.teacher, [
      op("term_notes", "lrn_a|yr_1|trm_2", {
        learnerId: "lrn_a", yearId: "yr_1", termId: "trm_2",
        daysPresent: 13, daysExpected: 12, conduct: "", comment: "",
      }),
    ]);
    assert.equal(badDays.results[0].code, "VALIDATION_FAILED");
    const longRemark = await push(sql, tokens.teacher, [
      op("subject_remarks", "lrn_a|sub_1|yr_1|trm_1", {
        learnerId: "lrn_a", subjectId: "sub_1", yearId: "yr_1", termId: "trm_1",
        remark: "x".repeat(601),
      }),
    ]);
    assert.equal(longRemark.results[0].code, "VALIDATION_FAILED");

    // Subject remark applies with null -> ""; subject teacher scope.
    const remark = await push(sql, tokens.teacher, [
      op("subject_remarks", "lrn_a|sub_1|yr_1|trm_1", {
        learnerId: "lrn_a", subjectId: "sub_1", yearId: "yr_1", termId: "trm_1",
        remark: null,
      }),
    ]);
    assert.equal(remark.results[0].status, "applied");
    assert.equal(remark.results[0].data?.remark, "");
    const remarkDenied = await push(sql, tokens.teacher2, [
      op("subject_remarks", "lrn_a|sub_1|yr_1|trm_1", {
        learnerId: "lrn_a", subjectId: "sub_1", yearId: "yr_1", termId: "trm_1",
        remark: "Wrong teacher",
      }, { baseVersion: 1 }),
    ]);
    assert.equal(remarkDenied.results[0].code, "PERMISSION_DENIED");

    // Field merge: web edits conduct (v2); device on base v1 edits only
    // comment -> disjoint merge keeps both.
    await sql.query(
      "update learner_term_notes set conduct = 'Excellent' where learner_id = 'lrn_a'",
    );
    await appendChange(
      sql,
      {
        entity: "term_notes", operation: "upsert",
        data: {
          learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
          daysPresent: 10, daysExpected: 12, conduct: "Excellent", comment: "",
        },
        actorId: "usr_sa", origin: "web",
      },
      { env: ENV_ON },
    );
    const merged = await push(sql, tokens.teacher, [
      op("term_notes", "lrn_a|yr_1|trm_1", {
        learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
        daysPresent: 10, daysExpected: 12, conduct: "", comment: "Great progress",
      }, { baseVersion: 1 }),
    ]);
    assert.equal(merged.results[0].status, "applied");
    assert.equal(merged.results[0].data?.conduct, "Excellent");
    assert.equal(merged.results[0].data?.comment, "Great progress");

    // Same-field divergence conflicts, never last-writer-wins.
    const mergedVersion = merged.results[0].version!;
    await sql.query(
      "update learner_term_notes set comment = 'Web comment' where learner_id = 'lrn_a'",
    );
    await appendChange(
      sql,
      {
        entity: "term_notes", operation: "upsert",
        data: {
          learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
          daysPresent: 10, daysExpected: 12,
          conduct: "Excellent", comment: "Web comment",
        },
        actorId: "usr_sa", origin: "web",
      },
      { env: ENV_ON },
    );
    const conflicted = await push(sql, tokens.teacher, [
      op("term_notes", "lrn_a|yr_1|trm_1", {
        learnerId: "lrn_a", yearId: "yr_1", termId: "trm_1",
        daysPresent: 10, daysExpected: 12,
        conduct: "Excellent", comment: "Device comment",
      }, { baseVersion: mergedVersion }),
    ]);
    assert.equal(conflicted.results[0].status, "conflict");
    assert.equal(conflicted.results[0].code, "VERSION_CONFLICT");
    assert.equal(conflicted.results[0].serverData?.comment, "Web comment");
    const after = await sql.query<{ comment: string }>(
      "select comment from learner_term_notes where learner_id = 'lrn_a'",
    );
    assert.equal(after[0].comment, "Web comment");
  } finally {
    await pg.close();
  }
});

test("attendance year/term derivation, rescue, and mismatch rejection", async () => {
  const { pg, sql, tokens } = await setup();
  try {
    const attendance = (date: string, extra: Record<string, unknown>) =>
      op("daily_attendance", `lrn_a|${date}`, {
        learnerId: "lrn_a", attendanceDate: date, status: "present", note: "",
        ...extra,
      });

    // Missing year/term (queued by an older install): derived from the
    // active profile period.
    const rescued = await push(sql, tokens.teacher, [attendance("2026-02-02", {})]);
    assert.equal(rescued.results[0].status, "applied");
    assert.equal(rescued.results[0].data?.yearId, "yr_1");
    assert.equal(rescued.results[0].data?.termId, "trm_1");

    // Null year/term derive the same way.
    const nullPeriod = await push(sql, tokens.teacher, [
      attendance("2026-02-03", { yearId: null, termId: null }),
    ]);
    assert.equal(nullPeriod.results[0].status, "applied");
    assert.equal(nullPeriod.results[0].data?.termId, "trm_1");

    // Supplied period inconsistent with the date's term: rejected.
    const mismatch = await push(sql, tokens.teacher, [
      attendance("2026-02-04", { yearId: "yr_1", termId: "trm_2" }),
    ]);
    assert.equal(mismatch.results[0].status, "rejected");
    assert.equal(mismatch.results[0].code, "VALIDATION_FAILED");
    assert.deepEqual(
      await sql.query(
        "select * from daily_attendance where attendance_date = '2026-02-04'",
      ),
      [],
    );

    // Supplied period matching the date's term applies.
    const matching = await push(sql, tokens.teacher, [
      attendance("2026-05-04", { yearId: "yr_1", termId: "trm_2" }),
    ]);
    assert.equal(matching.results[0].status, "applied");
    assert.equal(matching.results[0].data?.termId, "trm_2");

    // No active period: derive from term_dates containing the date.
    await sql.query(
      "update school_profile set active_year_id = '', active_term_id = '' where id = 1",
    );
    const fromTermDates = await push(sql, tokens.teacher, [attendance("2026-05-05", {})]);
    assert.equal(fromTermDates.results[0].status, "applied");
    assert.equal(fromTermDates.results[0].data?.yearId, "yr_1");
    assert.equal(fromTermDates.results[0].data?.termId, "trm_2");
  } finally {
    await pg.close();
  }
});
