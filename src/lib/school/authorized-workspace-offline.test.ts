import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "./model";
import { createAuthorizedWorkspaceHandoff } from "./authorized-workspace-offline.ts";

function sampleWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    me: { id: "staff-129", email: "staff@example.test", fullName: "Example Staff", role: "teacher", active: true, mustChangePassword: false, learnerId: null, privSettings: false, privStaff: false, privImport: false, privCalendar: false, isDeputy: false },
    roleAccess: {} as Workspace["roleAccess"],
    profile: {} as Workspace["profile"],
    grades: [{ id: "grade-1", name: "Grade 1", level: 1, reportTitle: "Grade 1" }],
    streams: [{ id: "stream-1", gradeId: "grade-1", name: "A", classTeacherLabel: "Class Teacher", sort: 1, classTeacherInitials: "EX" }],
    subjects: [{ id: "subject-1", name: "Mathematics", shortName: "Math", sort: 1 }],
    exams: [{ id: "exam-1", name: "Term Test", code: "TT1", sort: 1 }],
    bands: [{ minScore: 80, code: "EE", points: 4, subjectRemark: "Excellent", headRemark: "Excellent", classRemark: "Excellent" }],
    years: [{ id: "year-2026", name: "2026", sort: 1 }],
    terms: [{ id: "term-1", name: "Term 1", sort: 1 }],
    termAssessments: [], markControls: [],
    calendars: [{ yearId: "year-2026", termId: "term-1", closingDate: "2026-04-10", openingDate: "2026-05-04", reportTitle: "Term 1 Report", requirements: "Bring exercise books", catNote: "CATs start Monday", greeting: "Welcome back" }],
    learners: [{ id: "learner-1", roll: 1, fullName: "Example Learner", gender: "female", gradeId: "grade-1", streamId: "stream-1", status: "active", publicCode: "ABCD1234", admissionNumber: null, cohortYear: "year-2026" }],
    placements: [{ learnerId: "learner-1", yearId: "year-2026", gradeId: "grade-1", streamId: "stream-1" }],
    marks: [{ learnerId: "learner-1", subjectId: "subject-1", examId: "exam-1", score: 86, yearId: "year-2026", termId: "term-1", status: "recorded", updatedAt: "2026-12-01T10:00:00Z", updatedBy: "staff-129", updatedByName: "Example Staff" }],
    assignments: [], subjectTeacherSlots: [],
    termNotes: [{ learnerId: "learner-1", yearId: "year-2026", termId: "term-1", daysPresent: 18, daysExpected: 20, conduct: "Good", comment: "Keep it up" }],
    subjectRemarks: [], timetablePeriods: [], timetableEntries: [], timetableRooms: [], timetableAvailability: [], timetableRequirements: [], subjectConstraints: [], teacherContracts: [], classConstraints: [], lessonRelations: [], timetableVersions: [], timetableStates: [], timetableAdminsCanEdit: false, timetableStaffAssignmentsEnabled: false, staff: [], childIds: [], familyReports: null,
    ...overrides,
  } as Workspace;
}

test("handoff keeps the session Workspace and emits only the strict Android read-only record fields", () => {
  const workspace = sampleWorkspace();
  const handoff = createAuthorizedWorkspaceHandoff(workspace);

  assert.equal(handoff.actorId, "staff-129");
  assert.equal(handoff.workspace, workspace);
  assert.equal(handoff.offlineSnapshot.learners.length, 1);
  assert.deepEqual(handoff.offlineSnapshot.dailyAttendance, []);
  assert.deepEqual(Object.keys(handoff.offlineSnapshot.marks[0]).sort(), [
    "examId", "gradeId", "learnerId", "score", "status", "streamId", "subjectId", "termId", "yearId",
  ].sort());
  assert.equal(handoff.offlineSnapshot.marks[0].gradeId, "grade-1");
  assert.equal(handoff.offlineSnapshot.learnerTermNotes[0].daysPresent, 18);
});

test("calendar rows keep catNote/greeting in the Workspace but the snapshot termDates carry only approved fields", () => {
  const workspace = sampleWorkspace();
  const handoff = createAuthorizedWorkspaceHandoff(workspace);

  assert.deepEqual(handoff.offlineSnapshot.termDates, [{
    yearId: "year-2026",
    termId: "term-1",
    closingDate: "2026-04-10",
    openingDate: "2026-05-04",
    reportTitle: "Term 1 Report",
    requirements: "Bring exercise books",
  }]);
  assert.deepEqual(Object.keys(handoff.offlineSnapshot.termDates[0]).sort(), [
    "closingDate", "openingDate", "reportTitle", "requirements", "termId", "yearId",
  ].sort());
  // The preserved Workspace is untouched, so the portal still sees both fields.
  assert.equal(handoff.workspace.calendars[0].catNote, "CATs start Monday");
  assert.equal(handoff.workspace.calendars[0].greeting, "Welcome back");
  // Same extra-field guard for streams: classTeacherInitials stays out.
  assert.deepEqual(Object.keys(handoff.offlineSnapshot.streams[0]).sort(), [
    "classTeacherLabel", "gradeId", "id", "name", "sort",
  ].sort());
});

test("inactive accounts and accounts requiring a password change cannot prepare an offline handoff", () => {
  assert.throws(() => createAuthorizedWorkspaceHandoff(sampleWorkspace({
    me: { ...sampleWorkspace().me, active: false },
  })), /not eligible/);
  assert.throws(() => createAuthorizedWorkspaceHandoff(sampleWorkspace({
    me: { ...sampleWorkspace().me, mustChangePassword: true },
  })), /not eligible/);
});
