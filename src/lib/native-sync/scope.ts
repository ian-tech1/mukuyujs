import type { Me } from "../school/model.ts";
import { getSyncEntity, type SyncEntityDef } from "../school/sync-registry.ts";
import type { ActorScope } from "./auth.ts";

/**
 * Native sync v2 scope enforcement (Phase 1, package S5; design §2.4).
 *
 * One scope rulebook for bootstrap (domain-table rows, alias `t`) and delta
 * pull (change-log scope columns, alias `c`), computed server-side from
 * fresh actor state on every request:
 *
 * - Super admin / deputy: whole school.
 * - Admin: whole-school structure/learners/attendance/notes; marks only
 *   where the mark control allows admins to view them.
 * - Teacher: whole-school structure; learners in assigned grades/streams
 *   only (data minimisation on a phone replica, design §2.4); marks strictly
 *   per `canViewMark` assignment + view-flag rules; attendance/term notes
 *   for class-teacher/DOS streams; subject remarks per assignment.
 * - Parent: linked children only; student: self only. When the
 *   family-results policy is off, learner-scoped records are emptied.
 * - Staff-audience entities (role-access policy, admission settings, staff
 *   directory, assignments, guardian contacts) never reach parent/student
 *   devices; a teacher receives only their own assignments and guardian
 *   contacts for class-teacher/DOS streams (web contact policy).
 *
 * Out-of-scope records are absent from the response, not merely hidden.
 * Clauses are parameterised SQL fragments; callers pass the next parameter
 * index and append the returned params in order.
 */

export interface ScopeClause {
  sql: string;
  params: unknown[];
}

const STRUCTURE_ENTITIES = new Set([
  "grades",
  "streams",
  "subjects",
  "exams",
  "academic_years",
  "terms",
  "term_dates",
  "grading_bands",
  "mark_controls",
  "school_profile",
]);

const STAFF_ENTITIES = new Set([
  "role_access_policy",
  "admission_number_settings",
  "staff_directory",
  "assignments",
  "guardian_contacts",
]);

const LEARNER_RECORD_ENTITIES = new Set([
  "learners",
  "marks",
  "daily_attendance",
  "term_notes",
  "subject_remarks",
]);

export function isStaffRole(actor: Me): boolean {
  return actor.role === "super_admin" || actor.role === "admin" || actor.role === "teacher";
}

function isPowerful(actor: Me): boolean {
  return actor.role === "super_admin" || (actor.role === "admin" && actor.isDeputy);
}

/** Whether the entity may reach this actor at all (before row filtering). */
export function entityVisibleToActor(entityName: string, actor: Me): boolean {
  const def = getSyncEntity(entityName);
  if (def.scope.audience === "staff" || STAFF_ENTITIES.has(entityName)) {
    return isStaffRole(actor);
  }
  return true;
}

class ParamBag {
  params: unknown[] = [];
  private next: number;
  constructor(next: number) {
    this.next = next;
  }
  add(value: unknown): string {
    this.params.push(value);
    const placeholder = `$${this.next}`;
    this.next += 1;
    return placeholder;
  }
}

/**
 * Teacher assignment match against grade/stream/subject expressions,
 * mirroring `assignmentMatches` + `canViewMark` in model.ts. `kindSql`
 * selects which assignment kinds count; `viewFlag` optionally applies the
 * mark-control view flags per kind (marks only).
 */
function teacherAssignmentClause(
  bag: ParamBag,
  actor: Me,
  gradeExpr: string,
  streamExpr: string,
  subjectExpr: string | null,
  kinds: "marks" | "class" | "remarks",
  controlExprs: { year: string; term: string; exam: string } | null,
): string {
  const user = bag.add(actor.id);
  const kindCondition =
    kinds === "class"
      ? `((a.kind = 'class_teacher' and a.stream_id = ${streamExpr}) or a.kind = 'dos')`
      : kinds === "remarks"
        ? `(((a.kind in ('subject_teacher', 'hod')) and a.subject_id = ${subjectExpr})
            or (a.kind = 'class_teacher' and a.stream_id = ${streamExpr})
            or a.kind = 'dos')`
        : `(((a.kind in ('subject_teacher', 'hod')) and a.subject_id = ${subjectExpr}
              and not exists (select 1 from mark_controls mc
                               where mc.year_id = ${controlExprs!.year}
                                 and mc.term_id = ${controlExprs!.term}
                                 and mc.exam_id = ${controlExprs!.exam}
                                 and mc.subject_teachers_can_view_marks = false))
            or ((a.kind = 'class_teacher' and a.stream_id = ${streamExpr})
              and not exists (select 1 from mark_controls mc
                               where mc.year_id = ${controlExprs!.year}
                                 and mc.term_id = ${controlExprs!.term}
                                 and mc.exam_id = ${controlExprs!.exam}
                                 and mc.class_teachers_can_view_marks = false))
            or a.kind = 'dos')`;
  return `exists (select 1 from assignments a
                   where a.user_id = ${user}
                     and (a.grade_id is null or a.grade_id = ${gradeExpr})
                     and (a.stream_id is null or a.stream_id = ${streamExpr})
                     and ${kindCondition})`;
}

function adminMarksClause(
  bag: ParamBag,
  controlExprs: { year: string; term: string; exam: string },
): string {
  void bag;
  return `not exists (select 1 from mark_controls mc
                       where mc.year_id = ${controlExprs.year}
                         and mc.term_id = ${controlExprs.term}
                         and mc.exam_id = ${controlExprs.exam}
                         and mc.admins_can_view_marks = false)`;
}

interface RowExprs {
  learner: string;
  grade: string;
  stream: string;
  subject: string;
  owner: string;
  control: { year: string; term: string; exam: string };
}

function scopeClauseFor(
  def: SyncEntityDef,
  actor: Me,
  scope: ActorScope,
  exprs: RowExprs,
  startParam: number,
): ScopeClause {
  const bag = new ParamBag(startParam);
  const entity = def.entity;
  const done = (sql: string): ScopeClause => ({ sql, params: bag.params });

  if (!entityVisibleToActor(entity, actor)) return done("false");
  if (STRUCTURE_ENTITIES.has(entity)) return done("true");
  if (isPowerful(actor)) return done("true");

  if (entity === "guardian_contacts") {
    // Web policy (requireLearnerContactAccess): admins, plus teachers with
    // a class-teacher/DOS assignment to the learner's stream. Parents and
    // students never receive guardian contacts (staff audience above).
    if (actor.role === "admin") return done("true");
    if (actor.role === "teacher") {
      return done(
        teacherAssignmentClause(bag, actor, exprs.grade, exprs.stream, null, "class", null),
      );
    }
    return done("false");
  }

  if (STAFF_ENTITIES.has(entity)) {
    // Staff directory / policy / settings: staff roles (gated above).
    // Assignments: admin sees all, teacher only their own.
    if (entity === "assignments" && actor.role === "teacher") {
      return done(`${exprs.owner} = ${bag.add(actor.id)}`);
    }
    return done("true");
  }

  if (!LEARNER_RECORD_ENTITIES.has(entity)) {
    // Unknown future entity: fail closed until its scope is designed.
    return done("false");
  }

  if (actor.role === "admin") {
    if (entity === "marks") return done(adminMarksClause(bag, exprs.control));
    return done("true");
  }

  if (actor.role === "teacher") {
    if (entity === "learners") {
      // Assigned grade/stream learners only. A class-teacher assignment is
      // stream-bound; subject/HOD/DOS assignments scope by grade/stream.
      const user = bag.add(actor.id);
      return done(
        `exists (select 1 from assignments a
                  where a.user_id = ${user}
                    and (a.grade_id is null or a.grade_id = ${exprs.grade})
                    and (a.stream_id is null or a.stream_id = ${exprs.stream})
                    and (a.kind <> 'class_teacher' or a.stream_id = ${exprs.stream}))`,
      );
    }
    if (entity === "marks") {
      return done(
        teacherAssignmentClause(
          bag, actor, exprs.grade, exprs.stream, exprs.subject, "marks", exprs.control,
        ),
      );
    }
    if (entity === "subject_remarks") {
      return done(
        teacherAssignmentClause(
          bag, actor, exprs.grade, exprs.stream, exprs.subject, "remarks", null,
        ),
      );
    }
    // daily_attendance / term_notes: class-teacher or DOS streams.
    return done(
      teacherAssignmentClause(bag, actor, exprs.grade, exprs.stream, null, "class", null),
    );
  }

  // Parent / student: family-results policy off empties learner records.
  if (!scope.familyResultsView) return done("false");
  if (actor.role === "parent") {
    if (scope.linkedLearnerIds.length === 0) return done("false");
    return done(`${exprs.learner} = any(${bag.add(scope.linkedLearnerIds)}::text[])`);
  }
  if (actor.role === "student") {
    if (!actor.learnerId) return done("false");
    return done(`${exprs.learner} = ${bag.add(actor.learnerId)}`);
  }
  return done("false");
}

/**
 * Bootstrap scope clause over a domain table aliased `t`. Learner identity
 * is `t.id` for learners and `t.learner_id` for learner records; term notes
 * carry no grade/stream columns, so teacher scope joins the learner row.
 */
export function bootstrapScopeClause(
  entityName: string,
  actor: Me,
  scope: ActorScope,
  startParam: number,
): ScopeClause {
  const def = getSyncEntity(entityName);
  const exprs: RowExprs = {
    learner: entityName === "learners" ? "t.id" : "t.learner_id",
    grade:
      entityName === "term_notes" ||
      entityName === "subject_remarks" ||
      entityName === "guardian_contacts"
        ? "(select l.grade_id from learners l where l.id = t.learner_id)"
        : "t.grade_id",
    stream:
      entityName === "term_notes" ||
      entityName === "subject_remarks" ||
      entityName === "guardian_contacts"
        ? "(select l.stream_id from learners l where l.id = t.learner_id)"
        : "t.stream_id",
    subject: "t.subject_id",
    owner: "t.user_id",
    control: { year: "t.year_id", term: "t.term_id", exam: "t.exam_id" },
  };
  return scopeClauseFor(def, actor, scope, exprs, startParam);
}

/**
 * Delta-pull scope clause over `native_sync_change_log` aliased `c`, using
 * the scope columns captured at write time. Mark-control view flags are
 * read from the payload's year/term/exam; tombstones (null payload) match
 * no control row, so assignment scope still applies and only the key of an
 * in-scope learner's mark can be revealed.
 */
export function pullScopeClause(
  entityName: string,
  actor: Me,
  scope: ActorScope,
  startParam: number,
): ScopeClause {
  const def = getSyncEntity(entityName);
  const exprs: RowExprs = {
    learner: "c.learner_id",
    grade: "c.grade_id",
    stream: "c.stream_id",
    subject: "c.subject_id",
    owner: "c.owner_user_id",
    control: {
      year: "c.payload->>'yearId'",
      term: "c.payload->>'termId'",
      exam: "c.payload->>'examId'",
    },
  };
  return scopeClauseFor(def, actor, scope, exprs, startParam);
}
