import assert from "node:assert/strict";
import test from "node:test";
import { activeExamsForPeriod } from "./dashboard-assessments.ts";

const exams = [
  { id: "e2", name: "CAT 2", code: "C2", sort: 2 },
  { id: "e1", name: "CAT 1", code: "C1", sort: 1 },
  { id: "final", name: "Final", code: "F", sort: 3 },
];
const assessments = [
  { yearId: "2026", termId: "t1", examId: "e1", active: true },
  { yearId: "2026", termId: "t1", examId: "e2", active: false },
  { yearId: "2026", termId: "t2", examId: "final", active: true },
];

test("activeExamsForPeriod uses active exams from the selected year and term", () => {
  assert.deepEqual(activeExamsForPeriod(exams, assessments, "2026", "t1").map(({ id }) => id), ["e1"]);
  assert.deepEqual(activeExamsForPeriod(exams, assessments, "2026", "t2").map(({ id }) => id), ["final"]);
});

test("activeExamsForPeriod retains all sorted exams when the period is unconfigured", () => {
  assert.deepEqual(activeExamsForPeriod(exams, assessments, "2025", "t1").map(({ id }) => id), ["e1", "e2", "final"]);
  assert.deepEqual(activeExamsForPeriod(exams, [], "2026", "t1").map(({ id }) => id), ["e1", "e2", "final"]);
});
