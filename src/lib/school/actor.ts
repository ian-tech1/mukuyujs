import { can, isAdmin, type Assignment, type MarkControl, type Me, type Role } from "./model.ts";
import { canActorAccess, type AccessArea, type RoleAccessPolicy } from "./role-access.ts";

/**
 * Shared actor resolution and permission helpers (offline-first S2).
 *
 * Extracted verbatim from `api.ts` so the web server functions and the
 * future native sync API build the same actor and make the same
 * permission decisions from one rulebook. This module is pure: it never
 * reads the database, cookies or environment. Callers fetch the fresh
 * `users` row (and assignments / mark controls) and pass them in, so a
 * role, privilege or deputy change takes effect on the next request.
 *
 * The pure predicates in `model.ts` (`can`, `canEnterMark`, `canViewMark`,
 * ...) and `role-access.ts` (`canActorAccess`) remain the single source of
 * truth; the wrappers here delegate to them rather than copying logic.
 */

/** The `users` columns actor resolution needs, exactly as selected in `api.ts`. */
export type ActorUserRow = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  learner_id: string | null;
  active: boolean;
  session_version: number;
  priv_settings: boolean;
  priv_staff: boolean;
  priv_import: boolean;
  priv_calendar: boolean;
  is_deputy: boolean;
  delegated_responsibilities: string[] | null;
  must_change_password: boolean;
};

export function asRole(value: string): Role | null {
  if (value === "super_admin" || value === "admin" || value === "teacher" || value === "parent" || value === "student") return value;
  return null; // unknown stored role fails closed, never teacher
}

/**
 * Build the actor from a fresh `users` row, or return null when the row is
 * missing/inactive or (when `sessionVersion` is given) the session was
 * issued before the latest `session_version` bump. Native device auth will
 * call this without a session version; web cookie auth passes it.
 */
export function actorFromUserRow(row: ActorUserRow | undefined | null, sessionVersion?: number): Me | null {
  if (!row || !row.active || !asRole(row.role)) return null;
  if (sessionVersion !== undefined && Number(row.session_version) !== Number(sessionVersion)) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: asRole(row.role) as Role,
    mustChangePassword: Boolean(row.must_change_password),
    learnerId: row.learner_id,
    active: row.active,
    privSettings: row.role === "super_admin" ? true : Boolean(row.priv_settings),
    privStaff: row.role === "super_admin" ? true : Boolean(row.priv_staff),
    privImport: row.role === "super_admin" ? true : Boolean(row.priv_import),
    privCalendar: row.role === "super_admin" ? true : Boolean(row.priv_calendar),
    isDeputy: row.role === "admin" && Boolean(row.is_deputy),
    delegatedResponsibilities: row.delegated_responsibilities ?? ["settings", "staff", "import", "calendar"],
  };
}

export function isTrueSuper(me: Me) {
  return me.role === "super_admin";
}

/** Super Admin, or an admin appointed deputy: bypasses mark locks. */
export function isPowerful(me: Me) {
  return me.role === "super_admin" || (me.role === "admin" && me.isDeputy);
}

/** Privilege check (`settings`/`staff`/`import`/`calendar`); delegates to `model.ts`. */
export function hasPrivilege(me: Me, privilege: "settings" | "staff" | "import" | "calendar") {
  return can(me, privilege);
}

/** Role-access area check; delegates to `role-access.ts` (Super Admin is outside policy). */
export function actorCanAccess(policy: RoleAccessPolicy, role: string, area: AccessArea, action: "view" | "download") {
  return canActorAccess(policy, role, area, action);
}

/**
 * The `requireActor` gate from `api.ts`, as a pure check on an already
 * resolved actor. Messages are unchanged.
 */
export function requireActorMe(me: Me | null, options: { allowParentPasswordChange?: boolean } = {}): Me {
  if (!me) throw new Error("Sign in required.");
  if (me.role === "parent" && me.mustChangePassword && !options.allowParentPasswordChange) {
    throw new Error("Please choose a new password before continuing to the parent portal.");
  }
  return me;
}

/** Throws the existing school-services message unless the actor is powerful. */
export function requirePowerful(me: Me, action: string) {
  if (!isPowerful(me)) throw new Error(`Only the super admin or deputy super admins can ${action}.`);
}

/** Assignment shape the stream-access predicate needs (no `id` required). */
export type StreamAssignment = Pick<Assignment, "userId" | "kind" | "gradeId" | "streamId" | "subjectId">;

/**
 * School-services stream scope, extracted verbatim from `api.ts`
 * (`serviceCanStream`): admins always; teachers via class-teacher, DOS, or
 * (unless `classOnly`) subject/HOD assignment for the stream. Like the
 * original, it does not check `userId`: callers must pass only the actor's
 * own assignments (as `serviceAssignments` in `api.ts` fetches them).
 */
export function canAccessStream(me: Me, assignments: StreamAssignment[], streamId: string, subjectId?: string, classOnly = false) {
  if (isAdmin(me.role)) return true;
  if (me.role !== "teacher") return false;
  return assignments.some((a) => {
    if (a.kind === "class_teacher" && a.streamId === streamId) return true;
    if (a.kind === "dos" && (!a.streamId || a.streamId === streamId)) return true;
    if (!classOnly && subjectId && (a.kind === "subject_teacher" || a.kind === "hod") && a.subjectId === subjectId && (!a.streamId || a.streamId === streamId)) return true;
    return false;
  });
}

/** The `mark_controls` columns `saveMarks` selects, exactly as named there. */
export type MarkControlRow = {
  entry_allowed: boolean;
  edit_allowed: boolean;
  reason: string;
  deadline_at: string | null;
  admins_can_enter: boolean;
  subject_teachers_can_enter: boolean;
  class_teachers_can_enter: boolean;
  class_teachers_all_subjects: boolean;
  admins_can_edit_locked: boolean;
  subject_teachers_can_edit_locked: boolean;
  class_teachers_can_edit_locked: boolean;
};

export type ResolvedMarkControl = {
  /** Control with deadline folded into `entryAllowed`/`editAllowed`, as `saveMarks` built it. */
  control: MarkControl;
  deadlinePassed: boolean;
  entryLocked: boolean;
  editLocked: boolean;
  /** ` (reason)` suffix used in the existing lock messages, or "". */
  note: string;
};

/**
 * Resolve the effective mark lock for one (year, term, exam), extracted
 * verbatim from `saveMarks`: no saved row means everything is open; a
 * passed deadline locks both entry and editing. `nowMs` is injectable for
 * tests; production callers omit it (server time, as before).
 */
export function resolveMarkControl(
  row: MarkControlRow | undefined | null,
  scope: { yearId: string; termId: string; examId: string },
  nowMs: number = Date.now(),
): ResolvedMarkControl {
  const saved = row ?? { entry_allowed: true, edit_allowed: true, reason: "", deadline_at: null, admins_can_enter: true, subject_teachers_can_enter: true, class_teachers_can_enter: true, class_teachers_all_subjects: true, admins_can_edit_locked: false, subject_teachers_can_edit_locked: false, class_teachers_can_edit_locked: false };
  const deadlinePassed = Boolean(saved.deadline_at && new Date(saved.deadline_at).getTime() <= nowMs);
  const entryLocked = !saved.entry_allowed || deadlinePassed;
  const editLocked = !saved.edit_allowed || deadlinePassed;
  const control: MarkControl = { yearId: scope.yearId, termId: scope.termId, examId: scope.examId, entryAllowed: !entryLocked, editAllowed: !editLocked, reason: saved.reason ?? "", deadlineAt: saved.deadline_at, adminsCanEnter: saved.admins_can_enter, subjectTeachersCanEnter: saved.subject_teachers_can_enter, classTeachersCanEnter: saved.class_teachers_can_enter, classTeachersAllSubjects: saved.class_teachers_all_subjects, adminsCanEditLocked: saved.admins_can_edit_locked, subjectTeachersCanEditLocked: saved.subject_teachers_can_edit_locked, classTeachersCanEditLocked: saved.class_teachers_can_edit_locked };
  return { control, deadlinePassed, entryLocked, editLocked, note: saved.reason ? ` (${saved.reason})` : "" };
}
