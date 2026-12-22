import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../../db.ts";
import {
  captureRowAfterWrite,
  captureRowsAfterWrite,
  captureSnapshottedRows,
  snapshotSyncRows,
  withExistingTransactionCapture,
  withSyncCapture,
} from "./capture.ts";

/**
 * Remaining-entity web capture (structure/settings/notes/remarks/staff)
 * on embedded PGlite, exercising the same helper patterns the api.ts
 * handlers now use. The grep guard in sync-registry.test.ts proves every
 * handler write sits inside a capture span; these tests prove the
 * captured payloads/tombstones are correct and flag-off is a no-op.
 * All records are fake fixtures.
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
const ENV_KILL = { NATIVE_SYNC_ENABLED: "false" };
const CTX = { actorId: "usr_admin_test", origin: "web" as const };

async function setup(syncEnabled = true) {
  const pg = new PGlite();
  await pg.exec(`
    create table subjects (id text primary key, name text, short_name text, sort int);
    create table exams (id text primary key, name text, code text, sort int);
    create table streams (id text primary key, grade_id text, name text, class_teacher_label text, sort int);
    create table grading_bands (min_score numeric primary key, code text, points numeric,
      subject_remark text, head_remark text, class_remark text);
    create table school_profile (id int primary key, name text, po_box text, mission text, vision text, motto text, head_teacher text, dos text, location text, contact text, email text, academic_year text, term_name text, report_title text, closing_date text, resumption_date text, cat_note text, active_year_id text, active_term_id text, show_remarks boolean, show_positions boolean, requirements text, greeting text, home_note text, public_base_url text, logo_data text, show_qr boolean, show_chart boolean, report_exam_count numeric, show_teacher_initials boolean, show_subject_teacher_initials boolean, show_subject_rank boolean, show_mark_levels boolean, show_mark_points boolean, show_subject_spotlight boolean, show_previous_term boolean, show_attendance boolean, show_custom_remarks boolean, color_t1 text, color_t2 text, color_t3 text, report_marks_color text, report_total_marks_color text, report_points_color text, report_levels_color text, report_position_color text, report_cat_position_color text, underline_cat_positions boolean, cat_position_line_style text, report_level_colors jsonb, report_primary_domain text, report_backup_domain text, show_report_links_on_card boolean, show_report_primary_link boolean, show_report_backup_link boolean);
    insert into school_profile (id, name, show_remarks, show_positions, logo_data)
      values (1, 'Test School', true, true, 'data:image/png;base64,SECRETLOGO');
    create table term_dates (year_id text, term_id text, closing_date text, opening_date text,
      report_title text, requirements text, cat_note text, greeting text,
      primary key (year_id, term_id));
    -- Learner row for term_notes/subject_remarks pull-scope columns.
    create table learners (id text primary key, grade_id text, stream_id text);
    insert into learners (id, grade_id, stream_id) values ('lrn_1', 'grd_1', 'str_1');
    create table learner_term_notes (learner_id text, year_id text, term_id text,
      days_present int, days_expected int, conduct text, comment text,
      primary key (learner_id, year_id, term_id));
    create table subject_remarks (learner_id text, subject_id text, year_id text, term_id text,
      remark text, primary key (learner_id, subject_id, year_id, term_id));
    create table mark_controls (year_id text, term_id text, exam_id text,
      entry_allowed boolean, edit_allowed boolean, reason text, deadline_at timestamptz,
      admins_can_enter boolean, subject_teachers_can_enter boolean,
      class_teachers_can_enter boolean, class_teachers_all_subjects boolean,
      admins_can_view_marks boolean, subject_teachers_can_view_marks boolean,
      class_teachers_can_view_marks boolean, admins_can_edit_locked boolean,
      subject_teachers_can_edit_locked boolean, class_teachers_can_edit_locked boolean,
      primary key (year_id, term_id, exam_id));
    create table users (id text primary key, email text, password_hash text, full_name text,
      role text, initials text, active boolean, is_deputy boolean, learner_id text);
    create table assignments (id text primary key, user_id text, kind text,
      grade_id text, stream_id text, subject_id text);
    create table role_access_policy (id int primary key, policy_json jsonb);
    create table admission_number_settings (id int primary key, prefix text,
      include_year boolean, number_digits int);
    create table academic_years (id text primary key, name text, sort int);
    create table native_sync_settings (id smallint primary key, sync_enabled boolean not null default false);
    insert into native_sync_settings (id, sync_enabled) values (1, ${syncEnabled});
    create table native_sync_state (id smallint primary key, epoch bigint not null default 1,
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
  `);
  return { pg, sql: pgliteSql(pg) };
}

async function log(sql: Sql) {
  return sql.query<{
    entity_type: string;
    entity_key: string;
    operation: string;
    payload: Record<string, unknown> | null;
    owner_user_id: string | null;
    learner_id: string | null;
    audience: string | null;
  }>(
    `select entity_type, entity_key, operation, payload, owner_user_id, learner_id, audience
       from native_sync_change_log order by seq`,
  );
}

test("structure/settings/notes/remarks/staff writes capture allow-listed payloads", async () => {
  const { pg, sql } = await setup();
  try {
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into subjects (id, name, short_name, sort) values ('sub_1', 'MATHEMATICS', 'MATH', 1)`;
      await captureRowAfterWrite(tx, capture, "subjects", ["sub_1"], CTX);
      await tx`insert into exams (id, name, code, sort) values ('exm_1', 'CAT 1', 'cat1', 1)`;
      await captureRowAfterWrite(tx, capture, "exams", ["exm_1"], CTX);
      await tx`insert into streams (id, grade_id, name, class_teacher_label, sort)
               values ('str_1', 'grd_1', 'EAST', '', 1)`;
      await captureRowAfterWrite(tx, capture, "streams", ["str_1"], CTX);
      await tx`update school_profile set name = 'Renamed Test School' where id = 1`;
      await captureRowAfterWrite(tx, capture, "school_profile", [1], CTX);
      await tx`insert into term_dates (year_id, term_id, closing_date, opening_date, report_title, requirements)
               values ('yr_1', 'trm_1', '2026-12-01', '2027-01-05', 'Report', '')`;
      await captureRowAfterWrite(tx, capture, "term_dates", ["yr_1", "trm_1"], CTX);
      await tx`insert into learner_term_notes (learner_id, year_id, term_id, days_present, days_expected, conduct, comment)
               values ('lrn_1', 'yr_1', 'trm_1', 60, 65, 'Good', 'Keep it up')`;
      await captureRowAfterWrite(tx, capture, "term_notes", ["lrn_1", "yr_1", "trm_1"], CTX);
      await tx`insert into subject_remarks (learner_id, subject_id, year_id, term_id, remark)
               values ('lrn_1', 'sub_1', 'yr_1', 'trm_1', 'Strong')`;
      await captureRowAfterWrite(tx, capture, "subject_remarks", ["lrn_1", "sub_1", "yr_1", "trm_1"], CTX);
      await tx`insert into mark_controls (year_id, term_id, exam_id, entry_allowed, edit_allowed, reason,
                 admins_can_enter, subject_teachers_can_enter, class_teachers_can_enter,
                 class_teachers_all_subjects, admins_can_view_marks, subject_teachers_can_view_marks,
                 class_teachers_can_view_marks, admins_can_edit_locked, subject_teachers_can_edit_locked,
                 class_teachers_can_edit_locked)
               values ('yr_1', 'trm_1', 'exm_1', false, false, 'Locked', true, true, true, true,
                       true, true, true, false, false, false)`;
      await captureRowAfterWrite(tx, capture, "mark_controls", ["yr_1", "trm_1", "exm_1"], CTX);
      await tx`insert into users (id, email, password_hash, full_name, role, initials, active, is_deputy)
               values ('usr_teacher1', 't@example.test', 'salt:hash', 'Test Teacher', 'teacher', 'TT', true, false)`;
      await captureRowAfterWrite(tx, capture, "staff_directory", ["usr_teacher1"], CTX);
      await tx`insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id)
               values ('asg_1', 'usr_teacher1', 'subject_teacher', 'grd_1', 'str_1', 'sub_1')`;
      await captureRowAfterWrite(tx, capture, "assignments", ["asg_1"], CTX);
      await tx`insert into role_access_policy (id, policy_json) values (1, '{"reports":"view"}'::jsonb)`;
      await captureRowAfterWrite(tx, capture, "role_access_policy", [1], CTX);
      await tx`insert into admission_number_settings (id, prefix, include_year, number_digits)
               values (1, 'MJS', true, 4)`;
      await captureRowAfterWrite(tx, capture, "admission_number_settings", [1], CTX);
      await tx`insert into academic_years (id, name, sort) values ('yr_1', '2026', 2026)`;
      await captureRowAfterWrite(tx, capture, "academic_years", ["yr_1"], CTX);
    }, ENV_ON);

    const rows = await log(sql);
    assert.deepEqual(rows.map((row) => row.entity_type), [
      "subjects", "exams", "streams", "school_profile", "term_dates",
      "term_notes", "subject_remarks", "mark_controls", "staff_directory",
      "assignments", "role_access_policy", "admission_number_settings",
      "academic_years",
    ]);
    const profile = rows.find((row) => row.entity_type === "school_profile");
    assert.equal(profile?.payload?.name, "Renamed Test School");
    // Report-card parity: the logo data URL IS allow-listed now so
    // offline report cards carry the school logo (registry report fields).
    assert.equal(profile?.payload?.logoData, "data:image/png;base64,SECRETLOGO");
    const staff = rows.find((row) => row.entity_type === "staff_directory");
    assert.deepEqual(Object.keys(staff?.payload ?? {}).sort(),
      ["active", "fullName", "id", "initials", "isDeputy", "role"]);
    assert.equal(JSON.stringify(staff?.payload).includes("salt:hash"), false);
    assert.equal(staff?.audience, "staff");
    const assignment = rows.find((row) => row.entity_type === "assignments");
    assert.equal(assignment?.owner_user_id, "usr_teacher1");
    const note = rows.find((row) => row.entity_type === "term_notes");
    assert.equal(note?.learner_id, "lrn_1");
    assert.equal(note?.payload?.daysPresent, 60);
  } finally {
    await pg.close();
  }
});

test("band replacement tombstones removed bands; assignment delete keeps owner scope", async () => {
  const { pg, sql } = await setup();
  try {
    await sql.query(
      `insert into grading_bands (min_score, code, points, subject_remark, head_remark, class_remark)
       values (90, 'EE1', 8, '', '', ''), (50, 'ME1', 4, '', '', ''), (1, 'BE2', 1, '', '', '')`,
    );
    await sql.query(
      "insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id) values ('asg_1', 'usr_teacher1', 'class_teacher', 'grd_1', 'str_1', null)",
    );
    // Seed state first so unchanged bands do not re-log.
    await withSyncCapture(sql, async (tx, capture) => {
      await captureRowsAfterWrite(tx, capture, "grading_bands", [[90], [50], [1]], CTX);
    }, ENV_ON);
    const before = (await log(sql)).length;

    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "grading_bands", "true", []);
      await tx`delete from grading_bands`;
      await tx`insert into grading_bands (min_score, code, points, subject_remark, head_remark, class_remark)
               values (90, 'EE1', 8, '', '', ''), (60, 'ME2', 5, '', '', ''), (1, 'BE2', 1, '', '', '')`;
      await captureSnapshottedRows(tx, capture, "grading_bands", snapshots, CTX);
      await captureRowsAfterWrite(tx, capture, "grading_bands", [[90], [60], [1]], CTX);

      const assignmentSnapshots = await snapshotSyncRows(tx, capture, "assignments", "id = $1", ["asg_1"]);
      await tx`delete from assignments where id = 'asg_1'`;
      await captureSnapshottedRows(tx, capture, "assignments", assignmentSnapshots, CTX);
    }, ENV_ON);

    const rows = (await log(sql)).slice(before);
    assert.deepEqual(
      rows.map((row) => [row.entity_type, row.entity_key, row.operation]),
      [
        ["grading_bands", "50", "delete"],
        ["grading_bands", "60", "upsert"],
        ["assignments", "asg_1", "delete"],
      ],
    );
    assert.equal(rows[2].owner_user_id, "usr_teacher1",
      "tombstone scope survives the deleted assignment row");
    assert.equal(rows[2].payload, null);
  } finally {
    await pg.close();
  }
});

test("credential-only user writes are hash-unchanged no-ops once seeded", async () => {
  const { pg, sql } = await setup();
  try {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, initials, active, is_deputy)
       values ('usr_teacher1', 't@example.test', 'salt:old', 'Test Teacher', 'teacher', null, true, false)`,
    );
    await withSyncCapture(sql, async (tx, capture) => {
      await captureRowAfterWrite(tx, capture, "staff_directory", ["usr_teacher1"], CTX);
    }, ENV_ON);
    assert.equal((await log(sql)).length, 1);
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      assert.equal(capture, true);
      await tx`update users set password_hash = 'salt:new' where id = 'usr_teacher1'`;
      await captureRowAfterWrite(tx, capture, "staff_directory", ["usr_teacher1"], CTX,
        { deleteIfMissing: false });
    }, ENV_ON);
    assert.equal((await log(sql)).length, 1,
      "password change does not change the directory projection");
    // A directory-visible change in the same pattern does capture.
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      await tx`update users set active = false where id = 'usr_teacher1'`;
      await captureRowAfterWrite(tx, capture, "staff_directory", ["usr_teacher1"], CTX,
        { deleteIfMissing: false });
    }, ENV_ON);
    const rows = await log(sql);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].payload?.active, false);
  } finally {
    await pg.close();
  }
});

test("kill switch on: remaining-entity writes run unwrapped and capture nothing", async () => {
  const { pg, sql } = await setup(true);
  try {
    let sawTransaction = false;
    await withSyncCapture(sql, async (tx, capture) => {
      sawTransaction = tx !== sql;
      assert.equal(capture, false);
      await tx`insert into subjects (id, name, short_name, sort) values ('sub_1', 'MATHEMATICS', 'MATH', 1)`;
      await captureRowAfterWrite(tx, capture, "subjects", ["sub_1"], CTX);
    }, ENV_KILL);
    assert.equal(sawTransaction, false);
    assert.deepEqual(await log(sql), []);
    assert.equal((await sql.query("select id from subjects")).length, 1);
    // Existing-transaction variant still transacts (atomicity preserved)
    // but captures nothing while the kill switch is on.
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      assert.equal(capture, false);
      await tx`insert into exams (id, name, code, sort) values ('exm_1', 'CAT 1', 'cat1', 1)`;
      await captureRowAfterWrite(tx, capture, "exams", ["exm_1"], CTX);
    }, ENV_KILL);
    assert.deepEqual(await log(sql), []);
    assert.equal((await sql.query("select id from exams")).length, 1);
  } finally {
    await pg.close();
  }
});
