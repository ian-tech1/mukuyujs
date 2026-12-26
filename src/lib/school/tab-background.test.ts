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
test("timetable/documents themes are strong and related, not faint/plain", () => {
  const tt = resolveTabBackground("timetable"), docs = resolveTabBackground("documents");
  assert.equal(tt.motif, "🕐📅"); assert.equal(docs.motif, "📁🗂️");
  // Vivid colours only — no slate/grey washout like the old documents theme.
  for (const t of [tt, docs]) for (const c of [t.a, t.b, t.c]) assert.notEqual(c, "#64748b");
  assert.equal(tt.a, "#f97316"); assert.equal(docs.a, "#f59e0b");
});
test("holiday wishes card interpolates send times, never literal braces", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../components/school/holiday-wishes-card.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("auto-send {s.sendTimes.slot1} & {s.sendTimes.slot2}"), "literal {s.sendTimes…} must not render");
  assert.ok(src.includes("auto-send ${s.sendTimes.slot1} & ${s.sendTimes.slot2} EAT"));
});
