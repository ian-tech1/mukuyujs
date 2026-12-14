import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { REPORT_CARD_TEACHER_INITIALS_COLUMN_WIDTH_MM } from "./report-card-pdf-layout.ts";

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
