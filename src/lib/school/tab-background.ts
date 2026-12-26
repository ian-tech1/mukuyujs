// Per-tab background response (Ian 2026-12-26): every tab across the
// website answers a tap with a related themed background. Implemented as
// ONE fixed translucent layer + CSS variables set imperatively on <html>:
// no React state, no whole-portal re-render, transform/opacity pulse only,
// so tab loading/scrolling speed is untouched (PR #144 gains preserved).
export type TabBackgroundTheme = { key: string; a: string; b: string; c: string; motif: string };
const T = (key: string, a: string, b: string, c: string, motif: string): TabBackgroundTheme => ({ key, a, b, c, motif });
export const TAB_BACKGROUNDS: Record<string, TabBackgroundTheme> = {
  home: T("home", "#19c4e7", "#d852cf", "#f4ba55", "🏫"), overview: T("overview", "#19c4e7", "#416ce5", "#f4ba55", "🏫"),
  calendar: T("calendar", "#f59e0b", "#dc2626", "#16a34a", "📅"), learners: T("learners", "#19c99a", "#36aede", "#e4bd43", "🎓"),
  marks: T("marks", "#16b8df", "#6358e8", "#e7a944", "✏️"), analysis: T("analysis", "#626ce8", "#dc55c1", "#e3ad48", "📊"),
  reports: T("reports", "#268be0", "#9153db", "#e15fa8", "🏆"), marklists: T("marklists", "#20bcae", "#499edc", "#8b64d6", "📋"),
  "students-progress": T("students-progress", "#22c55e", "#0ea5e9", "#f59e0b", "📈"), staff: T("staff", "#24aee8", "#725ce1", "#d65ba8", "👩‍🏫"),
  mail: T("mail", "#20a9dc", "#d957a4", "#745dde", "✉️"), notifications: T("notifications", "#f59e0b", "#ef4444", "#8b5cf6", "🔔"),
  newsletters: T("newsletters", "#ec4899", "#8b5cf6", "#f59e0b", "📰"), timetable: T("timetable", "#f97316", "#2563eb", "#eab308", "🕐📅"),
  services: T("services", "#1fc49a", "#4e97da", "#faa645", "🛎️"), "parent-feedback": T("parent-feedback", "#28b7d2", "#dc58a9", "#7164df", "👨‍👩‍👧"),
  settings: T("settings", "#299ed8", "#a65bd0", "#e1b34f", "⚙️"), results: T("results", "#26b9dd", "#a95cc9", "#e6ab43", "🎯"),
  textbooks: T("textbooks", "#16a34a", "#0ea5e9", "#f59e0b", "📚"), documents: T("documents", "#f59e0b", "#dc2626", "#2563eb", "📁🗂️"),
  performance: T("performance", "#22c55e", "#06b6d4", "#a855f7", "📈"), quality: T("quality", "#f59e0b", "#22c55e", "#0ea5e9", "✅"),
  interventions: T("interventions", "#ef4444", "#f59e0b", "#22c55e", "🛟"), download: T("download", "#059669", "#0ea5e9", "#f59e0b", "⬇️"),
  print: T("print", "#475569", "#c9a227", "#0ea5e9", "🖨️"), preview: T("preview", "#a855f7", "#ec4899", "#f59e0b", "👀"),
  selections: T("selections", "#6366f1", "#06b6d4", "#22c55e", "☑️"), layout: T("layout", "#0ea5e9", "#6366f1", "#f59e0b", "🧩"),
  colors: T("colors", "#ef4444", "#f59e0b", "#22c55e", "🎨"), links: T("links", "#06b6d4", "#3b82f6", "#a855f7", "🔗"),
  account: T("account", "#0ea5e9", "#22c55e", "#f59e0b", "👤"), contact: T("contact", "#14b8a6", "#f59e0b", "#ec4899", "📞"),
  music: T("music", "#a855f7", "#ec4899", "#06b6d4", "🎵"), radio: T("radio", "#f43f5e", "#f59e0b", "#06b6d4", "📻"),
  install: T("install", "#059669", "#0ea5e9", "#c9a227", "📲"), update: T("update", "#2563eb", "#22c55e", "#f59e0b", "🔄"),
};
const KEYWORDS: [RegExp, string][] = [
  [/calendar|term dates/i, "calendar"], [/learner|student progress/i, "learners"], [/enter marks|marks entry/i, "marks"],
  [/analysis|analytics/i, "analysis"], [/report card/i, "reports"], [/mark list/i, "marklists"], [/staff|teacher/i, "staff"],
  [/mail|email|message to/i, "mail"], [/notification|notice/i, "notifications"], [/newsletter/i, "newsletters"],
  [/timetable/i, "timetable"], [/service/i, "services"], [/parent.*feedback|feedback/i, "parent-feedback"],
  [/setting/i, "settings"], [/my results|results/i, "results"], [/textbook/i, "textbooks"], [/document/i, "documents"],
  [/performance/i, "performance"], [/data quality|quality/i, "quality"], [/intervention/i, "interventions"],
  [/download/i, "download"], [/print/i, "print"], [/preview/i, "preview"], [/selection/i, "selections"],
  [/layout/i, "layout"], [/colour|color/i, "colors"], [/link|domain/i, "links"],
  [/create parent account|parent account/i, "account"], [/contact/i, "contact"],
  [/music/i, "music"], [/radio/i, "radio"], [/install/i, "install"], [/update app|download.*app/i, "update"],
  [/overview|home/i, "home"],
];
const PALETTE = Object.values(TAB_BACKGROUNDS);
export function resolveTabBackground(input: string): TabBackgroundTheme {
  const raw = (input || "").trim();
  const direct = TAB_BACKGROUNDS[raw.toLowerCase()];
  if (direct) return direct;
  for (const [re, key] of KEYWORDS) if (re.test(raw)) return TAB_BACKGROUNDS[key];
  // Every other tab still responds: stable colour from its label.
  let h = 0; for (const ch of raw.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
let layer: HTMLDivElement | null = null;
export function applyTabBackground(input: string) {
  if (typeof document === "undefined") return;
  const theme = resolveTabBackground(input);
  const root = document.documentElement;
  root.dataset.tabBackground = theme.key;
  root.style.setProperty("--tab-bg-a", theme.a);
  root.style.setProperty("--tab-bg-b", theme.b);
  root.style.setProperty("--tab-bg-c", theme.c);
  root.style.setProperty("--tab-bg-motif", `"${theme.motif}"`);
  if (!layer || !layer.isConnected) {
    layer = document.createElement("div");
    layer.className = "tab-bg-layer"; layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  }
  const reduced = root.dataset.portalMotion === "reduced" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduced && layer.animate) {
    layer.animate(
      [{ opacity: 0.55, transform: "scale(1.04)" }, { opacity: 1, transform: "scale(1)" }],
      { duration: 450, easing: "ease-out" },
    );
  }
}
// One delegated listener covers ALL tab systems site-wide (drawer, dashboard
// sub-tabs, parent dashboard, settings, calendar download/print, reports…)
// without touching each component or adding renders.
export function installTabBackgroundResponse() {
  if (typeof document === "undefined") return () => {};
  const onPointerDown = (event: Event) => {
    const target = event.target as Element | null;
    const el = target?.closest?.("button, a, [role='tab']") as HTMLElement | null;
    if (!el || el.closest("input, textarea, select")) return;
    const href = el.getAttribute("href") || "";
    const view = href.match(/[?&]view=([a-z-]+)/)?.[1];
    const label = el.dataset.tabBg || view || el.getAttribute("aria-label") || el.textContent || "";
    if (!label.trim()) return;
    applyTabBackground(label.slice(0, 80));
    el.classList.add("tab-bg-pressed");
    window.setTimeout(() => el.classList.remove("tab-bg-pressed"), 350);
  };
  document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
  return () => document.removeEventListener("pointerdown", onPointerDown, { capture: true });
}
