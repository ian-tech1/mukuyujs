import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ANALYSIS_EXPORT_SETTINGS, normalizeAnalysisExportSettings } from "./analysis-export-settings.ts";
import { spreadsheetCsvCell } from "./csv.ts";

test("analysis export settings use usable defaults for missing or invalid saved data", () => {
  assert.deepEqual(normalizeAnalysisExportSettings(null), DEFAULT_ANALYSIS_EXPORT_SETTINGS);
  assert.deepEqual(normalizeAnalysisExportSettings("bad data"), DEFAULT_ANALYSIS_EXPORT_SETTINGS);
});

test("analysis export settings retain supported selections and normalize invalid fields", () => {
  assert.deepEqual(normalizeAnalysisExportSettings({
    format: "subject-levels-pdf",
    orientation: "portrait",
    includeUnmarked: false,
    includeAnalytics: false,
    includeSubjectLevels: false,
    includeSubjectPoints: true,
    ignored: "field",
  }), {
    format: "subject-levels-pdf",
    orientation: "portrait",
    includeUnmarked: false,
    includeAnalytics: false,
    includeSubjectLevels: false,
    includeSubjectPoints: true,
  });
  assert.deepEqual(normalizeAnalysisExportSettings({ format: "unknown", orientation: "diagonal" }), DEFAULT_ANALYSIS_EXPORT_SETTINGS);
});

test("analysis export settings retain the points-only merit-list format", () => {
  assert.equal(normalizeAnalysisExportSettings({ format: "points-only-pdf" }).format, "points-only-pdf");
});

test("CSV cells neutralize formula-like text and correctly quote ordinary content", () => {
  for (const value of ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1:A2)", "\t=1+1"]) {
    assert.match(spreadsheetCsvCell(value), /^"'/);
  }
  assert.equal(spreadsheetCsvCell("A \"quoted\" learner"), '"A ""quoted"" learner"');
  assert.equal(spreadsheetCsvCell(87), '"87"');
  assert.equal(spreadsheetCsvCell(null), '""');
});
