import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const s = readFileSync(new URL("../../components/school/settings-view.tsx", import.meta.url), "utf8");
test("settings mount near viewport with placeholder heights", () => {
  assert.match(s, /rootMargin: "900px 0px"/);
  assert.match(s, /containIntrinsicSize: "auto 420px"/);
  assert.match(s, /open=\{open\}/);
});
test("db usage deferred until visible+idle", () => {
  assert.match(s, /DeferredDatabaseUsage/);
  assert.doesNotMatch(s, /super_admin" \? <DatabaseUsageCard/);
});
test("unlock-all does not mass-mount", () => {
  assert.doesNotMatch(s, /seqRef\.current % 26/);
});
