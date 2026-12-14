import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { REPORT_CARD_TEACHER_INITIALS_COLUMN_WIDTH_MM } from "./report-card-pdf-layout.ts";
import { reportMarkSegments } from "./report-card-presentation.ts";

test("full teacher-initials heading fits in the report-card PDF column", () => {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);

  const fullHeadingWidth = doc.getTextWidth("TEACHER INITIALS");
  const availableHeaderWidth = REPORT_CARD_TEACHER_INITIALS_COLUMN_WIDTH_MM - 2.2;

  assert.ok(
    fullHeadingWidth <= availableHeaderWidth,
    `Expected the full heading (${fullHeadingWidth.toFixed(2)} mm) to fit in ${availableHeaderWidth.toFixed(2)} mm`,
  );
});

test("report-card CAT values retain separate mark, level, and points segments", () => {
  assert.deepEqual(reportMarkSegments("82 (ME1 · 4 pts)"), [
    { text: "82", kind: "marks" },
    { text: " (", kind: "neutral" },
    { text: "ME1", kind: "levels" },
    { text: " · ", kind: "neutral" },
    { text: "4 pts", kind: "points" },
    { text: ")", kind: "neutral" },
  ]);
});

test("report-card CAT values with only marks or points still receive the right category", () => {
  assert.deepEqual(reportMarkSegments("76"), [{ text: "76", kind: "marks" }]);
  assert.deepEqual(reportMarkSegments("76 (3 pts)"), [
    { text: "76", kind: "marks" },
    { text: " (", kind: "neutral" },
    { text: "3 pts", kind: "points" },
    { text: ")", kind: "neutral" },
  ]);
});
