import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { REPORT_CARD_LABEL_VALUE_GAP_MM, REPORT_CARD_SPEC, REPORT_CARD_TEACHER_INITIALS_COLUMN_WIDTH_MM, reportCardSummaryValueLayout } from "./report-card-pdf-layout.ts";
import { reportCardPdfMessages } from "./report-card-pdf-messages.ts";
import { DEFAULT_REPORT_CARD_COLORS, defaultReportLevelColors, normalizeReportCardColor, reportCardColors, reportLevelColor, reportLevelColorMap, reportMarkSegments } from "./report-card-presentation.ts";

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
    { text: "ME1", kind: "levels", levelCode: "ME1" },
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

test("downloaded report cards omit both online-only requirements and term greetings", () => {
  assert.deepEqual(reportCardPdfMessages({
    requirements: "Calculator | Geometrical set | Log table",
    greeting: "  JS Teachers wish you a Merry Christmas!  ",
  }), []);
  assert.deepEqual(reportCardPdfMessages({ requirements: "Term-specific items" }), []);
  assert.deepEqual(reportCardPdfMessages({ greeting: "Term-specific greeting" }), []);
});

test("report-card colors default safely when saved values are missing or invalid", () => {
  assert.deepEqual(reportCardColors(), DEFAULT_REPORT_CARD_COLORS);
  assert.deepEqual(reportCardColors({
    reportMarksColor: "not-a-color",
    reportTotalMarksColor: "#12ab",
    reportPointsColor: " #112233",
  }), DEFAULT_REPORT_CARD_COLORS);
});

test("report-card colors normalize valid six-digit hex values to lowercase", () => {
  assert.equal(normalizeReportCardColor("#A1B2C3", "#000000"), "#a1b2c3");
  assert.deepEqual(reportCardColors({
    reportMarksColor: "#AABBCC",
    reportTotalMarksColor: "#010203",
    reportPointsColor: "#FEDCBA",
    reportLevelsColor: "#123456",
    reportPositionColor: "#ABCDEF",
  }), {
    marks: "#aabbcc",
    totalMarks: "#010203",
    points: "#fedcba",
    levels: "#123456",
    positions: "#abcdef",
  });
});

test("each grading code receives a stable distinct default and saved hex overrides are validated", () => {
  const defaults = defaultReportLevelColors(["EE1", "EE2", "EE3"]);
  assert.notEqual(defaults.EE1, defaults.EE2);
  assert.notEqual(defaults.EE2, defaults.EE3);
  const saved = reportLevelColorMap({ reportLevelColors: { EE1: "#AABBCC", EE2: "not-a-color", STALE: "#000000" } }, ["EE1", "EE2"]);
  assert.equal(saved.EE1, "#aabbcc");
  assert.equal(saved.EE2, defaults.EE2);
  assert.equal(saved.STALE, undefined);
  assert.equal(reportLevelColor("EE1", { reportLevelColors: { EE1: "#abcdef" } }, ["EE1", "EE2"]), "#abcdef");
});

test("KJSEA pathway heading and category labels fit in the enlarged PDF panel", () => {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  assert.ok(doc.getTextWidth("KJSEA PATHWAY ESTIMATES") <= 94);
  doc.setFontSize(5);
  for (const label of ["ARTS & SPORTS", "SOCIAL SCIENCES", "STEM"]) {
    assert.ok(doc.getTextWidth(label) <= 30, `${label} should fit in its pathway score column`);
  }
});

test("shared report-card spec pins page geometry and column widths", async () => {
  const { REPORT_CARD_SPEC, reportCardColumns } = await import("./report-card-pdf-layout.ts");
  assert.equal(REPORT_CARD_SPEC.pageWidthMm, 297);
  assert.equal(REPORT_CARD_SPEC.pageHeightMm, 210);
  assert.equal(REPORT_CARD_SPEC.table.y, 88);
  assert.equal(REPORT_CARD_SPEC.table.rowHeight, 6.3);
  // 2 exams, no rank/initials: subject 58, cats capped 30, avg/points 14,
  // level 15, remarks absorbs the rest of the 281mm table.
  const cols = reportCardColumns(["CAT 1", "CAT 2"], false, false);
  assert.deepEqual(cols.headers, ["SUBJECT", "CAT 1", "CAT 2", "AVG", "POINTS", "LEVEL", "REMARKS"]);
  assert.deepEqual(cols.widths, [58, 30, 30, 14, 14, 15, 120]);
  assert.equal(cols.widths.reduce((a, b) => a + b, 0), 281);
  const ranked = reportCardColumns(["CAT 1"], true, true);
  assert.deepEqual(ranked.headers, ["SUBJECT", "CAT 1", "AVG", "POINTS", "LEVEL", "POS", "REMARKS", "TEACHER INITIALS"]);
  assert.equal(ranked.widths.reduce((a, b) => a + b, 0), 281);
});

test("QR caption under the downloaded report QR code reads SCAN & OPEN REPORT and fits", () => {
  assert.equal(REPORT_CARD_SPEC.qrCaption, "SCAN & OPEN REPORT");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFont("helvetica", "bold");
  let size = 5.4;
  doc.setFontSize(size);
  while (size > 3.8 && doc.getTextWidth(REPORT_CARD_SPEC.qrCaption) > REPORT_CARD_SPEC.qr.size + 2) {
    size -= 0.2;
    doc.setFontSize(size);
  }
  assert.ok(doc.getTextWidth(REPORT_CARD_SPEC.qrCaption) <= REPORT_CARD_SPEC.qr.size + 2);
  // Caption baseline sits below the QR and above the subject table.
  const captionY = REPORT_CARD_SPEC.qr.y + REPORT_CARD_SPEC.qr.size + 3;
  assert.ok(captionY < REPORT_CARD_SPEC.table.y);
});


test("summary values keep a visible gap after long labels", () => {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  const labelX = REPORT_CARD_SPEC.summaryBox.x + 3;
  for (const label of ["POSITION", "TOTAL POINTS", "LEVEL", "REMARKS"]) {
    const layout = reportCardSummaryValueLayout(doc.getTextWidth(label));
    assert.ok(layout.x >= labelX + doc.getTextWidth(label) + REPORT_CARD_LABEL_VALUE_GAP_MM, label);
    assert.ok(layout.x + layout.width <= REPORT_CARD_SPEC.summaryBox.x + REPORT_CARD_SPEC.summaryBox.width, label);
  }
});
