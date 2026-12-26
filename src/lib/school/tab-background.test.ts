import test from "node:test";
import assert from "node:assert/strict";
import { resolveTabBackground, TAB_BACKGROUNDS } from "./tab-background.ts";
test("every main tab has a related theme", () => {
  for (const v of ["home","calendar","learners","marks","analysis","reports","marklists","students-progress","staff","mail","notifications","newsletters","timetable","services","parent-feedback","settings","results","textbooks","documents"])
    assert.equal(resolveTabBackground(v).key, v);
});
test("sub-tab labels resolve by keyword", () => {
  assert.equal(resolveTabBackground("⬇ Download tab").key, "download");
  assert.equal(resolveTabBackground("🖨 Print tab").key, "print");
  assert.equal(resolveTabBackground("Data quality").key, "quality");
  assert.equal(resolveTabBackground("Create parent account").key, "account");
  assert.equal(resolveTabBackground("Update contact details").key, "contact");
});
test("unknown tabs still respond, stably", () => {
  assert.equal(resolveTabBackground("Something new").key, resolveTabBackground("Something new").key);
  assert.ok(Object.keys(TAB_BACKGROUNDS).length >= 30);
});
test("marks skeleton theme is blue/purple grid family, distinct per tab", () => {
  const marks = resolveTabBackground("marks");
  assert.equal(marks.motif, "✏️");
  assert.notEqual(marks.a, resolveTabBackground("analysis").a);
  assert.notEqual(resolveTabBackground("calendar").motif, marks.motif);
});
