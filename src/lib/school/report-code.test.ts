import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeReportCode, resolveReportCode } from "./report-code.ts";

const learners = [
  { id: "learner-a", publicCode: "ab12cd34", roll: 7 },
  { id: "learner-b", publicCode: "ef56gh78", roll: 8 },
];

test("stable public codes resolve as before, ignoring case and surrounding whitespace", () => {
  assert.equal(resolveReportCode(learners, " AB12CD34 ")?.id, "learner-a");
});

test("roll numbers are not accepted as public report links", () => {
  assert.equal(normalizeReportCode("7"), null);
  assert.equal(resolveReportCode(learners, " 7 "), null);
});

test("numeric public codes resolve by code, never by matching roll", () => {
  const numericCodeLearner = { id: "learner-c", publicCode: "12345678", roll: 999 };
  assert.equal(normalizeReportCode("12345678"), "12345678");
  assert.equal(resolveReportCode([...learners, numericCodeLearner], "12345678")?.id, "learner-c");
  assert.equal(resolveReportCode(learners, "00000007"), null);
});

test("unknown and malformed codes do not resolve", () => {
  assert.equal(normalizeReportCode("not-a-code"), null);
  assert.equal(normalizeReportCode("12345678901"), "12345678901");
  assert.equal(normalizeReportCode("1234567890123"), null);
  assert.equal(resolveReportCode(learners, "not-a-code"), null);
  assert.equal(resolveReportCode(learners, "99999999999999999999999"), null);
});
