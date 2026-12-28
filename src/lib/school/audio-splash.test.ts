import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
test("audio-only toggle visible in player + dock, persisted, Play kept", () => {
  const player = read("../../components/school/youtube-player.tsx");
  const dock = read("../../components/school/music-dock.tsx");
  for (const n of ["AudioOnlyToggle", "🎧 Audio only", "🎬 Show video",
    "mukuyu-yt-audio-only-v1", "aria-pressed", "data-audio-only-toggle",
    "not true audio-only data saving", "▶ Play"]) assert.ok(player.includes(n), n);
  assert.ok(dock.includes("<AudioOnlyToggle />"), "dock toggle");
  assert.ok(player.includes("audioOnly && !isTv"), "TV never covered");
});
test("splash background first: two frames, opaque, scroll guard", () => {
  const tb = read("./tab-background.ts");
  const portal = read("../../routes/portal.tsx");
  const css = read("../../styles.css");
  assert.ok(tb.includes("paintActivitySplash"));
  assert.ok(tb.includes("requestAnimationFrame(() => requestAnimationFrame"));
  assert.ok(tb.includes("activity-splash-instant"));
  assert.ok(tb.includes("isScrollGesture") && tb.includes("TAP_MOVE_THRESHOLD_PX = 12") && tb.includes("downScrollY"), "scroll guard preserved");
  assert.ok(!tb.includes("--splash-a"), "no invented colours");
  assert.ok(!portal.includes("TabSkeleton"), "no skeleton");
  assert.ok(css.includes(".activity-splash-instant{transition:none!important;opacity:1!important"));
  const paint = portal.indexOf("paintActivitySplash(item)");
  const nav = portal.indexOf('void navigate({ to: "/portal"', paint);
  assert.ok(paint > 0 && nav > paint, "paint before navigate");
  assert.ok(portal.includes("data-main-tab"));
});
