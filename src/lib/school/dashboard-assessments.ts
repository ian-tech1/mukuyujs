import type { Exam, TermAssessment } from "@/lib/school/model";

/** Select assessments for one academic period; an unconfigured period keeps all exams. */
export function activeExamsForPeriod(
  exams: Exam[],
  assessments: TermAssessment[],
  yearId: string,
  termId: string,
): Exam[] {
  const configured = assessments.filter((item) => item.yearId === yearId && item.termId === termId);
  if (!configured.length) return [...exams].sort((a, b) => a.sort - b.sort);
  const activeIds = new Set(configured.filter((item) => item.active).map((item) => item.examId));
  return exams.filter((exam) => activeIds.has(exam.id)).sort((a, b) => a.sort - b.sort);
}
