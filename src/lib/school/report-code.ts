export type ReportCodeLearner = { publicCode: string; roll: number };

export function normalizeReportCode(rawCode: string | null | undefined): string | null {
  const code = rawCode?.trim().toLowerCase() ?? "";
  return /^[a-z0-9]{4,12}$/.test(code) ? code : null;
}

/** Resolve only the unguessable public code printed in report links and QR codes. */
export function resolveReportCode<T extends ReportCodeLearner>(learners: T[], rawCode: string): T | null {
  const code = normalizeReportCode(rawCode);
  if (!code) return null;

  const matches = learners.filter((learner) => learner.publicCode.trim().toLowerCase() === code);
  return matches.length === 1 ? matches[0] : null;
}
