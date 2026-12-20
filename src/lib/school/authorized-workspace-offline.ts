import type { Workspace } from "./model";
import { DESKTOP_SYNC_ENTITIES, normalizeSyncRow, type SyncSnapshot } from "./offline-sync.ts";

export type AuthorizedWorkspaceHandoff = {
  actorId: string;
  workspace: Workspace;
  offlineSnapshot: SyncSnapshot;
};

/**
 * Preserve the server-returned Workspace for local storage while deriving the
 * strict subset currently rendered by Android's native offline records screen.
 * This intentionally does not infer daily attendance from term summaries.
 */
export function createAuthorizedWorkspaceHandoff(workspace: Workspace): AuthorizedWorkspaceHandoff {
  if (!workspace.me.active || workspace.me.mustChangePassword) {
    throw new Error("The account is not eligible for an offline workspace cache.");
  }

  const placementByLearnerYear = new Map(
    workspace.placements.map((placement) => [`${placement.learnerId}|${placement.yearId}`, placement]),
  );
  const learnerById = new Map(workspace.learners.map((learner) => [learner.id, learner]));

  // Pick the approved sync fields explicitly for every entity: Workspace
  // rows may carry extra portal-only fields (e.g. TermDate catNote/greeting,
  // Stream classTeacherInitials) that normalizeSyncRow rightly rejects, and
  // passing a row through raw would break the whole offline snapshot.
  const snapshot = {
    grades: workspace.grades.map((row) => normalizeSyncRow("grades", {
      id: row.id, name: row.name, level: row.level, reportTitle: row.reportTitle,
    })),
    streams: workspace.streams.map((row) => normalizeSyncRow("streams", {
      id: row.id, gradeId: row.gradeId, name: row.name, classTeacherLabel: row.classTeacherLabel, sort: row.sort,
    })),
    subjects: workspace.subjects.map((row) => normalizeSyncRow("subjects", {
      id: row.id, name: row.name, shortName: row.shortName, sort: row.sort,
    })),
    exams: workspace.exams.map((row) => normalizeSyncRow("exams", {
      id: row.id, name: row.name, code: row.code, sort: row.sort,
    })),
    academicYears: workspace.years.map((row) => normalizeSyncRow("academicYears", {
      id: row.id, name: row.name, sort: row.sort,
    })),
    terms: workspace.terms.map((row) => normalizeSyncRow("terms", {
      id: row.id, name: row.name, sort: row.sort,
    })),
    termDates: workspace.calendars.map((row) => normalizeSyncRow("termDates", {
      yearId: row.yearId, termId: row.termId, closingDate: row.closingDate,
      openingDate: row.openingDate, reportTitle: row.reportTitle, requirements: row.requirements,
    })),
    gradingBands: workspace.bands.map((row) => normalizeSyncRow("gradingBands", {
      minScore: row.minScore, code: row.code, points: row.points,
      subjectRemark: row.subjectRemark, headRemark: row.headRemark, classRemark: row.classRemark,
    })),
    learners: workspace.learners.map((row) => normalizeSyncRow("learners", {
      id: row.id, roll: row.roll, fullName: row.fullName, gender: row.gender,
      gradeId: row.gradeId, streamId: row.streamId, status: row.status,
      publicCode: row.publicCode, admissionNumber: row.admissionNumber, cohortYear: row.cohortYear,
    })),
    marks: workspace.marks.map((mark) => {
      const placement = placementByLearnerYear.get(`${mark.learnerId}|${mark.yearId}`);
      const learner = learnerById.get(mark.learnerId);
      return normalizeSyncRow("marks", {
        learnerId: mark.learnerId,
        subjectId: mark.subjectId,
        examId: mark.examId,
        score: mark.score,
        yearId: mark.yearId,
        termId: mark.termId,
        gradeId: mark.gradeId ?? placement?.gradeId ?? learner?.gradeId,
        streamId: mark.streamId ?? placement?.streamId ?? learner?.streamId,
        status: mark.status ?? "recorded",
      });
    }),
    // getWorkspace currently does not return dailyAttendance. Do not fabricate
    // daily rows from report-card totals; the readiness UI reports this gap.
    dailyAttendance: [],
    learnerTermNotes: workspace.termNotes.map((row) => normalizeSyncRow("learnerTermNotes", {
      learnerId: row.learnerId, yearId: row.yearId, termId: row.termId,
      daysPresent: row.daysPresent, daysExpected: row.daysExpected,
      conduct: row.conduct, comment: row.comment,
    })),
  } satisfies SyncSnapshot;

  // Keep a stable explicit order for deterministic payloads and easy review.
  const offlineSnapshot = Object.fromEntries(
    DESKTOP_SYNC_ENTITIES.map((entity) => [entity, snapshot[entity]]),
  ) as SyncSnapshot;

  return { actorId: workspace.me.id, workspace, offlineSnapshot };
}
