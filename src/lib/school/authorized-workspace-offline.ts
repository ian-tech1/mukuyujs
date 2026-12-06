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

  const snapshot = {
    grades: workspace.grades.map((row) => normalizeSyncRow("grades", row)),
    streams: workspace.streams.map((row) => normalizeSyncRow("streams", {
      id: row.id, gradeId: row.gradeId, name: row.name, classTeacherLabel: row.classTeacherLabel, sort: row.sort,
    })),
    subjects: workspace.subjects.map((row) => normalizeSyncRow("subjects", row)),
    exams: workspace.exams.map((row) => normalizeSyncRow("exams", row)),
    academicYears: workspace.years.map((row) => normalizeSyncRow("academicYears", row)),
    terms: workspace.terms.map((row) => normalizeSyncRow("terms", row)),
    termDates: workspace.calendars.map((row) => normalizeSyncRow("termDates", row)),
    gradingBands: workspace.bands.map((row) => normalizeSyncRow("gradingBands", row)),
    learners: workspace.learners.map((row) => normalizeSyncRow("learners", row)),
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
    learnerTermNotes: workspace.termNotes.map((row) => normalizeSyncRow("learnerTermNotes", row)),
  } satisfies SyncSnapshot;

  // Keep a stable explicit order for deterministic payloads and easy review.
  const offlineSnapshot = Object.fromEntries(
    DESKTOP_SYNC_ENTITIES.map((entity) => [entity, snapshot[entity]]),
  ) as SyncSnapshot;

  return { actorId: workspace.me.id, workspace, offlineSnapshot };
}
