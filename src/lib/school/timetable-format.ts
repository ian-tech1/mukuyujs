import type { Grade, Stream, Subject, TimetableEntry, TimetablePeriod } from "@/lib/school/model";

export function subjectFace(subject: Subject | undefined) {
  const key = subject?.shortName.trim().toUpperCase() ?? "";
  const known: Record<string, string> = { MATH: "maths", ENG: "eng", KIS: "kisw", SST: "sst", CRE: "cre", SCI: "int. sci", AGR: "agric", "C/A": "cas", PRE: "pre-tech" };
  return known[key] || subject?.shortName.toLowerCase() || subject?.name.toLowerCase() || "lesson";
}

export function coveredPeriodIds(entry: TimetableEntry, periods: TimetablePeriod[]) {
  const sorted = [...periods].sort((a, b) => a.sort - b.sort);
  const start = sorted.find((period) => period.id === entry.periodId);
  if (!start) return [entry.periodId];
  const ids = [start.id];
  for (const period of sorted) {
    if (period.sort <= start.sort || ids.length >= (entry.blockLength || 1)) continue;
    if (period.isBreak || period.sort !== sorted.find((item) => item.id === ids[ids.length - 1])!.sort + 1) break;
    ids.push(period.id);
  }
  return ids;
}

export function classCode(grade: Grade | undefined, stream: Stream | undefined) {
  if (grade?.level && stream) return `${grade.level}${stream.name.replace(/\s+/g, "")}`.toUpperCase();
  return `${grade?.name ?? "Class"}${stream ? ` ${stream.name}` : ""}`.trim();
}

