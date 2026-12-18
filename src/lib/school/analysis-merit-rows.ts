/** Order a complete merit roster by score without dropping learners whose score is not recorded. */
export function rankMeritRows<T>(rows: readonly T[], scoreOf: (row: T) => number | null | undefined): T[] {
  return [...rows].sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1));
}

/** Select an export roster without changing screen-wide learner counts. */
export function selectMeritExportRows<T extends { avgMean: number | null }>(rows: readonly T[], includeUnmarked = true): T[] {
  return rows.filter((row) => includeUnmarked || row.avgMean != null);
}

/** Index the first exported rank for each recorded score, preserving tie behavior in O(n). */
export function firstRankByScore<T>(rows: readonly T[], scoreOf: (row: T) => number | null | undefined): Map<number, number> {
  const ranks = new Map<number, number>();
  rows.forEach((row, index) => {
    const score = scoreOf(row);
    if (score != null && !ranks.has(score)) ranks.set(score, index + 1);
  });
  return ranks;
}

/** Return the sum of subject marks for the selected assessment mode, never the learner's grading points. */
export function totalMarksForMode<T extends { avgTotal: number | null; totals: Record<string, number> }>(row: T, mode: string): number | null {
  return mode === "avg" ? row.avgTotal : row.totals[mode] ?? null;
}

/** Return subject-level grading points for the selected assessment mode. */
export function totalSubjectPointsForMode<T extends {
  cells: Array<{ avg: number | null; points: number | null; byExam: Record<string, number | null> }>;
}>(row: T, mode: string, bandForScore: (score: number) => { points: number } | null): number | null {
  const points = row.cells.map((cell) => {
    if (mode === "avg") return cell.points;
    const score = cell.byExam[mode];
    return score == null ? null : bandForScore(score)?.points ?? null;
  }).filter((value): value is number => value != null);
  return points.length ? points.reduce((sum, value) => sum + value, 0) : null;
}

export type AnalysisRankingMode = "marks" | "points";

/** The score used for the learner-position column in Analysis. */
export function analysisRankingScore<T extends {
  avgTotal: number | null;
  totals: Record<string, number>;
  totalPoints: number | null;
  cells?: Array<{ avg: number | null; points: number | null; byExam: Record<string, number | null> }>;
}>(
  row: T,
  assessmentMode: string,
  rankingMode: AnalysisRankingMode,
  bandForScore?: (score: number) => { points: number } | null,
): number | null {
  return rankingMode === "points"
    ? bandForScore && row.cells ? totalSubjectPointsForMode(row as T & { cells: Array<{ avg: number | null; points: number | null; byExam: Record<string, number | null> }> }, assessmentMode, bandForScore) : row.totalPoints
    : totalMarksForMode(row, assessmentMode);
}
