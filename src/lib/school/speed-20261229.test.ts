import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
test("splash remains exactly as before, no early dismiss", () => {
  const tb = read("./tab-background.ts");
  const portal = read("../../routes/portal.tsx");
  assert.ok(!tb.includes("splashDismissDelayMs"), "no early-dismiss helper");
  assert.ok(!tb.includes("splashContentReady"), "no content-ready flag");
  assert.ok(!portal.includes("markTabContentReady"), "portal does not dismiss splash on tab commit");
  assert.ok(tb.includes('const min = reduced ? 150 : splashKind === "opening" ? getTabSplashSeconds() * 1000 : 450;'), "original splash duration kept");
  assert.ok(tb.includes("paintActivitySplash"), "background-first kept");
});
test("keep-alive LRU cap 4, no Settings pre-mount, prefetch trimmed", () => {
  const portal = read("../../routes/portal.tsx");
  assert.ok(portal.includes("trimKeepAlive(prev, item, dirtyViewsRef.current, 4)"));
  assert.ok(!portal.includes('setVisitedViews((prev) => prev.includes("settings")'));
  assert.ok(portal.includes('["marks","learners","analysis","reports","calendar","settings"]'));
  assert.ok(portal.includes("connectionIsSlow() ? []"), "no drawer prefetch on slow connection");
  assert.ok(portal.includes("const MemoSettingsView = memo(SettingsView)"));
});
test("settings viewport mount, holiday contain, phone blur, SW bump", () => {
  const settings = read("../../components/school/settings-view.tsx");
  const css = read("../../styles.css");
  const sw = read("../../../public/service-worker.js");
  assert.ok(settings.includes('rootMargin: "900px 0px"'));
  assert.ok(css.includes(".holiday-bg{contain:layout paint style}"));
  assert.ok(css.includes("backdrop-filter:none"), "phone blur reduced");
  assert.ok(sw.includes("v26-settings-speed2-20261229"));
});
