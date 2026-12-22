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
 * - Registry v2 (tranche C) mirrors each module's web rule: timetable
 *   periods/entries only for published year/term scopes (managers see
 *   drafts; teachers only own/assigned-class lessons), homework by
 *   class/subject assignment or family class, events by audience,
 *   textbook assignments per `canAssignTextbook` (students: own only;
 *   parents: none, as on the web), notifications only to recipients and
 *   the sender, meeting requests to the requesting parent / admins /
 *   class teacher, QR feedback per its recipient routing (staff only),
 *   documents by visibility. Tombstones for timetable/events/documents/
 *   feedback are key-only and pass the payload-based clause so devices
 *   converge on deletes; no row content rides a tombstone.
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
  // Registry v4: which CATs are active per year/term is structure.
  "term_assessments",
]);

const STAFF_ENTITIES = new Set([
  "role_access_policy",
  "admission_number_settings",
  "staff_directory",
  "assignments",
  "guardian_contacts",
]);

const REGISTRY_V2_ENTITIES = new Set([
  "timetable_periods",
  "timetable_entries",
  "homework_tasks",
  "homework_progress",
  "school_events",
  "textbook_assignments",
  "notifications",
  "notification_recipients",
  "parent_meeting_requests",
  "qr_parent_feedback",
  "documents",
]);

const LEARNER_RECORD_ENTITIES = new Set([
  "learners",
  "marks",
  "daily_attendance",
  "term_notes",
  "subject_remarks",
  // KJSEA pathway outputs: admin all; teacher class-teacher/DOS streams
  // (the term_notes clause); family own/linked when family results show.
  "pathway_scores",
  // Registry v4 historical placements: admin all; teacher
  // class-teacher/DOS streams (grade/stream ride the row); family
  // own/linked when family results show.
  "learner_year_placements",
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
  /** Registry-v2 expressions (bootstrap: `t.` columns; pull: payload/scope). */
  year: string;
  term: string;
  audience: string;
  visibility: string;
  recipientScope: string;
  /** Boolean SQL: actor is a named feedback teacher. */
  feedbackTeacherMatch: (actorPlaceholder: string) => string;
  /** Boolean SQL: actor received this notification. */
  notificationRecipientMatch: (actorPlaceholder: string) => string;
  /** Homework task id expression (progress rows / pull key). */
  taskId: string;
  /** True on pull tombstones (payload is null); always false on bootstrap. */
  isDelete: string;
}

/** `canAccessStream` (actor.ts) as SQL over grade/stream/subject exprs. */
function canAccessStreamClause(
  bag: ParamBag,
  actor: Me,
  streamExpr: string,
  subjectExpr: string | null,
  classOnly = false,
): string {
  const user = bag.add(actor.id);
  const subjectClause =
    !classOnly && subjectExpr
      ? ` or ((a.kind in ('subject_teacher', 'hod')) and a.subject_id = ${subjectExpr}
              and (a.stream_id is null or a.stream_id = ${streamExpr}))`
      : "";
  return `exists (select 1 from assignments a
                   where a.user_id = ${user}
                     and ((a.kind = 'class_teacher' and a.stream_id = ${streamExpr})
                       or (a.kind = 'dos' and (a.stream_id is null or a.stream_id = ${streamExpr}))
                       ${subjectClause}))`;
}

/** Family learner ids for this actor (parent links / student self). */
function familyLearnerIds(actor: Me, scope: ActorScope): string[] {
  if (actor.role === "parent") return scope.linkedLearnerIds;
  if (actor.role === "student" && actor.learnerId) return [actor.learnerId];
  return [];
}

function registryV2Clause(
  entity: string,
  actor: Me,
  scope: ActorScope,
  exprs: RowExprs,
  bag: ParamBag,
): string {
  const familyIds = familyLearnerIds(actor, scope);
  switch (entity) {
    case "timetable_periods":
    case "timetable_entries": {
      // Managers (super/deputy handled earlier as powerful; admin when
      // timetable_admin_permissions allows) see drafts. Everyone else:
      // published year/term scopes only. Teachers additionally only
      // their own lessons and assigned-class lessons (web workspace).
      const published = `exists (select 1 from timetable_state ts
                                  where ts.year_id = ${exprs.year}
                                    and ts.term_id = ${exprs.term}
                                    and ts.published = true)`;
      const manager =
        actor.role === "admin"
          ? `exists (select 1 from timetable_admin_permissions tap
                      where tap.id = 1 and tap.admins_can_edit = true)`
          : "false";
      let clause = `(${manager} or ${published} or ${exprs.isDelete})`;
      if (entity === "timetable_entries" && actor.role === "teacher") {
        const user = bag.add(actor.id);
        clause = `(${clause} and (${exprs.owner} = ${user}
          or exists (select 1 from assignments a
                      where a.user_id = ${user}
                        and a.kind in ('class_teacher', 'subject_teacher', 'hod', 'dos')
                        and a.grade_id is not null and a.grade_id = ${exprs.grade}
                        and (a.stream_id is null or ${exprs.stream} is null
                             or a.stream_id = ${exprs.stream}))))`;
      }
      return clause;
    }
    case "homework_tasks": {
      if (actor.role === "admin") return "true";
      if (actor.role === "teacher") {
        const user = bag.add(actor.id);
        return `((${exprs.stream} is not null and ${canAccessStreamClause(bag, actor, exprs.stream, exprs.subject)})
          or (${exprs.stream} is null and exists (select 1 from assignments a
                where a.user_id = ${user} and a.grade_id = ${exprs.grade}
                  and (a.kind in ('class_teacher', 'dos')
                       or ((a.kind in ('subject_teacher', 'hod')) and a.subject_id = ${exprs.subject})))))`;
      }
      if (familyIds.length === 0) return "false";
      return `exists (select 1 from learners l
                       where l.id = any(${bag.add(familyIds)}::text[])
                         and l.grade_id = ${exprs.grade}
                         and (${exprs.stream} is null or l.stream_id = ${exprs.stream}))`;
    }
    case "homework_progress": {
      if (actor.role === "admin") return "true";
      if (actor.role === "teacher") {
        // Web: a teacher sees progress for homework visible to them.
        const user = bag.add(actor.id);
        return `exists (select 1 from homework_tasks ht
                         where ht.id = ${exprs.taskId}
                           and ((ht.stream_id is not null and exists (
                                  select 1 from assignments a where a.user_id = ${user}
                                    and ((a.kind = 'class_teacher' and a.stream_id = ht.stream_id)
                                      or (a.kind = 'dos' and (a.stream_id is null or a.stream_id = ht.stream_id))
                                      or ((a.kind in ('subject_teacher', 'hod')) and a.subject_id = ht.subject_id
                                          and (a.stream_id is null or a.stream_id = ht.stream_id)))))
                             or (ht.stream_id is null and exists (
                                  select 1 from assignments a where a.user_id = ${user}
                                    and a.grade_id = ht.grade_id
                                    and (a.kind in ('class_teacher', 'dos')
                                         or ((a.kind in ('subject_teacher', 'hod')) and a.subject_id = ht.subject_id))))))`;
      }
      if (familyIds.length === 0) return "false";
      return `${exprs.learner} = any(${bag.add(familyIds)}::text[])`;
    }
    case "school_events": {
      const audiences =
        actor.role === "parent"
          ? ["all", "parents"]
          : actor.role === "student"
            ? ["all", "students"]
            : actor.role === "teacher"
              ? ["all", "teachers", "staff"]
              : ["all", "staff", "teachers", "students", "parents"];
      return `(${exprs.audience} = any(${bag.add(audiences)}::text[]) or ${exprs.isDelete})`;
    }
    case "textbook_assignments": {
      if (actor.role === "admin") return "true";
      if (actor.role === "student") {
        return actor.learnerId
          ? `${exprs.learner} = ${bag.add(actor.learnerId)}`
          : "false";
      }
      if (actor.role !== "teacher") return "false"; // parents: none, as web
      const user = bag.add(actor.id);
      return `exists (select 1 from assignments a
                       where a.user_id = ${user}
                         and (a.grade_id is null or a.grade_id = ${exprs.grade})
                         and (a.stream_id is null or a.stream_id = ${exprs.stream})
                         and ((a.kind = 'class_teacher' and a.stream_id = ${exprs.stream})
                           or a.kind = 'dos'
                           or ((a.kind in ('subject_teacher', 'hod'))
                               and ${exprs.subject} is not null
                               and a.subject_id = ${exprs.subject})))`;
    }
    case "notifications": {
      const user = bag.add(actor.id);
      return `(${exprs.owner} = ${user} or ${exprs.notificationRecipientMatch(user)})`;
    }
    case "notification_recipients":
      return `${exprs.owner} = ${bag.add(actor.id)}`;
    case "parent_meeting_requests": {
      if (actor.role === "admin") return "true";
      if (actor.role === "parent") return `${exprs.owner} = ${bag.add(actor.id)}`;
      if (actor.role === "teacher") {
        return canAccessStreamClause(bag, actor, exprs.stream, null, true);
      }
      return "false";
    }
    case "qr_parent_feedback": {
      // Staff audience already enforced; mirror listQrParentFeedback.
      const user = bag.add(actor.id);
      const named = exprs.feedbackTeacherMatch(user);
      if (actor.role === "admin") {
        return `(${named} or ${exprs.recipientScope} in ('admin', 'class_teacher') or ${exprs.isDelete})`;
      }
      if (actor.role === "teacher") {
        const classTeacher = `exists (select 1 from assignments a
                                        where a.user_id = ${user}
                                          and a.kind = 'class_teacher'
                                          and a.stream_id = ${exprs.stream})`;
        return `(${named} or (${exprs.recipientScope} = 'class_teacher' and ${classTeacher}) or ${exprs.isDelete})`;
      }
      return "false";
    }
    case "documents": {
      const user = bag.add(actor.id);
      const learnerAccess =
        actor.role === "admin"
          ? "true"
          : actor.role === "teacher"
            ? canAccessStreamClause(bag, actor, exprs.stream, null, true)
            : familyIds.length > 0
              ? `${exprs.learner} = any(${bag.add(familyIds)}::text[])`
              : "false";
      const staffAccess = isStaffRole(actor) ? "true" : "false";
      return `(${exprs.owner} = ${user}
        or ${exprs.visibility} = 'school'
        or (${exprs.visibility} = 'staff' and ${staffAccess})
        or (${exprs.visibility} = 'learner' and (${learnerAccess}))
        or ${exprs.isDelete})`;
    }
    default:
      return "false";
  }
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

  if (REGISTRY_V2_ENTITIES.has(entity)) {
    return done(registryV2Clause(entity, actor, scope, exprs, bag));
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
  // Entities whose own table carries no grade/stream: scope comes from
  // the learner row (guardian contacts pattern, extended in tranche C).
  const learnerScoped = [
    "term_notes",
    "subject_remarks",
    "guardian_contacts",
    "homework_progress",
    "textbook_assignments",
    "parent_meeting_requests",
    "qr_parent_feedback",
    "documents",
    "pathway_scores",
  ].includes(entityName);
  const ownerColumn: Record<string, string> = {
    assignments: "t.user_id",
    homework_tasks: "t.assigned_by",
    textbook_assignments: "t.assigned_by",
    notifications: "t.from_user",
    notification_recipients: "t.user_id",
    parent_meeting_requests: "t.parent_user_id",
    timetable_entries: "t.teacher_user_id",
    documents: "t.uploaded_by",
  };
  const exprs: RowExprs = {
    learner: entityName === "learners" ? "t.id" : "t.learner_id",
    grade: learnerScoped
      ? "(select l.grade_id from learners l where l.id = t.learner_id)"
      : "t.grade_id",
    stream: learnerScoped
      ? "(select l.stream_id from learners l where l.id = t.learner_id)"
      : "t.stream_id",
    subject: "t.subject_id",
    owner: ownerColumn[entityName] ?? "t.user_id",
    control: { year: "t.year_id", term: "t.term_id", exam: "t.exam_id" },
    year: "t.year_id",
    term: "t.term_id",
    audience: "t.audience",
    visibility: "t.visibility",
    recipientScope: "t.recipient_scope",
    feedbackTeacherMatch: (user) =>
      `(${user} = any(t.teacher_user_ids) or t.teacher_user_id = ${user})`,
    notificationRecipientMatch: (user) =>
      `exists (select 1 from notification_recipients nr
                where nr.notification_id = t.id and nr.user_id = ${user})`,
    taskId: "t.task_id",
    isDelete: "false",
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
    year: "c.payload->>'yearId'",
    term: "c.payload->>'termId'",
    audience: "c.payload->>'audience'",
    visibility: "c.payload->>'visibility'",
    recipientScope: "c.payload->>'recipientScope'",
    feedbackTeacherMatch: (user) =>
      `(c.payload->'teacherUserIds' @> to_jsonb(${user}::text)
        or c.payload->>'teacherUserId' = ${user})`,
    notificationRecipientMatch: (user) =>
      `exists (select 1 from notification_recipients nr
                where nr.notification_id = c.entity_key and nr.user_id = ${user})`,
    // Progress tombstones carry no payload; the key is taskId|learnerId
    // (ids never contain the separator; see entityKey escaping).
    taskId: "split_part(c.entity_key, '|', 1)",
    isDelete: "c.operation = 'delete'",
  };
  return scopeClauseFor(def, actor, scope, exprs, startParam);
}
