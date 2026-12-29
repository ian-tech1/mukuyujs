import { useEffect, useRef, useState } from "react";
import { nairobiDateISO } from "@/lib/school/holiday-wishes";
import { holidayThemeFor, type HolidayTheme } from "@/lib/school/holiday-theme";
import { getHolidayBackgroundSetting } from "@/lib/school/holiday-wishes-server";
// Automatic holiday background: detects the season/holiday and decorates the
// whole portal (login included) — garland lights, falling motif particles,
// large HORIZONTAL holiday headline rows flowing DOWNWARDS (Ian 2026-12-26:
// e.g. 🎁 HAPPY BOXING DAY 🎁 in large font), a moving Christmas tree in the
// Christmas season,
// corner scene and a greeting ribbon. Pointer-events none except dismiss.
// The tree is inline SVG (no image download — keeps the portal fast) and
// only animates transform/opacity; it pauses when the tab is hidden and
// stops under reduced-motion / the portal motion setting.
const TREE_LIGHTS: { cx: number; cy: number; fill: string; r?: number }[] = [
  { cx: 60, cy: 50, fill: "#facc15" }, { cx: 47, cy: 70, fill: "#ef4444" }, { cx: 73, cy: 72, fill: "#38bdf8" },
  { cx: 39, cy: 94, fill: "#facc15" }, { cx: 62, cy: 96, fill: "#f472b6" }, { cx: 83, cy: 96, fill: "#ef4444" },
  { cx: 31, cy: 120, fill: "#38bdf8" }, { cx: 53, cy: 122, fill: "#ef4444" }, { cx: 75, cy: 120, fill: "#facc15" },
  { cx: 93, cy: 122, fill: "#4ade80" }, { cx: 60, cy: 112, fill: "#ffffff", r: 2.6 }, { cx: 44, cy: 132, fill: "#f472b6", r: 2.6 },
  { cx: 84, cy: 134, fill: "#38bdf8", r: 2.6 },
];
const BAUBLES: { cx: number; cy: number; r: number; fill: string }[] = [
  { cx: 54, cy: 60, r: 4.6, fill: "#dc2626" }, { cx: 69, cy: 84, r: 5, fill: "#2563eb" },
  { cx: 46, cy: 106, r: 5.2, fill: "#9333ea" }, { cx: 79, cy: 112, r: 4.6, fill: "#ea580c" },
  { cx: 63, cy: 132, r: 5, fill: "#dc2626" },
];
function TreeSvg({ mini = false }: { mini?: boolean }) {
  return (
    <svg className="holiday-bg-tree-svg" viewBox="0 0 120 150" role="presentation" focusable="false">
      <defs>
        <linearGradient id={mini ? "mukuyu-tree-g2" : "mukuyu-tree-g1"} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22c55e" /><stop offset="55%" stopColor="#15803d" /><stop offset="100%" stopColor="#14532d" />
        </linearGradient>
        <radialGradient id={mini ? "mukuyu-star-g2" : "mukuyu-star-g1"}>
          <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" /><stop offset="100%" stopColor="#facc15" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="holiday-bg-tree-shadow" cx="60" cy="143" rx="44" ry="6.5" fill="#0f172a" opacity="0.28" />
      <ellipse cx="60" cy="141" rx="47" ry="7" fill="#ffffff" opacity="0.6" />
      <circle cx="34" cy="139" r="1.6" fill="#fff" /><circle cx="88" cy="140" r="1.4" fill="#fff" /><circle cx="66" cy="144" r="1.2" fill="#fff" />
      <path d="M50 128h20l-3 14H53z" fill="#991b1b" />
      <path d="M50 128h20l-.7 3.4H50.7z" fill="#facc15" />
      <rect x="55" y="120" width="10" height="10" rx="2" fill="#7c4a21" />
      <path d="M60 16 L86 60 Q78 54 72 61 Q66 53 60 61 Q54 53 48 61 Q42 54 34 60 Z" fill={`url(#mukuyu-tree-${mini ? "g2" : "g1"})`} />
      <path d="M60 42 L96 94 Q87 87 80 95 Q73 86 66 95 Q60 87 53 95 Q46 86 39 95 Q32 87 24 94 Z" fill={`url(#mukuyu-tree-${mini ? "g2" : "g1"})`} opacity="0.96" />
      <path d="M60 68 L107 130 Q97 122 89 131 Q81 121 73 131 Q66 122 59 131 Q52 122 45 131 Q37 121 29 131 Q21 122 13 130 Z" fill={`url(#mukuyu-tree-${mini ? "g2" : "g1"})`} />
      <path d="M48 34 Q60 27 72 34 Q66 39 60 36 Q54 39 48 34Z M38 66 Q52 58 66 65 Q58 71 50 68 Q43 71 38 66Z M80 66 Q90 61 96 66 Q88 70 80 66Z" fill="#ffffff" opacity="0.85" />
      <path d="M36 56 Q60 72 84 56 M28 86 Q60 104 92 86 M20 116 Q60 134 100 116" fill="none" stroke="#c9a227" strokeWidth="2.4" strokeLinecap="round" opacity="0.92" />
      <path d="M42 46 Q60 58 78 46 M34 76 Q60 90 86 76" fill="none" stroke="#f8fafc" strokeWidth="1.4" strokeDasharray="3 4" strokeLinecap="round" opacity="0.8" />
      {BAUBLES.map((b, i) => (
        <g key={i}><circle cx={b.cx} cy={b.cy} r={b.r} fill={b.fill} stroke="#facc15" strokeWidth="0.8" /><circle cx={b.cx - b.r * 0.35} cy={b.cy - b.r * 0.35} r={b.r * 0.28} fill="#fff" opacity="0.9" /></g>
      ))}
      {TREE_LIGHTS.map((l, i) => (
        <circle key={i} className="holiday-bg-tree-light" cx={l.cx} cy={l.cy} r={l.r ?? 3.4} fill={l.fill} style={{ animationDelay: `${(i % 6) * 0.26}s` }} />
      ))}
      <g className="holiday-bg-tree-bell"><path d="M96 76 q7 2 6 10 l1 4 h-14 l1-4 q-1-8 6-10Z" fill="#facc15" stroke="#b45309" /><circle cx="96" cy="93" r="2.4" fill="#b45309" /></g>
      <g className="holiday-bg-tree-bell" style={{ animationDelay: "0.7s" }}><path d="M24 102 q6 2 5 9 l1 3.4 H18 l1-3.4 q-1-7 5-9Z" fill="#fde68a" stroke="#b45309" /><circle cx="24" cy="117" r="2" fill="#b45309" /></g>
      <path d="M101 118 q6-8 11-3" fill="none" stroke="#fff" strokeWidth="4.4" strokeLinecap="round" />
      <path d="M101 118 q6-8 11-3" fill="none" stroke="#dc2626" strokeWidth="4.4" strokeDasharray="4 4" strokeLinecap="round" />
      <circle cx="60" cy="11" r="17" fill={`url(#mukuyu-star-${mini ? "g2" : "g1"})`} />
      <path className="holiday-bg-tree-star" d="M60 0l3.4 7.8 8.4.8-6.3 5.6 1.9 8.2L60 18.2l-7.4 4.2 1.9-8.2-6.3-5.6 8.4-.8z" fill="#facc15" stroke="#c9a227" strokeWidth="1" />
      <g><rect x="14" y="131" width="16" height="12" rx="1.6" fill="#b91c1c" /><path d="M22 131v12M14 137h16" stroke="#facc15" strokeWidth="2" /><path d="M22 131 q-6-6-9-1 q5 4 9 1 q4 3 9-1 q-3-5-9 1Z" fill="#facc15" /></g>
      <g><rect x="90" y="133" width="14" height="10" rx="1.6" fill="#1d4ed8" /><path d="M97 133v10M90 138h14" stroke="#fff" strokeWidth="1.8" /><path d="M97 133 q-5-5-8-1 q4 3.4 8 1 q4 2.4 8-1 q-3-4-8 1Z" fill="#fff" /></g>
      {!mini && <g><rect x="36" y="135" width="48" height="10" rx="5" fill="#7f1d1d" stroke="#c9a227" /><text x="60" y="142.2" textAnchor="middle" fontSize="5.4" fontWeight="800" fill="#fff7e0">Hard Work Pays</text></g>}
    </svg>
  );
}
function MovingChristmasTree() {
  // One tree only (the duplicate mini tree doubled the SVG/animation nodes).
  return (
    <div className="holiday-bg-tree" aria-hidden="true">
      <span className="holiday-bg-tree-bubble">🎄 Merry Christmas!</span>
      <TreeSvg />
    </div>
  );
}
const GLYPHS: Record<HolidayTheme["motif"], string[]> = {
  snow: ["❄", "✻", "•"], fireworks: ["✦", "✧", "•"], hearts: ["♥", "❤", "•"],
  leaves: ["🍃", "•", "✿"], stars: ["✦", "✧", "•"], confetti: ["✦", "•", "✿"], crescent: ["☾", "✦", "•"],
  gifts: ["🎁", "✦", "•"], flag: ["🇰🇪", "✦", "•"], flowers: ["🌸", "💐", "•"], book: ["🍎", "📚", "•"],
};
// Large horizontal headline rows gently falling downwards, staggered so
// some are always on screen. Kept to 3 rows (was 5) + 6 particles (was 14)
// + 8 garland lights (was 16) so the wishes stay but repaint cost drops.
const FLOW_ROWS = [
  { x: "0vw", duration: 42, delay: -6, secondary: false },
  { x: "-14vw", duration: 52, delay: -24, secondary: true },
  { x: "12vw", duration: 47, delay: -36, secondary: false },
];
const PARTICLES = Array.from({ length: 6 }, (_, i) => ({
  left: (i * 37.7) % 100, size: 10 + ((i * 13) % 16), delay: -((i * 1.7) % 14),
  duration: 9 + ((i * 7) % 9), drift: ((i * 29) % 60) - 30, opacity: 0.35 + ((i * 11) % 50) / 100,
}));
export function HolidayBackground() {
  const [theme, setTheme] = useState<HolidayTheme | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const today = nairobiDateISO();
    const t = holidayThemeFor(today);
    if (!t) return;
    try { if (localStorage.getItem(`mukuyu-holiday-bg-dismissed-${today}`)) { setDismissed(true); } } catch { /* ignore */ }
    getHolidayBackgroundSetting().then((r) => { if (r.backgroundEnabled) setTheme(t); }).catch(() => setTheme(t));
  }, []);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Pause overlay animation while the user scrolls/taps: continuous repaint
  // over the page made phone Chrome taps feel unresponsive. Direct class
  // toggle (no re-render), resumes shortly after interaction stops.
  useEffect(() => {
    let t = 0;
    const stillPaused = () => document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onScroll = () => { rootRef.current?.classList.add("holiday-bg-paused"); window.clearTimeout(t); t = window.setTimeout(() => { if (!stillPaused()) rootRef.current?.classList.remove("holiday-bg-paused"); }, 2000); }; // longer phone scroll pause, visual unchanged
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("touchstart", onScroll, { passive: true });
    window.addEventListener("touchmove", onScroll, { passive: true });
    window.addEventListener("pointerdown", onScroll, { passive: true });
    window.addEventListener("wheel", onScroll, { passive: true });
    window.addEventListener("keydown", onScroll);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("touchstart", onScroll); window.removeEventListener("touchmove", onScroll); window.removeEventListener("pointerdown", onScroll); window.removeEventListener("wheel", onScroll); window.removeEventListener("keydown", onScroll); window.clearTimeout(t); };
  }, []);
  useEffect(() => {
    const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onVis = () => setPaused(document.hidden || reduced());
    const onBlur = () => setPaused(true);
    onVis();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onVis); };
  }, []);
  if (!theme) return null;
  const glyphs = GLYPHS[theme.motif];
  return (
    <div ref={rootRef} className={`holiday-bg${paused ? " holiday-bg-paused" : ""}`} aria-hidden="true" style={{ ["--holiday-a" as string]: theme.colors[0], ["--holiday-b" as string]: theme.colors[1] }}>
      <div className="holiday-bg-garland">{Array.from({ length: 8 }, (_, i) => <span key={i} style={{ animationDelay: `${(i % 7) * 0.28}s` }} />)}</div>
      <div className="holiday-bg-flow" aria-hidden="true">
        {FLOW_ROWS.map((row, i) => (
          <span key={i} className={`holiday-bg-flow-row${row.secondary ? " holiday-bg-flow-row-sub" : ""}`}
            style={{ animationDuration: `${row.duration}s`, animationDelay: `${row.delay}s`, ["--flow-x" as string]: row.x }}>
            {theme.emoji} {theme.flow[row.secondary ? 1 : 0] ?? theme.flow[0]} {theme.emoji}
          </span>
        ))}
      </div>
      {PARTICLES.map((p, i) => (
        <span key={i} className="holiday-bg-particle" style={{ left: `${p.left}%`, fontSize: p.size, animationDelay: `${p.delay}s`, animationDuration: `${p.duration}s`, opacity: p.opacity, ["--drift" as string]: `${p.drift}px` }}>
          {glyphs[i % glyphs.length]}
        </span>
      ))}
      {theme.key.includes("christmas")
        ? <MovingChristmasTree />
        : <div className="holiday-bg-corner">{theme.emoji}</div>}
      {!dismissed && (
        <div className="holiday-bg-ribbon" role="status">
          <span><strong>{theme.greeting}</strong><small>{theme.sub}</small></span>
          <button type="button" aria-label="Hide holiday greeting for today" onClick={() => {
            setDismissed(true);
            try { localStorage.setItem(`mukuyu-holiday-bg-dismissed-${nairobiDateISO()}`, "1"); } catch { /* ignore */ }
          }}>×</button>
        </div>
      )}
    </div>
  );
}
