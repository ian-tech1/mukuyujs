import assert from "node:assert/strict";
import test from "node:test";
import { buildLongitudinalProgressCsv } from "./progress-export.ts";

test("longitudinal export groups once, keeps period order, and labels missing subjects without treating them as zero", () => {
  const csv = buildLongitudinalProgressCsv({
    learner: { id: "learner-1", fullName: "A Learner", admissionNumber: "A01", gradeId: "g8", streamId: "s8" },
    marks: [
      { learnerId: "learner-1", subjectId: "math", examId: "e3", score: 90, yearId: "y2", termId: "t1" },
      { learnerId: "learner-1", subjectId: "math", examId: "e2", score: 60, yearId: "y1", termId: "t1" },
      { learnerId: "learner-1", subjectId: "english", examId: "e2", score: 90, yearId: "y1", termId: "t1" },
      { learnerId: "another-learner", subjectId: "math", examId: "e2", score: 10, yearId: "y1", termId: "t1" },
      { learnerId: "learner-1", subjectId: "math", examId: "e1", score: 80, yearId: "y1", termId: "t1" },
    ],
    years: [{ id: "y1", name: "2025", sort: 1 }, { id: "y2", name: "2026", sort: 2 }],
    terms: [{ id: "t1", name: "Term 1", sort: 1 }],
    subjects: [
      { id: "math", name: "Mathematics", shortName: "MATH", sort: 1 },
      { id: "english", name: "English", shortName: "ENG", sort: 2 },
      { id: "science", name: "Science", shortName: "SCI", sort: 3 },
    ],
    grades: [{ id: "g7", name: "Grade 7", level: 7, reportTitle: "" }, { id: "g8", name: "Grade 8", level: 8, reportTitle: "" }],
    streams: [
      { id: "s7", gradeId: "g7", name: "Blue", classTeacherLabel: "", sort: 1 },
      { id: "s8", gradeId: "g8", name: "Gold", classTeacherLabel: "", sort: 1 },
    ],
    placements: [
      { learnerId: "learner-1", yearId: "y1", gradeId: "g7", streamId: "s7" },
      { learnerId: "learner-1", yearId: "y2", gradeId: "g8", streamId: "s8" },
    ],
  });

  assert.deepEqual(csv, [
    ["Learner", "Admission number", "Academic year", "Term", "Grade at assessment", "Stream at assessment", "Subject", "Mean score", "Overall period mean", "Change from previous recorded period"],
    ["A Learner", "A01", "2025", "Term 1", "Grade 7", "Blue", "Mathematics", "70.0", "80.0", ""],
    ["A Learner", "A01", "2025", "Term 1", "Grade 7", "Blue", "English", "90.0", "80.0", ""],
    ["A Learner", "A01", "2025", "Term 1", "Grade 7", "Blue", "Science", "Not recorded", "80.0", ""],
    ["A Learner", "A01", "2026", "Term 1", "Grade 8", "Gold", "Mathematics", "90.0", "90.0", "10.0"],
    ["A Learner", "A01", "2026", "Term 1", "Grade 8", "Gold", "English", "Not recorded", "90.0", "10.0"],
    ["A Learner", "A01", "2026", "Term 1", "Grade 8", "Gold", "Science", "Not recorded", "90.0", "10.0"],
  ]);
});
