export type ReportMarkColorKind = "marks" | "points" | "levels" | "neutral";
export type ReportMarkSegment = { text: string; kind: ReportMarkColorKind; levelCode?: string };

export const DEFAULT_REPORT_CARD_COLORS = {
  marks: "#1d4ed8",
  totalMarks: "#0e7490",
  points: "#7e22ce",
  levels: "#b45309",
  positions: "#0e2a4a",
} as const;

export type ReportCardColors = Record<keyof typeof DEFAULT_REPORT_CARD_COLORS, string>;
export type ReportLevelColorProfile = { reportLevelColors?: Record<string, string> };

const REPORT_LEVEL_PALETTE = [
  "#be123c", "#1d4ed8", "#047857", "#7e22ce", "#c2410c", "#0369a1", "#4d7c0f", "#a21caf",
  "#b45309", "#0f766e", "#4338ca", "#be185d", "#15803d", "#6d28d9", "#9a3412", "#0e7490",
  "#4f46e5", "#166534", "#c026d3", "#a16207",
] as const;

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

function normalizedCodes(codes: string[]) {
  return [...new Set(codes.map((code) => code.trim().toUpperCase()).filter((code) => /^[A-Z0-9_-]{1,12}$/.test(code)))].sort();
}

/** Stable, distinct defaults for the current set of grade-band codes. */
export function defaultReportLevelColors(codes: string[]): Record<string, string> {
  return Object.fromEntries(normalizedCodes(codes).map((code, index) => [code, REPORT_LEVEL_PALETTE[index % REPORT_LEVEL_PALETTE.length]]));
}

/** Return defaults merged with only valid saved hex values for the requested band codes. */
export function reportLevelColorMap(profile: ReportLevelColorProfile = {}, codes: string[] = []): Record<string, string> {
  const defaults = defaultReportLevelColors(codes);
  const saved = profile.reportLevelColors;
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return defaults;
  for (const [rawCode, value] of Object.entries(saved)) {
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,12}$/.test(code)) continue;
    if (codes.length && !defaults[code]) continue;
    if (typeof value === "string" && /^#[\da-f]{6}$/i.test(value)) defaults[code] = value.toLowerCase();
  }
  return defaults;
}

export function reportLevelColor(code: string, profile: ReportLevelColorProfile = {}, knownCodes: string[] = []): string {
  const normalized = code.trim().toUpperCase();
  const map = reportLevelColorMap(profile, [...knownCodes, normalized]);
  return map[normalized] ?? DEFAULT_REPORT_CARD_COLORS.levels;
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
    const kind = /\bpts?\b/i.test(detail) ? "points" : "levels";
    const levelCode = kind === "levels" ? /^([A-Z0-9_-]{1,12})$/i.exec(detail.trim())?.[1]?.toUpperCase() : undefined;
    segments.push({ text: detail, kind, ...(levelCode ? { levelCode } : {}) });
  });
  segments.push({ text: ")", kind: "neutral" });
  return segments;
}
