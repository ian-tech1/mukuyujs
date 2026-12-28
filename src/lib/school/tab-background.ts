// Per-tab background response (Ian 2026-12-26, clarified): tapping ANY tab
// answers instantly with a background RELATED TO THAT TAB — marks blue
// grid/pencil, timetable clock/calendar, documents folder, calendar dates,
// analysis charts, reports certificate, learners people, mail envelope,
// settings gear… — at the same quality/strength/auto-response as the
// first-open background (garland strip, large horizontal headline rows
// flowing downwards, big corner motif, strong related gradient), NOT a
// copy of the holiday splash. The holiday headline stays as its own
// subtle layer above (z70); this tab scene is the response (z65).
//
// Why Ian saw "no auto-response" before: the old layer was only faint
// translucent edge gradients (transparent centre, motif at 0.2 opacity
// bottom-right, no headline/garland/scene), mostly covered by opaque
// white cards, under the holiday layer, fading in from 0.55 opacity —
// and re-tapping the current tab early-returned without applying at all.
//
// Implementation stays phone-light: ONE fixed layer built once, children
// updated imperatively (textContent/CSS vars/dataset) on pointerdown —
// no React state, no whole-portal re-render, no blur/filter/heavy
// particles, transform/opacity animation only, paused on scroll/hidden,
// reduced-motion respected, print-hidden (styles.css). The scene
// PERSISTS as the tab's background until another tab is tapped.
// Colours are NOT per-tab inventions (Ian 2026-12-27, rejecting the
// 26-Dec palette): the splash uses the exact pre-25-Dec welcome colours
// (.portal-loading + --portal-user-glow-a..d from school appearance)
// and the persistent scene uses the old per-section --portal-beam/glow
// colours from styles.css (.portal-animated-background[data-portal-
// section]). Only motif/headline/pattern are related per tab.
export type TabBackgroundTheme = {
  key: string; motif: string; headline: string; pattern: string;
};
const T = (key: string, motif: string, headline: string, pattern: string): TabBackgroundTheme =>
  ({ key, motif, headline, pattern });
export const TAB_BACKGROUNDS: Record<string, TabBackgroundTheme> = {
  home: T("home", "🏫", "Mukuyu Junior School", "school"),
  overview: T("overview", "🏫", "Overview", "school"),
  calendar: T("calendar", "📅", "Calendar & Term Dates", "calendar"),
  learners: T("learners", "🎓", "Learners", "people"),
  marks: T("marks", "✏️", "Enter Marks", "grid"),
  analysis: T("analysis", "📊", "Analysis", "chart"),
  reports: T("reports", "🏆", "Report Cards", "certificate"),
  marklists: T("marklists", "📋", "Mark Lists", "list"),
  "students-progress": T("students-progress", "📈", "Students Progress", "growth"),
  staff: T("staff", "👩‍🏫", "Staff", "people"),
  mail: T("mail", "✉️", "Mail Log", "envelope"),
  notifications: T("notifications", "🔔", "Notifications", "bell"),
  newsletters: T("newsletters", "📰", "Newsletters", "newspaper"),
  timetable: T("timetable", "🕐📅", "Timetable", "clock"),
  services: T("services", "🛎️", "School Services", "rings"),
  "parent-feedback": T("parent-feedback", "💬", "Parents Feedback", "chat"),
  settings: T("settings", "⚙️", "Settings", "gear"),
  results: T("results", "🎯", "My Results", "target"),
  textbooks: T("textbooks", "📚", "Textbooks", "book"),
  documents: T("documents", "📁🗂️", "Documents", "folder"),
  attendance: T("attendance", "📝", "Attendance", "list"),
  performance: T("performance", "📈", "Performance", "growth"),
  quality: T("quality", "✅", "Data Quality", "check"),
  interventions: T("interventions", "🛟", "Interventions", "rings"),
  download: T("download", "⬇️", "Download", "download"),
  print: T("print", "🖨️", "Print", "print"),
  save: T("save", "💾", "Saving", "check"),
  preview: T("preview", "👀", "Preview", "eye"),
  selections: T("selections", "☑️", "Selections", "check"),
  layout: T("layout", "🧩", "Layout", "puzzle"),
  colors: T("colors", "🎨", "Colours", "palette"),
  links: T("links", "🔗", "Links & Domains", "link"),
  account: T("account", "👤", "Parent Account", "people"),
  contact: T("contact", "📞", "Contact Details", "phone"),
  music: T("music", "🎵", "Music", "rings"),
  radio: T("radio", "📻", "Radio", "rings"),
  install: T("install", "📲", "Install App", "download"),
  update: T("update", "🔄", "Update App", "rings"),
};
// Order matters: specific labels before the substrings they contain
// ("Students progress" is not Learners, "Newsletters" is not Mail,
// "Mark lists" is not Enter marks, "Parents Feedback" is not Account).
const KEYWORDS: [RegExp, string][] = [
  [/students?\s*progress/i, "students-progress"], [/mark\s*lists?/i, "marklists"],
  [/report\s*cards?/i, "reports"], [/parents?\s*feedback|feedback/i, "parent-feedback"],
  [/download|export|backup/i, "download"], [/print/i, "print"],
  [/^save\b|save\s+(changes|settings|term|dates|subjects|exams|grading|report|colour|color|parent|admission|cat)/i, "save"],
  [/preview/i, "preview"], [/selections?/i, "selections"], [/layout/i, "layout"],
  [/calendar|term\s*dates/i, "calendar"], [/timetable/i, "timetable"],
  [/documents?|circulars?/i, "documents"], [/textbooks?/i, "textbooks"],
  [/notifications?|notices?/i, "notifications"], [/newsletters?/i, "newsletters"],
  [/analysis|analytics/i, "analysis"], [/settings?|appearance|display/i, "settings"],
  [/school\s*services|services/i, "services"], [/attendance/i, "attendance"],
  [/staff|teachers?/i, "staff"], [/learners?/i, "learners"],
  [/enter\s*marks|marks\s*entry|open\s*marks|\bmarks\b/i, "marks"],
  [/my\s*results|results/i, "results"], [/performance/i, "performance"],
  [/data\s*quality|quality/i, "quality"], [/interventions?/i, "interventions"],
  [/colours?|colors?/i, "colors"], [/links?|domains?/i, "links"],
  [/parent\s*account|create\s*parent|account/i, "account"], [/contact/i, "contact"],
  [/mail|e-?mail|message\s*to/i, "mail"], [/music/i, "music"], [/radio/i, "radio"],
  [/install/i, "install"], [/update\s*app|app\s*update/i, "update"],
  [/overview|home|welcome/i, "home"],
];
const PALETTE = Object.values(TAB_BACKGROUNDS);
export function matchTabBackground(input: string): { theme: TabBackgroundTheme; matched: boolean } {
  const raw = (input || "").trim();
  const direct = TAB_BACKGROUNDS[raw.toLowerCase()];
  if (direct) return { theme: direct, matched: true };
  for (const [re, key] of KEYWORDS) if (re.test(raw)) return { theme: TAB_BACKGROUNDS[key], matched: true };
  // Every other tab still responds: stable colour from its label.
  let h = 0; for (const ch of raw.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { theme: PALETTE[h % PALETTE.length], matched: false };
}
export function resolveTabBackground(input: string): TabBackgroundTheme {
  return matchTabBackground(input).theme;
}

export type ActivityKind = "opening" | "saving" | "downloading" | "printing";
export function activitySplashFor(label: string): { kind: ActivityKind; theme: TabBackgroundTheme; headline: string; sub: string } {
  const theme = resolveTabBackground(label);
  const clean = (label || "").replace(/\s+/g, " ").trim();
  if (/\b(download|export|backup)\b/i.test(clean) && theme.key === "download")
    return { kind: "downloading", theme, headline: "Preparing your download", sub: clean || "Your file is being prepared. The download will start shortly." };
  if (/\bprint\b/i.test(clean) && theme.key === "print")
    return { kind: "printing", theme, headline: "Preparing to print", sub: clean };
  if (/^save\b|\bsaving\b/i.test(clean) || theme.key === "save")
    return { kind: "saving", theme, headline: "Saving…", sub: clean && !/^save$/i.test(clean) ? clean : "Please wait while your changes are saved." };
  return { kind: "opening", theme, headline: `Opening ${theme.headline}`, sub: `${theme.motif} ${theme.headline} · Mukuyu Junior School` };
}
let currentKey = "";
let lastAppliedAt = 0;
export function currentTabBackgroundKey() { return currentKey; }

export function applyTabBackground(input: string) {
  if (typeof document === "undefined") return;
  const theme = resolveTabBackground(input);
  currentKey = theme.key; lastAppliedAt = Date.now();
  document.documentElement.dataset.tabBackground = theme.key;
  document.querySelector(".tab-bg-layer")?.remove(); // Ian: splash only, clean content
}
// Full-screen auto-response splash (Ian screenshot 2026-12-27): same
// style family as the download/first-open splash — dark aurora/ribbons/
// stars, MKJ, logo ring, big headline, progress bar — but RELATED per
// tab/action (own motif/headline, exact welcome colours), never one copied screen.
// Built once imperatively; pointer-events none so taps/content are
// never blocked; min ~450ms, fades to content, caps so it never lingers.
// Tab splash display duration (Ian 2026-12-27): super-admin Settings
// seconds control, persisted school-wide in appearance JSON and mirrored
// locally so the very first tap after load already uses it.
export const TAB_SPLASH_SECONDS_KEY = "mukuyu.tabSplashSeconds";
export const TAB_SPLASH_DEFAULT_SECONDS = 2;
export function clampTabSplashSeconds(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return TAB_SPLASH_DEFAULT_SECONDS;
  return Math.min(10, Math.max(0.5, Math.round(n * 2) / 2));
}
export function getTabSplashSeconds(): number {
  try {
    const local = window.localStorage.getItem(TAB_SPLASH_SECONDS_KEY);
    if (local !== null) return clampTabSplashSeconds(local);
  } catch { /* private mode */ }
  try {
    const raw = document.documentElement.dataset.schoolAppearance;
    if (raw) return clampTabSplashSeconds(JSON.parse(raw)?.tabSplashSeconds);
  } catch { /* not loaded yet */ }
  return TAB_SPLASH_DEFAULT_SECONDS;
}
export function setTabSplashSeconds(value: number): number {
  const seconds = clampTabSplashSeconds(value);
  try { window.localStorage.setItem(TAB_SPLASH_SECONDS_KEY, String(seconds)); } catch { /* ignore */ }
  return seconds;
}
let splash: HTMLDivElement | null = null;
let splashTitle: HTMLElement | null = null;
let splashSub: HTMLElement | null = null;
let splashMotif: HTMLElement | null = null;
let splashShownAt = 0;
let splashHideTimer = 0;
let splashKind: ActivityKind = "opening";
let splashHeadline = "";
/** Scroll-vs-tap guard (Ian 2026-12-28: Settings showed "Opening…" while
 * he was only scrolling). A finger that moves, or a page that scrolls,
 * between pointerdown and click is a scroll gesture, never a tap. */
export const TAP_MOVE_THRESHOLD_PX = 12;
export function isScrollGesture(startX: number, startY: number, x: number, y: number, scrollDelta = 0): boolean {
  return Math.hypot(x - startX, y - startY) > TAP_MOVE_THRESHOLD_PX || Math.abs(scrollDelta) > 8;
}
const WELCOME_ORBITALS: [string, string][] = [
  ["one","diamond"],["two","diamond"],["three","diamond"],["four","diamond"],
  ["five","ring"],["six","ring"],["seven","ring"],["eight","ring"],
  ["nine","star"],["ten","star"],["eleven","hex"],["twelve","hex"],
  ["thirteen","diamond"],["fourteen","ring"],["fifteen","star"],["sixteen","hex"],
  ["seventeen","diamond"],["eighteen","ring"],["nineteen","star"],["twenty","hex"],
  ["twenty-one","diamond"],["twenty-two","ring"],["twenty-three","star"],["twenty-four","hex"],
  ["twenty-five","diamond"],["twenty-six","ring"],["twenty-seven","star"],["twenty-eight","hex"],
  ["twenty-nine","diamond"],["thirty","ring"],["thirty-one","star"],["thirty-two","hex"],
];
function ensureSplash(): HTMLDivElement {
  if (splash && splash.isConnected) return splash;
  splash = document.createElement("div");
  // EXACT welcome/link-opening motion (Ian 2026-12-27): same classes as
  // routes/index.tsx OpeningIntro + PortalLoadingBackdrop openingOrbitals,
  // so centre logo (.portal-loading-orbit, logo inside) ROTATES and the
  // orbital rings/atom/glints rotate identically — not a recreation.
  // activity-splash only adds show/hide only; pointer-events
  // none, pre-mounted once, taps never blocked, no React re-render.
  splash.className = "activity-splash portal-loading portal-loading-opening portal-opening-link";
  splash.setAttribute("role", "status");
  splash.setAttribute("aria-live", "polite");
  const orbitals = WELCOME_ORBITALS.map(([name, shape], i) =>
    `<span class="portal-loading-object portal-loading-object-${shape} portal-loading-object-${name}${i >= 20 ? " portal-loading-object-opening-extra" : ""}"></span>`).join("");
  splash.innerHTML =
    '<div class="portal-loading-backdrop portal-opening-backdrop" aria-hidden="true">' +
    '<div class="portal-loading-aurora"></div>' +
    '<div class="portal-loading-ribbon-field">' +
    '<span class="portal-loading-ribbon portal-loading-ribbon-one"></span>' +
    '<span class="portal-loading-ribbon portal-loading-ribbon-two"></span>' +
    '<span class="portal-loading-ribbon portal-loading-ribbon-three"></span>' +
    '<span class="portal-loading-ribbon portal-loading-ribbon-four"></span>' +
    '<span class="portal-loading-ribbon-orb portal-loading-ribbon-orb-one"></span>' +
    '<span class="portal-loading-ribbon-orb portal-loading-ribbon-orb-two"></span></div>' +
    '<div class="portal-loading-rays"></div><div class="portal-loading-atom"></div>' +
    '<div class="portal-loading-orbit-glints"></div>' +
    '<div class="portal-loading-stars"></div><div class="portal-loading-dust"></div>' +
    '<div class="portal-loading-motes">' +
    '<span class="portal-loading-mote portal-loading-mote-one"></span>' +
    '<span class="portal-loading-mote portal-loading-mote-two"></span>' +
    '<span class="portal-loading-mote portal-loading-mote-three"></span>' +
    '<span class="portal-loading-mote portal-loading-mote-four"></span>' +
    '<span class="portal-loading-mote portal-loading-mote-five"></span>' +
    '<span class="portal-loading-mote portal-loading-mote-six"></span></div>' +
    '<div class="portal-loading-comets">' +
    '<span class="portal-loading-comet portal-loading-comet-one"></span>' +
    '<span class="portal-loading-comet portal-loading-comet-two"></span>' +
    '<span class="portal-loading-comet portal-loading-comet-three"></span></div>' +
    `<div class="portal-loading-orbiting-objects">${orbitals}</div></div>` +
    '<div class="portal-loading-center-shade" aria-hidden="true"></div>' +
    '<div class="portal-loading-card activity-splash-card text-center">' +
    '<p class="portal-loading-monogram activity-splash-mkj"><span>MKJ</span></p>' +
    '<p class="portal-loading-kicker activity-splash-kicker">MUKUYU JUNIOR SCHOOL · LEARNING PORTAL</p>' +
    '<span class="portal-loading-orbit" aria-hidden="true"><img class="activity-splash-logo size-[6.5rem] rounded-full bg-white object-contain p-0.5" src="/logo.png" alt="" /></span>' +
    '<p class="activity-splash-motif"></p>' +
    '<h2 class="portal-loading-title activity-splash-title"></h2>' +
    '<p class="portal-loading-tagline activity-splash-sub"></p>' +
    '<div class="portal-loading-track activity-splash-track" aria-hidden="true"><span></span></div>' +
    '<p class="portal-loading-footnote activity-splash-foot">MUKUYU JUNIOR SCHOOL · LEARN WITH PURPOSE</p></div>';
  document.body.appendChild(splash);
  splashTitle = splash.querySelector(".activity-splash-title");
  splashSub = splash.querySelector(".activity-splash-sub");
  splashMotif = splash.querySelector(".activity-splash-motif");
  return splash;
}
/** Paint splash, resolve after TWO frames: related background fully
 *  on screen BEFORE page switches (Ian: background first, then opens). */
export function paintActivitySplash(label: string): Promise<void> {
  showActivitySplash(label);
  if (typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}
export function showActivitySplash(label: string) {
  if (typeof document === "undefined") return;
  const { kind, theme, headline, sub } = activitySplashFor(label);
  // Main tabs already splash on pointerdown in portal.tsx; the delegated
  // click that follows must not restart the same splash.
  if (splash?.classList.contains("activity-splash-show") && headline === splashHeadline && Date.now() - splashShownAt < 900) return;
  splashKind = kind;
  splashHeadline = headline;
  const el = ensureSplash();
  el.dataset.kind = kind;
  // No colour override: exact welcome .portal-loading colours show.
  if (splashTitle) splashTitle.textContent = headline;
  if (splashSub) splashSub.textContent = sub;
  if (splashMotif) splashMotif.textContent = theme.motif;
  el.setAttribute("aria-label", headline);
  splashShownAt = Date.now();
  document.documentElement.classList.add("activity-splash-active");
  window.clearTimeout(splashHideTimer);
  el.classList.remove("activity-splash-hide");
  el.classList.add("activity-splash-show", "activity-splash-instant");
  void el.offsetWidth; // commit opaque splash before any view switch
  const track = el.querySelector<HTMLElement>(".activity-splash-track span");
  if (track) { track.style.animation = "none"; void track.offsetWidth; track.style.animation = ""; }
  const reduced = document.documentElement.dataset.portalMotion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Tabs: display exactly the super-admin seconds (content loads behind,
  // pointer-events none, so a longer display never slows the tab itself).
  const cap = reduced ? 350 : kind === "opening" ? getTabSplashSeconds() * 1000
    : kind === "downloading" ? 4000 : 2500;
  splashHideTimer = window.setTimeout(hideActivitySplash, cap);
}
export function hideActivitySplash() {
  if (!splash) return;
  const reduced = document.documentElement.dataset.portalMotion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const min = reduced ? 150 : splashKind === "opening" ? getTabSplashSeconds() * 1000 : 450;
  const wait = Math.max(0, min - (Date.now() - splashShownAt));
  window.clearTimeout(splashHideTimer);
  splashHideTimer = window.setTimeout(() => {
    splash?.classList.remove("activity-splash-show", "activity-splash-instant");
    splash?.classList.add("activity-splash-hide");
    document.documentElement.classList.remove("activity-splash-active");
  }, wait);
}
// Portal calls this when the tapped tab commits: splash fades to the
// real content (after the minimum), instead of a fixed long wait.
export function markTabContentReady() { if (splashKind === "opening") hideActivitySplash(); }

// One delegated listener covers ALL tab systems site-wide (drawer,
// dashboard sub-tabs, parent dashboard, settings sections, calendar
// Download/Print, analysis/report sub-tabs, download/save controls)
// without touching each component or adding renders.
export function installTabBackgroundResponse() {
  if (typeof document === "undefined") return () => {};
  let lastPointerEl: Element | null = null;
  let lastPointerAt = 0;

  const respond = (event: Event) => {
    const target = event.target as Element | null;
    const el = target?.closest?.("button, a, [role='tab'], summary, [data-tab-bg]") as HTMLElement | null;
    if (!el || el.closest("input, textarea, select, [data-no-splash]")) return;
    if ((el as HTMLButtonElement).disabled) return;
    const aria = el.getAttribute("aria-label") || "";
    if (/hide holiday|sign out/i.test(aria) || /^sign out$/i.test((el.textContent || "").trim())) return;
    const href = el.getAttribute("href") || "";
    const view = href.match(/[?&]view=([a-z-]+)/)?.[1];
    const label = el.dataset.tabBg || view || aria || el.textContent || "";
    if (!label.trim()) return;
    const { theme, matched } = matchTabBackground(label.slice(0, 80));
    const tabLike = matched || el.dataset.tabBg || view ||
      el.getAttribute("role") === "tab" || el.hasAttribute("aria-selected") ||
      el.hasAttribute("aria-current") ||
      Boolean(el.closest("nav, [role='tablist'], [data-tab-list]"));
    if (tabLike) {
      applyTabBackground(theme.key);
      // Download splash is owned by DownloadActivityOverlay (same style,
      // real label); every other tab/save/print/opening gets this one.
      const act = activitySplashFor(label.slice(0, 80));
      if (act.kind !== "downloading") showActivitySplash(label.slice(0, 80));
    } else if (currentKey) {
      // Ordinary controls (edit/add/delete/…) still get the auto-response
      // pulse, but keep the current tab's related scene instead of
      // switching the whole background to an unrelated hash theme.
      lastAppliedAt = 0; // force the pulse
      applyTabBackground(currentKey);
    } else {
      return; // e.g. login page before any tab: splash owns the screen
    }
    el.classList.add("tab-bg-pressed");
    window.setTimeout(() => el.classList.remove("tab-bg-pressed"), 350);
  };

  // Tap only, never scroll (Ian 2026-12-28): pointerdown merely RECORDS
  // where the finger landed. The splash fires on click, and only if the
  // finger stayed put and the page did not scroll in between — a scroll
  // that starts on a Settings card header/button no longer reads as
  // "Opening…". Main drawer tabs keep their instant pointerdown splash
  // in portal.tsx (navigateToView); the dedupe in showActivitySplash
  // stops this click handler restarting it.
  let downX = 0, downY = 0, downScrollY = 0, scrolled = false;
  const onPointerDown = (event: Event) => {
    const e = event as PointerEvent;
    lastPointerEl = (event.target as Element | null)?.closest?.("button, a, [role='tab'], summary, [data-tab-bg]") ?? null;
    lastPointerAt = Date.now();
    downX = e.clientX ?? 0; downY = e.clientY ?? 0;
    downScrollY = window.scrollY; scrolled = false;
  };
  const onPointerMove = (event: Event) => {
    if (!lastPointerEl || scrolled) return;
    const e = event as PointerEvent;
    if (isScrollGesture(downX, downY, e.clientX ?? downX, e.clientY ?? downY, window.scrollY - downScrollY)) scrolled = true;
  };
  const onPointerCancel = () => { scrolled = true; };
  const onClick = (event: Event) => {
    const e = event as MouseEvent;
    const el = (event.target as Element | null)?.closest?.("button, a, [role='tab'], summary, [data-tab-bg]");
    if (el?.closest("[data-main-tab]")) return; // navigateToView splashed on pointerdown
    // Tap-to-dismiss the splash: a real tap (not a scroll) outside controls.
    if (!el) {
      if (!scrolled && splash?.classList.contains("activity-splash-show") && Date.now() - splashShownAt > 350) {
        splashShownAt = 0; hideActivitySplash();
      }
      return;
    }
    if (el === lastPointerEl && Date.now() - lastPointerAt < 1500) {
      if (scrolled || isScrollGesture(downX, downY, e.clientX ?? downX, e.clientY ?? downY, window.scrollY - downScrollY)) return;
    }
    respond(event);
  };
  // Pause the flowing headline while scrolling (phone paint) and when
  // the page is hidden; it resumes shortly after interaction stops.
  let pauseTimer = 0;
  const pause = () => {
    splash?.classList.add("activity-splash-paused");
    window.clearTimeout(pauseTimer);
    pauseTimer = window.setTimeout(() => splash?.classList.remove("activity-splash-paused"), 600);
  };
  const onVisibility = () => { splash?.classList.toggle("activity-splash-paused", document.hidden); };
  // Direct load / refresh / back-forward on a portal tab shows that
  // tab's related background immediately, not only after a tap.
  const applyFromUrl = () => {
    if (!window.location.pathname.includes("/portal")) return;
    const view = new URLSearchParams(window.location.search).get("view") || "home";
    applyTabBackground(view);
  };
  applyFromUrl();
  ensureSplash(); // pre-mounted: first tap paints splash, no DOM build cost
  document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
  document.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  document.addEventListener("pointercancel", onPointerCancel, { capture: true, passive: true });
  document.addEventListener("click", onClick, { capture: true, passive: true });
  window.addEventListener("scroll", pause, { passive: true });
  window.addEventListener("popstate", applyFromUrl);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    document.removeEventListener("pointerdown", onPointerDown, { capture: true });
    document.removeEventListener("pointermove", onPointerMove, { capture: true });
    document.removeEventListener("pointercancel", onPointerCancel, { capture: true });
    document.removeEventListener("click", onClick, { capture: true });
    window.removeEventListener("scroll", pause);
    window.removeEventListener("popstate", applyFromUrl);
    document.removeEventListener("visibilitychange", onVisibility);
    window.clearTimeout(pauseTimer);
  };
}
