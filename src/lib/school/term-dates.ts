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
export function termYear(year: number): TermYear | null {
  return KENYA_TERM_YEARS.find((t) => t.year === year) ?? null;
}
export function termYearsAvailable(): number[] {
  return KENYA_TERM_YEARS.map((t) => t.year).sort((a, b) => a - b);
}
/** Periods of a year, optionally one level (level "all" periods included). */
export function termPeriodsForYear(year: number, level?: "junior" | "senior"): TermPeriod[] {
  const y = termYear(year);
  if (!y) return [];
  return y.periods
    .filter((p) => !level || p.level === "all" || p.level === level)
    .slice()
    .sort((a, b) => a.start.localeCompare(b.start) || a.level.localeCompare(b.level));
}
export type TermEvent = { period: TermPeriod; dateISO: string; edge: "opens" | "closes" | "starts" | "ends"; label: string };
/** Opening/closing marker events of a year — what the calendar grid shows. */
export function termEventsForYear(year: number): TermEvent[] {
  const out: TermEvent[] = [];
  for (const p of termPeriodsForYear(year)) {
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
export function termEventsInMonth(year: number, month: number): TermEvent[] {
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  return termEventsForYear(year).filter((e) => e.dateISO.startsWith(prefix));
}
export function termEventsOn(dateISO: string): TermEvent[] {
  return termEventsForYear(Number(dateISO.slice(0, 4))).filter((e) => e.dateISO === dateISO);
}
/** Which term/holiday a date falls in, per level (null outside published years). */
export function termStatusOn(dateISO: string, level: "junior" | "senior") {
  const year = Number(dateISO.slice(0, 4));
  const periods = [...termPeriodsForYear(year - 1, level), ...termPeriodsForYear(year, level), ...termPeriodsForYear(year + 1, level)];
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
