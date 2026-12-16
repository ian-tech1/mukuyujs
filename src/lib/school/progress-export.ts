import type { Grade, Learner, Mark, Placement, Stream, Subject, Term, Year } from "./model.ts";

type ProgressLearner = Pick<Learner, "id" | "fullName" | "admissionNumber" | "gradeId" | "streamId">;

export function buildLongitudinalProgressCsv(input: {
  learner: ProgressLearner;
  marks: Mark[];
  years: Year[];
  terms: Term[];
  subjects: Subject[];
  grades: Grade[];
  streams: Stream[];
  placements: Placement[];
}): string[][] {
  const { learner } = input;
  const yearById = new Map(input.years.map((year) => [year.id, year]));
  const termById = new Map(input.terms.map((term) => [term.id, term]));
  const gradeById = new Map(input.grades.map((grade) => [grade.id, grade]));
  const streamById = new Map(input.streams.map((stream) => [stream.id, stream]));
  const subjectById = new Map(input.subjects.map((subject) => [subject.id, subject]));
  const yearSort = new Map(input.years.map((year) => [year.id, year.sort]));
  const termSort = new Map(input.terms.map((term) => [term.id, term.sort]));
  const placementByYear = new Map<string, Placement>();
  for (const placement of input.placements) {
    if (placement.learnerId === learner.id && !placementByYear.has(placement.yearId)) {
      placementByYear.set(placement.yearId, placement);
    }
  }

  const marks = input.marks.filter((mark) => mark.learnerId === learner.id);
  marks.sort((a, b) => (yearSort.get(a.yearId) ?? 0) - (yearSort.get(b.yearId) ?? 0)
    || (termSort.get(a.termId) ?? 0) - (termSort.get(b.termId) ?? 0));

  const subjectIds = [...new Set([...input.subjects.map((subject) => subject.id), ...marks.map((mark) => mark.subjectId)])];
  const periods = new Map<string, {
    yearId: string;
    termId: string;
    first: Mark;
    totalsBySubject: Map<string, { sum: number; count: number }>;
  }>();
  for (const mark of marks) {
    const key = `${mark.yearId}|${mark.termId}`;
    let period = periods.get(key);
    if (!period) {
      period = { yearId: mark.yearId, termId: mark.termId, first: mark, totalsBySubject: new Map() };
      periods.set(key, period);
    }
    const total = period.totalsBySubject.get(mark.subjectId) ?? { sum: 0, count: 0 };
    total.sum += mark.score;
    total.count += 1;
    period.totalsBySubject.set(mark.subjectId, total);
  }

  const csv: string[][] = [["Learner", "Admission number", "Academic year", "Term", "Grade at assessment", "Stream at assessment", "Subject", "Mean score", "Overall period mean", "Change from previous recorded period"]];
  let priorOverall: number | null = null;
  for (const period of periods.values()) {
    const means = subjectIds.map((subjectId) => {
      const total = period.totalsBySubject.get(subjectId);
      return total ? total.sum / total.count : null;
    });
    const recorded = means.filter((value): value is number => value !== null);
    const overall = recorded.length ? recorded.reduce((sum, value) => sum + value, 0) / recorded.length : null;
    const placement = placementByYear.get(period.yearId);
    const gradeId = placement?.gradeId ?? period.first.gradeId ?? learner.gradeId;
    const streamId = placement?.streamId ?? period.first.streamId ?? learner.streamId;
    const year = yearById.get(period.yearId);
    const term = termById.get(period.termId);
    const grade = gradeById.get(gradeId);
    const stream = streamById.get(streamId);
    for (let index = 0; index < subjectIds.length; index += 1) {
      const score = means[index];
      const subjectId = subjectIds[index];
      csv.push([
        learner.fullName,
        learner.admissionNumber ?? "",
        year?.name ?? period.yearId,
        term?.name ?? period.termId,
        grade?.name ?? gradeId,
        stream?.name ?? streamId,
        subjectById.get(subjectId)?.name ?? subjectId,
        score == null ? "Not recorded" : score.toFixed(1),
        overall == null ? "Not recorded" : overall.toFixed(1),
        priorOverall == null || overall == null ? "" : (overall - priorOverall).toFixed(1),
      ]);
    }
    priorOverall = overall;
  }
  return csv;
}
