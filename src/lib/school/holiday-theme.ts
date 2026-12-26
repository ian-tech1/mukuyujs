import { occasionsForYear } from "./holiday-wishes.ts";
// Automatic holiday background theme: detects the current holiday/season
// (Africa/Nairobi date) and returns matching greeting, motif and colours.
// Christmas season runs 1 Dec – 2 Jan: Christmas, then Christmas + New Year,
// then New Year — so the portal stays festive until the year starts.
export type HolidayMotif = "snow" | "fireworks" | "hearts" | "leaves" | "stars" | "confetti" | "crescent" | "gifts" | "flag" | "flowers" | "book";
export type HolidayTheme = { key: string; greeting: string; sub: string; emoji: string; motif: HolidayMotif; colors: [string, string]; flow: string[] };
const MOTIFS: Record<string, HolidayMotif> = {
  christmas: "snow", "christmas-eve": "snow", "boxing-day": "gifts", "new-year": "fireworks", "new-years-eve": "fireworks",
  valentines: "hearts", "mothers-day": "flowers", "womens-day": "flowers", "fathers-day": "confetti",
  mazingira: "leaves", "african-child": "confetti", "teachers-day": "book",
  jamhuri: "flag", madaraka: "flag", mashujaa: "flag", "labour-day": "stars",
  "eid-al-fitr": "crescent", "eid-al-adha": "crescent", ramadan: "crescent", mawlid: "crescent",
  "islamic-new-year": "crescent", "good-friday": "stars", "easter-monday": "confetti",
};
export function holidayThemeFor(dateISO: string): HolidayTheme | null {
  const [y, m, d] = dateISO.split("-").map(Number);
  if (!y || !m || !d) return null;
  const today = Date.UTC(y, m - 1, d);
  // Exact-day occasion ALWAYS wins — Boxing Day shows HAPPY BOXING DAY,
  // not the surrounding Christmas season (Ian, 2026-12-26). The season
  // themes below only fill the days around the exact holidays.
  const occasions = occasionsForYear(y);
  const exact = occasions.find((o) => o.month === m && o.day === d);
  if (exact?.key === "christmas")
    return { key: "christmas-season", greeting: "🎄 Merry Christmas!", sub: "Heri ya Krismasi from Mukuyu Junior School", emoji: "🎄", motif: "snow", colors: exact.colors, flow: ["Merry Christmas", "Heri ya Krismasi"] };
  if (exact?.key === "new-year")
    return { key: "new-year-season", greeting: `🎆 Happy New Year ${y}!`, sub: "A bright new year at Mukuyu Junior School — Hard Work Pays", emoji: "🎆", motif: "fireworks", colors: exact.colors, flow: [`Happy New Year ${y}`, "Hard Work Pays"] };
  if (exact)
    return { key: exact.key, greeting: `${exact.emoji} ${exact.headline}`, sub: exact.name, emoji: exact.emoji, motif: MOTIFS[exact.key] ?? "confetti", colors: exact.colors, flow: [exact.headline.replace(/!$/, ""), exact.name] };
  if (m === 12 && d <= 23)
    return { key: "christmas-season", greeting: "🎄 Merry Christmas!", sub: "Heri ya Krismasi from Mukuyu Junior School", emoji: "🎄", motif: "snow", colors: ["#14532d", "#b91c1c"], flow: ["Merry Christmas", "Heri ya Krismasi"] };
  if (m === 12 && d >= 27 && d <= 30)
    return { key: "christmas-new-year", greeting: `🎄 Merry Christmas & Happy New Year ${y + 1}! 🎆`, sub: "Wishing you a blessed new year — Mukuyu Junior School", emoji: "🎆", motif: "fireworks", colors: ["#14532d", "#c9a227"], flow: ["Merry Christmas", `Happy New Year ${y + 1}`] };
  if (m === 1 && d <= 2)
    return { key: "new-year-season", greeting: `🎆 Happy New Year ${y}!`, sub: "A bright new year at Mukuyu Junior School — Hard Work Pays", emoji: "🎆", motif: "fireworks", colors: ["#0b2a5b", "#c9a227"], flow: [`Happy New Year ${y}`, "Hard Work Pays"] };
  // Other holidays: theme appears up to 3 days before and on the day.
  const upcoming = occasions
    .map((o) => ({ o, diff: Math.round((Date.UTC(y, o.month - 1, o.day) - today) / 86400000) }))
    .filter(({ diff }) => diff >= 0 && diff <= 3)
    .sort((a, b) => a.diff - b.diff)[0];
  if (upcoming) {
    const { o, diff } = upcoming;
    return { key: o.key, greeting: `${o.emoji} ${o.headline}`, sub: diff === 0 ? o.name : `${o.name} in ${diff} day${diff === 1 ? "" : "s"}`, emoji: o.emoji, motif: MOTIFS[o.key] ?? "confetti", colors: o.colors, flow: [o.headline, o.name] };
  }
  return null;
}
