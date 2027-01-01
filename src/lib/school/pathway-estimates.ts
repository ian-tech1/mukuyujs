import type { Grade, Mark, Placement, Subject } from "./model.ts";

export type PathwayKey = "stem" | "socialSciences" | "artsSports";
export type PathwayEstimateValue = {
  score: number;
  subjects: string[];
  assessmentPeriods: number;
  assessments: number;
};
export type PathwayEstimate = {
  kind: "school-estimate";
  calculatedAt: string;
  coverage: string;
  values: Record<PathwayKey, PathwayEstimateValue | null>;
  ranking: PathwayKey[];
};

type PathwayBucket = Record<PathwayKey, Subject[]>;

const PATHWAY_LABELS: Record<PathwayKey, string> = {
  stem: "STEM",
  socialSciences: "Social Sciences",
  artsSports: "Arts & Sports",
};

function normalized(value: string) {
  return value.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

function subjectsForPathways(subjects: Subject[]): PathwayBucket {
  const buckets: PathwayBucket = { stem: [], socialSciences: [], artsSports: [] };
  for (const subject of subjects) {
    const name = normalized(`${subject.name} ${subject.shortName}`);
    const isArts = /creative|art|sport|music|drama|performing/.test(name);
    const isStem = /mathemat|integrated science|science|pre technical|pretechnical|agriculture|nutrition|computer|ict|technology/.test(name);
    const isSocial = /english|kiswahili|social studies|religious|christian|islamic|business|humanities/.test(name);
    if (isArts) buckets.artsSports.push(subject);
    else if (isStem) buckets.stem.push(subject);
    else if (isSocial) buckets.socialSciences.push(subject);
  }
  return buckets;
}

function gradeLevelFor(mark: Mark, grades: Grade[], placements: Placement[]) {
  const gradeId = mark.gradeId ?? placements.find((item) => item.learnerId === mark.learnerId && item.yearId === mark.yearId)?.gradeId;
  return grades.find((grade) => grade.id === gradeId)?.level ?? null;
}

function recencyWeight(gradeLevel: number | null) {
  if (gradeLevel == null) return 1;
  return Math.max(1, Math.min(2, 1 + (gradeLevel - 7) * 0.5));
}

function weightedAverage(rows: Array<{ score: number; weight: number }>) {
  const totalWeight = rows.reduce((sum, row) => sum + row.weight, 0);
  if (!totalWeight) return null;
  return rows.reduce((sum, row) => sum + row.score * row.weight, 0) / totalWeight;
}

export function calculatePathwayEstimate(input: {
  learnerId: string;
  marks: Mark[];
  subjects: Subject[];
  grades: Grade[];
  placements?: Placement[];
  now?: string;
}): PathwayEstimate | null {
  const relevantMarks = input.marks.filter((mark) => mark.learnerId === input.learnerId && Number.isFinite(mark.score));
  if (!relevantMarks.length) return null;
  const buckets = subjectsForPathways(input.subjects);
  const values = {} as Record<PathwayKey, PathwayEstimateValue | null>;
  const allPeriods = new Set<string>();
  let allAssessments = 0;

  for (const key of Object.keys(PATHWAY_LABELS) as PathwayKey[]) {
    const subjectIds = new Set(buckets[key].map((subject) => subject.id));
    const pathwayMarks = relevantMarks.filter((mark) => subjectIds.has(mark.subjectId));
    const bySubjectPeriod = new Map<string, { scores: number[]; gradeLevel: number | null }>();
    for (const mark of pathwayMarks) {
      const periodKey = `${mark.yearId}|${mark.termId}`;
      const groupKey = `${mark.subjectId}|${periodKey}`;
      const group = bySubjectPeriod.get(groupKey) ?? { scores: [], gradeLevel: gradeLevelFor(mark, input.grades, input.placements ?? []) };
      group.scores.push(mark.score);
      bySubjectPeriod.set(groupKey, group);
    }
    const rows: Array<{ score: number; weight: number }> = [];
    const subjectsUsed = new Set<string>();
    let assessmentPeriods = 0;
    let assessments = 0;
    const periods = new Set<string>();
    for (const [groupKey, group] of bySubjectPeriod) {
      if (!group.scores.length) continue;
      const [subjectId, yearId, termId] = groupKey.split("|");
      const periodKey = `${yearId}|${termId}`;
      const average = group.scores.reduce((sum, score) => sum + score, 0) / group.scores.length;
      rows.push({ score: Math.max(0, Math.min(100, average)), weight: recencyWeight(group.gradeLevel) });
      subjectsUsed.add(subjectId);
      periods.add(periodKey);
      assessments += group.scores.length;
    }
    assessmentPeriods = periods.size;
    periods.forEach((period) => allPeriods.add(period));
    allAssessments += assessments;
    const minimumSubjects = key === "artsSports" ? 1 : 2;
    const score = subjectsUsed.size >= minimumSubjects && rows.length ? weightedAverage(rows) : null;
    values[key] = score == null ? null : {
      score: Number(((score / 100) * 75).toFixed(4)),
      subjects: [...subjectsUsed].map((id) => input.subjects.find((subject) => subject.id === id)?.name ?? id),
      assessmentPeriods,
      assessments,
    };
  }

  const ranked = (Object.keys(values) as PathwayKey[])
    .filter((key) => values[key] != null)
    .sort((a, b) => (values[b]?.score ?? -1) - (values[a]?.score ?? -1));
  if (!ranked.length) return null;
  const gradeLevels = relevantMarks.map((mark) => gradeLevelFor(mark, input.grades, input.placements ?? [])).filter((level): level is number => level != null);
  const minGrade = gradeLevels.length ? Math.min(...gradeLevels) : null;
  const maxGrade = gradeLevels.length ? Math.max(...gradeLevels) : null;
  const coverage = minGrade == null || maxGrade == null
    ? `${allPeriods.size} assessment period${allPeriods.size === 1 ? "" : "s"}; grade coverage unavailable`
    : `${minGrade === maxGrade ? `Grade ${minGrade}` : `Grades ${minGrade}–${maxGrade}`}; ${allPeriods.size} assessment period${allPeriods.size === 1 ? "" : "s"}; ${allAssessments} recorded assessments`;
  return { kind: "school-estimate", calculatedAt: input.now ?? new Date().toISOString(), coverage, values, ranking: ranked };
}

export function pathwayLabel(key: PathwayKey) {
  return PATHWAY_LABELS[key];
}
