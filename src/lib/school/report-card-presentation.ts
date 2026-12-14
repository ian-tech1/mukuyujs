export type ReportMarkColorKind = "marks" | "points" | "levels" | "neutral";
export type ReportMarkSegment = { text: string; kind: ReportMarkColorKind };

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
