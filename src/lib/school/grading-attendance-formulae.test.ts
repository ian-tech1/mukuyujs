import assert from "node:assert/strict";
import test from "node:test";
import { bandFor, buildBoards, type Band, type Exam, type Learner, type Mark, type Profile, type Subject } from "./model.ts";
import { noteHasContent, reportFootnote } from "./extras.ts";

/**
 * Worked examples for the EXISTING grading-band and attendance behaviour.
 * These tests encode current behaviour; they do not change any calculation.
 *
 * Seeded grading bands (initial seed in `migrations/0002_school.sql`,
 * `insert into grading_bands ... on conflict (min_score) do nothing`).
 * Bands are editable by admins afterwards (`saveBands` in `api.ts`), so the
 * live database may differ — this fixture is the seeded configuration, used
 * to pin `bandFor`/`buildBoards` behaviour at every threshold.
 */
const seededBands: Band[] = [
  { minScore: 90, code: "EE1", points: 8, subjectRemark: "Exceptional; Exceeds expectations", headRemark: "Excellent-you are on track", classRemark: "Excellent" },
  { minScore: 75, code: "EE2", points: 7, subjectRemark: "Very strong performance", headRemark: "Very good-keep up the momentum", classRemark: "Good performance-keep improving" },
  { minScore: 58, code: "ME1", points: 6, subjectRemark: "Solid understanding", headRemark: "Good performance-keep improving", classRemark: "Keep aiming higher" },
  { minScore: 41, code: "ME2", points: 5, subjectRemark: "Partial achievement", headRemark: "Fair performance-good effort", classRemark: "You are capable of doing better" },
  { minScore: 31, code: "AE1", points: 4, subjectRemark: "Limited achievement", headRemark: "Below your limits- put in more efforts", classRemark: "Work harder" },
  { minScore: 21, code: "AE2", points: 3, subjectRemark: "Very limited", headRemark: "Below average-focus on understanding concepts", classRemark: "Aim higher" },
  { minScore: 11, code: "BE1", points: 2, subjectRemark: "Poor performance", headRemark: "Minimal achievements-work on basics", classRemark: "Aim higher" },
  { minScore: 1, code: "BE2", points: 1, subjectRemark: "Extremely weak", headRemark: "Below average-focus on understanding concepts", classRemark: "Focus on the basics" },
];

test("seeded grading bands: every threshold and the score just below it", () => {
  // [score, expected code, expected points] — threshold itself earns the band,
  // one mark below drops to the next band down.
  const cases: Array<[number, string, number]> = [
    [100, "EE1", 8],
    [90, "EE1", 8],
    [89, "EE2", 7],
    [75, "EE2", 7],
    [74, "ME1", 6],
    [58, "ME1", 6],
    [57, "ME2", 5],
    [41, "ME2", 5],
    [40, "AE1", 4],
    [31, "AE1", 4],
    [30, "AE2", 3],
    [21, "AE2", 3],
    [20, "BE1", 2],
    [11, "BE1", 2],
    [10, "BE2", 1],
    [1, "BE2", 1],
    // Below the lowest seeded band (minScore 1) the lowest band still applies:
    // a genuine 0 is BE2, never "no band".
    [0, "BE2", 1],
  ];
  for (const [score, code, points] of cases) {
    const band = bandFor(score, seededBands);
    assert.equal(band?.code, code, `score ${score}`);
    assert.equal(band?.points, points, `score ${score}`);
  }
});

test("bandFor epsilon, ordering, and empty/NaN behaviour", () => {
  // A hair below a threshold (within 1e-9) still earns the higher band, so
  // floating-point averages like 74.9999999995 grade as EE2, not ME1.
  assert.equal(bandFor(75 - 5e-10, seededBands)?.code, "EE2");
  assert.equal(bandFor(74.99, seededBands)?.code, "ME1");
  // Input order does not matter; bands are sorted by minScore descending.
  const shuffled = [...seededBands].reverse();
  assert.equal(bandFor(90, shuffled)?.code, "EE1");
  assert.equal(bandFor(0, shuffled)?.code, "BE2");
  // No bands configured, or a NaN score, yields no band.
  assert.equal(bandFor(90, []), null);
  assert.equal(bandFor(Number.NaN, seededBands), null);
});

const learner: Learner = {
  id: "l1", roll: 1, fullName: "TEST Learner", gender: "FEMALE",
  gradeId: "g7", streamId: "g7n", status: "active", publicCode: "",
  admissionNumber: null, cohortYear: "2026",
};
const subjects: Subject[] = [
  { id: "math", name: "Mathematics", shortName: "MATH", sort: 1 },
  { id: "english", name: "English", shortName: "ENG", sort: 2 },
];
const exams: Exam[] = [
  { id: "cat1", name: "CAT 1", code: "CAT1", sort: 1 },
  { id: "cat2", name: "CAT 2", code: "CAT2", sort: 2 },
];
function mark(subjectId: string, examId: string, score: number): Mark {
  return { learnerId: "l1", subjectId, examId, score, yearId: "y2026", termId: "t1", gradeId: "g7", streamId: "g7n" };
}

test("worked example: subject averages, overall level and points with seeded bands", () => {
  // Maths 80 + 60 -> avg 70 (ME1, 6 pts). English 90, CAT 2 missing ->
  // avg 90 (EE1, 8 pts); the missing mark is excluded, never counted as 0.
  const [row] = buildBoards(
    [learner],
    [mark("math", "cat1", 80), mark("math", "cat2", 60), mark("english", "cat1", 90)],
    subjects,
    exams,
    seededBands,
  );
  assert.equal(row.cells[0].avg, 70);
  assert.equal(row.cells[0].level, "ME1");
  assert.equal(row.cells[0].points, 6);
  assert.equal(row.cells[1].avg, 90);
  assert.equal(row.cells[1].level, "EE1");
  assert.equal(row.cells[1].points, 8);
  // Exam totals/means count present scores only.
  assert.equal(row.totals.cat1, 170);
  assert.equal(row.means.cat1, 85);
  assert.equal(row.totals.cat2, 60);
  assert.equal(row.means.cat2, 60);
  // avgTotal sums subject averages; avgMean divides by subjects WITH an
  // average (160 / 2 = 80 -> EE2). Total points sum subject band points.
  assert.equal(row.avgTotal, 160);
  assert.equal(row.avgMean, 80);
  assert.equal(row.level, "EE2");
  assert.equal(row.levelPoints, 7);
  assert.equal(row.totalPoints, 14);
});

test("worked example: one marked subject sets the overall level on its own", () => {
  // Only Maths 41 recorded -> avgMean 41 -> ME2; English missing entirely
  // does not drag the mean down.
  const [row] = buildBoards([learner], [mark("math", "cat1", 41)], subjects, exams, seededBands);
  assert.equal(row.avgMean, 41);
  assert.equal(row.level, "ME2");
  assert.equal(row.totalPoints, 5);
  // No marks at all -> no mean, no level, no points.
  const [blank] = buildBoards([learner], [], subjects, exams, seededBands);
  assert.equal(blank.avgMean, null);
  assert.equal(blank.level, null);
  assert.equal(blank.totalPoints, null);
});

/**
 * Attendance: there is currently NO attendance-percentage formula anywhere
 * in the portal (checked reports/analysis/school-services views, `pdf.ts`,
 * `extras.ts`, exports). Term-note days present/expected are entered manually
 * (whole numbers 0-366, present <= expected — `saveTermNote` in `api.ts`) and
 * printed as a plain fraction; daily attendance statuses
 * (present/absent/late/excused) are shown as separate counts. These tests pin
 * that display behaviour so a future percentage is a deliberate, approved
 * change — including a decision on how late/excused count — not an accident.
 */
const profile = {
  showSubjectSpotlight: false,
  showPreviousTerm: false,
  showAttendance: true,
} as unknown as Profile;

function footnote(daysPresent: number | null, daysExpected: number | null): string {
  const [row] = buildBoards([learner], [mark("math", "cat1", 80)], subjects, exams, seededBands);
  return reportFootnote(profile, row, subjects, {
    initials: {},
    previousMean: null,
    termNote: {
      learnerId: "l1", yearId: "y2026", termId: "t1",
      daysPresent, daysExpected, conduct: "", comment: "",
    },
    customRemarks: {},
    pathwayScores: null,
    pathwayEstimate: null,
  });
}

test("attendance term note prints as days present/expected, with no percentage", () => {
  assert.equal(footnote(18, 20), "Attendance 18/20");
  assert.equal(footnote(20, 20), "Attendance 20/20");
  assert.equal(footnote(0, 20), "Attendance 0/20");
  // A missing side prints as an em dash, still with no computed percentage.
  assert.equal(footnote(18, null), "Attendance 18/—");
  assert.equal(footnote(null, 20), "Attendance —/20");
  assert.ok(!footnote(18, 20).includes("%"));
});

test("attendance note content detection", () => {
  const base = { learnerId: "l1", yearId: "y2026", termId: "t1", conduct: "", comment: "" };
  assert.equal(noteHasContent({ ...base, daysPresent: 18, daysExpected: 20 }), true);
  assert.equal(noteHasContent({ ...base, daysPresent: 0, daysExpected: null }), true);
  assert.equal(noteHasContent({ ...base, daysPresent: null, daysExpected: null }), false);
  assert.equal(
    noteHasContent({ ...base, daysPresent: null, daysExpected: null, conduct: "Good" }),
    true,
  );
});
