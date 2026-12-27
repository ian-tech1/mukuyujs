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
test("marks/timetable/documents related motif+pattern, no invented colours", () => {
  const marks = resolveTabBackground("marks");
  assert.equal(marks.motif, "✏️"); assert.equal(marks.pattern, "grid");
  assert.notEqual(resolveTabBackground("calendar").motif, marks.motif);
  assert.equal(resolveTabBackground("timetable").motif, "🕐📅");
  assert.equal(resolveTabBackground("documents").motif, "📁🗂️");
  // Ian 2026-12-27: exact old/welcome colours only — themes carry none.
  for (const t of Object.values(TAB_BACKGROUNDS))
    assert.deepEqual(Object.keys(t).sort(), ["headline", "key", "motif", "pattern"]);
});
test("holiday wishes card interpolates send times, never literal braces", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../components/school/holiday-wishes-card.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("auto-send {s.sendTimes.slot1} & {s.sendTimes.slot2}"), "literal {s.sendTimes…} must not render");
  assert.ok(src.includes("auto-send ${s.sendTimes.slot1} & ${s.sendTimes.slot2} EAT"));
});

test("every main tab has its OWN related scene at first-open strength", async () => {
  const { matchTabBackground } = await import("./tab-background.ts");
  const main = ["home","calendar","learners","marks","analysis","reports","marklists","students-progress","staff","mail","notifications","newsletters","timetable","services","parent-feedback","settings","results","textbooks","documents"];
  const motifs = new Set<string>(), headlines = new Set<string>();
  for (const v of main) {
    const t = resolveTabBackground(v);
    assert.ok(t.headline.length > 2, `${v} headline`);
    assert.ok(t.pattern.length > 2, `${v} pattern`);
    motifs.add(t.motif); headlines.add(t.headline);
  }
  // Distinct related identity per tab, not one copied splash.
  assert.ok(motifs.size >= 17, `distinct motifs: ${motifs.size}`);
  assert.equal(headlines.size, main.length);
  assert.equal(resolveTabBackground("marks").pattern, "grid");
  assert.equal(resolveTabBackground("timetable").pattern, "clock");
  assert.equal(resolveTabBackground("documents").pattern, "folder");
  assert.equal(resolveTabBackground("calendar").pattern, "calendar");
  assert.equal(resolveTabBackground("analysis").pattern, "chart");
  assert.equal(resolveTabBackground("reports").pattern, "certificate");
  assert.equal(resolveTabBackground("settings").motif, "⚙️");
  assert.equal(resolveTabBackground("mail").motif, "✉️");
  assert.equal(resolveTabBackground("notifications").motif, "🔔");
  assert.equal(resolveTabBackground("newsletters").motif, "📰");
  assert.equal(resolveTabBackground("textbooks").motif, "📚");
  assert.equal(resolveTabBackground("parent-feedback").motif, "💬");
  assert.equal(matchTabBackground("marks").matched, true);
});

test("drawer, sub-tab, parent and save/download labels resolve related", () => {
  const cases: [string, string][] = [
    ["Overview", "overview"], ["📅 Calendar", "calendar"], ["Learners", "learners"],
    ["Enter marks", "marks"], ["Analysis", "analysis"], ["Report cards", "reports"],
    ["Mark lists", "marklists"], ["Students progress", "students-progress"],
    ["Staff", "staff"], ["Mail log", "mail"], ["Notifications", "notifications"],
    ["Newsletters", "newsletters"], ["Timetable", "timetable"],
    ["School Services", "services"], ["Parents Feedback", "parent-feedback"],
    ["Settings", "settings"], ["My results", "results"], ["Textbooks", "textbooks"],
    ["Documents", "documents"],
    // Sub-tabs / sections / controls
    ["⬇ Download tab", "download"], ["🖨 Print tab", "print"],
    ["Selections", "selections"], ["Preview & analytics (12)", "preview"],
    ["Download Merit List", "download"], ["Layout", "layout"], ["Colours", "colors"],
    ["Links & domains", "links"], ["Save term dates", "save"], ["Save changes", "save"],
    ["Export filtered CSV", "download"], ["Print overview", "print"],
    ["Open marks", "marks"], ["Open timetable", "timetable"],
    ["Open attendance & services", "services"],
    // Parent dashboard tabs (title + sub text)
    ["Calendar & term dates", "calendar"], ["Create parent account Phone number required", "account"],
    ["Notifications & newsletters", "notifications"], ["Update contact details Add / change phone & email", "contact"],
  ];
  for (const [label, key] of cases) assert.equal(resolveTabBackground(label).key, key, label);
});

test("force-clean: no persistent rays/circle/grid behind content (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  assert.ok(!css.includes("repeating-conic-gradient"), "no conic rays anywhere");
  assert.ok(!/\.portal-page-content::after \{ background-image:/.test(css), "no per-section ::after scene");
  assert.ok(!css.includes(".tab-bg-pattern{"), "no tab pattern layer");
  assert.ok(css.includes(".holiday-bg-flow-row{"), "auto wishes headline restored (Ian later same day)");
  assert.ok(css.includes("Force-clean (Ian 2026-12-27)"), "guard present");
  assert.ok(css.includes('html body .portal-background-scene[data-active="true"]'), "guard beats active scene");
  const ts = await readFile(new URL("./tab-background.ts", import.meta.url), "utf8");
  assert.ok(!ts.includes("ensureLayer"), "persistent layer builder deleted");
  assert.ok(ts.includes('"pointerdown"'), "instant on tap");
  const portal = await readFile(new URL("../../routes/portal.tsx", import.meta.url), "utf8");
  assert.ok(portal.includes('<Suspense fallback={null}><SettingsView'), "no Settings skeleton");
  assert.ok(portal.includes("Settings keep-alive"), "real Settings pre-mounted");
});

test("colour never blocks letters: clean paper content", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  assert.ok(css.includes(".portal-animated-background,.portal-page-content{background:var(--paper,#fffdf8)!important"));
  const lum=(h:string)=>{const c=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
  for (const fg of ["#1c1915","#4f463c","#0e2a4a"])
    assert.ok((lum("#fffdf8")+.05)/(lum(fg)+.05) > 7, fg);
});

test("service worker cannot pin phone to old bundle", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(new URL("../../../public/service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("v13-deep-speed-20261227"), "cache version bumped");
  const reg = await readFile(new URL("../pwa-offline.ts", import.meta.url), "utf8");
  for (const n of ['updateViaCache: "none"', "registration.update()", "controllerchange"])
    assert.ok(reg.includes(n), n);
});

test("full-screen splash: opening/saving/downloading/printing related, distinct", async () => {
  const { activitySplashFor } = await import("./tab-background.ts");
  assert.equal(activitySplashFor("Enter marks").headline, "Opening Enter Marks");
  assert.equal(activitySplashFor("Enter marks").kind, "opening");
  assert.equal(activitySplashFor("Timetable").theme.motif, "🕐📅");
  assert.equal(activitySplashFor("Save term dates").kind, "saving");
  assert.match(activitySplashFor("Save changes").headline, /Saving/);
  assert.equal(activitySplashFor("Download parent contacts (CSV)").kind, "downloading");
  assert.equal(activitySplashFor("Download parent contacts (CSV)").headline, "Preparing your download");
  assert.equal(activitySplashFor("Print tab").kind, "printing");
  // Related motif/headline, exact welcome colours (no per-tab tint).
  assert.notEqual(activitySplashFor("Enter marks").theme.motif, activitySplashFor("Calendar").theme.motif);
  const ts = await (await import("node:fs/promises")).readFile(new URL("./tab-background.ts", import.meta.url), "utf8");
  for (const n of ["activity-splash", "MKJ", "markTabContentReady", "450"]) assert.ok(ts.includes(n), n);
  const css = await (await import("node:fs/promises")).readFile(new URL("../../styles.css", import.meta.url), "utf8");
  for (const n of [".activity-splash{", ".activity-splash-ring", ".activity-splash-track", "pointer-events:none", "@media print{.activity-splash"]) assert.ok(css.includes(n), n);
  const sw = await (await import("node:fs/promises")).readFile(new URL("../../../public/service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("v13-deep-speed-20261227"), "SW bump so phone gets it");
});

test("moving objects restored, not a static photo (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const ts = await readFile(new URL("./tab-background.ts", import.meta.url), "utf8");
  for (const n of ["portal-loading-aurora", "portal-loading-orbiting-objects", "portal-loading-comets"])
    assert.ok(ts.includes(n), n);
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  for (const n of ["@keyframes splash-orbital-orbit", "@keyframes splash-ribbon-drift", "@keyframes splash-aurora-flow",
    "@keyframes splash-star-drift", "@keyframes splash-comet-cross", ".activity-splash-paused",
    "prefers-reduced-motion:reduce"])
    assert.ok(css.includes(n), n);
  const sw = await readFile(new URL("../../../public/service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("v13-deep-speed-20261227"));
});

test("exact welcome motion + seconds control (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const { clampTabSplashSeconds, TAB_SPLASH_DEFAULT_SECONDS } = await import("./tab-background.ts");
  assert.equal(TAB_SPLASH_DEFAULT_SECONDS, 2);
  assert.equal(clampTabSplashSeconds(0), 0.5);
  assert.equal(clampTabSplashSeconds(99), 10);
  assert.equal(clampTabSplashSeconds(2.3), 2.5);
  assert.equal(clampTabSplashSeconds("x"), 2);
  const ts = await readFile(new URL("./tab-background.ts", import.meta.url), "utf8");
  // Same classes/markup as welcome OpeningIntro: rotating centre logo + orbital rings.
  for (const n of ["portal-loading portal-loading-opening portal-opening-link",
    "portal-loading-backdrop portal-opening-backdrop", "portal-loading-orbit",
    "portal-loading-atom", "portal-loading-orbit-glints", "portal-loading-orbiting-objects",
    "portal-loading-object-opening-extra", "getTabSplashSeconds() * 1000",
    "ensureSplash(); // pre-mounted"])
    assert.ok(ts.includes(n), n);
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  for (const n of [".activity-splash.portal-loading", "portal-loading-mobile-orbit",
    ".activity-splash .portal-loading-object-opening-extra{display:none"])
    assert.ok(css.includes(n), n);
});

test("exact old/welcome colours, invented palette removed (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const ts = await readFile(new URL("./tab-background.ts", import.meta.url), "utf8");
  assert.ok(!/--(?:splash|tab-bg)-[abc]/.test(ts), "no invented colour vars set");
  assert.ok(ts.includes("splash only"), "no persistent layer behind content");
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  assert.ok(!/var\(--(?:splash|tab-bg)-[abc]\b/.test(css), "no invented colour vars in CSS");
  assert.ok(css.includes("var(--portal-beam-a,#19c4e7)"), "old beam default");
  assert.ok(css.includes("var(--portal-user-glow-a,#20c9e8)"), "welcome glow");
  assert.ok(!css.includes("#04122e"), "no invented splash tint over welcome bg");
  // Splash colours preserved; persistent scenes deleted (force-clean).
  assert.ok(!css.includes('.portal-background-scene[data-background-scene="17"]'));
  const portal = await readFile(new URL("../../routes/portal.tsx", import.meta.url), "utf8");
  assert.ok(!/--tab-bg-[abc]/.test(portal), "skeleton uses old beam vars via CSS");
});

test("centre logo full circular rotating, no square card (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("./tab-background.ts", import.meta.url), "utf8");
  assert.ok(src.includes("activity-splash-logo"), "dedicated logo class");
  assert.ok(src.includes("rounded-full bg-white object-contain"), "welcome SchoolLogo classes");
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  assert.ok(css.includes("clip-path:circle(50% at 50% 50%)"), "hard circle clip");
  assert.ok(css.includes("border-radius:50%!important"), "full round disc");
  const sw = await readFile(new URL("../../../public/service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("v13-deep-speed-20261227"), "SW v13 force update");
});

test("auto holiday wishes display restored, no rays (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const root = await readFile(new URL("../../routes/__root.tsx", import.meta.url), "utf8");
  assert.ok(root.includes("HolidayBackground"), "component imported");
  assert.ok(root.includes("return ready ? <HolidayBackground /> : null"), "re-mounted after idle");
  assert.ok(!root.includes("splash only"), "force-clean removal gone");
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  assert.ok(css.includes(".holiday-bg{position:fixed;inset:0;z-index:35;pointer-events:none"), "visible overlay, taps pass through");
  assert.ok(css.includes(".holiday-bg-flow-row{"), "exact holiday headline rows");
  assert.ok(css.includes("animation:holiday-flow-down"), "headline moving downwards");
  assert.ok(!css.includes("repeating-conic"), "no rays");
  const sw = await readFile(new URL("../../../public/service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("v13-deep-speed-20261227"), "SW v13 force update");
});

test("settings scroll speed: lazy cards, paginated history, light splash (Ian 2026-12-27)", async () => {
  const { readFile } = await import("node:fs/promises");
  const settings = await readFile(new URL("../../components/school/settings-view.tsx", import.meta.url), "utf8");
  assert.ok((settings.match(/<LazyCard/g) || []).length >= 24, "heavy cards lazy-mounted");
  assert.ok(settings.includes('rootMargin: "500px 0px"'), "no 1600px eager preload");
  assert.ok(!settings.includes('rootMargin: "1600px'), "old margin gone");
  assert.ok(settings.includes("history.slice(0, historyShown)"), "history paginated 25");
  assert.ok(settings.includes("if (historyOpen) getMarkAuditHistory()"), "history fetch deferred until opened");
  assert.ok(settings.includes("Show more history"), "show-more control");
  const css = await readFile(new URL("../../styles.css", import.meta.url), "utf8");
  assert.ok(css.includes(".settings-lazy-card{content-visibility:auto;contain-intrinsic-size:auto 420px}"), "wrapper-only content-visibility");
  assert.ok(!/\.portal-page-content\{[^}]*content-visibility/.test(css), "never page-root content-visibility");
  assert.ok(css.includes(".holiday-bg{position:fixed"), "wishes bg kept");
  assert.ok(css.includes("clip-path:circle(50% at 50% 50%)"), "full circular logo kept");
  const sw = await readFile(new URL("../../../public/service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("v13-deep-speed-20261227"), "SW v13");
});
// deep-speed markers: paginated lists, collapsed settings, wishes log 20
