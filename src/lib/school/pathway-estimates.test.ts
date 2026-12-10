import assert from "node:assert/strict";
import test from "node:test";
import { calculatePathwayEstimate } from "./pathway-estimates.ts";
import type { Grade, Mark, Subject } from "./model.ts";

const grades: Grade[] = [
  { id: "g7", name: "Grade 7", level: 7, reportTitle: "" },
  { id: "g8", name: "Grade 8", level: 8, reportTitle: "" },
];
const subjects: Subject[] = [
  { id: "math", name: "Mathematics", shortName: "MATH", sort: 1 },
  { id: "science", name: "Integrated Science", shortName: "SCI", sort: 2 },
  { id: "english", name: "English", shortName: "ENG", sort: 3 },
  { id: "kis", name: "Kiswahili", shortName: "KIS", sort: 4 },
  { id: "creative", name: "Creative Arts and Sports", shortName: "CAS", sort: 5 },
];
function mark(subjectId: string, score: number, examId: string, yearId = "y", termId = "t", gradeId = "g7"): Mark {
  return { learnerId: "l1", subjectId, score, examId, yearId, termId, gradeId, streamId: "s" };
}

test("maps curriculum subjects and averages repeated assessments within a period", () => {
  const result = calculatePathwayEstimate({
    learnerId: "l1", subjects, grades,
    marks: [mark("math", 80, "cat1"), mark("math", 60, "cat2"), mark("science", 80, "cat1"), mark("english", 70, "cat1"), mark("kis", 50, "cat1"), mark("creative", 90, "cat1")],
    now: "2026-12-10T00:00:00.000Z",
  });
  assert.equal(result?.values.stem?.score, 56.25);
  assert.equal(result?.values.socialSciences?.score, 45);
  assert.equal(result?.values.artsSports?.score, 67.5);
  assert.equal(result?.values.stem?.assessments, 3);
  assert.equal(result?.calculatedAt, "2026-12-10T00:00:00.000Z");
});

test("does not treat missing learning areas as zero and requires enough STEM subjects", () => {
  const result = calculatePathwayEstimate({
    learnerId: "l1", subjects, grades,
    marks: [mark("math", 80, "cat1"), mark("creative", 90, "cat1")],
  });
  assert.equal(result?.values.stem, null);
  assert.equal(result?.values.artsSports?.score, 67.5);
});

test("gives later grade records more weight", () => {
  const result = calculatePathwayEstimate({
    learnerId: "l1", subjects, grades,
    marks: [mark("math", 100, "cat1", "y7", "t", "g7"), mark("science", 100, "cat1", "y7", "t", "g7"), mark("math", 0, "cat1", "y8", "t", "g8"), mark("science", 0, "cat1", "y8", "t", "g8")],
  });
  assert.equal(result?.values.stem?.score, 30);
  assert.match(result?.coverage ?? "", /Grades 7–8/);
});
