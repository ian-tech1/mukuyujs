// Kenya school term dates (Ministry of Education circulars), shown on the
// 📅 Calendar tab for everyone. Add a new year here when the Ministry
// publishes its circular — the calendar, downloads and print page pick it up
// automatically. Years without a published circular show holidays only.
//
// Sources (checked 2026-12-25):
// - 2027: Ministry of Education circular REF: MOE.HQS/3/13/3/ VOL III,
//   19 Oct 2026, PS State Department for Basic Education (John L. Ololtuaa).
//   Full tables republished by Teachers Arena / Education Board, reported by
//   Education News, The Kenya Times, Pulse Kenya (4 Nov 2026), CBC Guide and
//   Teachers Updates. No 2027 circular PDF was found on education.go.ke
//   itself, so confirm against a later Ministry revision / school letter.
// - 2026: Ministry circular 9 Oct 2025 (PS Julius Bitok), one calendar for
//   pre-primary/primary/junior/senior/secondary; Term 1 opening reconfirmed
//   as Mon 5 Jan 2026 in the Ministry press release of 2 Jan 2026
//   (education.go.ke), though the circular table prints 6 Jan.
export type TermLevel = "junior" | "senior" | "all";
export type TermPeriodKind = "term" | "half-term" | "holiday" | "assessment" | "exam";
export type TermPeriod = {
  key: string; label: string; level: TermLevel; kind: TermPeriodKind;
  start: string; end: string; duration: string; emoji: string;
};
export type TermYear = { year: number; source: string; periods: TermPeriod[] };
const P = (key: string, label: string, level: TermLevel, kind: TermPeriodKind, start: string, end: string, duration: string, emoji: string): TermPeriod =>
  ({ key, label, level, kind, start, end, duration, emoji });

export const KENYA_TERM_YEARS: TermYear[] = [
  {
    year: 2026,
    source: "Ministry of Education circular, 9 Oct 2025 (PS Julius Bitok); Term 1 opening Mon 5 Jan 2026 reconfirmed by Ministry press release, 2 Jan 2026 (education.go.ke). One calendar for pre-primary, primary, junior, senior and secondary schools.",
    periods: [
      P("t1", "Term 1", "all", "term", "2026-01-05", "2026-04-02", "13 weeks", "🏫"),
      P("t1-half", "Term 1 half-term", "all", "half-term", "2026-02-25", "2026-03-01", "5 days", "🌤️"),
      P("april-holiday", "April holiday", "all", "holiday", "2026-04-07", "2026-04-24", "3 weeks", "🌴"),
      P("t2", "Term 2", "all", "term", "2026-04-27", "2026-07-31", "14 weeks", "🏫"),
      P("t2-half", "Term 2 half-term", "all", "half-term", "2026-06-24", "2026-06-28", "5 days", "🌤️"),
      P("august-holiday", "August holiday", "all", "holiday", "2026-08-03", "2026-08-21", "3 weeks", "🌴"),
      P("t3", "Term 3", "all", "term", "2026-08-24", "2026-10-23", "9 weeks", "🏫"),
      P("kpsea", "KPSEA assessment", "junior", "assessment", "2026-10-26", "2026-10-29", "4 days", "📝"),
      P("kilea", "KILEA assessment", "junior", "assessment", "2026-10-26", "2026-10-30", "5 days", "📝"),
      P("kjsea", "KJSEA & KPLEA assessments", "junior", "assessment", "2026-10-26", "2026-11-05", "7 days", "📝"),
      P("kcse", "KCSE examinations", "senior", "exam", "2026-11-02", "2026-11-20", "3 weeks", "🎓"),
      P("december-holiday", "December holiday", "all", "holiday", "2026-10-26", "2027-01-01", "10 weeks", "🎄"),
    ],
  },
  {
    year: 2027,
    source: "Ministry of Education circular REF: MOE.HQS/3/13/3/ VOL III, 19 Oct 2026 (PS John L. Ololtuaa, State Department for Basic Education), as republished in full by Teachers Arena / Education Board and reported by Education News, The Kenya Times and Pulse Kenya. Confirm against any later Ministry revision or your school letter.",
    periods: [
      // Pre-primary, primary & junior schools
      P("t1", "Term 1", "junior", "term", "2027-01-04", "2027-04-09", "14 weeks", "🏫"),
      P("t1-half", "Term 1 half-term", "junior", "half-term", "2027-02-19", "2027-02-28", "9 days", "🌤️"),
      P("april-holiday", "April holiday", "junior", "holiday", "2027-04-10", "2027-05-02", "3 weeks", "🌴"),
      P("t2", "Term 2", "junior", "term", "2027-05-03", "2027-07-30", "13 weeks", "🏫"),
      P("t2-half", "Term 2 half-term", "junior", "half-term", "2027-06-09", "2027-06-20", "11 days", "🌤️"),
      P("august-holiday", "August holiday", "junior", "holiday", "2027-07-31", "2027-08-29", "4 weeks", "🌴"),
      P("t3", "Term 3", "junior", "term", "2027-08-30", "2027-11-05", "10 weeks", "🏫"),
      P("assessments", "KPSEA, KILEA, KJSEA & KPLEA assessments", "junior", "assessment", "2027-11-01", "2027-11-05", "5 days", "📝"),
      P("december-holiday", "December holiday", "junior", "holiday", "2027-11-08", "2028-01-03", "8 weeks", "🎄"),
      // Senior & secondary schools
      P("t1", "Term 1", "senior", "term", "2027-01-04", "2027-04-02", "13 weeks", "🏫"),
      P("t1-half", "Term 1 half-term", "senior", "half-term", "2027-02-19", "2027-02-28", "10 days", "🌤️"),
      P("april-holiday", "April holiday", "senior", "holiday", "2027-04-03", "2027-05-02", "4 weeks", "🌴"),
      P("t2", "Term 2", "senior", "term", "2027-05-03", "2027-07-30", "13 weeks", "🏫"),
      P("t2-half", "Term 2 half-term", "senior", "half-term", "2027-06-09", "2027-06-20", "12 days", "🌤️"),
      P("august-holiday", "August holiday", "senior", "holiday", "2027-07-31", "2027-08-29", "4 weeks", "🌴"),
      P("t3", "Term 3", "senior", "term", "2027-08-30", "2027-11-05", "10 weeks", "🏫"),
      P("kcse", "KCSE 2027 examinations", "senior", "exam", "2027-11-08", "2027-11-26", "3 weeks", "🎓"),
      P("december-holiday", "December holiday", "senior", "holiday", "2027-11-06", "2028-01-03", "8 weeks", "🎄"),
    ],
  },
];

export const TERM_LEVEL_LABEL: Record<TermLevel, string> = {
  junior: "Pre-primary, primary & junior school",
  senior: "Senior & secondary school",
  all: "All schools (pre-primary to secondary)",
};
/** Super-admin edited years. An edited year replaces the built-in Ministry
 * year of the same number everywhere; a new year is added. */
export type TermDateOverrides = TermYear[];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function normalizeTermDateOverrides(value: unknown): TermDateOverrides {
  if (!Array.isArray(value)) return [];
  const out: TermYear[] = [];
  for (const raw of value.slice(0, 20)) {
    if (!raw || typeof raw !== "object") continue;
    const y = raw as Record<string, unknown>;
    const year = Number(y.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Array.isArray(y.periods)) continue;
    const seen = new Set<string>(); const periods: TermPeriod[] = [];
    for (const rp of y.periods.slice(0, 60)) {
      if (!rp || typeof rp !== "object") continue;
      const q = rp as Record<string, unknown>;
      const level = q.level === "senior" || q.level === "all" ? q.level : "junior";
      const kind = (["term","half-term","holiday","assessment","exam"] as const).includes(q.kind as TermPeriodKind) ? q.kind as TermPeriodKind : "term";
      const start = String(q.start ?? ""), end = String(q.end ?? "");
      if (!ISO_DATE.test(start) || !ISO_DATE.test(end) || start > end) continue;
      const key = String(q.key ?? `p${periods.length + 1}`).replace(/[^a-z0-9-]/gi, "-").slice(0, 40) || `p${periods.length + 1}`;
      const dedupe = `${level}|${key}`; if (seen.has(dedupe)) continue; seen.add(dedupe);
      periods.push({ key, label: String(q.label ?? key).slice(0, 80) || key, level, kind, start, end,
        duration: String(q.duration ?? "").slice(0, 40), emoji: String(q.emoji ?? "🏫").slice(0, 8) || "🏫" });
    }
    if (periods.length) out.push({ year, source: String(y.source ?? "Edited by the Super Admin in Settings.").slice(0, 500), periods });
  }
  return out.sort((a, b) => a.year - b.year);
}
export function mergedTermYears(overrides?: TermDateOverrides | null): TermYear[] {
  const map = new Map(KENYA_TERM_YEARS.map((t) => [t.year, t]));
  for (const t of normalizeTermDateOverrides(overrides ?? [])) map.set(t.year, t);
  return [...map.values()].sort((a, b) => a.year - b.year);
}
export function termYear(year: number, overrides?: TermDateOverrides | null): TermYear | null {
  return mergedTermYears(overrides).find((t) => t.year === year) ?? null;
}
export function termYearsAvailable(overrides?: TermDateOverrides | null): number[] {
  return mergedTermYears(overrides).map((t) => t.year);
}
/** Report-card closing/opening dates from term dates: closing = this term's
 * last day, opening = next term's first day (next year Term 1 after Term 3). */
export function reportTermDates(year: number, termNumber: number, level: "junior" | "senior" = "junior", overrides?: TermDateOverrides | null) {
  const fmt = (iso: string) => { const [yy, mm, dd] = iso.split("-").map(Number); return `${dd}/${mm}/${yy}`; };
  const termOf = (yy: number, n: number) => termPeriodsForYear(yy, level, overrides).find((p) => p.kind === "term" && p.key === `t${n}`);
  const current = termOf(year, termNumber);
  const next = termNumber < 3 ? termOf(year, termNumber + 1) : termOf(year + 1, 1);
  return { closingISO: current?.end ?? "", openingISO: next?.start ?? "",
    closingDate: current ? fmt(current.end) : "", openingDate: next ? fmt(next.start) : "" };
}
export const MINISTRY_TERM_DATES_SOURCES = [
  { label: "Ministry of Education (education.go.ke)", url: "https://www.education.go.ke/" },
  { label: "State Department for Basic Education", url: "https://www.education.go.ke/state-department-basic-education" },
] as const;
/** Periods of a year, optionally one level (level "all" periods included). */
export function termPeriodsForYear(year: number, level?: "junior" | "senior", overrides?: TermDateOverrides | null): TermPeriod[] {
  const y = termYear(year, overrides);
  if (!y) return [];
  return y.periods
    .filter((p) => !level || p.level === "all" || p.level === level)
    .slice()
    .sort((a, b) => a.start.localeCompare(b.start) || a.level.localeCompare(b.level));
}
export type TermEvent = { period: TermPeriod; dateISO: string; edge: "opens" | "closes" | "starts" | "ends"; label: string };
/** Opening/closing marker events of a year — what the calendar grid shows. */
export function termEventsForYear(year: number, overrides?: TermDateOverrides | null): TermEvent[] {
  const out: TermEvent[] = [];
  for (const p of termPeriodsForYear(year, undefined, overrides)) {
    const who = p.level === "all" ? "" : p.level === "junior" ? " (junior)" : " (senior)";
    const openWord = p.kind === "term" ? "opens" : "starts";
    const closeWord = p.kind === "term" ? "closes" : "ends";
    // Only mark edges that fall inside the viewed year (Dec holiday ends next year).
    if (p.start.startsWith(`${year}-`))
      out.push({ period: p, dateISO: p.start, edge: openWord, label: `${p.emoji} ${p.label}${who} ${openWord}` });
    if (p.end.startsWith(`${year}-`))
      out.push({ period: p, dateISO: p.end, edge: closeWord, label: `${p.emoji} ${p.label}${who} ${closeWord}` });
  }
  return out.sort((a, b) => a.dateISO.localeCompare(b.dateISO));
}
export function termEventsInMonth(year: number, month: number, overrides?: TermDateOverrides | null): TermEvent[] {
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  return termEventsForYear(year, overrides).filter((e) => e.dateISO.startsWith(prefix));
}
export function termEventsOn(dateISO: string, overrides?: TermDateOverrides | null): TermEvent[] {
  return termEventsForYear(Number(dateISO.slice(0, 4)), overrides).filter((e) => e.dateISO === dateISO);
}
/** Which term/holiday a date falls in, per level (null outside published years). */
export function termStatusOn(dateISO: string, level: "junior" | "senior", overrides?: TermDateOverrides | null) {
  const year = Number(dateISO.slice(0, 4));
  const periods = [...termPeriodsForYear(year - 1, level, overrides), ...termPeriodsForYear(year, level, overrides), ...termPeriodsForYear(year + 1, level, overrides)];
  const current = periods
    .filter((p) => p.start <= dateISO && dateISO <= p.end)
    // Half-term/assessment inside a term wins over the term itself.
    .sort((a, b) => (a.kind === "term" ? 1 : 0) - (b.kind === "term" ? 1 : 0))[0] ?? null;
  const next = periods.filter((p) => p.start > dateISO).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;
  return { current, next };
}
export function formatTermDate(iso: string) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-KE", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
