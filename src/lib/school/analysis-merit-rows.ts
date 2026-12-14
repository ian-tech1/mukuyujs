/** Order a complete merit roster by score without dropping learners whose score is not recorded. */
export function rankMeritRows<T>(rows: readonly T[], scoreOf: (row: T) => number | null | undefined): T[] {
  return [...rows].sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1));
}

/** Select an export roster without changing screen-wide learner counts. */
export function selectMeritExportRows<T extends { avgMean: number | null }>(rows: readonly T[], includeUnmarked = true): T[] {
  return rows.filter((row) => includeUnmarked || row.avgMean != null);
}

/** Return the sum of subject marks for the selected assessment mode, never the learner's grading points. */
export function totalMarksForMode<T extends { avgTotal: number | null; totals: Record<string, number> }>(row: T, mode: string): number | null {
  return mode === "avg" ? row.avgTotal : row.totals[mode] ?? null;
}
