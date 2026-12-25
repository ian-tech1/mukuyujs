import { useEffect, useState } from "react";
import { nairobiDateISO } from "@/lib/school/holiday-wishes";
import { holidayThemeFor, type HolidayTheme } from "@/lib/school/holiday-theme";
import { getHolidayBackgroundSetting } from "@/lib/school/holiday-wishes-server";
// Automatic holiday background: detects the season/holiday and decorates the
// whole portal (login included) — garland lights, falling motif particles,
// corner scene and a greeting ribbon. Pointer-events none except dismiss.
const GLYPHS: Record<HolidayTheme["motif"], string[]> = {
  snow: ["❄", "✻", "•"], fireworks: ["✦", "✧", "•"], hearts: ["♥", "❤", "•"],
  leaves: ["🍃", "•", "✿"], stars: ["✦", "✧", "•"], confetti: ["✦", "•", "✿"], crescent: ["☾", "✦", "•"],
};
const PARTICLES = Array.from({ length: 14 }, (_, i) => ({
  left: (i * 37.7) % 100, size: 10 + ((i * 13) % 16), delay: -((i * 1.7) % 14),
  duration: 9 + ((i * 7) % 9), drift: ((i * 29) % 60) - 30, opacity: 0.35 + ((i * 11) % 50) / 100,
}));
export function HolidayBackground() {
  const [theme, setTheme] = useState<HolidayTheme | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const today = nairobiDateISO();
    const t = holidayThemeFor(today);
    if (!t) return;
    try { if (localStorage.getItem(`mukuyu-holiday-bg-dismissed-${today}`)) { setDismissed(true); } } catch { /* ignore */ }
    getHolidayBackgroundSetting().then((r) => { if (r.backgroundEnabled) setTheme(t); }).catch(() => setTheme(t));
  }, []);
  if (!theme) return null;
  const glyphs = GLYPHS[theme.motif];
  return (
    <div className="holiday-bg" aria-hidden="true" style={{ ["--holiday-a" as string]: theme.colors[0], ["--holiday-b" as string]: theme.colors[1] }}>
      <div className="holiday-bg-garland">{Array.from({ length: 16 }, (_, i) => <span key={i} style={{ animationDelay: `${(i % 7) * 0.28}s` }} />)}</div>
      {PARTICLES.map((p, i) => (
        <span key={i} className="holiday-bg-particle" style={{ left: `${p.left}%`, fontSize: p.size, animationDelay: `${p.delay}s`, animationDuration: `${p.duration}s`, opacity: p.opacity, ["--drift" as string]: `${p.drift}px` }}>
          {glyphs[i % glyphs.length]}
        </span>
      ))}
      <div className="holiday-bg-corner">{theme.emoji}</div>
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
