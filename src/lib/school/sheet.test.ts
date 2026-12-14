import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { marksFromMatrix, parseEnteredScore, readXlsxMatrix, writeXlsxFromMatrix } from "./sheet.ts";

test("mark import accepts learner name without admission number", () => {
  const rows = marksFromMatrix([["Learner Name", "Mathematics", "English"], ["Amina Yusuf", "78", "81"]]);
  assert.deepEqual(rows[0], { admissionNumber: "", fullName: "Amina Yusuf", scores: { Mathematics: 78, English: 81 } });
});

test("mark import preserves malformed nonblank scores as invalid while intentional blanks remain empty", () => {
  const rows = marksFromMatrix([["Learner Name", "Mathematics", "English"], ["Amina Yusuf", "not a mark", ""]]);
  assert.equal(rows[0].scores.Mathematics, "not a mark");
  assert.equal(Object.hasOwn(rows[0].scores, "English"), false);
});

test("live score preview converts using the configured subject maximum", () => {
  assert.equal(parseEnteredScore("34", 50), 68);
  assert.equal(parseEnteredScore("34/50", 50), 68);
  assert.equal(parseEnteredScore("", 50), null);
});

test("mark import accepts admission number without learner name", () => {
  const rows = marksFromMatrix([["Admission Number", "Mathematics"], ["MKS-2026-12345", "78"]]);
  assert.deepEqual(rows[0], { admissionNumber: "MKS-2026-12345", fullName: "", scores: { Mathematics: 78 } });
});

test("mark import retains every subject and converts obtained/maximum scores", () => {
  const rows = marksFromMatrix([
    ["Admission No.", "Learner Name", "Mathematics (100)", "English Score", "Integrated Science", "Social Studies", "Total", "Teacher"],
    ["MKS-2026-12345", "Amina Yusuf", "42/50", "81", "33/40", "76", "232", "Teacher A"],
  ]);
  assert.deepEqual(rows[0], {
    admissionNumber: "MKS-2026-12345",
    fullName: "Amina Yusuf",
    scores: { "Mathematics (100)": 84, "English Score": 81, "Integrated Science": 82.5, "Social Studies": 76 },
  });
});

test("mark import finds the learner header below a school title and retains common subject columns", () => {
  const rows = marksFromMatrix([
    ["Mukuyu Junior School — End Term Marks"],
    ["Admission No.", "Learner Name", "English", "Science", "Creative Arts", "Agriculture", "Pretech"],
    ["MKS-2026-12345", "Amina Yusuf", "81", "76", "84", "73", "79"],
  ]);
  assert.deepEqual(rows[0], {
    admissionNumber: "MKS-2026-12345",
    fullName: "Amina Yusuf",
    scores: { English: 81, Science: 76, "Creative Arts": 84, Agriculture: 73, Pretech: 79 },
  });
});

test("mark-list matrix exports as an Excel workbook with requested orientation and escaped cells", () => {
  const bytes = writeXlsxFromMatrix([
    ["School & Trust"],
    ["Roll", "Admission No.", "Learner", "Mathematics"],
    [1, "ADM-1", "A <Learner>", 87.5],
    [2, "ADM-2", "=2+2", ""],
  ], { sheetName: "Grade 7 North", orientation: "portrait", headerRow: 2 });
  const files = unzipSync(bytes);
  assert.ok(files["[Content_Types].xml"]);
  assert.ok(files["xl/workbook.xml"]);
  const xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.match(xml, /orientation="portrait"/);
  assert.match(xml, /ySplit="2"/);
  assert.match(xml, /&lt;Learner&gt;/);
  assert.match(xml, /=2\+2/);
  assert.match(xml, /87\.5/);
});

test("merit-list workbook applies separate styles to marks, points, and levels", () => {
  const bytes = writeXlsxFromMatrix([
    ["Marks", "Points", "Level"],
    [82, 4, "ME1"],
  ], { headerRow: 1, semanticColumns: { 0: "marks", 1: "points", 2: "levels" } });
  const files = unzipSync(bytes);
  const worksheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const styles = strFromU8(files["xl/styles.xml"]);
  assert.match(worksheet, /r="A1" s="6"/);
  assert.match(worksheet, /r="B1" s="7"/);
  assert.match(worksheet, /r="C1" s="8"/);
  assert.match(worksheet, /r="A2" s="3"/);
  assert.match(worksheet, /r="B2" s="4"/);
  assert.match(worksheet, /r="C2" s="5"/);
  assert.match(styles, /FF1D4ED8/);
  assert.match(styles, /FF7E22CE/);
  assert.match(styles, /FFB45309/);
});

test("generated XLSX reopens through the worksheet reader", async () => {
  const bytes = writeXlsxFromMatrix([["School & Trust"], ["Roll", "Learner"], [1, "A <Learner> & Co."]], { headerRow: 2 });
  const matrix = await readXlsxMatrix(bytes);
  assert.equal(matrix[0][0], "School & Trust");
  assert.equal(matrix[2][1], "A <Learner> & Co.");
});

test("XLSX logo packaging detects JPEG bytes, enlarges the logo and title slightly, and shifts the table safely", async () => {
  const bytes = writeXlsxFromMatrix([["School & Trust"], ["Roll", "Learner"], [1, "Amina Yusuf"]], {
    headerRow: 2,
    logo: "data:image/png;base64,/9j/2Q==",
  });
  const files = unzipSync(bytes);
  assert.ok(files["xl/media/image1.jpg"]);
  assert.match(strFromU8(files["[Content_Types].xml"]), /Extension="jpg" ContentType="image\/jpeg"/);
  const worksheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.match(worksheet, /ySplit="6"/);
  assert.match(worksheet, /autoFilter ref="A6:B7"/);
  assert.match(worksheet, /r="A5" s="2"/);
  assert.match(strFromU8(files["xl/styles.xml"]), /<fonts count="6">[\s\S]*<sz val="13"\/>/);
  const drawing = strFromU8(files["xl/drawings/drawing1.xml"]);
  assert.match(drawing, /<xdr:ext cx="1190000" cy="892500"\/>/);
  const matrix = await readXlsxMatrix(bytes);
  assert.equal(matrix[4][0], "School & Trust");
  assert.equal(matrix[5][0], "Roll");
  assert.equal(matrix[6][1], "Amina Yusuf");
});
