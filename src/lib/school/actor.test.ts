import assert from "node:assert/strict";
import test from "node:test";
import {
  actorCanAccess,
  actorFromUserRow,
  asRole,
  canAccessStream,
  hasPrivilege,
  isPowerful,
  isTrueSuper,
  requireActorMe,
  requirePowerful,
  resolveMarkControl,
  type ActorUserRow,
  type MarkControlRow,
} from "./actor.ts";
import { canEnterMark, canViewMark, type Assignment, type Learner, type Me } from "./model.ts";
import { DEFAULT_ROLE_ACCESS } from "./role-access.ts";

// Characterization tests for the S2 extraction: these pin the decisions
// api.ts made before the helpers moved to actor.ts. Fake actors only, no DB.

function row(overrides: Partial<ActorUserRow> = {}): ActorUserRow {
  return {
    id: "usr_1",
    email: "actor@example.test",
    full_name: "Test Actor",
    role: "teacher",
    learner_id: null,
    active: true,
    session_version: 3,
    priv_settings: false,
    priv_staff: false,
    priv_import: false,
    priv_calendar: false,
    is_deputy: false,
    delegated_responsibilities: null,
    must_change_password: false,
    ...overrides,
  };
}

function me(overrides: Partial<Me> = {}): Me {
  return {
    id: "usr_1",
    email: "actor@example.test",
    fullName: "Test Actor",
    role: "teacher",
    learnerId: null,
    active: true,
    privSettings: false,
    privStaff: false,
    privImport: false,
    privCalendar: false,
    isDeputy: false,
    ...overrides,
  };
}

const superAdmin = me({ id: "usr_sa", role: "super_admin", privSettings: true, privStaff: true, privImport: true, privCalendar: true });
const admin = me({ id: "usr_admin", role: "admin", privStaff: true });
const deputy = me({ id: "usr_deputy", role: "admin", isDeputy: true, delegatedResponsibilities: ["staff", "calendar"] });
const teacher = me({ id: "usr_teacher", role: "teacher" });
const parent = me({ id: "usr_parent", role: "parent" });
const student = me({ id: "usr_student", role: "student", learnerId: "lrn_1" });

test("actorFromUserRow builds the same actor api.ts built for each role", () => {
  assert.deepEqual(actorFromUserRow(row({ role: "super_admin" })), {
    id: "usr_1",
    email: "actor@example.test",
    fullName: "Test Actor",
    role: "super_admin",
    mustChangePassword: false,
    learnerId: null,
    active: true,
    // Super Admin privileges are forced on regardless of stored flags.
    privSettings: true,
    privStaff: true,
    privImport: true,
    privCalendar: true,
    isDeputy: false,
    delegatedResponsibilities: ["settings", "staff", "import", "calendar"],
  });

  const deputyActor = actorFromUserRow(row({ role: "admin", is_deputy: true, priv_staff: true, delegated_responsibilities: ["staff"] }));
  assert.equal(deputyActor?.isDeputy, true);
  assert.equal(deputyActor?.privStaff, true);
  assert.equal(deputyActor?.privSettings, false);
  assert.deepEqual(deputyActor?.delegatedResponsibilities, ["staff"]);

  // is_deputy only counts on an admin row.
  assert.equal(actorFromUserRow(row({ role: "teacher", is_deputy: true }))?.isDeputy, false);
  assert.equal(actorFromUserRow(row({ role: "super_admin", is_deputy: true }))?.isDeputy, false);

  const parentActor = actorFromUserRow(row({ role: "parent", must_change_password: true }));
  assert.equal(parentActor?.role, "parent");
  assert.equal(parentActor?.mustChangePassword, true);

  assert.equal(actorFromUserRow(row({ role: "student", learner_id: "lrn_1" }))?.learnerId, "lrn_1");
  // Unknown stored roles fail closed (never teacher).
  assert.equal(asRole("qr_guest"), null);
  assert.equal(actorFromUserRow(row({ role: "qr_guest" })), null);
  assert.equal(actorFromUserRow(row({ role: "something_else" })), null);
});

test("actorFromUserRow rejects missing, inactive and stale-session rows", () => {
  assert.equal(actorFromUserRow(undefined), null);
  assert.equal(actorFromUserRow(null), null);
  assert.equal(actorFromUserRow(row({ active: false })), null);
  assert.equal(actorFromUserRow(row(), 2), null);
  assert.equal(actorFromUserRow(row(), 3)?.id, "usr_1");
  // Without a session version (future native device auth) only active matters.
  assert.equal(actorFromUserRow(row())?.id, "usr_1");
});

test("isPowerful / isTrueSuper match the pre-extraction decisions", () => {
  assert.equal(isPowerful(superAdmin), true);
  assert.equal(isPowerful(deputy), true);
  assert.equal(isPowerful(admin), false);
  assert.equal(isPowerful(teacher), false);
  assert.equal(isPowerful(parent), false);
  assert.equal(isPowerful(student), false);
  // A teacher flagged deputy in a hand-built actor is still not powerful.
  assert.equal(isPowerful(me({ role: "teacher", isDeputy: true })), false);

  assert.equal(isTrueSuper(superAdmin), true);
  assert.equal(isTrueSuper(deputy), false);
  assert.equal(isTrueSuper(admin), false);
});

test("hasPrivilege preserves super-admin, deputy-delegation and admin-flag rules", () => {
  for (const privilege of ["settings", "staff", "import", "calendar"] as const) {
    assert.equal(hasPrivilege(superAdmin, privilege), true);
    assert.equal(hasPrivilege(teacher, privilege), false);
    assert.equal(hasPrivilege(parent, privilege), false);
    assert.equal(hasPrivilege(student, privilege), false);
  }
  assert.equal(hasPrivilege(admin, "staff"), true);
  assert.equal(hasPrivilege(admin, "settings"), false);
  // Deputy rights come from delegated responsibilities, not priv flags.
  assert.equal(hasPrivilege(deputy, "staff"), true);
  assert.equal(hasPrivilege(deputy, "calendar"), true);
  assert.equal(hasPrivilege(deputy, "settings"), false);
  assert.equal(hasPrivilege(me({ role: "admin", isDeputy: true }), "import"), true);
  // Inactive actors hold no privileges.
  assert.equal(hasPrivilege(me({ role: "super_admin", active: false }), "staff"), false);
});

test("actorCanAccess preserves role-access decisions incl. QR guest", () => {
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "super_admin", "parentDetails", "download"), true);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "admin", "reports", "view"), true);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "teacher", "familyResults", "view"), false);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "parent", "familyResults", "view"), true);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "student", "reports", "view"), false);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "qr_guest", "reports", "view"), true);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "qr_guest", "reports", "download"), false);
  assert.equal(actorCanAccess(DEFAULT_ROLE_ACCESS, "unknown_role", "reports", "view"), false);
});

test("requireActorMe keeps the exact sign-in and parent password-change gates", () => {
  assert.throws(() => requireActorMe(null), { message: "Sign in required." });
  assert.equal(requireActorMe(teacher), teacher);
  const parentMustChange = me({ role: "parent", mustChangePassword: true });
  assert.throws(() => requireActorMe(parentMustChange), {
    message: "Please choose a new password before continuing to the parent portal.",
  });
  assert.equal(requireActorMe(parentMustChange, { allowParentPasswordChange: true }), parentMustChange);
  // The forced-change gate only applied to parents.
  assert.equal(requireActorMe(me({ role: "teacher", mustChangePassword: true })).role, "teacher");
});

test("requirePowerful keeps the exact school-services message", () => {
  assert.doesNotThrow(() => requirePowerful(superAdmin, "manage confidential learner support records"));
  assert.doesNotThrow(() => requirePowerful(deputy, "review staff leave requests"));
  assert.throws(() => requirePowerful(admin, "review staff leave requests"), {
    message: "Only the super admin or deputy super admins can review staff leave requests.",
  });
  assert.throws(() => requirePowerful(teacher, "review staff leave requests"), {
    message: "Only the super admin or deputy super admins can review staff leave requests.",
  });
});

const assignments: Assignment[] = [
  { id: "asg_1", userId: "usr_teacher", kind: "class_teacher", gradeId: "grd_1", streamId: "str_1", subjectId: null },
  { id: "asg_2", userId: "usr_teacher", kind: "subject_teacher", gradeId: "grd_1", streamId: null, subjectId: "sub_maths" },
  { id: "asg_3", userId: "usr_other", kind: "class_teacher", gradeId: "grd_1", streamId: "str_2", subjectId: null },
];

test("canAccessStream preserves admin, class, subject, DOS and classOnly scope", () => {
  assert.equal(canAccessStream(superAdmin, [], "str_9"), true);
  assert.equal(canAccessStream(admin, [], "str_9"), true);
  assert.equal(canAccessStream(deputy, [], "str_9"), true);
  assert.equal(canAccessStream(parent, assignments, "str_1"), false);
  assert.equal(canAccessStream(student, assignments, "str_1"), false);

  // Production callers pass only the actor's own assignments
  // (serviceAssignments filters by user_id); the predicate relies on that.
  const mine = assignments.filter((a) => a.userId === teacher.id);
  // Assigned class teacher: own stream only.
  assert.equal(canAccessStream(teacher, mine, "str_1"), true);
  assert.equal(canAccessStream(teacher, mine, "str_2"), false);
  // Subject teacher (no stream on the assignment): any stream for that subject,
  // but not when classOnly is required or for another subject.
  assert.equal(canAccessStream(teacher, mine, "str_2", "sub_maths"), true);
  assert.equal(canAccessStream(teacher, mine, "str_2", "sub_maths", true), false);
  assert.equal(canAccessStream(teacher, mine, "str_2", "sub_english"), false);
  assert.equal(canAccessStream(teacher, mine, "str_2"), false);

  const dos = me({ id: "usr_dos", role: "teacher" });
  const dosAssignments: Assignment[] = [
    { id: "asg_4", userId: "usr_dos", kind: "dos", gradeId: "grd_1", streamId: null, subjectId: null },
  ];
  assert.equal(canAccessStream(dos, dosAssignments, "str_2", undefined, true), true);
  // Unassigned teacher (no assignments of their own) gets nothing.
  assert.equal(canAccessStream(me({ id: "usr_none", role: "teacher" }), [], "str_1", "sub_maths"), false);
});

const scope = { yearId: "y2026", termId: "t3", examId: "exm_1" };
const now = Date.parse("2026-12-18T00:00:00.000Z");

function controlRow(overrides: Partial<MarkControlRow> = {}): MarkControlRow {
  return {
    entry_allowed: true,
    edit_allowed: true,
    reason: "",
    deadline_at: null,
    admins_can_enter: true,
    subject_teachers_can_enter: true,
    class_teachers_can_enter: true,
    class_teachers_all_subjects: true,
    admins_can_edit_locked: false,
    subject_teachers_can_edit_locked: false,
    class_teachers_can_edit_locked: false,
    ...overrides,
  };
}

test("resolveMarkControl: no saved row means everything open, as before", () => {
  const resolved = resolveMarkControl(undefined, scope, now);
  assert.equal(resolved.deadlinePassed, false);
  assert.equal(resolved.entryLocked, false);
  assert.equal(resolved.editLocked, false);
  assert.equal(resolved.note, "");
  assert.deepEqual(resolved.control, {
    yearId: "y2026", termId: "t3", examId: "exm_1",
    entryAllowed: true, editAllowed: true, reason: "", deadlineAt: null,
    adminsCanEnter: true, subjectTeachersCanEnter: true, classTeachersCanEnter: true,
    classTeachersAllSubjects: true, adminsCanEditLocked: false,
    subjectTeachersCanEditLocked: false, classTeachersCanEditLocked: false,
  });
});

test("resolveMarkControl: flags and deadline fold into locks exactly as saveMarks did", () => {
  const entryClosed = resolveMarkControl(controlRow({ entry_allowed: false, reason: "CAT closed" }), scope, now);
  assert.equal(entryClosed.entryLocked, true);
  assert.equal(entryClosed.editLocked, false);
  assert.equal(entryClosed.control.entryAllowed, false);
  assert.equal(entryClosed.control.editAllowed, true);
  assert.equal(entryClosed.note, " (CAT closed)");

  const pastDeadline = resolveMarkControl(controlRow({ deadline_at: "2026-12-17T00:00:00.000Z" }), scope, now);
  assert.equal(pastDeadline.deadlinePassed, true);
  assert.equal(pastDeadline.entryLocked, true);
  assert.equal(pastDeadline.editLocked, true);

  // Deadline exactly at now counts as passed (<=), future deadline does not.
  assert.equal(resolveMarkControl(controlRow({ deadline_at: "2026-12-18T00:00:00.000Z" }), scope, now).deadlinePassed, true);
  assert.equal(resolveMarkControl(controlRow({ deadline_at: "2026-12-19T00:00:00.000Z" }), scope, now).deadlinePassed, false);

  const editClosed = resolveMarkControl(controlRow({ edit_allowed: false, admins_can_edit_locked: true }), scope, now);
  assert.equal(editClosed.entryLocked, false);
  assert.equal(editClosed.editLocked, true);
  assert.equal(editClosed.control.adminsCanEditLocked, true);
});

test("resolved controls drive the existing canEnterMark/canViewMark decisions unchanged", () => {
  const learner: Learner = {
    id: "lrn_1", roll: 1, fullName: "Test Learner", gender: "F",
    gradeId: "grd_1", streamId: "str_1", status: "active",
    publicCode: "code", admissionNumber: null, cohortYear: "2026",
  };
  const open = resolveMarkControl(undefined, scope, now).control;
  const locked = resolveMarkControl(controlRow({ entry_allowed: false, edit_allowed: false }), scope, now).control;

  // Powerful actors bypass locks in saveMarks via isPowerful; canEnterMark agrees.
  assert.equal(canEnterMark(superAdmin, [], learner, "sub_maths", locked, true), true);
  assert.equal(canEnterMark(deputy, [], learner, "sub_maths", locked, true), true);
  // Regular admin: open entry allowed, locked edit only with the override flag.
  assert.equal(canEnterMark(admin, [], learner, "sub_maths", open), true);
  assert.equal(canEnterMark(admin, [], learner, "sub_maths", locked, true), false);
  const adminOverride = resolveMarkControl(controlRow({ admins_can_edit_locked: true }), scope, now).control;
  assert.equal(canEnterMark(admin, [], learner, "sub_maths", adminOverride, true), true);
  // Assigned subject teacher enters when open, not when locked without override.
  assert.equal(canEnterMark(teacher, assignments, learner, "sub_maths", open), true);
  assert.equal(canEnterMark(teacher, assignments, learner, "sub_maths", locked, true), false);
  // Unassigned teacher, parent and student never enter marks.
  assert.equal(canEnterMark(me({ id: "usr_none", role: "teacher" }), assignments, learner, "sub_maths", open), false);
  assert.equal(canEnterMark(parent, assignments, learner, "sub_maths", open), false);
  assert.equal(canEnterMark(student, assignments, learner, "sub_maths", open), false);

  const mark = { learnerId: "lrn_1", subjectId: "sub_maths", examId: "exm_1", score: 50, yearId: "y2026", termId: "t3", gradeId: "grd_1", streamId: "str_1" };
  assert.equal(canViewMark(superAdmin, [], mark, open), true);
  assert.equal(canViewMark(admin, [], mark, open), true);
  assert.equal(canViewMark(teacher, assignments, mark, open), true);
  assert.equal(canViewMark(me({ id: "usr_none", role: "teacher" }), assignments, mark, open), false);
});
