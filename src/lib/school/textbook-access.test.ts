import assert from "node:assert/strict";
import test from "node:test";
import type { Assignment, Me, Role } from "./model.ts";
import {
  canAssignTextbook,
  canAssignTextbookToAll,
  canDeleteTextbookAssignment,
  canViewTextbookAssignment,
  toggleTextbookLearnerGroupSelection,
  visibleViews,
} from "./model.ts";
import { DEFAULT_ROLE_ACCESS } from "./role-access.ts";

function actor(role: Role, id = "teacher-1"): Me {
  return {
    id,
    email: `${id}@school.test`,
    fullName: id,
    role,
    active: true,
    learnerId: null,
    privSettings: false,
    privStaff: false,
    privImport: false,
    privCalendar: false,
    isDeputy: false,
  };
}

const learner = { gradeId: "g7", streamId: "g7n" };
const assignment = (overrides: Partial<Assignment> = {}): Assignment => ({
  id: "a1",
  userId: "teacher-1",
  kind: "class_teacher",
  gradeId: "g7",
  streamId: "g7n",
  subjectId: null,
  ...overrides,
});

test("textbooks appear for students and teachers but not parents", () => {
  assert.ok(visibleViews(actor("student"), DEFAULT_ROLE_ACCESS).includes("textbooks"));
  assert.ok(visibleViews(actor("teacher"), DEFAULT_ROLE_ACCESS).includes("textbooks"));
  assert.ok(!visibleViews(actor("parent"), DEFAULT_ROLE_ACCESS).includes("textbooks"));
});

test("textbooks sit directly beside the dashboard shortcut", () => {
  const teacherViews = visibleViews(actor("teacher"), DEFAULT_ROLE_ACCESS);
  assert.equal(teacherViews[0], "home");
  assert.equal(teacherViews[1], "textbooks");
  const adminViews = visibleViews(actor("admin"), DEFAULT_ROLE_ACCESS);
  assert.equal(adminViews[1], "textbooks");
  const studentViews = visibleViews(actor("student"), DEFAULT_ROLE_ACCESS);
  assert.equal(studentViews[0], "results");
  assert.equal(studentViews[1], "textbooks");
});

test("class teachers can assign only in their own stream", () => {
  assert.equal(canAssignTextbook(actor("teacher"), [assignment()], learner), true);
  assert.equal(
    canAssignTextbook(actor("teacher"), [assignment()], { gradeId: "g7", streamId: "g7s" }),
    false,
  );
  assert.equal(
    canAssignTextbook(actor("teacher"), [assignment({ gradeId: "g8" })], learner),
    false,
  );
});

test("a shared textbook batch is allowed only when every learner is in scope", () => {
  assert.equal(canAssignTextbookToAll(actor("teacher"), [assignment()], [learner, learner]), true);
  assert.equal(
    canAssignTextbookToAll(
      actor("teacher"),
      [assignment()],
      [learner, { gradeId: "g7", streamId: "g7s" }],
    ),
    false,
  );
  assert.equal(canAssignTextbookToAll(actor("teacher"), [assignment()], []), false);
});

test("subject teachers require their assigned subject and class scope", () => {
  const subjectAssignment = assignment({
    kind: "subject_teacher",
    streamId: null,
    subjectId: "math",
  });
  assert.equal(canAssignTextbook(actor("teacher"), [subjectAssignment], learner, "math"), true);
  assert.equal(canAssignTextbook(actor("teacher"), [subjectAssignment], learner, "eng"), false);
  assert.equal(
    canAssignTextbook(
      actor("teacher"),
      [assignment({ ...subjectAssignment, gradeId: "g8" })],
      learner,
      "math",
    ),
    false,
  );
});

test("DOS scope and assigned teacher identity are enforced", () => {
  assert.equal(
    canAssignTextbook(
      actor("teacher"),
      [assignment({ kind: "dos", streamId: null, subjectId: null })],
      learner,
    ),
    true,
  );
  assert.equal(
    canAssignTextbook(
      actor("teacher"),
      [assignment({ kind: "dos", gradeId: "g8", streamId: null, subjectId: null })],
      learner,
    ),
    false,
  );
  assert.equal(
    canAssignTextbook(actor("teacher"), [assignment({ userId: "another-teacher" })], learner),
    false,
  );
  assert.equal(
    canAssignTextbook({ ...actor("teacher"), active: false }, [assignment()], learner),
    false,
  );
});

test("school administrators can assign, but students cannot", () => {
  assert.equal(canAssignTextbook(actor("admin"), [], learner), true);
  assert.equal(canAssignTextbook(actor("student"), [], learner), false);
});

test("students can view only textbook assignments for their server-linked learner ID", () => {
  const student = { ...actor("student"), learnerId: "learner-a" };
  assert.equal(canViewTextbookAssignment(student, [], learner, "learner-a"), true);
  assert.equal(canViewTextbookAssignment(student, [], learner, "learner-b"), false);
  assert.equal(
    canViewTextbookAssignment({ ...student, learnerId: null }, [], learner, "learner-a"),
    false,
  );
});

test("only the assigning teacher or an administrator can revoke a book", () => {
  assert.equal(canDeleteTextbookAssignment(actor("teacher"), "teacher-1", true), true);
  assert.equal(canDeleteTextbookAssignment(actor("teacher"), "teacher-2", true), false);
  assert.equal(canDeleteTextbookAssignment(actor("teacher"), "teacher-1", false), false);
  assert.equal(canDeleteTextbookAssignment(actor("admin"), "teacher-2", true), true);
  assert.equal(canDeleteTextbookAssignment(actor("student"), "teacher-1", true), false);
  assert.equal(
    canDeleteTextbookAssignment({ ...actor("teacher"), active: false }, "teacher-1", true),
    false,
  );
});

test("group selection adds, completes, and toggles off class selections safely", () => {
  assert.deepEqual(toggleTextbookLearnerGroupSelection(["a"], ["a", "b"]), ["a", "b"]);
  assert.deepEqual(toggleTextbookLearnerGroupSelection(["a", "b"], ["a", "b"]), []);
  assert.deepEqual(toggleTextbookLearnerGroupSelection(["a", "outside"], ["a", "b"]), ["a", "outside", "b"]);
  assert.deepEqual(toggleTextbookLearnerGroupSelection(["a"], ["b", "b"]), ["a", "b"]);
});

test("group selection respects the maximum recipient limit without partial changes", () => {
  assert.equal(toggleTextbookLearnerGroupSelection(["a"], ["b", "c"], 2), null);
  assert.deepEqual(toggleTextbookLearnerGroupSelection(["a", "b"], ["a", "b"], 2), []);
});
