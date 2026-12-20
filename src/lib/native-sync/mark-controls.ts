import type { Sql } from "../db.ts";
import {
  captureRowAfterWrite,
  withSyncCapture,
} from "../school/domain/capture.ts";
import { nativeSyncRowHash } from "../school/sync-registry.ts";
import type { NativeSyncEnv } from "./auth.ts";

/**
 * Mark-entry settings (`mark_controls`) delivery guarantee.
 *
 * Online semantics (model.ts `markControlFor`, actor.ts
 * `resolveMarkControl`): a missing mark_controls row for a
 * (year, term, exam) means **everything is open** — entry and editing
 * allowed, every role may enter/view, no deadline. Rows only exist
 * where a super admin/deputy explicitly saved a control, so a school
 * that never locked marks has an empty table.
 *
 * The offline client must not treat "no row" as "settings not synced"
 * (that blocked Enter marks on a READY device). Two server guarantees
 * make the settings explicit instead of implicit:
 *
 * 1. `MARK_CONTROL_DEFAULT` — the exact online default — is advertised
 *    in login/enroll-session capabilities and on every bootstrap/pull
 *    response, so a client can apply it to any (year, term, exam)
 *    without a synced row.
 * 2. `ensureDefaultMarkControls` materialises a real default row for
 *    every academic_years × terms × exams combination that lacks one
 *    (migration 0066 does the same at deploy), and captures rows that
 *    have no row-state / drifted hash into the change log. It runs on
 *    bootstrap start and on every pull (before the high-water mark is
 *    read), so an already-READY device self-heals through ordinary
 *    delta pull on its next sync — no rebootstrap, no admin action.
 *    `mark_controls` is structure-scoped (scope.ts), so the rows reach
 *    every authorised role, including parent/student replicas.
 *
 * The check is one small cross-join count plus a hash compare over the
 * (tiny) controls table; the write transaction runs only when a row is
 * actually missing or uncaptured. Failures are logged and swallowed:
 * the explicit default in the payload still tells the client the
 * settings, and a later sync retries the materialisation.
 */

export const MARK_CONTROL_DEFAULT = {
  entryAllowed: true,
  editAllowed: true,
  reason: "",
  deadlineAt: null,
  adminsCanEnter: true,
  subjectTeachersCanEnter: true,
  classTeachersCanEnter: true,
  classTeachersAllSubjects: true,
  adminsCanViewMarks: true,
  subjectTeachersCanViewMarks: true,
  classTeachersCanViewMarks: true,
  adminsCanEditLocked: false,
  subjectTeachersCanEditLocked: false,
  classTeachersCanEditLocked: false,
} as const;

interface MarkControlKeyRow {
  yearId: string;
  termId: string;
  examId: string;
  [field: string]: unknown;
}

async function readControlRows(sql: Sql): Promise<MarkControlKeyRow[]> {
  return sql.query<MarkControlKeyRow>(
    `select year_id as "yearId", term_id as "termId", exam_id as "examId",
            entry_allowed as "entryAllowed", edit_allowed as "editAllowed",
            reason, deadline_at as "deadlineAt",
            admins_can_enter as "adminsCanEnter",
            subject_teachers_can_enter as "subjectTeachersCanEnter",
            class_teachers_can_enter as "classTeachersCanEnter",
            class_teachers_all_subjects as "classTeachersAllSubjects",
            admins_can_view_marks as "adminsCanViewMarks",
            subject_teachers_can_view_marks as "subjectTeachersCanViewMarks",
            class_teachers_can_view_marks as "classTeachersCanViewMarks",
            admins_can_edit_locked as "adminsCanEditLocked",
            subject_teachers_can_edit_locked as "subjectTeachersCanEditLocked",
            class_teachers_can_edit_locked as "classTeachersCanEditLocked"
       from mark_controls`,
  );
}

/**
 * Materialise + capture default mark-control rows. Returns how many
 * rows were inserted or (re)captured. Safe to call on every
 * bootstrap/pull; a no-op when every combination already has a
 * captured row.
 */
export async function ensureDefaultMarkControls(
  sql: Sql,
  env: NativeSyncEnv = process.env,
): Promise<number> {
  try {
    const missing = await sql.query<{ n: number | string }>(
      `select count(*) as n
         from academic_years y
         cross join terms t
         cross join exams e
         left join mark_controls mc
           on mc.year_id = y.id and mc.term_id = t.id and mc.exam_id = e.id
        where mc.year_id is null`,
    );
    const rows = await readControlRows(sql);
    const stateRows = await sql
      .query<{ entity_key: string; row_hash: string | null; deleted_at: unknown }>(
        `select entity_key, row_hash, deleted_at from native_sync_row_state
          where entity_type = 'mark_controls'`,
      )
      .catch(() => [] as { entity_key: string; row_hash: string | null; deleted_at: unknown }[]);
    const stateByKey = new Map(stateRows.map((row) => [row.entity_key, row]));
    const uncaptured = rows.filter((row) => {
      const key = `${row.yearId}|${row.termId}|${row.examId}`;
      const state = stateByKey.get(key);
      return (
        !state ||
        state.deleted_at !== null ||
        state.row_hash !== nativeSyncRowHash("mark_controls", row)
      );
    });
    if (Number(missing[0]?.n ?? 0) === 0 && uncaptured.length === 0) return 0;

    let healed = 0;
    await withSyncCapture(
      sql,
      async (tx, capture) => {
        // Serialise concurrent bootstrap/pull self-heals.
        await tx.query(
          "select pg_advisory_xact_lock(hashtext('mark_controls_defaults'))",
        );
        const inserted = await tx.query<{
          year_id: string;
          term_id: string;
          exam_id: string;
        }>(
          `insert into mark_controls
             (year_id, term_id, exam_id, entry_allowed, edit_allowed, reason,
              deadline_at, admins_can_enter, subject_teachers_can_enter,
              class_teachers_can_enter, class_teachers_all_subjects,
              admins_can_view_marks, subject_teachers_can_view_marks,
              class_teachers_can_view_marks, admins_can_edit_locked,
              subject_teachers_can_edit_locked, class_teachers_can_edit_locked)
           select y.id, t.id, e.id, true, true, '', null,
                  true, true, true, true, true, true, true,
                  false, false, false
             from academic_years y
             cross join terms t
             cross join exams e
            where not exists (
              select 1 from mark_controls mc
               where mc.year_id = y.id and mc.term_id = t.id
                 and mc.exam_id = e.id)
           returning year_id, term_id, exam_id`,
        );
        const keys = new Map<string, [string, string, string]>();
        for (const row of inserted) {
          keys.set(`${row.year_id}|${row.term_id}|${row.exam_id}`, [
            row.year_id,
            row.term_id,
            row.exam_id,
          ]);
        }
        for (const row of uncaptured) {
          keys.set(`${row.yearId}|${row.termId}|${row.examId}`, [
            row.yearId,
            row.termId,
            row.examId,
          ]);
        }
        for (const keyParts of keys.values()) {
          await captureRowAfterWrite(tx, capture, "mark_controls", keyParts, {
            actorId: null,
            origin: "system",
          });
          healed += 1;
        }
      },
      env,
    );
    return healed;
  } catch (error) {
    // Never block sync on the self-heal: the payload's explicit
    // MARK_CONTROL_DEFAULT still describes the settings, and the next
    // bootstrap/pull retries.
    console.error(
      "[native-sync-mark-controls] default materialisation failed; continuing:",
      error instanceof Error
        ? `${error.name}: ${error.message.slice(0, 200)}`
        : "unknown error",
    );
    return 0;
  }
}
