export type ReportMarkColorKind = "marks" | "points" | "levels" | "neutral";
export type ReportMarkSegment = { text: string; kind: ReportMarkColorKind };

export const DEFAULT_REPORT_CARD_COLORS = {
  marks: "#1d4ed8",
  totalMarks: "#0e7490",
  points: "#7e22ce",
  levels: "#b45309",
  positions: "#0e2a4a",
} as const;

export type ReportCardColors = Record<keyof typeof DEFAULT_REPORT_CARD_COLORS, string>;

export function normalizeReportCardColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
}

export function reportCardColors(profile: {
  reportMarksColor?: string;
  reportTotalMarksColor?: string;
  reportPointsColor?: string;
  reportLevelsColor?: string;
  reportPositionColor?: string;
} = {}): ReportCardColors {
  return {
    marks: normalizeReportCardColor(profile.reportMarksColor, DEFAULT_REPORT_CARD_COLORS.marks),
    totalMarks: normalizeReportCardColor(profile.reportTotalMarksColor, DEFAULT_REPORT_CARD_COLORS.totalMarks),
    points: normalizeReportCardColor(profile.reportPointsColor, DEFAULT_REPORT_CARD_COLORS.points),
    levels: normalizeReportCardColor(profile.reportLevelsColor, DEFAULT_REPORT_CARD_COLORS.levels),
    positions: normalizeReportCardColor(profile.reportPositionColor, DEFAULT_REPORT_CARD_COLORS.positions),
  };
}

/** Split the existing report-mark string into semantic pieces without changing its wording or order. */
export function reportMarkSegments(formattedMark: string): ReportMarkSegment[] {
  const match = /^([^()]+?)(?:\s+\((.*)\))?$/.exec(formattedMark.trim());
  if (!match) return [{ text: formattedMark, kind: "marks" }];
  const mark = match[1]?.trim() ?? "";
  const details = match[2];
  if (!details) return [{ text: mark, kind: "marks" }];

  const segments: ReportMarkSegment[] = [
    { text: mark, kind: "marks" },
    { text: " (", kind: "neutral" },
  ];
  details.split(" · ").forEach((detail, index) => {
    if (index) segments.push({ text: " · ", kind: "neutral" });
    segments.push({ text: detail, kind: /\bpts?\b/i.test(detail) ? "points" : "levels" });
  });
  segments.push({ text: ")", kind: "neutral" });
  return segments;
}
