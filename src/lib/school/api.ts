import { createServerFn } from "@tanstack/react-start";
import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { getSql, type Sql } from "@/lib/db";
import { PORTAL_BACKDROP_THEME_IDS, type AppearancePalette, type Assignment, type AvailabilityLevel, type Band, type ClassConstraint, type Decorated, type Exam, type Grade, type Learner, type LessonRelation, type MailItem, type Mark, type MarkControl, type Me, type PathwayScores, type Placement, type Profile, type ReportExtras, type Role, type StaffMember, type Stream, type Subject, type SubjectConstraint, type SubjectRemark, type SubjectTeacherSlot, type TeacherContract, type TermAssessment, type TermNote, type TimetableAvailability, type TimetableEntry, type TimetablePeriod, type TimetableRequirement, type TimetableRoom, type TimetableState, type TimetableVersion, type Workspace } from "@/lib/school/model";
import { DEFAULT_APPEARANCE, isAdmin, buildBoards, decorate, canEditLearner, canEditMark, canEnterMark, canViewMark, markControlFor, canManageTimetable } from "@/lib/school/model";
import { actorFromUserRow, asRole, canAccessStream, hasPrivilege, isPowerful, isTrueSuper, requireActorMe, requirePowerful, resolveMarkControl, type ActorUserRow, type MarkControlRow, type StreamAssignment } from "@/lib/school/actor";
import { initialsForSubject, meanForPeriod, previousPeriod } from "@/lib/school/extras";
import { canReadPortalMusic, isSupportedMusicSource, normalizeMusicAttribution, normalizeMusicOptions } from "@/lib/school/music";
import { DEFAULT_WELCOME_DISPLAY, normalizeWelcomeDisplay, type WelcomeDisplayOptions } from "@/lib/school/welcome-display";
import { normalizeSpotifyTrackResults, spotifyTrackSearchUrl } from "@/lib/school/spotify";
import { jamendoSearchUrl, normalizeJamendoSearchResults } from "@/lib/school/music-catalogs/jamendo";
import { soundCloudSearchUrl, normalizeSoundCloudSearchResults } from "@/lib/school/music-catalogs/soundcloud";
import { internetArchiveGenreSearchUrl, internetArchiveSearchUrl, normalizeInternetArchiveResults, safeInternetArchiveFileUrl } from "@/lib/school/music-catalogs/internet-archive";
import { normalizeYouTubeSearchResults, youtubeSearchUrl } from "@/lib/school/music-catalogs/youtube";
import type { MusicCatalogProvider, MusicCatalogResult } from "@/lib/school/music-catalogs/types";
import { applyDoubleRule, auditTimetable, distributionWithDoubleDay, generateTimetableDraft as buildTimetableDraft, isValidDistribution, parseDistribution, subtractLessonPeriods, type EngineOptimizationProfile, type EnginePlacement, type EngineSubjectRule } from "@/lib/school/timetable-engine";
import { DEFAULT_ADMISSION_NUMBER_SETTINGS, normalizeAdmissionNumberSettings, validateAdmissionNumberSettings, type AdmissionNumberSettings } from "@/lib/school/admission-number";
import { DEFAULT_ROLE_ACCESS, normalizeRoleAccess, canActorAccess, type RoleAccessPolicy } from "@/lib/school/role-access";
import { normalizeReportCode, resolveReportCode } from "@/lib/school/report-code";
import { buildReportExamChoices, filterReportMarksToGrade, remapMarksForReport, reportExamLabel, validateReportExamSelection } from "@/lib/school/report-period";
import { isValidParentEmail, matchLearnerName, matchesGuardianContact, normalizeLearnerName, normalizeParentEmail } from "@/lib/school/parent-access";
import { ACCOUNT_ESCALATED_LOCK_MS, ACCOUNT_FAILURE_LIMIT, ACCOUNT_LOCK_MS, ACCOUNT_WINDOW_MS, IP_LOCK_MS, IP_WINDOW_MS, LOGIN_LOCKOUT_MESSAGE, evaluateLoginLimits, extractClientIp, isLoginRateLimitEnabled, loginAccountKey, loginFailureLimit, loginIpKey, type LoginLimitState } from "@/lib/school/login-rate-limit";
import { resolveSubjectHeader } from "@/lib/school/subject-header";
import { reportCardColors } from "@/lib/school/report-card-presentation";
import { DEFAULT_REPORT_BACKUP_DOMAIN, DEFAULT_REPORT_PRIMARY_DOMAIN, normalizeReportDomain, reportLinksEmailText } from "@/lib/school/report-link";
import { sendSchoolBackupEmail } from "@/lib/school/backup-email";
import { emailFooter, emailFromHeader, resolveSchoolName, withEmailFooter } from "@/lib/school/email-footer";
import { passwordChangeConfirmationEmail, type PasswordChangeKind } from "@/lib/school/password-reset-email";
import { MAX_EXPANDED_BACKUP_JSON_BYTES, MAX_GZIPPED_BACKUP_BASE64_CHARS, MAX_GZIPPED_BACKUP_BYTES, MAX_WEB_BACKUP_JSON_BYTES } from "@/lib/school/backup-format";
import { decodeBackupFromStorage, encodeBackupForStorage } from "@/lib/school/backup-storage";
import { isValidSchoolAppIconDataUrl } from "@/lib/school/app-icon";
import { nextQrFeedbackStatus } from "@/lib/school/qr-feedback-status";
import { calculatePathwayEstimate } from "@/lib/school/pathway-estimates";
import { applyDesktopSyncResponse, createDesktopPairingCode as createPairCode, getDesktopLocalSyncChanges as buildLocalSyncChanges, listDesktopLocalConflicts, listDesktopSyncDevices as listSyncDevices, resolveDesktopLocalConflict, revokeDesktopSyncDevice as revokeSyncDevice } from "@/lib/school/offline-sync";
import { canAssignTextbook, canAssignTextbookToAll, canDeleteTextbookAssignment, canViewTextbookAssignment, MAX_TEXTBOOK_RECIPIENTS, type TextbookWorkspace } from "@/lib/school/model";
import { appendRescopeMarker, bumpSyncEpochAfterRestore, captureRowAfterWrite, captureRowsAfterWrite, captureScopeAfterWrite, captureSnapshottedRows, snapshotSyncRows, withExistingTransactionCapture, withSyncCapture } from "@/lib/school/domain/capture";
import { designateNativeSyncTestAccount as designateTestAccount, getNativeSyncAdminOverview as loadNativeSyncAdminOverview, removeNativeSyncTestAccount as removeTestAccount, updateNativeSyncSettings as patchNativeSyncSettings, type NativeSyncSettingsPatch } from "@/lib/native-sync/admin";
import { pruneNativeSyncRetention, reconcileNativeSyncRowState, seedNativeSyncRowState } from "@/lib/native-sync/maintenance";
import { deleteDocument as deleteSchoolDocumentRecord, downloadDocument as downloadSchoolDocumentRecord, listDocuments as listSchoolDocumentRecords, uploadDocument as uploadSchoolDocumentRecord, type DocumentVisibility } from "@/lib/school/documents-service";
import { DOCUMENT_MAX_BYTES } from "@/lib/school/documents";
import { isValidParentPhone, normalizeParentPhone, PARENT_PHONE_REQUIRED } from "@/lib/school/parent-phone";
import { MINISTRY_TERM_DATES_SOURCES, normalizeTermDateOverrides, type TermDateOverrides } from "@/lib/school/term-dates";

type SessionData = { userId: string; v: number };
let spotifyTokenCache: { accessToken: string; expiresAt: number } | null = null;
let soundCloudTokenCache: { accessToken: string; expiresAt: number } | null = null;

async function sessionApi() {
  // Read and validate the secret only when server-side session handling runs.
  // This module is also imported by client components, so a module-level check
  // incorrectly throws in the browser even when Vercel has SESSION_SECRET set.
  const secret = process.env.SESSION_SECRET ?? (process.env.NODE_ENV === "production" ? "" : "mukuyu-local-preview-only-session-secret");
  if (!secret) throw new Error("SESSION_SECRET must be configured in production before the school portal can start.");

  const { deleteCookie, getCookie, setCookie } = await import("@tanstack/react-start/server");
  const cookieName = "mukuyu";
  const cookieOptions = { httpOnly: true, sameSite: "lax" as const, path: "/", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 14 };
  const sign = (value: string) => createHmac("sha256", secret).update(value).digest("base64url");
  const encode = (data: SessionData) => {
    const value = Buffer.from(JSON.stringify(data), "utf8").toString("base64url");
    return `${value}.${sign(value)}`;
  };
  const decode = (raw: string | undefined): SessionData => {
    if (!raw) return { userId: "", v: 0 };
    const separator = raw.lastIndexOf(".");
    if (separator <= 0) return { userId: "", v: 0 };
    const value = raw.slice(0, separator);
    const signature = raw.slice(separator + 1);
    const expected = Buffer.from(sign(value));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { userId: "", v: 0 };
    try {
      const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<SessionData>;
      if (typeof parsed.userId !== "string" || !Number.isFinite(Number(parsed.v))) return { userId: "", v: 0 };
      return { userId: parsed.userId, v: Number(parsed.v) };
    } catch {
      return { userId: "", v: 0 };
    }
  };
  let data = decode(getCookie(cookieName));
  return {
    get data() { return data; },
    async update(next: SessionData) { data = { userId: next.userId, v: Number(next.v) }; setCookie(cookieName, encode(data), cookieOptions); },
    async clear() { data = { userId: "", v: 0 }; deleteCookie(cookieName, cookieOptions); },
  };
}

function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "hex");
  if (prev.length !== next.length) return false;
  return timingSafeEqual(prev, next);
}

function newId(prefix: string) {
  return `${prefix}_${randomBytes(9).toString("hex")}`;
}


async function timetableAdminEditsAllowed() {
  const sql = await getSql();
  const rows = await sql<{ admins_can_edit: boolean }>`select admins_can_edit from timetable_admin_permissions where id = 1`;
  return Boolean(rows[0]?.admins_can_edit);
}

async function requireTimetableEditor(me: Me) {
  if (isPowerful(me)) return;
  if (me.role === "admin" && await timetableAdminEditsAllowed()) return;
  throw new Error("Timetable editing is disabled for admins by the super admin. Ask the super admin to allow timetable changes.");
}

async function readActor(): Promise<Me | null> {
  const session = await sessionApi();
  if (!session.data.userId) return null;
  const sql = await getSql();
  const rows = await sql<ActorUserRow>`select id, email, full_name, role, learner_id, active, session_version, priv_settings, priv_staff, priv_import, priv_calendar, is_deputy, delegated_responsibilities, must_change_password from users where id = ${session.data.userId}`;
  return actorFromUserRow(rows[0], session.data.v);
}

export async function requireActor(options: { allowParentPasswordChange?: boolean } = {}) {
  return requireActorMe(await readActor(), options);
}

/**
 * Reserve or replay a stable local-first operation. Mutation handlers must call
 * this inside their transaction before changing domain rows, then write the
 * final response to the same ledger row. A duplicate operation ID with a
 * different payload is rejected rather than silently replayed.
 */
export const claimLocalFirstOperation = createServerFn({ method: "POST" })
  .validator((input: {
    operationId: string;
    entityType: string;
    entityId: string;
    operationKind: string;
    payloadHash: string;
  }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const operationId = data.operationId.trim();
    const entityType = data.entityType.trim();
    const entityId = data.entityId.trim();
    const operationKind = data.operationKind.trim();
    const payloadHash = data.payloadHash.trim().toLowerCase();
    if (!/^[0-9a-f-]{16,128}$/i.test(operationId)) throw new Error("Invalid local-first operation ID.");
    if (!entityType || !entityId || !operationKind) throw new Error("Local-first operation metadata is incomplete.");
    if (!/^[0-9a-f]{64}$/.test(payloadHash)) throw new Error("Invalid local-first payload hash.");
    const sql = await getSql();
    await sql`
      insert into local_first_operation_ledger
        (school_id, operation_id, actor_id, entity_type, entity_id, operation_kind, payload_hash)
      values (1, ${operationId}, ${me.id}, ${entityType}, ${entityId}, ${operationKind}, ${payloadHash})
      on conflict (school_id, operation_id) do nothing
    `;
    const rows = await sql<{
      actor_id: string;
      entity_type: string;
      entity_id: string;
      operation_kind: string;
      payload_hash: string;
      status: "processing" | "acknowledged" | "conflict" | "rejected";
      response: unknown;
    }>`
      select actor_id, entity_type, entity_id, operation_kind, payload_hash, status, response
      from local_first_operation_ledger
      where school_id = 1 and operation_id = ${operationId}
      limit 1
    `;
    const row = rows[0];
    if (!row) throw new Error("The local-first operation could not be recorded.");
    if (row.actor_id !== me.id || row.entity_type !== entityType || row.entity_id !== entityId || row.operation_kind !== operationKind || row.payload_hash !== payloadHash) {
      throw new Error("This operation ID is already bound to a different actor or payload.");
    }
    return { operationId, status: row.status, response: row.response ?? null };
  });

function readGender(value?: string) {
  const text = (value ?? "").trim().toUpperCase();
  if (!text) return "";
  if (text.startsWith("F") || text.startsWith("GIRL") || text === "W") return "FEMALE";
  if (text.startsWith("M") || text.startsWith("BOY")) return "MALE";
  return "";
}

function publicCode() {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 8; i += 1) out += alphabet[randomInt(alphabet.length)];
  return out;
}

async function freshCode(sql: Awaited<ReturnType<typeof getSql>>) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = publicCode();
    const taken = await sql<{ id: string }>`select id from learners where public_code = ${code}`;
    if (!taken.length) return code;
  }
  return publicCode() + publicCode().slice(0, 2);
}

async function freshAdmissionNumber(sql: Awaited<ReturnType<typeof getSql>>) {
  const year = new Date().getFullYear();
  const rows = await sql<{ prefix: string; include_year: boolean; number_digits: number }>`select prefix, include_year, number_digits from admission_number_settings where id = 1`;
  const settings = normalizeAdmissionNumberSettings({
    prefix: rows[0]?.prefix,
    includeYear: rows[0]?.include_year,
    numberDigits: rows[0]?.number_digits,
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const parts = [settings.prefix];
    if (settings.includeYear) parts.push(String(year));
    parts.push(String(randomInt(0, 10 ** settings.numberDigits)).padStart(settings.numberDigits, "0"));
    const value = parts.join("-");
    const exists = await sql<{ id: string }>`select id from learners where upper(admission_number) = ${value}`;
    if (!exists[0]) return value;
  }
  throw new Error("Could not generate a unique admission number. Please try again.");
}

export const getAdmissionNumberSettings = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can view admission-number formatting settings.");
  const sql = await getSql();
  const rows = await sql<{ prefix: string; include_year: boolean; number_digits: number }>`select prefix, include_year, number_digits from admission_number_settings where id = 1`;
  return normalizeAdmissionNumberSettings(rows[0] ? {
    prefix: rows[0].prefix,
    includeYear: rows[0].include_year,
    numberDigits: rows[0].number_digits,
  } : DEFAULT_ADMISSION_NUMBER_SETTINGS);
});

export const saveAdmissionNumberSettings = createServerFn({ method: "POST" })
  .validator((input: AdmissionNumberSettings) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can change admission-number formatting settings.");
    const settings = validateAdmissionNumberSettings(data);
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into admission_number_settings (id, prefix, include_year, number_digits, updated_by, updated_at)
        values (1, ${settings.prefix}, ${settings.includeYear}, ${settings.numberDigits}, ${me.id}, now())
        on conflict (id) do update set prefix = excluded.prefix, include_year = excluded.include_year,
          number_digits = excluded.number_digits, updated_by = excluded.updated_by, updated_at = now()`;
      await captureRowAfterWrite(tx, capture, "admission_number_settings", [1], { actorId: me.id, origin: "web" });
    });
    return settings;
  });

async function reportForGrade(sql: Awaited<ReturnType<typeof getSql>>, gradeId: string, yearId: string, termId: string, learnerIds: string[]) {
  const { subjects, exams, bands, streams, learners, marks } = await loadGradeBook(sql, gradeId, yearId, termId);
  const configuredAssessments = await sql<{ exam_id: string; active: boolean }>`select exam_id, active from term_assessments where year_id = ${yearId} and term_id = ${termId}`;
  const activeIds = configuredAssessments.length ? new Set(configuredAssessments.filter((item) => item.active).map((item) => item.exam_id)) : null;
  const reportExams = activeIds ? exams.filter((exam) => activeIds.has(exam.id)) : exams;
  const reportMarks = activeIds ? marks.filter((mark) => activeIds.has(mark.examId)) : marks;
  const rows = decorate(buildBoards(learners, reportMarks, subjects, reportExams, bands), streams, reportExams).filter((row) =>
    learnerIds.includes(row.learner.id),
  );
  return { subjects, exams: reportExams, bands, streams, rows };
}

type SqlHandle = Awaited<ReturnType<typeof getSql>>;

/**
 * Every active learner placed in the class they were in during `yearId`.
 * Order of truth: a saved placement for that year, then the class stamped on their marks (for years
 * that are over, or when they were promoted after their marks were entered), then their live class.
 * A learner with no trace in a finished year is left out, so a new 2027 Grade 7 never shows up in 2026.
 */
async function learnersAtYear(sql: SqlHandle, yearId: string) {
  const years = await sql<{ id: string; sort: number }>`select id, sort from academic_years`;
  const profile = await sql<{ active_year_id: string }>`select active_year_id from school_profile where id = 1`;
  const sortOf = (id: string) => Number(years.find((year) => year.id === id)?.sort ?? 0);
  const isPast = sortOf(yearId) < sortOf(profile[0]?.active_year_id ?? yearId);
  const isActiveYear = yearId === (profile[0]?.active_year_id ?? yearId);
  return sql<Learner>`
    select * from (
      select l.id, l.roll, l.full_name as "fullName", l.gender,
        coalesce(p.grade_id, case when mk.grade_id is not null and (${isPast} or gm.level < gl.level) then mk.grade_id when ${isActiveYear} then l.grade_id else null end) as "gradeId",
        coalesce(p.stream_id, case when mk.grade_id is not null and (${isPast} or gm.level < gl.level) then mk.stream_id when ${isActiveYear} then l.stream_id else null end) as "streamId",
        l.status, l.public_code as "publicCode", l.admission_number as "admissionNumber", l.cohort_year as "cohortYear"
      from learners l
      left join learner_year_placements p on p.learner_id = l.id and p.year_id = ${yearId}
      left join lateral (
        select m.grade_id, m.stream_id from marks m where m.learner_id = l.id and m.year_id = ${yearId} order by m.updated_at desc limit 1
      ) mk on true
      left join grades gm on gm.id = mk.grade_id
      left join grades gl on gl.id = l.grade_id
      where l.status = 'active'
    ) placed where placed."gradeId" is not null`;
}

/** Call before moving learners up a grade: saves the class they leave under the year their marks belong to. */
async function movesUpAGrade(sql: SqlHandle, fromGradeId: string, toGradeId: string) {
  const levels = await sql<{ id: string; level: number }>`select id, level from grades where id in (${fromGradeId}, ${toGradeId})`;
  const from = levels.find((row) => row.id === fromGradeId);
  const to = levels.find((row) => row.id === toGradeId);
  return Boolean(from && to && Number(to.level) > Number(from.level));
}

async function recordPlacements(sql: SqlHandle, learnerIds: string[], actorId?: string) {
  const profile = await sql<{ active_year_id: string }>`select active_year_id from school_profile where id = 1`;
  const targets: { id: string; yearId: string }[] = [];
  for (const id of learnerIds) {
    const latest = await sql<{ year_id: string }>`
      select m.year_id from marks m join academic_years y on y.id = m.year_id where m.learner_id = ${id} order by y.sort desc limit 1`;
    const yearId = latest[0]?.year_id ?? profile[0]?.active_year_id;
    if (yearId) targets.push({ id, yearId });
  }
  if (!targets.length) return;
  await withSyncCapture(sql, async (tx, capture) => {
    for (const { id, yearId } of targets) {
      await tx`
        insert into learner_year_placements (learner_id, year_id, grade_id, stream_id)
        select id, ${yearId}, grade_id, stream_id from learners where id = ${id}
        on conflict (learner_id, year_id) do nothing`;
      await captureRowAfterWrite(tx, capture, "learner_year_placements", [id, yearId], { actorId: actorId ?? null, origin: "web" }, { deleteIfMissing: false });
    }
  });
}

async function loadGradeBook(sql: Awaited<ReturnType<typeof getSql>>, gradeId: string, yearId: string, termId: string) {
  const subjects = await sql<{ id: string; name: string; shortName: string; sort: number }>`select id, name, short_name as "shortName", sort from subjects order by sort`;
  const allExams = await sql<{ id: string; name: string; code: string; sort: number }>`select id, name, code, sort from exams order by sort`;
  const assessmentRows = await sql<{ exam_id: string; active: boolean }>`select exam_id, active from term_assessments where year_id = ${yearId} and term_id = ${termId}`;
  const exams = assessmentRows.length ? allExams.filter((exam) => assessmentRows.some((row) => row.exam_id === exam.id && row.active)) : allExams;
  const bands = await sql<{ minScore: number; code: string; points: number; subjectRemark: string; headRemark: string; classRemark: string }>`
    select min_score as "minScore", code, points, subject_remark as "subjectRemark", head_remark as "headRemark", class_remark as "classRemark"
    from grading_bands order by min_score desc`;
  const streams = await sql<{ id: string; gradeId: string; name: string; classTeacherLabel: string; classTeacherInitials: string; sort: number }>`
    select s.id, s.grade_id as "gradeId", s.name, s.class_teacher_label as "classTeacherLabel", s.sort,
      coalesce((select string_agg(nullif(u.initials, ''), ' / ' order by u.full_name) from assignments a join users u on u.id = a.user_id where a.kind = 'class_teacher' and a.stream_id = s.id and u.active = true), '') as "classTeacherInitials"
    from streams s`;
  const learners = (await learnersAtYear(sql, yearId)).filter((learner) => learner.gradeId === gradeId);
  const marks = await sql<Mark>`
    select learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score, year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", status
    from marks where year_id = ${yearId} and term_id = ${termId} and grade_id = ${gradeId}`;
  return { subjects, exams, bands, streams, learners, marks };
}

async function combinedReportForLearners(
  sql: SqlHandle,
  yearId: string,
  termIds: string[],
  examKeys: string[],
  learnerIds: string[],
  showTermNames: boolean,
) {
  const [terms, allExams, assessments] = await Promise.all([
    sql<{ id: string; name: string; sort: number }>`select id, name, sort from terms order by sort`,
    sql<Exam>`select id, name, code, sort from exams order by sort`,
    sql<TermAssessment>`select year_id as "yearId", term_id as "termId", exam_id as "examId", active from term_assessments where year_id = ${yearId}`,
  ]);
  if (!termIds.length || new Set(termIds).size !== termIds.length || termIds.some((id) => !terms.some((term) => term.id === id))) {
    throw new Error("Choose valid terms from the selected academic year.");
  }
  const allowedChoices = buildReportExamChoices(yearId, terms, allExams, assessments);
  const selectedChoices = validateReportExamSelection(allowedChoices, termIds, examKeys);
  if (!selectedChoices) throw new Error("Choose at least one valid exam for the selected terms.");
  const exportExams = selectedChoices.flatMap((choice, index) => {
    const source = allExams.find((exam) => exam.id === choice.examId);
    return source ? [{ ...source, id: choice.key, name: reportExamLabel(choice, showTermNames), sort: index + 1 }] : [];
  });
  const placedLearners = await learnersAtYear(sql, yearId);
  const targetIds = new Set(learnerIds);
  const targetLearners = placedLearners.filter((learner) => targetIds.has(learner.id));
  const [subjects, bands, streams, sourceMarks] = await Promise.all([
    sql<Subject>`select id, name, short_name as "shortName", sort from subjects order by sort`,
    sql<Band>`select min_score as "minScore", code, points, subject_remark as "subjectRemark", head_remark as "headRemark", class_remark as "classRemark" from grading_bands order by min_score desc`,
    sql<Stream>`select id, grade_id as "gradeId", name, class_teacher_label as "classTeacherLabel", sort from streams order by sort, name`,
    sql<Mark>`select learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score, year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", status from marks where year_id = ${yearId} and term_id = any(${termIds}::text[])`,
  ]);
  if (!targetLearners.length) return { rows: [] as Decorated[], exams: exportExams, terms, subjects, streams };
  const remapped = remapMarksForReport(sourceMarks, selectedChoices);
  const targetLearnerIds = new Set(targetLearners.map((learner) => learner.id));
  const gradeIds = [...new Set(targetLearners.map((learner) => learner.gradeId))];
  const rows = gradeIds.flatMap((gradeId) => {
    const cohort = placedLearners.filter((learner) => learner.gradeId === gradeId);
    const marks = filterReportMarksToGrade(remapped, cohort.map((learner) => learner.id), gradeId);
    return decorate(buildBoards(cohort, marks, subjects, exportExams, bands), streams, exportExams)
      .filter((row) => targetLearnerIds.has(row.learner.id));
  });
  return { rows, exams: exportExams, terms, subjects, streams };
}

function tempPassword() {
  // Strong, unpredictable temporary password. Never persist this plaintext.
  return `Mk-${randomBytes(12).toString("base64url")}-9!`;
}

export const portalStatus = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  const admins = await sql<{ n: number }>`select count(*)::int as n from users where role = 'super_admin'`;
  const profile = await sql<{ name: string; motto: string; po_box: string; location: string }>`
    select name, motto, po_box, location from school_profile where id = 1`;
  const row = profile[0];
  return {
    needsSetup: (admins[0]?.n ?? 0) === 0,
    schoolName: row?.name ?? "Mukuyu Junior School",
    motto: row?.motto ?? "Hard Work Pays",
    poBox: row?.po_box ?? "",
    location: row?.location ?? "",
  };
});

export const setupSchool = createServerFn({ method: "POST" })
  .validator((input: { fullName: string; email: string; password: string }) => input)
  .handler(async ({ data }) => {
    const fullName = data.fullName?.trim();
    const email = data.email?.trim().toLowerCase();
    const password = data.password ?? "";
    if (!fullName || fullName.length < 3) throw new Error("Enter your full name.");
    if (!email || !email.includes("@")) throw new Error("Enter a valid email address.");
    if (password.length < 12 || password.length > 128) throw new Error("Use a super admin password between 12 and 128 characters.");
    const sql = await getSql();
    const existing = await sql<{ n: number }>`select count(*)::int as n from users where role = 'super_admin'`;
    if ((existing[0]?.n ?? 0) > 0) throw new Error("A super admin already exists. Sign in instead.");
    const id = newId("usr");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        insert into users (id, email, password_hash, full_name, role)
        values (${id}, ${email}, ${hashPassword(password)}, ${fullName}, 'super_admin')`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [id], { actorId: id, origin: "web" });
    });
    const session = await sessionApi();
    await session.update({ userId: id, v: 1 });
    return { ok: true };
  });

function parentTemporaryPasswordExpired(expiresAt: Date | string | null | undefined) {
  if (expiresAt == null) return false;
  const expiryTime = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  return !Number.isFinite(expiryTime) || expiryTime <= Date.now();
}


/**
 * Login rate limiting (staging plan section 7.2 defaults, for Ian's review):
 * 5 failures / 15 min per account locks that email for 15 min (repeat lock
 * within 24h: 60 min); 30 failures / 15 min per IP locks that IP for 15 min.
 * Counters live in login_attempt_limits keyed by HMAC-hashed email/IP, so
 * unknown and known accounts behave identically (no enumeration oracle) and
 * no plaintext email/IP is stored. The parent email-code / reset-code caps
 * in parent_login_rate_limits are separate and untouched.
 *
 * Fail-open: if the limiter itself errors (table missing, DB hiccup, secret
 * not configured), sign-in proceeds and the error is logged without any
 * email/IP/key. A limiter bug must not lock the whole school out.
 * Kill switch: LOGIN_RATE_LIMIT_ENABLED=false|0|off disables limiting.
 */
type LoginRateLimitGuard = { accountKey: string; ipKey: string; ip: string };

function loginRateLimitSecret() {
  const secret = process.env.SESSION_SECRET ?? (process.env.NODE_ENV === "production" ? "" : "mukuyu-local-preview-only-session-secret");
  if (!secret) throw new Error("SESSION_SECRET must be configured before login rate limiting can be used.");
  return secret;
}

async function loginClientIp() {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    return extractClientIp(getRequest()?.headers);
  } catch {
    return extractClientIp(null);
  }
}

function loginLimitStateFromRow(row: { locked_until: Date | string | null }): LoginLimitState {
  const lockedUntil = row.locked_until == null
    ? null
    : row.locked_until instanceof Date
      ? row.locked_until.getTime()
      : new Date(row.locked_until).getTime();
  return {
    windowStartedAt: null,
    failureCount: 0,
    lockedUntil: lockedUntil !== null && Number.isFinite(lockedUntil) ? lockedUntil : null,
    lastLockedAt: null,
  };
}

/**
 * Check account + IP locks before password verification. Throws the generic
 * lockout message when locked; returns null when limiting is disabled or
 * the limiter failed open.
 */
async function checkLoginRateLimit(sql: Sql, email: string): Promise<LoginRateLimitGuard | null> {
  if (!isLoginRateLimitEnabled(process.env.LOGIN_RATE_LIMIT_ENABLED)) return null;
  try {
    const secret = loginRateLimitSecret();
    const ip = await loginClientIp();
    const guard: LoginRateLimitGuard = {
      accountKey: loginAccountKey(email, secret),
      ipKey: loginIpKey(ip, secret),
      ip,
    };
    // Opportunistic cleanup of stale counters (7-day retention).
    await sql`delete from login_attempt_limits where updated_at < now() - interval '7 days'`;
    const rows = await sql<{ key: string; locked_until: Date | string | null }>`select key, locked_until from login_attempt_limits where key in (${guard.accountKey}, ${guard.ipKey})`;
    const byKey = new Map(rows.map((row) => [row.key, loginLimitStateFromRow(row)]));
    const decision = evaluateLoginLimits(byKey.get(guard.accountKey), byKey.get(guard.ipKey), Date.now());
    if (!decision.allowed) throw new Error(decision.message ?? LOGIN_LOCKOUT_MESSAGE);
    return guard;
  } catch (error) {
    if (error instanceof Error && error.message === LOGIN_LOCKOUT_MESSAGE) throw error;
    console.error("[login-rate-limit] check failed; allowing sign-in attempt:", error instanceof Error ? error.name : "unknown error");
    return null;
  }
}

/**
 * Atomically count one failed attempt against both the account and IP
 * counters. Mirrors recordLoginFailure in login-rate-limit.ts: failures
 * while locked do not extend the lock, an expired window restarts the
 * count, crossing the limit sets locked_until (escalated for a repeat
 * account lock within 24 hours).
 */
async function recordLoginRateLimitFailure(sql: Sql, guard: LoginRateLimitGuard | null) {
  if (!guard) return;
  const upsert = async (key: string, failureLimit: number, windowMs: number, lockMs: number, escalatedLockMs: number) => {
    await sql.query(
      `insert into login_attempt_limits (key, window_started_at, failure_count, locked_until, last_locked_at, updated_at)
       values ($1, now(), 1, null, null, now())
       on conflict (key) do update set
         window_started_at = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.window_started_at
           when login_attempt_limits.window_started_at <= now() - make_interval(mins => $3) then now()
           else login_attempt_limits.window_started_at end,
         failure_count = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.failure_count
           when login_attempt_limits.window_started_at <= now() - make_interval(mins => $3) then 1
           else login_attempt_limits.failure_count + 1 end,
         locked_until = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.locked_until
           when login_attempt_limits.window_started_at <= now() - make_interval(mins => $3) then null
           when login_attempt_limits.failure_count + 1 >= $2
             then now() + make_interval(mins => case when login_attempt_limits.last_locked_at > now() - interval '24 hours' then $5 else $4 end)
           else null end,
         last_locked_at = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.last_locked_at
           when login_attempt_limits.window_started_at > now() - make_interval(mins => $3)
             and login_attempt_limits.failure_count + 1 >= $2 then now()
           else login_attempt_limits.last_locked_at end,
         updated_at = now()`,
      [key, failureLimit, Math.round(windowMs / 60000), Math.round(lockMs / 60000), Math.round(escalatedLockMs / 60000)],
    );
  };
  try {
    await upsert(guard.accountKey, ACCOUNT_FAILURE_LIMIT, ACCOUNT_WINDOW_MS, ACCOUNT_LOCK_MS, ACCOUNT_ESCALATED_LOCK_MS);
    await upsert(guard.ipKey, loginFailureLimit("ip", guard.ip), IP_WINDOW_MS, IP_LOCK_MS, IP_LOCK_MS);
  } catch (error) {
    console.error("[login-rate-limit] recording failure failed; continuing:", error instanceof Error ? error.name : "unknown error");
  }
}

/**
 * Clear the per-account counter/lock after a successful sign-in or a
 * password reset. The IP counter is deliberately not cleared; it decays
 * by window. last_locked_at is retained so repeat locks still escalate.
 */
async function clearLoginAccountLimit(sql: Sql, accountKey: string) {
  if (!isLoginRateLimitEnabled(process.env.LOGIN_RATE_LIMIT_ENABLED)) return;
  try {
    await sql`update login_attempt_limits set failure_count = 0, locked_until = null, window_started_at = now(), updated_at = now() where key = ${accountKey}`;
  } catch (error) {
    console.error("[login-rate-limit] clearing account limit failed; continuing:", error instanceof Error ? error.name : "unknown error");
  }
}

async function clearLoginAccountLimitForEmail(sql: Sql, email: string) {
  if (!isLoginRateLimitEnabled(process.env.LOGIN_RATE_LIMIT_ENABLED)) return;
  try {
    await clearLoginAccountLimit(sql, loginAccountKey(email, loginRateLimitSecret()));
  } catch (error) {
    console.error("[login-rate-limit] clearing account limit failed; continuing:", error instanceof Error ? error.name : "unknown error");
  }
}

export const login = createServerFn({ method: "POST" })
  .validator((input: { email: string; password: string }) => input)
  .handler(async ({ data }) => {
    const email = data.email?.trim().toLowerCase();
    const password = data.password ?? "";
    if (!email || !password) throw new Error("Enter your email and password.");
    const sql = await getSql();
    const rateLimit = await checkLoginRateLimit(sql, email);
    const rows = await sql<{
      id: string;
      password_hash: string;
      active: boolean;
      session_version: number;
      role: string;
      must_change_password: boolean;
      must_change_password_expires_at: Date | string | null;
    }>`select id, password_hash, active, session_version, role, must_change_password, must_change_password_expires_at from users where email = ${email}`;
    const row = rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) {
      await recordLoginRateLimitFailure(sql, rateLimit);
      throw new Error("Email or password is not correct.");
    }
    if (!row.active) {
      await recordLoginRateLimitFailure(sql, rateLimit);
      throw new Error("This account is disabled. Ask the super admin.");
    }
    if (row.role === "parent" && row.must_change_password && parentTemporaryPasswordExpired(row.must_change_password_expires_at)) {
      throw new Error("This temporary parent password has expired. Please ask the super admin or a deputy to issue a new one.");
    }
    if (rateLimit) await clearLoginAccountLimit(sql, rateLimit.accountKey);
    const session = await sessionApi();
    await session.update({ userId: row.id, v: Number(row.session_version) });
    return { ok: true };
  });

export const loginParent = createServerFn({ method: "POST" })
  .validator((input: { email: string; password: string }) => input)
  .handler(async ({ data }) => {
    const email = normalizeParentEmail(data.email ?? "");
    const password = String(data.password ?? "");
    if (!isValidParentEmail(email) || !password) throw new Error("Enter your parent email and password.");
    const sql = await getSql();
    const rateLimit = await checkLoginRateLimit(sql, email);
    const rows = await sql<{ id: string; password_hash: string; active: boolean; role: string; session_version: number; must_change_password: boolean; must_change_password_expires_at: Date | string | null }>`select id, password_hash, active, role, session_version, must_change_password, must_change_password_expires_at from users where email = ${email}`;
    const user = rows[0];
    if (!user || user.role !== "parent" || !verifyPassword(password, user.password_hash)) {
      await recordLoginRateLimitFailure(sql, rateLimit);
      throw new Error("Parent email or password is not correct.");
    }
    if (!user.active) {
      await recordLoginRateLimitFailure(sql, rateLimit);
      throw new Error("This parent account is disabled. Please contact the school office.");
    }
    if (user.must_change_password && parentTemporaryPasswordExpired(user.must_change_password_expires_at)) {
      throw new Error("This temporary parent password has expired. Please ask the super admin or a deputy to issue a new one.");
    }
    if (rateLimit) await clearLoginAccountLimit(sql, rateLimit.accountKey);
    const session = await sessionApi();
    await session.update({ userId: user.id, v: Number(user.session_version) });
    return { ok: true, mustChangePassword: Boolean(user.must_change_password) };
  });

export const getParentPasswordChangeStatus = createServerFn({ method: "GET" }).handler(async () => {
  const me = await readActor();
  if (!me || me.role !== "parent") return { required: false, email: "", fullName: "" };
  return { required: Boolean(me.mustChangePassword), email: me.email, fullName: me.fullName };
});

export const completeParentFirstLoginPasswordChange = createServerFn({ method: "POST" })
  .validator((input: { password: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor({ allowParentPasswordChange: true });
    if (me.role !== "parent" || !me.mustChangePassword) {
      throw new Error("This parent account does not need a first-login password change.");
    }
    const password = String(data.password ?? "");
    if (password.length < 12 || password.length > 128) {
      throw new Error("New password must be between 12 and 128 characters.");
    }
    const sql = await getSql();
    const rows = await sql<{ password_hash: string; must_change_password_expires_at: Date | string | null }>`select password_hash, must_change_password_expires_at from users where id = ${me.id} and role = 'parent' and must_change_password = true`;
    if (!rows[0]) throw new Error("This parent account no longer needs a first-login password change.");
    if (parentTemporaryPasswordExpired(rows[0].must_change_password_expires_at)) {
      throw new Error("This temporary parent password has expired. Please ask the super admin or a deputy to issue a new one.");
    }
    if (verifyPassword(password, rows[0].password_hash)) {
      throw new Error("Choose a password different from your initial password.");
    }
    const updated = await withSyncCapture(sql, async (tx, capture) => {
      const rows = await tx<{ id: string }>`update users set password_hash = ${hashPassword(password)}, must_change_password = false, must_change_password_expires_at = null where id = ${me.id} and role = 'parent' and must_change_password = true returning id`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [me.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      return rows;
    });
    if (!updated[0]) throw new Error("The password could not be changed. Please sign in again.");
    const emailSent = await sendPasswordChangeConfirmation(me.email, me.fullName, "first-login");
    try { await writeServiceAudit(sql, me, "password_set_first_login", "user", me.id, `Parent set password on first sign-in; confirmation email ${emailSent ? "sent" : "not sent"}.`); } catch { /* audit best-effort */ }
    return { ok: true, emailSent };
  });

function parentCodeDigest(email: string, code: string) {
  const secret = process.env.SESSION_SECRET ?? (process.env.NODE_ENV === "production" ? "" : "mukuyu-local-preview-only-session-secret");
  if (!secret) throw new Error("SESSION_SECRET must be configured before parent sign-in can be used.");
  return createHmac("sha256", secret).update(`parent-login:${email}:${code}`).digest("hex");
}

export const requestParentLoginCode = createServerFn({ method: "POST" })
  .validator((input: { email: string; learnerName: string; parentName: string; phoneNumber: string }) => input)
  .handler(async ({ data }) => {
    const email = normalizeParentEmail(data.email ?? "");
    if (!isValidParentEmail(email)) throw new Error("Enter a valid email address.");
    const learnerName = String(data.learnerName ?? "").trim().slice(0, 160);
    const parentName = String(data.parentName ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
    const phoneNumber = normalizeParentPhone(data.phoneNumber ?? "");
    if (normalizeLearnerName(learnerName).replace(/\s/g, "").length < 2) throw new Error("Enter at least two letters of one learner's name.");
    if (parentName.length < 2) throw new Error("Enter your full name.");
    if (!isValidParentPhone(phoneNumber)) throw new Error(PARENT_PHONE_REQUIRED);
    if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL?.trim() && !process.env.MUKUYU_PGLITE_DATA_DIR?.trim()) {
      return { matched: false, reason: "database_unavailable" as const };
    }
    let sql: Sql;
    try {
      sql = await getSql();
    } catch {
      return { matched: false, reason: "database_unavailable" as const };
    }
    let matched: { id: string; fullName: string } | null;
    try {
      const limit = await sql<{ request_count: number }>`insert into parent_login_rate_limits (email, window_started_at, request_count) values (${email}, now(), 1) on conflict (email) do update set request_count = case when parent_login_rate_limits.window_started_at < now() - interval '1 hour' then 1 else parent_login_rate_limits.request_count + 1 end, window_started_at = case when parent_login_rate_limits.window_started_at < now() - interval '1 hour' then now() else parent_login_rate_limits.window_started_at end returning request_count`;
      if (Number(limit[0]?.request_count ?? 0) > 5) return { matched: false, reason: "rate_limited" as const };
      const recent = await sql<{ count: number }>`select count(*)::int as count from parent_login_codes where email = ${email} and created_at > now() - interval '1 hour'`;
      if (Number(recent[0]?.count ?? 0) >= 3) return { matched: false, reason: "rate_limited" as const };
      const accounts = await sql<{ role: string; active: boolean }>`select role, active from users where email = ${email}`;
      if (accounts[0] && (accounts[0].role !== "parent" || !accounts[0].active)) return { matched: false, reason: "access_unavailable" as const };
      const learners = await sql<{ id: string; fullName: string }>`select id, full_name as "fullName" from learners where status = 'active'`;
      if (!learners.length) return { matched: false, reason: "roster_unavailable" as const };
      matched = matchLearnerName(learnerName, learners);
      if (matched) {
        const contacts = await sql<{ name: string; phone: string; email: string }>`select name, phone, email from guardian_contacts where learner_id = ${matched.id}`;
        if (!matchesGuardianContact({ parentName, phoneNumber, email }, contacts)) return { matched: false, reason: "access_unavailable" as const };
      }
    } catch {
      return { matched: false, reason: "database_unavailable" as const };
    }
    if (!matched) return { matched: false, reason: "learner_not_found" as const };

    const code = String(randomInt(100000, 1000000));
    const delivery = await sendPasswordEmail(email, "Your Mukuyu parent account code", `Your parent account verification code is ${code}. Enter it on the parent sign-in page within 10 minutes to verify your email and create or access your parent account. This code is for email verification only; it is not your parent portal password. If you are creating an account, you will choose a private password after verifying your email. If you did not request it, ignore this email.`);
    if (!delivery.sent) throw new Error("We could not send a verification code to that email. Please try again later or contact the school office.");
    await sql`delete from parent_login_codes where expires_at < now() - interval '1 day'`;
    await sql`update parent_login_codes set consumed_at = now() where email = ${email} and consumed_at is null`;
    await sql`insert into parent_login_codes (id, email, code_hash, learner_ids, parent_name, parent_phone, expires_at) values (${newId("plc")}, ${email}, ${parentCodeDigest(email, code)}, ${[matched.id]}, ${parentName}, ${phoneNumber || null}, now() + interval '10 minutes')`;
    return { matched: true };
  });

export const verifyParentLoginCode = createServerFn({ method: "POST" })
  .validator((input: { email: string; code: string }) => input)
  .handler(async ({ data }) => {
    const email = normalizeParentEmail(data.email ?? "");
    const code = String(data.code ?? "").trim();
    if (!isValidParentEmail(email) || !/^\d{6}$/.test(code)) throw new Error("That email or code is not valid. Request a new code and try again.");
    const sql = await getSql();
    const signedIn = await withExistingTransactionCapture(sql, async (tx, capture) => {
      const challenges = await tx<{ id: string; code_hash: string; learner_ids: string[]; parent_name: string; parent_phone: string | null }>`select id, code_hash, learner_ids, parent_name, parent_phone from parent_login_codes where email = ${email} and consumed_at is null and expires_at > now() and attempts < 5 order by created_at desc limit 1 for update`;
      const challenge = challenges[0];
      if (!challenge) return null;
      const expected = Buffer.from(challenge.code_hash, "hex");
      const actual = Buffer.from(parentCodeDigest(email, code), "hex");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await tx`update parent_login_codes set attempts = attempts + 1, consumed_at = case when attempts + 1 >= 5 then now() else consumed_at end where id = ${challenge.id}`;
        return null;
      }
      const linkedLearners = await tx<{ id: string }>`select id from learners where id = any(${challenge.learner_ids}::text[]) and status = 'active'`;
      if (linkedLearners.length !== 1) {
        await tx`update parent_login_codes set consumed_at = now() where id = ${challenge.id}`;
        return null;
      }
      const guardianContacts = await tx<{ name: string; phone: string; email: string }>`select name, phone, email from guardian_contacts where learner_id = ${linkedLearners[0].id}`;
      if (!matchesGuardianContact({ parentName: challenge.parent_name, phoneNumber: challenge.parent_phone ?? "", email }, guardianContacts)) {
        await tx`update parent_login_codes set consumed_at = now() where id = ${challenge.id}`;
        return null;
      }
      let users = await tx<{ id: string; role: string; active: boolean; session_version: number; must_change_password: boolean }>`select id, role, active, session_version, must_change_password from users where email = ${email} for update`;
      let user = users[0];
      let sessionVersion: number;
      let createdFromVerification = false;
      if (user && (user.role !== "parent" || !user.active)) {
        await tx`update parent_login_codes set consumed_at = now() where id = ${challenge.id}`;
        return null;
      }
      if (!user) {
        const userId = newId("usr");
        const inserted = await tx<{ id: string }>`insert into users (id, email, password_hash, full_name, role, active, must_change_password) values (${userId}, ${email}, ${hashPassword(tempPassword())}, ${challenge.parent_name}, 'parent', true, true) on conflict (email) do nothing returning id`;
        if (inserted[0]) {
          createdFromVerification = true;
          user = { id: inserted[0].id, role: "parent", active: true, session_version: 1, must_change_password: true };
          sessionVersion = 1;
        } else {
          users = await tx<{ id: string; role: string; active: boolean; session_version: number; must_change_password: boolean }>`select id, role, active, session_version, must_change_password from users where email = ${email} for update`;
          user = users[0];
          if (!user || user.role !== "parent" || !user.active) {
            await tx`update parent_login_codes set consumed_at = now() where id = ${challenge.id}`;
            return null;
          }
          sessionVersion = Number(user.session_version);
        }
      } else {
        sessionVersion = Number(user.session_version);
      }
      await tx`update users set full_name = ${challenge.parent_name} where id = ${user.id} and full_name = 'Parent account'`;
      await tx`insert into parent_links (parent_user_id, learner_id) select ${user.id}, learner_id from unnest(${challenge.learner_ids}::text[]) as learner_id on conflict do nothing`;
      const learner = await tx<{ full_name: string }>`select full_name from learners where id = ${challenge.learner_ids[0]}`;
      await tx`insert into parent_login_events (parent_user_id, parent_name, parent_email, parent_phone, learner_id, learner_name) values (${user.id}, ${challenge.parent_name}, ${email}, ${challenge.parent_phone}, ${challenge.learner_ids[0]}, ${learner[0]?.full_name ?? "Learner"})`;
      await tx`update parent_login_codes set consumed_at = now() where id = ${challenge.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [user.id], { actorId: user.id, origin: "web" }, { deleteIfMissing: false });
      return { userId: user.id, version: sessionVersion, mustChangePassword: Boolean(user.must_change_password), createdFromVerification };
    });
    if (!signedIn) throw new Error("That email or code is not valid. Request a new code and try again.");
    if (signedIn.createdFromVerification) {
      const session = await sessionApi();
      await session.update({ userId: signedIn.userId, v: signedIn.version });
    }
    return { ok: true, mustChangePassword: signedIn.mustChangePassword, requiresPasswordSignIn: !signedIn.createdFromVerification };
  });

function parentPasswordResetDigest(email: string, code: string) {
  const secret = process.env.SESSION_SECRET ?? (process.env.NODE_ENV === "production" ? "" : "mukuyu-local-preview-only-session-secret");
  if (!secret) throw new Error("SESSION_SECRET must be configured before parent password reset can be used.");
  return createHmac("sha256", secret).update(`parent-password-reset:${email}:${code}`).digest("hex");
}

// Confirmation email after a SELF-SERVICE password change/reset (Ian
// 2026-12-26). Never emails the password itself. Failure never blocks the
// already-completed change; caller surfaces emailSent honestly.
async function sendPasswordChangeConfirmation(email: string, fullName: string | null, kind: PasswordChangeKind) {
  try {
    const { subject, body } = passwordChangeConfirmationEmail({ fullName, kind });
    const delivery = await sendPasswordEmail(email, subject, body);
    return delivery.sent;
  } catch { return false; }
}

export const requestParentPasswordResetCode = createServerFn({ method: "POST" })
  .validator((input: { email: string }) => input)
  .handler(async ({ data }) => {
    const email = normalizeParentEmail(data.email ?? "");
    if (!isValidParentEmail(email)) throw new Error("Enter a valid email address.");
    const sql = await getSql();
    const limit = await sql<{ request_count: number }>`insert into parent_login_rate_limits (email, window_started_at, request_count) values (${email}, now(), 1) on conflict (email) do update set request_count = case when parent_login_rate_limits.window_started_at < now() - interval '1 hour' then 1 else parent_login_rate_limits.request_count + 1 end, window_started_at = case when parent_login_rate_limits.window_started_at < now() - interval '1 hour' then now() else parent_login_rate_limits.window_started_at end returning request_count`;
    if (Number(limit[0]?.request_count ?? 0) > 5) return { ok: true };
    const users = await sql<{ id: string }>`select id from users where email = ${email} and role = 'parent' and active = true`;
    if (!users[0]) return { ok: true };

    const code = String(randomInt(100000, 1000000));
    await sql`delete from parent_password_reset_codes where expires_at < now() - interval '1 day'`;
    await sql`update parent_password_reset_codes set consumed_at = now() where email = ${email} and consumed_at is null`;
    await sql`insert into parent_password_reset_codes (id, email, code_hash, expires_at)
      values (${newId("ppr")}, ${email}, ${parentPasswordResetDigest(email, code)}, now() + interval '10 minutes')`;
    const delivery = await sendPasswordEmail(
      email,
      "Your Mukuyu parent password reset code",
      `Your one-time password reset code is ${code}. Enter it on the parent sign-in page and choose a new password. It expires in 10 minutes and can be used once. If you did not request a reset, ignore this email.`,
    );
    if (!delivery.sent) {
      await sql`update parent_password_reset_codes set consumed_at = now() where email = ${email} and consumed_at is null`;
    }
    // Use the same response for unknown accounts, throttled requests and delivery failures.
    return { ok: true };
  });

export const resetParentPassword = createServerFn({ method: "POST" })
  .validator((input: { email: string; code: string; password: string }) => input)
  .handler(async ({ data }) => {
    const email = normalizeParentEmail(data.email ?? "");
    const code = String(data.code ?? "").trim();
    const password = String(data.password ?? "");
    if (!isValidParentEmail(email) || !/^\d{6}$/.test(code)) throw new Error("That email or code is not valid. Request a new reset code and try again.");
    if (password.length < 12 || password.length > 128) throw new Error("New password must be between 12 and 128 characters.");
    const sql = await getSql();
    const reset = await withExistingTransactionCapture(sql, async (tx, capture) => {
      const challenges = await tx<{ id: string; code_hash: string }>`select id, code_hash from parent_password_reset_codes where email = ${email} and consumed_at is null and expires_at > now() and attempts < 5 order by created_at desc limit 1 for update`;
      const challenge = challenges[0];
      if (!challenge) return null;
      const expected = Buffer.from(challenge.code_hash, "hex");
      const actual = Buffer.from(parentPasswordResetDigest(email, code), "hex");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await tx`update parent_password_reset_codes set attempts = attempts + 1, consumed_at = case when attempts + 1 >= 5 then now() else consumed_at end where id = ${challenge.id}`;
        return null;
      }
      const users = await tx<{ id: string; role: string; active: boolean; session_version: number; full_name: string }>`select id, role, active, session_version, full_name from users where email = ${email} for update`;
      const user = users[0];
      if (!user || user.role !== "parent" || !user.active) {
        await tx`update parent_password_reset_codes set consumed_at = now() where id = ${challenge.id}`;
        return null;
      }
      const sessionVersion = Number(user.session_version) + 1;
      await tx`update users set password_hash = ${hashPassword(password)}, session_version = ${sessionVersion}, must_change_password = false, must_change_password_expires_at = null where id = ${user.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [user.id], { actorId: user.id, origin: "web" }, { deleteIfMissing: false });
      await tx`update parent_password_reset_codes set consumed_at = now() where id = ${challenge.id}`;
      return { userId: user.id, sessionVersion, fullName: user.full_name };
    });
    if (!reset) throw new Error("That email or code is not valid. Request a new reset code and try again.");
    await clearLoginAccountLimitForEmail(sql, email);
    const emailSent = await sendPasswordChangeConfirmation(email, reset.fullName, "reset");
    try { await writeServiceAudit(sql, { id: reset.userId, fullName: reset.fullName, role: "parent" } as Me, "password_reset_self", "user", reset.userId, `Parent reset own password via email code; confirmation email ${emailSent ? "sent" : "not sent"}.`); } catch { /* audit best-effort */ }
    return { ok: true, emailSent };
  });

export const getParentLoginAudit = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (me.role !== "super_admin") throw new Error("Only the Super Admin can view successful parent login records.");
  const sql = await getSql();
  const [summary, events] = await Promise.all([
    sql<{ total: number; unique_parents: number }>`select count(*)::int as total, count(distinct parent_email)::int as unique_parents from parent_login_events`,
    sql<{ id: string; parentName: string; parentEmail: string; parentPhone: string | null; learnerName: string; loggedInAt: string }>`select id, parent_name as "parentName", parent_email as "parentEmail", parent_phone as "parentPhone", learner_name as "learnerName", logged_in_at::text as "loggedInAt" from parent_login_events order by logged_in_at desc limit 500`,
  ]);
  return { total: Number(summary[0]?.total ?? 0), uniqueParents: Number(summary[0]?.unique_parents ?? 0), events };
});

export const exportParentContacts = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  const sql = await getSql();
  const roleAccess = await readRoleAccess(sql);
  if (!canActorAccess(roleAccess, me, "parentDetails", "download")) {
    throw new Error("Parent contact downloads are locked by the Super Admin.");
  }
  const contacts = await sql<{ parentName: string; parentEmail: string; active: boolean; learnerNames: string; phoneEntered: string | null; lastVerifiedLogin: string | null }>`
    select u.full_name as "parentName", u.email as "parentEmail", u.active,
      coalesce((select string_agg(linked.full_name, ', ' order by linked.full_name) from (
        select distinct l.full_name from learners l where l.id in (
          select pl.learner_id from parent_links pl where pl.parent_user_id = u.id
          union select legacy.learner_id from users legacy where legacy.id = u.id and legacy.learner_id is not null
        )
      ) linked), '') as "learnerNames",
      latest_phone.parent_phone as "phoneEntered", latest_login.logged_in_at::text as "lastVerifiedLogin"
    from users u
    left join lateral (select parent_phone from parent_login_events where parent_user_id = u.id and parent_phone is not null order by logged_in_at desc limit 1) latest_phone on true
    left join lateral (select logged_in_at from parent_login_events where parent_user_id = u.id order by logged_in_at desc limit 1) latest_login on true
    where u.role = 'parent' order by u.full_name, u.email`;
  await writeServiceAudit(sql, me, "parent_contacts_exported", "parent_contacts", "all", `Downloaded ${contacts.length} parent contact rows. Phone numbers are parent-entered and not phone-verified.`);
  return contacts;
});

export const logout = createServerFn({ method: "POST" }).handler(async () => {
  const session = await sessionApi();
  await session.clear();
  return { ok: true };
});


async function readRoleAccess(sql: Sql): Promise<RoleAccessPolicy> {
  const rows = await sql<{ policy_json: unknown }>`select policy_json from role_access_policy where id = 1`;
  const stored = rows[0]?.policy_json;
  let value: unknown = stored;
  if (typeof stored === "string") { try { value = JSON.parse(stored); } catch { value = null; } }
  return normalizeRoleAccess(value ?? DEFAULT_ROLE_ACCESS);
}

export const saveRoleAccessPolicy = createServerFn({ method: "POST" })
  .validator((input: { policy: unknown }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the Super Admin can change role view and download controls.");
    const policy = normalizeRoleAccess(data.policy);
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into role_access_policy (id, policy_json, updated_by, updated_at) values (1, ${JSON.stringify(policy)}::jsonb, ${me.id}, now()) on conflict (id) do update set policy_json = excluded.policy_json, updated_by = excluded.updated_by, updated_at = now()`;
      await captureRowAfterWrite(tx, capture, "role_access_policy", [1], { actorId: me.id, origin: "web" });
    });
    return policy;
  });

async function readTermDateOverrides(sql: Sql): Promise<TermDateOverrides> {
  try {
    const rows = await sql<{ overrides: unknown }>`select overrides from term_date_overrides where id = 1`;
    const v = rows[0]?.overrides;
    return normalizeTermDateOverrides(typeof v === "string" ? JSON.parse(v) : v);
  } catch { return []; }
}
/** Edited Kenya term dates are public calendar information (no learner data). */
export const getTermDateOverrides = createServerFn({ method: "GET" }).handler(async () => readTermDateOverrides(await getSql()));
export const saveTermDateOverrides = createServerFn({ method: "POST" })
  .validator((input: { overrides: unknown }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the Super Admin can edit Kenya term dates.");
    const overrides = normalizeTermDateOverrides(data.overrides);
    const sql = await getSql();
    await sql`insert into term_date_overrides (id, overrides, updated_by, updated_at) values (1, ${JSON.stringify(overrides)}::jsonb, ${me.id}, now())
      on conflict (id) do update set overrides = excluded.overrides, updated_by = excluded.updated_by, updated_at = now()`;
    return overrides;
  });
/** Honest Ministry check: there is no Ministry term-dates API/feed, so this
 * fetches the official Ministry pages and reports whether term-date text is
 * present, with links for the Super Admin to confirm. It NEVER applies
 * dates by itself — applying is the manual edit above, after confirmation. */
export const checkMinistryTermDates = createServerFn({ method: "POST" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the Super Admin can check Ministry term dates.");
  const results: Array<{ label: string; url: string; reachable: boolean; mentionsTermDates: boolean; note: string }> = [];
  for (const src of MINISTRY_TERM_DATES_SOURCES) {
    try {
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(src.url, { signal: ctrl.signal, headers: { "user-agent": "Mukuyu Junior School portal term-dates check" } });
      clearTimeout(timer);
      const text = res.ok ? (await res.text()).slice(0, 400_000).toLowerCase() : "";
      const mentions = /term dates|school calendar|opening and closing/.test(text);
      results.push({ label: src.label, url: src.url, reachable: res.ok, mentionsTermDates: mentions,
        note: res.ok ? (mentions ? "Page mentions term dates / school calendar — open it, confirm the circular, then edit the dates here." : "Page reachable but no term-dates text found on it today.") : `Page returned ${res.status}.` });
    } catch { results.push({ label: src.label, url: src.url, reachable: false, mentionsTermDates: false, note: "Could not reach the Ministry page just now. Try again later or open the link directly." }); }
  }
  return { checkedAt: new Date().toISOString(), autoApplied: false, results };
});

export const getWorkspace = createServerFn({ method: "GET" }).handler(async (): Promise<Workspace> => {
  const me = await requireActor();
  const sql = await getSql();
  const roleAccess = await readRoleAccess(sql);
  const termDateOverrides = await readTermDateOverrides(sql);
  const profileRows = await sql<Profile>`
    select name, po_box as "poBox", mission, vision, motto, head_teacher as "headTeacher", dos,
      location, contact, email, academic_year as "academicYear", term_name as "termName",
      report_title as "reportTitle", closing_date as "closingDate", resumption_date as "resumptionDate",
      cat_note as "catNote", requirements, greeting, home_note as "homeNote",
      public_base_url as "publicBaseUrl", logo_data as "logoData",
      active_year_id as "activeYearId", active_term_id as "activeTermId",
      show_qr as "showQr", show_chart as "showChart", show_remarks as "showRemarks", show_positions as "showPositions",
      report_exam_count as "reportExamCount", show_teacher_initials as "showTeacherInitials",
      show_subject_teacher_initials as "showSubjectTeacherInitials", show_subject_rank as "showSubjectRank",
      show_mark_levels as "showMarkLevels", show_mark_points as "showMarkPoints",
      show_subject_spotlight as "showSubjectSpotlight", show_previous_term as "showPreviousTerm",
      show_attendance as "showAttendance", show_custom_remarks as "showCustomRemarks",
      color_t1 as "term1Color", color_t2 as "term2Color", color_t3 as "term3Color",
      report_marks_color as "reportMarksColor", report_total_marks_color as "reportTotalMarksColor",
      report_points_color as "reportPointsColor",
      report_levels_color as "reportLevelsColor", report_position_color as "reportPositionColor",
      report_cat_position_color as "reportCatPositionColor", underline_cat_positions as "underlineCatPositions",
      cat_position_line_style as "catPositionLineStyle",
      report_level_colors as "reportLevelColors", report_primary_domain as "reportPrimaryDomain",
      report_backup_domain as "reportBackupDomain", show_report_links_on_card as "showReportLinksOnCard",
      show_report_primary_link as "showReportPrimaryLink", show_report_backup_link as "showReportBackupLink",
      whatsapp_group_enabled as "whatsappGroupEnabled", whatsapp_group_url as "whatsappGroupUrl", whatsapp_group_label as "whatsappGroupLabel"
    from school_profile where id = 1`;
  const profile = profileRows[0];
  if (!profile) throw new Error("School profile is missing.");
  const gradesPromise = sql<Grade>`select id, name, level, report_title as "reportTitle" from grades order by level`;
  const streamsPromise = sql<Stream>`
    select s.id, s.grade_id as "gradeId", s.name, s.class_teacher_label as "classTeacherLabel", s.sort,
      coalesce((select string_agg(nullif(u.initials, ''), ' / ' order by u.full_name) from assignments a join users u on u.id = a.user_id where a.kind = 'class_teacher' and a.stream_id = s.id and u.active = true), '') as "classTeacherInitials"
    from streams s order by s.sort, s.name`;
  const subjectsPromise = sql<Subject>`select id, name, short_name as "shortName", sort from subjects order by sort`;
  const examsPromise = sql<Exam>`select id, name, code, sort from exams order by sort`;
  const bandsPromise = sql<Band>`
    select min_score as "minScore", code, points, subject_remark as "subjectRemark",
      head_remark as "headRemark", class_remark as "classRemark"
    from grading_bands order by min_score desc`;

  const yearsPromise = sql<{ id: string; name: string; sort: number }>`select id, name, sort from academic_years order by sort`;
  const termsPromise = sql<{ id: string; name: string; sort: number }>`select id, name, sort from terms order by sort`;
  const termAssessmentsPromise = sql<TermAssessment>`select year_id as "yearId", term_id as "termId", exam_id as "examId", active from term_assessments order by year_id, term_id, exam_id`;
  const markControlsPromise = sql<MarkControl>`select year_id as "yearId", term_id as "termId", exam_id as "examId", entry_allowed as "entryAllowed", edit_allowed as "editAllowed", reason, deadline_at::text as "deadlineAt", admins_can_enter as "adminsCanEnter", subject_teachers_can_enter as "subjectTeachersCanEnter", class_teachers_can_enter as "classTeachersCanEnter", class_teachers_all_subjects as "classTeachersAllSubjects", admins_can_view_marks as "adminsCanViewMarks", subject_teachers_can_view_marks as "subjectTeachersCanViewMarks", class_teachers_can_view_marks as "classTeachersCanViewMarks", admins_can_edit_locked as "adminsCanEditLocked", subject_teachers_can_edit_locked as "subjectTeachersCanEditLocked", class_teachers_can_edit_locked as "classTeachersCanEditLocked", updated_by as "updatedBy", updated_at::text as "updatedAt" from mark_controls`;
  const calendarsPromise = sql<{
    yearId: string; termId: string; closingDate: string; openingDate: string; reportTitle: string; requirements: string; catNote: string; greeting: string;
  }>`
    select year_id as "yearId", term_id as "termId", closing_date as "closingDate", opening_date as "openingDate",
      report_title as "reportTitle", requirements, cat_note as "catNote", greeting from term_dates`;

  const learnersPromise = sql<Learner>`
    select id, roll, full_name as "fullName", gender, grade_id as "gradeId", stream_id as "streamId", status, public_code as "publicCode", admission_number as "admissionNumber", cohort_year as "cohortYear"
    from learners where status = 'active' order by grade_id, roll`;

  const [grades, streams, subjects, exams, bands, years, terms, termAssessments, markControls, calendars] = await Promise.all([gradesPromise, streamsPromise, subjectsPromise, examsPromise, bandsPromise, yearsPromise, termsPromise, termAssessmentsPromise, markControlsPromise, calendarsPromise]);
  let learners = await learnersPromise;
  const childRows =
    me.role === "parent"
      ? await sql<{ learner_id: string }>`select learner_id from parent_links where parent_user_id = ${me.id}`
      : [];
  const childIds = childRows.map((row) => row.learner_id);
  if (me.role === "student") learners = learners.filter((learner) => learner.id === me.learnerId);
  if (me.role === "parent") learners = learners.filter((learner) => childIds.includes(learner.id));

  const allowed = new Set(learners.map((learner) => learner.id));
  const markRowsPromise = sql<Mark>`
    select m.learner_id as "learnerId", m.subject_id as "subjectId", m.exam_id as "examId", m.score,
      m.year_id as "yearId", m.term_id as "termId", m.grade_id as "gradeId", m.stream_id as "streamId", m.status,
      m.updated_at::text as "updatedAt", m.updated_by as "updatedBy", u.full_name as "updatedByName"
    from marks m left join users u on u.id = m.updated_by`;
  const markRows = await markRowsPromise;
  let marks = me.role === "student" || me.role === "parent" ? markRows.filter((mark) => allowed.has(mark.learnerId)) : markRows;
  if ((me.role === "student" || me.role === "parent") && !canActorAccess(roleAccess, me, "familyResults", "view")) marks = [];

  const placementRowsPromise = sql<Placement>`select learner_id as "learnerId", year_id as "yearId", grade_id as "gradeId", stream_id as "streamId" from learner_year_placements`;
  const placementRows = await placementRowsPromise;
  const placements = me.role === "student" || me.role === "parent" ? placementRows.filter((row) => allowed.has(row.learnerId)) : placementRows;
  const assignmentRowsPromise = sql<Assignment>`
    select id, user_id as "userId", kind, grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId"
    from assignments`;
  const assignmentRows = await assignmentRowsPromise;
  const assignments = isAdmin(me.role) ? assignmentRows : assignmentRows.filter((row) => row.userId === me.id);
  if (me.role === "teacher" || (me.role === "admin" && !me.isDeputy)) {
    const placementByLearnerYear = new Map(placements.map((placement) => [`${placement.learnerId}|${placement.yearId}`, placement]));
    const learnerById = new Map(learners.map((learner) => [learner.id, learner]));
    marks = marks.filter((mark) => {
      const placement = placementByLearnerYear.get(`${mark.learnerId}|${mark.yearId}`);
      const learner = learnerById.get(mark.learnerId);
      // Older records may not have class stamps on the mark itself. Resolve the
      // learner's year placement before applying role scope, or valid teacher
      // marks disappear from the dashboard and mark views.
      const scopedMark = {
        ...mark,
        gradeId: mark.gradeId ?? placement?.gradeId ?? learner?.gradeId,
        streamId: mark.streamId ?? placement?.streamId ?? learner?.streamId,
      };
      return canViewMark(me, assignments, scopedMark, markControlFor({ markControls }, mark.yearId, mark.termId, mark.examId));
    });
  }
  const subjectTeacherSlotsPromise = sql<SubjectTeacherSlot>`
    select a.subject_id as "subjectId", a.grade_id as "gradeId", a.stream_id as "streamId", u.initials
    from assignments a join users u on u.id = a.user_id
    where a.kind in ('subject_teacher', 'hod') and u.active = true and coalesce(trim(u.initials), '') <> ''`;
  const noteRowsPromise = sql<TermNote>`
    select learner_id as "learnerId", year_id as "yearId", term_id as "termId",
      days_present as "daysPresent", days_expected as "daysExpected", conduct, comment
    from learner_term_notes`;
  const remarkRowsPromise = sql<SubjectRemark>`
    select learner_id as "learnerId", subject_id as "subjectId", year_id as "yearId", term_id as "termId", remark
    from subject_remarks`;
  const pathwayRowsPromise = sql<PathwayScores>`
    select learner_id as "learnerId", year_id as "yearId", term_id as "termId",
      arts_sports::float8 as "artsSports", social_sciences::float8 as "socialSciences", stem::float8 as stem
    from learner_pathway_scores`;
  const [subjectTeacherSlots, noteRows, remarkRows, pathwayRows] = await Promise.all([subjectTeacherSlotsPromise, noteRowsPromise, remarkRowsPromise, pathwayRowsPromise]);
  const familyViewAllowed = me.role !== "student" && me.role !== "parent" || canActorAccess(roleAccess, me, "familyResults", "view");
  const termNotes = !familyViewAllowed ? [] : me.role === "student" || me.role === "parent" ? noteRows.filter((row) => allowed.has(row.learnerId)) : noteRows;
  const subjectRemarks = !familyViewAllowed ? [] : me.role === "student" || me.role === "parent" ? remarkRows.filter((row) => allowed.has(row.learnerId)) : remarkRows;
  const pathwayScores = !familyViewAllowed ? [] : me.role === "student" || me.role === "parent" ? pathwayRows.filter((row) => allowed.has(row.learnerId)) : pathwayRows;

  const timetablePeriodsPromise = sql<TimetablePeriod>`
    select id, year_id as "yearId", term_id as "termId", label,
      start_time as "startTime", end_time as "endTime", sort, is_break as "isBreak"
    from timetable_periods order by year_id, term_id, sort`;
  const timetableEntriesPromise = sql<TimetableEntry>`
    select e.id, e.year_id as "yearId", e.term_id as "termId", e.day_of_week as "dayOfWeek",
      e.period_id as "periodId", e.grade_id as "gradeId", e.stream_id as "streamId",
      e.subject_id as "subjectId", e.teacher_user_id as "teacherUserId",
      u.full_name as "teacherName", coalesce(u.initials, '') as "teacherInitials", e.room, e.notes, e.block_length as "blockLength", e.locked
    from timetable_entries e join users u on u.id = e.teacher_user_id
    order by e.year_id, e.term_id, e.day_of_week, e.period_id, e.grade_id, e.stream_id nulls first`;
  const timetableRoomsPromise = sql<TimetableRoom>`select id, name, capacity, room_type as "roomType", features, active from timetable_rooms order by active desc, name`;
  const timetableAvailabilityPromise = sql<TimetableAvailability>`select id, year_id as "yearId", term_id as "termId", entity_type as "entityType", entity_id as "entityId", day_of_week as "dayOfWeek", period_id as "periodId", available, coalesce(level, 'off') as level, note from timetable_availability`;
  const timetableRequirementsPromise = sql<TimetableRequirement>`select id, year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId", teacher_user_id as "teacherUserId", lessons_per_week as "lessonsPerWeek", block_length as "blockLength", preferred_room as "preferredRoom", coalesce(distribution, '') as distribution, preferred_double_day as "preferredDoubleDay", coalesce(timing_preference, 'none') as "timingPreference" from timetable_requirements`;
  const subjectConstraintsPromise = sql<SubjectConstraint>`select id, year_id as "yearId", term_id as "termId", subject_id as "subjectId", max_per_day as "maxPerDay", min_days_per_week as "minDaysPerWeek", no_afternoon as "noAfternoon", preferred_morning as "preferredMorning", avoid_consecutive_days as "avoidConsecutiveDays", no_last_period as "noLastPeriod", complexity, place_in_order as "placeInOrder", coalesce(distribution, '') as distribution, coalesce(color, '') as color, notes, double_count as "doubleCount", coalesce(max_before_break, 3) as "maxBeforeBreak" from subject_constraints`;
  const teacherContractsPromise = sql<TeacherContract>`select id, year_id as "yearId", term_id as "termId", teacher_user_id as "teacherUserId", coalesce(min_per_day, 0) as "minPerDay", max_per_day as "maxPerDay", max_per_week as "maxPerWeek", max_consecutive as "maxConsecutive", max_days as "maxDays", max_windows as "maxWindows", min_rest_periods as "minRestPeriods" from teacher_contracts`;
  const classConstraintsPromise = sql<ClassConstraint>`select id, year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", max_per_day as "maxPerDay", no_gaps as "noGaps" from class_constraints`;
  const lessonRelationsPromise = sql<LessonRelation>`select id, year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", left_subject_id as "leftSubjectId", right_subject_id as "rightSubjectId", relation from lesson_relations`;
  const timetableVersionsPromise = sql<TimetableVersion>`select id, year_id as "yearId", term_id as "termId", label, created_at as "createdAt", created_by as "createdBy" from timetable_versions order by created_at desc`;
  const timetableStatesPromise = sql<TimetableState>`select year_id as "yearId", term_id as "termId", published, effective_from::text as "effectiveFrom", published_at::text as "publishedAt" from timetable_state`;
  const timetablePermissionRowsPromise = sql<{ admins_can_edit: boolean; staff_assignments_enabled: boolean }>`select admins_can_edit, staff_assignments_enabled from timetable_admin_permissions where id = 1`;
  const [timetablePeriods, timetableEntries, timetableRooms, timetableAvailability, timetableRequirements, subjectConstraints, teacherContracts, classConstraints, lessonRelations, timetableVersions, timetableStates, timetablePermissionRows] = await Promise.all([timetablePeriodsPromise, timetableEntriesPromise, timetableRoomsPromise, timetableAvailabilityPromise, timetableRequirementsPromise, subjectConstraintsPromise, teacherContractsPromise, classConstraintsPromise, lessonRelationsPromise, timetableVersionsPromise, timetableStatesPromise, timetablePermissionRowsPromise]);
  const timetableAdminsCanEdit = Boolean(timetablePermissionRows[0]?.admins_can_edit);
  const timetableStaffAssignmentsEnabled = Boolean(timetablePermissionRows[0]?.staff_assignments_enabled);
  const timetableManager = canManageTimetable(me) || (me.role === "admin" && timetableAdminsCanEdit);
  const publishedTimetableScopes = new Set(timetableStates.filter((state) => state.published).map((state) => `${state.yearId}:${state.termId}`));
  const visibleTimetablePeriods = timetableManager ? timetablePeriods : timetablePeriods.filter((period) => publishedTimetableScopes.has(`${period.yearId}:${period.termId}`));
  let visibleTimetableEntries = timetableManager ? timetableEntries : timetableEntries.filter((entry) => publishedTimetableScopes.has(`${entry.yearId}:${entry.termId}`));
  if (me.role === "teacher") {
    const teachingClassScopes = assignments.filter((assignment) => assignment.userId === me.id && assignment.gradeId && ["class_teacher", "subject_teacher", "hod", "dos"].includes(assignment.kind));
    visibleTimetableEntries = visibleTimetableEntries.filter((entry) => entry.teacherUserId === me.id || teachingClassScopes.some((assignment) => assignment.gradeId === entry.gradeId && (!assignment.streamId || entry.streamId == null || assignment.streamId === entry.streamId)));
  }

  const staff = isAdmin(me.role)
    ? await sql<StaffMember>`
        select id, email, full_name as "fullName", role, active, learner_id as "learnerId", initials,
          priv_settings as "privSettings", priv_staff as "privStaff", priv_import as "privImport", priv_calendar as "privCalendar",
          is_deputy as "isDeputy", can_view_other_subjects as "canViewOtherSubjects",
          can_edit_other_subjects as "canEditOtherSubjects", delegated_responsibilities as "delegatedResponsibilities"
        from users order by role, full_name`
    : [];
  const safeStaff = staff.map((member) => ({ ...member, role: asRole(member.role) ?? "student" as const })); // unknown role: least-privilege display, actor itself fails closed

  let familyReports: Decorated[] | null = null;
  if ((me.role === "student" || me.role === "parent") && canActorAccess(roleAccess, me, "familyResults", "view")) {
    const everyone = await learnersAtYear(sql, profile.activeYearId);
    const everyMark = (await sql<Mark>`
      select learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score,
        year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId" from marks`)
      .filter((mark) => mark.yearId === profile.activeYearId && mark.termId === profile.activeTermId);
    const configuredAssessments = await sql<{ exam_id: string; active: boolean }>`select exam_id, active from term_assessments where year_id = ${profile.activeYearId} and term_id = ${profile.activeTermId}`;
    const activeIds = configuredAssessments.length ? new Set(configuredAssessments.filter((item) => item.active).map((item) => item.exam_id)) : null;
    const activePeriodMarks = activeIds ? everyMark.filter((mark) => activeIds.has(mark.examId)) : everyMark;
    const activeExams = activeIds ? exams.filter((exam) => activeIds.has(exam.id)) : exams;
    const learnerMarkGrades = activePeriodMarks.filter((mark) => allowed.has(mark.learnerId)).map((mark) => mark.gradeId).filter((id): id is string => Boolean(id));
    const gradeIds = [...new Set([...learners.map((learner) => learner.gradeId), ...learnerMarkGrades])];
    familyReports = gradeIds.flatMap((gradeId) => {
      const group = everyone.filter((learner) => learner.gradeId === gradeId);
      const gradeMarks = activePeriodMarks.filter((mark) => mark.gradeId === gradeId);
      return decorate(buildBoards(group, gradeMarks, subjects, activeExams, bands), streams, activeExams).filter((row) =>
        learners.some((learner) => learner.id === row.learner.id),
      );
    });
  }

  return { me, roleAccess, termDateOverrides, profile, grades, streams, subjects, exams, bands, years, terms, termAssessments, markControls, calendars, learners, placements, marks, assignments, subjectTeacherSlots, termNotes, subjectRemarks, pathwayScores, timetablePeriods: visibleTimetablePeriods, timetableEntries: visibleTimetableEntries, timetableRooms: timetableManager ? timetableRooms : [], timetableAvailability: timetableManager ? timetableAvailability : [], timetableRequirements: timetableManager ? timetableRequirements : [], subjectConstraints: timetableManager ? subjectConstraints : [], teacherContracts: timetableManager ? teacherContracts : [], classConstraints: timetableManager ? classConstraints : [], lessonRelations: timetableManager ? lessonRelations : [], timetableVersions: timetableManager ? timetableVersions : [], timetableStates, timetableAdminsCanEdit, timetableStaffAssignmentsEnabled, staff: safeStaff, childIds, familyReports };
});

export const changePassword = createServerFn({ method: "POST" })
  .validator((input: { current: string; next: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!data.next || data.next.length < 12 || data.next.length > 128) throw new Error("New password must be between 12 and 128 characters.");
    const sql = await getSql();
    const rows = await sql<{ password_hash: string; session_version: number }>`
      select password_hash, session_version from users where id = ${me.id}`;
    const row = rows[0];
    if (!row || !verifyPassword(data.current ?? "", row.password_hash)) throw new Error("Current password is not correct.");
    if (verifyPassword(data.next, row.password_hash)) throw new Error("Choose a new password different from your current password.");
    const version = row.session_version + 1;
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set password_hash = ${hashPassword(data.next)}, session_version = ${version} where id = ${me.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [me.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    const session = await sessionApi();
    await session.update({ userId: me.id, v: version });
    const emailSent = await sendPasswordChangeConfirmation(me.email, me.fullName, "change");
    try { await writeServiceAudit(sql, me, "password_changed_self", "user", me.id, `Changed own password in Settings; confirmation email ${emailSent ? "sent" : "not sent"}.`); } catch { /* audit best-effort */ }
    return { ok: true, emailSent };
  });

export const saveProfile = createServerFn({ method: "POST" })
  .validator((input: Profile) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) || !hasPrivilege(me, "settings")) throw new Error("Only admins can change school settings.");
    if (data.logoData && data.logoData.length > 1400000) throw new Error("That logo is too large. Use an image under 1 MB.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
    await tx`
      update school_profile set
        po_box = ${data.poBox.trim()},
        mission = ${data.mission.trim()},
        vision = ${data.vision.trim()},
        motto = ${data.motto.trim()},
        head_teacher = ${data.headTeacher.trim()},
        dos = ${data.dos.trim()},
        location = ${data.location.trim()},
        contact = ${data.contact.trim()},
        email = ${data.email.trim()},
        academic_year = ${data.academicYear.trim()},
        term_name = ${data.termName.trim()},
        report_title = ${data.reportTitle.trim()},
        closing_date = ${data.closingDate.trim()},
        resumption_date = ${data.resumptionDate.trim()},
        cat_note = ${data.catNote.trim()},
        requirements = ${data.requirements.trim()},
        greeting = ${data.greeting.trim()},
        home_note = ${data.homeNote.trim()},
        public_base_url = ${data.publicBaseUrl.trim()},
        logo_data = ${data.logoData.startsWith("data:image") ? data.logoData : ""},
        show_qr = ${Boolean(data.showQr)},
        show_chart = ${Boolean(data.showChart)},
        show_remarks = ${Boolean(data.showRemarks)},
        show_positions = ${Boolean(data.showPositions)},
        color_t1 = ${data.term1Color || "#1d4e89"}, color_t2 = ${data.term2Color || "#9a7430"}, color_t3 = ${data.term3Color || "#1f7a4d"},
        whatsapp_group_enabled = ${Boolean(data.whatsappGroupEnabled)}, whatsapp_group_url = ${data.whatsappGroupUrl.trim().slice(0, 500)}, whatsapp_group_label = ${data.whatsappGroupLabel.trim().slice(0, 100)}
      where id = 1`;
    await tx`
      update term_dates set
        closing_date = ${data.closingDate.trim()},
        opening_date = ${data.resumptionDate.trim()},
        report_title = ${data.reportTitle.trim()}
      where year_id = ${data.activeYearId} and term_id = ${data.activeTermId}`;
    await captureRowAfterWrite(tx, capture, "school_profile", [1], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    await captureRowAfterWrite(tx, capture, "term_dates", [data.activeYearId, data.activeTermId], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const saveSchoolName = createServerFn({ method: "POST" })
  .validator((input: { name: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the Super Admin can change the school name.");
    const name = String(data.name ?? "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) throw new Error("School name must be between 2 and 120 characters.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update school_profile set name = ${name} where id = 1`;
      await captureRowAfterWrite(tx, capture, "school_profile", [1], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { name };
  });

export const saveBands = createServerFn({ method: "POST" })
  .validator((input: { bands: Band[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can edit the grading scale.");
    const bands = [...data.bands].sort((a, b) => a.minScore - b.minScore);
    if (bands.length < 4) throw new Error("Keep at least four grading bands.");
    if (bands.some((band) => !Number.isFinite(band.minScore) || band.minScore < 0 || band.minScore > 100)) throw new Error("Each grading threshold must be a number from 0 to 100.");
    if (bands.some((band) => !Number.isFinite(band.points) || band.points < 0)) throw new Error("Each grading-band point value must be zero or higher.");
    if (bands.some((band) => !band.code.trim())) throw new Error("Every grading band needs a level code.");
    if (new Set(bands.map((band) => band.minScore)).size !== bands.length) throw new Error("Each grading band must have a different minimum mark.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "grading_bands", "true", []);
      await tx`delete from grading_bands`;
      for (const band of bands) {
        await tx`
          insert into grading_bands (min_score, code, points, subject_remark, head_remark, class_remark)
          values (${band.minScore}, ${band.code.trim()}, ${band.points}, ${band.subjectRemark.trim()}, ${band.headRemark.trim()}, ${band.classRemark.trim()})`;
      }
      await captureSnapshottedRows(tx, capture, "grading_bands", snapshots, { actorId: me.id, origin: "web" });
      await captureRowsAfterWrite(tx, capture, "grading_bands", bands.map((band) => [band.minScore]), { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const saveSubjects = createServerFn({ method: "POST" })
  .validator((input: { subjects: Array<{ id: string; name: string; shortName: string; sort: number }> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can edit subjects.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      for (const subject of data.subjects) {
        if (!subject.name.trim()) throw new Error("Subject name cannot be empty.");
        await tx`
          update subjects set name = ${subject.name.trim().toUpperCase()}, short_name = ${subject.shortName.trim().toUpperCase()}, sort = ${subject.sort}
          where id = ${subject.id}`;
      }
      await captureRowsAfterWrite(tx, capture, "subjects", data.subjects.map((subject) => [subject.id]), { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const addSubject = createServerFn({ method: "POST" })
  .validator((input: { name: string; shortName: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can add subjects.");
    const name = data.name?.trim().toUpperCase();
    const shortName = data.shortName?.trim().toUpperCase();
    if (!name || !shortName) throw new Error("Enter the subject name and a short label.");
    const sql = await getSql();
    const sortRows = await sql<{ n: number }>`select coalesce(max(sort), 0)::int as n from subjects`;
    const id = shortName.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 12) || newId("sub");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        insert into subjects (id, name, short_name, sort)
        values (${id}, ${name}, ${shortName}, ${(sortRows[0]?.n ?? 0) + 1})`;
      await captureRowAfterWrite(tx, capture, "subjects", [id], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const deleteSubject = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can remove subjects.");
    const sql = await getSql();
    const subject = await sql<{ name: string }>`select name from subjects where id = ${data.id}`;
    if (!subject[0]) throw new Error("Subject was not found.");
    const marks = await sql<{ n: number }>`select count(*)::int as n from marks where subject_id = ${data.id}`;
    const assignments = await sql<{ n: number }>`select count(*)::int as n from assignments where subject_id = ${data.id}`;
    if ((marks[0]?.n ?? 0) > 0 || (assignments[0]?.n ?? 0) > 0) throw new Error(`${subject[0].name} cannot be removed because it has marks or teacher/class assignments. Archive or clear those records first.`);
    await withSyncCapture(sql, async (tx, capture) => {
      // Subject remarks cascade with the subject; snapshot for tombstones.
      const remarkSnapshots = await snapshotSyncRows(tx, capture, "subject_remarks", "subject_id = $1", [data.id]);
      await tx`delete from subjects where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "subject_remarks", remarkSnapshots, { actorId: me.id, origin: "web" });
      await captureRowAfterWrite(tx, capture, "subjects", [data.id], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const addExam = createServerFn({ method: "POST" })
  .validator((input: { name: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) || !hasPrivilege(me, "settings")) throw new Error("You cannot add CATs/exams.");
    const name = data.name.trim();
    if (!name || name.length > 40) throw new Error("Enter a CAT name up to 40 characters.");
    const sql = await getSql();
    const max = await sql<{ n: number }>`select coalesce(max(sort), 0)::int as n from exams`;
    const id = newId("exam");
    const sort = (max[0]?.n ?? 0) + 1;
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into exams (id, name, code, sort) values (${id}, ${name}, ${`cat${sort}`}, ${sort})`;
      await captureRowAfterWrite(tx, capture, "exams", [id], { actorId: me.id, origin: "web" });
    });
    return { ok: true, id };
  });

export const saveExams = createServerFn({ method: "POST" })
  .validator((input: { exams: Array<{ id: string; name: string }> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can rename exams.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      for (const exam of data.exams) {
        if (!exam.name.trim()) throw new Error("Exam name cannot be empty.");
        await tx`update exams set name = ${exam.name.trim()} where id = ${exam.id}`;
      }
      await captureRowsAfterWrite(tx, capture, "exams", data.exams.map((exam) => [exam.id]), { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const saveStream = createServerFn({ method: "POST" })
  .validator((input: { id?: string; gradeId: string; name: string; classTeacherLabel: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const name = data.name?.trim().toUpperCase();
    if (!name) throw new Error("Stream name is required.");
    const label = data.classTeacherLabel?.trim() ?? "";
    if (data.id) {
      if (!isAdmin(me.role)) {
        const own = await sql<{ id: string }>`
          select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${data.id}`;
        if (!own.length) throw new Error("You can only rename your own stream.");
      }
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`update streams set name = ${name}, class_teacher_label = ${label} where id = ${data.id}`;
        await captureRowAfterWrite(tx, capture, "streams", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      });
      return { ok: true };
    }
    if (!isAdmin(me.role)) throw new Error("Only admins can add a stream.");
    const sortRows = await sql<{ n: number }>`select coalesce(max(sort), 0)::int as n from streams where grade_id = ${data.gradeId}`;
    const id = newId("str");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        insert into streams (id, grade_id, name, class_teacher_label, sort)
        values (${id}, ${data.gradeId}, ${name}, ${label}, ${(sortRows[0]?.n ?? 0) + 1})`;
      await captureRowAfterWrite(tx, capture, "streams", [id], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const deleteStream = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can remove a stream.");
    const sql = await getSql();
    const used = await sql<{ n: number }>`select count(*)::int as n from learners where stream_id = ${data.id}`;
    if ((used[0]?.n ?? 0) > 0) throw new Error("Move learners out of this stream before deleting it.");
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "streams", "id = $1", [data.id]);
      await tx`delete from streams where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "streams", snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const saveLearner = createServerFn({ method: "POST" })
  .validator((input: { id?: string; roll: number; fullName: string; gender: string; gradeId: string; streamId: string; admissionNumber?: string; yearId?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const name = data.fullName?.trim().toUpperCase();
    const gender = data.gender === "FEMALE" ? "FEMALE" : "MALE";
    const roll = Number(data.roll);
    if (!name) throw new Error("Learner name is required.");
    if (!Number.isInteger(roll) || roll < 1) throw new Error("Roll number must be 1 or higher.");
    if (data.id) {
      const current = await sql<{ stream_id: string }>`select stream_id from learners where id = ${data.id}`;
      if (!current[0]) throw new Error("Learner not found.");
      if (!isAdmin(me.role)) {
        const allowed = await sql<{ id: string }>`
          select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${current[0].stream_id}`;
        const target = await sql<{ id: string }>`
          select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${data.streamId}`;
        if (!allowed.length || !target.length) throw new Error("Class teachers can only edit learners in their stream.");
      }
      const admission = data.admissionNumber?.trim() ? data.admissionNumber.trim().toUpperCase() : null;
      if (admission) {
        const clash = await sql`select id from learners where upper(admission_number) = ${admission} and id <> ${data.id}`;
        if (clash[0]) throw new Error("Admission number already used by another learner.");
      }
      // S6: domain write + change capture commit together (no-op flag-off).
      await withSyncCapture(sql, async (tx, capture) => {
        if (admission) {
          await tx`update learners set roll = ${roll}, full_name = ${name}, gender = ${gender}, grade_id = ${data.gradeId}, stream_id = ${data.streamId}, admission_number = ${admission} where id = ${data.id}`;
        } else {
          await tx`update learners set roll = ${roll}, full_name = ${name}, gender = ${gender}, grade_id = ${data.gradeId}, stream_id = ${data.streamId} where id = ${data.id}`;
        }
        await captureRowAfterWrite(tx, capture, "learners", [data.id], { actorId: me.id, origin: "web" });
      });
      return { ok: true };
    }
    if (!isAdmin(me.role)) {
      const allowed = await sql<{ id: string }>`
        select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${data.streamId}`;
      if (!allowed.length) throw new Error("Only an admin or the class teacher can add learners.");
    }
    const id = newId("lrn");
    const cohort = await sql<{ academic_year: string }>`select academic_year from school_profile where id = 1`;
    const cohortYear = cohort[0]?.academic_year || String(new Date().getFullYear());
    const admissionNumber = data.admissionNumber?.trim().toUpperCase() || await freshAdmissionNumber(sql);
    const clash = await sql`select id from learners where upper(admission_number) = ${admissionNumber}`;
    if (clash[0]) throw new Error("Admission number already used by another learner.");
    const publicCode = await freshCode(sql);
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        insert into learners (id, roll, full_name, gender, grade_id, stream_id, public_code, admission_number, cohort_year)
        values (${id}, ${roll}, ${name}, ${gender}, ${data.gradeId}, ${data.streamId}, ${publicCode}, ${admissionNumber}, ${cohortYear})`;
      if (data.yearId) {
        const year = await tx<{ id: string }>`select id from academic_years where id = ${data.yearId}`;
        if (!year[0]) throw new Error("Choose a valid academic year for this learner.");
        await tx`insert into learner_year_placements (learner_id, year_id, grade_id, stream_id) values (${id}, ${data.yearId}, ${data.gradeId}, ${data.streamId}) on conflict (learner_id, year_id) do update set grade_id = excluded.grade_id, stream_id = excluded.stream_id`;
        await captureRowAfterWrite(tx, capture, "learner_year_placements", [id, data.yearId], { actorId: me.id, origin: "web" });
      }
      await captureRowAfterWrite(tx, capture, "learners", [id], { actorId: me.id, origin: "web" });
    });
    return { ok: true, id };
  });

export const deleteLearner = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const rows = await sql<{ stream_id: string }>`select stream_id from learners where id = ${data.id}`;
    if (!rows[0]) throw new Error("Learner not found.");
    if (!isAdmin(me.role)) {
      const allowed = await sql<{ id: string }>`
        select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${rows[0].stream_id}`;
      if (!allowed.length) throw new Error("You cannot remove this learner.");
    }
    await withSyncCapture(sql, async (tx, capture) => {
      const staffSnapshots = await snapshotSyncRows(tx, capture, "staff_directory", "learner_id = $1", [data.id]);
      await tx`update learners set status = 'archived' where id = ${data.id}`;
      await tx`update users set active = false, session_version = session_version + 1 where learner_id = ${data.id}`;
      await captureRowAfterWrite(tx, capture, "learners", [data.id], { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "staff_directory", staffSnapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true, archived: true };
  });

type MarkAuditChange = { action: "entered" | "edited" | "cleared"; source: string; learnerId: string; learnerName: string; subjectId: string; subjectName: string; examId: string; yearId: string; termId: string; oldScore: number | null; newScore: number | null; reason?: string };
async function recordMarkAudit(sql: Sql, me: Me, change: MarkAuditChange) {
  await sql`insert into mark_audit_log (id, actor_id, actor_name, actor_role, action, source, learner_id, learner_name, subject_id, subject_name, exam_id, year_id, term_id, old_score, new_score, reason)
    values (${newId("mka")}, ${me.id}, ${me.fullName}, ${me.role}, ${change.action}, ${change.source}, ${change.learnerId}, ${change.learnerName}, ${change.subjectId}, ${change.subjectName}, ${change.examId}, ${change.yearId}, ${change.termId}, ${change.oldScore}, ${change.newScore}, ${(change.reason ?? "").slice(0, 300)})`;
}

export const getMarkAuditHistory = createServerFn({ method: "GET" })
  .handler(async () => {
    const me = await requireActor();
    if (!isPowerful(me)) throw new Error("Only the Super Admin and Deputy Super Admins can view mark change history.");
    const sql = await getSql();
    return sql<{ id: string; actorName: string; actorRole: string; action: string; source: string; learnerName: string; subjectName: string; examId: string; yearId: string; termId: string; oldScore: number | null; newScore: number | null; reason: string; createdAt: string }>`
      select id, actor_name as "actorName", actor_role as "actorRole", action, source, learner_name as "learnerName", subject_name as "subjectName", exam_id as "examId", year_id as "yearId", term_id as "termId", old_score as "oldScore", new_score as "newScore", reason, created_at::text as "createdAt"
      from mark_audit_log order by created_at desc limit 200`;
  });

export const getMarkControl = createServerFn({ method: "GET" })
  .validator((input: { yearId: string; termId: string; examId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isPowerful(me)) throw new Error("Only the super admin and deputy super admins can view mark-entry controls.");
    const sql = await getSql();
    const rows = await sql<MarkControl>`select year_id as "yearId", term_id as "termId", exam_id as "examId", entry_allowed as "entryAllowed", edit_allowed as "editAllowed", reason, deadline_at::text as "deadlineAt", admins_can_enter as "adminsCanEnter", subject_teachers_can_enter as "subjectTeachersCanEnter", class_teachers_can_enter as "classTeachersCanEnter", class_teachers_all_subjects as "classTeachersAllSubjects", admins_can_view_marks as "adminsCanViewMarks", subject_teachers_can_view_marks as "subjectTeachersCanViewMarks", class_teachers_can_view_marks as "classTeachersCanViewMarks", admins_can_edit_locked as "adminsCanEditLocked", subject_teachers_can_edit_locked as "subjectTeachersCanEditLocked", class_teachers_can_edit_locked as "classTeachersCanEditLocked", updated_by as "updatedBy", updated_at::text as "updatedAt" from mark_controls where year_id = ${data.yearId} and term_id = ${data.termId} and exam_id = ${data.examId}`;
    return rows[0] ?? markControlFor({ markControls: [] }, data.yearId, data.termId, data.examId);
  });

export const saveMarkControl = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; examId: string; entryAllowed: boolean; editAllowed: boolean; reason?: string; deadlineAt?: string | null; adminsCanEnter?: boolean; subjectTeachersCanEnter?: boolean; classTeachersCanEnter?: boolean; classTeachersAllSubjects?: boolean; adminsCanViewMarks?: boolean; subjectTeachersCanViewMarks?: boolean; classTeachersCanViewMarks?: boolean; adminsCanEditLocked?: boolean; subjectTeachersCanEditLocked?: boolean; classTeachersCanEditLocked?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isPowerful(me)) throw new Error("Only the super admin and deputy super admins can lock or unlock marks.");
    const reason = (data.reason ?? "").trim().slice(0, 300);
    const parsedDeadline = data.deadlineAt?.trim() ? new Date(data.deadlineAt) : null;
    if (parsedDeadline && Number.isNaN(parsedDeadline.getTime())) throw new Error("Choose a valid marks deadline date and time.");
    const deadlineAt = parsedDeadline?.toISOString() ?? null;
    const sql = await getSql();
    const valid = await sql`select (select count(*) from academic_years where id = ${data.yearId}) as years, (select count(*) from terms where id = ${data.termId}) as terms, (select count(*) from exams where id = ${data.examId}) as exams`;
    if (Number(valid[0]?.years) < 1 || Number(valid[0]?.terms) < 1 || Number(valid[0]?.exams) < 1) throw new Error("Choose a valid year, term and CAT.");
    await withSyncCapture(sql, async (tx, capture) => {
    await tx`insert into mark_controls (year_id, term_id, exam_id, entry_allowed, edit_allowed, reason, deadline_at, admins_can_enter, subject_teachers_can_enter, class_teachers_can_enter, class_teachers_all_subjects, admins_can_view_marks, subject_teachers_can_view_marks, class_teachers_can_view_marks, admins_can_edit_locked, subject_teachers_can_edit_locked, class_teachers_can_edit_locked, updated_by, updated_at)
      values (${data.yearId}, ${data.termId}, ${data.examId}, ${Boolean(data.entryAllowed)}, ${Boolean(data.editAllowed)}, ${reason}, ${deadlineAt}, ${data.adminsCanEnter ?? true}, ${data.subjectTeachersCanEnter ?? true}, ${data.classTeachersCanEnter ?? true}, ${data.classTeachersAllSubjects ?? true}, ${data.adminsCanViewMarks ?? true}, ${data.subjectTeachersCanViewMarks ?? true}, ${data.classTeachersCanViewMarks ?? true}, ${data.adminsCanEditLocked ?? false}, ${data.subjectTeachersCanEditLocked ?? false}, ${data.classTeachersCanEditLocked ?? false}, ${me.id}, now())
      on conflict (year_id, term_id, exam_id) do update set entry_allowed = ${Boolean(data.entryAllowed)}, edit_allowed = ${Boolean(data.editAllowed)}, reason = ${reason}, deadline_at = ${deadlineAt}, admins_can_enter = ${data.adminsCanEnter ?? true}, subject_teachers_can_enter = ${data.subjectTeachersCanEnter ?? true}, class_teachers_can_enter = ${data.classTeachersCanEnter ?? true}, class_teachers_all_subjects = ${data.classTeachersAllSubjects ?? true}, admins_can_view_marks = ${data.adminsCanViewMarks ?? true}, subject_teachers_can_view_marks = ${data.subjectTeachersCanViewMarks ?? true}, class_teachers_can_view_marks = ${data.classTeachersCanViewMarks ?? true}, admins_can_edit_locked = ${data.adminsCanEditLocked ?? false}, subject_teachers_can_edit_locked = ${data.subjectTeachersCanEditLocked ?? false}, class_teachers_can_edit_locked = ${data.classTeachersCanEditLocked ?? false}, updated_by = ${me.id}, updated_at = now()`;
    await captureRowAfterWrite(tx, capture, "mark_controls", [data.yearId, data.termId, data.examId], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const saveMarks = createServerFn({ method: "POST" })
  .validator((input: { subjectId: string; examId: string; yearId: string; termId: string; rows: Array<{ learnerId: string; score: number | null }> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const yearId = data.yearId || "y2026";
    const termId = data.termId || "t3";
    const controls = await sql<MarkControlRow>`select entry_allowed, edit_allowed, reason, deadline_at::text as deadline_at, admins_can_enter, subject_teachers_can_enter, class_teachers_can_enter, class_teachers_all_subjects, admins_can_edit_locked, subject_teachers_can_edit_locked, class_teachers_can_edit_locked from mark_controls where year_id = ${yearId} and term_id = ${termId} and exam_id = ${data.examId}`;
    // The super admin and deputies set the locks, so they are never blocked by them.
    const bypass = isPowerful(me);
    const { note } = resolveMarkControl(controls[0], { yearId, termId, examId: data.examId });
    const live = await sql<Learner>`
      select id, roll, full_name as "fullName", gender, grade_id as "gradeId", stream_id as "streamId", status, public_code as "publicCode", admission_number as "admissionNumber", cohort_year as "cohortYear"
      from learners where status = 'active'`;
    // Marks belong to the class the learner was in during that year, not the class they are in now.
    const placed = new Map((await learnersAtYear(sql, yearId)).map((learner) => [learner.id, learner]));
    const byId = new Map(live.map((learner) => [learner.id, placed.get(learner.id) ?? learner]));
    const assignments = await sql<Assignment>`
      select id, user_id as "userId", kind, grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId"
      from assignments where user_id = ${me.id}`;
    const subjectRows = await sql<{ name: string }>`select name from subjects where id = ${data.subjectId}`;
    const subjectName = subjectRows[0]?.name ?? data.subjectId;
    for (const row of data.rows) {
      const learner = byId.get(row.learnerId);
      if (!learner) throw new Error("A learner in this list no longer exists.");
      const existing = await sql<{ score: number; updated_by: string | null; updated_at: string | null }>`select score, updated_by, updated_at::text as updated_at from marks where learner_id = ${row.learnerId} and subject_id = ${data.subjectId} and exam_id = ${data.examId} and year_id = ${yearId} and term_id = ${termId}`;
      const had = existing.length > 0;
      const { control: markControl, entryLocked, editLocked } = resolveMarkControl(controls[0], { yearId, termId, examId: data.examId });
      if (!isPowerful(me) && !canEnterMark(me, assignments, learner, data.subjectId, markControl, had && editLocked)) throw new Error(`You are not permitted to enter or edit ${subjectName} for ${learner.fullName}.`);
      if (row.score == null) {
        if (!had) continue; // blank cell, nothing saved: nothing to lock
        if (!bypass && !canEnterMark(me, assignments, learner, data.subjectId, markControl, true)) throw new Error(`Editing or clearing existing results is locked${note}.`);
        await withSyncCapture(sql, async (tx, capture) => {
          await tx`delete from marks where learner_id = ${row.learnerId} and subject_id = ${data.subjectId} and exam_id = ${data.examId} and year_id = ${yearId} and term_id = ${termId}`;
          await recordMarkAudit(tx, me, { action: "cleared", source: "manual", learnerId: learner.id, learnerName: learner.fullName, subjectId: data.subjectId, subjectName, examId: data.examId, yearId, termId, oldScore: Number(existing[0].score), newScore: null });
          await captureRowAfterWrite(tx, capture, "marks", [row.learnerId, data.subjectId, data.examId, yearId, termId], { actorId: me.id, origin: "web" }, { snapshotData: { learnerId: row.learnerId, subjectId: data.subjectId, examId: data.examId, yearId, termId, gradeId: learner.gradeId, streamId: learner.streamId, score: Number(existing[0].score), status: "recorded" } });
        });
        continue;
      }
      const score = Math.round(Number(row.score));
      if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error("Scores must be between 0 and 100.");
      if (had && Number(existing[0].score) === score) continue; // unchanged: not an edit
      if (!had && !bypass && entryLocked && !canEnterMark(me, assignments, learner, data.subjectId, markControl, true)) throw new Error(`Mark entry is locked for this academic year, term and CAT${note}. Contact the Super Admin or a Deputy Super Admin.`);
      if (had && !bypass && editLocked && !canEnterMark(me, assignments, learner, data.subjectId, markControl, true)) throw new Error(`Editing existing results is locked${note}. Contact the Super Admin or a Deputy Super Admin.`);
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`
          insert into marks (learner_id, subject_id, exam_id, year_id, term_id, grade_id, stream_id, score, updated_by, updated_at)
          values (${row.learnerId}, ${data.subjectId}, ${data.examId}, ${yearId}, ${termId}, ${learner.gradeId}, ${learner.streamId}, ${score}, ${me.id}, now())
          on conflict (learner_id, subject_id, exam_id, year_id, term_id)
          do update set score = ${score}, grade_id = ${learner.gradeId}, stream_id = ${learner.streamId}, status = 'recorded', updated_by = ${me.id}, updated_at = now()`;
        await recordMarkAudit(tx, me, { action: had ? "edited" : "entered", source: "manual", learnerId: learner.id, learnerName: learner.fullName, subjectId: data.subjectId, subjectName, examId: data.examId, yearId, termId, oldScore: had ? Number(existing[0].score) : null, newScore: score });
        await captureRowAfterWrite(tx, capture, "marks", [row.learnerId, data.subjectId, data.examId, yearId, termId], { actorId: me.id, origin: "web" });
      });
    }
    return { ok: true };
  });

async function schoolPortalDomains(sql: Awaited<ReturnType<typeof getSql>>) {
  const rows = await sql<{ name: string; report_primary_domain: string; report_backup_domain: string }>`select name, report_primary_domain, report_backup_domain from school_profile where id = 1`;
  return {
    // School name exactly as set in Settings, e.g. MUKUYU JUNIOR SECONDARY SCHOOL.
    name: resolveSchoolName(rows[0]?.name),
    primary: normalizeReportDomain(rows[0]?.report_primary_domain, DEFAULT_REPORT_PRIMARY_DOMAIN),
    backup: normalizeReportDomain(rows[0]?.report_backup_domain, DEFAULT_REPORT_BACKUP_DOMAIN),
  };
}

async function schoolDisplayName(sql: Awaited<ReturnType<typeof getSql>>) {
  try {
    const rows = await sql<{ name: string }>`select name from school_profile where id = 1`;
    return resolveSchoolName(rows[0]?.name);
  } catch {
    return resolveSchoolName(null);
  }
}

async function schoolPortalUrl(sql: Awaited<ReturnType<typeof getSql>>) {
  return (await schoolPortalDomains(sql)).primary;
}

async function schoolPortalEmailFooter(sql: Awaited<ReturnType<typeof getSql>>) {
  const { name, primary, backup } = await schoolPortalDomains(sql);
  // Every email ends with the set school name and mukuyujs.schoolportal.eu.cc.
  const extra = primary && !primary.includes("mukuyujs.schoolportal.eu.cc") ? `\nPortal: ${primary}` : "";
  return `${emailFooter(name, backup)}${extra}`;
}

async function parentReportLinks(sql: Awaited<ReturnType<typeof getSql>>, parentUserId: string) {
  const learners = await sql<{ full_name: string; public_code: string }>`select distinct l.full_name, l.public_code from learners l where l.public_code <> '' and (
    exists (select 1 from parent_links pl where pl.parent_user_id=${parentUserId} and pl.learner_id=l.id)
    or exists (select 1 from users u where u.id=${parentUserId} and u.learner_id=l.id)
  ) order by l.full_name`;
  if (!learners.length) return "";
  const { primary, backup } = await schoolPortalDomains(sql);
  return learners.map((learner) => reportLinksEmailText(primary, backup, learner.public_code, `${learner.full_name} report`)).join("\n");
}

export const createStaff = createServerFn({ method: "POST" })
  .validator((input: {
    fullName: string;
    email: string;
    password: string;
    role: Role;
    privileges?: { settings?: boolean; staff?: boolean; import?: boolean; calendar?: boolean };
    assignment?: { kind: string; gradeId?: string; streamId?: string; subjectId?: string } | null;
  }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) || !hasPrivilege(me, "staff")) throw new Error("Your account cannot add staff.");
    const role = data.role;
    if (role === "super_admin") throw new Error("Super admin is created only at first setup.");
    // Admins with staff privilege may add other admins
    if (role !== "admin" && role !== "teacher" && role !== "parent" && role !== "student") throw new Error("Unknown role.");
    const email = data.email?.trim().toLowerCase();
    const fullName = data.fullName?.trim();
    if (!fullName) throw new Error("Name is required.");
    if (!email || !email.includes("@")) throw new Error("A valid email is required.");
    const issuedPassword = data.password?.trim() || tempPassword();
    if (issuedPassword.length < 12 || issuedPassword.length > 128) throw new Error("Use a password between 12 and 128 characters, or leave it blank to generate one.");
    const sql = await getSql();
    const duplicate = await sql<{ id: string }>`select id from users where email = ${email}`;
    if (duplicate[0]) throw new Error("An account already uses that email address.");
    const id = newId("usr");
    const priv = data.privileges ?? {};
    const settings = role === "admin" ? priv.settings !== false : false;
    const staff = role === "admin" ? priv.staff !== false : false;
    const allowImport = role === "admin" ? priv.import !== false : false;
    const calendar = role === "admin" ? priv.calendar !== false : false;
    const assignment = data.assignment;
    const assignmentId = role === "teacher" && assignment?.kind ? newId("asg") : null;
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        insert into users (id, email, password_hash, full_name, role, priv_settings, priv_staff, priv_import, priv_calendar)
        values (${id}, ${email}, ${hashPassword(issuedPassword)}, ${fullName}, ${role}, ${settings}, ${staff}, ${allowImport}, ${calendar})`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [id], { actorId: me.id, origin: "web" });
      if (assignmentId && assignment?.kind) {
        await tx`
          insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id)
          values (${assignmentId}, ${id}, ${assignment.kind}, ${assignment.gradeId || null}, ${assignment.streamId || null}, ${assignment.subjectId || null})`;
        await captureRowAfterWrite(tx, capture, "assignments", [assignmentId], { actorId: me.id, origin: "web" });
      }
    });
    const portalUrl = await schoolPortalUrl(sql);
    const portalFallback = await schoolPortalEmailFooter(sql);
    const subject = `Your ${role === "admin" ? "administrator" : "teacher"} account for Mukuyu School Portal`;
    const body = [`Hello ${fullName},`, `An account has been created for you in the Mukuyu School Portal.`, `Login email: ${email}`, `Temporary password: ${issuedPassword}`, `Portal link: ${portalUrl}`, portalFallback, `Sign in and change your password after your first login. If you did not expect this account, contact the school office.`].join("\n\n");
    await sql`insert into mail_outbox (id, to_email, subject, body) values (${newId("mail")}, ${email}, ${subject}, ${"Initial account credentials were issued. The temporary password is not retained in the mail log."})`;
    const sent = await sendPasswordEmail(email, subject, body);
    return { ok: true, email, password: issuedPassword, emailSent: sent.sent, emailNote: sent.sent ? "Initial password emailed" : sent.reason };
  });

export const addAssignment = createServerFn({ method: "POST" })
  .validator((input: { userId: string; kind: string; gradeId?: string; streamId?: string; subjectId?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can assign roles.");
    if (!["class_teacher", "subject_teacher", "hod", "dos"].includes(data.kind)) throw new Error("Unknown assignment.");
    if (data.kind === "class_teacher" && !data.streamId) throw new Error("Choose the stream for the class teacher.");
    if (data.kind !== "class_teacher" && data.kind !== "dos" && !data.subjectId) throw new Error("Choose the subject.");
    const sql = await getSql();
    const user = await sql<{ role: string; active: boolean }>`select role, active from users where id = ${data.userId}`;
    if (!user[0] || !["teacher", "admin", "super_admin"].includes(user[0].role)) throw new Error("Assignments are for staff who teach subjects.");
    if (!user[0].active) throw new Error("Enable the staff account before assigning teaching duties.");
    const assignmentId = newId("asg");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id)
        values (${assignmentId}, ${data.userId}, ${data.kind}, ${data.gradeId || null}, ${data.streamId || null}, ${data.subjectId || null})`;
      await captureRowAfterWrite(tx, capture, "assignments", [assignmentId], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const removeAssignment = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can remove assignments.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "assignments", "id = $1", [data.id]);
      await tx`delete from assignments where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "assignments", snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const setUserActive = createServerFn({ method: "POST" })
  .validator((input: { id: string; active: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "staff")) throw new Error("You do not have staff-management access to enable or disable accounts.");
    if (data.id === me.id) throw new Error("You cannot disable your own account.");
    const sql = await getSql();
    const rows = await sql<{ role: string }>`select role from users where id = ${data.id}`;
    if (rows[0]?.role === "super_admin" && me.role !== "super_admin") throw new Error("Only the super admin can change another super admin.");
    if (rows[0]?.role === "admin" && !isPowerful(me)) throw new Error("Only the super admin or deputy can change an admin account.");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set active = ${data.active} where id = ${data.id}`;
      if (!data.active) await tx`update users set session_version = session_version + 1 where id = ${data.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const resetPassword = createServerFn({ method: "POST" })
  .validator((input: { email: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const email = data.email?.trim().toLowerCase();
    if (!email) throw new Error("Enter the email address.");
    const sql = await getSql();
    const rows = await sql<{ id: string; full_name: string; role: string }>`select id, full_name, role from users where email = ${email}`;
    const target = rows[0];
    if (!target) throw new Error("No account uses that email.");
    if (!["super_admin", "admin", "teacher", "student", "parent"].includes(target.role)) throw new Error("This account role cannot be reset here.");
    if (target.id === me.id) throw new Error("Use Settings to change your own password.");
    if (target.role === "super_admin" && !isTrueSuper(me)) throw new Error("Only the super admin can reset a super admin password.");
    if (target.role === "admin" && !isPowerful(me)) throw new Error("Only the super admin or deputy can reset an admin password.");
    if (target.role === "teacher" && !isAdmin(me.role)) throw new Error("Only an admin can reset a teacher password.");
    if (target.role === "parent" && !isPowerful(me)) throw new Error("Only the super admin or a deputy can reset a parent password.");
    if (target.role === "student" && !isAdmin(me.role) && me.role !== "teacher") throw new Error("You cannot reset this password.");
    if (!isAdmin(me.role) && me.role === "teacher" && target.role === "student") {
      const learner = await sql<{ stream_id: string }>`select stream_id from learners where id = (select learner_id from users where id = ${target.id})`;
      const assignment = await sql<{ id: string }>`select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and (stream_id = ${learner[0]?.stream_id} or stream_id is null)`;
      if (!assignment[0]) throw new Error("Only the student's class teacher can reset this password.");
    }
    const password = tempPassword();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set password_hash = ${hashPassword(password)}, session_version = session_version + 1, active = true, must_change_password = ${target.role === "parent"}, must_change_password_expires_at = case when ${target.role === "parent"} then now() + interval '24 hours' else null end where id = ${target.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [target.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    await clearLoginAccountLimitForEmail(sql, email);
    const school = await sql<{ name: string }>`select name from school_profile where id = 1`;
    const portalUrl = await schoolPortalUrl(sql);
    const portalFallback = await schoolPortalEmailFooter(sql);
    const learnerReports = target.role === "parent" ? await parentReportLinks(sql, target.id) : "";
    const body = [
      `Dear ${target.full_name},`,
      `A temporary password has been issued for the ${school[0]?.name ?? "Mukuyu Junior School"} portal.`,
      `Email: ${email}`,
      `Temporary password: ${password}`,
      `Portal link: ${portalUrl}`,
      portalFallback,
      learnerReports ? `Your linked children’s report cards:\n${learnerReports}` : "",
      target.role === "parent"
        ? "This temporary password expires in 24 hours. Sign in within that time and choose a new private password before opening the parent portal. If you did not request this, contact the school administrator."
        : "Sign in and change this password immediately. If you did not request this, contact the school administrator.",
    ].join("\n\n");
    const subject = "Your temporary Mukuyu portal password";
    // Do not save plaintext credentials in the mail log or user record.
    await sql`insert into mail_outbox (id, to_email, subject, body) values (${newId("mail")}, ${email}, ${subject}, ${"A temporary password was issued. For security, the credential is not stored in the mail log."})`;
    const sent = await sendPasswordEmail(email, subject, body);
    return { ok: true, email, emailSent: sent.sent, emailNote: sent.sent ? "Sent to the account email" : sent.reason, temporaryPassword: target.role === "parent" && sent.sent ? undefined : password };
  });

export const listMail = createServerFn({ method: "GET" }).handler(async (): Promise<MailItem[]> => {
  const me = await requireActor();
  if (!isPowerful(me)) throw new Error("Only the super admin or deputy can open the mail log.");
  const sql = await getSql();
  return sql<MailItem>`
    select id, to_email as "toEmail", subject, body, created_at::text as "createdAt"
    from mail_outbox order by created_at desc limit 80`;
});

export const createLearnerLogin = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string; email: string; password: string; kind: "student" | "parent"; parentName?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can create learner or parent logins.");
    const email = data.email?.trim().toLowerCase();
    if (!email || !email.includes("@")) throw new Error("Enter a valid email.");
    if (!data.password || data.password.length < 12 || data.password.length > 128) throw new Error("Set a password between 12 and 128 characters.");
    const sql = await getSql();
    const learner = await sql<{ full_name: string }>`select full_name from learners where id = ${data.learnerId}`;
    if (!learner[0]) throw new Error("Learner not found.");
    if (data.kind === "student") {
      const existing = await sql<{ id: string }>`select id from users where learner_id = ${data.learnerId} and role = 'student'`;
      if (existing[0]) throw new Error("This learner already has a student login.");
      const emailTaken = await sql<{ id: string }>`select id from users where email = ${email}`;
      if (emailTaken[0]) throw new Error("That email already belongs to another account.");
      const id = newId("usr");
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`
          insert into users (id, email, password_hash, full_name, role, learner_id, active)
          values (${id}, ${email}, ${hashPassword(data.password)}, ${learner[0].full_name}, 'student', ${data.learnerId}, true)`;
        await captureRowAfterWrite(tx, capture, "staff_directory", [id], { actorId: me.id, origin: "web" });
      });
      return { ok: true, email, password: data.password, name: learner[0].full_name };
    }
    const parentName = data.parentName?.trim() || `Parent of ${learner[0].full_name}`;
    const found = await sql<{ id: string; role: string; full_name: string }>`select id, role, full_name from users where email = ${email}`;
    if (found[0] && found[0].role !== "parent") throw new Error("That email already belongs to a staff or student account.");
    const parentId = found[0]?.id ?? newId("usr");
    if (!found[0]) {
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`
          insert into users (id, email, password_hash, full_name, role, active, must_change_password)
          values (${parentId}, ${email}, ${hashPassword(data.password)}, ${parentName}, 'parent', true, true)`;
        await captureRowAfterWrite(tx, capture, "staff_directory", [parentId], { actorId: me.id, origin: "web" });
      });
    }
    await sql`
      insert into parent_links (parent_user_id, learner_id) values (${parentId}, ${data.learnerId})
      on conflict do nothing`;
    return { ok: true, email, password: found[0] ? "" : data.password, name: found[0]?.full_name ?? parentName, existingAccountLinked: Boolean(found[0]) };
  });

export const savePrivileges = createServerFn({ method: "POST" })
  .validator((input: { id: string; privSettings: boolean; privStaff: boolean; privImport: boolean; privCalendar: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isPowerful(me)) throw new Error("Only the super admin or deputy can change admin privileges.");
    const sql = await getSql();
    const rows = await sql<{ role: string }>`select role from users where id = ${data.id}`;
    if (rows[0]?.role !== "admin") throw new Error("Privileges are set on admin accounts.");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`
        update users set
          priv_settings = ${data.privSettings},
          priv_staff = ${data.privStaff},
          priv_import = ${data.privImport},
          priv_calendar = ${data.privCalendar}
        where id = ${data.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const saveTermDate = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; closingDate: string; openingDate: string; reportTitle: string; requirements: string; catNote: string; greeting: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "calendar")) throw new Error("You cannot change term dates.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
    await tx`
      insert into term_dates (year_id, term_id, closing_date, opening_date, report_title, requirements, cat_note, greeting)
      values (${data.yearId}, ${data.termId}, ${data.closingDate.trim()}, ${data.openingDate.trim()}, ${data.reportTitle.trim()}, ${data.requirements.trim()}, ${data.catNote.trim()}, ${data.greeting.trim()})
      on conflict (year_id, term_id) do update set
        closing_date = ${data.closingDate.trim()},
        opening_date = ${data.openingDate.trim()},
        report_title = ${data.reportTitle.trim()},
        requirements = ${data.requirements.trim()},
        cat_note = ${data.catNote.trim()},
        greeting = ${data.greeting.trim()}`;
    await captureRowAfterWrite(tx, capture, "term_dates", [data.yearId, data.termId], { actorId: me.id, origin: "web" });
    const active = await tx<{ active_year_id: string; active_term_id: string }>`select active_year_id, active_term_id from school_profile where id = 1`;
    if (active[0]?.active_year_id === data.yearId && active[0]?.active_term_id === data.termId) {
      await tx`
        update school_profile set
          closing_date = ${data.closingDate.trim()},
          resumption_date = ${data.openingDate.trim()},
          report_title = ${data.reportTitle.trim()},
          requirements = ${data.requirements.trim()},
          greeting = ${data.greeting.trim()}
        where id = 1`;
      await captureRowAfterWrite(tx, capture, "school_profile", [1], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    }
    });
    return { ok: true };
  });

export const setActivePeriod = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "calendar")) throw new Error("You cannot change the current term.");
    const sql = await getSql();
    const year = await sql<{ name: string }>`select name from academic_years where id = ${data.yearId}`;
    const term = await sql<{ name: string }>`select name from terms where id = ${data.termId}`;
    const dates = await sql<{ closing_date: string; opening_date: string; report_title: string; requirements: string; greeting: string }>`
      select closing_date, opening_date, report_title, requirements, greeting from term_dates where year_id = ${data.yearId} and term_id = ${data.termId}`;
    if (!year[0] || !term[0]) throw new Error("Choose a year and a term.");
    await withSyncCapture(sql, async (tx, capture) => {
    await tx`
      update school_profile set
        active_year_id = ${data.yearId},
        active_term_id = ${data.termId},
        academic_year = ${year[0].name},
        term_name = ${term[0].name.toUpperCase()},
        closing_date = ${dates[0]?.closing_date ?? ""},
        resumption_date = ${dates[0]?.opening_date ?? ""},
        report_title = ${dates[0]?.report_title || `${term[0].name.toUpperCase()} YEAR ${year[0].name} REPORT CARDS`},
        requirements = ${dates[0]?.requirements ?? ""},
        greeting = ${dates[0]?.greeting ?? ""}
      where id = 1`;
    await captureRowAfterWrite(tx, capture, "school_profile", [1], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const addYear = createServerFn({ method: "POST" })
  .validator((input: { name: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "calendar")) throw new Error("You cannot add a year.");
    const name = data.name.trim();
    if (!/^\d{4}$/.test(name)) throw new Error("Enter a four-digit year, such as 2028.");
    const sql = await getSql();
    const id = `y${name}`;
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into academic_years (id, name, sort) values (${id}, ${name}, ${Number(name)}) on conflict (id) do nothing`;
      await captureRowAfterWrite(tx, capture, "academic_years", [id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      const terms = await tx<{ id: string; name: string }>`select id, name from terms order by sort`;
      for (const term of terms) {
        const title = `${term.name.toUpperCase()} YEAR ${name} REPORT CARDS`;
        await tx`
          insert into term_dates (year_id, term_id, report_title)
          values (${id}, ${term.id}, ${title})
          on conflict (year_id, term_id) do nothing`;
      }
      await captureRowsAfterWrite(tx, capture, "term_dates", terms.map((term) => [id, term.id]), { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const importLearners = createServerFn({ method: "POST" })
  .validator((input: { gradeId: string; yearId: string; rows: Array<{ roll?: number; fullName: string; gender?: string; streamName?: string }> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "import") && me.role !== "teacher") throw new Error("You cannot import learners.");
    const rows = data.rows.filter((row) => row.fullName?.trim()).slice(0, 400);
    if (!rows.length) throw new Error("No learner names were found.");
    const sql = await getSql();
    const year = await sql<{ id: string; name: string }>`select id, name from academic_years where id = ${data.yearId}`;
    if (!year[0]) throw new Error("Choose a valid academic year for this import.");
    const streams = await sql<{ id: string; name: string }>`select id, name from streams where grade_id = ${data.gradeId}`;
    if (!streams.length) throw new Error("Add a stream for this grade first.");
    const existing = await sql<{ id: string; full_name: string; stream_id: string }>`
      select l.id, l.full_name, coalesce(p.stream_id, l.stream_id) as stream_id from learners l left join learner_year_placements p on p.learner_id = l.id and p.year_id = ${data.yearId} where coalesce(p.grade_id, l.grade_id) = ${data.gradeId} and l.status = 'active'`;
    let added = 0;
    let updated = 0;
    for (const row of rows) {
      const name = row.fullName.trim().toUpperCase().replace(/\s+/g, " ");
      const gender = readGender(row.gender);
      const wanted = (row.streamName ?? "").trim().toUpperCase();
      const stream = streams.find((item) => item.name.toUpperCase() === wanted) ?? streams[0];
      if (!stream) continue;
      if (me.role === "teacher") {
        const allowed = await sql<{ id: string }>`
          select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${stream.id}`;
        if (!allowed.length) throw new Error("Class teachers can import only into their own stream.");
      } else if (!hasPrivilege(me, "import")) {
        throw new Error("You cannot import learners.");
      }
      const found = existing.find((item) => item.full_name === name);
      const roll = Number(row.roll);
      if (found) {
        // An import for a different academic year must not rewrite the learner's live class
        // or any other year's placement. Update only year-specific placement plus safe details.
        await withSyncCapture(sql, async (tx, capture) => {
          if (Number.isInteger(roll) && roll > 0 && gender) {
            await tx`update learners set gender = ${gender}, roll = ${roll} where id = ${found.id}`;
          } else if (Number.isInteger(roll) && roll > 0) {
            await tx`update learners set roll = ${roll} where id = ${found.id}`;
          } else if (gender) {
            await tx`update learners set gender = ${gender} where id = ${found.id}`;
          }
          await tx`insert into learner_year_placements (learner_id, year_id, grade_id, stream_id) values (${found.id}, ${data.yearId}, ${data.gradeId}, ${stream.id}) on conflict (learner_id, year_id) do update set grade_id = excluded.grade_id, stream_id = excluded.stream_id`;
          await captureRowAfterWrite(tx, capture, "learner_year_placements", [found.id, data.yearId], { actorId: me.id, origin: "import" });
          await captureRowAfterWrite(tx, capture, "learners", [found.id], { actorId: me.id, origin: "import" });
        });
        updated += 1;
        continue;
      }
      const used = await sql<{ n: number }>`select coalesce(max(roll), 0)::int as n from learners where grade_id = ${data.gradeId}`;
      const nextRoll = Number.isInteger(roll) && roll > 0 ? roll : (used[0]?.n ?? 0) + 1;
      const id = newId("lrn");
      const admissionNumber = await freshAdmissionNumber(sql);
      const cohort = await sql<{ academic_year: string }>`select academic_year from school_profile where id = 1`;
      const cohortYear = year[0].name || cohort[0]?.academic_year || String(new Date().getFullYear());
      const publicCode = await freshCode(sql);
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`
          insert into learners (id, roll, full_name, gender, grade_id, stream_id, public_code, admission_number, cohort_year)
          values (${id}, ${nextRoll}, ${name}, ${gender || "FEMALE"}, ${data.gradeId}, ${stream.id}, ${publicCode}, ${admissionNumber}, ${cohortYear})`;
        await tx`insert into learner_year_placements (learner_id, year_id, grade_id, stream_id) values (${id}, ${data.yearId}, ${data.gradeId}, ${stream.id}) on conflict (learner_id, year_id) do update set grade_id = excluded.grade_id, stream_id = excluded.stream_id`;
        await captureRowAfterWrite(tx, capture, "learner_year_placements", [id, data.yearId], { actorId: me.id, origin: "import" });
        await captureRowAfterWrite(tx, capture, "learners", [id], { actorId: me.id, origin: "import" });
      });
      existing.push({ id, full_name: name, stream_id: stream.id });
      added += 1;
    }
    return { added, updated };
  });

export const childReport = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; termIds?: string[]; examKeys?: string[]; showTermNames?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const roleAccess = await readRoleAccess(sql);
    if ((me.role === "parent" || me.role === "student") && !canActorAccess(roleAccess, me, "familyResults", "view")) throw new Error("Family results viewing is currently locked by the Super Admin.");
    let ids: string[] = [];
    if (me.role === "student" && me.learnerId) ids = [me.learnerId];
    if (me.role === "parent") {
      const links = await sql<{ learner_id: string }>`select learner_id from parent_links where parent_user_id = ${me.id}`;
      ids = links.map((row) => row.learner_id);
    }
    if (!ids.length && isAdmin(me.role)) return { rows: [] as Decorated[] };
    if (!ids.length) throw new Error("No learner is linked to this account.");
    if (data.termIds || data.examKeys) {
      if (!data.termIds || !data.examKeys) throw new Error("Choose both terms and exams for a combined report.");
      const report = await combinedReportForLearners(sql, data.yearId, data.termIds, data.examKeys, ids, data.showTermNames !== false);
      return { rows: report.rows };
    }
    const learnerGrades = await sql<{ id: string; grade_id: string }>`select id, grade_id from learners where status = 'active' and id = any(${ids}::text[])`;
    const historicGrades = await sql<{ grade_id: string }>`select distinct grade_id from marks where learner_id = any(${ids}::text[]) and year_id = ${data.yearId} and term_id = ${data.termId}`;
    const grades = [...new Set([...learnerGrades.map((row) => row.grade_id), ...historicGrades.map((row) => row.grade_id)])];
    const rows: Decorated[] = [];
    for (const gradeId of grades) {
      const book = await reportForGrade(sql, gradeId, data.yearId, data.termId, ids);
      rows.push(...book.rows);
    }
    return { rows };
  });


export async function buildSchoolBackupPayload(sql: Awaited<ReturnType<typeof getSql>>, generatedBy: string) {
  const [profile, grades, streams, subjects, exams, gradingBands, years, terms, termAssessments, termDates, learners, marks, assignments, parentLinks, accounts, movements, termNotes, subjectRemarks, timetablePeriods, timetableEntries, timetableRooms, timetableAvailability, timetableRequirements, teacherContracts, timetableStates, timetableVersions, welcomePage] = await Promise.all([
    sql`select * from school_profile order by id`,
    sql`select * from grades order by level`,
    sql`select * from streams order by grade_id, sort`,
    sql`select * from subjects order by sort`,
    sql`select * from exams order by sort`,
    sql`select * from grading_bands order by min_score`,
    sql`select * from academic_years order by sort`,
    sql`select * from terms order by sort`,
    sql`select * from term_assessments order by year_id, term_id, exam_id`,
    sql`select * from term_dates order by year_id, term_id`,
    sql`select * from learners order by grade_id, stream_id, roll`,
    sql`select * from marks order by year_id, term_id, learner_id, subject_id`,
    sql`select * from assignments order by user_id, kind`,
    sql`select * from parent_links order by parent_user_id, learner_id`,
    sql`select id, email, full_name, role, active, learner_id, is_deputy, initials, delegated_responsibilities, can_view_other_subjects, can_edit_other_subjects, priv_settings, priv_staff, priv_import, priv_calendar, created_at from users order by role, full_name`,
    sql`select * from learner_move_history order by moved_at`,
    sql`select * from learner_term_notes order by year_id, term_id, learner_id`,
    sql`select * from subject_remarks order by year_id, term_id, learner_id, subject_id`,
    sql`select * from timetable_periods order by year_id, term_id, sort`,
    sql`select * from timetable_entries order by year_id, term_id, day_of_week, period_id`,
    sql`select * from timetable_rooms order by name`,
    sql`select * from timetable_availability order by year_id, term_id, day_of_week`,
    sql`select * from timetable_requirements order by year_id, term_id, grade_id, subject_id`,
    sql`select * from teacher_contracts order by year_id, term_id, teacher_user_id`,
    sql`select * from timetable_state order by year_id, term_id`,
    sql`select * from timetable_versions order by created_at`,
    sql`select * from welcome_page order by id`,
  ]);
  const [dailyAttendance, homeworkTasks, homeworkProgress, schoolEvents, guardianContacts, guardianContactLog, parentMeetings, staffAbsences, learnerSupportEvents, emergencyProfiles] = await Promise.all([
    sql`select * from daily_attendance order by attendance_date, learner_id`,
    sql`select * from homework_tasks order by due_date`,
    sql`select * from homework_progress order by task_id, learner_id`,
    sql`select * from school_events order by event_date`,
    sql`select * from guardian_contacts order by learner_id, name`,
    sql`select * from guardian_contact_log order by created_at`,
    sql`select * from parent_meeting_requests order by created_at`,
    sql`select * from staff_absence_requests order by created_at`,
    sql`select * from learner_support_events order by created_at`,
    sql`select * from learner_emergency_profiles order by learner_id`,
  ]);
  return {
    format: "mukuyu-school-backup-v1",
    generatedAt: new Date().toISOString(),
    generatedBy,
    note: "This export excludes passwords, hashes, native device tokens, the native sync change log/row state/operation ledger, test-account designations, and the live audit trail. It includes private learner health, guardian, support, attendance and staff-request records; store it encrypted and restrict access.",
    tables: { school_profile: profile, grades, streams, subjects, exams, grading_bands: gradingBands, academic_years: years, terms, term_assessments: termAssessments, term_dates: termDates, learners, marks, assignments, parent_links: parentLinks, accounts, learner_move_history: movements, learner_term_notes: termNotes, subject_remarks: subjectRemarks, timetable_periods: timetablePeriods, timetable_entries: timetableEntries, timetable_rooms: timetableRooms, timetable_availability: timetableAvailability, timetable_requirements: timetableRequirements, teacher_contracts: teacherContracts, timetable_state: timetableStates, timetable_versions: timetableVersions, welcome_page: welcomePage, daily_attendance: dailyAttendance, homework_tasks: homeworkTasks, homework_progress: homeworkProgress, school_events: schoolEvents, guardian_contacts: guardianContacts, guardian_contact_log: guardianContactLog, parent_meeting_requests: parentMeetings, staff_absence_requests: staffAbsences, learner_support_events: learnerSupportEvents, learner_emergency_profiles: emergencyProfiles },
  } as {
    format: string;
    generatedAt: string;
    generatedBy: string;
    note: string;
    tables: Record<string, Array<Record<string, string | number | boolean | null>>>;
  };
}

export const getQrFeedbackSettings = createServerFn({method:"GET"}).handler(async()=>{const me=await requireActor();if(!isTrueSuper(me))throw new Error("Only the super admin can configure QR parent feedback.");const sql=await getSql();return(await sql<{recipientScope:string;allowTeacherSelection:boolean;autoreplyEnabled:boolean}>`select recipient_scope as "recipientScope",allow_teacher_selection as "allowTeacherSelection",autoreply_enabled as "autoreplyEnabled" from qr_feedback_settings where id=1`)[0]??{recipientScope:"class_teacher",allowTeacherSelection:true,autoreplyEnabled:false};});
export const saveQrFeedbackSettings = createServerFn({method:"POST"}).validator((input:{recipientScope:"teacher"|"class_teacher"|"admin"|"super_admin";allowTeacherSelection:boolean;autoreplyEnabled:boolean})=>input).handler(async({data})=>{const me=await requireActor();if(!isTrueSuper(me))throw new Error("Only the super admin can configure QR parent feedback.");const sql=await getSql();await sql`update qr_feedback_settings set recipient_scope=${data.recipientScope},allow_teacher_selection=${data.allowTeacherSelection},autoreply_enabled=${data.autoreplyEnabled},updated_at=now() where id=1`;return{ok:true};});
export const submitQrParentFeedback = createServerFn({ method: "POST" })
  .validator((input: { code: string; parentName: string; parentEmail: string; teacherUserId?: string; teacherUserIds?: string[]; message: string; website?: string }) => input)
  .handler(async ({ data }) => {
    if (data.website?.trim()) throw new Error("Unable to submit this message.");
    const code = data.code.trim().toLowerCase();
    const parentName = data.parentName.trim();
    const email = data.parentEmail.trim().toLowerCase();
    const message = data.message.trim();
    if (!/^[a-z0-9]{4,12}$/.test(code) || parentName.length < 2 || parentName.length > 120 || message.length < 4 || message.length > 1500) throw new Error("Enter your name and a message (4–1,500 characters).");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address or leave it blank.");
    const sql = await getSql();
    const learners = await sql<{ id: string; fullName: string; gradeId: string; streamId: string; gradeName: string; streamName: string }>`select l.id,l.full_name as "fullName",l.grade_id as "gradeId",l.stream_id as "streamId",g.name as "gradeName",s.name as "streamName" from learners l join grades g on g.id=l.grade_id join streams s on s.id=l.stream_id where l.public_code=${code} and l.status='active'`;
    const learner = learners[0];
    if (!learner) throw new Error("This report link is no longer active.");
    const settings = (await sql<{ recipient_scope: string; autoreply_enabled: boolean; allow_teacher_selection: boolean }>`select recipient_scope,autoreply_enabled,allow_teacher_selection from qr_feedback_settings where id=1`)[0] ?? { recipient_scope: "class_teacher", autoreply_enabled: false, allow_teacher_selection: true };
    const recent = await sql<{ n: number }>`select count(*)::int as n from qr_parent_feedback where learner_id=${learner.id} and created_at>now()-interval '1 hour'`;
    if (Number(recent[0]?.n ?? 0) >= 8) throw new Error("Please wait before sending another message for this report.");
    const requested = [...new Set([...(data.teacherUserIds ?? []), ...(data.teacherUserId ? [data.teacherUserId] : [])].filter(Boolean))];
    if (requested.length > 12) throw new Error("Choose no more than 12 teachers for one message.");
    let teacherIds: string[] = [];
    if (requested.length) {
      if (!settings.allow_teacher_selection || !["teacher", "class_teacher"].includes(settings.recipient_scope)) throw new Error("Individual teacher selection is not enabled by the school.");
      const valid = await sql<{ id: string }>`select distinct u.id from users u join assignments a on a.user_id=u.id where u.id = any(${requested}::text[]) and u.active=true and u.role in ('teacher','admin','super_admin') and (a.grade_id is null or a.grade_id=${learner.gradeId}) and (a.stream_id is null or a.stream_id=${learner.streamId}) and a.kind in ('class_teacher','subject_teacher','hod')`;
      teacherIds = valid.map((item) => item.id);
      if (teacherIds.length !== requested.length) throw new Error("One or more selected teachers are no longer assigned to this class. Refresh and try again.");
    }
    const id = newId("qrf");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into qr_parent_feedback(id,learner_id,learner_name,grade_name,stream_name,parent_name,parent_email,teacher_user_id,teacher_user_ids,recipient_scope,message) values(${id},${learner.id},${learner.fullName},${learner.gradeName},${learner.streamName},${parentName},${email},${teacherIds[0] ?? null},${teacherIds},${settings.recipient_scope},${message})`;
      await captureRowAfterWrite(tx, capture, "qr_parent_feedback", [id], { actorId: null, origin: "web" });
    });
    let teacherEmailsSent = 0;
    if (teacherIds.length && process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
      const teacherRows = await sql<{ email: string; fullName: string }>`select email,full_name as "fullName" from users where id = any(${teacherIds}::text[]) and active=true and coalesce(trim(email),'')<>''`;
      for (const teacher of teacherRows) {
        try {
          const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: emailFromHeader(await schoolDisplayName(sql), process.env.EMAIL_FROM), to: [teacher.email], subject: `Parent message about ${learner.fullName}`, text: withEmailFooter(`Dear ${teacher.fullName},\n\nA parent has sent a message about ${learner.fullName} (${learner.gradeName} · ${learner.streamName}). Sign in to the Mukuyu school portal and open the Parents Feedback tab to read and respond.\n\nParent: ${parentName}${email ? `\nReply email: ${email}` : ""}\n\n${message}\n\nThis notification contains confidential learner information. Please handle it securely.`, await schoolDisplayName(sql)) }) });
          if (response.ok) teacherEmailsSent += 1;
        } catch { /* Inbox persistence remains authoritative when email is unavailable. */ }
      }
    }
    let autoReplySent = false;
    if (settings.autoreply_enabled && email && process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
      try {
        const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: emailFromHeader(await schoolDisplayName(sql), process.env.EMAIL_FROM), to: [email], subject: `We received your message about ${learner.fullName}`, text: withEmailFooter(`Dear ${parentName},\n\nThank you for contacting the school. Your message about ${learner.fullName} (${learner.gradeName} ${learner.streamName}) has been received by the school. A member of staff will follow up if needed.\n\nPlease do not reply with sensitive information.`, await schoolDisplayName(sql)) }) });
        autoReplySent = response.ok;
      } catch { autoReplySent = false; }
    }
    return { ok: true, autoReplySent, teacherEmailsSent, teacherCount: teacherIds.length };
  });
export const listQrParentFeedback = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!["teacher", "admin", "super_admin"].includes(me.role)) throw new Error("Only staff can view parent feedback.");
  const sql = await getSql();
  const assignments = await serviceAssignments(sql, me);
  const rows = await sql<{ id: string; learnerId: string; learnerName: string; gradeName: string; streamName: string; streamId: string; parentName: string; parentEmail: string; teacherUserId: string | null; teacherUserIds: string[]; recipientScope: string; message: string; status: string; staffReply: string; createdAt: string }>`select f.id,f.learner_id as "learnerId",f.learner_name as "learnerName",f.grade_name as "gradeName",f.stream_name as "streamName",l.stream_id as "streamId",f.parent_name as "parentName",f.parent_email as "parentEmail",f.teacher_user_id as "teacherUserId",f.teacher_user_ids as "teacherUserIds",f.recipient_scope as "recipientScope",f.message,f.status,f.staff_reply as "staffReply",f.created_at::text as "createdAt" from qr_parent_feedback f join learners l on l.id=f.learner_id order by f.created_at desc`;
  return rows.filter((row) => {
    if (me.role === "super_admin") return true;
    if (row.teacherUserIds?.includes(me.id) || row.teacherUserId === me.id) return true;
    if (row.recipientScope === "super_admin") return false;
    if (row.recipientScope === "admin") return me.role === "admin";
    if (me.role === "admin") return row.recipientScope === "class_teacher";
    if (me.role !== "teacher") return false;
    if (row.recipientScope === "teacher") return false;
    if (row.recipientScope !== "class_teacher") return false;
    return assignments.some((assignment) => assignment.kind === "class_teacher" && assignment.streamId === row.streamId);
  }).map(({ streamId: _streamId, ...row }) => row);
});
export const replyQrParentFeedback = createServerFn({ method: "POST" })
  .validator((input: { id: string; reply: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const reply = data.reply?.trim() ?? "";
    if (reply.length < 2 || reply.length > 1200) throw new Error("Enter a brief reply (2–1,200 characters).");
    const sql = await getSql();
    const target = await sql<{ teacherUserId: string | null; teacherUserIds: string[]; recipientScope: string; streamId: string; email: string; parentName: string; learnerName: string }>`select f.teacher_user_id as "teacherUserId",f.teacher_user_ids as "teacherUserIds",f.recipient_scope as "recipientScope",l.stream_id as "streamId",f.parent_email as email,f.parent_name as "parentName",f.learner_name as "learnerName" from qr_parent_feedback f join learners l on l.id=f.learner_id where f.id=${data.id}`;
    const row = target[0];
    if (!row) throw new Error("This parent message is no longer available.");
    let permitted = me.role === "super_admin" || Boolean(row.teacherUserIds?.includes(me.id)) || row.teacherUserId === me.id;
    if (!permitted && me.role === "admin") permitted = row.recipientScope === "admin" || row.recipientScope === "class_teacher";
    if (!permitted && me.role === "teacher" && row.recipientScope === "class_teacher") {
      const assignments = await serviceAssignments(sql, me);
      permitted = assignments.some((assignment) => assignment.kind === "class_teacher" && assignment.streamId === row.streamId);
    }
    if (!permitted) throw new Error("This parent message is not assigned to your account.");
    let emailSent = false;
    if (row.email && process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
      try {
        const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: emailFromHeader(await schoolDisplayName(sql), process.env.EMAIL_FROM), to: [row.email], subject: `Reply from the school about ${row.learnerName}`, text: withEmailFooter(`Dear ${row.parentName},\n\n${reply}\n\nSchool office`, await schoolDisplayName(sql)) }) });
        emailSent = response.ok;
      } catch { emailSent = false; }
    }
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update qr_parent_feedback set staff_reply=${reply},status='replied',replied_at=now() where id=${data.id}`;
      await captureRowAfterWrite(tx, capture, "qr_parent_feedback", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true, emailSent };
  });
export const updateQrParentFeedbackStatus = createServerFn({ method: "POST" })
  .validator((input: { id: string; status: "read" | "closed" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!["teacher", "admin", "super_admin"].includes(me.role)) throw new Error("Only assigned staff can update parent message status.");
    if (typeof data.id !== "string" || !data.id.trim() || !["read", "closed"].includes(data.status)) throw new Error("Choose a valid parent message status.");
    const sql = await getSql();
    const target = await sql<{ status: string; teacherUserId: string | null; teacherUserIds: string[]; recipientScope: string; streamId: string }>`select f.status,f.teacher_user_id as "teacherUserId",f.teacher_user_ids as "teacherUserIds",f.recipient_scope as "recipientScope",l.stream_id as "streamId" from qr_parent_feedback f join learners l on l.id=f.learner_id where f.id=${data.id}`;
    const row = target[0];
    if (!row) throw new Error("This parent message is no longer available.");
    let permitted = me.role === "super_admin" || Boolean(row.teacherUserIds?.includes(me.id)) || row.teacherUserId === me.id;
    if (!permitted && me.role === "admin") permitted = row.recipientScope === "admin" || row.recipientScope === "class_teacher";
    if (!permitted && me.role === "teacher" && row.recipientScope === "class_teacher") {
      const assignments = await serviceAssignments(sql, me);
      permitted = assignments.some((assignment) => assignment.kind === "class_teacher" && assignment.streamId === row.streamId);
    }
    if (!permitted) throw new Error("This parent message is not assigned to your account.");
    const status = nextQrFeedbackStatus(row.status, data.status);
    const updated = await withSyncCapture(sql, async (tx, capture) => {
      const rows = await tx<{ id: string; status: string }>`update qr_parent_feedback set status=${status} where id=${data.id} and status=${row.status} returning id,status`;
      if (rows[0]) await captureRowAfterWrite(tx, capture, "qr_parent_feedback", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      return rows;
    });
    if (!updated[0]) throw new Error("The message changed before your action was saved. Refresh the inbox and try again.");
    return updated[0];
  });
export const getScheduledBackupSettings = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can configure automatic backups.");
  const sql = await getSql();
  const settings = (await sql<{ enabled: boolean; recipientEmail: string; cadence: string }>`select enabled,recipient_email as "recipientEmail",cadence from scheduled_backup_settings where id=1`)[0];
  const rows = await sql<{ id: string; createdAt: string; createdBy: string; note: string }>`select id,created_at as "createdAt",created_by as "createdBy",note from office_backups where kind='scheduled' order by created_at desc limit 5`;
  const recentRuns = rows.map((run) => {
    const match = run.note.match(/email_status=(sent|failed|skipped|pending)(?:; reason=(.*))?$/);
    const status = (match?.[1] as "sent" | "failed" | "skipped" | "pending" | undefined) ?? "unknown";
    const reason = match?.[2];
    const detail = status === "sent"
      ? "Email provider accepted the message; check the inbox and provider logs for final delivery."
      : status === "pending"
        ? "The run did not save a final email result. Check deployment logs; delivery is unconfirmed."
      : status === "unknown"
        ? "This older snapshot predates saved email-delivery status."
        : `${status === "failed" ? "Email failed" : "Email skipped"}${reason ? `: ${reason}` : "."}`;
    return { id: run.id, createdAt: run.createdAt, source: run.createdBy === "vercel-cron" ? "Automatic schedule" : "Manual backup test", status, detail };
  });
  return { ...(settings ?? { enabled: false, recipientEmail: "", cadence: "daily" }), recentRuns };
});
export const saveScheduledBackupSettings = createServerFn({method:"POST"}).validator((input:{enabled:boolean;recipientEmail:string;cadence:"daily"|"weekly"|"monthly"})=>input).handler(async({data})=>{const me=await requireActor();if(!isTrueSuper(me))throw new Error("Only the super admin can configure automatic backups.");if(data.enabled&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.recipientEmail.trim()))throw new Error("Enter a valid backup recipient email.");const sql=await getSql();await sql`update scheduled_backup_settings set enabled=${data.enabled},recipient_email=${data.recipientEmail.trim().toLowerCase()},cadence=${data.cadence},updated_at=now() where id=1`;return{ok:true};});

export const sendBackupEmailNow = createServerFn({ method: "POST" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can email a school backup.");
  const sql = await getSql();
  const settings = (await sql<{ recipientEmail: string }>`select recipient_email as "recipientEmail" from scheduled_backup_settings where id=1`)[0];
  const recipientEmail = settings?.recipientEmail.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) throw new Error("Save a valid backup email address before sending a test backup.");

  const payload = await buildSchoolBackupPayload(sql, me.email);
  const id = newId("bak");
  await sql`insert into office_backups (id, kind, note, payload, created_by) values (${id}, 'scheduled', 'Manual backup email test; email_status=pending', ${encodeBackupForStorage(payload)}, ${me.id})`;
  await sql`delete from office_backups where kind = 'scheduled' and id not in (select id from office_backups where kind = 'scheduled' order by created_at desc limit 30)`;

  const result = await sendSchoolBackupEmail(recipientEmail, payload, id, "test", await schoolDisplayName(sql));
  const status = result.sent ? "sent" : "failed";
  const note = `Manual backup email test; email_status=${status}${result.reason ? `; reason=${result.reason}` : ""}`;
  await sql`update office_backups set note=${note} where id=${id}`;
  return { emailSent: result.sent, reason: result.reason, createdAt: payload.generatedAt, learnerCount: payload.tables.learners.length, markCount: payload.tables.marks.length };
});

export const exportSchoolBackup = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isAdmin(me.role)) throw new Error("Only school admins can export a school backup.");
  const sql = await getSql();
  const roleAccess = await readRoleAccess(sql);
  if (!canActorAccess(roleAccess, me, "parentDetails", "download")) {
    throw new Error("School backups include parent and guardian details. Parent-detail downloads are locked by the Super Admin.");
  }
  const payload = await buildSchoolBackupPayload(sql, me.email);
  await sql`insert into office_backups (id, kind, note, payload, created_by) values (${newId("bak")}, 'manual', 'Downloaded school records backup', ${encodeBackupForStorage(payload)}, ${me.id})`;
  await sql`delete from office_backups where kind = 'manual' and id not in (select id from office_backups where kind = 'manual' order by created_at desc limit 10)`;
  return payload;
});

export const restoreSchoolBackup = createServerFn({ method: "POST" })
  .validator((input: { payload: string; confirm: string; compression?: "gzip-base64" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can restore a backup.");
    if (data.confirm !== "RESTORE") throw new Error("Type RESTORE to confirm this operation.");
    if (typeof data.payload !== "string" || !data.payload) throw new Error("Backup file is empty.");
    let jsonPayload = data.payload;
    if (data.compression === "gzip-base64") {
      if (data.payload.length > MAX_GZIPPED_BACKUP_BASE64_CHARS || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.payload)) {
        throw new Error("Compressed backup is too large or is not valid base64.");
      }
      const compressed = Buffer.from(data.payload, "base64");
      if (compressed.byteLength > MAX_GZIPPED_BACKUP_BYTES || compressed.toString("base64") !== data.payload) {
        throw new Error("Compressed backup exceeds the 2.8 MB web-restore limit or is not valid base64.");
      }
      try {
        jsonPayload = gunzipSync(compressed, { maxOutputLength: MAX_EXPANDED_BACKUP_JSON_BYTES }).toString("utf8");
      } catch {
        throw new Error("Compressed backup is invalid or expands beyond the 32 MB web-restore limit.");
      }
    } else {
      if (data.compression !== undefined) throw new Error("This backup compression format is not supported.");
      if (Buffer.byteLength(data.payload, "utf8") > MAX_WEB_BACKUP_JSON_BYTES) {
        throw new Error("JSON backup is larger than the 4 MB web-restore limit. Use its compressed .json.gz version or a database-level restore.");
      }
    }
    let parsed: any;
    try { parsed = JSON.parse(jsonPayload); } catch { throw new Error("The selected file is not valid JSON."); }
    if (parsed?.format !== "mukuyu-school-backup-v1" || !parsed.tables || !Array.isArray(parsed.tables.learners) || !Array.isArray(parsed.tables.marks)) throw new Error("This is not a supported Mukuyu School Portal backup.");
    const t = parsed.tables as Record<string, any[]>;
    const backupLearners = t.learners as Array<Record<string, unknown>>;
    const admissionSet = new Set<string>();
    for (const learner of backupLearners) {
      const admission = String(learner.admission_number ?? "").trim().toUpperCase();
      if (admission && admissionSet.has(admission)) throw new Error(`Backup contains duplicate admission number ${admission}. Fix the file before restoring.`);
      if (admission) admissionSet.add(admission);
    }
    for (const mark of t.marks as Array<Record<string, unknown>>) {
      const score = Number(mark.score);
      if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error("Backup contains a score outside 0–100. No records were restored.");
    }
    const sql = await getSql();
    for (const learner of backupLearners) {
      const admission = String(learner.admission_number ?? "").trim().toUpperCase();
      if (!admission) continue;
      const conflict = await sql`select id from learners where upper(admission_number) = ${admission} and id <> ${String(learner.id)}`;
      if (conflict[0]) throw new Error(`Admission number ${admission} is already assigned to a different learner in this database. No records were restored.`);
    }
    const safety = await buildSchoolBackupPayload(sql, me.email);
    await sql`insert into office_backups (id, kind, note, payload, created_by) values (${newId("bak")}, 'pre-restore', 'Automatic safety snapshot taken before merge restore', ${encodeBackupForStorage(safety)}, ${me.id})`;
    await sql`delete from office_backups where kind = 'pre-restore' and id not in (select id from office_backups where kind = 'pre-restore' order by created_at desc limit 10)`;
    const restored = { years: 0, terms: 0, grades: 0, streams: 0, subjects: 0, exams: 0, learners: 0, marks: 0, assignments: 0, timetablePeriods: 0, timetableEntries: 0, timetableRooms: 0, timetableAvailability: 0, timetableRequirements: 0, teacherContracts: 0, timetableVersions: 0 };
    const text = (row: any, key: string, fallback = "") => row?.[key] == null ? fallback : String(row[key]);
    const num = (row: any, key: string, fallback = 0) => Number.isFinite(Number(row?.[key])) ? Number(row[key]) : fallback;
    const bool = (row: any, key: string, fallback = false) => row?.[key] == null ? fallback : Boolean(row[key]);

    for (const row of t.academic_years ?? []) { await sql`insert into academic_years (id, name, sort) values (${text(row,"id")}, ${text(row,"name")}, ${num(row,"sort")}) on conflict (id) do update set name = excluded.name, sort = excluded.sort`; restored.years++; }
    for (const row of t.terms ?? []) { await sql`insert into terms (id, name, sort) values (${text(row,"id")}, ${text(row,"name")}, ${num(row,"sort")}) on conflict (id) do update set name = excluded.name, sort = excluded.sort`; restored.terms++; }
    for (const row of t.grades ?? []) { await sql`insert into grades (id, name, level, report_title) values (${text(row,"id")}, ${text(row,"name")}, ${num(row,"level")}, ${text(row,"report_title")}) on conflict (id) do update set name = excluded.name, level = excluded.level, report_title = excluded.report_title`; restored.grades++; }
    for (const row of t.streams ?? []) { await sql`insert into streams (id, grade_id, name, class_teacher_label, sort) values (${text(row,"id")}, ${text(row,"grade_id")}, ${text(row,"name")}, ${text(row,"class_teacher_label")}, ${num(row,"sort")}) on conflict (id) do update set grade_id = excluded.grade_id, name = excluded.name, class_teacher_label = excluded.class_teacher_label, sort = excluded.sort`; restored.streams++; }
    for (const row of t.subjects ?? []) { await sql`insert into subjects (id, name, short_name, sort) values (${text(row,"id")}, ${text(row,"name")}, ${text(row,"short_name")}, ${num(row,"sort")}) on conflict (id) do update set name = excluded.name, short_name = excluded.short_name, sort = excluded.sort`; restored.subjects++; }
    for (const row of t.exams ?? []) { await sql`insert into exams (id, name, code, sort) values (${text(row,"id")}, ${text(row,"name")}, ${text(row,"code")}, ${num(row,"sort")}) on conflict (id) do update set name = excluded.name, code = excluded.code, sort = excluded.sort`; restored.exams++; }
    for (const row of t.grading_bands ?? []) { await sql`insert into grading_bands (min_score, code, points, subject_remark, head_remark, class_remark) values (${num(row,"min_score")}, ${text(row,"code")}, ${num(row,"points")}, ${text(row,"subject_remark")}, ${text(row,"head_remark")}, ${text(row,"class_remark")}) on conflict (min_score) do update set code = excluded.code, points = excluded.points, subject_remark = excluded.subject_remark, head_remark = excluded.head_remark, class_remark = excluded.class_remark`; }
    const profile = (t.school_profile ?? [])[0];
    if (profile) await sql`update school_profile set name=${text(profile,"name")}, po_box=${text(profile,"po_box")}, mission=${text(profile,"mission")}, vision=${text(profile,"vision")}, motto=${text(profile,"motto")}, head_teacher=${text(profile,"head_teacher")}, dos=${text(profile,"dos")}, location=${text(profile,"location")}, contact=${text(profile,"contact")}, email=${text(profile,"email")}, academic_year=${text(profile,"academic_year")}, term_name=${text(profile,"term_name")}, report_title=${text(profile,"report_title")}, closing_date=${text(profile,"closing_date")}, resumption_date=${text(profile,"resumption_date")}, cat_note=${text(profile,"cat_note")}, requirements=${text(profile,"requirements")}, greeting=${text(profile,"greeting")}, home_note=${text(profile,"home_note")}, public_base_url=${text(profile,"public_base_url")}, logo_data=${text(profile,"logo_data")}, active_year_id=${text(profile,"active_year_id")}, active_term_id=${text(profile,"active_term_id")}, show_qr=${bool(profile,"show_qr",true)}, show_chart=${bool(profile,"show_chart",true)}, show_remarks=${bool(profile,"show_remarks",true)}, show_positions=${bool(profile,"show_positions",true)}, report_exam_count=${num(profile,"report_exam_count",2)}, show_teacher_initials=${bool(profile,"show_teacher_initials")}, show_subject_teacher_initials=${bool(profile,"show_subject_teacher_initials")}, show_subject_rank=${bool(profile,"show_subject_rank")}, show_subject_spotlight=${bool(profile,"show_subject_spotlight")}, show_previous_term=${bool(profile,"show_previous_term")}, show_attendance=${bool(profile,"show_attendance")}, show_custom_remarks=${bool(profile,"show_custom_remarks")}, color_t1=${text(profile,"color_t1","#1d4e89")}, color_t2=${text(profile,"color_t2","#9a7430")}, color_t3=${text(profile,"color_t3","#1f7a4d")}, report_marks_color=${text(profile,"report_marks_color","#1d4ed8")}, report_total_marks_color=${text(profile,"report_total_marks_color","#0e7490")}, report_points_color=${text(profile,"report_points_color","#7e22ce")}, report_levels_color=${text(profile,"report_levels_color","#b45309")}, report_position_color=${text(profile,"report_position_color","#0e2a4a")}, whatsapp_group_enabled=${bool(profile,"whatsapp_group_enabled")}, whatsapp_group_url=${text(profile,"whatsapp_group_url")}, whatsapp_group_label=${text(profile,"whatsapp_group_label")} where id=1`;
    if (profile) {
      let rawColors: unknown = profile.report_level_colors ?? {};
      if (typeof rawColors === "string") { try { rawColors = JSON.parse(rawColors); } catch { rawColors = {}; } }
      const levelColors = rawColors && typeof rawColors === "object" && !Array.isArray(rawColors)
        ? Object.fromEntries(Object.entries(rawColors as Record<string, unknown>).filter(([code, color]) => /^[A-Z0-9_-]{1,12}$/i.test(code) && typeof color === "string" && /^#[\da-f]{6}$/i.test(color)).slice(0, 100))
        : {};
      await sql`update school_profile set report_level_colors=${JSON.stringify(levelColors)}::jsonb, report_primary_domain=${normalizeReportDomain(profile.report_primary_domain, DEFAULT_REPORT_PRIMARY_DOMAIN)}, report_backup_domain=${normalizeReportDomain(profile.report_backup_domain, DEFAULT_REPORT_BACKUP_DOMAIN)}, show_report_links_on_card=${bool(profile,"show_report_links_on_card",true)} where id=1`;
      const catPositionColor = /^#[\da-f]{6}$/i.test(text(profile, "report_cat_position_color")) ? text(profile, "report_cat_position_color").toLowerCase() : "#0e2a4a";
      const catPositionLineStyle = ["solid", "double", "dashed", "dotted"].includes(text(profile, "cat_position_line_style", "solid")) ? text(profile, "cat_position_line_style", "solid") : "solid";
      await sql`update school_profile set report_cat_position_color=${catPositionColor}, underline_cat_positions=${bool(profile,"underline_cat_positions",true)}, cat_position_line_style=${catPositionLineStyle}, show_report_primary_link=${bool(profile,"show_report_primary_link",true)}, show_report_backup_link=${bool(profile,"show_report_backup_link",true)} where id=1`;
    }
    const welcome = (t.welcome_page ?? [])[0];
    if (welcome) await sql`update welcome_page set title=${text(welcome,"title","Mukuyu Junior School")}, subtitle=${text(welcome,"subtitle","Learner Progress Portal")}, announcement=${text(welcome,"announcement")}, contact=${text(welcome,"contact")}, show_logo=${bool(welcome,"show_logo",true)}, logo_data=${text(welcome,"logo_data")}, background_start=${text(welcome,"background_start","#0e2a4a")}, background_end=${text(welcome,"background_end","#245b82")}, title_size=${num(welcome,"title_size",48)}, animated=${bool(welcome,"animated",true)}, music_enabled=${bool(welcome,"music_enabled")}, music_url=${text(welcome,"music_url")}, highlights=${text(welcome,"highlights")}, certification=${text(welcome,"certification","© 2026 Certified")}, footer_text=${text(welcome,"footer_text")}, appearance_json=${text(welcome,"appearance_json","{}")}, font_family=${text(welcome,"font_family","serif")}, animation_style=${text(welcome,"animation_style","aurora")}, splash_duration_seconds=${Math.max(5,Math.min(30,Math.round(num(welcome,"splash_duration_seconds",10))))} where id=1`;
    if (welcome) await sql`update welcome_page set pwa_install_prompt_enabled=${bool(welcome,"pwa_install_prompt_enabled",true)} where id=1`;
    for (const row of t.timetable_rooms ?? []) { await sql`insert into timetable_rooms (id, name, capacity, room_type, features, active) values (${text(row,"id")}, ${text(row,"name")}, ${num(row,"capacity")}, ${text(row,"room_type")}, ${text(row,"features")}, ${bool(row,"active",true)}) on conflict (id) do update set name=excluded.name, capacity=excluded.capacity, room_type=excluded.room_type, features=excluded.features, active=excluded.active`; restored.timetableRooms++; }
    for (const row of t.learners ?? []) {
      const admission = text(row, "admission_number").trim() || await freshAdmissionNumber(sql);
      const cohort = text(row, "cohort_year", String(new Date().getFullYear()));
      await sql`insert into learners (id, roll, full_name, gender, grade_id, stream_id, status, public_code, admission_number, cohort_year) values (${text(row,"id")}, ${num(row,"roll")}, ${text(row,"full_name")}, ${text(row,"gender")}, ${text(row,"grade_id")}, ${text(row,"stream_id")}, ${text(row,"status","active")}, ${text(row,"public_code")}, ${admission}, ${cohort}) on conflict (id) do update set roll=excluded.roll, full_name=excluded.full_name, gender=excluded.gender, grade_id=excluded.grade_id, stream_id=excluded.stream_id, status=excluded.status, public_code=excluded.public_code, admission_number=excluded.admission_number, cohort_year=excluded.cohort_year`;
      restored.learners++;
    }
    for (const row of t.term_dates ?? []) await sql`insert into term_dates (year_id, term_id, closing_date, opening_date, report_title, requirements, cat_note, greeting) values (${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"closing_date")}, ${text(row,"opening_date")}, ${text(row,"report_title")}, ${text(row,"requirements")}, ${text(row,"cat_note")}, ${text(row,"greeting")}) on conflict (year_id, term_id) do update set closing_date=excluded.closing_date, opening_date=excluded.opening_date, report_title=excluded.report_title, requirements=excluded.requirements, cat_note=excluded.cat_note, greeting=excluded.greeting`;
    for (const row of t.term_assessments ?? []) await sql`insert into term_assessments (id, year_id, term_id, exam_id, active) values (${text(row,"id",newId("tas"))}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"exam_id")}, ${bool(row,"active",true)}) on conflict (year_id, term_id, exam_id) do update set active=excluded.active`;
    for (const row of t.timetable_periods ?? []) {
      await sql`insert into timetable_periods (id, year_id, term_id, label, start_time, end_time, sort, is_break) values (${text(row,"id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"label")}, ${text(row,"start_time")}, ${text(row,"end_time")}, ${num(row,"sort",1)}, ${bool(row,"is_break")}) on conflict (id) do update set year_id=excluded.year_id, term_id=excluded.term_id, label=excluded.label, start_time=excluded.start_time, end_time=excluded.end_time, sort=excluded.sort, is_break=excluded.is_break`;
      restored.timetablePeriods++;
    }
    for (const row of t.timetable_entries ?? []) {
      const period = await sql`select id from timetable_periods where id = ${text(row,"period_id")}`;
      const teacher = await sql`select id from users where id = ${text(row,"teacher_user_id")} and active = true`;
      if (!period[0] || !teacher[0]) continue;
      await sql`insert into timetable_entries (id, year_id, term_id, day_of_week, period_id, grade_id, stream_id, subject_id, teacher_user_id, room, notes, block_length, locked, created_by, created_at, updated_at) values (${text(row,"id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${num(row,"day_of_week",1)}, ${text(row,"period_id")}, ${text(row,"grade_id")}, ${row.stream_id ?? null}, ${text(row,"subject_id")}, ${text(row,"teacher_user_id")}, ${text(row,"room")}, ${text(row,"notes")}, ${Math.max(1, Math.min(3, num(row,"block_length",1)))}, ${bool(row,"locked")}, ${text(row,"created_by",me.id)}, ${text(row,"created_at",new Date().toISOString())}, ${text(row,"updated_at",new Date().toISOString())}) on conflict (id) do update set year_id=excluded.year_id, term_id=excluded.term_id, day_of_week=excluded.day_of_week, period_id=excluded.period_id, grade_id=excluded.grade_id, stream_id=excluded.stream_id, subject_id=excluded.subject_id, teacher_user_id=excluded.teacher_user_id, room=excluded.room, notes=excluded.notes, block_length=excluded.block_length, locked=excluded.locked, updated_at=excluded.updated_at`;
      restored.timetableEntries++;
    }
    for (const row of t.timetable_availability ?? []) {
      const period = await sql`select id from timetable_periods where id = ${text(row,"period_id")}`;
      if (!period[0]) continue;
      await sql`insert into timetable_availability (id, year_id, term_id, entity_type, entity_id, day_of_week, period_id, available, level, note) values (${text(row,"id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"entity_type")}, ${text(row,"entity_id")}, ${num(row,"day_of_week",1)}, ${text(row,"period_id")}, ${bool(row,"available")}, ${text(row,"level","off")}, ${text(row,"note")}) on conflict (year_id, term_id, entity_type, entity_id, day_of_week, period_id) do update set available=excluded.available, level=excluded.level, note=excluded.note`;
      restored.timetableAvailability++;
    }
    for (const row of t.timetable_requirements ?? []) {
      const teacher = await sql`select id from users where id = ${text(row,"teacher_user_id")} and active = true`;
      if (!teacher[0]) continue;
      await sql`insert into timetable_requirements (id, year_id, term_id, grade_id, stream_id, subject_id, teacher_user_id, lessons_per_week, block_length, preferred_room, distribution, preferred_double_day, timing_preference) values (${text(row,"id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"grade_id")}, ${row.stream_id ?? null}, ${text(row,"subject_id")}, ${text(row,"teacher_user_id")}, ${num(row,"lessons_per_week",1)}, ${Math.max(1, Math.min(3, num(row,"block_length",1)))}, ${text(row,"preferred_room")}, ${text(row,"distribution")}, ${row.preferred_double_day == null ? null : num(row,"preferred_double_day")}, ${text(row,"timing_preference","none")}) on conflict (id) do update set grade_id=excluded.grade_id, stream_id=excluded.stream_id, subject_id=excluded.subject_id, teacher_user_id=excluded.teacher_user_id, lessons_per_week=excluded.lessons_per_week, block_length=excluded.block_length, preferred_room=excluded.preferred_room, distribution=excluded.distribution, preferred_double_day=excluded.preferred_double_day, timing_preference=excluded.timing_preference`;
      restored.timetableRequirements++;
    }
    for (const row of t.teacher_contracts ?? []) {
      const teacher = await sql`select id from users where id = ${text(row,"teacher_user_id")} and active = true`;
      if (!teacher[0]) continue;
      await sql`insert into teacher_contracts (id, year_id, term_id, teacher_user_id, min_per_day, max_per_day, max_per_week, max_consecutive, max_days, max_windows, min_rest_periods) values (${text(row,"id",`tc_${text(row,"teacher_user_id")}_${text(row,"year_id")}_${text(row,"term_id")}`)}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"teacher_user_id")}, ${num(row,"min_per_day",0)}, ${num(row,"max_per_day",6)}, ${num(row,"max_per_week",30)}, ${num(row,"max_consecutive",4)}, ${num(row,"max_days",5)}, ${num(row,"max_windows",3)}, ${num(row,"min_rest_periods",0)}) on conflict (year_id, term_id, teacher_user_id) do update set min_per_day=excluded.min_per_day, max_per_day=excluded.max_per_day, max_per_week=excluded.max_per_week, max_consecutive=excluded.max_consecutive, max_days=excluded.max_days, max_windows=excluded.max_windows, min_rest_periods=excluded.min_rest_periods`;
      restored.teacherContracts++;
    }
    for (const row of t.timetable_state ?? []) await sql`insert into timetable_state (year_id, term_id, published, effective_from, published_at, updated_at) values (${text(row,"year_id")}, ${text(row,"term_id")}, ${bool(row,"published")}, ${row.effective_from ?? null}, ${row.published_at ?? null}, ${text(row,"updated_at",new Date().toISOString())}) on conflict (year_id, term_id) do update set published=excluded.published, effective_from=excluded.effective_from, published_at=excluded.published_at, updated_at=now()`;
    for (const row of t.timetable_versions ?? []) {
      const creator = await sql`select id from users where id = ${text(row,"created_by")}`;
      await sql`insert into timetable_versions (id, year_id, term_id, label, payload_json, created_by, created_at) values (${text(row,"id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"label")}, ${text(row,"payload_json","{}")}, ${creator[0] ? text(row,"created_by") : null}, ${text(row,"created_at",new Date().toISOString())}) on conflict (id) do update set label=excluded.label, payload_json=excluded.payload_json, created_at=excluded.created_at`;
      restored.timetableVersions++;
    }
    for (const row of t.assignments ?? []) {
      const user = await sql`select id from users where id = ${text(row,"user_id")}`;
      if (!user[0]) continue;
      await sql`insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id) values (${text(row,"id")}, ${text(row,"user_id")}, ${text(row,"kind")}, ${row.grade_id ?? null}, ${row.stream_id ?? null}, ${row.subject_id ?? null}) on conflict (id) do update set user_id=excluded.user_id, kind=excluded.kind, grade_id=excluded.grade_id, stream_id=excluded.stream_id, subject_id=excluded.subject_id`;
      restored.assignments++;
    }
    for (const row of t.marks ?? []) {
      const learnerPlace = await sql<{ grade_id: string; stream_id: string }>`select grade_id, stream_id from learners where id = ${text(row,"learner_id")}`;
      if (!learnerPlace[0]) continue;
      const gradeSnapshot = text(row, "grade_id", learnerPlace[0].grade_id) || learnerPlace[0].grade_id;
      const streamSnapshot = text(row, "stream_id", learnerPlace[0].stream_id) || learnerPlace[0].stream_id;
      await sql`insert into marks (learner_id, subject_id, exam_id, year_id, term_id, grade_id, stream_id, score, status, updated_by, updated_at) values (${text(row,"learner_id")}, ${text(row,"subject_id")}, ${text(row,"exam_id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${gradeSnapshot}, ${streamSnapshot}, ${num(row,"score")}, ${text(row,"status","recorded")}, ${text(row,"updated_by",me.id)}, ${text(row,"updated_at",new Date().toISOString())}) on conflict (learner_id, subject_id, exam_id, year_id, term_id) do update set score=excluded.score, grade_id=excluded.grade_id, stream_id=excluded.stream_id, status=excluded.status, updated_by=excluded.updated_by, updated_at=excluded.updated_at`;
      restored.marks++;
    }
    for (const row of t.learner_term_notes ?? []) {
      const learner = await sql`select id from learners where id = ${text(row, "learner_id")}`;
      if (!learner[0]) continue;
      const present = row.days_present == null || row.days_present === "" ? null : num(row, "days_present");
      const expected = row.days_expected == null || row.days_expected === "" ? null : num(row, "days_expected");
      await sql`insert into learner_term_notes (learner_id, year_id, term_id, days_present, days_expected, conduct, comment) values (${text(row,"learner_id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${present}, ${expected}, ${text(row,"conduct")}, ${text(row,"comment")}) on conflict (learner_id, year_id, term_id) do update set days_present=excluded.days_present, days_expected=excluded.days_expected, conduct=excluded.conduct, comment=excluded.comment`;
    }
    for (const row of t.subject_remarks ?? []) {
      const learner = await sql`select id from learners where id = ${text(row, "learner_id")}`;
      if (!learner[0]) continue;
      await sql`insert into subject_remarks (learner_id, subject_id, year_id, term_id, remark) values (${text(row,"learner_id")}, ${text(row,"subject_id")}, ${text(row,"year_id")}, ${text(row,"term_id")}, ${text(row,"remark")}) on conflict (learner_id, subject_id, year_id, term_id) do update set remark=excluded.remark`;
    }
    for (const row of t.learner_move_history ?? []) await sql`insert into learner_move_history (id, learner_id, learner_name, from_grade_id, to_grade_id, from_stream_id, to_stream_id, moved_by, reason, moved_at) values (${text(row,"id")}, ${text(row,"learner_id")}, ${text(row,"learner_name")}, ${text(row,"from_grade_id")}, ${text(row,"to_grade_id")}, ${text(row,"from_stream_id")}, ${text(row,"to_stream_id")}, ${text(row,"moved_by",me.id)}, ${text(row,"reason","restored from backup")}, ${text(row,"moved_at",new Date().toISOString())}) on conflict (id) do nothing`;
    for (const row of t.parent_links ?? []) {
      const parent = await sql`select id from users where id = ${text(row,"parent_user_id")}`;
      const learner = await sql`select id from learners where id = ${text(row,"learner_id")}`;
      if (parent[0] && learner[0]) await sql`insert into parent_links (parent_user_id, learner_id) values (${text(row,"parent_user_id")}, ${text(row,"learner_id")}) on conflict do nothing`;
    }
    for (const row of t.daily_attendance ?? []) {
      const learner = await sql`select id from learners where id=${text(row,"learner_id")}`;
      if (!learner[0]) continue;
      const status = ["present","absent","late","excused"].includes(text(row,"status")) ? text(row,"status") : "present";
      await sql`insert into daily_attendance(id,learner_id,attendance_date,year_id,term_id,grade_id,stream_id,status,note,recorded_by,updated_at) values(${text(row,"id",newId("att"))},${text(row,"learner_id")},${text(row,"attendance_date")}::date,${text(row,"year_id")},${text(row,"term_id")},${text(row,"grade_id")},${text(row,"stream_id")},${status},${text(row,"note")},null,${text(row,"updated_at",new Date().toISOString())}) on conflict(learner_id,attendance_date) do update set year_id=excluded.year_id,term_id=excluded.term_id,grade_id=excluded.grade_id,stream_id=excluded.stream_id,status=excluded.status,note=excluded.note,updated_at=excluded.updated_at`;
    }
    for (const row of t.homework_tasks ?? []) await sql`insert into homework_tasks(id,title,instructions,subject_id,grade_id,stream_id,year_id,term_id,due_date,assigned_by,created_at) values(${text(row,"id")},${text(row,"title")},${text(row,"instructions")},${text(row,"subject_id")},${text(row,"grade_id")},${row.stream_id??null},${text(row,"year_id")},${text(row,"term_id")},${text(row,"due_date")}::date,null,${text(row,"created_at",new Date().toISOString())}) on conflict(id) do update set title=excluded.title,instructions=excluded.instructions,due_date=excluded.due_date`;
    for (const row of t.homework_progress ?? []) await sql`insert into homework_progress(task_id,learner_id,status,updated_by,updated_at) values(${text(row,"task_id")},${text(row,"learner_id")},${text(row,"status","pending")==="complete"?"complete":"pending"},null,${text(row,"updated_at",new Date().toISOString())}) on conflict(task_id,learner_id) do update set status=excluded.status,updated_at=excluded.updated_at`;
    for (const row of t.school_events ?? []) await sql`insert into school_events(id,title,event_date,audience,venue,details) values(${text(row,"id")},${text(row,"title")},${text(row,"event_date")}::date,${["all","parents","students","teachers","staff"].includes(text(row,"audience"))?text(row,"audience"):"all"},${text(row,"venue")},${text(row,"details")}) on conflict(id) do update set title=excluded.title,event_date=excluded.event_date,audience=excluded.audience,venue=excluded.venue,details=excluded.details`;
    for (const row of t.guardian_contacts ?? []) await sql`insert into guardian_contacts(id,learner_id,name,relationship,phone,email,preferred_channel,notes,updated_at) values(${text(row,"id")},${text(row,"learner_id")},${text(row,"name")},${text(row,"relationship")},${text(row,"phone")},${text(row,"email")},${["phone","email","in_person"].includes(text(row,"preferred_channel"))?text(row,"preferred_channel"):"phone"},${text(row,"notes")},${text(row,"updated_at",new Date().toISOString())}) on conflict(id) do update set name=excluded.name,relationship=excluded.relationship,phone=excluded.phone,email=excluded.email,preferred_channel=excluded.preferred_channel,notes=excluded.notes,updated_at=excluded.updated_at`;
    for (const row of t.guardian_contact_log ?? []) await sql`insert into guardian_contact_log(id,learner_id,contact_id,direction,method,summary,follow_up_date,created_at) values(${text(row,"id")},${text(row,"learner_id")},${row.contact_id??null},${text(row,"direction")==="incoming"?"incoming":"outgoing"},${text(row,"method","phone")},${text(row,"summary")},${row.follow_up_date??null},${text(row,"created_at",new Date().toISOString())}) on conflict(id) do nothing`;
    for (const row of t.parent_meeting_requests ?? []) {
      const parent = await sql`select id from users where id=${text(row,"parent_user_id")}`;
      if (parent[0]) await sql`insert into parent_meeting_requests(id,learner_id,parent_user_id,topic,preferred_method,preferred_date,status,staff_response,created_at,updated_at) values(${text(row,"id")},${text(row,"learner_id")},${text(row,"parent_user_id")},${text(row,"topic")},${["phone","email","in_person"].includes(text(row,"preferred_method"))?text(row,"preferred_method"):"phone"},${row.preferred_date??null},${["pending","accepted","declined","follow_up"].includes(text(row,"status"))?text(row,"status"):"pending"},${text(row,"staff_response")},${text(row,"created_at",new Date().toISOString())},${text(row,"updated_at",new Date().toISOString())}) on conflict(id) do update set status=excluded.status,staff_response=excluded.staff_response,updated_at=excluded.updated_at`;
    }
    for (const row of t.staff_absence_requests ?? []) {
      const requester = await sql`select id from users where id=${text(row,"requester_id")}`;
      if (requester[0]) await sql`insert into staff_absence_requests(id,requester_id,start_date,end_date,category,note,status,review_note,created_at,updated_at) values(${text(row,"id")},${text(row,"requester_id")},${text(row,"start_date")}::date,${text(row,"end_date")}::date,${text(row,"category")},${text(row,"note")},${["pending","approved","declined","withdrawn"].includes(text(row,"status"))?text(row,"status"):"pending"},${text(row,"review_note")},${text(row,"created_at",new Date().toISOString())},${text(row,"updated_at",new Date().toISOString())}) on conflict(id) do update set start_date=excluded.start_date,end_date=excluded.end_date,category=excluded.category,note=excluded.note,status=excluded.status,review_note=excluded.review_note,updated_at=excluded.updated_at`;
    }
    for (const row of t.learner_support_events ?? []) await sql`insert into learner_support_events(id,learner_id,event_date,category,summary,due_date,status,outcome,updated_at) values(${text(row,"id")},${text(row,"learner_id")},${text(row,"event_date")}::date,${text(row,"category")},${text(row,"summary")},${row.due_date??null},${["open","in_progress","closed"].includes(text(row,"status"))?text(row,"status"):"open"},${text(row,"outcome")},${text(row,"updated_at",new Date().toISOString())}) on conflict(id) do update set category=excluded.category,summary=excluded.summary,due_date=excluded.due_date,status=excluded.status,outcome=excluded.outcome,updated_at=excluded.updated_at`;
    for (const row of t.learner_emergency_profiles ?? []) await sql`insert into learner_emergency_profiles(learner_id,contact_name,relationship,phone,critical_note,updated_at) values(${text(row,"learner_id")},${text(row,"contact_name")},${text(row,"relationship")},${text(row,"phone")},${text(row,"critical_note")},${text(row,"updated_at",new Date().toISOString())}) on conflict(learner_id) do update set contact_name=excluded.contact_name,relationship=excluded.relationship,phone=excluded.phone,critical_note=excluded.critical_note,updated_at=excluded.updated_at`;
    // S6/design §2.7: merge-restore rewrites rows outside per-row capture, so
    // advance the sync epoch and force enrolled devices to re-bootstrap.
    // No-op while the native-sync flags are off.
    await withSyncCapture(sql, async (tx, capture) => {
      await bumpSyncEpochAfterRestore(tx, capture, me);
    });
    return { ok: true, restored, note: "Restore merged backed-up records into the database. Newer records not present in the file were not deleted. User accounts/passwords and the live admin audit trail were not replaced; existing accounts remain unchanged." };
  });

export const listBackupSnapshots = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can download restore safety snapshots.");
  const sql = await getSql();
  const rows = await sql<{ id: string; kind: string; note: string; payload: string; createdAt: string }>`select id, kind, note, payload, created_at as "createdAt" from office_backups where kind in ('pre-restore', 'scheduled') order by case when kind = 'pre-restore' then 0 else 1 end, created_at desc limit 5`;
  return rows.map((row) => ({ ...row, payload: decodeBackupFromStorage(row.payload) }));
});

export const getPublicReport = createServerFn({ method: "GET" })
  .validator((input: { code: string; yearId?: string; termId?: string; termIds?: string[]; examKeys?: string[]; showTermNames?: boolean }) => input)
  .handler(async ({ data }) => {
    const code = normalizeReportCode(data.code);
    if (!code) return null;
    const sql = await getSql();
    const roleAccess = await readRoleAccess(sql);
    if (!canActorAccess(roleAccess, "qr_guest", "reports", "view")) return { status: "disabled" as const };
    const learnerRows = await sql<Learner>`
      select id, roll, full_name as "fullName", gender, grade_id as "gradeId", stream_id as "streamId", status, public_code as "publicCode", admission_number as "admissionNumber", cohort_year as "cohortYear"
      from learners where status = 'active' and public_code = ${code}
      limit 2`;
    const learner = resolveReportCode(learnerRows, code);
    if (!learner) return null;
    const profileRows = await sql<{
      name: string; poBox: string; mission: string; vision: string; motto: string; headTeacher: string; dos: string;
      location: string; contact: string; email: string; academicYear: string; termName: string; reportTitle: string;
      closingDate: string; resumptionDate: string; catNote: string; requirements: string; greeting: string; homeNote: string;
      publicBaseUrl: string; logoData: string; activeYearId: string; activeTermId: string;
      showQr: boolean; showChart: boolean; showRemarks: boolean; showPositions: boolean;
      reportExamCount: number; showTeacherInitials: boolean;
      showSubjectTeacherInitials: boolean; showSubjectRank: boolean; showSubjectSpotlight: boolean;
      showMarkLevels: boolean; showMarkPoints: boolean;
      showPreviousTerm: boolean; showAttendance: boolean; showCustomRemarks: boolean;
      term1Color: string; term2Color: string; term3Color: string; whatsappGroupEnabled: boolean; whatsappGroupUrl: string; whatsappGroupLabel: string;
      reportMarksColor: string; reportTotalMarksColor: string; reportPointsColor: string; reportLevelsColor: string; reportPositionColor: string;
      reportLevelColors: Record<string, string>; reportPrimaryDomain: string; reportBackupDomain: string; showReportLinksOnCard: boolean;
      reportCatPositionColor: string; underlineCatPositions: boolean; catPositionLineStyle: "solid" | "double" | "dashed" | "dotted";
      showReportPrimaryLink: boolean; showReportBackupLink: boolean;
    }>`
      select name, po_box as "poBox", mission, vision, motto, head_teacher as "headTeacher", dos,
        location, contact, email, academic_year as "academicYear", term_name as "termName",
        report_title as "reportTitle", closing_date as "closingDate", resumption_date as "resumptionDate",
        cat_note as "catNote", requirements, greeting, home_note as "homeNote",
        public_base_url as "publicBaseUrl", logo_data as "logoData",
        active_year_id as "activeYearId", active_term_id as "activeTermId",
        show_qr as "showQr", show_chart as "showChart", show_remarks as "showRemarks", show_positions as "showPositions",
        report_exam_count as "reportExamCount", show_teacher_initials as "showTeacherInitials",
      show_subject_teacher_initials as "showSubjectTeacherInitials", show_subject_rank as "showSubjectRank",
      show_mark_levels as "showMarkLevels", show_mark_points as "showMarkPoints",
      show_subject_spotlight as "showSubjectSpotlight", show_previous_term as "showPreviousTerm",
      show_attendance as "showAttendance", show_custom_remarks as "showCustomRemarks",
        color_t1 as "term1Color", color_t2 as "term2Color", color_t3 as "term3Color",
        report_marks_color as "reportMarksColor", report_total_marks_color as "reportTotalMarksColor",
        report_points_color as "reportPointsColor",
        report_levels_color as "reportLevelsColor", report_position_color as "reportPositionColor",
        report_cat_position_color as "reportCatPositionColor", underline_cat_positions as "underlineCatPositions",
        cat_position_line_style as "catPositionLineStyle",
        report_level_colors as "reportLevelColors", report_primary_domain as "reportPrimaryDomain",
        report_backup_domain as "reportBackupDomain", show_report_links_on_card as "showReportLinksOnCard",
        show_report_primary_link as "showReportPrimaryLink", show_report_backup_link as "showReportBackupLink",
        whatsapp_group_enabled as "whatsappGroupEnabled", whatsapp_group_url as "whatsappGroupUrl", whatsapp_group_label as "whatsappGroupLabel"
      from school_profile where id = 1`;
    const profile = profileRows[0];
    if (!profile) return null;
    const selectedYearId = data.yearId && (await sql<{ id: string }>`select id from academic_years where id = ${data.yearId}`)[0] ? data.yearId : profile.activeYearId;
    const selectedTermId = data.termId && (await sql<{ id: string }>`select id from terms where id = ${data.termId}`)[0] ? data.termId : profile.activeTermId;
    const selectedYear = await sql<{ name: string }>`select name from academic_years where id = ${selectedYearId}`;
    const selectedTerm = await sql<{ name: string }>`select name from terms where id = ${selectedTermId}`;
    const [years, terms, allExamsForOptions, termAssessments] = await Promise.all([
      sql<{ id: string; name: string; sort: number }>`select id, name, sort from academic_years order by sort`,
      sql<{ id: string; name: string; sort: number }>`select id, name, sort from terms order by sort`,
      sql<Exam>`select id, name, code, sort from exams order by sort`,
      sql<TermAssessment>`select year_id as "yearId", term_id as "termId", exam_id as "examId", active from term_assessments`,
    ]);
    const combinedMode = Boolean(data.termIds || data.examKeys);
    if (combinedMode && (!data.termIds || !data.examKeys)) throw new Error("Choose both terms and exams for a combined report.");
    const selectedTermNames = combinedMode
      ? terms.filter((term) => data.termIds?.includes(term.id)).map((term) => term.name)
      : [selectedTerm[0]?.name ?? profile.termName];
    const latestSelectedTerm = combinedMode
      ? terms.filter((term) => data.termIds?.includes(term.id)).at(-1)
      : undefined;
    profile.activeYearId = selectedYearId;
    profile.activeTermId = latestSelectedTerm?.id ?? selectedTermId;
    profile.academicYear = selectedYear[0]?.name ?? profile.academicYear;
    profile.termName = combinedMode
      ? data.showTermNames === false ? "ACADEMIC YEAR" : selectedTermNames.join(", ")
      : selectedTerm[0]?.name ?? profile.termName;
    const reportCalendar = combinedMode ? [] : await sql<{ closingDate: string; openingDate: string; reportTitle: string; catNote: string; requirements: string; greeting: string }>`select closing_date as "closingDate", opening_date as "openingDate", report_title as "reportTitle", cat_note as "catNote", requirements, greeting from term_dates where year_id = ${selectedYearId} and term_id = ${selectedTermId}`;
    profile.catNote = combinedMode ? "" : reportCalendar[0]?.catNote ?? "";
    profile.requirements = combinedMode ? "" : reportCalendar[0]?.requirements ?? "";
    profile.greeting = combinedMode ? "" : reportCalendar[0]?.greeting ?? "";
    let reportGradeId = learner.gradeId;
    let reportStreamId = learner.streamId;
    let reportSubjects: Subject[];
    let reportExams: Exam[];
    let reportBands: Band[] = [];
    let reportStreams: Stream[];
    let row: Decorated | undefined;
    let placed: Learner;
    if (combinedMode) {
      const combined = await combinedReportForLearners(sql, selectedYearId, data.termIds!, data.examKeys!, [learner.id], data.showTermNames !== false);
      row = combined.rows[0];
      if (!row) return null;
      reportGradeId = row.learner.gradeId;
      reportStreamId = row.learner.streamId;
      reportSubjects = combined.subjects;
      reportExams = combined.exams;
      reportStreams = combined.streams;
      placed = row.learner;
    } else {
      const placement = await sql<{ grade_id: string; stream_id: string }>`select grade_id, stream_id from marks where learner_id = ${learner.id} and year_id = ${selectedYearId} and term_id = ${selectedTermId} order by updated_at desc limit 1`;
      reportGradeId = placement[0]?.grade_id ?? learner.gradeId;
      reportStreamId = placement[0]?.stream_id ?? learner.streamId;
      const book = await reportForGrade(sql, reportGradeId, selectedYearId, selectedTermId, [learner.id]);
      row = book.rows[0];
      if (!row) return null;
      reportSubjects = book.subjects;
      reportExams = book.exams;
      reportBands = book.bands;
      reportStreams = book.streams;
      placed = { ...learner, gradeId: reportGradeId, streamId: reportStreamId };
    }
    if (!reportBands.length) reportBands = await sql<Band>`select min_score as "minScore", code, points, subject_remark as "subjectRemark", head_remark as "headRemark", class_remark as "classRemark" from grading_bands order by min_score desc`;
    const grades = await sql<{ id: string; name: string; level: number; reportTitle: string }>`
      select id, name, level, report_title as "reportTitle" from grades where id = ${reportGradeId}`;
    if (!row || !grades[0]) return null;
    const stream = reportStreams.find((item) => item.id === reportStreamId);
    const slots = await sql<SubjectTeacherSlot>`
      select a.subject_id as "subjectId", a.grade_id as "gradeId", a.stream_id as "streamId", u.initials
      from assignments a join users u on u.id = a.user_id
      where a.kind in ('subject_teacher', 'hod') and u.active = true and coalesce(trim(u.initials), '') <> ''`;
    const initials: Record<string, string> = {};
    for (const subject of reportSubjects) {
      const value = initialsForSubject(slots, placed, subject.id);
      if (value) initials[subject.id] = value;
    }
    let notes: TermNote[] = [];
    const customRemarks: Record<string, string> = {};
    if (!combinedMode) {
      notes = await sql<TermNote>`
        select learner_id as "learnerId", year_id as "yearId", term_id as "termId",
          days_present as "daysPresent", days_expected as "daysExpected", conduct, comment
        from learner_term_notes where learner_id = ${learner.id} and year_id = ${selectedYearId} and term_id = ${selectedTermId}`;
      const remarkRows = await sql<{ subjectId: string; remark: string }>`
        select subject_id as "subjectId", remark from subject_remarks
        where learner_id = ${learner.id} and year_id = ${selectedYearId} and term_id = ${selectedTermId}`;
      for (const item of remarkRows) if (item.remark.trim()) customRemarks[item.subjectId] = item.remark.trim();
    }
    const prev = previousPeriod(years, terms, selectedYearId, selectedTermId);
    let previousMean: number | null = null;
    if (prev && !combinedMode) {
      const prevMarks = await sql<Mark>`
        select learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score,
          year_id as "yearId", term_id as "termId"
        from marks where learner_id = ${learner.id} and year_id = ${prev.yearId} and term_id = ${prev.termId}`;
      previousMean = meanForPeriod(placed, prevMarks, prev.yearId, prev.termId, reportSubjects, reportExams, reportBands);
    }
    const allGrades = await sql<Grade>`select id, name, level, report_title as "reportTitle" from grades order by level`;
    const allPlacements = await sql<Placement>`select learner_id as "learnerId", year_id as "yearId", grade_id as "gradeId", stream_id as "streamId" from learner_year_placements where learner_id = ${learner.id}`;
    const allLearnerMarks = await sql<Mark>`
      select learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score,
        year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId"
      from marks where learner_id = ${learner.id}`;
    const pathwayEstimate = calculatePathwayEstimate({ learnerId: learner.id, marks: allLearnerMarks, subjects: reportSubjects, grades: allGrades, placements: allPlacements });
    const extras: ReportExtras = { initials, previousMean, termNote: notes[0] ?? null, customRemarks, pathwayScores: null, pathwayEstimate };
    const pathway = combinedMode ? null : (await sql<PathwayScores>`
      select learner_id as "learnerId", year_id as "yearId", term_id as "termId",
        arts_sports::float8 as "artsSports", social_sciences::float8 as "socialSciences", stem::float8 as stem
      from learner_pathway_scores where learner_id = ${learner.id} and year_id = ${selectedYearId} and term_id = ${selectedTermId}`)[0];
    extras.pathwayScores = pathway ? { artsSports: pathway.artsSports, socialSciences: pathway.socialSciences, stem: pathway.stem } : null;
    const feedbackSettings = (await sql<{ recipientScope: "teacher" | "class_teacher" | "admin" | "super_admin"; allowTeacherSelection: boolean; autoreplyEnabled: boolean }>`select recipient_scope as "recipientScope", allow_teacher_selection as "allowTeacherSelection", autoreply_enabled as "autoreplyEnabled" from qr_feedback_settings where id=1`)[0] ?? { recipientScope: "class_teacher" as const, allowTeacherSelection: true, autoreplyEnabled: false };
    const feedbackTeachers = feedbackSettings.allowTeacherSelection ? await sql<{id:string;fullName:string;subjectName:string}>`select u.id,u.full_name as "fullName",string_agg(distinct case when a.kind='class_teacher' then 'Class teacher' when a.kind='subject_teacher' then coalesce(sb.name,'Subject') || ' teacher' when a.kind='hod' then 'Head of department' else 'Teacher' end, ', ' order by case when a.kind='class_teacher' then 'Class teacher' when a.kind='subject_teacher' then coalesce(sb.name,'Subject') || ' teacher' when a.kind='hod' then 'Head of department' else 'Teacher' end) as "subjectName" from assignments a join users u on u.id=a.user_id and u.active=true left join subjects sb on sb.id=a.subject_id where (a.grade_id is null or a.grade_id=${reportGradeId}) and (a.stream_id is null or a.stream_id=${reportStreamId}) and a.kind in ('class_teacher','subject_teacher','hod') group by u.id,u.full_name order by u.full_name` : [];
    return { profile, grade: grades[0], stream, subjects: reportSubjects, exams: reportExams, bands: reportBands, row, extras, calendar: reportCalendar[0] ?? null, reportPeriods: { years, terms, exams: allExamsForOptions, termAssessments }, feedbackSettings, feedbackTeachers };
  });

export const getParentReportOptions = createServerFn({ method: "GET" })
  .validator((input: { learnerId: string; yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "parent") throw new Error("Parent report options are available only to signed-in parent accounts.");
    const sql = await getSql();
    const roleAccess = await readRoleAccess(sql);
    if (!canActorAccess(roleAccess, me, "familyResults", "view")) throw new Error("Family results viewing is currently locked by the Super Admin.");
    const linked = await sql<{ id: string; gradeId: string; streamId: string }>`select l.id, l.grade_id as "gradeId", l.stream_id as "streamId" from learners l join parent_links p on p.learner_id = l.id where p.parent_user_id = ${me.id} and l.id = ${data.learnerId} and l.status = 'active'`;
    const learner = linked[0];
    if (!learner) throw new Error("This learner is not linked to your parent account.");
    const placement = await sql<{ gradeId: string; streamId: string }>`select grade_id as "gradeId", stream_id as "streamId" from marks where learner_id = ${learner.id} and year_id = ${data.yearId} and term_id = ${data.termId} order by updated_at desc limit 1`;
    const gradeId = placement[0]?.gradeId ?? learner.gradeId;
    const streamId = placement[0]?.streamId ?? learner.streamId;
    const feedbackSettings = (await sql<{ recipientScope: "teacher" | "class_teacher" | "admin" | "super_admin"; allowTeacherSelection: boolean; autoreplyEnabled: boolean }>`select recipient_scope as "recipientScope", allow_teacher_selection as "allowTeacherSelection", autoreply_enabled as "autoreplyEnabled" from qr_feedback_settings where id=1`)[0] ?? { recipientScope: "class_teacher" as const, allowTeacherSelection: true, autoreplyEnabled: false };
    const feedbackTeachers = feedbackSettings.allowTeacherSelection ? await sql<{ id: string; fullName: string; subjectName: string }>`select u.id, u.full_name as "fullName", string_agg(distinct case when a.kind='class_teacher' then 'Class teacher' when a.kind='subject_teacher' then coalesce(sb.name,'Subject') || ' teacher' when a.kind='hod' then 'Head of department' else 'Teacher' end, ', ' order by case when a.kind='class_teacher' then 'Class teacher' when a.kind='subject_teacher' then coalesce(sb.name,'Subject') || ' teacher' when a.kind='hod' then 'Head of department' else 'Teacher' end) as "subjectName" from assignments a join users u on u.id=a.user_id and u.active=true left join subjects sb on sb.id=a.subject_id where (a.grade_id is null or a.grade_id=${gradeId}) and (a.stream_id is null or a.stream_id=${streamId}) and a.kind in ('class_teacher','subject_teacher','hod') group by u.id,u.full_name order by u.full_name` : [];
    return { feedbackSettings, feedbackTeachers };
  });

export const deleteUser = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "staff")) throw new Error("You do not have staff-management access to remove accounts.");
    if (data.id === me.id) throw new Error("You cannot remove your own account.");
    const sql = await getSql();
    const rows = await sql<{ role: string; is_deputy: boolean }>`select role, is_deputy from users where id = ${data.id}`;
    const target = rows[0];
    if (!target) throw new Error("Account not found.");
    if (target.role === "super_admin") throw new Error("The super admin cannot be removed.");
    if (target.role === "admin" && !isTrueSuper(me)) throw new Error("Only the super admin can remove another admin.");
    if (target.role !== "teacher" && !isTrueSuper(me)) throw new Error("Admins can delete teacher accounts only.");
    if (target.role !== "admin" && target.role !== "teacher" && target.role !== "student" && target.role !== "parent") throw new Error("This account type cannot be removed here.");
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      const assignmentSnapshots = await snapshotSyncRows(tx, capture, "assignments", "user_id = $1", [data.id]);
      const staffSnapshots = await snapshotSyncRows(tx, capture, "staff_directory", "id = $1", [data.id]);
      // Registry-v2 rows this deletion cascades to or nulls out.
      const entrySnapshots = await snapshotSyncRows(tx, capture, "timetable_entries", "teacher_user_id = $1", [data.id]);
      const recipientSnapshots = await snapshotSyncRows(tx, capture, "notification_recipients", "user_id = $1", [data.id]);
      const meetingSnapshots = await snapshotSyncRows(tx, capture, "parent_meeting_requests", "parent_user_id = $1", [data.id]);
      const homeworkSnapshots = await snapshotSyncRows(tx, capture, "homework_tasks", "assigned_by = $1", [data.id]);
      const textbookSnapshots = await snapshotSyncRows(tx, capture, "textbook_assignments", "assigned_by = $1", [data.id]);
      const documentSnapshots = await snapshotSyncRows(tx, capture, "documents", "uploaded_by = $1", [data.id]);
      const feedbackSnapshots = await snapshotSyncRows(tx, capture, "qr_parent_feedback", "teacher_user_id = $1", [data.id]);
      if (target.role === "teacher" || target.role === "admin") {
        const affectedScopes = await tx<{ year_id: string; term_id: string }>`
          select year_id, term_id from timetable_entries where teacher_user_id = ${data.id}
          union
          select e.year_id, e.term_id from timetable_substitutions s join timetable_entries e on e.id = s.entry_id where s.substitute_teacher_user_id = ${data.id}`;
        for (const scope of affectedScopes) {
          await captureTimetableVersion(tx, scope.year_id, scope.term_id, `Before ${target.role} account removal`, me.id);
          await tx`update timetable_state set published = false, effective_from = null, published_at = null, updated_at = now() where year_id = ${scope.year_id} and term_id = ${scope.term_id} and published = true`;
        }
        await tx`delete from timetable_requirements where teacher_user_id = ${data.id}`;
        await tx`delete from timetable_availability where entity_type = 'teacher' and entity_id = ${data.id}`;
        await tx`delete from timetable_substitutions where substitute_teacher_user_id = ${data.id}`;
        await tx`delete from timetable_invigilation where teacher_user_id = ${data.id}`;
        await tx`delete from timetable_duty_rota where teacher_user_id = ${data.id}`;
        await tx`delete from timetable_entries where teacher_user_id = ${data.id}`;
      }
      await tx`delete from assignments where user_id = ${data.id}`;
      await tx`delete from parent_links where parent_user_id = ${data.id}`;
      await tx`delete from users where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "assignments", assignmentSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "staff_directory", staffSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "timetable_entries", entrySnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "notification_recipients", recipientSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "parent_meeting_requests", meetingSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "homework_tasks", homeworkSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "textbook_assignments", textbookSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "documents", documentSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "qr_parent_feedback", feedbackSnapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const changeStaffRole = createServerFn({ method: "POST" })
  .validator((input: { userId: string; requestedRole: "admin" | "teacher" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isPowerful(me)) throw new Error("Only the super admin or a deputy super admin can change staff roles directly.");
    if (data.userId === me.id) throw new Error("You cannot change your own role.");
    if (data.requestedRole !== "admin" && data.requestedRole !== "teacher") throw new Error("Only teacher/admin role changes are supported.");
    const sql = await getSql();
    const targetRows = await sql<{ role: string; is_deputy: boolean }>`select role, is_deputy from users where id = ${data.userId}`;
    const target = targetRows[0];
    if (!target || !["admin", "teacher"].includes(target.role)) throw new Error("Only existing teacher or admin accounts can be changed.");
    if (target.role === data.requestedRole) throw new Error("The account already has that role.");
    if (target.is_deputy && !isTrueSuper(me)) throw new Error("Only the super admin can change a deputy super admin's role.");
    if (target.is_deputy && data.requestedRole === "teacher") throw new Error("Remove deputy super admin status before changing this account to teacher.");
    await withSyncCapture(sql, async (tx, capture) => {
      if (data.requestedRole === "teacher") {
        await tx`update users set role = 'teacher', is_deputy = false, priv_settings = false, priv_staff = false, priv_import = false, priv_calendar = false, session_version = session_version + 1 where id = ${data.userId}`;
      } else {
        await tx`update users set role = 'admin', is_deputy = false, priv_settings = false, priv_staff = false, priv_import = false, priv_calendar = false, session_version = session_version + 1 where id = ${data.userId}`;
      }
      await captureRowAfterWrite(tx, capture, "staff_directory", [data.userId], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    await sql`update role_change_requests set status = 'cancelled' where user_id = ${data.userId} and status = 'pending'`;
    return { ok: true, role: data.requestedRole };
  });

export const requestStaffRoleChange = createServerFn({ method: "POST" })
  .validator((input: { userId: string; requestedRole: "admin" | "teacher" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "admin" || me.isDeputy || !hasPrivilege(me, "staff")) throw new Error("Only a regular admin with staff permission can submit role-change requests; super admin and deputies approve them independently.");
    if (data.userId === me.id) throw new Error("You cannot request a role change for your own account.");
    if (data.requestedRole !== "admin" && data.requestedRole !== "teacher") throw new Error("Only teacher/admin role changes are supported.");
    const sql = await getSql();
    const target = await sql<{ role: string }>`select role from users where id = ${data.userId}`;
    if (!target[0] || !["admin", "teacher"].includes(target[0].role)) throw new Error("Only existing teacher or admin accounts can be changed.");
    if (target[0].role === data.requestedRole) throw new Error("The account already has that role.");
    const pending = await sql`select id from role_change_requests where user_id = ${data.userId} and status = 'pending'`;
    if (pending[0]) throw new Error("A role change is already pending for this account.");
    await sql`insert into role_change_requests (id, user_id, requested_role, requested_by, status) values (${newId("rolechange")}, ${data.userId}, ${data.requestedRole}, ${me.id}, 'pending')`;
    return { ok: true };
  });

export const listStaffRoleChangeRequests = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me) && !me.isDeputy) throw new Error("Only the super admin and deputies can review role-change requests.");
  const sql = await getSql();
  return sql<{ id: string; userId: string; fullName: string; email: string; currentRole: string; requestedRole: string; requestedBy: string; requesterName: string; superApproved: boolean; deputyApproved: boolean; createdAt: string }>`
    select r.id, r.user_id as "userId", u.full_name as "fullName", u.email, u.role as "currentRole",
      r.requested_role as "requestedRole", r.requested_by as "requestedBy", requester.full_name as "requesterName",
      r.super_approved as "superApproved", r.deputy_approved as "deputyApproved", r.created_at as "createdAt"
    from role_change_requests r join users u on u.id = r.user_id left join users requester on requester.id = r.requested_by
    where r.status = 'pending' order by r.created_at asc`;
});

export const approveStaffRoleChange = createServerFn({ method: "POST" })
  .validator((input: { requestId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me) && !me.isDeputy) throw new Error("Only the super admin and deputies can approve role changes.");
    const sql = await getSql();
    const rows = await sql<{ user_id: string; requested_role: string; requested_by: string; super_approved: boolean; deputy_approved: boolean; status: string }>`select user_id, requested_role, requested_by, super_approved, deputy_approved, status from role_change_requests where id = ${data.requestId}`;
    const row = rows[0];
    if (!row || row.status !== "pending") throw new Error("Pending role-change request not found.");
    if (row.requested_by === me.id) throw new Error("You cannot approve a role change you requested.");
    if (isTrueSuper(me)) {
      if (row.super_approved) throw new Error("Super admin approval was already recorded.");
      await sql`update role_change_requests set super_approved = true where id = ${data.requestId}`;
    } else {
      if (!me.isDeputy) throw new Error("Deputy approval is required.");
      if (row.deputy_approved) throw new Error("Deputy approval was already recorded.");
      await sql`update role_change_requests set deputy_approved = true where id = ${data.requestId}`;
    }
    const refreshed = await sql<{ super_approved: boolean; deputy_approved: boolean }>`select super_approved, deputy_approved from role_change_requests where id = ${data.requestId}`;
    if (refreshed[0]?.super_approved && refreshed[0]?.deputy_approved) {
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`update users set role = ${row.requested_role}, is_deputy = false where id = ${row.user_id}`;
        await captureRowAfterWrite(tx, capture, "staff_directory", [row.user_id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
        await tx`update role_change_requests set status = 'approved' where id = ${data.requestId}`;
      });
    }
    return { ok: true, complete: Boolean(refreshed[0]?.super_approved && refreshed[0]?.deputy_approved) };
  });

export const setDeputy = createServerFn({ method: "POST" })
  .validator((input: { id: string; isDeputy: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the true super admin can appoint a deputy.");
    const sql = await getSql();
    const rows = await sql<{ role: string }>`select role from users where id = ${data.id}`;
    if (rows[0]?.role !== "admin") throw new Error("Only an admin can be made deputy super admin.");
    if (data.isDeputy) {
      const count = await sql<{ n: number }>`select count(*)::int as n from users where is_deputy = true and id <> ${data.id}`;
      if ((count[0]?.n ?? 0) >= 3) throw new Error("A maximum of three deputy super admins is allowed.");
    }
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set is_deputy = ${data.isDeputy}, delegated_responsibilities = case when ${data.isDeputy} then case when cardinality(coalesce(delegated_responsibilities, ARRAY[]::text[])) = 0 then ARRAY['settings','staff','import','calendar']::text[] else delegated_responsibilities end else ARRAY[]::text[] end where id = ${data.id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const saveInitials = createServerFn({ method: "POST" })
  .validator((input: { userId: string; initials: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me) && (!me.isDeputy || !hasPrivilege(me, "staff"))) throw new Error("Only the super admin or a deputy delegated staff responsibility can update teacher initials.");
    const initials = data.initials.trim().toUpperCase();
    if (initials.length > 12) throw new Error("Initials must be 12 characters or fewer.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set initials = ${initials || null} where id = ${data.userId}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [data.userId], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const saveDeputyDelegations = createServerFn({ method: "POST" })
  .validator((input: { userId: string; responsibilities: string[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can delegate responsibilities.");
    const allowed = new Set(["settings", "staff", "import", "calendar"]);
    const responsibilities = [...new Set(data.responsibilities)].filter((item) => allowed.has(item));
    const sql = await getSql();
    const target = await sql<{ is_deputy: boolean }>`select is_deputy from users where id = ${data.userId} and role = 'admin'`;
    if (!target[0]?.is_deputy) throw new Error("Choose an appointed deputy super admin first.");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set delegated_responsibilities = ${responsibilities}::text[] where id = ${data.userId}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [data.userId], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const saveTermAssessments = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; examIds: string[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "calendar") && !isTrueSuper(me) && !me.isDeputy) throw new Error("You cannot configure CATs for a term.");
    const sql = await getSql();
    const year = await sql`select id from academic_years where id = ${data.yearId}`;
    const term = await sql`select id from terms where id = ${data.termId}`;
    if (!year[0] || !term[0]) throw new Error("Select a valid academic year and term.");
    const ids = [...new Set(data.examIds)].filter(Boolean);
    const allExams = await sql<{ id: string }>`select id from exams order by sort`;
    if (ids.some((id) => !allExams.some((exam) => exam.id === id))) throw new Error("One or more selected CATs no longer exist.");
    await withSyncCapture(sql, async (tx, capture) => {
      for (const exam of allExams) {
        const active = ids.includes(exam.id);
        await tx`insert into term_assessments (id, year_id, term_id, exam_id, active) values (${newId("tas")}, ${data.yearId}, ${data.termId}, ${exam.id}, ${active}) on conflict (year_id, term_id, exam_id) do update set active = ${active}`;
        await captureRowAfterWrite(tx, capture, "term_assessments", [data.yearId, data.termId, exam.id], { actorId: me.id, origin: "web" });
      }
    });
    return { ok: true, activeCount: ids.length };
  });

export const saveReportOptions = createServerFn({ method: "POST" })
  .validator((input: {
    reportExamCount: number;
    showTeacherInitials: boolean;
    showSubjectTeacherInitials?: boolean;
    showSubjectRank?: boolean;
    showMarkLevels?: boolean;
    showMarkPoints?: boolean;
    reportMarksColor?: string;
    reportTotalMarksColor?: string;
    reportPointsColor?: string;
    reportLevelsColor?: string;
    reportPositionColor?: string;
    reportCatPositionColor?: string;
    underlineCatPositions?: boolean;
    catPositionLineStyle?: "solid" | "double" | "dashed" | "dotted";
    reportLevelColors?: Record<string, string>;
    reportPrimaryDomain?: string;
    reportBackupDomain?: string;
    showReportLinksOnCard?: boolean;
    showReportPrimaryLink?: boolean;
    showReportBackupLink?: boolean;
    showSubjectSpotlight?: boolean;
    showPreviousTerm?: boolean;
    showAttendance?: boolean;
    showCustomRemarks?: boolean;
  }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me) && !me.isDeputy) throw new Error("Only super admin or deputy super admins can set report CAT options.");
    const count = Math.max(1, Math.min(10, Math.floor(Number(data.reportExamCount) || 1)));
    const sql = await getSql();
    const total = await sql<{ n: number }>`select count(*)::int as n from exams`;
    if (count > (total[0]?.n ?? 0)) throw new Error(`Add at least ${count} CAT/exam entries first in Settings → Exams.`);
    const colors = reportCardColors(data);
    const catPositionColor = /^#[\da-f]{6}$/i.test(data.reportCatPositionColor || "") ? data.reportCatPositionColor!.toLowerCase() : "#0e2a4a";
    const catPositionLineStyle = ["solid", "double", "dashed", "dotted"].includes(data.catPositionLineStyle || "") ? data.catPositionLineStyle! : "solid";
    const reportLevelColors = Object.fromEntries(Object.entries(data.reportLevelColors ?? {}).slice(0, 100).flatMap(([rawCode, value]) => {
      const code = rawCode.trim().toUpperCase();
      return /^[A-Z0-9_-]{1,12}$/.test(code) && typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? [[code, value.toLowerCase()]] : [];
    }));
    const primaryDomain = normalizeReportDomain(data.reportPrimaryDomain, DEFAULT_REPORT_PRIMARY_DOMAIN);
    const backupDomain = normalizeReportDomain(data.reportBackupDomain, DEFAULT_REPORT_BACKUP_DOMAIN);
    await withSyncCapture(sql, async (tx, capture) => {
    await tx`update school_profile set
      report_exam_count = ${count},
      show_teacher_initials = ${Boolean(data.showTeacherInitials)},
      show_subject_teacher_initials = ${Boolean(data.showSubjectTeacherInitials)},
      show_subject_rank = ${Boolean(data.showSubjectRank)},
      show_mark_levels = ${data.showMarkLevels !== false},
      show_mark_points = ${Boolean(data.showMarkPoints)},
      report_marks_color = ${colors.marks},
      report_total_marks_color = ${colors.totalMarks},
      report_points_color = ${colors.points},
      report_levels_color = ${colors.levels},
      report_position_color = ${colors.positions},
      report_cat_position_color = ${catPositionColor},
      underline_cat_positions = ${data.underlineCatPositions !== false},
      cat_position_line_style = ${catPositionLineStyle},
      report_level_colors = ${JSON.stringify(reportLevelColors)}::jsonb,
      report_primary_domain = ${primaryDomain},
      report_backup_domain = ${backupDomain},
      show_report_links_on_card = ${data.showReportLinksOnCard !== false},
      show_report_primary_link = ${data.showReportPrimaryLink !== false},
      show_report_backup_link = ${data.showReportBackupLink !== false},
      show_subject_spotlight = ${Boolean(data.showSubjectSpotlight)},
      show_previous_term = ${Boolean(data.showPreviousTerm)},
      show_attendance = ${Boolean(data.showAttendance)},
      show_custom_remarks = ${Boolean(data.showCustomRemarks)}
      where id = 1`;
    await captureRowAfterWrite(tx, capture, "school_profile", [1], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

function wholeDays(value: number | null | undefined) {
  if (value == null || value === ("" as unknown)) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 366) throw new Error("Attendance days must be a whole number from 0 to 366, or left blank.");
  return n;
}

export const saveTermNote = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string; yearId: string; termId: string; daysPresent: number | null; daysExpected: number | null; conduct: string; comment: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const placed = (await learnersAtYear(sql, data.yearId)).find((learner) => learner.id === data.learnerId);
    if (!placed) throw new Error("That learner was not in a class for this year.");
    const assignments = await sql<Assignment>`
      select id, user_id as "userId", kind, grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId"
      from assignments where user_id = ${me.id}`;
    if (!canEditLearner(me, assignments, placed.streamId)) throw new Error("Only the class teacher or an admin can record attendance and conduct.");
    const present = wholeDays(data.daysPresent);
    const expected = wholeDays(data.daysExpected);
    if (present != null && expected != null && present > expected) throw new Error("Days present cannot be more than the days expected.");
    const conduct = (data.conduct ?? "").trim().slice(0, 40);
    const comment = (data.comment ?? "").trim().slice(0, 180);
    await withSyncCapture(sql, async (tx, capture) => {
      if (present == null && expected == null && !conduct && !comment) {
        const snapshots = await snapshotSyncRows(tx, capture, "term_notes", "learner_id = $1 and year_id = $2 and term_id = $3", [data.learnerId, data.yearId, data.termId]);
        await tx`delete from learner_term_notes where learner_id = ${data.learnerId} and year_id = ${data.yearId} and term_id = ${data.termId}`;
        await captureSnapshottedRows(tx, capture, "term_notes", snapshots, { actorId: me.id, origin: "web" });
        return;
      }
      await tx`insert into learner_term_notes (learner_id, year_id, term_id, days_present, days_expected, conduct, comment)
        values (${data.learnerId}, ${data.yearId}, ${data.termId}, ${present}, ${expected}, ${conduct}, ${comment})
        on conflict (learner_id, year_id, term_id) do update set days_present = ${present}, days_expected = ${expected}, conduct = ${conduct}, comment = ${comment}`;
      await captureRowAfterWrite(tx, capture, "term_notes", [data.learnerId, data.yearId, data.termId], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

function pathwayValue(value: number | null | undefined, label: string) {
  if (value == null || value === ("" as unknown)) return null;
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue < 0 || numberValue > 75) throw new Error(`${label} must be between 0 and 75, or left blank.`);
  return Math.round(numberValue * 10_000) / 10_000;
}

export const savePathwayScores = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string; yearId: string; termId: string; artsSports: number | null; socialSciences: number | null; stem: number | null }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me) && !me.isDeputy && !hasPrivilege(me, "calendar")) throw new Error("Only an authorised school administrator can record KJSEA pathway results.");
    const sql = await getSql();
    const placed = (await learnersAtYear(sql, data.yearId)).find((learner) => learner.id === data.learnerId);
    if (!placed) throw new Error("That learner was not in a class for this year.");
    const artsSports = pathwayValue(data.artsSports, "Arts & Sports Pathway");
    const socialSciences = pathwayValue(data.socialSciences, "Social Sciences Pathway");
    const stem = pathwayValue(data.stem, "STEM Pathway");
    // Capture into the native change log (registry v3 pathway_scores)
    // in the same transaction, like every other registry entity.
    await withSyncCapture(sql, async (tx, capture) => {
      if (artsSports == null && socialSciences == null && stem == null) {
        const snapshots = await snapshotSyncRows(tx, capture, "pathway_scores", "learner_id = $1 and year_id = $2 and term_id = $3", [data.learnerId, data.yearId, data.termId]);
        await tx`delete from learner_pathway_scores where learner_id = ${data.learnerId} and year_id = ${data.yearId} and term_id = ${data.termId}`;
        await captureSnapshottedRows(tx, capture, "pathway_scores", snapshots, { actorId: me.id, origin: "web" });
        return;
      }
      await tx`insert into learner_pathway_scores (learner_id, year_id, term_id, arts_sports, social_sciences, stem)
        values (${data.learnerId}, ${data.yearId}, ${data.termId}, ${artsSports}, ${socialSciences}, ${stem})
        on conflict (learner_id, year_id, term_id) do update set arts_sports = ${artsSports}, social_sciences = ${socialSciences}, stem = ${stem}`;
      await captureRowAfterWrite(tx, capture, "pathway_scores", [data.learnerId, data.yearId, data.termId], { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const saveSubjectRemarks = createServerFn({ method: "POST" })
  .validator((input: { subjectId: string; yearId: string; termId: string; rows: Array<{ learnerId: string; remark: string }> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const placed = new Map((await learnersAtYear(sql, data.yearId)).map((learner) => [learner.id, learner]));
    const assignments = await sql<Assignment>`
      select id, user_id as "userId", kind, grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId"
      from assignments where user_id = ${me.id}`;
    for (const row of data.rows) {
      const learner = placed.get(row.learnerId);
      if (!learner) throw new Error("A learner in this list was not in a class for this year.");
      if (!canEditMark(me, assignments, learner, data.subjectId)) throw new Error(`You are not assigned to write a remark for ${learner.fullName}.`);
      const remark = (row.remark ?? "").trim().slice(0, 80);
      await withSyncCapture(sql, async (tx, capture) => {
        if (!remark) {
          const snapshots = await snapshotSyncRows(tx, capture, "subject_remarks", "learner_id = $1 and subject_id = $2 and year_id = $3 and term_id = $4", [row.learnerId, data.subjectId, data.yearId, data.termId]);
          await tx`delete from subject_remarks where learner_id = ${row.learnerId} and subject_id = ${data.subjectId} and year_id = ${data.yearId} and term_id = ${data.termId}`;
          await captureSnapshottedRows(tx, capture, "subject_remarks", snapshots, { actorId: me.id, origin: "web" });
          return;
        }
        await tx`insert into subject_remarks (learner_id, subject_id, year_id, term_id, remark)
          values (${row.learnerId}, ${data.subjectId}, ${data.yearId}, ${data.termId}, ${remark})
          on conflict (learner_id, subject_id, year_id, term_id) do update set remark = ${remark}`;
        await captureRowAfterWrite(tx, capture, "subject_remarks", [row.learnerId, data.subjectId, data.yearId, data.termId], { actorId: me.id, origin: "web" });
      });
    }
    return { ok: true };
  });

export const bulkMoveLearners = createServerFn({ method: "POST" })
  .validator((input: { learnerIds: string[]; targetGradeId: string; targetStreamId: string; targetYearId: string; reason?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin" && !me.isDeputy) throw new Error("Only the super admin or a deputy can perform bulk learner moves.");
    const ids = [...new Set(data.learnerIds)].filter(Boolean);
    if (!ids.length) throw new Error("Select at least one learner.");
    if (ids.length > 500) throw new Error("Move up to 500 learners per operation.");
    const sql = await getSql();
    const targetYear = await sql<{ id: string }>`select id from academic_years where id = ${data.targetYearId}`;
    if (!targetYear[0]) throw new Error("Choose a valid destination academic year.");
    const dest = await sql<{ id: string; grade_id: string }>`select id, grade_id from streams where id = ${data.targetStreamId} and grade_id = ${data.targetGradeId}`;
    if (!dest[0]) throw new Error("The selected stream does not belong to the target grade.");
    let moved = 0;
    for (const id of ids) {
      const learner = await sql<{ id: string; full_name: string; grade_id: string; stream_id: string }>`select id, full_name, grade_id, stream_id from learners where id = ${id} and status = 'active'`;
      const current = learner[0];
      if (!current) continue;
      const existingPlacement = await sql<{ grade_id: string; stream_id: string }>`select grade_id, stream_id from learner_year_placements where learner_id = ${id} and year_id = ${data.targetYearId}`;
      if (existingPlacement[0]?.grade_id === data.targetGradeId && existingPlacement[0]?.stream_id === data.targetStreamId) continue;
      if (await movesUpAGrade(sql, current.grade_id, data.targetGradeId)) await recordPlacements(sql, [current.id], me.id);
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`insert into learner_move_history (id, learner_id, learner_name, from_grade_id, to_grade_id, from_stream_id, to_stream_id, moved_by, reason) values (${newId("move")}, ${current.id}, ${current.full_name}, ${current.grade_id}, ${data.targetGradeId}, ${current.stream_id}, ${data.targetStreamId}, ${me.id}, ${data.reason || "bulk placement change"})`;
        await tx`insert into learner_year_placements (learner_id, year_id, grade_id, stream_id) values (${id}, ${data.targetYearId}, ${data.targetGradeId}, ${data.targetStreamId}) on conflict (learner_id, year_id) do update set grade_id = excluded.grade_id, stream_id = excluded.stream_id`;
        await tx`update learners set grade_id = ${data.targetGradeId}, stream_id = ${data.targetStreamId} where id = ${id}`;
        await captureRowAfterWrite(tx, capture, "learner_year_placements", [id, data.targetYearId], { actorId: me.id, origin: "web" });
        await captureRowAfterWrite(tx, capture, "learners", [id], { actorId: me.id, origin: "web" });
      });
      moved++;
    }
    return { ok: true, moved };
  });

export const promoteClass = createServerFn({ method: "POST" })
  .validator((input: { streamId: string; sourceYearId: string; targetGradeId: string; targetYearId: string; targetStreamId?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can promote a class.");
    const sql = await getSql();
    const stream = await sql<{ grade_id: string; name: string }>`select grade_id, name from streams where id = ${data.streamId}`;
    if (!stream[0]) throw new Error("Class not found.");
    const target = await sql<{ id: string; level: number }>`select id, level from grades where id = ${data.targetGradeId}`;
    if (!target[0]) throw new Error("Target grade not found.");
    const targetYear = await sql<{ id: string }>`select id from academic_years where id = ${data.targetYearId}`;
    if (!targetYear[0]) throw new Error("Choose a valid destination academic year.");
    const sourceGrade = await sql<{ level: number }>`select level from grades where id = ${stream[0].grade_id}`;
    if (!sourceGrade[0] || Number(target[0].level) <= Number(sourceGrade[0].level)) throw new Error("Class promotion must move learners to a higher grade.");
    const destStream = data.targetStreamId
      ? await sql<{ id: string }>`select id from streams where id = ${data.targetStreamId} and grade_id = ${data.targetGradeId}`
      : await sql<{ id: string }>`select id from streams where grade_id = ${data.targetGradeId} order by sort limit 1`;
    if (!destStream[0]) throw new Error("No destination stream in the next grade.");
    const sourceYear = await sql<{ id: string }>`select id from academic_years where id = ${data.sourceYearId}`;
    if (!sourceYear[0]) throw new Error("Choose a valid source academic year.");
    const sourceRows = (await learnersAtYear(sql, data.sourceYearId)).filter((learner) => learner.streamId === data.streamId);
    const classIds = sourceRows.map((row) => ({ id: row.id }));
    if (!classIds.length) throw new Error("No active learners are placed in this stream for the selected source year.");
    for (const learner of sourceRows) {
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`insert into learner_year_placements (learner_id, year_id, grade_id, stream_id) values (${learner.id}, ${data.sourceYearId}, ${stream[0].grade_id}, ${data.streamId}) on conflict (learner_id, year_id) do nothing`;
        await tx`insert into learner_move_history (id, learner_id, learner_name, from_grade_id, to_grade_id, from_stream_id, to_stream_id, moved_by, reason) values (${newId("move")}, ${learner.id}, ${learner.fullName}, ${stream[0].grade_id}, ${data.targetGradeId}, ${data.streamId}, ${destStream[0].id}, ${me.id}, 'class promotion')`;
        await tx`insert into learner_year_placements (learner_id, year_id, grade_id, stream_id) values (${learner.id}, ${data.targetYearId}, ${data.targetGradeId}, ${destStream[0].id}) on conflict (learner_id, year_id) do update set grade_id = excluded.grade_id, stream_id = excluded.stream_id`;
        await tx`update learners set grade_id = ${data.targetGradeId}, stream_id = ${destStream[0].id} where id = ${learner.id}`;
        await captureRowsAfterWrite(tx, capture, "learner_year_placements", [[learner.id, data.sourceYearId], [learner.id, data.targetYearId]], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
        await captureRowAfterWrite(tx, capture, "learners", [learner.id], { actorId: me.id, origin: "web" });
      });
    }
    return { ok: true, moved: classIds.length };
  });

export const bulkCreateStudentLogins = createServerFn({ method: "POST" })
  .validator((input: { streamId: string; domain?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) && me.role !== "teacher") throw new Error("Admins or class teachers can create student logins.");
    const sql = await getSql();
    if (me.role === "teacher") {
      const assignment = await sql<{ id: string }>`select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and stream_id = ${data.streamId}`;
      if (!assignment[0]) throw new Error("Only the assigned class teacher can create logins for this class.");
    }
    const learners = await sql<{ id: string; full_name: string; roll: number }>`
      select id, full_name, roll from learners where stream_id = ${data.streamId} and status = 'active' order by roll`;
    const domain = (data.domain || "student.mukuyu.school").replace(/^@/, "");
    const created: { name: string; email: string; password: string }[] = [];
    for (const learner of learners) {
      const existing = await sql<{ id: string }>`select id from users where learner_id = ${learner.id} and role = 'student'`;
      if (existing[0]) continue;
      const base = learner.full_name.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "") || `student${learner.roll}`;
      let email = `${base}@${domain}`;
      let n = 1;
      while ((await sql<{ id: string }>`select id from users where email = ${email}`)[0]) {
        email = `${base}${n}@${domain}`;
        n++;
      }
      const password = tempPassword();
      const studentUserId = newId("usr");
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`
          insert into users (id, email, password_hash, full_name, role, learner_id, active)
          values (${studentUserId}, ${email}, ${hashPassword(password)}, ${learner.full_name}, 'student', ${learner.id}, true)`;
        await captureRowAfterWrite(tx, capture, "staff_directory", [studentUserId], { actorId: me.id, origin: "web" });
      });
      created.push({ name: learner.full_name, email, password });
    }
    return { ok: true, created };
  });

export const resetStudentPassword = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const user = await sql<{ id: string; full_name: string; email: string }>`
      select id, full_name, email from users where learner_id = ${data.learnerId} and role = 'student'`;
    if (!user[0]) throw new Error("This learner has no student login yet.");
    // Permission: admin, deputy, super, or class teacher of the stream
    let allowed = isAdmin(me.role);
    if (!allowed && me.role === "teacher") {
      const stream = await sql<{ stream_id: string }>`select stream_id from learners where id = ${data.learnerId}`;
      const asg = await sql<{ id: string }>`
        select id from assignments where user_id = ${me.id} and kind = 'class_teacher' and (stream_id = ${stream[0]?.stream_id} or stream_id is null)`;
      allowed = Boolean(asg[0]);
    }
    if (!allowed) throw new Error("You cannot reset this student's password.");
    const password = tempPassword();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update users set password_hash = ${hashPassword(password)}, session_version = session_version + 1, active = true where id = ${user[0].id}`;
      await captureRowAfterWrite(tx, capture, "staff_directory", [user[0].id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    const subject = "Your temporary Mukuyu student portal password";
    const portalUrl = await schoolPortalUrl(sql);
    const portalFallback = await schoolPortalEmailFooter(sql);
    const body = `Hello ${user[0].full_name},\n\nYour student portal password has been reset.\nLogin: ${user[0].email}\nTemporary password: ${password}\nPortal link: ${portalUrl}\n${portalFallback}\n\nSign in and change this password after logging in. If you did not request this, contact the school.`;
    const sent = await sendPasswordEmail(user[0].email, subject, body);
    return { ok: true, email: user[0].email, password, name: user[0].full_name, emailSent: sent.sent, emailNote: sent.sent ? "sent by email" : sent.reason };
  });

type EmailAttachment = { filename: string; content: string };

let cachedSchoolName: { name: string; at: number } | null = null;
async function currentSchoolName() {
  if (cachedSchoolName && Date.now() - cachedSchoolName.at < 60_000) return cachedSchoolName.name;
  let name = resolveSchoolName(null);
  try { name = await schoolDisplayName(await getSql()); } catch { /* keep fallback */ }
  cachedSchoolName = { name, at: Date.now() };
  return name;
}

async function sendEmail(to: string, subject: string, body: string, attachments: EmailAttachment[] = []) {
  const apiKey = process.env.RESEND_API_KEY;
  const schoolName = await currentSchoolName();
  // Ian's rule: From display name = set school name (not SYSTEM AUTOMATIC
  // NOTIFICATIONS), and every email ends with that name + mukuyujs.schoolportal.eu.cc.
  const from = emailFromHeader(schoolName, process.env.EMAIL_FROM);
  body = withEmailFooter(body, schoolName);
  if (!apiKey) return { sent: false, reason: "No email service configured (set RESEND_API_KEY)" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text: body, ...(attachments.length ? { attachments } : {}) }),
    });
    if (!res.ok) {
      const err = await res.text();
      return { sent: false, reason: err.slice(0, 200) };
    }
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : "Send failed" };
  }
}

async function sendPasswordEmail(to: string, subject: string, body: string) {
  return sendEmail(to, subject, body);
}

export const listCredentials = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isPowerful(me)) throw new Error("Only the super admin or deputy can view account credential status.");
  const sql = await getSql();
  return sql<{ id: string; fullName: string; email: string; role: string; active: boolean }>`
    select id, full_name as "fullName", email, role, active
    from users
    where role in ('admin', 'teacher', 'student', 'parent')
    order by role, full_name`;
});

export const moveLearner = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string; direction: "up" | "down" | "same"; targetGradeId?: string; targetStreamId?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can move learners.");
    const sql = await getSql();
    const learner = await sql<{ grade_id: string; stream_id: string; full_name: string }>`
      select grade_id, stream_id, full_name from learners where id = ${data.learnerId}`;
    if (!learner[0]) throw new Error("Learner not found.");
    const grades = await sql<{ id: string; level: number }>`select id, level from grades order by level`;
    const current = grades.find((g) => g.id === learner[0].grade_id);
    if (!current) throw new Error("Current grade missing.");
    let targetGradeId = data.targetGradeId;
    if (!targetGradeId) {
      if (data.direction === "up") {
        const next = grades.find((g) => g.level > current.level);
        if (!next) throw new Error("Already in the highest grade.");
        targetGradeId = next.id;
      } else if (data.direction === "down") {
        const prev = [...grades].reverse().find((g) => g.level < current.level);
        if (!prev) throw new Error("Already in the lowest grade.");
        targetGradeId = prev.id;
      } else {
        targetGradeId = current.id;
      }
    }
    const dest = data.targetStreamId
      ? await sql<{ id: string }>`select id from streams where id = ${data.targetStreamId} and grade_id = ${targetGradeId}`
      : await sql<{ id: string }>`select id from streams where grade_id = ${targetGradeId} order by sort limit 1`;
    if (!dest[0]) throw new Error("No stream in the target grade.");
    if (await movesUpAGrade(sql, learner[0].grade_id, targetGradeId)) await recordPlacements(sql, [data.learnerId], me.id);
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into learner_move_history (id, learner_id, learner_name, from_grade_id, to_grade_id, from_stream_id, to_stream_id, moved_by, reason) values (${newId("move")}, ${data.learnerId}, ${learner[0].full_name}, ${learner[0].grade_id}, ${targetGradeId}, ${learner[0].stream_id}, ${dest[0].id}, ${me.id}, ${data.direction})`;
      await tx`update learners set grade_id = ${targetGradeId}, stream_id = ${dest[0].id} where id = ${data.learnerId}`;
      await captureRowAfterWrite(tx, capture, "learners", [data.learnerId], { actorId: me.id, origin: "web" });
    });
    return { ok: true, name: learner[0].full_name };
  });

// ---------- Upgrade features ----------

export const bulkDeleteLearners = createServerFn({ method: "POST" })
  .validator((input: { ids: string[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can bulk-delete learners.");
    const ids = [...new Set(data.ids)].filter(Boolean);
    if (!ids.length || ids.length > 500) throw new Error("Select between 1 and 500 learners to archive.");
    const sql = await getSql();
    const safety = await buildSchoolBackupPayload(sql, me.email);
    await sql`insert into office_backups (id,kind,note,payload,created_by) values (${newId("bak")},'pre-delete',${`Safety snapshot before archiving ${ids.length} selected learner(s)`},${encodeBackupForStorage(safety)},${me.id})`;
    await sql`delete from office_backups where kind='pre-delete' and id not in (select id from office_backups where kind='pre-delete' order by created_at desc limit 10)`;
    let archived = 0;
    for (const id of ids) {
      const learner = await sql<{ id: string }>`select id from learners where id = ${id} and status = 'active'`;
      if (!learner[0]) continue;
      // Archive instead of hard-delete: keep marks, admission number, cohort and movement history recoverable.
      await withSyncCapture(sql, async (tx, capture) => {
        const staffSnapshots = await snapshotSyncRows(tx, capture, "staff_directory", "learner_id = $1", [id]);
        await tx`update learners set status = 'archived' where id = ${id}`;
        await tx`update users set active = false, session_version = session_version + 1 where learner_id = ${id}`;
        await captureRowAfterWrite(tx, capture, "learners", [id], { actorId: me.id, origin: "web" });
        await captureSnapshottedRows(tx, capture, "staff_directory", staffSnapshots, { actorId: me.id, origin: "web" });
      });
      archived++;
    }
    return { ok: true, deleted: archived, archived };
  });

export const clearBulkResults = createServerFn({ method: "POST" })
  .validator((input: { gradeId: string; streamId?: string; yearId: string; termId: string; examId?: string; confirmText: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can clear bulk learner results.");
    const sql = await getSql();
    const grade = (await sql<{ name: string }>`select name from grades where id=${data.gradeId}`)[0];
    const year = (await sql<{ name: string }>`select name from academic_years where id=${data.yearId}`)[0];
    const term = (await sql<{ name: string }>`select name from terms where id=${data.termId}`)[0];
    const stream = data.streamId ? (await sql<{ name: string; grade_id: string }>`select name,grade_id from streams where id=${data.streamId}`)[0] : null;
    const exam = data.examId ? (await sql<{ name: string }>`select name from exams where id=${data.examId}`)[0] : null;
    if (!grade || !year || !term || (data.streamId && (!stream || stream.grade_id !== data.gradeId)) || (data.examId && !exam)) throw new Error("Choose a valid class, academic year, term and assessment.");
    const scope = `${grade.name}${stream ? ` ${stream.name}` : " (all streams)"} · ${year.name} · ${term.name} · ${exam?.name ?? "all assessments"}`;
    if (data.confirmText.trim() !== `CLEAR ${scope}`) throw new Error(`To confirm, type exactly: CLEAR ${scope}`);
    const safety = await buildSchoolBackupPayload(sql, me.email);
    const backupId = newId("bak");
    await sql`insert into office_backups (id,kind,note,payload,created_by) values (${backupId},'pre-delete',${`Safety snapshot before clearing marks: ${scope}`},${encodeBackupForStorage(safety)},${me.id})`;
    const rows = await withSyncCapture(sql, async (tx, capture) => {
      // Snapshot before the bulk delete so tombstones keep grade/stream scope.
      const snapshots = await snapshotSyncRows(tx, capture, "marks",
        `grade_id = $1 and year_id = $2 and term_id = $3${data.streamId ? " and stream_id = $4" : ""}${data.examId ? ` and exam_id = $${data.streamId ? 5 : 4}` : ""}`,
        [data.gradeId, data.yearId, data.termId, ...(data.streamId ? [data.streamId] : []), ...(data.examId ? [data.examId] : [])]);
      const deleted = data.streamId
        ? data.examId
          ? await tx<{ learnerId: string; subjectId: string; examId: string; score: number }>`delete from marks where grade_id=${data.gradeId} and stream_id=${data.streamId} and year_id=${data.yearId} and term_id=${data.termId} and exam_id=${data.examId} returning learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score`
          : await tx<{ learnerId: string; subjectId: string; examId: string; score: number }>`delete from marks where grade_id=${data.gradeId} and stream_id=${data.streamId} and year_id=${data.yearId} and term_id=${data.termId} returning learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score`
        : data.examId
          ? await tx<{ learnerId: string; subjectId: string; examId: string; score: number }>`delete from marks where grade_id=${data.gradeId} and year_id=${data.yearId} and term_id=${data.termId} and exam_id=${data.examId} returning learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score`
          : await tx<{ learnerId: string; subjectId: string; examId: string; score: number }>`delete from marks where grade_id=${data.gradeId} and year_id=${data.yearId} and term_id=${data.termId} returning learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score`;
      await captureSnapshottedRows(tx, capture, "marks", snapshots, { actorId: me.id, origin: "web" });
      const auditSubjects = await tx<{ id: string; name: string }>`select id, name from subjects`;
      for (const row of deleted) {
        const learner = await tx<{ full_name: string }>`select full_name from learners where id=${row.learnerId}`;
        await recordMarkAudit(tx, me, { action: "cleared", source: "bulk-clear", learnerId: row.learnerId, learnerName: learner[0]?.full_name ?? row.learnerId, subjectId: row.subjectId, subjectName: auditSubjects.find((subject) => subject.id === row.subjectId)?.name ?? row.subjectId, examId: row.examId, yearId: data.yearId, termId: data.termId, oldScore: Number(row.score), newScore: null, reason: scope });
      }
      return deleted;
    });
    await sql`delete from office_backups where kind='pre-delete' and id not in (select id from office_backups where kind='pre-delete' order by created_at desc limit 10)`;
    return { ok: true, cleared: rows.length, scope, backupId };
  });

export const listArchivedLearners = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can view archived learners.");
  const sql = await getSql();
  return sql<Learner>`
    select id, roll, full_name as "fullName", gender, grade_id as "gradeId", stream_id as "streamId",
      status, public_code as "publicCode", admission_number as "admissionNumber", cohort_year as "cohortYear"
    from learners where status = 'archived' order by full_name`;
});

export const restoreArchivedLearner = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can restore archived learners.");
    const sql = await getSql();
    const learner = await sql<{ id: string; full_name: string }>`select id, full_name from learners where id = ${data.learnerId} and status = 'archived'`;
    if (!learner[0]) throw new Error("Archived learner not found.");
    await withSyncCapture(sql, async (tx, capture) => {
      const staffSnapshots = await snapshotSyncRows(tx, capture, "staff_directory", "learner_id = $1", [data.learnerId]);
      await tx`update learners set status = 'active' where id = ${data.learnerId}`;
      await tx`update users set active = true, session_version = session_version + 1 where learner_id = ${data.learnerId}`;
      await captureRowAfterWrite(tx, capture, "learners", [data.learnerId], { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "staff_directory", staffSnapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true, name: learner[0].full_name };
  });

/**
 * Super admin only. Permanently removes every learner in one class together with their marks,
 * logins, parent links and movement history. A safety snapshot of the whole school is saved first.
 */
export const deleteClassLearners = createServerFn({ method: "POST" })
  .validator((input: { streamId: string; confirmText: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can delete all learner details in a class.");
    const sql = await getSql();
    const stream = (await sql<{ name: string; grade_name: string }>`
      select s.name, g.name as grade_name from streams s join grades g on g.id = s.grade_id where s.id = ${data.streamId}`)[0];
    if (!stream) throw new Error("Class not found.");
    const label = `${stream.grade_name} ${stream.name}`;
    if ((data.confirmText ?? "").trim().replace(/\s+/g, " ").toUpperCase() !== `DELETE ${label}`.toUpperCase()) {
      throw new Error(`To confirm, type exactly: DELETE ${label}`);
    }
    const rows = await sql<{ id: string }>`select id from learners where stream_id = ${data.streamId}`;
    const ids = rows.map((row) => row.id);
    if (!ids.length) throw new Error("There are no learners in this class.");
    // Safety net: keep a full copy of the school's data (restorable from Settings) before anything is removed.
    const safety = await buildSchoolBackupPayload(sql, me.email);
    await sql`insert into office_backups (id, kind, note, payload, created_by) values (${newId("bak")}, 'pre-delete', ${`Automatic safety snapshot before deleting ${label}`}, ${encodeBackupForStorage(safety)}, ${me.id})`;
    await sql`delete from office_backups where kind = 'pre-delete' and id not in (select id from office_backups where kind = 'pre-delete' order by created_at desc limit 10)`;
    const marks = await withSyncCapture(sql, async (tx, capture) => {
      const markSnapshots = await snapshotSyncRows(tx, capture, "marks", "learner_id = any($1::text[])", [ids]);
      const learnerSnapshots = await snapshotSyncRows(tx, capture, "learners", "id = any($1::text[])", [ids]);
      const attendanceSnapshots = await snapshotSyncRows(tx, capture, "daily_attendance", "learner_id = any($1::text[])", [ids]);
      const noteSnapshots = await snapshotSyncRows(tx, capture, "term_notes", "learner_id = any($1::text[])", [ids]);
      const remarkSnapshots = await snapshotSyncRows(tx, capture, "subject_remarks", "learner_id = any($1::text[])", [ids]);
      const staffSnapshots = await snapshotSyncRows(tx, capture, "staff_directory", "learner_id = any($1::text[])", [ids]);
      const guardianSnapshots = await snapshotSyncRows(tx, capture, "guardian_contacts", "learner_id = any($1::text[])", [ids]);
      const placementSnapshots = await snapshotSyncRows(tx, capture, "learner_year_placements", "learner_id = any($1::text[])", [ids]);
      const deletedMarks = await tx<{ learner_id: string }>`delete from marks where learner_id = any(${ids}::text[]) returning learner_id`;
      await tx`delete from parent_links where learner_id = any(${ids}::text[])`;
      await tx`delete from learner_move_history where learner_id = any(${ids}::text[])`;
      await tx`delete from learner_year_placements where learner_id = any(${ids}::text[])`;
      await tx`delete from users where role = 'student' and learner_id = any(${ids}::text[])`;
      await tx`update users set learner_id = null, active = false, session_version = session_version + 1 where learner_id = any(${ids}::text[])`;
      await tx`delete from learners where id = any(${ids}::text[])`;
      // Attendance rows cascade with the learner (0019 FK); capture
      // tombstones for the three entities now missing.
      await captureSnapshottedRows(tx, capture, "marks", markSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "daily_attendance", attendanceSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "term_notes", noteSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "subject_remarks", remarkSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "staff_directory", staffSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "guardian_contacts", guardianSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "learner_year_placements", placementSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "learners", learnerSnapshots, { actorId: me.id, origin: "web" });
      return deletedMarks;
    });
    return { ok: true, deleted: ids.length, marksDeleted: marks.length, label };
  });

export const setAdmissionNumber = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string; admissionNumber: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can set admission numbers.");
    const sql = await getSql();
    const num = data.admissionNumber.trim().toUpperCase();
    if (!num) throw new Error("Admission number required.");
    const clash = await sql`select id from learners where upper(admission_number) = ${num} and id <> ${data.learnerId}`;
    if (clash[0]) throw new Error("Admission number already used by another learner.");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update learners set admission_number = ${num} where id = ${data.learnerId}`;
      await captureRowAfterWrite(tx, capture, "learners", [data.learnerId], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    return { ok: true };
  });

export const approveMarksPeriod = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; gradeId: string; streamId?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) || (!isTrueSuper(me) && !me.isDeputy && !hasPrivilege(me, "calendar"))) throw new Error("Only super admin, deputies or an admin with calendar permission can approve marks.");
    const sql = await getSql();
    const result = await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "marks",
        `year_id = $1 and term_id = $2 and grade_id = $3${data.streamId ? " and stream_id = $4" : ""}`,
        [data.yearId, data.termId, data.gradeId, ...(data.streamId ? [data.streamId] : [])]);
      const approved = data.streamId
        ? await tx`update marks set status = 'approved' where year_id = ${data.yearId} and term_id = ${data.termId} and grade_id = ${data.gradeId} and stream_id = ${data.streamId} returning learner_id`
        : await tx`update marks set status = 'approved' where year_id = ${data.yearId} and term_id = ${data.termId} and grade_id = ${data.gradeId} returning learner_id`;
      await captureSnapshottedRows(tx, capture, "marks", snapshots, { actorId: me.id, origin: "web" });
      return approved;
    });
    return { ok: true, approved: result.length };
  });

export const getMissingMarks = createServerFn({ method: "GET" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) && me.role !== "teacher") throw new Error("Access denied.");
    const sql = await getSql();
    const learners = await sql<{ id: string; full_name: string; grade_id: string; stream_id: string }>`
      select id, full_name, grade_id, stream_id from learners where status = 'active'`;
    const subjects = await sql<{ id: string; name: string }>`select id, name from subjects order by sort`;
    const allExams = await sql<{ id: string; name: string }>`select id, name from exams order by sort`;
    const assessmentRows = await sql<{ exam_id: string; active: boolean }>`select exam_id, active from term_assessments where year_id = ${data.yearId} and term_id = ${data.termId}`;
    const exams = assessmentRows.length ? allExams.filter((exam) => assessmentRows.some((row) => row.exam_id === exam.id && row.active)) : allExams;
    const marks = await sql<{ learner_id: string; subject_id: string; exam_id: string }>`
      select learner_id, subject_id, exam_id from marks where year_id = ${data.yearId} and term_id = ${data.termId}`;
    const have = new Set(marks.map(m => `${m.learner_id}|${m.subject_id}|${m.exam_id}`));
    const missing: { learner: string; subject: string; exam: string }[] = [];
    for (const l of learners) {
      for (const s of subjects) {
        for (const e of exams) {
          if (!have.has(`${l.id}|${s.id}|${e.id}`)) {
            missing.push({ learner: l.full_name, subject: s.name, exam: e.name });
          }
        }
      }
    }
    return { missing: missing.slice(0, 500), total: missing.length };
  });

function safeAppearance(value: unknown): AppearancePalette {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const next = { ...DEFAULT_APPEARANCE } as AppearancePalette;
  const colorKeys = ["navy", "navy2", "brass", "brassSoft", "paper", "card", "ink", "muted", "line", "good", "warn", "bad", "info"] as const;
  for (const key of colorKeys) {
    const candidate = source[key];
    if (typeof candidate === "string" && /^#[0-9a-f]{6}$/i.test(candidate)) next[key] = candidate;
  }
  if (typeof source.backdropTheme === "string" && PORTAL_BACKDROP_THEME_IDS.includes(source.backdropTheme as typeof PORTAL_BACKDROP_THEME_IDS[number])) {
    next.backdropTheme = source.backdropTheme as AppearancePalette["backdropTheme"];
  }
  next.autoTextContrast = source.autoTextContrast !== false;
  next.textColorCycle = source.textColorCycle !== false && next.autoTextContrast;
  next.tabOpeningBackgrounds = source.tabOpeningBackgrounds !== false;
  { const s = Number(source.tabSplashSeconds); next.tabSplashSeconds = Number.isFinite(s) ? Math.min(10, Math.max(0.5, Math.round(s * 2) / 2)) : 2; }
  return next;
}

export type PortalColorType = { id: string; name: string; colors: AppearancePalette; updatedAt: string };

export const getPortalColorTypes = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can manage portal colour types.");
  const sql = await getSql();
  const rows = await sql<{ id: string; name: string; colorsJson: string; updatedAt: string }>`
    select id, name, colors_json as "colorsJson", updated_at::text as "updatedAt"
    from portal_color_types order by name_key`;
  return rows.map((row) => {
    let parsed: unknown = {};
    try { parsed = JSON.parse(row.colorsJson || "{}"); } catch { parsed = {}; }
    return { id: row.id, name: row.name, colors: safeAppearance(parsed), updatedAt: row.updatedAt };
  });
});

export const savePortalColorType = createServerFn({ method: "POST" })
  .validator((input: { name: string; colors: AppearancePalette }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can save portal colour types.");
    const name = String(data.name || "").trim().replace(/\s+/g, " ").slice(0, 48);
    if (name.length < 2) throw new Error("Enter a colour type name with at least two characters.");
    const nameKey = name.toLocaleLowerCase("en");
    const colors = safeAppearance(data.colors);
    const sql = await getSql();
    const existing = await sql<{ id: string }>`select id from portal_color_types where name_key = ${nameKey} limit 1`;
    if (!existing.length) {
      const count = await sql<{ count: number }>`select count(*) as count from portal_color_types`;
      if (Number(count[0]?.count || 0) >= 40) throw new Error("The saved colour-type limit of 40 has been reached.");
    }
    const id = existing[0]?.id || randomBytes(16).toString("hex");
    await sql`insert into portal_color_types (id, name, name_key, colors_json, updated_at)
      values (${id}, ${name}, ${nameKey}, ${JSON.stringify(colors)}, now())
      on conflict (name_key) do update set name = excluded.name, colors_json = excluded.colors_json, updated_at = now()`;
    const saved = await sql<{ updatedAt: string }>`select updated_at::text as "updatedAt" from portal_color_types where name_key = ${nameKey}`;
    return { id, name, colors, updatedAt: saved[0]?.updatedAt || new Date().toISOString() } satisfies PortalColorType;
  });

export const saveAppearance = createServerFn({ method: "POST" })
  .validator((input: { appearance: AppearancePalette }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can change the portal appearance.");
    const sql = await getSql();
    const appearance = safeAppearance(data.appearance);
    await sql`update welcome_page set appearance_json = ${JSON.stringify(appearance)}, updated_at = now() where id = 1`;
    return { ok: true, appearance };
  });

export const getSuperAdminAppIcon = createServerFn({ method: "GET" })
  .handler(async () => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can manage the app icon.");
    const sql = await getSql();
    const rows = await sql<{ appIconData: string }>`select app_icon_data as "appIconData" from welcome_page where id = 1`;
    return { appIconData: rows[0]?.appIconData ?? "" };
  });

export const saveSuperAdminAppIcon = createServerFn({ method: "POST" })
  .validator((input: { appIconData: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can manage the app icon.");
    const resetToDefault = data.appIconData === "";
    if (!resetToDefault && !isValidSchoolAppIconDataUrl(data.appIconData)) {
      throw new Error("Upload a valid 512 × 512 PNG app icon no larger than 250 KB.");
    }
    const sql = await getSql();
    await sql`update welcome_page set app_icon_data = ${resetToDefault ? "" : data.appIconData}, updated_at = now() where id = 1`;
    return { ok: true, appIconData: resetToDefault ? "" : data.appIconData };
  });

export const getPwaInstallPopupSetting = createServerFn({ method: "GET" })
  .handler(async () => {
    await requireActor();
    const sql = await getSql();
    const rows = await sql<{ enabled: boolean }>`select pwa_install_prompt_enabled as enabled from welcome_page where id = 1`;
    return { enabled: rows[0]?.enabled ?? true };
  });

export const savePwaInstallPopupSetting = createServerFn({ method: "POST" })
  .validator((input: { enabled: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can control the PWA install popup.");
    if (typeof data.enabled !== "boolean") throw new Error("Choose whether the PWA install popup should be shown.");
    const sql = await getSql();
    await sql`update welcome_page set pwa_install_prompt_enabled = ${data.enabled}, updated_at = now() where id = 1`;
    return { ok: true, enabled: data.enabled };
  });

export const saveWelcomePage = createServerFn({ method: "POST" })
  .validator((input: { title: string; subtitle: string; announcement: string; contact: string; logoData?: string; backgroundStart?: string; backgroundEnd?: string; titleSize?: number; animated?: boolean; musicEnabled?: boolean; musicUrl?: string; highlights?: string; certification?: string; footerText?: string; fontFamily?: string; animationStyle?: string; paragraphColoursEnabled?: boolean; paragraphColourInterval?: number; splashDurationSeconds?: number; portalBackgroundDurationSeconds?: number; display?: WelcomeDisplayOptions }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can edit the welcome page.");
    const sql = await getSql();
    const color = (value: string | undefined, fallback: string) => value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    const titleSize = Math.max(28, Math.min(72, Math.round(data.titleSize ?? 48)));
    const paragraphColourInterval = Math.max(2, Math.min(30, Math.round(data.paragraphColourInterval ?? 4)));
    const requestedSplashDuration = Number(data.splashDurationSeconds ?? 10);
    const splashDurationSeconds = Number.isFinite(requestedSplashDuration) ? Math.max(5, Math.min(30, Math.round(requestedSplashDuration))) : 10;
    const requestedPortalBackgroundDuration = Number(data.portalBackgroundDurationSeconds ?? 30);
    const portalBackgroundDurationSeconds = Number.isFinite(requestedPortalBackgroundDuration) ? Math.max(5, Math.min(60, Math.round(requestedPortalBackgroundDuration))) : 30;
    const fontFamily = ["serif", "sans-serif", "Georgia, serif", "Inter, system-ui, sans-serif", "monospace"].includes(data.fontFamily || "") ? data.fontFamily! : "serif";
    const animationStyle = ["aurora", "ribbons", "pulse", "none"].includes(data.animationStyle || "") ? data.animationStyle! : "aurora";
    let musicUrl = (data.musicUrl || "").trim();
    if (musicUrl && !isSupportedMusicSource(musicUrl)) {
      type ParsedMusicPlaylist = { kind?: unknown; genre?: unknown; tracks?: unknown; options?: unknown };
      let parsedPlaylist: ParsedMusicPlaylist | null = null;
      try {
        parsedPlaylist = JSON.parse(musicUrl) as ParsedMusicPlaylist;
      } catch { parsedPlaylist = null; }
      const rawTracks = Array.isArray(parsedPlaylist?.tracks) ? parsedPlaylist.tracks : [];
      const validAutoMusic = parsedPlaylist?.kind === "mukuyu-auto-music";
      const validPlaylist = parsedPlaylist?.kind === "mukuyu-playlist" && rawTracks.length > 0 && rawTracks.length <= 30 && rawTracks.every((raw) => {
        if (!raw || typeof raw !== "object") return false;
        const track = raw as Record<string, unknown>;
        return typeof track.title === "string" && Boolean(track.title.trim()) && typeof track.url === "string" && isSupportedMusicSource(track.url) && (track.fallbackUrl === undefined || (typeof track.fallbackUrl === "string" && isSupportedMusicSource(track.fallbackUrl)));
      });
      if (!validPlaylist && !validAutoMusic || !parsedPlaylist) throw new Error("Use an HTTPS audio source, an uploaded audio file, a supported in-page music provider link, an automatic online music mode, or a playlist of those sources.");
      if (validAutoMusic) {
        const autoGenre = typeof parsedPlaylist.genre === "string" && parsedPlaylist.genre.trim() ? parsedPlaylist.genre.trim().slice(0, 80) : "Mixed";
        musicUrl = JSON.stringify({ kind: "mukuyu-auto-music", genre: autoGenre, options: normalizeMusicOptions(parsedPlaylist.options) });
      } else {
      const playlistGenre = typeof parsedPlaylist.genre === "string" && parsedPlaylist.genre.trim() ? parsedPlaylist.genre.trim().slice(0, 80) : "Mixed";
      musicUrl = JSON.stringify({
        kind: "mukuyu-playlist",
        genre: playlistGenre,
        tracks: rawTracks.map((raw) => {
          const track = raw as Record<string, unknown>;
          const genre = typeof track.genre === "string" && track.genre.trim() ? track.genre.trim().slice(0, 80) : playlistGenre;
          const fallbackUrl = typeof track.fallbackUrl === "string" ? track.fallbackUrl.trim() : "";
          return {
            title: (track.title as string).trim().slice(0, 160),
            genre,
            url: (track.url as string).trim(),
            ...(fallbackUrl ? { fallbackUrl } : {}),
            ...normalizeMusicAttribution(track),
          };
        }),
        options: normalizeMusicOptions(parsedPlaylist.options),
      });
      }
    }
    if (musicUrl.length > 700000) throw new Error("Keep a playlist under 20 KB or an uploaded audio file under 500 KB.");
    if ((data.logoData || "").length > 350000) throw new Error("Please use a logo smaller than 250 KB.");
    const displayControlsJson = data.display ? JSON.stringify(normalizeWelcomeDisplay(data.display)) : null;
    await sql`
      update welcome_page set title = ${data.title.slice(0,100)}, subtitle = ${data.subtitle.slice(0,160)},
        announcement = ${data.announcement.slice(0,2000)}, contact = ${data.contact.slice(0,200)},
        logo_data = ${data.logoData || ""}, background_start = ${color(data.backgroundStart, "#0e2a4a")},
        background_end = ${color(data.backgroundEnd, "#245b82")}, title_size = ${titleSize}, animated = ${data.animated ?? true},
        music_enabled = ${Boolean(data.musicEnabled && musicUrl)}, music_url = ${musicUrl.slice(0,700000)}, highlights = ${(data.highlights || "").slice(0,3000)}, font_family = ${fontFamily}, animation_style = ${animationStyle}, paragraph_colours_enabled = ${data.paragraphColoursEnabled ?? true}, paragraph_colour_interval = ${paragraphColourInterval}, splash_duration_seconds = ${splashDurationSeconds}, portal_background_duration_seconds = ${portalBackgroundDurationSeconds}, certification = ${(data.certification || "© 2026 Certified").slice(0,200)}, footer_text = ${(data.footerText || "").slice(0,1000)}, display_controls_json = coalesce(${displayControlsJson}, display_controls_json), updated_at = now() where id = 1`;
    return { ok: true };
  });

async function spotifyAccessToken() {
  if (spotifyTokenCache && spotifyTokenCache.expiresAt > Date.now() + 60_000) return spotifyTokenCache.accessToken;
  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("Spotify search is not configured. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET as server-only deployment secrets.");
  }
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { authorization: `Basic ${credentials}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    spotifyTokenCache = null;
    if (response.status === 401 || response.status === 400) throw new Error("Spotify rejected the app credentials. Check the server-side Client ID and Client Secret.");
    throw new Error(`Spotify authentication is temporarily unavailable (${response.status}).`);
  }
  const payload = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof payload.access_token !== "string" || !payload.access_token || typeof payload.expires_in !== "number") {
    throw new Error("Spotify returned an incomplete authentication response.");
  }
  spotifyTokenCache = { accessToken: payload.access_token, expiresAt: Date.now() + payload.expires_in * 1000 };
  return payload.access_token;
}

export const searchSpotifyCatalog = createServerFn({ method: "GET" })
  .validator((input: { query: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can search Spotify from Music Studio.");
    const query = typeof data.query === "string" ? data.query.trim().slice(0, 100) : "";
    if (query.length < 2) throw new Error("Enter at least two characters to search Spotify.");
    const token = await spotifyAccessToken();
    const response = await fetch(spotifyTrackSearchUrl(query, "KE"), {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      if (response.status === 401) {
        spotifyTokenCache = null;
        throw new Error("Spotify rejected the search token. Check the app credentials and try again.");
      }
      if (response.status === 403) throw new Error("Spotify denied this app's catalog access. Check its Developer Mode eligibility and account requirements.");
      if (response.status === 429) throw new Error("Spotify is receiving too many searches right now. Wait a moment and try again.");
      throw new Error(`Spotify catalog search failed (${response.status}).`);
    }
    return normalizeSpotifyTrackResults(await response.json());
  });

async function soundCloudAccessToken() {
  if (soundCloudTokenCache && soundCloudTokenCache.expiresAt > Date.now() + 60_000) return soundCloudTokenCache.accessToken;
  const clientId = process.env.SOUNDCLOUD_CLIENT_ID?.trim();
  const clientSecret = process.env.SOUNDCLOUD_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("SoundCloud catalog search is not configured. Add SOUNDCLOUD_CLIENT_ID and SOUNDCLOUD_CLIENT_SECRET as server-only deployment secrets.");
  }
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch("https://secure.soundcloud.com/oauth/token", {
    method: "POST",
    headers: { authorization: `Basic ${credentials}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    soundCloudTokenCache = null;
    if (response.status === 401 || response.status === 400) throw new Error("SoundCloud rejected the app credentials. Check the server-side Client ID and Client Secret.");
    throw new Error(`SoundCloud authentication is temporarily unavailable (${response.status}).`);
  }
  const payload = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof payload.access_token !== "string" || !payload.access_token || typeof payload.expires_in !== "number") {
    throw new Error("SoundCloud returned an incomplete authentication response.");
  }
  soundCloudTokenCache = { accessToken: payload.access_token, expiresAt: Date.now() + payload.expires_in * 1000 };
  return payload.access_token;
}

export const searchMusicCatalog = createServerFn({ method: "GET" })
  .validator((input: { provider: MusicCatalogProvider; query: string }) => input)
  .handler(async ({ data }): Promise<MusicCatalogResult[]> => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can search music catalogs from Music Studio.");
    const provider = data.provider;
    if (provider !== "YouTube" && provider !== "SoundCloud" && provider !== "Jamendo" && provider !== "Internet Archive") throw new Error("Choose a supported music source.");
    const query = typeof data.query === "string" ? data.query.trim().slice(0, 100) : "";
    if (query.length < 2) throw new Error("Enter at least two characters to search music.");

    if (provider === "YouTube") {
      const apiKey = process.env.YOUTUBE_API_KEY?.trim();
      if (!apiKey) throw new Error("YouTube catalog search is not configured. Add YOUTUBE_API_KEY as a server-only deployment secret. You can still paste a YouTube link into the playlist.");
      const response = await fetch(youtubeSearchUrl(query, apiKey), { signal: AbortSignal.timeout(8_000) });
      if (!response.ok) {
        if (response.status === 403) throw new Error("YouTube denied this search. Check the API key, enabled YouTube Data API, key restrictions, and daily quota.");
        throw new Error(`YouTube catalog search failed (${response.status}).`);
      }
      return normalizeYouTubeSearchResults(await response.json());
    }

    if (provider === "SoundCloud") {
      const token = await soundCloudAccessToken();
      const response = await fetch(soundCloudSearchUrl(query), {
        headers: { authorization: `OAuth ${token}` },
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        if (response.status === 401) { soundCloudTokenCache = null; throw new Error("SoundCloud rejected the search token. Check the app credentials and try again."); }
        if (response.status === 403) throw new Error("SoundCloud denied catalog access. Check that your registered app is approved for public track search.");
        if (response.status === 429) throw new Error("SoundCloud is receiving too many searches right now. Wait a moment and try again.");
        throw new Error(`SoundCloud catalog search failed (${response.status}).`);
      }
      return normalizeSoundCloudSearchResults(await response.json());
    }

    if (provider === "Internet Archive") {
      const response = await fetch(internetArchiveSearchUrl(query), { signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error(`Internet Archive search failed (${response.status}).`);
      const results = normalizeInternetArchiveResults(await response.json());
      const playable = await Promise.all(results.map(async (result) => {
        try {
          const metadataResponse = await fetch(`https://archive.org/metadata/${encodeURIComponent(result.id)}`, { signal: AbortSignal.timeout(6_000) });
          if (!metadataResponse.ok) return null;
          const metadata = await metadataResponse.json() as { files?: unknown };
          const files = Array.isArray(metadata.files) ? metadata.files : [];
          const candidate = files
            .filter((file): file is Record<string, unknown> => Boolean(file) && typeof file === "object")
            .map((file) => ({ name: typeof file.name === "string" ? file.name : "", format: typeof file.format === "string" ? file.format.toLowerCase() : "", size: Number(file.size) || 0 }))
            .filter((file) => /^(mp3|vbr mp3|ogg vorbis|oga|m4a|aac)$/.test(file.format) && file.name && file.size > 0 && file.size < 150_000_000)
            .sort((a, b) => (a.format === "mp3" ? -1 : 0) - (b.format === "mp3" ? -1 : 0) || a.size - b.size)[0];
          const playbackUrl = candidate ? safeInternetArchiveFileUrl(result.id, candidate.name) : "";
          return playbackUrl ? { ...result, playbackUrl } : null;
        } catch {
          return null;
        }
      }));
      return playable.filter((result): result is MusicCatalogResult => Boolean(result));
    }

    const clientId = process.env.JAMENDO_CLIENT_ID?.trim();
    if (!clientId) throw new Error("Jamendo catalog search is not configured. Add JAMENDO_CLIENT_ID as a server-only deployment setting. You can still paste a supported provider link into the playlist.");
    const response = await fetch(jamendoSearchUrl(query, clientId), { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error("Jamendo rejected the client ID. Check the server-side Jamendo developer app settings.");
      if (response.status === 429) throw new Error("Jamendo is receiving too many searches right now. Wait a moment and try again.");
      throw new Error(`Jamendo catalog search failed (${response.status}).`);
    }
    return normalizeJamendoSearchResults(await response.json());
  });

export const searchAutomaticMusic = createServerFn({ method: "GET" })
  .validator((input: { genre?: string }) => input)
  .handler(async ({ data }): Promise<MusicCatalogResult[]> => {
    await requireActor();
    const genre = typeof data.genre === "string" ? data.genre.trim().slice(0, 60) : "Mixed";
    const response = await fetch(genre && genre !== "Mixed" ? internetArchiveGenreSearchUrl(genre) : internetArchiveSearchUrl("music"), { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`Automatic music search failed (${response.status}).`);
    const results = normalizeInternetArchiveResults(await response.json());
    const playable = await Promise.all(results.map(async (result) => {
      try {
        const metadataResponse = await fetch(`https://archive.org/metadata/${encodeURIComponent(result.id)}`, { signal: AbortSignal.timeout(6_000) });
        if (!metadataResponse.ok) return null;
        const metadata = await metadataResponse.json() as { files?: unknown };
        const files = Array.isArray(metadata.files) ? metadata.files : [];
        const candidate = files.filter((file): file is Record<string, unknown> => Boolean(file) && typeof file === "object")
          .map((file) => ({ name: typeof file.name === "string" ? file.name : "", format: typeof file.format === "string" ? file.format.toLowerCase() : "", size: Number(file.size) || 0 }))
          .filter((file) => /^(mp3|vbr mp3|ogg vorbis|oga|m4a|aac)$/.test(file.format) && file.name && file.size > 0 && file.size < 150_000_000)
          .sort((a, b) => (a.format === "mp3" ? -1 : 0) - (b.format === "mp3" ? -1 : 0) || a.size - b.size)[0];
        const playbackUrl = candidate ? safeInternetArchiveFileUrl(result.id, candidate.name) : "";
        return playbackUrl ? { ...result, playbackUrl } : null;
      } catch {
        return null;
      }
    }));
    return playable.filter((result): result is MusicCatalogResult => Boolean(result));
  });

export const getWelcomePage = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  const groupRows = await sql<{ enabled: boolean; url: string; label: string }>`select whatsapp_group_enabled as enabled, whatsapp_group_url as url, whatsapp_group_label as label from school_profile where id = 1`;
  const group = groupRows[0];
  const whatsappInvite = {
    whatsappGroupEnabled: Boolean(group?.enabled),
    whatsappGroupUrl: group?.url ?? "",
    whatsappGroupLabel: group?.label ?? "",
  };
  const rows = await sql<{ title: string; subtitle: string; announcement: string; contact: string; showLogo: boolean; logoData: string; backgroundStart: string; backgroundEnd: string; titleSize: number; fontFamily: string; animationStyle: string; animated: boolean; musicEnabled: boolean; musicUrl: string; highlights: string; certification: string; footerText: string; appearanceJson: string; displayControlsJson: string; paragraphColoursEnabled: boolean; paragraphColourInterval: number; splashDurationSeconds: number; portalBackgroundDurationSeconds: number }>`select title, subtitle, announcement, contact, show_logo as "showLogo", logo_data as "logoData", background_start as "backgroundStart", background_end as "backgroundEnd", title_size as "titleSize", animated, music_enabled as "musicEnabled", music_url as "musicUrl", highlights, certification, footer_text as "footerText", appearance_json as "appearanceJson", display_controls_json as "displayControlsJson", font_family as "fontFamily", animation_style as "animationStyle", paragraph_colours_enabled as "paragraphColoursEnabled", paragraph_colour_interval as "paragraphColourInterval", splash_duration_seconds as "splashDurationSeconds", portal_background_duration_seconds as "portalBackgroundDurationSeconds" from welcome_page where id = 1`;
  const row = rows[0];
  if (!row) return { title: "Mukuyu Junior School", subtitle: "Learner Progress Portal", announcement: "", contact: "", showLogo: true, logoData: "", backgroundStart: "#0e2a4a", backgroundEnd: "#245b82", titleSize: 48, fontFamily: "serif", animationStyle: "aurora", animated: true, musicEnabled: false, musicUrl: "", highlights: "", certification: "© 2026 Certified", footerText: "", paragraphColoursEnabled: true, paragraphColourInterval: 4, splashDurationSeconds: 10, portalBackgroundDurationSeconds: 30, appearance: DEFAULT_APPEARANCE, display: DEFAULT_WELCOME_DISPLAY, ...whatsappInvite };
  const actor = await readActor();
  const canReadMusic = canReadPortalMusic(actor?.role);
  let parsed: unknown = {};
  let parsedDisplay: unknown = {};
  try { parsed = JSON.parse(row.appearanceJson || "{}"); } catch { parsed = {}; }
  try { parsedDisplay = JSON.parse(row.displayControlsJson || "{}"); } catch { parsedDisplay = {}; }
  return { ...row, ...whatsappInvite, musicEnabled: canReadMusic && row.musicEnabled, musicUrl: canReadMusic ? row.musicUrl : "", appearance: safeAppearance(parsed), display: normalizeWelcomeDisplay(parsedDisplay) };
});

function timeMinutes(value: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return Number.NaN;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return Number.NaN;
  return hours * 60 + minutes;
}

export const setTimetableAdminPermission = createServerFn({ method: "POST" })
  .validator((input: { adminsCanEdit: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can allow or deny timetable editing for admins.");
    const sql = await getSql();
    await sql`insert into timetable_admin_permissions (id, admins_can_edit, updated_by, updated_at) values (1, ${Boolean(data.adminsCanEdit)}, ${me.id}, now()) on conflict (id) do update set admins_can_edit = excluded.admins_can_edit, updated_by = excluded.updated_by, updated_at = now()`;
    return { ok: true, adminsCanEdit: Boolean(data.adminsCanEdit) };
  });

export const setTimetableStaffAssignmentsEnabled = createServerFn({ method: "POST" })
  .validator((input: { enabled: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can allow or prevent staff subject assignments from being used in the timetable.");
    const enabled = Boolean(data.enabled);
    const sql = await getSql();
    await sql`insert into timetable_admin_permissions (id, admins_can_edit, staff_assignments_enabled, updated_by, updated_at) values (1, false, ${enabled}, ${me.id}, now()) on conflict (id) do update set staff_assignments_enabled = excluded.staff_assignments_enabled, updated_by = excluded.updated_by, updated_at = now()`;
    return { ok: true, enabled };
  });

export const saveSubjectConstraint = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; subjectId: string; maxPerDay: number; minDaysPerWeek: number; noAfternoon: boolean; preferredMorning: boolean; avoidConsecutiveDays: boolean; noLastPeriod?: boolean; complexity?: number; placeInOrder?: boolean; distribution?: string; color?: string; notes?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const id = `sc_${data.subjectId}_${data.yearId}_${data.termId}`;
    const complexity = Math.max(1, Math.min(3, Math.trunc(Number(data.complexity ?? 1))));
    await sql`
      insert into subject_constraints (id, year_id, term_id, subject_id, max_per_day, min_days_per_week, no_afternoon, preferred_morning, avoid_consecutive_days, no_last_period, complexity, place_in_order, distribution, color, notes)
      values (${id}, ${data.yearId}, ${data.termId}, ${data.subjectId}, ${Math.max(1, Math.min(8, data.maxPerDay))}, ${Math.max(1, Math.min(5, data.minDaysPerWeek))}, ${Boolean(data.noAfternoon)}, ${Boolean(data.preferredMorning)}, ${Boolean(data.avoidConsecutiveDays)}, ${Boolean(data.noLastPeriod)}, ${complexity}, ${data.placeInOrder !== false}, ${(data.distribution || "").trim().slice(0, 40)}, ${(data.color || "").slice(0, 20)}, ${(data.notes || "").slice(0, 500)})
      on conflict (year_id, term_id, subject_id) do update set
        max_per_day = excluded.max_per_day,
        min_days_per_week = excluded.min_days_per_week,
        no_afternoon = excluded.no_afternoon,
        preferred_morning = excluded.preferred_morning,
        avoid_consecutive_days = excluded.avoid_consecutive_days,
        no_last_period = excluded.no_last_period,
        complexity = excluded.complexity,
        place_in_order = excluded.place_in_order,
        distribution = excluded.distribution,
        color = excluded.color,
        notes = excluded.notes`;
    return { ok: true, id };
  });

export const saveTimetablePeriod = createServerFn({ method: "POST" })
  .validator((input: { id?: string; yearId: string; termId: string; label: string; startTime: string; endTime: string; isBreak?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const label = data.label.trim().slice(0, 40);
    const startTime = data.startTime.trim();
    const endTime = data.endTime.trim();
    if (!label) throw new Error("Enter a period label.");
    if (!Number.isFinite(timeMinutes(startTime)) || !Number.isFinite(timeMinutes(endTime)) || timeMinutes(endTime) <= timeMinutes(startTime)) {
      throw new Error("Enter valid start and end times; the end must be after the start.");
    }
    const sql = await getSql();
    await ensureTimetableDraft(sql, data.yearId, data.termId);
    const valid = await sql`select 1 from academic_years where id = ${data.yearId} union all select 1 from terms where id = ${data.termId}`;
    if (valid.length !== 2) throw new Error("Choose a valid academic year and term.");
    if (data.id) {
      const existing = await sql`select id from timetable_periods where id = ${data.id} and year_id = ${data.yearId} and term_id = ${data.termId}`;
      if (!existing[0]) throw new Error("Timetable period not found.");
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`update timetable_periods set label = ${label}, start_time = ${startTime}, end_time = ${endTime}, is_break = ${Boolean(data.isBreak)} where id = ${data.id}`;
        await captureRowAfterWrite(tx, capture, "timetable_periods", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      });
      return { ok: true, id: data.id };
    }
    const sortRows = await sql<{ n: number }>`select coalesce(max(sort), 0)::int as n from timetable_periods where year_id = ${data.yearId} and term_id = ${data.termId}`;
    const id = newId("period");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into timetable_periods (id, year_id, term_id, label, start_time, end_time, sort, is_break) values (${id}, ${data.yearId}, ${data.termId}, ${label}, ${startTime}, ${endTime}, ${(sortRows[0]?.n ?? 0) + 1}, ${Boolean(data.isBreak)})`;
      await captureRowAfterWrite(tx, capture, "timetable_periods", [id], { actorId: me.id, origin: "web" });
    });
    return { ok: true, id };
  });

export const deleteTimetablePeriod = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const period = await sql<{ year_id: string; term_id: string }>`select year_id, term_id from timetable_periods where id = ${data.id}`;
    if (period[0]) await ensureTimetableDraft(sql, period[0].year_id, period[0].term_id);
    const used = await sql<{ n: number }>`select count(*)::int as n from timetable_entries where period_id = ${data.id}`;
    if ((used[0]?.n ?? 0) > 0) throw new Error("Remove the timetable entries in this period before deleting it.");
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "timetable_periods", "id = $1", [data.id]);
      await tx`delete from timetable_periods where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "timetable_periods", snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const saveTimetableEntry = createServerFn({ method: "POST" })
  .validator((input: { id?: string; yearId: string; termId: string; dayOfWeek: number; periodId: string; gradeId: string; streamId?: string; subjectId: string; teacherUserId: string; room?: string; notes?: string; blockLength?: number; locked?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const dayOfWeek = Number(data.dayOfWeek);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 5) throw new Error("Choose a weekday from Monday to Friday.");
    const blockLength = Math.max(1, Math.min(3, Math.trunc(Number(data.blockLength ?? 1))));
    const room = (data.room ?? "").trim().slice(0, 60);
    const notes = (data.notes ?? "").trim().slice(0, 160);
    const streamId = data.streamId?.trim() || null;
    const locked = Boolean(data.locked);
    const sql = await getSql();
    await ensureTimetableDraft(sql, data.yearId, data.termId);
    if (data.id) {
      const current = await sql<{ year_id: string; term_id: string }>`select year_id, term_id from timetable_entries where id = ${data.id}`;
      if (!current[0]) throw new Error("Timetable entry not found.");
      await ensureTimetableDraft(sql, current[0].year_id, current[0].term_id);
    }
    const periodRows = await sql<{ id: string; sort: number; is_break: boolean; label: string; start_time: string }>`select id, sort, is_break, label, start_time from timetable_periods where year_id = ${data.yearId} and term_id = ${data.termId} order by sort`;
    const periodIndex = periodRows.findIndex((period) => period.id === data.periodId);
    const blockPeriods = periodRows.slice(periodIndex, periodIndex + blockLength);
    if (periodIndex < 0 || blockPeriods.length !== blockLength || blockPeriods.some((period, index) => period.is_break || (index > 0 && period.sort !== blockPeriods[index - 1].sort + 1))) throw new Error("Choose enough consecutive lesson periods for this block; breaks cannot be included.");
    const grade = await sql<{ id: string }>`select id from grades where id = ${data.gradeId}`;
    const subject = await sql<{ id: string; name: string; short_name: string }>`select id, name, short_name from subjects where id = ${data.subjectId}`;
    const teacher = await sql<{ id: string; role: string; full_name: string }>`select id, role, full_name from users where id = ${data.teacherUserId} and active = true`;
    if (!grade[0] || !subject[0]) throw new Error("Choose a valid grade and subject.");
    if (!teacher[0] || !["teacher", "admin", "super_admin"].includes(teacher[0].role)) throw new Error("Choose an active teacher, admin, or super admin.");
    if (streamId) {
      const stream = await sql`select id from streams where id = ${streamId} and grade_id = ${data.gradeId}`;
      if (!stream[0]) throw new Error("The selected stream does not belong to the selected grade.");
    }
    const ruleRows = await sql<{ no_afternoon: boolean; no_last_period: boolean; max_per_day: number }>`select no_afternoon, no_last_period, max_per_day from subject_constraints where year_id = ${data.yearId} and term_id = ${data.termId} and subject_id = ${data.subjectId}`;
    const maths = /math/i.test(`${subject[0].short_name} ${subject[0].name}`);
    const noAfternoon = ruleRows[0]?.no_afternoon ?? maths;
    const noLast = Boolean(ruleRows[0]?.no_last_period);
    const maxPerDay = ruleRows[0]?.max_per_day ?? 2;
    const lunch = periodRows.find((period) => period.is_break && /lunch/i.test(period.label));
    const afternoon = (period: { sort: number; start_time: string }) => lunch ? period.sort > lunch.sort : period.start_time >= "13:00";
    if (noAfternoon && blockPeriods.some(afternoon)) throw new Error(`${subject[0].name} cannot be taught after lunch. Choose a morning or pre-lunch period.`);
    const lessons = periodRows.filter((period) => !period.is_break);
    const lessonPositionBySort = new Map(lessons.map((period, index) => [period.sort, index]));
    if (noLast && blockPeriods.some((period) => period.id === lessons[lessons.length - 1]?.id)) throw new Error(`${subject[0].name} cannot be placed on the last lesson of the day.`);
    const targetSorts = new Set(blockPeriods.map((period) => period.sort));
    const conflicts = await sql<{ id: string; teacher_user_id: string; grade_id: string; stream_id: string | null; subject_id: string; room: string; block_length: number; sort: number }>`select e.id, e.teacher_user_id, e.grade_id, e.stream_id, e.subject_id, e.room, e.block_length, p.sort from timetable_entries e join timetable_periods p on p.id = e.period_id where e.year_id = ${data.yearId} and e.term_id = ${data.termId} and e.day_of_week = ${dayOfWeek} and (${data.id || ""} = '' or e.id <> ${data.id || ""})`;
    let sameSubject = blockLength;
    for (const other of conflicts) {
      const otherSorts = new Set(Array.from({ length: Math.max(1, Math.min(other.block_length || 1, 3)) }, (_, index) => other.sort + index));
      const overlap = [...targetSorts].some((sort) => otherSorts.has(sort));
      if (other.subject_id === data.subjectId && other.grade_id === data.gradeId && (other.stream_id === streamId || other.stream_id == null || streamId == null)) sameSubject += other.block_length || 1;
      if (!overlap) continue;
      if (other.teacher_user_id === data.teacherUserId) throw new Error(`${teacher[0].full_name} is already teaching another lesson during this block.`);
      if (room && other.room && other.room.toLowerCase() === room.toLowerCase()) throw new Error(`Room ${room} is already in use during this block.`);
      if (other.grade_id === data.gradeId && (other.stream_id === null || streamId === null || other.stream_id === streamId)) throw new Error("This class or grade-wide slot is already occupied during this block.");
    }
    const teacherContract = await sql<{ min_rest_periods: number }>`select min_rest_periods from teacher_contracts where year_id = ${data.yearId} and term_id = ${data.termId} and teacher_user_id = ${data.teacherUserId}`;
    const minRestPeriods = Number(teacherContract[0]?.min_rest_periods ?? 0);
    if (minRestPeriods > 0) {
      const targetPositions = [...targetSorts].map((sort) => lessonPositionBySort.get(sort)).filter((position): position is number => position != null);
      const startPosition = Math.min(...targetPositions);
      const endPosition = Math.max(...targetPositions);
      const tooClose = conflicts.some((other) => {
        if (other.teacher_user_id !== data.teacherUserId) return false;
        const otherSorts = Array.from({ length: Math.max(1, Math.min(other.block_length || 1, 3)) }, (_, index) => other.sort + index);
        const otherPositions = otherSorts.map((sort) => lessonPositionBySort.get(sort)).filter((position): position is number => position != null);
        if (!targetPositions.length || !otherPositions.length) return false;
        const otherStart = Math.min(...otherPositions);
        const otherEnd = Math.max(...otherPositions);
        const gap = startPosition > otherEnd ? startPosition - otherEnd - 1 : otherStart > endPosition ? otherStart - endPosition - 1 : -1;
        return gap >= 0 && gap < minRestPeriods;
      });
      if (tooClose) throw new Error(`${teacher[0].full_name} needs ${minRestPeriods} free lesson period(s) between separate blocks. Choose a later period or another day.`);
    }
    if (sameSubject > maxPerDay) throw new Error(`${subject[0].name} would have ${sameSubject} lessons that day. The maximum is ${maxPerDay}.`);
    const linkedRules = await sql<{ left_subject_id: string; right_subject_id: string; relation: string }>`select left_subject_id, right_subject_id, relation from lesson_relations where year_id = ${data.yearId} and term_id = ${data.termId} and grade_id = ${data.gradeId} and (stream_id is null or ${streamId ?? ""} = '' or stream_id = ${streamId})`;
    for (const rule of linkedRules) {
      if (rule.relation !== "not_consecutive" && rule.relation !== "different_day") continue;
      const otherSubjectId = rule.left_subject_id === data.subjectId ? rule.right_subject_id : rule.right_subject_id === data.subjectId ? rule.left_subject_id : "";
      if (!otherSubjectId) continue;
      const linked = conflicts.filter((other) => other.subject_id === otherSubjectId && other.grade_id === data.gradeId && (other.stream_id === null || streamId === null || other.stream_id === streamId));
      if (rule.relation === "different_day" && linked.length) throw new Error(`${subject[0].name} and the linked subject are required on different days.`);
      if (rule.relation === "not_consecutive" && linked.some((other) => {
        const otherSorts = Array.from({ length: Math.max(1, Math.min(other.block_length || 1, 3)) }, (_, index) => other.sort + index);
        return otherSorts.some((sort) => targetSorts.has(sort - 1) || targetSorts.has(sort + 1));
      })) throw new Error(`${subject[0].name} cannot be placed in an adjacent period to its linked subject.`);
    }
    const unavailable = await sql<{ entity_type: string; entity_id: string; period_id: string; level: string }>`select entity_type, entity_id, period_id, coalesce(level, 'off') as level from timetable_availability where year_id = ${data.yearId} and term_id = ${data.termId} and day_of_week = ${dayOfWeek} and available = false`;
    const roomRecord = room ? await sql<{ id: string }>`select id from timetable_rooms where lower(name) = lower(${room})` : [];
    const classStreamIds = (await sql<{ id: string }>`select id from streams where grade_id = ${data.gradeId}`).map((stream) => stream.id);
    if (unavailable.some((item) => (item.level || "off") === "off" && blockPeriods.some((period) => period.id === item.period_id) && ((item.entity_type === "teacher" && item.entity_id === data.teacherUserId) || (item.entity_type === "grade" && item.entity_id === data.gradeId) || (item.entity_type === "stream" && (item.entity_id === streamId || (streamId === null && classStreamIds.includes(item.entity_id)))) || (item.entity_type === "room" && item.entity_id === roomRecord[0]?.id) || (item.entity_type === "subject" && item.entity_id === data.subjectId)))) throw new Error("This lesson overlaps a teacher, class, stream, room, or subject off-time.");
    if (data.id) {
      await withExistingTransactionCapture(sql, async (tx, capture) => {
        const existing = await tx<{ year_id: string; term_id: string }>`select year_id, term_id from timetable_entries where id = ${data.id} for update`;
        if (!existing[0]) throw new Error("Timetable entry not found.");
        const scopes = [
          { yearId: existing[0].year_id, termId: existing[0].term_id },
          { yearId: data.yearId, termId: data.termId },
        ].sort((left, right) => `${left.yearId}:${left.termId}`.localeCompare(`${right.yearId}:${right.termId}`));
        for (const scope of scopes) await ensureTimetableDraft(tx, scope.yearId, scope.termId);
        await tx`update timetable_entries set year_id = ${data.yearId}, term_id = ${data.termId}, day_of_week = ${dayOfWeek}, period_id = ${data.periodId}, grade_id = ${data.gradeId}, stream_id = ${streamId}, subject_id = ${data.subjectId}, teacher_user_id = ${data.teacherUserId}, room = ${room}, notes = ${notes}, block_length = ${blockLength}, locked = ${locked}, updated_at = now() where id = ${data.id}`;
        await captureRowAfterWrite(tx, capture, "timetable_entries", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      });
      return { ok: true, id: data.id };
    }
    const id = newId("tte");
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      await ensureTimetableDraft(tx, data.yearId, data.termId);
      await tx`insert into timetable_entries (id, year_id, term_id, day_of_week, period_id, grade_id, stream_id, subject_id, teacher_user_id, room, notes, block_length, locked, created_by) values (${id}, ${data.yearId}, ${data.termId}, ${dayOfWeek}, ${data.periodId}, ${data.gradeId}, ${streamId}, ${data.subjectId}, ${data.teacherUserId}, ${room}, ${notes}, ${blockLength}, ${locked}, ${me.id})`;
      await captureRowAfterWrite(tx, capture, "timetable_entries", [id], { actorId: me.id, origin: "web" });
    });
    return { ok: true, id };
  });

export const deleteTimetableEntry = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const entry = await sql<{ year_id: string; term_id: string }>`select year_id, term_id from timetable_entries where id = ${data.id}`;
    if (entry[0]) await ensureTimetableDraft(sql, entry[0].year_id, entry[0].term_id);
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "timetable_entries", "id = $1", [data.id]);
      await tx`delete from timetable_entries where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "timetable_entries", snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const clearTimetableEntries = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const cleared = await withExistingTransactionCapture(sql, async (tx, capture) => {
      await ensureTimetableDraft(tx, data.yearId, data.termId);
      const entries = await tx<{ id: string }>`select id from timetable_entries where year_id = ${data.yearId} and term_id = ${data.termId}`;
      if (!entries.length) return 0;
      const snapshots = await snapshotSyncRows(tx, capture, "timetable_entries", "year_id = $1 and term_id = $2", [data.yearId, data.termId]);
      await captureTimetableVersion(tx, data.yearId, data.termId, "Before clearing scheduled lessons", me.id);
      await tx`delete from timetable_entries where year_id = ${data.yearId} and term_id = ${data.termId}`;
      await captureSnapshottedRows(tx, capture, "timetable_entries", snapshots, { actorId: me.id, origin: "web" });
      return entries.length;
    });
    return { ok: true, cleared };
  });

export const emailTimetable = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; recipientIds: string[]; pdfBase64: string; fileName: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const ids = [...new Set(data.recipientIds)].filter(Boolean).slice(0, 100);
    if (!ids.length) throw new Error("Select at least one teacher email recipient.");
    const pdfBase64 = data.pdfBase64.replace(/^data:application\/pdf;base64,/, "").trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(pdfBase64) || pdfBase64.length > 8_000_000) throw new Error("The generated PDF is invalid or too large to email.");
    const fileName = (data.fileName || "mukuyu-timetable.pdf").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
    const sql = await getSql();
    const recipients = await sql<{ id: string; email: string; full_name: string }>`select id, email, full_name from users where id = any(${ids}::text[]) and active = true and role in ('teacher','admin','super_admin') order by full_name`;
    if (recipients.length !== ids.length) throw new Error("One or more selected recipients are no longer active teaching staff.");
    const year = await sql<{ name: string }>`select name from academic_years where id = ${data.yearId}`;
    const term = await sql<{ name: string }>`select name from terms where id = ${data.termId}`;
    const subject = `Mukuyu timetable · ${year[0]?.name ?? data.yearId} ${term[0]?.name ?? data.termId}`;
    const body = `Hello {name},\n\nAttached is the Mukuyu School timetable for ${year[0]?.name ?? data.yearId}, ${term[0]?.name ?? data.termId}.\n\nPlease contact the school office if a lesson or room needs correction.`;
    let sent = 0;
    let failed = 0;
    const failures: string[] = [];
    for (const recipient of recipients) {
      const result = await sendEmail(recipient.email, subject, body.replace("{name}", recipient.full_name), [{ filename: fileName, content: pdfBase64 }]);
      await sql`insert into mail_outbox (id, to_email, subject, body) values (${newId("mail")}, ${recipient.email}, ${subject}, ${result.sent ? "Timetable PDF sent successfully." : `Timetable PDF email failed: ${result.reason}`})`;
      if (result.sent) sent++;
      else { failed++; failures.push(`${recipient.full_name}: ${result.reason}`); }
    }
    return { ok: true, sent, failed, failures };
  });

export const emailPersonalTimetable = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; recipientId: string; pdfBase64: string; classPdfBase64?: string; fileName: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const pdfBase64 = data.pdfBase64.replace(/^data:application\/pdf;base64,/, "").trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(pdfBase64) || pdfBase64.length > 8_000_000) throw new Error("The generated teacher PDF is invalid or too large to email.");
    const classPdfBase64 = (data.classPdfBase64 ?? "").replace(/^data:application\/pdf;base64,/, "").trim();
    if (classPdfBase64 && (!/^[A-Za-z0-9+/=]+$/.test(classPdfBase64) || classPdfBase64.length > 8_000_000)) throw new Error("The generated class timetable pack is invalid or too large to email.");
    const fileName = (data.fileName || "teacher-timetable.pdf").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
    const sql = await getSql();
    const recipient = await sql<{ id: string; email: string; full_name: string }>`select id, email, full_name from users where id = ${data.recipientId} and active = true and role in ('teacher','admin','super_admin')`;
    if (!recipient[0]) throw new Error("The selected teacher is no longer active or cannot receive a timetable.");
    const year = await sql<{ name: string }>`select name from academic_years where id = ${data.yearId}`;
    const term = await sql<{ name: string }>`select name from terms where id = ${data.termId}`;
    const period = `${year[0]?.name ?? data.yearId} ${term[0]?.name ?? data.termId}`;
    const subject = `Your Mukuyu teacher timetable · ${period}`;
    const body = `Hello ${recipient[0].full_name},\n\nAttached is your individual teaching timetable for ${period}. The PDF uses the same arranged timetable grid shown in the Mukuyu website view, with periods across, weekdays down, breaks, rooms, and class details.\n\nPlease contact the school office if a lesson or room needs correction.`;
    const safeTeacherName = recipient[0].full_name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 50);
    const attachments = [{ filename: fileName, content: pdfBase64 }, ...(classPdfBase64 ? [{ filename: `mukuyu-class-timetables-${safeTeacherName}-${period.replace(/[^a-zA-Z0-9._-]+/g, "-")}.pdf`, content: classPdfBase64 }] : [])];
    const result = await sendEmail(recipient[0].email, subject, body, attachments);
    await sql`insert into mail_outbox (id, to_email, subject, body) values (${newId("mail")}, ${recipient[0].email}, ${subject}, ${result.sent ? "Personal teacher timetable PDF sent successfully." : `Personal teacher timetable email failed: ${result.reason}`})`;
    return { ok: true, sent: result.sent ? 1 : 0, failed: result.sent ? 0 : 1, failure: result.sent ? "" : result.reason };
  });

type CommunicationRecipient = { id: string; email: string; fullName: string; role: string };
type CommunicationKind = "notification" | "newsletter" | "parent_message";

async function communicationClass(sql: SqlHandle, me: Me, streamId: string) {
  const streams = await sql<{ id: string; gradeId: string; gradeName: string; streamName: string }>`
    select s.id, s.grade_id as "gradeId", g.name as "gradeName", s.name as "streamName"
    from streams s join grades g on g.id = s.grade_id where s.id = ${streamId}`;
  const stream = streams[0];
  if (!stream) throw new Error("Choose a current class or stream.");
  if (!isAdmin(me.role)) {
    const assignment = await sql<{ id: string }>`
      select a.id from assignments a where a.user_id = ${me.id}
        and a.kind in ('class_teacher','subject_teacher','hod','dos')
        and (a.grade_id is null or a.grade_id = ${stream.gradeId})
        and (a.stream_id is null or a.stream_id = ${stream.id}) limit 1`;
    if (me.role !== "teacher" || !assignment[0]) throw new Error("You may only contact families in a class assigned to you.");
  }
  return stream;
}

async function parentAccountsForStream(sql: SqlHandle, streamId: string): Promise<CommunicationRecipient[]> {
  return sql<CommunicationRecipient>`
    select distinct u.id, u.email, u.full_name as "fullName", u.role
    from users u
    where u.active = true and u.role = 'parent' and (
      exists (select 1 from parent_links pl join learners l on l.id = pl.learner_id
        where pl.parent_user_id = u.id and l.status = 'active' and l.stream_id = ${streamId})
      or exists (select 1 from learners l where l.id = u.learner_id and l.status = 'active' and l.stream_id = ${streamId})
    ) order by u.full_name`;
}

async function familyAccountsForStream(sql: SqlHandle, streamId: string): Promise<CommunicationRecipient[]> {
  return sql<CommunicationRecipient>`
    select distinct u.id, u.email, u.full_name as "fullName", u.role
    from users u
    where u.active = true and (
      (u.role = 'parent' and (
        exists (select 1 from parent_links pl join learners l on l.id = pl.learner_id
          where pl.parent_user_id = u.id and l.status = 'active' and l.stream_id = ${streamId})
        or exists (select 1 from learners l where l.id = u.learner_id and l.status = 'active' and l.stream_id = ${streamId})
      ))
      or (u.role = 'student' and exists (
        select 1 from learners l where l.id = u.learner_id and l.status = 'active' and l.stream_id = ${streamId}
      ))
    ) order by u.full_name`;
}

async function saveCommunication(
  sql: SqlHandle,
  sender: Me,
  recipients: CommunicationRecipient[],
  value: { title: string; body: string; kind: CommunicationKind; scopeLabel: string; toRole?: string | null; toUser?: string | null },
) {
  const recipientIds = [...new Set(recipients.map((recipient) => recipient.id))];
  if (!recipientIds.length) throw new Error("No active recipients were found for this audience.");
  if (recipientIds.length > 10_000) throw new Error("This audience is too large to message in one send.");
  const id = newId("ntf");
  await withExistingTransactionCapture(sql, async (tx, capture) => {
    await tx`insert into notifications (id, from_user, to_role, to_user, title, body, kind, scope_label)
      values (${id}, ${sender.id}, ${value.toRole ?? null}, ${value.toUser ?? null}, ${value.title}, ${value.body}, ${value.kind}, ${value.scopeLabel})`;
    const inserted = await tx<{ user_id: string }>`insert into notification_recipients (notification_id, user_id)
      select ${id}, u.id from users u where u.id = any(${recipientIds}::text[]) and u.active = true
      on conflict (notification_id, user_id) do nothing
      returning user_id`;
    await captureRowAfterWrite(tx, capture, "notifications", [id], { actorId: sender.id, origin: "web" });
    await captureRowsAfterWrite(
      tx,
      capture,
      "notification_recipients",
      inserted.map((row) => [id, row.user_id]),
      { actorId: sender.id, origin: "web" },
    );
  });
  return id;
}

async function optionallyEmailCommunication(sql: SqlHandle, recipients: CommunicationRecipient[], title: string, body: string, alsoEmail: boolean) {
  if (!alsoEmail) return { emailSent: 0, emailFailed: 0, emailRequested: false };
  const portalFooter = await schoolPortalEmailFooter(sql);
  let emailSent = 0;
  let emailFailed = 0;
  for (const recipient of recipients) {
    const learnerReports = recipient.role === "parent" ? await parentReportLinks(sql, recipient.id) : "";
    const reportSection = learnerReports ? `\n\nYour linked children’s report cards:\n${learnerReports}` : "";
    const result = await sendPasswordEmail(recipient.email, title, `${body}\n\n${portalFooter}${reportSection}`);
    if (result.sent) emailSent += 1;
    else emailFailed += 1;
  }
  return { emailSent, emailFailed, emailRequested: true };
}

export const getCommunicationCounts = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  const sql = await getSql();
  const rows = await sql<{ notifications: number; newsletters: number }>`
    select count(*) filter (where n.kind <> 'newsletter' and nr.read_at is null)::int as notifications,
      count(*) filter (where n.kind = 'newsletter' and nr.read_at is null)::int as newsletters
    from notification_recipients nr join notifications n on n.id = nr.notification_id
    where nr.user_id = ${me.id}`;
  return { notifications: Number(rows[0]?.notifications ?? 0), newsletters: Number(rows[0]?.newsletters ?? 0) };
});

export const getCommunicationOptions = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  const sql = await getSql();
  const streams = me.role === "teacher"
    ? await sql<{ id: string; gradeId: string; gradeName: string; streamName: string }>`
      select distinct s.id, s.grade_id as "gradeId", g.name as "gradeName", s.name as "streamName"
      from streams s join grades g on g.id = s.grade_id join assignments a on a.user_id = ${me.id}
      where a.kind in ('class_teacher','subject_teacher','hod','dos')
        and (a.grade_id is null or a.grade_id = s.grade_id) and (a.stream_id is null or a.stream_id = s.id)
      order by g.name, s.name`
    : isAdmin(me.role)
      ? await sql<{ id: string; gradeId: string; gradeName: string; streamName: string }>`
        select s.id, s.grade_id as "gradeId", g.name as "gradeName", s.name as "streamName"
        from streams s join grades g on g.id = s.grade_id order by g.level, s.sort`
      : [];
  const people = me.role === "teacher"
    ? await sql<{ id: string; fullName: string; role: string }>`
      select distinct u.id, u.full_name as "fullName", u.role from users u
      where u.active = true and (
        u.role in ('teacher','admin','super_admin') or
        (u.role = 'parent' and (
          exists (select 1 from parent_links pl join learners l on l.id = pl.learner_id join assignments a on a.user_id = ${me.id}
            where pl.parent_user_id = u.id and l.status = 'active' and a.kind in ('class_teacher','subject_teacher','hod','dos')
              and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id))
          or exists (select 1 from learners l join assignments a on a.user_id = ${me.id}
            where l.id = u.learner_id and l.status = 'active' and a.kind in ('class_teacher','subject_teacher','hod','dos')
              and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id))
        )) order by u.full_name limit 2000`
    : isAdmin(me.role)
      ? await sql<{ id: string; fullName: string; role: string }>`
        select id, full_name as "fullName", role from users where active = true
        and (${isTrueSuper(me)} = true or role in ('teacher','admin','super_admin','parent'))
        order by role, full_name limit 5000`
      : [];
  const linkedLearnerIds = me.role === "parent" ? await linkedFamilyLearnerIds(sql, me) : [];
  const parentTeachers = me.role === "parent" && linkedLearnerIds.length
    ? await sql<{ teacherId: string; teacherName: string; learnerId: string; learnerName: string; className: string; assignmentLabel: string }>`
      select distinct u.id as "teacherId", u.full_name as "teacherName", l.id as "learnerId", l.full_name as "learnerName",
        g.name || ' · ' || s.name as "className",
        case when a.kind = 'class_teacher' then 'Class teacher'
          when a.kind = 'dos' then 'Director of Studies'
          when a.kind = 'hod' then 'Head of department'
          else coalesce(sb.name, 'Teacher') end as "assignmentLabel"
      from learners l join grades g on g.id = l.grade_id join streams s on s.id = l.stream_id
      join assignments a on a.kind in ('class_teacher','subject_teacher','hod','dos')
        and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id)
      join users u on u.id = a.user_id and u.active = true and u.role in ('teacher','admin','super_admin')
      left join subjects sb on sb.id = a.subject_id
      where l.status = 'active' and l.id = any(${linkedLearnerIds}::text[])
      order by u.full_name, l.full_name`
    : [];
  return { streams, people, parentTeachers, canWrite: ["teacher", "admin", "super_admin"].includes(me.role), canSendToAllParents: isAdmin(me.role), isSuperAdmin: isTrueSuper(me) };
});

export const listPortalCommunications = createServerFn({ method: "GET" })
  .validator((input: { kind: "notification" | "newsletter" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    return sql<{ id: string; title: string; body: string; kind: CommunicationKind; scopeLabel: string; createdAt: string; readAt: string | null; senderId: string | null; senderName: string; senderEmail: string }>`
      select n.id, n.title, n.body, n.kind, n.scope_label as "scopeLabel", n.created_at as "createdAt",
        nr.read_at as "readAt", n.from_user as "senderId", case when n.from_user = 'system-automatic-notifications' then 'SYSTEM AUTOMATIC NOTIFICATIONS' else coalesce(u.full_name, 'School staff') end as "senderName", coalesce(u.email, '') as "senderEmail"
      from notification_recipients nr join notifications n on n.id = nr.notification_id
      left join users u on u.id = n.from_user
      where nr.user_id = ${me.id} and (${data.kind} = 'newsletter' and n.kind = 'newsletter'
        or ${data.kind} = 'notification' and n.kind <> 'newsletter')
      order by n.created_at desc limit 200`;
  });

export const listSentCommunications = createServerFn({ method: "GET" })
  .validator((input: { kind: "notification" | "newsletter" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    return sql<{ id: string; title: string; body: string; kind: CommunicationKind; scopeLabel: string; createdAt: string; senderName: string; recipientCount: number; readCount: number }>`
      select n.id, n.title, n.body, n.kind, n.scope_label as "scopeLabel", n.created_at as "createdAt",
        case when n.from_user = 'system-automatic-notifications' then 'SYSTEM AUTOMATIC NOTIFICATIONS' else coalesce(author.full_name, 'Former user') end as "senderName",
        (select count(*)::int from notification_recipients nr where nr.notification_id = n.id) as "recipientCount",
        (select count(*)::int from notification_recipients nr where nr.notification_id = n.id and nr.read_at is not null) as "readCount"
      from notifications n left join users author on author.id = n.from_user
      where (${isTrueSuper(me)} = true or n.from_user = ${me.id}) and
        ((${data.kind} = 'newsletter' and n.kind = 'newsletter') or (${data.kind} = 'notification' and n.kind <> 'newsletter'))
      order by n.created_at desc limit 200`;
  });

export const markCommunicationRead = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const rows = await withSyncCapture(sql, async (tx, capture) => {
      const updated = await tx<{ notification_id: string }>`update notification_recipients set read_at = coalesce(read_at, now())
        where notification_id = ${data.id} and user_id = ${me.id} returning notification_id`;
      if (updated[0]) {
        await captureRowAfterWrite(tx, capture, "notification_recipients", [data.id, me.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
      }
      return updated;
    });
    if (!rows[0]) throw new Error("This message is not addressed to your account.");
    return { ok: true };
  });

export const markPortalCommunicationsRead = createServerFn({ method: "POST" })
  .validator((input: { ids: string[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!Array.isArray(data.ids)) throw new Error("Choose notifications to mark as read.");
    const ids = [...new Set(data.ids.filter((id) => typeof id === "string").map((id) => id.trim()).filter(Boolean))];
    if (ids.length > 200) throw new Error("Open no more than 200 notifications at a time.");
    if (!ids.length) return { ok: true, readCount: 0 };
    const sql = await getSql();
    const rows = await withSyncCapture(sql, async (tx, capture) => {
      const updated = await tx<{ notificationId: string }>`
        update notification_recipients nr set read_at = coalesce(nr.read_at, now())
        from notifications n
        where n.id = nr.notification_id and nr.user_id = ${me.id}
          and nr.notification_id = any(${ids}::text[]) and n.kind <> 'newsletter'
        returning nr.notification_id as "notificationId"`;
      await captureRowsAfterWrite(
        tx,
        capture,
        "notification_recipients",
        updated.map((row) => [row.notificationId, me.id]),
        { actorId: me.id, origin: "web" },
        { deleteIfMissing: false },
      );
      return updated;
    });
    return { ok: true, readCount: rows.length };
  });

export const replyToCommunication = createServerFn({ method: "POST" })
  .validator((input: { id: string; body: string; recipientId?: string; alsoEmail?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const body = data.body?.trim() ?? "";
    if (!body || body.length > 4000) throw new Error("Write a reply of up to 4,000 characters.");
    const sql = await getSql();
    const original = await sql<{ fromUser: string; title: string; kind: CommunicationKind }>`
      select from_user as "fromUser", title, kind from notifications where id = ${data.id}`;
    if (!original[0]) throw new Error("Notification not found.");
    if (original[0].kind === "newsletter") throw new Error("Newsletters cannot be replied to as notifications.");

    let targetId: string;
    if (original[0].fromUser === me.id) {
      if (!data.recipientId) throw new Error("Choose a recipient for this reply.");
      const recipientRow = await sql<{ userId: string }>`select user_id as "userId" from notification_recipients
        where notification_id = ${data.id} and user_id = ${data.recipientId}`;
      if (!recipientRow[0]) throw new Error("That person did not receive this notification.");
      targetId = data.recipientId;
    } else {
      const recipientRow = await sql<{ userId: string }>`select user_id as "userId" from notification_recipients
        where notification_id = ${data.id} and user_id = ${me.id}`;
      if (!recipientRow[0]) throw new Error("You cannot reply to a notification that was not sent to your account.");
      targetId = original[0].fromUser;
    }
    if (targetId === me.id) throw new Error("Choose another person to reply to.");

    const recipients = await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role
      from users where id = ${targetId} and active = true`;
    if (!recipients[0]) throw new Error("The person you are replying to is no longer active.");
    const title = original[0].title.startsWith("Re: ") ? original[0].title : `Re: ${original[0].title}`;
    const id = await saveCommunication(sql, me, recipients, {
      title,
      body,
      kind: "notification",
      scopeLabel: `Reply to: ${original[0].title}`,
      toRole: recipients[0].role,
      toUser: recipients[0].id,
    });
    const delivery = await optionallyEmailCommunication(sql, recipients, title, body, Boolean(data.alsoEmail));
    return { ok: true, id, ...delivery };
  });

export const listCommunicationReceipts = createServerFn({ method: "GET" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const message = await sql<{ from_user: string }>`select from_user from notifications where id = ${data.id}`;
    if (!message[0]) throw new Error("Message not found.");
    if (!isTrueSuper(me) && message[0].from_user !== me.id) throw new Error("Only the sender or Super Admin can view read receipts.");
    return sql<{ userId: string; fullName: string; role: string; readAt: string | null }>`
      select u.id as "userId", u.full_name as "fullName", u.role, nr.read_at as "readAt"
      from notification_recipients nr join users u on u.id = nr.user_id
      where nr.notification_id = ${data.id} order by nr.read_at desc nulls last, u.full_name`;
  });

export const createPortalNotification = createServerFn({ method: "POST" })
  .validator((input: { title: string; body: string; target: "staff" | "person" | "class_parents" | "all_parents"; targetId?: string; streamId?: string; alsoEmail?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!["teacher", "admin", "super_admin"].includes(me.role)) throw new Error("Only teachers and administrators can send school notifications.");
    const title = data.title.trim();
    const body = data.body.trim();
    if (!title || !body) throw new Error("Enter both a notification title and message.");
    if (title.length > 120 || body.length > 4000) throw new Error("The title or message is too long.");
    const sql = await getSql();
    let recipients: CommunicationRecipient[] = [];
    let toRole: string | null = null;
    let toUser: string | null = null;
    let scopeLabel = "";
    if (data.target === "staff") {
      recipients = await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users
        where active = true and role in ('teacher','admin','super_admin') order by full_name`;
      toRole = "staff";
      scopeLabel = "All teachers and admins";
    } else if (data.target === "all_parents") {
      if (!isAdmin(me.role)) throw new Error("Only an administrator can send a notice to all parents.");
      recipients = await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users where active = true and role = 'parent' order by full_name`;
      toRole = "parent";
      scopeLabel = "All parents";
    } else if (data.target === "class_parents") {
      const stream = await communicationClass(sql, me, data.streamId ?? "");
      recipients = await parentAccountsForStream(sql, stream.id);
      toRole = "parent";
      scopeLabel = `Parents · ${stream.gradeName} · ${stream.streamName}`;
    } else {
      if (!data.targetId) throw new Error("Choose one recipient.");
      const targets = await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users where id = ${data.targetId} and active = true`;
      const target = targets[0];
      if (!target) throw new Error("The selected recipient is no longer active.");
      if (!isTrueSuper(me) && target.role === "student") throw new Error("Only the Super Admin can directly message a student account.");
      if (me.role === "teacher" && target.role === "parent") {
        const relation = await sql<{ id: string }>`select u.id from users u where u.id = ${target.id} and u.role = 'parent' and (
          exists (select 1 from parent_links pl join learners l on l.id = pl.learner_id join assignments a on a.user_id = ${me.id}
            where pl.parent_user_id = u.id and l.status = 'active' and a.kind in ('class_teacher','subject_teacher','hod','dos') and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id))
          or exists (select 1 from learners l join assignments a on a.user_id = ${me.id}
            where l.id = u.learner_id and l.status = 'active' and a.kind in ('class_teacher','subject_teacher','hod','dos') and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id))
        )`;
        if (!relation[0]) throw new Error("You may only contact a parent whose learner is in a class assigned to you.");
      }
      if (me.role === "teacher" && !["teacher", "admin", "super_admin", "parent"].includes(target.role)) throw new Error("That account is outside your notification audience.");
      if (!isTrueSuper(me) && !isAdmin(me.role) && !["teacher", "admin", "super_admin", "parent"].includes(target.role)) throw new Error("That account is outside your notification audience.");
      recipients = [target];
      toRole = target.role;
      toUser = target.id;
      scopeLabel = `Direct · ${target.fullName}`;
    }
    const id = await saveCommunication(sql, me, recipients, { title, body, kind: "notification", scopeLabel, toRole, toUser });
    const delivery = await optionallyEmailCommunication(sql, recipients, title, body, Boolean(data.alsoEmail));
    return { ok: true, id, recipientCount: recipients.length, ...delivery };
  });

export const publishNewsletter = createServerFn({ method: "POST" })
  .validator((input: { title: string; body: string; target: "class_parents" | "all_parents"; streamId?: string; alsoEmail?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!["teacher", "admin", "super_admin"].includes(me.role)) throw new Error("Only teachers and administrators can publish newsletters.");
    const title = data.title.trim();
    const body = data.body.trim();
    if (!title || !body) throw new Error("Enter both a newsletter title and message.");
    if (title.length > 120 || body.length > 8000) throw new Error("The title or newsletter is too long.");
    const sql = await getSql();
    let recipients: CommunicationRecipient[];
    let scopeLabel: string;
    if (data.target === "all_parents") {
      if (!isAdmin(me.role)) throw new Error("Only an administrator can publish a newsletter to all parents.");
      recipients = await sql<CommunicationRecipient>`select u.id, u.email, u.full_name as "fullName", u.role from users u
        where u.active = true and (u.role = 'parent' or (u.role = 'student' and exists (
          select 1 from learners l where l.id = u.learner_id and l.status = 'active'
        ))) order by u.role, u.full_name`;
      scopeLabel = "All parents and students";
    } else {
      const stream = await communicationClass(sql, me, data.streamId ?? "");
      recipients = await familyAccountsForStream(sql, stream.id);
      scopeLabel = `Parents and students · ${stream.gradeName} · ${stream.streamName}`;
    }
    const id = await saveCommunication(sql, me, recipients, { title, body, kind: "newsletter", scopeLabel, toRole: "family" });
    const delivery = await optionallyEmailCommunication(sql, recipients, title, body, Boolean(data.alsoEmail));
    return { ok: true, id, recipientCount: recipients.length, ...delivery };
  });

export const sendParentTeacherMessage = createServerFn({ method: "POST" })
  .validator((input: { learnerId: string; teacherId: string; title: string; body: string; alsoEmail?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "parent") throw new Error("Only a parent account can use this message form.");
    const title = data.title.trim();
    const body = data.body.trim();
    if (!title || !body || title.length > 120 || body.length > 4000) throw new Error("Enter a title and message within the size limits.");
    const sql = await getSql();
    const linkedLearnerIds = await linkedFamilyLearnerIds(sql, me);
    if (!linkedLearnerIds.includes(data.learnerId)) throw new Error("You may only message a teacher about a learner linked to your parent account.");
    const allowed = await sql<{ id: string; fullName: string; learnerName: string; className: string }>`
      select u.id, u.full_name as "fullName", l.full_name as "learnerName", g.name || ' · ' || s.name as "className" from users u
      join assignments a on a.user_id = u.id and a.kind in ('class_teacher','subject_teacher','hod','dos')
      join learners l on l.id = ${data.learnerId} and l.status = 'active'
      join grades g on g.id = l.grade_id join streams s on s.id = l.stream_id
      where u.id = ${data.teacherId} and u.active = true and u.role in ('teacher','admin','super_admin')
        and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id)
      limit 1`;
    if (!allowed[0]) throw new Error("That teacher is not assigned to a learner linked to your parent account.");
    const recipient: CommunicationRecipient[] = await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users where id = ${allowed[0].id}`;
    await saveCommunication(sql, me, recipient, { title, body, kind: "parent_message", scopeLabel: `About ${allowed[0].learnerName} · ${allowed[0].className}`, toRole: "teacher", toUser: allowed[0].id });
    const delivery = await optionallyEmailCommunication(sql, recipient, title, body, Boolean(data.alsoEmail));
    return { ok: true, ...delivery };
  });

export const deleteCommunication = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the Super Admin can remove a school notification or newsletter.");
    const sql = await getSql();
    const deleted = await withSyncCapture(sql, async (tx, capture) => {
      // Recipient tombstones first: after the cascade they are how a
      // former recipient's device learns to drop the inbox row.
      const recipientSnapshots = await snapshotSyncRows(tx, capture, "notification_recipients", "notification_id = $1", [data.id]);
      const notificationSnapshots = await snapshotSyncRows(tx, capture, "notifications", "id = $1", [data.id]);
      await tx`delete from notification_recipients where notification_id = ${data.id}`;
      const rows = await tx<{ id: string }>`delete from notifications where id = ${data.id} returning id`;
      if (rows[0]) {
        await captureSnapshottedRows(tx, capture, "notification_recipients", recipientSnapshots, { actorId: me.id, origin: "web" });
        await captureSnapshottedRows(tx, capture, "notifications", notificationSnapshots, { actorId: me.id, origin: "web" });
      }
      return rows;
    });
    if (!deleted[0]) throw new Error("Message not found.");
    return { ok: true };
  });

export const listNotificationRecipients = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (me.role !== "super_admin" && !me.isDeputy) throw new Error("Only super admin or deputies can view notification recipients.");
  const sql = await getSql();
  return sql<{ id: string; fullName: string; email: string; role: string }>`
    select id, full_name as "fullName", email, role from users
    where active = true order by full_name limit 500`;
});

export const sendNotification = createServerFn({ method: "POST" })
  .validator((input: { title: string; body: string; toRole?: string; toUser?: string; alsoEmail?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me) && !me.isDeputy) throw new Error("Only super admin or deputies can use the legacy notification sender.");
    const title = data.title.trim();
    const body = data.body.trim();
    if (!title || !body || title.length > 120 || body.length > 4000) throw new Error("Enter a title and message within the size limits.");
    const sql = await getSql();
    const recipients = data.toUser
      ? await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users where id = ${data.toUser} and active = true`
      : data.toRole
        ? await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users where role = ${data.toRole} and active = true order by full_name`
        : await sql<CommunicationRecipient>`select id, email, full_name as "fullName", role from users where active = true order by full_name`;
    const id = await saveCommunication(sql, me, recipients, { title, body, kind: "notification", scopeLabel: data.toUser ? "Direct message" : data.toRole ?? "All active members", toRole: data.toRole, toUser: data.toUser });
    return { ok: true, id, ...(await optionallyEmailCommunication(sql, recipients, title, body, Boolean(data.alsoEmail))) };
  });

export const listNotifications = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  const sql = await getSql();
  return sql<{ id: string; title: string; body: string; createdAt: string }>`
    select n.id, n.title, n.body, n.created_at as "createdAt"
    from notification_recipients nr join notifications n on n.id = nr.notification_id
    where nr.user_id = ${me.id} and n.kind <> 'newsletter'
    order by n.created_at desc limit 50`;
});

export const deleteYear = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "super_admin") throw new Error("Only the super admin can delete an academic year.");
    const sql = await getSql();
    const used = await sql`select id from marks where year_id = ${data.id} limit 1`;
    if (used.length) throw new Error("This year has marks. Remove or reassign marks before deleting the year.");
    await withSyncCapture(sql, async (tx, capture) => {
      const termDateSnapshots = await snapshotSyncRows(tx, capture, "term_dates", "year_id = $1", [data.id]);
      const noteSnapshots = await snapshotSyncRows(tx, capture, "term_notes", "year_id = $1", [data.id]);
      const remarkSnapshots = await snapshotSyncRows(tx, capture, "subject_remarks", "year_id = $1", [data.id]);
      const controlSnapshots = await snapshotSyncRows(tx, capture, "mark_controls", "year_id = $1", [data.id]);
      const placementSnapshots = await snapshotSyncRows(tx, capture, "learner_year_placements", "year_id = $1", [data.id]);
      const assessmentSnapshots = await snapshotSyncRows(tx, capture, "term_assessments", "year_id = $1", [data.id]);
      const yearSnapshots = await snapshotSyncRows(tx, capture, "academic_years", "id = $1", [data.id]);
      // term_assessments has no FK to academic_years; remove its rows
      // explicitly so no orphan CAT configuration survives the year.
      await tx`delete from term_assessments where year_id = ${data.id}`;
      await tx`delete from academic_years where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "term_dates", termDateSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "term_notes", noteSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "subject_remarks", remarkSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "mark_controls", controlSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "learner_year_placements", placementSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "term_assessments", assessmentSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "academic_years", yearSnapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const deleteExam = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role)) throw new Error("Only admins can delete CATs.");
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "marks", "exam_id = $1", [data.id]);
      const controlSnapshots = await snapshotSyncRows(tx, capture, "mark_controls", "exam_id = $1", [data.id]);
      const assessmentSnapshots = await snapshotSyncRows(tx, capture, "term_assessments", "exam_id = $1", [data.id]);
      const examSnapshots = await snapshotSyncRows(tx, capture, "exams", "id = $1", [data.id]);
      await tx`delete from marks where exam_id = ${data.id}`;
      // term_assessments has no FK to exams; remove its rows explicitly.
      await tx`delete from term_assessments where exam_id = ${data.id}`;
      await tx`delete from exams where id = ${data.id}`;
      await captureSnapshottedRows(tx, capture, "marks", snapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "mark_controls", controlSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "term_assessments", assessmentSnapshots, { actorId: me.id, origin: "web" });
      await captureSnapshottedRows(tx, capture, "exams", examSnapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

// Native sync administration (S9): super-admin server functions only,
// rendered by the Offline sync card in portal Settings. Settings changes
// never flip a production default by themselves -- the super admin passes
// every value explicitly, and the NATIVE_SYNC_ENABLED=false kill switch
// still overrides.
export const getNativeSyncAdminOverview = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the super admin can view native sync administration.");
  return loadNativeSyncAdminOverview(await getSql(), me);
});

export const designateNativeSyncTestAccount = createServerFn({ method: "POST" })
  .validator((input: { userId: string; note?: string; expiresAt?: string | null }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can designate native sync test accounts.");
    return designateTestAccount(await getSql(), me, data);
  });

export const removeNativeSyncTestAccount = createServerFn({ method: "POST" })
  .validator((input: { userId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can remove native sync test accounts.");
    return removeTestAccount(await getSql(), me, data.userId);
  });

export const updateNativeSyncSettings = createServerFn({ method: "POST" })
  .validator((input: NativeSyncSettingsPatch) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can change native sync settings.");
    return patchNativeSyncSettings(await getSql(), me, data);
  });

export const runNativeSyncMaintenance = createServerFn({ method: "POST" })
  .validator((input: { action: "seed" | "reconcile_report" | "reconcile_repair" | "prune"; dryRun?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the super admin can run native sync maintenance.");
    const sql = await getSql();
    if (data.action === "seed") return seedNativeSyncRowState(sql, { actorId: me.id });
    if (data.action === "reconcile_report") return reconcileNativeSyncRowState(sql, { actorId: me.id });
    if (data.action === "reconcile_repair") return reconcileNativeSyncRowState(sql, { actorId: me.id, repair: true });
    if (data.action === "prune") return pruneNativeSyncRetention(sql, { actorId: me.id, dryRun: data.dryRun === true });
    throw new Error("Unknown native sync maintenance action.");
  });

export const importMarksExcel = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; examId: string; rows: { admissionNumber?: string; fullName?: string; subject: string; score: number }[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isAdmin(me.role) && me.role !== "teacher") throw new Error("Access denied.");
    if (!data.rows.length || data.rows.length > 5000) throw new Error("Upload between 1 and 5,000 subject marks at a time.");
    const sql = await getSql();
    const year = await sql`select id from academic_years where id = ${data.yearId}`;
    const term = await sql`select id from terms where id = ${data.termId}`;
    const exam = await sql`select id from exams where id = ${data.examId}`;
    if (!year[0] || !term[0] || !exam[0]) throw new Error("Select a valid academic year, term and CAT/exam.");
    const controlRows = await sql<{ entry_allowed: boolean; edit_allowed: boolean; reason: string; deadline_at: string | null; admins_can_enter: boolean; subject_teachers_can_enter: boolean; class_teachers_can_enter: boolean; class_teachers_all_subjects: boolean; admins_can_edit_locked: boolean; subject_teachers_can_edit_locked: boolean; class_teachers_can_edit_locked: boolean }>`select entry_allowed, edit_allowed, reason, deadline_at::text as deadline_at, admins_can_enter, subject_teachers_can_enter, class_teachers_can_enter, class_teachers_all_subjects, admins_can_edit_locked, subject_teachers_can_edit_locked, class_teachers_can_edit_locked from mark_controls where year_id = ${data.yearId} and term_id = ${data.termId} and exam_id = ${data.examId}`;
    const control = controlRows[0] ?? { entry_allowed: true, edit_allowed: true, reason: "", deadline_at: null, admins_can_enter: true, subject_teachers_can_enter: true, class_teachers_can_enter: true, class_teachers_all_subjects: true, admins_can_edit_locked: false, subject_teachers_can_edit_locked: false, class_teachers_can_edit_locked: false };
    const bypass = isPowerful(me);
    const deadlinePassed = Boolean(control.deadline_at && new Date(control.deadline_at).getTime() <= Date.now());
    const markControl: MarkControl = { yearId: data.yearId, termId: data.termId, examId: data.examId, entryAllowed: control.entry_allowed && !deadlinePassed, editAllowed: control.edit_allowed && !deadlinePassed, reason: control.reason ?? "", deadlineAt: control.deadline_at, adminsCanEnter: control.admins_can_enter, subjectTeachersCanEnter: control.subject_teachers_can_enter, classTeachersCanEnter: control.class_teachers_can_enter, classTeachersAllSubjects: control.class_teachers_all_subjects, adminsCanEditLocked: control.admins_can_edit_locked, subjectTeachersCanEditLocked: control.subject_teachers_can_edit_locked, classTeachersCanEditLocked: control.class_teachers_can_edit_locked };
    const placedAtYear = new Map((await learnersAtYear(sql, data.yearId)).map((placed) => [placed.id, placed]));
    const assignments = await sql<Assignment>`select id, user_id as "userId", kind, grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId" from assignments where user_id = ${me.id}`;
    const availableSubjects = await sql<{ id: string; name: string; short_name: string }>`select id, name, short_name from subjects order by sort`;
    const activeLearners = await sql<{ id: string; full_name: string; admission_number: string | null; grade_id: string; stream_id: string }>`select id, full_name, admission_number, grade_id, stream_id from learners where status = 'active'`;
    const normalizeName = (value: string) => value.trim().toUpperCase().replace(/\s+/g, " ");
    const byAdmission = new Map(activeLearners.flatMap((learner) => learner.admission_number?.trim() ? [[learner.admission_number.trim().toUpperCase(), learner] as const] : []));
    const byId = new Map(activeLearners.map((learner) => [learner.id, learner] as const));
    const namedLearners = activeLearners.map((learner) => ({ id: learner.id, fullName: learner.full_name }));
    const byName = new Map<string, typeof activeLearners>();
    activeLearners.forEach((learner) => {
      const key = normalizeName(learner.full_name);
      byName.set(key, [...(byName.get(key) ?? []), learner]);
    });
    const fuzzyNameCache = new Map<string, string | null>();
    const findFuzzyLearner = (name: string) => {
      const key = normalizeName(name);
      if (!fuzzyNameCache.has(key)) {
        const matched = matchLearnerName(name, namedLearners, { minimumSimilarity: 0.65, ambiguityMargin: 0.08 });
        fuzzyNameCache.set(key, matched?.id ?? null);
      }
      const learnerId = fuzzyNameCache.get(key);
      return learnerId ? byId.get(learnerId) : undefined;
    };
    let saved = 0;
    const errors: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < data.rows.length; i += 1) {
      const row = data.rows[i];
      const line = i + 2;
      const admission = (row.admissionNumber ?? "").trim().toUpperCase();
      const fullName = normalizeName(row.fullName ?? "");
      if (!admission && !fullName) { errors.push(`Row ${line}: provide either an admission number or learner name.`); continue; }
      const rawScore = Number(row.score);
      if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > 100) { errors.push(`Row ${line}: score must be between 0 and 100.`); continue; }
      // Stored marks are integers (manual entry rounds); round once here
      // so the stored value, audit log and unchanged check all agree.
      const score = Math.round(rawScore);
      const nameMatches = fullName ? (byName.get(fullName) ?? []) : [];
      const found = admission ? byAdmission.get(admission) : nameMatches.length === 1 ? nameMatches[0] : nameMatches.length > 1 ? undefined : fullName ? findFuzzyLearner(row.fullName ?? "") : undefined;
      if (!found) {
        if (nameMatches.length > 1) errors.push(`Row ${line}: learner name '${row.fullName}' matches more than one active learner; use an admission number.`);
        else if (admission) errors.push(`Row ${line}: admission number ${admission} was not found.`);
        else errors.push(`Row ${line}: learner name '${row.fullName}' did not uniquely match an active learner at the 65% spelling threshold. Check the spelling or provide an admission number.`);
        continue;
      }
      const at = placedAtYear.get(found.id);
      const learner = at ? { ...found, grade_id: at.gradeId, stream_id: at.streamId } : found;
      if (admission && fullName && fullName !== normalizeName(learner.full_name) && !matchLearnerName(row.fullName ?? "", [{ id: learner.id, fullName: learner.full_name }], { minimumSimilarity: 0.65 })) {
        errors.push(`Row ${line}: learner name does not match admission ${admission} by at least 65%; verify both fields.`); continue;
      }
      const subjectName = row.subject.trim();
      const matchedSubject = resolveSubjectHeader(subjectName, availableSubjects.map((subject) => ({ id: subject.id, name: subject.name, shortName: subject.short_name })));
      if (!matchedSubject) { errors.push(`Row ${line}: subject '${subjectName}' was not recognized or is ambiguous. Use the subject name or short name shown in the portal.`); continue; }
      const key = `${learner.id}|${matchedSubject.id}`;
      if (seen.has(key)) { errors.push(`Row ${line}: duplicate learner/subject row.`); continue; }
      seen.add(key);
      const existing = await sql<{ score: number }>`select score from marks where learner_id = ${learner.id} and subject_id = ${matchedSubject.id} and exam_id = ${data.examId} and year_id = ${data.yearId} and term_id = ${data.termId}`;
      if (existing.length && Number(existing[0].score) === score) continue; // unchanged: not an edit
      const learnerScope = { id: learner.id, roll: 0, fullName: learner.full_name, gender: "", gradeId: learner.grade_id, streamId: learner.stream_id, status: "active", publicCode: "", admissionNumber: learner.admission_number, cohortYear: "" } satisfies Learner;
      const locked = existing.length > 0 ? !markControl.editAllowed : !markControl.entryAllowed;
      const roleAllowed = canEnterMark(me, assignments, learnerScope, matchedSubject.id, markControl, existing.length > 0 && locked);
      const lockedOverrideAllowed = !locked || canEnterMark(me, assignments, learnerScope, matchedSubject.id, markControl, true);
      if (!bypass && (!roleAllowed || !lockedOverrideAllowed)) { errors.push(`Row ${line}: you are not permitted to enter or edit this subject/class for this CAT. ${deadlinePassed ? "The deadline has passed. Contact the Super Admin or a Deputy Super Admin." : ""}`); continue; }
      await withSyncCapture(sql, async (tx, capture) => {
        await tx`
          insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id, updated_by)
          values (${learner.id}, ${matchedSubject.id}, ${data.examId}, ${score}, ${data.yearId}, ${data.termId}, ${learner.grade_id}, ${learner.stream_id}, ${me.id})
          on conflict (learner_id, subject_id, exam_id, year_id, term_id) do update set score = ${score}, grade_id = ${learner.grade_id}, stream_id = ${learner.stream_id}, status = 'recorded', updated_by = ${me.id}, updated_at = now()`;
        await recordMarkAudit(tx, me, { action: existing.length ? "edited" : "entered", source: "spreadsheet", learnerId: learner.id, learnerName: learner.full_name, subjectId: matchedSubject.id, subjectName: matchedSubject.name, examId: data.examId, yearId: data.yearId, termId: data.termId, oldScore: existing.length ? Number(existing[0].score) : null, newScore: score });
        await captureRowAfterWrite(tx, capture, "marks", [learner.id, matchedSubject.id, data.examId, data.yearId, data.termId], { actorId: me.id, origin: "import" });
      });
      saved++;
    }
    return { ok: true, saved, errors };
  });


async function captureTimetableVersion(sql: Sql, yearId: string, termId: string, label: string, userId: string) {
  const periods = await sql`select * from timetable_periods where year_id = ${yearId} and term_id = ${termId} order by sort`;
  const entries = await sql`select * from timetable_entries where year_id = ${yearId} and term_id = ${termId} order by day_of_week, period_id`;
  const id = newId("ttv");
  await sql`insert into timetable_versions (id, year_id, term_id, label, payload_json, created_by) values (${id}, ${yearId}, ${termId}, ${label.slice(0, 120)}, ${JSON.stringify({ periods, entries })}, ${userId})`;
  return id;
}

async function ensureTimetableDraft(sql: Sql, yearId: string, termId: string) {
  await sql`insert into timetable_state (year_id, term_id, published) values (${yearId}, ${termId}, false) on conflict (year_id, term_id) do nothing`;
  const state = await sql`select published from timetable_state where year_id = ${yearId} and term_id = ${termId} for update`;
  if (state[0]?.published) throw new Error("This timetable is published and read-only. Unpublish it before making changes.");
}

type TimetableIssue = { severity: "error" | "warning"; message: string; fix?: { kind: "repair" | "reset_distribution" | "relax_rest" | "raise_teacher_limit" | "raise_subject_max_day"; label: string; requirementId?: string; teacherUserId?: string; subjectId?: string } };
const TIMETABLE_DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

async function timetableBundle(sql: Sql, yearId: string, termId: string) {
  const periods = await sql<{ id: string; sort: number; isBreak: boolean; label: string; startTime: string; endTime: string }>`select id, sort, is_break as "isBreak", label, start_time as "startTime", end_time as "endTime" from timetable_periods where year_id = ${yearId} and term_id = ${termId} order by sort`;
  const subjects = await sql<{ id: string; name: string; short_name: string }>`select id, name, short_name from subjects`;
  const grades = await sql<{ id: string; name: string; level: number }>`select id, name, level from grades`;
  const streams = await sql<{ id: string; name: string; grade_id: string }>`select id, name, grade_id from streams`;
  const teachers = await sql<{ id: string; full_name: string }>`select id, full_name from users`;
  const rules = await sql<{ subject_id: string; max_per_day: number; min_days_per_week: number; no_afternoon: boolean; preferred_morning: boolean; avoid_consecutive_days: boolean; no_last_period: boolean; complexity: number; place_in_order: boolean; double_count: number | null; max_before_break: number }>`select subject_id, max_per_day, min_days_per_week, no_afternoon, preferred_morning, avoid_consecutive_days, no_last_period, complexity, place_in_order, double_count, coalesce(max_before_break, 3) as max_before_break from subject_constraints where year_id = ${yearId} and term_id = ${termId}`;
  const availability = await sql<{ entity_type: string; entity_id: string; day_of_week: number; period_id: string; level: "off" | "avoid" | "prefer" }>`select entity_type, entity_id, day_of_week, period_id, coalesce(level, 'off') as level from timetable_availability where year_id = ${yearId} and term_id = ${termId} and available = false`;
  const teacherRules = await sql<{ teacher_user_id: string; min_per_day: number; max_per_day: number; max_per_week: number; max_consecutive: number; max_days: number; max_windows: number; min_rest_periods: number }>`select teacher_user_id, coalesce(min_per_day, 0) as min_per_day, max_per_day, max_per_week, max_consecutive, max_days, max_windows, min_rest_periods from teacher_contracts where year_id = ${yearId} and term_id = ${termId}`;
  const classRules = await sql<{ grade_id: string; stream_id: string | null; max_per_day: number; no_gaps: boolean }>`select grade_id, stream_id, max_per_day, no_gaps from class_constraints where year_id = ${yearId} and term_id = ${termId}`;
  const relations = await sql<{ grade_id: string; stream_id: string | null; left_subject_id: string; right_subject_id: string; relation: "before" | "same_day" | "different_day" | "not_consecutive" }>`select grade_id, stream_id, left_subject_id, right_subject_id, relation from lesson_relations where year_id = ${yearId} and term_id = ${termId}`;
  const requirements = await sql<{ id: string; grade_id: string; stream_id: string | null; subject_id: string; teacher_user_id: string; lessons_per_week: number; block_length: number; preferred_room: string; distribution: string; preferred_double_day: number | null; timing_preference: "none" | "before_break" | "before_lunch" }>`select id, grade_id, stream_id, subject_id, teacher_user_id, lessons_per_week, block_length, preferred_room, coalesce(distribution, '') as distribution, preferred_double_day, coalesce(timing_preference, 'none') as timing_preference from timetable_requirements where year_id = ${yearId} and term_id = ${termId}`;
  const assignments = await sql<{ grade_id: string; stream_id: string | null; subject_id: string; user_id: string }>`select distinct a.grade_id, a.stream_id, a.subject_id, a.user_id from assignments a join users u on u.id = a.user_id and u.active = true join subjects s on s.id = a.subject_id join grades g on g.id = a.grade_id left join streams st on st.id = a.stream_id and st.grade_id = a.grade_id where a.kind = 'subject_teacher' and a.subject_id is not null and a.grade_id is not null and (a.stream_id is null or st.id is not null)`;
  const rooms = await sql<{ id: string; name: string; active: boolean; capacity: number }>`select id, name, active, capacity from timetable_rooms`;
  const classSizes = await sql<{ gradeId: string; streamId: string | null; learners: number }>`select grade_id as "gradeId", stream_id as "streamId", count(*)::int as learners from learners where status = 'active' group by grade_id, stream_id`;
  const entries = await sql<{ id: string; day_of_week: number; period_id: string; grade_id: string; stream_id: string | null; subject_id: string; teacher_user_id: string; room: string; block_length: number; locked: boolean; sort: number }>`select e.id, e.day_of_week, e.period_id, e.grade_id, e.stream_id, e.subject_id, e.teacher_user_id, e.room, e.block_length, e.locked, p.sort from timetable_entries e join timetable_periods p on p.id = e.period_id where e.year_id = ${yearId} and e.term_id = ${termId}`;
  const subjectRules: EngineSubjectRule[] = subjects.map((subject) => {
    const row = rules.find((item) => item.subject_id === subject.id);
    const maths = /math/i.test(`${subject.short_name} ${subject.name}`);
    return {
      subjectId: subject.id,
      maxPerDay: row?.max_per_day ?? (maths ? 1 : 2),
      minDaysPerWeek: row?.min_days_per_week ?? 1,
      noAfternoon: row ? Boolean(row.no_afternoon) : maths,
      preferredMorning: row ? Boolean(row.preferred_morning) : maths,
      avoidConsecutiveDays: row ? Boolean(row.avoid_consecutive_days) : false,
      noLastPeriod: Boolean(row?.no_last_period),
      complexity: row?.complexity ?? (maths ? 2 : 1),
      placeInOrder: row ? Boolean(row.place_in_order) : true,
      doubleCount: row?.double_count == null ? null : Number(row.double_count),
      maxBeforeBreak: row ? Number(row.max_before_break) || 3 : 3,
    };
  });
  const roomId = (name: string) => rooms.find((room) => room.name.toLowerCase() === name.toLowerCase())?.id ?? "";
  const cover = (sort: number, block: number) => {
    const sorted = [...periods].sort((a, b) => a.sort - b.sort);
    const start = sorted.find((period) => period.sort === sort);
    if (!start) return { periodIds: [] as string[], sorts: [] as number[] };
    const periodIds = [start.id];
    const sorts = [start.sort];
    for (const period of sorted) {
      if (period.sort <= start.sort || periodIds.length >= block) continue;
      if (period.isBreak || period.sort !== sorts[sorts.length - 1] + 1) break;
      periodIds.push(period.id);
      sorts.push(period.sort);
    }
    return { periodIds, sorts };
  };
  const toPlacement = (entry: typeof entries[number], order = 0, locked = false): EnginePlacement => {
    const covered = cover(entry.sort, Math.max(1, entry.block_length || 1));
    return {
      locked,
      day: entry.day_of_week,
      periodId: entry.period_id,
      periodIds: covered.periodIds.length ? covered.periodIds : [entry.period_id],
      sorts: covered.sorts.length ? covered.sorts : [entry.sort],
      unit: { id: entry.id, gradeId: entry.grade_id, streamId: entry.stream_id, subjectId: entry.subject_id, teacherUserId: entry.teacher_user_id, room: entry.room, roomId: roomId(entry.room), block: Math.max(1, entry.block_length || 1), order },
    };
  };
  const names = {
    day: (day: number) => TIMETABLE_DAYS[day] ?? `Day ${day}`,
    teacher: (id: string) => teachers.find((teacher) => teacher.id === id)?.full_name ?? "Teacher",
    subject: (id: string) => subjects.find((subject) => subject.id === id)?.name ?? "Subject",
    classLabel: (gradeId: string, streamId: string | null) => {
      const grade = grades.find((item) => item.id === gradeId);
      const stream = streams.find((item) => item.id === streamId);
      return `${grade?.level ?? ""}${stream?.name ?? grade?.name ?? "Class"}`;
    },
    period: (id: string) => periods.find((period) => period.id === id)?.label ?? "Period",
  };
  return { periods, subjects, streams, availability, subjectRules, teacherRules, classRules, relations, requirements, assignments, rooms, classSizes, entries, roomId, toPlacement, names };
}

async function timetableIssues(sql: Sql, yearId: string, termId: string): Promise<TimetableIssue[]> {
  const bundle = await timetableBundle(sql, yearId, termId);
  const placements = bundle.entries.map((entry, index) => bundle.toPlacement(entry, index, Boolean(entry.locked)));
  return auditTimetable({
    periods: bundle.periods,
    placements,
    availability: bundle.availability.map((item) => ({ entityType: item.entity_type, entityId: item.entity_id, day: item.day_of_week, periodId: item.period_id, level: item.level === "avoid" || item.level === "prefer" ? item.level : "off", streamGradeId: item.entity_type === "stream" ? bundle.streams.find((stream) => stream.id === item.entity_id)?.grade_id : undefined })),
    subjectRules: bundle.subjectRules,
    teacherRules: bundle.teacherRules.map((rule) => ({ teacherUserId: rule.teacher_user_id, minPerDay: rule.min_per_day, maxPerDay: rule.max_per_day, maxPerWeek: rule.max_per_week, maxConsecutive: rule.max_consecutive, maxDays: rule.max_days, maxWindows: rule.max_windows, minRestPeriods: rule.min_rest_periods })),
    classRules: bundle.classRules.map((rule) => ({ gradeId: rule.grade_id, streamId: rule.stream_id, maxPerDay: rule.max_per_day, noGaps: Boolean(rule.no_gaps) })),
    relations: bundle.relations.map((relation) => ({ gradeId: relation.grade_id, streamId: relation.stream_id, leftSubjectId: relation.left_subject_id, rightSubjectId: relation.right_subject_id, relation: relation.relation })),
    requirements: bundle.requirements.map((requirement) => ({ id: requirement.id, gradeId: requirement.grade_id, streamId: requirement.stream_id, subjectId: requirement.subject_id, teacherUserId: requirement.teacher_user_id, lessonsPerWeek: requirement.lessons_per_week, blockLength: requirement.block_length, distribution: requirement.distribution, preferredDoubleDay: requirement.preferred_double_day, timingPreference: requirement.timing_preference })),
    rooms: bundle.rooms.map((room) => ({ name: room.name, active: Boolean(room.active), capacity: Number(room.capacity) || 0 })),
    classSizes: bundle.classSizes.map((item) => ({ gradeId: item.gradeId, streamId: item.streamId, learners: Number(item.learners) || 0 })),
    assignments: bundle.assignments.map((item) => ({ gradeId: item.grade_id, streamId: item.stream_id, subjectId: item.subject_id, teacherUserId: item.user_id })),
    names: bundle.names,
  });
}

async function subjectTeacherCoverage(sql: Sql, yearId: string, termId: string) {
  const assignments = await sql<{ grade_id: string; grade_name: string; stream_id: string | null; stream_name: string | null; subject_id: string; subject_name: string; teacher_user_id: string; teacher_name: string }>`
    select distinct a.grade_id, g.name as grade_name, a.stream_id, st.name as stream_name,
      a.subject_id, s.name as subject_name, a.user_id as teacher_user_id, u.full_name as teacher_name
    from assignments a
    join grades g on g.id = a.grade_id
    join subjects s on s.id = a.subject_id
    join users u on u.id = a.user_id and u.active = true
    left join streams st on st.id = a.stream_id and st.grade_id = a.grade_id
    where a.kind = 'subject_teacher' and a.subject_id is not null and a.grade_id is not null
      and (a.stream_id is null or st.id is not null)
    order by g.name, st.name nulls first, s.name, u.full_name`;
  const requirements = await sql<{ grade_id: string; stream_id: string | null; subject_id: string; teacher_user_id: string }>`select grade_id, stream_id, subject_id, teacher_user_id from timetable_requirements where year_id = ${yearId} and term_id = ${termId}`;
  const streams = await sql<{ id: string; grade_id: string }>`select id, grade_id from streams`;
  const matches = (assignment: typeof assignments[number]) => {
    const matching = requirements.filter((requirement) => requirement.grade_id === assignment.grade_id && requirement.subject_id === assignment.subject_id && requirement.teacher_user_id === assignment.teacher_user_id);
    if (assignment.stream_id) return matching.some((requirement) => requirement.stream_id == null || requirement.stream_id === assignment.stream_id);
    if (matching.some((requirement) => requirement.stream_id == null)) return true;
    const gradeStreams = streams.filter((stream) => stream.grade_id === assignment.grade_id).map((stream) => stream.id);
    return gradeStreams.length > 0 && gradeStreams.every((streamId) => matching.some((requirement) => requirement.stream_id === streamId));
  };
  return assignments.map((assignment) => ({
    gradeId: assignment.grade_id,
    grade: assignment.grade_name,
    streamId: assignment.stream_id,
    stream: assignment.stream_name || "Whole grade",
    subjectId: assignment.subject_id,
    subject: assignment.subject_name,
    teacherId: assignment.teacher_user_id,
    teacher: assignment.teacher_name,
    hasWeeklyCard: matches(assignment),
  }));
}

function balancedDistribution(lessons: number) {
  const base = Math.floor(lessons / 5);
  const extra = lessons % 5;
  return Array.from({ length: 5 }, (_, day) => base + (day < extra ? 1 : 0)).filter(Boolean).join("+");
}

async function createMissingAssignmentRequirements(sql: Sql, yearId: string, termId: string, lessonsPerWeek: number) {
  if (!Number.isInteger(lessonsPerWeek) || lessonsPerWeek < 1 || lessonsPerWeek > 15) throw new Error("Default assigned-subject load must be from 1 to 15 periods per week.");
  const coverage = await subjectTeacherCoverage(sql, yearId, termId);
  const missing = coverage.filter((row) => !row.hasWeeklyCard);
  const distribution = balancedDistribution(lessonsPerWeek);
  for (const assignment of missing) {
    await sql`insert into timetable_requirements (id, year_id, term_id, grade_id, stream_id, subject_id, teacher_user_id, lessons_per_week, block_length, preferred_room, distribution)
      values (${newId("ttr")}, ${yearId}, ${termId}, ${assignment.gradeId}, ${assignment.streamId}, ${assignment.subjectId}, ${assignment.teacherId}, ${lessonsPerWeek}, 1, '', ${distribution})
      on conflict do nothing`;
  }
  return { assignments: coverage.length, existing: coverage.length - missing.length, missing: missing.length, created: missing.length, lessonsPerWeek, distribution };
}

export const saveTimetableRoom = createServerFn({ method: "POST" })
  .validator((input: { id?: string; name: string; capacity?: number; roomType?: string; features?: string; active?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const name = data.name.trim().slice(0, 80);
    const capacity = Math.max(0, Math.min(10000, Math.trunc(Number(data.capacity ?? 0))));
    if (!name || !Number.isFinite(capacity)) throw new Error("Enter a room name and valid capacity.");
    const sql = await getSql();
    const duplicate = await sql<{ id: string }>`select id from timetable_rooms where lower(name) = lower(${name}) and (${data.id ?? ""} = '' or id <> ${data.id ?? ""})`;
    if (duplicate.length) throw new Error("A room with that name already exists.");
    const id = data.id || newId("room");
    if (data.id) await sql`update timetable_rooms set name = ${name}, capacity = ${capacity}, room_type = ${(data.roomType ?? "").trim().slice(0, 80)}, features = ${(data.features ?? "").trim().slice(0, 300)}, active = ${data.active ?? true} where id = ${id}`;
    else await sql`insert into timetable_rooms (id, name, capacity, room_type, features, active) values (${id}, ${name}, ${capacity}, ${(data.roomType ?? "").trim().slice(0, 80)}, ${(data.features ?? "").trim().slice(0, 300)}, ${data.active ?? true})`;
    return { ok: true, id };
  });

export const deleteTimetableRoom = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const room = await sql<{ name: string }>`select name from timetable_rooms where id = ${data.id}`;
    if (!room[0]) return { ok: true };
    const used = await sql`select id from timetable_entries where lower(room) = lower(${room[0].name}) limit 1`;
    if (used.length) throw new Error("This room is used by a scheduled lesson. Reassign those lessons first.");
    await sql`delete from timetable_availability where entity_type = 'room' and entity_id = ${data.id}`;
    await sql`delete from timetable_rooms where id = ${data.id}`;
    return { ok: true };
  });

type TimetableAvailabilitySlot = { dayOfWeek: number; periodId: string; level: AvailabilityLevel; note?: string };
type TimetableAvailabilityMap = { yearId: string; termId: string; entityType: "teacher" | "grade" | "stream" | "room" | "subject"; entityId: string; slots: TimetableAvailabilitySlot[] };

async function writeTimetableAvailabilityMap(sql: Sql, userId: string, data: TimetableAvailabilityMap) {
  if (data.slots.length > 80) throw new Error("Too many off-time cells.");
  await ensureTimetableDraft(sql, data.yearId, data.termId);
  let resourceName = "";
  let streamGradeId = "";
  let valid: Record<string, unknown>[] = [];
  if (data.entityType === "teacher") valid = await sql`select id from users where id = ${data.entityId} and active = true and role in ('teacher','admin','super_admin')`;
  if (data.entityType === "grade") valid = await sql`select id from grades where id = ${data.entityId}`;
  if (data.entityType === "stream") {
    const streams = await sql<{ id: string; grade_id: string }>`select id, grade_id from streams where id = ${data.entityId}`;
    valid = streams;
    streamGradeId = streams[0]?.grade_id ?? "";
  }
  if (data.entityType === "room") {
    const rooms = await sql<{ id: string; name: string }>`select id, name from timetable_rooms where id = ${data.entityId} and active = true`;
    valid = rooms;
    resourceName = rooms[0]?.name ?? "";
  }
  if (data.entityType === "subject") valid = await sql`select id from subjects where id = ${data.entityId}`;
  if (!valid.length) throw new Error("Choose an existing active teacher, grade, stream, room, or subject.");
  const bell = await sql<{ id: string; sort: number; is_break: boolean }>`select id, sort, is_break from timetable_periods where year_id = ${data.yearId} and term_id = ${data.termId} order by sort`;
  const byPeriod = new Map(bell.map((period) => [period.id, period]));
  const previousRows = await sql<{ day_of_week: number; period_id: string; note: string }>`select day_of_week, period_id, note from timetable_availability where year_id = ${data.yearId} and term_id = ${data.termId} and entity_type = ${data.entityType} and entity_id = ${data.entityId}`;
  const previousNotes = new Map(previousRows.map((item) => [`${item.day_of_week}:${item.period_id}`, item.note]));
  const normalized = new Map<string, TimetableAvailabilitySlot>();
  for (const slot of data.slots) {
    if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 1 || slot.dayOfWeek > 5) throw new Error("Choose a weekday from Monday to Friday.");
    const period = byPeriod.get(slot.periodId);
    if (!period || period.is_break) throw new Error("Time-off can only be set on a lesson period in this bell schedule.");
    const level: AvailabilityLevel = slot.level === "avoid" || slot.level === "prefer" ? slot.level : "off";
    const key = `${slot.dayOfWeek}:${slot.periodId}`;
    normalized.set(key, { dayOfWeek: slot.dayOfWeek, periodId: slot.periodId, level, note: (slot.note ?? previousNotes.get(key) ?? "").trim().slice(0, 160) });
  }
  const entries = await sql<{ id: string; day_of_week: number; period_id: string; grade_id: string; stream_id: string | null; subject_id: string; teacher_user_id: string; room: string; block_length: number; period_sort: number }>`select e.id, e.day_of_week, e.period_id, e.grade_id, e.stream_id, e.subject_id, e.teacher_user_id, e.room, e.block_length, p.sort as period_sort from timetable_entries e join timetable_periods p on p.id = e.period_id where e.year_id = ${data.yearId} and e.term_id = ${data.termId}`;
  const offSlots = [...normalized.values()].filter((slot) => slot.level === "off");
  const offSortsByDay = new Map<number, Set<number>>();
  for (const slot of offSlots) {
    const sort = byPeriod.get(slot.periodId)!.sort;
    (offSortsByDay.get(slot.dayOfWeek) ?? offSortsByDay.set(slot.dayOfWeek, new Set()).get(slot.dayOfWeek)!).add(sort);
  }
  const conflicts = entries.filter((entry) => {
    const resourceMatches = data.entityType === "teacher" ? entry.teacher_user_id === data.entityId
      : data.entityType === "grade" ? entry.grade_id === data.entityId
        : data.entityType === "stream" ? entry.stream_id === data.entityId || (!entry.stream_id && entry.grade_id === streamGradeId)
          : data.entityType === "subject" ? entry.subject_id === data.entityId
            : Boolean(resourceName && entry.room.trim().toLowerCase() === resourceName.trim().toLowerCase());
    if (!resourceMatches) return false;
    const offSorts = offSortsByDay.get(entry.day_of_week);
    if (!offSorts) return false;
    const length = Math.max(1, Math.min(3, entry.block_length || 1));
    return Array.from({ length }, (_, offset) => entry.period_sort + offset).some((sort) => offSorts.has(sort));
  });
  const conflictIds = [...new Set(conflicts.map((entry) => entry.id))];
  await withExistingTransactionCapture(sql, async (tx, capture) => {
    const entrySnapshots = conflictIds.length
      ? await snapshotSyncRows(tx, capture, "timetable_entries", "id = any($1::text[])", [conflictIds])
      : [];
    if (conflictIds.length) await captureTimetableVersion(tx, data.yearId, data.termId, `Before applying ${data.entityType} off-time`, userId);
    await tx`delete from timetable_availability where year_id = ${data.yearId} and term_id = ${data.termId} and entity_type = ${data.entityType} and entity_id = ${data.entityId}`;
    for (const slot of normalized.values()) {
      await tx`insert into timetable_availability (id, year_id, term_id, entity_type, entity_id, day_of_week, period_id, available, level, note) values (${newId("tav")}, ${data.yearId}, ${data.termId}, ${data.entityType}, ${data.entityId}, ${slot.dayOfWeek}, ${slot.periodId}, false, ${slot.level}, ${slot.note ?? ""}) on conflict (year_id, term_id, entity_type, entity_id, day_of_week, period_id) do update set available = false, level = excluded.level, note = excluded.note`;
    }
    if (conflictIds.length) await tx`delete from timetable_entries where id = any(${conflictIds}::text[])`;
    await captureSnapshottedRows(tx, capture, "timetable_entries", entrySnapshots, { actorId: userId, origin: "web" });
  });
  return { ok: true, saved: normalized.size, removedLessons: conflictIds.length };
}

export const saveTimetableAvailability = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; entityType: "teacher" | "grade" | "stream" | "room" | "subject"; entityId: string; dayOfWeek: number; periodId: string; note?: string; level?: AvailabilityLevel }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const level: AvailabilityLevel = data.level === "avoid" || data.level === "prefer" ? data.level : "off";
    const sql = await getSql();
    const previous = await sql<{ day_of_week: number; period_id: string; level: AvailabilityLevel; note: string }>`select day_of_week, period_id, coalesce(level, 'off') as level, note from timetable_availability where year_id = ${data.yearId} and term_id = ${data.termId} and entity_type = ${data.entityType} and entity_id = ${data.entityId}`;
    const slots: TimetableAvailabilitySlot[] = previous.filter((slot) => slot.day_of_week !== data.dayOfWeek || slot.period_id !== data.periodId).map((slot) => ({ dayOfWeek: slot.day_of_week, periodId: slot.period_id, level: slot.level, note: slot.note }));
    slots.push({ dayOfWeek: data.dayOfWeek, periodId: data.periodId, level, note: data.note });
    return writeTimetableAvailabilityMap(sql, me.id, { yearId: data.yearId, termId: data.termId, entityType: data.entityType, entityId: data.entityId, slots });
  });

export const saveAvailabilityMap = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; entityType: "teacher" | "grade" | "stream" | "room" | "subject"; entityId: string; slots: Array<{ dayOfWeek: number; periodId: string; level: AvailabilityLevel }> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    return writeTimetableAvailabilityMap(sql, me.id, data);
  });

export const deleteTimetableAvailability = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    await sql`delete from timetable_availability where id = ${data.id}`;
    return { ok: true };
  });

export const saveTimetableRequirement = createServerFn({ method: "POST" })
  .validator((input: { id?: string; yearId: string; termId: string; gradeId: string; streamId?: string; subjectId: string; teacherUserId: string; lessonsPerWeek: number; blockLength: number; preferredRoom?: string; distribution?: string; preferredDoubleDay?: number | null; timingPreference?: "none" | "before_break" | "before_lunch" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const count = Math.trunc(Number(data.lessonsPerWeek));
    const block = Math.trunc(Number(data.blockLength));
    const distribution = (data.distribution ?? "").trim().replace(/\s+/g, "").slice(0, 40);
    const preferredDoubleDay = data.preferredDoubleDay == null || Number(data.preferredDoubleDay) === 0 ? null : Math.trunc(Number(data.preferredDoubleDay));
    const timingPreference = data.timingPreference ?? "none";
    if (count < 1 || count > 40 || block < 1 || block > 3) throw new Error("Weekly lessons must be 1–40 and blocks must be 1, 2, or 3 periods.");
    if (preferredDoubleDay != null && (preferredDoubleDay < 1 || preferredDoubleDay > 5 || count < 2)) throw new Error("A selected double lesson needs at least two weekly lessons and a weekday from Monday to Friday.");
    if (!["none", "before_break", "before_lunch"].includes(timingPreference)) throw new Error("Choose a valid lesson timing preference.");
    if (distribution && !isValidDistribution(distribution, count)) throw new Error("Use whole-number blocks from 1–3 that add up to the weekly lesson target, such as 5 lessons as 1+1+1+1+1 or 2+1+1+1.");
    if (!distribution && count % block !== 0) throw new Error("Weekly lesson count must be divisible by the chosen block length, or set an aSc distribution such as 2+1+1+1.");
    const sql = await getSql();
    const valid = await sql`select (select count(*) from academic_years where id = ${data.yearId}) as years, (select count(*) from terms where id = ${data.termId}) as terms, (select count(*) from grades where id = ${data.gradeId}) as grades, (select count(*) from subjects where id = ${data.subjectId}) as subjects, (select count(*) from users where id = ${data.teacherUserId} and active = true and role in ('teacher','admin','super_admin')) as teachers`;
    const v = valid[0] as { years: number; terms: number; grades: number; subjects: number; teachers: number } | undefined;
    if (!v || Number(v.years) !== 1 || Number(v.terms) !== 1 || Number(v.grades) !== 1 || Number(v.subjects) !== 1 || Number(v.teachers) !== 1) throw new Error("One of the selected academic year, term, grade, subject, or teacher is no longer valid.");
    const streamId = data.streamId || null;
    if (streamId) {
      const stream = await sql`select id from streams where id = ${streamId} and grade_id = ${data.gradeId}`;
      if (!stream.length) throw new Error("The selected stream does not belong to the selected grade.");
    }
    const duplicate = data.id ? [] : await sql<{ id: string }>`select id from timetable_requirements where year_id = ${data.yearId} and term_id = ${data.termId} and grade_id = ${data.gradeId} and stream_id is not distinct from ${streamId} and subject_id = ${data.subjectId} and teacher_user_id = ${data.teacherUserId} limit 1`;
    const id = data.id || duplicate[0]?.id || newId("ttr");
    const preferredRoom = (data.preferredRoom ?? "").trim().slice(0, 80);
    if (data.id || duplicate[0]) await sql`update timetable_requirements set year_id = ${data.yearId}, term_id = ${data.termId}, grade_id = ${data.gradeId}, stream_id = ${streamId}, subject_id = ${data.subjectId}, teacher_user_id = ${data.teacherUserId}, lessons_per_week = ${count}, block_length = ${block}, preferred_room = ${preferredRoom}, distribution = ${distribution}, preferred_double_day = ${preferredDoubleDay}, timing_preference = ${timingPreference} where id = ${id}`;
    else await sql`insert into timetable_requirements (id, year_id, term_id, grade_id, stream_id, subject_id, teacher_user_id, lessons_per_week, block_length, preferred_room, distribution, preferred_double_day, timing_preference) values (${id}, ${data.yearId}, ${data.termId}, ${data.gradeId}, ${streamId}, ${data.subjectId}, ${data.teacherUserId}, ${count}, ${block}, ${preferredRoom}, ${distribution}, ${preferredDoubleDay}, ${timingPreference})`;
    return { ok: true, id };
  });

export const deleteTimetableRequirement = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    await sql`delete from timetable_requirements where id = ${data.id}`;
    return { ok: true };
  });

export const inspectTimetableAssignments = createServerFn({ method: "GET" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!me.active) throw new Error("This account is inactive.");
    const sql = await getSql();
    const rows = await subjectTeacherCoverage(sql, data.yearId, data.termId);
    return { assignments: rows, total: rows.length, existing: rows.filter((row) => row.hasWeeklyCard).length, missing: rows.filter((row) => !row.hasWeeklyCard).length };
  });

export const seedTimetableRequirements = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; lessonsPerWeek?: number }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const setting = await sql<{ staff_assignments_enabled: boolean }>`select staff_assignments_enabled from timetable_admin_permissions where id = 1`;
    if (!setting[0]?.staff_assignments_enabled) throw new Error("Staff subject assignments are disabled for timetable use. Ask the super admin to enable them first.");
    const result = await createMissingAssignmentRequirements(sql, data.yearId, data.termId, data.lessonsPerWeek ?? 5);
    return { ok: true, ...result };
  });

export const saveTeacherContract = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; teacherUserId: string; minPerDay?: number; maxPerDay: number; maxPerWeek: number; maxConsecutive: number; maxDays: number; maxWindows: number; minRestPeriods?: number }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const id = `tc_${data.teacherUserId}_${data.yearId}_${data.termId}`;
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.trunc(Number(value))));
    await sql`insert into teacher_contracts (id, year_id, term_id, teacher_user_id, min_per_day, max_per_day, max_per_week, max_consecutive, max_days, max_windows, min_rest_periods) values (${id}, ${data.yearId}, ${data.termId}, ${data.teacherUserId}, ${clamp(data.minPerDay ?? 0, 0, 8)}, ${clamp(data.maxPerDay, 1, 12)}, ${clamp(data.maxPerWeek, 1, 50)}, ${clamp(data.maxConsecutive, 1, 10)}, ${clamp(data.maxDays, 1, 5)}, ${clamp(data.maxWindows, 0, 8)}, ${clamp(data.minRestPeriods ?? 0, 0, 2)}) on conflict (year_id, term_id, teacher_user_id) do update set min_per_day = excluded.min_per_day, max_per_day = excluded.max_per_day, max_per_week = excluded.max_per_week, max_consecutive = excluded.max_consecutive, max_days = excluded.max_days, max_windows = excluded.max_windows, min_rest_periods = excluded.min_rest_periods`;
    return { ok: true };
  });

export const saveClassConstraint = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; gradeId: string; streamId?: string; maxPerDay: number; noGaps: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const streamId = data.streamId || null;
    const existing = await sql<{ id: string }>`select id from class_constraints where year_id = ${data.yearId} and term_id = ${data.termId} and grade_id = ${data.gradeId} and coalesce(stream_id, '') = ${streamId ?? ""}`;
    const id = existing[0]?.id || newId("tcc");
    const maxPerDay = Math.max(1, Math.min(12, Math.trunc(Number(data.maxPerDay))));
    if (existing[0]) await sql`update class_constraints set max_per_day = ${maxPerDay}, no_gaps = ${Boolean(data.noGaps)} where id = ${id}`;
    else await sql`insert into class_constraints (id, year_id, term_id, grade_id, stream_id, max_per_day, no_gaps) values (${id}, ${data.yearId}, ${data.termId}, ${data.gradeId}, ${streamId}, ${maxPerDay}, ${Boolean(data.noGaps)})`;
    return { ok: true };
  });

export const saveLessonRelation = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; gradeId: string; streamId?: string; leftSubjectId: string; rightSubjectId: string; relation: "before" | "same_day" | "different_day" | "not_consecutive" }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    if (data.leftSubjectId === data.rightSubjectId) throw new Error("Choose two different subjects.");
    if (!["before", "same_day", "different_day", "not_consecutive"].includes(data.relation)) throw new Error("Choose a card relation.");
    const sql = await getSql();
    await sql`insert into lesson_relations (id, year_id, term_id, grade_id, stream_id, left_subject_id, right_subject_id, relation) values (${newId("rel")}, ${data.yearId}, ${data.termId}, ${data.gradeId}, ${data.streamId || null}, ${data.leftSubjectId}, ${data.rightSubjectId}, ${data.relation})`;
    return { ok: true };
  });

export const deleteLessonRelation = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    await sql`delete from lesson_relations where id = ${data.id}`;
    return { ok: true };
  });

export const reorderTimetablePeriods = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; orderedIds: string[] }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    await ensureTimetableDraft(sql, data.yearId, data.termId);
    const rows = await sql<{ id: string }>`select id from timetable_periods where year_id = ${data.yearId} and term_id = ${data.termId} order by sort`;
    const current = rows.map((row) => row.id);
    if (current.length !== data.orderedIds.length || current.some((id) => !data.orderedIds.includes(id))) throw new Error("The period order does not match this timetable.");
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "timetable_periods", "year_id = $1 and term_id = $2", [data.yearId, data.termId]);
      await tx`update timetable_periods set sort = -sort where year_id = ${data.yearId} and term_id = ${data.termId}`;
      for (let index = 0; index < data.orderedIds.length; index += 1) {
        await tx`update timetable_periods set sort = ${index + 1} where id = ${data.orderedIds[index]}`;
      }
      await captureScopeAfterWrite(tx, capture, "timetable_periods", "year_id = $1 and term_id = $2", [data.yearId, data.termId], snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true };
  });

export const applyMukuyuBell = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    await ensureTimetableDraft(sql, data.yearId, data.termId);
    const used = await sql`select id from timetable_entries where year_id = ${data.yearId} and term_id = ${data.termId} limit 1`;
    if (used.length) throw new Error("Clear the lessons on this draft before replacing the bell. Locked and placed cards use the current period ids.");
    const bell: Array<[string, string, string, boolean]> = [
      ["1", "08:20", "09:00", false],
      ["2", "09:00", "09:40", false],
      ["First break", "09:40", "09:50", true],
      ["3", "09:50", "10:30", false],
      ["4", "10:30", "11:10", false],
      ["Second break", "11:10", "11:30", true],
      ["5", "11:30", "12:10", false],
      ["6", "12:10", "12:50", false],
      ["Lunch break", "12:50", "14:00", true],
      ["7", "14:00", "14:40", false],
      ["8", "14:40", "15:20", false],
    ];
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "timetable_periods", "year_id = $1 and term_id = $2", [data.yearId, data.termId]);
      await tx`delete from timetable_periods where year_id = ${data.yearId} and term_id = ${data.termId}`;
      for (let index = 0; index < bell.length; index += 1) {
        const [label, start, end, isBreak] = bell[index];
        await tx`insert into timetable_periods (id, year_id, term_id, label, start_time, end_time, sort, is_break) values (${newId("period")}, ${data.yearId}, ${data.termId}, ${label}, ${start}, ${end}, ${index + 1}, ${isBreak})`;
      }
      await captureScopeAfterWrite(tx, capture, "timetable_periods", "year_id = $1 and term_id = $2", [data.yearId, data.termId], snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true, periods: bell.length };
  });

export const validateTimetable = createServerFn({ method: "GET" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!me.active) throw new Error("This account is inactive.");
    const sql = await getSql();
    const issues = await timetableIssues(sql, data.yearId, data.termId);
    return { issues, errors: issues.filter((issue) => issue.severity === "error").length, warnings: issues.filter((issue) => issue.severity === "warning").length };
  });

export const generateTimetable = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; profile?: EngineOptimizationProfile; detectAssignments?: boolean; defaultLessonsPerWeek?: number; previewOnly?: boolean; repair?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    let bundle = await timetableBundle(sql, data.yearId, data.termId);
    if (!bundle.periods.some((period) => !period.isBreak)) throw new Error("Add at least one lesson period before generating a timetable.");
    let assignmentSync: Awaited<ReturnType<typeof createMissingAssignmentRequirements>> | null = null;
    if (data.detectAssignments && !data.previewOnly) {
      const setting = await sql<{ staff_assignments_enabled: boolean }>`select staff_assignments_enabled from timetable_admin_permissions where id = 1`;
      if (!setting[0]?.staff_assignments_enabled) throw new Error("Staff subject assignments are disabled for timetable use. Ask the super admin to enable them first.");
      const publishState = await sql`select published from timetable_state where year_id = ${data.yearId} and term_id = ${data.termId}`;
      if (publishState[0]?.published) throw new Error("Unpublish this timetable before generating a draft.");
      assignmentSync = await createMissingAssignmentRequirements(sql, data.yearId, data.termId, data.defaultLessonsPerWeek ?? 5);
      bundle = await timetableBundle(sql, data.yearId, data.termId);
    }
    if (!bundle.requirements.length) throw new Error("Add weekly lesson requirements before using the automatic generator.");
    for (const requirement of bundle.requirements) {
      if (requirement.preferred_room && !bundle.rooms.some((room) => room.active && room.name.toLowerCase() === requirement.preferred_room.toLowerCase())) throw new Error(`Preferred room ${requirement.preferred_room} is missing or inactive.`);
      if (!isValidDistribution(requirement.distribution, requirement.lessons_per_week)) throw new Error(`${bundle.names.classLabel(requirement.grade_id, requirement.stream_id)} · ${bundle.names.subject(requirement.subject_id)} has an invalid weekly pattern. Edit the lesson card so its 1–3 period blocks add up to ${requirement.lessons_per_week}.`);
    }
    const lockedEntries = bundle.entries.filter((entry) => entry.locked);
    const locked = lockedEntries.map((entry) => bundle.toPlacement(entry, 0, true));
    const lockedPeriodsFor = (requirement: typeof bundle.requirements[number]) => lockedEntries
      .filter((entry) => entry.grade_id === requirement.grade_id && entry.stream_id === requirement.stream_id && entry.subject_id === requirement.subject_id && entry.teacher_user_id === requirement.teacher_user_id)
      .reduce((sum, entry) => sum + Math.max(1, entry.block_length || 1), 0);
    const units = bundle.requirements.flatMap((requirement) => {
      const subjectRuleRow = bundle.subjectRules.find((rule) => rule.subjectId === requirement.subject_id);
      const savedPattern = applyDoubleRule(parseDistribution(requirement.distribution, requirement.lessons_per_week, requirement.block_length), subjectRuleRow?.doubleCount);
      const doubleDay = savedPattern.includes(3) || subjectRuleRow?.doubleCount === 0 ? null : requirement.preferred_double_day;
      const fullPattern = distributionWithDoubleDay(savedPattern, doubleDay);
      const remainingBlocks = subtractLessonPeriods(fullPattern, lockedPeriodsFor(requirement));
      const preferredDoubleCount = remainingBlocks.filter((block) => block >= 2).length;
      return remainingBlocks.map((block, order) => ({
        id: `${requirement.id}:${order}`,
        gradeId: requirement.grade_id,
        streamId: requirement.stream_id,
        subjectId: requirement.subject_id,
        teacherUserId: requirement.teacher_user_id,
        room: requirement.preferred_room,
        roomId: bundle.roomId(requirement.preferred_room),
        block,
        order,
        preferredDay: block >= 2 && preferredDoubleCount === 1 ? doubleDay ?? undefined : undefined,
        timingPreference: requirement.timing_preference,
      }));
    });
    const draft = buildTimetableDraft({
      periods: bundle.periods,
      units,
      availability: bundle.availability.map((item) => ({ entityType: item.entity_type, entityId: item.entity_id, day: item.day_of_week, periodId: item.period_id, level: item.level === "avoid" || item.level === "prefer" ? item.level : "off", streamGradeId: item.entity_type === "stream" ? bundle.streams.find((stream) => stream.id === item.entity_id)?.grade_id : undefined })),
      subjectRules: bundle.subjectRules,
      teacherRules: bundle.teacherRules.map((rule) => ({ teacherUserId: rule.teacher_user_id, minPerDay: rule.min_per_day, maxPerDay: rule.max_per_day, maxPerWeek: rule.max_per_week, maxConsecutive: rule.max_consecutive, maxDays: rule.max_days, maxWindows: rule.max_windows, minRestPeriods: rule.min_rest_periods })),
      classRules: bundle.classRules.map((rule) => ({ gradeId: rule.grade_id, streamId: rule.stream_id, maxPerDay: rule.max_per_day, noGaps: Boolean(rule.no_gaps) })),
      relations: bundle.relations.map((relation) => ({ gradeId: relation.grade_id, streamId: relation.stream_id, leftSubjectId: relation.left_subject_id, rightSubjectId: relation.right_subject_id, relation: relation.relation })),
      locked,
      profile: data.profile ?? "balanced",
      existing: data.repair ? bundle.entries.filter((entry) => !entry.locked).map((entry) => bundle.toPlacement(entry, 0, false)) : undefined,
      attempts: 14,
    });
    const unplaced = draft.unplaced.map((item) => `${bundle.names.subject(item.unit.subjectId)} · ${bundle.names.classLabel(item.unit.gradeId, item.unit.streamId)} (${item.unit.block}-period block): ${item.reason}`);
    const unplacedDetails = draft.unplaced.map((item) => {
      const teacherName = bundle.names.teacher(item.unit.teacherUserId);
      const subjectName = bundle.names.subject(item.unit.subjectId);
      const className = bundle.names.classLabel(item.unit.gradeId, item.unit.streamId);
      const fixes: Array<{ kind: "raise_subject_max_day" | "relax_rest" | "raise_teacher_limit"; label: string; subjectId?: string; teacherUserId?: string }> = [];
      if (item.reasonCode === "subject-max-day") fixes.push({ kind: "raise_subject_max_day", label: `Allow ${subjectName} one more lesson a day`, subjectId: item.unit.subjectId });
      if (item.reasonCode === "teacher-rest") fixes.push({ kind: "relax_rest", label: `Remove ${teacherName}'s rest requirement`, teacherUserId: item.unit.teacherUserId });
      if (["teacher-max-day", "teacher-max-week", "teacher-max-days"].includes(item.reasonCode)) fixes.push({ kind: "raise_teacher_limit", label: `Raise ${teacherName}'s workload limit`, teacherUserId: item.unit.teacherUserId });
      const advice = item.reasonCode === "time-off" ? `Every fitting period for ${subjectName} in ${className} is marked Off. Free one cell in the time-off map, or give the lesson a different shape.`
        : item.reasonCode === "clash" ? `${teacherName} or ${className} is booked in every possible period. Assign a second teacher for one stream, or free a period for ${teacherName}.`
        : item.reasonCode === "afternoon" || item.reasonCode === "last-period" ? `${subjectName} is barred from the periods that are still free. Allow afternoons/last period for it, or free a morning period.`
        : item.reasonCode === "class-max-day" ? `${className} is at its daily lesson maximum. Raise the class maximum per day.`
        : item.reasonCode === "no-fit" ? `A ${item.unit.block}-period double does not fit between breaks. Make it single lessons.`
        : "Loosen the rule shown, then run the automatic fix again.";
      return { text: `${subjectName} · ${className} (${item.unit.block}-period block): ${item.reason}`, advice, fixes };
    });
    const relaxedNotes = draft.relaxed.map((item) => `${bundle.names.day(item.day)} · ${bundle.names.period(item.periodId)} · ${bundle.names.classLabel(item.unit.gradeId, item.unit.streamId)} · ${bundle.names.subject(item.unit.subjectId)}: placed by relaxing a soft rule (${item.reason}).`);
    const preview = draft.placements.map((item) => `${bundle.names.day(item.day)} · ${bundle.names.period(item.periodId)}${item.unit.block > 1 ? ` · ${item.unit.block} consecutive periods` : ""} · ${bundle.names.classLabel(item.unit.gradeId, item.unit.streamId)} · ${bundle.names.subject(item.unit.subjectId)} · ${bundle.names.teacher(item.unit.teacherUserId)}`);
    const requiredPeriods = bundle.requirements.reduce((sum, requirement) => sum + requirement.lessons_per_week, 0);
    const lockedRequirementPeriods = bundle.requirements.reduce((sum, requirement) => sum + lockedPeriodsFor(requirement), 0);
    const placedPeriods = lockedRequirementPeriods + draft.placements.reduce((sum, item) => sum + item.sorts.length, 0);
    const unplacedPeriods = draft.unplaced.reduce((sum, item) => sum + item.unit.block, 0);
    if (data.previewOnly) return { ok: true, previewOnly: true, entries: draft.placements.length, placedPeriods, requiredPeriods, unplacedPeriods, unplaced, unplacedDetails, relaxed: relaxedNotes, dropped: draft.dropped, kept: locked.length, profile: data.profile ?? "balanced", assignmentSync: null, preview };
    if (unplacedPeriods > 0) {
      const firstProblem = unplaced[0] || "one or more required lesson periods could not be placed";
      throw new Error(`${data.repair ? "Automatic repair" : "Automatic generation"} stopped without replacing the current timetable: ${placedPeriods}/${requiredPeriods} required periods fit, but ${unplacedPeriods} remain unplaced. ${firstProblem} Use the preview and apply one of its suggested fixes, then run again.`);
    }
    const state = await sql`select published from timetable_state where year_id = ${data.yearId} and term_id = ${data.termId}`;
    if (state[0]?.published) throw new Error("Unpublish this timetable before replacing it with a generated draft.");
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      const existing = await tx`select id from timetable_entries where year_id = ${data.yearId} and term_id = ${data.termId} limit 1`;
      const snapshots = await snapshotSyncRows(tx, capture, "timetable_entries", "year_id = $1 and term_id = $2", [data.yearId, data.termId]);
      if (existing.length) await captureTimetableVersion(tx, data.yearId, data.termId, data.repair ? "Before automatic fix" : "Before automatic generation", me.id);
      await tx`delete from timetable_entries where year_id = ${data.yearId} and term_id = ${data.termId} and locked = false`;
      for (const item of draft.placements) {
        await tx`insert into timetable_entries (id, year_id, term_id, day_of_week, period_id, grade_id, stream_id, subject_id, teacher_user_id, room, notes, block_length, locked, created_by) values (${newId("tte")}, ${data.yearId}, ${data.termId}, ${item.day}, ${item.periodId}, ${item.unit.gradeId}, ${item.unit.streamId}, ${item.unit.subjectId}, ${item.unit.teacherUserId}, ${item.unit.room}, ${data.repair ? 'Auto-fixed draft' : 'Auto-generated draft'}, ${item.unit.block}, false, ${me.id})`;
      }
      await captureScopeAfterWrite(tx, capture, "timetable_entries", "year_id = $1 and term_id = $2", [data.yearId, data.termId], snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true, previewOnly: false, entries: draft.placements.length, placedPeriods, requiredPeriods, unplacedPeriods, unplaced, unplacedDetails, relaxed: relaxedNotes, dropped: draft.dropped, kept: locked.length, profile: data.profile ?? "balanced", assignmentSync, preview };
  });

const SINGLES = (count: number) => Array.from({ length: count }, () => 1);
function distributionText(blocks: number[]) {
  const text = blocks.join("+");
  return text.length <= 40 ? text : "";
}

export const applySubjectPlan = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; subjectId: string; gradeId?: string; lessonsPerWeek?: number; doubleCount?: number; maxBeforeBreak?: number }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const subject = await sql<{ id: string; name: string; short_name: string }>`select id, name, short_name from subjects where id = ${data.subjectId}`;
    if (!subject[0]) throw new Error("Choose a valid subject.");
    const maths = /math/i.test(`${subject[0].short_name} ${subject[0].name}`);
    const id = `sc_${data.subjectId}_${data.yearId}_${data.termId}`;
    await sql`insert into subject_constraints (id, year_id, term_id, subject_id, max_per_day, min_days_per_week, no_afternoon, preferred_morning, avoid_consecutive_days, no_last_period, complexity, place_in_order, distribution, color, notes)
      values (${id}, ${data.yearId}, ${data.termId}, ${data.subjectId}, ${maths ? 1 : 2}, 1, ${maths}, ${maths}, false, false, ${maths ? 2 : 1}, true, '', '', '')
      on conflict (year_id, term_id, subject_id) do nothing`;
    const current = await sql<{ double_count: number | null }>`select double_count from subject_constraints where year_id = ${data.yearId} and term_id = ${data.termId} and subject_id = ${data.subjectId}`;
    let doubleCount: number | null = current[0]?.double_count == null ? null : Number(current[0].double_count);
    if (data.doubleCount !== undefined) {
      doubleCount = data.doubleCount < 0 ? null : Math.max(0, Math.min(10, Math.trunc(Number(data.doubleCount))));
      await sql`update subject_constraints set double_count = ${doubleCount} where id = ${id}`;
    }
    if (data.maxBeforeBreak !== undefined) {
      await sql`update subject_constraints set max_before_break = ${Math.max(1, Math.min(10, Math.trunc(Number(data.maxBeforeBreak)) || 3))} where id = ${id}`;
    }
    let updated = 0;
    if (data.lessonsPerWeek !== undefined || data.doubleCount !== undefined) {
      const lessons = data.lessonsPerWeek === undefined ? null : Math.trunc(Number(data.lessonsPerWeek));
      if (lessons !== null && (lessons < 1 || lessons > 40)) throw new Error("Lessons per week must be from 1 to 40.");
      const cards = await sql<{ id: string; lessons_per_week: number; distribution: string }>`select id, lessons_per_week, coalesce(distribution, '') as distribution from timetable_requirements where year_id = ${data.yearId} and term_id = ${data.termId} and subject_id = ${data.subjectId} and (${data.gradeId ?? ""} = '' or grade_id = ${data.gradeId ?? ""})`;
      for (const card of cards) {
        const count = lessons ?? card.lessons_per_week;
        let distribution = card.distribution;
        if (doubleCount != null) distribution = distributionText(applyDoubleRule(SINGLES(count), doubleCount));
        else if (lessons !== null && lessons !== card.lessons_per_week) distribution = distributionText(SINGLES(count));
        else if (data.doubleCount !== undefined) distribution = card.distribution;
        if (!isValidDistribution(distribution, count)) distribution = distributionText(SINGLES(count));
        const doubleDay = doubleCount === 0 || count < 2 ? null : undefined;
        if (doubleDay === null) await sql`update timetable_requirements set lessons_per_week = ${count}, distribution = ${distribution}, preferred_double_day = null where id = ${card.id}`;
        else await sql`update timetable_requirements set lessons_per_week = ${count}, distribution = ${distribution} where id = ${card.id}`;
        updated += 1;
      }
    }
    return { ok: true, updated };
  });

export const applyTimetableFix = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; kind: "reset_distribution" | "relax_rest" | "raise_teacher_limit" | "raise_subject_max_day"; requirementId?: string; teacherUserId?: string; subjectId?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    if (data.kind === "relax_rest" && data.teacherUserId) {
      await sql`update teacher_contracts set min_rest_periods = 0 where year_id = ${data.yearId} and term_id = ${data.termId} and teacher_user_id = ${data.teacherUserId}`;
    } else if (data.kind === "raise_teacher_limit" && data.teacherUserId) {
      const rows = await sql<{ total: number }>`select coalesce(sum(lessons_per_week), 0)::int as total from timetable_requirements where year_id = ${data.yearId} and term_id = ${data.termId} and teacher_user_id = ${data.teacherUserId}`;
      const total = Math.min(50, Number(rows[0]?.total ?? 0));
      const perDay = Math.min(12, Math.ceil(total / 5) + 1);
      const id = `tc_${data.teacherUserId}_${data.yearId}_${data.termId}`;
      await sql`insert into teacher_contracts (id, year_id, term_id, teacher_user_id, max_per_day, max_per_week, max_consecutive, max_days, max_windows, min_rest_periods) values (${id}, ${data.yearId}, ${data.termId}, ${data.teacherUserId}, ${perDay}, ${Math.max(1, total)}, 4, 5, 3, 0)
        on conflict (year_id, term_id, teacher_user_id) do update set max_per_week = greatest(teacher_contracts.max_per_week, excluded.max_per_week), max_per_day = greatest(teacher_contracts.max_per_day, excluded.max_per_day)`;
    } else if (data.kind === "raise_subject_max_day" && data.subjectId) {
      const id = `sc_${data.subjectId}_${data.yearId}_${data.termId}`;
      await sql`insert into subject_constraints (id, year_id, term_id, subject_id, max_per_day, min_days_per_week, no_afternoon, preferred_morning, avoid_consecutive_days, no_last_period, complexity, place_in_order, distribution, color, notes)
        values (${id}, ${data.yearId}, ${data.termId}, ${data.subjectId}, 3, 1, false, false, false, false, 1, true, '', '', '')
        on conflict (year_id, term_id, subject_id) do update set max_per_day = least(8, subject_constraints.max_per_day + 1)`;
    } else if (data.kind === "reset_distribution" && data.requirementId) {
      const rows = await sql<{ lessons_per_week: number }>`select lessons_per_week from timetable_requirements where id = ${data.requirementId}`;
      if (rows[0]) await sql`update timetable_requirements set distribution = ${distributionText(SINGLES(Number(rows[0].lessons_per_week)))}, preferred_double_day = null where id = ${data.requirementId}`;
    } else throw new Error("That fix needs more details.");
    return { ok: true };
  });

export const publishTimetable = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string; effectiveFrom: string; label?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.effectiveFrom)) throw new Error("Choose a valid timetable effective date.");
    const sql = await getSql();
    const issues = await timetableIssues(sql, data.yearId, data.termId);
    const errors = issues.filter((issue) => issue.severity === "error");
    if (errors.length) throw new Error(`Resolve ${errors.length} timetable conflict(s) before publishing. ${errors[0].message}`);
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      await captureTimetableVersion(tx, data.yearId, data.termId, data.label?.trim() || `Published ${data.effectiveFrom}`, me.id);
      await tx`insert into timetable_state (year_id, term_id, published, effective_from, published_at, updated_at) values (${data.yearId}, ${data.termId}, true, ${data.effectiveFrom}, now(), now()) on conflict (year_id, term_id) do update set published = true, effective_from = excluded.effective_from, published_at = now(), updated_at = now()`;
      // Publishing changes which devices may hold these lessons.
      await appendRescopeMarker(tx, capture, me.id, "timetable_published");
    });
    return { ok: true, issues };
  });

export const unpublishTimetable = createServerFn({ method: "POST" })
  .validator((input: { yearId: string; termId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`update timetable_state set published = false, updated_at = now() where year_id = ${data.yearId} and term_id = ${data.termId}`;
      await appendRescopeMarker(tx, capture, me.id, "timetable_unpublished");
    });
    return { ok: true };
  });

export const restoreTimetableVersion = createServerFn({ method: "POST" })
  .validator((input: { versionId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    await requireTimetableEditor(me);
    const sql = await getSql();
    const version = await sql<{ id: string; year_id: string; term_id: string; label: string; payload_json: string }>`select id, year_id, term_id, label, payload_json from timetable_versions where id = ${data.versionId}`;
    if (!version[0]) throw new Error("Timetable version not found.");
    const state = await sql`select published from timetable_state where year_id = ${version[0].year_id} and term_id = ${version[0].term_id}`;
    if (state[0]?.published) throw new Error("Unpublish this timetable before restoring an older version.");
    let payload: { periods?: Array<Record<string, unknown>>; entries?: Array<Record<string, unknown>> };
    try { payload = JSON.parse(version[0].payload_json); } catch { throw new Error("This saved timetable version is invalid."); }
    let skippedDeletedTeacherEntries = 0;
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      const periodSnapshots = await snapshotSyncRows(tx, capture, "timetable_periods", "year_id = $1 and term_id = $2", [version[0].year_id, version[0].term_id]);
      const entrySnapshots = await snapshotSyncRows(tx, capture, "timetable_entries", "year_id = $1 and term_id = $2", [version[0].year_id, version[0].term_id]);
      await captureTimetableVersion(tx, version[0].year_id, version[0].term_id, "Before restoring a version", me.id);
      await tx`delete from timetable_entries where year_id = ${version[0].year_id} and term_id = ${version[0].term_id}`;
      for (const row of payload.periods ?? []) {
        await tx`insert into timetable_periods (id, year_id, term_id, label, start_time, end_time, sort, is_break) values (${String(row.id)}, ${version[0].year_id}, ${version[0].term_id}, ${String(row.label)}, ${String(row.start_time)}, ${String(row.end_time)}, ${Number(row.sort) || 1}, ${Boolean(row.is_break)}) on conflict (id) do update set label = excluded.label, start_time = excluded.start_time, end_time = excluded.end_time, sort = excluded.sort, is_break = excluded.is_break`;
      }
      const periodIds = (payload.periods ?? []).map((row) => String(row.id));
      if (periodIds.length) await tx`delete from timetable_periods where year_id = ${version[0].year_id} and term_id = ${version[0].term_id} and not (id = any(${periodIds}::text[]))`;
      else await tx`delete from timetable_periods where year_id = ${version[0].year_id} and term_id = ${version[0].term_id}`;
      for (const row of payload.entries ?? []) {
        const teacherUserId = String(row.teacher_user_id ?? "");
        const teacher = await tx<{ id: string }>`select id from users where id = ${teacherUserId}`;
        if (!teacher[0]) { skippedDeletedTeacherEntries += 1; continue; }
        await tx`insert into timetable_entries (id, year_id, term_id, day_of_week, period_id, grade_id, stream_id, subject_id, teacher_user_id, room, notes, block_length, locked, created_by) values (${String(row.id)}, ${version[0].year_id}, ${version[0].term_id}, ${Number(row.day_of_week)}, ${String(row.period_id)}, ${String(row.grade_id)}, ${row.stream_id == null ? null : String(row.stream_id)}, ${String(row.subject_id)}, ${String(row.teacher_user_id)}, ${String(row.room ?? "")}, ${String(row.notes ?? "")}, ${Math.max(1, Math.min(3, Number(row.block_length) || 1))}, ${Boolean(row.locked)}, ${me.id})`;
      }
      await captureScopeAfterWrite(tx, capture, "timetable_periods", "year_id = $1 and term_id = $2", [version[0].year_id, version[0].term_id], periodSnapshots, { actorId: me.id, origin: "web" });
      await captureScopeAfterWrite(tx, capture, "timetable_entries", "year_id = $1 and term_id = $2", [version[0].year_id, version[0].term_id], entrySnapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true, label: version[0].label, skippedDeletedTeacherEntries };
  });


// School Services: additive non-timetable workflows with server-side role and learner scoping.
type ServiceAssignment = StreamAssignment;
async function serviceAssignments(sql: SqlHandle, me: Me): Promise<ServiceAssignment[]> {
  return sql<ServiceAssignment>`select user_id as "userId", kind, grade_id as "gradeId", stream_id as "streamId", subject_id as "subjectId" from assignments where user_id = ${me.id}`;
}
async function writeServiceAudit(sql: SqlHandle, me: Me, action: string, targetType: string, targetId: string, summary: string) {
  await sql`insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary) values (${newId("aud")}, ${me.id}, ${me.fullName}, ${me.role}, ${action}, ${targetType}, ${targetId.slice(0, 180)}, ${summary.slice(0, 500)})`;
}
async function linkedFamilyLearnerIds(sql: SqlHandle, me: Me) {
  if (me.role === "student" && me.learnerId) return [me.learnerId];
  if (me.role !== "parent") return [];
  const rows = await sql<{ learnerId: string }>`select learner_id as "learnerId" from parent_links where parent_user_id = ${me.id} union select learner_id as "learnerId" from users where id = ${me.id} and learner_id is not null`;
  return rows.map((row) => row.learnerId);
}

export const getSchoolServices = createServerFn({ method: "GET" })
  .validator((input: { date?: string }) => input)
  .handler(async ({ data }) => {
    try {
    const me = await requireActor();
    const sql = await getSql();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(data.date ?? "") ? data.date! : new Date().toISOString().slice(0, 10);
    // Parallel batches: this handler previously ran ~17 queries strictly
    // sequentially, so School Services took several seconds to open.
    const [assignments, familyIds, classStreams, learnerRows, allEvents, allTasks, attendanceRows, meetingAll, absenceRows, years, terms, subjects] = await Promise.all([
      serviceAssignments(sql, me),
      linkedFamilyLearnerIds(sql, me),
      sql<{id:string;gradeId:string;gradeName:string;name:string}>`select s.id,s.grade_id as "gradeId",g.name as "gradeName",s.name from streams s join grades g on g.id=s.grade_id order by g.level,s.sort`,
      sql<{id:string;fullName:string;roll:number;gradeId:string;streamId:string;gender:string;admissionNumber:string|null}>`select id, full_name as "fullName", roll, grade_id as "gradeId", stream_id as "streamId", gender, admission_number as "admissionNumber" from learners where status = 'active' order by grade_id, stream_id, roll`,
      sql<{id:string;title:string;eventDate:string;audience:string;venue:string;details:string}>`select id, title, event_date::text as "eventDate", audience, venue, details from school_events where event_date >= current_date - interval '30 days' order by event_date limit 200`,
      sql<{id:string;title:string;instructions:string;subjectId:string;gradeId:string;streamId:string|null;yearId:string;termId:string;dueDate:string;assignedBy:string|null}>`select id,title,instructions,subject_id as "subjectId",grade_id as "gradeId",stream_id as "streamId",year_id as "yearId",term_id as "termId",due_date::text as "dueDate",assigned_by as "assignedBy" from homework_tasks order by due_date`,
      sql<{id:string;learnerId:string;attendanceDate:string;yearId:string;termId:string;gradeId:string;streamId:string;status:string;note:string}>`select id, learner_id as "learnerId", attendance_date::text as "attendanceDate", year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", status, note from daily_attendance where attendance_date = ${date}::date`,
      sql<{id:string;learnerId:string;parentUserId:string;topic:string;preferredMethod:string;preferredDate:string|null;status:string;staffResponse:string;createdAt:string}>`select id, learner_id as "learnerId", parent_user_id as "parentUserId", topic, preferred_method as "preferredMethod", preferred_date::text as "preferredDate", status, staff_response as "staffResponse", created_at::text as "createdAt" from parent_meeting_requests order by created_at desc limit 300`,
      sql<{id:string;requesterId:string;requesterName:string;startDate:string;endDate:string;category:string;note:string;status:string;reviewNote:string;createdAt:string}>`select a.id, a.requester_id as "requesterId", u.full_name as "requesterName", a.start_date::text as "startDate", a.end_date::text as "endDate", a.category, a.note, a.status, a.review_note as "reviewNote", a.created_at::text as "createdAt" from staff_absence_requests a join users u on u.id = a.requester_id order by a.created_at desc limit 300`,
      sql<{id:string;name:string}>`select id,name from academic_years order by sort`,
      sql<{id:string;name:string}>`select id,name from terms order by sort`,
      sql<{id:string;name:string}>`select id,name from subjects order by sort`,
    ]);
    const staffIds = isAdmin(me.role) ? classStreams.map((s) => s.id) : classStreams.filter((s) => canAccessStream(me, assignments, s.id)).map((s) => s.id);
    const visibleStreams = classStreams.filter((stream) => staffIds.includes(stream.id));
    const learners = isAdmin(me.role) ? learnerRows : me.role === "parent" || me.role === "student" ? learnerRows.filter((l) => familyIds.includes(l.id)) : learnerRows.filter((l) => staffIds.includes(l.streamId));
    const eventAudience = me.role === "parent" ? ["all","parents"] : me.role === "student" ? ["all","students"] : me.role === "teacher" ? ["all","teachers","staff"] : ["all","staff","teachers","students","parents"];
    const events = allEvents.filter((e) => eventAudience.includes(e.audience));
    const homework = allTasks.filter((t) => isAdmin(me.role) || (me.role === "parent" || me.role === "student" ? learners.some((l) => l.gradeId === t.gradeId && (!t.streamId || l.streamId === t.streamId)) : t.streamId ? canAccessStream(me, assignments, t.streamId, t.subjectId) : assignments.some((a) => a.gradeId === t.gradeId && (a.kind === "class_teacher" || a.kind === "dos" || (a.kind === "subject_teacher" && a.subjectId === t.subjectId)))));
    const progressRows = homework.length ? await sql.query<{taskId:string;learnerId:string;status:string;updatedAt:string}>(`select task_id as "taskId", learner_id as "learnerId", status, updated_at::text as "updatedAt" from homework_progress where task_id = any($1::text[])`, [homework.map((task) => task.id)]) : [];
    const visibleLearnerIds = new Set(learners.map((l) => l.id));
    const homeworkProgress = isAdmin(me.role) || me.role === "teacher" ? progressRows : progressRows.filter((r) => visibleLearnerIds.has(r.learnerId));
    const attendance = attendanceRows.filter((r) => isAdmin(me.role) || canAccessStream(me, assignments, r.streamId, undefined, true));
    let guardianContacts: Array<{id:string;learnerId:string;name:string;relationship:string;phone:string;email:string;preferredChannel:string;notes:string}> = [];
    let guardianLogs: Array<{id:string;learnerId:string;contactId:string|null;direction:string;method:string;summary:string;followUpDate:string|null;createdAt:string}> = [];
    let emergencyProfiles: Array<{learnerId:string;contactName:string;relationship:string;phone:string;criticalNote:string}> = [];
    let supportEvents: Array<{id:string;learnerId:string;eventDate:string;category:string;summary:string;followUpOwner:string|null;dueDate:string|null;status:string;outcome:string}> = [];
    let audit: Array<{id:string;actorName:string;actorRole:string;action:string;targetType:string;targetId:string;summary:string;createdAt:string}> = [];
    if (isAdmin(me.role) || me.role === "teacher") {
      const allowedLearner = (learnerId: string) => isAdmin(me.role) || learners.some((l) => l.id === learnerId && canAccessStream(me, assignments, l.streamId, undefined, true));
      const [contactRows, logs, profiles] = await Promise.all([
        sql<{id:string;learnerId:string;name:string;relationship:string;phone:string;email:string;preferredChannel:string;notes:string}>`select id, learner_id as "learnerId", name, relationship, phone, email, preferred_channel as "preferredChannel", notes from guardian_contacts order by name`,
        sql<{id:string;learnerId:string;contactId:string|null;direction:string;method:string;summary:string;followUpDate:string|null;createdAt:string}>`select id, learner_id as "learnerId", contact_id as "contactId", direction, method, summary, follow_up_date::text as "followUpDate", created_at::text as "createdAt" from guardian_contact_log order by created_at desc limit 200`,
        sql<{learnerId:string;contactName:string;relationship:string;phone:string;criticalNote:string}>`select learner_id as "learnerId", contact_name as "contactName", relationship, phone, critical_note as "criticalNote" from learner_emergency_profiles`,
      ]);
      guardianContacts = contactRows.filter((r) => allowedLearner(r.learnerId));
      guardianLogs = logs.filter((r) => allowedLearner(r.learnerId));
      emergencyProfiles = profiles.filter((r) => allowedLearner(r.learnerId));
    }
    if (isPowerful(me)) {
      [supportEvents, audit] = await Promise.all([
        sql<{id:string;learnerId:string;eventDate:string;category:string;summary:string;followUpOwner:string|null;dueDate:string|null;status:string;outcome:string}>`select id, learner_id as "learnerId", event_date::text as "eventDate", category, summary, follow_up_owner as "followUpOwner", due_date::text as "dueDate", status, outcome from learner_support_events order by updated_at desc limit 300`,
        sql<{id:string;actorName:string;actorRole:string;action:string;targetType:string;targetId:string;summary:string;createdAt:string}>`select id, actor_name as "actorName", actor_role as "actorRole", action, target_type as "targetType", target_id as "targetId", summary, created_at::text as "createdAt" from school_audit_log order by created_at desc limit 300`,
      ]);
    }
    const meetings = meetingAll.filter((r) => r.parentUserId === me.id || isAdmin(me.role) || (me.role === "teacher" && learners.some((l) => l.id === r.learnerId && canAccessStream(me, assignments, l.streamId, undefined, true))));
    const absences = absenceRows.filter((r) => r.requesterId === me.id || isPowerful(me));
    return { date, me: { id: me.id, role: me.role, isDeputy: me.isDeputy }, learners, events, homework, homeworkProgress, attendance, guardianContacts, guardianLogs, emergencyProfiles, meetings, absences, supportEvents, audit, years, terms, subjects, streams: visibleStreams, assignments, canManage: isPowerful(me), canReviewLeave: isPowerful(me), canViewAudit: isPowerful(me), canViewSensitive: isAdmin(me.role) || me.role === "teacher" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown database error";
      throw new Error(message.startsWith("School Services") ? message : `School Services could not load. ${message}`);
    }
  });

export const saveDailyAttendance = createServerFn({ method: "POST" })
  .validator((input: { date:string; yearId:string; termId:string; records:Array<{learnerId:string;status:"present"|"absent"|"late"|"excused";note?:string}> }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor(); const sql = await getSql(); const assignments = await serviceAssignments(sql, me);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Array.isArray(data.records) || data.records.length > 500) throw new Error("Choose a valid date and a class list under 500 learners.");
    const written = new Set<string>();
    await withExistingTransactionCapture(sql, async (tx, capture) => {
      const resolved: Array<{ learnerId: string; gradeId: string; streamId: string; status: "present" | "absent" | "late" | "excused"; note: string }> = [];
      const seenLearners = new Set<string>();
      const statuses = new Set(["present", "absent", "late", "excused"]);
      for (const record of data.records) {
        if (!record || typeof record.learnerId !== "string" || !record.learnerId || seenLearners.has(record.learnerId)) throw new Error("Each learner can appear only once in an attendance batch.");
        if (!statuses.has(record.status)) throw new Error("Invalid attendance status.");
        seenLearners.add(record.learnerId);
        const learner = await tx<{gradeId:string;streamId:string}>`select grade_id as "gradeId",stream_id as "streamId" from learners where id=${record.learnerId} and status='active'`;
        if (!learner[0] || !canAccessStream(me, assignments, learner[0].streamId, undefined, true)) throw new Error("You do not have attendance access to one or more learners in this class.");
        resolved.push({ learnerId: record.learnerId, gradeId: learner[0].gradeId, streamId: learner[0].streamId, status: record.status, note: typeof record.note === "string" ? record.note.slice(0, 300) : "" });
      }
      for (const record of resolved) {
        await tx`insert into daily_attendance (id,learner_id,attendance_date,year_id,term_id,grade_id,stream_id,status,note,recorded_by) values (${newId("att")},${record.learnerId},${data.date}::date,${data.yearId},${data.termId},${record.gradeId},${record.streamId},${record.status},${record.note},${me.id}) on conflict (learner_id,attendance_date) do update set year_id=excluded.year_id,term_id=excluded.term_id,grade_id=excluded.grade_id,stream_id=excluded.stream_id,status=excluded.status,note=excluded.note,recorded_by=excluded.recorded_by,updated_at=now()`;
        written.add(record.streamId);
      }
      await captureRowsAfterWrite(tx, capture, "daily_attendance", resolved.map((record) => [record.learnerId, data.date]), { actorId: me.id, origin: "web" });
      await writeServiceAudit(tx, me, "attendance_saved", "daily_attendance", data.date, `${resolved.length} attendance record(s) saved.`);
    });
    return { saved:data.records.length, streams:[...written] };
  });

export const createHomeworkTask = createServerFn({ method: "POST" })
  .validator((input: {title:string;instructions:string;subjectId:string;gradeId:string;streamId?:string;yearId:string;termId:string;dueDate:string}) => input)
  .handler(async ({ data }) => {
    const me=await requireActor(); const sql=await getSql(); const assignments=await serviceAssignments(sql,me);
    const title=data.title.trim(); if(!title||title.length>140||data.instructions.length>3000||!/^\d{4}-\d{2}-\d{2}$/.test(data.dueDate)) throw new Error("Enter a title under 140 characters, short instructions, and a due date.");
    const stream= data.streamId ? await sql<{gradeId:string}>`select grade_id as "gradeId" from streams where id=${data.streamId}` : null;
    if(data.streamId&&!stream?.[0]) throw new Error("Choose a valid class stream.");
    const allowed = isAdmin(me.role) || (data.streamId ? canAccessStream(me,assignments,data.streamId,data.subjectId) : assignments.some((a)=>a.gradeId===data.gradeId&&a.subjectId===data.subjectId&&(a.kind==="subject_teacher"||a.kind==="hod"||a.kind==="class_teacher"||a.kind==="dos")));
    if(!allowed || (stream?.[0] && stream[0].gradeId!==data.gradeId)) throw new Error("You are not assigned to teach this class and subject.");
    const id=newId("hw");
    const learners = data.streamId ? await sql<{id:string}>`select id from learners where stream_id=${data.streamId} and status='active'` : await sql<{id:string}>`select id from learners where grade_id=${data.gradeId} and status='active'`;
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into homework_tasks (id,title,instructions,subject_id,grade_id,stream_id,year_id,term_id,due_date,assigned_by) values (${id},${title},${data.instructions.trim()},${data.subjectId},${data.gradeId},${data.streamId||null},${data.yearId},${data.termId},${data.dueDate}::date,${me.id})`;
      for(const learner of learners) await tx`insert into homework_progress (task_id,learner_id,status,updated_by) values (${id},${learner.id},'pending',${me.id}) on conflict do nothing`;
      await captureRowAfterWrite(tx, capture, "homework_tasks", [id], { actorId: me.id, origin: "web" });
      await captureRowsAfterWrite(tx, capture, "homework_progress", learners.map((learner) => [id, learner.id]), { actorId: me.id, origin: "web" }, { deleteIfMissing: false });
    });
    await writeServiceAudit(sql,me,"homework_created","homework",id,`Assigned work to ${learners.length} learner(s).`); return {id,count:learners.length};
  });
export const setHomeworkProgress = createServerFn({ method: "POST" })
  .validator((input:{taskId:string;learnerId:string;status:"pending"|"complete"})=>input)
  .handler(async({data})=>{ const me=await requireActor(); const sql=await getSql(); const task=await sql<{gradeId:string;streamId:string|null;subjectId:string}>`select grade_id as "gradeId",stream_id as "streamId",subject_id as "subjectId" from homework_tasks where id=${data.taskId}`; if(!task[0]) throw new Error("Homework item not found."); const links=await linkedFamilyLearnerIds(sql,me); const learner=await sql<{streamId:string;gradeId:string}>`select stream_id as "streamId",grade_id as "gradeId" from learners where id=${data.learnerId} and status='active'`; if(!learner[0]||learner[0].gradeId!==task[0].gradeId||(task[0].streamId&&learner[0].streamId!==task[0].streamId)) throw new Error("This learner is not assigned this homework."); const own=(me.role==="student"&&me.learnerId===data.learnerId)||(me.role==="parent"&&links.includes(data.learnerId)); const assignments=await serviceAssignments(sql,me); const staff=canAccessStream(me,assignments,learner[0].streamId,task[0].subjectId); if(!own&&!staff&&!isAdmin(me.role)) throw new Error("You do not have access to this homework record."); await withSyncCapture(sql, async (tx, capture) => { await tx`insert into homework_progress(task_id,learner_id,status,updated_by) values(${data.taskId},${data.learnerId},${data.status},${me.id}) on conflict(task_id,learner_id) do update set status=excluded.status,updated_by=excluded.updated_by,updated_at=now()`; await captureRowAfterWrite(tx, capture, "homework_progress", [data.taskId, data.learnerId], { actorId: me.id, origin: "web" }); }); return {ok:true}; });

export const createSchoolEvent = createServerFn({ method: "POST" })
  .validator((input: { title: string; eventDate: string; audience: "all" | "parents" | "students" | "teachers" | "staff"; venue: string; details: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!hasPrivilege(me, "calendar")) throw new Error("You do not have calendar permission.");
    const audiences: readonly string[] = ["all", "parents", "students", "teachers", "staff"];
    if (!audiences.includes(data.audience)) throw new Error("Choose a valid event audience.");
    if (!data.title.trim() || data.title.length > 140 || !/^\d{4}-\d{2}-\d{2}$/.test(data.eventDate) || data.details.length > 2000) {
      throw new Error("Enter a title, valid date, and concise event details.");
    }
    const sql = await getSql();
    const id = newId("evt");
    await withSyncCapture(sql, async (tx, capture) => {
      await tx`insert into school_events(id,title,event_date,audience,venue,details,created_by) values(${id},${data.title.trim()},${data.eventDate}::date,${data.audience},${data.venue.slice(0,160)},${data.details.trim()},${me.id})`;
      await captureRowAfterWrite(tx, capture, "school_events", [id], { actorId: me.id, origin: "web" });
    });
    await writeServiceAudit(sql, me, "event_created", "event", id, data.title.trim());
    return { id };
  });

async function requireLearnerContactAccess(sql:SqlHandle,me:Me,learnerId:string){const learner=await sql<{streamId:string}>`select stream_id as "streamId" from learners where id=${learnerId} and status='active'`;if(!learner[0])throw new Error("Active learner not found.");const assignments=await serviceAssignments(sql,me);if(!canAccessStream(me,assignments,learner[0].streamId,undefined,true))throw new Error("Only school admins and the assigned class teacher can access this learner's contact information.");return learner[0];}
export const saveGuardianContact = createServerFn({method:"POST"}).validator((input:{id?:string;learnerId:string;name:string;relationship:string;phone:string;email:string;preferredChannel:"phone"|"email"|"in_person";notes:string})=>input).handler(async({data})=>{const me=await requireActor();const sql=await getSql();await requireLearnerContactAccess(sql,me,data.learnerId);if(!data.name.trim()||data.name.length>120||data.notes.length>500)throw new Error("Enter a contact name and keep notes under 500 characters.");const id=data.id||newId("gct");await withSyncCapture(sql, async (tx, capture) => {if(data.id){const own=await tx`select id from guardian_contacts where id=${data.id} and learner_id=${data.learnerId}`;if(!own[0])throw new Error("Contact not found.");await tx`update guardian_contacts set name=${data.name.trim()},relationship=${data.relationship.slice(0,80)},phone=${data.phone.slice(0,60)},email=${data.email.slice(0,160)},preferred_channel=${data.preferredChannel},notes=${data.notes.trim()},updated_at=now() where id=${id}`;}else await tx`insert into guardian_contacts(id,learner_id,name,relationship,phone,email,preferred_channel,notes,created_by) values(${id},${data.learnerId},${data.name.trim()},${data.relationship.slice(0,80)},${data.phone.slice(0,60)},${data.email.slice(0,160)},${data.preferredChannel},${data.notes.trim()},${me.id})`;await captureRowAfterWrite(tx, capture, "guardian_contacts", [id], { actorId: me.id, origin: "web" });});await writeServiceAudit(sql,me,"guardian_contact_saved","learner",data.learnerId,"Guardian contact record updated.");return{id};});
export const logGuardianContact = createServerFn({method:"POST"}).validator((input:{learnerId:string;contactId?:string;direction:"incoming"|"outgoing";method:string;summary:string;followUpDate?:string})=>input).handler(async({data})=>{const me=await requireActor();const sql=await getSql();await requireLearnerContactAccess(sql,me,data.learnerId);if(!data.summary.trim()||data.summary.length>1000)throw new Error("Enter a concise contact outcome under 1000 characters.");const id=newId("gcl");await sql`insert into guardian_contact_log(id,learner_id,contact_id,direction,method,summary,follow_up_date,created_by) values(${id},${data.learnerId},${data.contactId||null},${data.direction},${data.method.slice(0,40)},${data.summary.trim()},${data.followUpDate||null}::date,${me.id})`;return{id};});

export const createParentMeetingRequest = createServerFn({method:"POST"}).validator((input:{learnerId:string;topic:string;preferredMethod:"phone"|"email"|"in_person";preferredDate?:string})=>input).handler(async({data})=>{const me=await requireActor();const sql=await getSql();if(me.role!=="parent")throw new Error("Meeting requests are for parent accounts.");const links=await linkedFamilyLearnerIds(sql,me);if(!links.includes(data.learnerId))throw new Error("You can request a meeting only for a linked child.");if(!data.topic.trim()||data.topic.length>300)throw new Error("Choose a brief topic under 300 characters.");const id=newId("mtg");await withSyncCapture(sql, async (tx, capture) => { await tx`insert into parent_meeting_requests(id,learner_id,parent_user_id,topic,preferred_method,preferred_date) values(${id},${data.learnerId},${me.id},${data.topic.trim()},${data.preferredMethod},${data.preferredDate||null}::date)`; await captureRowAfterWrite(tx, capture, "parent_meeting_requests", [id], { actorId: me.id, origin: "web" }); });await writeServiceAudit(sql,me,"meeting_requested","learner",data.learnerId,"Parent requested a school conversation.");return{id};});
export const respondParentMeeting = createServerFn({method:"POST"}).validator((input:{id:string;status:"accepted"|"declined"|"follow_up";response:string})=>input).handler(async({data})=>{const me=await requireActor();const sql=await getSql();const req=await sql<{learnerId:string}>`select learner_id as "learnerId" from parent_meeting_requests where id=${data.id}`;if(!req[0])throw new Error("Meeting request not found.");if(!isAdmin(me.role)){const learner=await sql<{streamId:string}>`select stream_id as "streamId" from learners where id=${req[0].learnerId}`;const assignments=await serviceAssignments(sql,me);if(me.role!=="teacher"||!learner[0]||!canAccessStream(me,assignments,learner[0].streamId,undefined,true))throw new Error("Only an administrator or the assigned class teacher can respond.");}if(data.response.length>800)throw new Error("Keep the reply under 800 characters.");await withSyncCapture(sql, async (tx, capture) => { await tx`update parent_meeting_requests set status=${data.status},staff_response=${data.response.trim()},handled_by=${me.id},updated_at=now() where id=${data.id}`; await captureRowAfterWrite(tx, capture, "parent_meeting_requests", [data.id], { actorId: me.id, origin: "web" }, { deleteIfMissing: false }); });await writeServiceAudit(sql,me,"meeting_request_handled","meeting_request",data.id,`Request status: ${data.status}.`);return{ok:true};});

export const createStaffAbsenceRequest = createServerFn({method:"POST"}).validator((input:{startDate:string;endDate:string;category:string;note:string})=>input).handler(async({data})=>{const me=await requireActor();if(!["teacher","admin","super_admin"].includes(me.role))throw new Error("Only staff accounts can submit absence requests.");if(!/^\d{4}-\d{2}-\d{2}$/.test(data.startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(data.endDate)||data.endDate<data.startDate||!data.category.trim()||data.note.length>500)throw new Error("Enter valid absence dates and category.");const sql=await getSql();const id=newId("abs");await sql`insert into staff_absence_requests(id,requester_id,start_date,end_date,category,note) values(${id},${me.id},${data.startDate}::date,${data.endDate}::date,${data.category.slice(0,80)},${data.note.trim()})`;await writeServiceAudit(sql,me,"absence_requested","staff_absence",id,"Staff absence request submitted.");return{id};});
export const reviewStaffAbsenceRequest = createServerFn({method:"POST"}).validator((input:{id:string;status:"approved"|"declined"|"withdrawn";note:string})=>input).handler(async({data})=>{const me=await requireActor();const sql=await getSql();const row=await sql<{requesterId:string;status:string}>`select requester_id as "requesterId",status from staff_absence_requests where id=${data.id}`;if(!row[0])throw new Error("Absence request not found.");if(data.status==="withdrawn"){if(row[0].requesterId!==me.id||row[0].status!=="pending")throw new Error("Only the requester can withdraw a pending request.");await sql`update staff_absence_requests set status='withdrawn',updated_at=now() where id=${data.id}`;}else{requirePowerful(me,"review staff leave requests");if(row[0].status!=="pending")throw new Error("Only pending requests can be reviewed.");await sql`update staff_absence_requests set status=${data.status},reviewer_id=${me.id},review_note=${data.note.slice(0,500)},updated_at=now() where id=${data.id}`;await writeServiceAudit(sql,me,"staff_absence_reviewed","absence_request",data.id,data.status);}return{ok:true};});

export const saveLearnerSupportEvent = createServerFn({method:"POST"}).validator((input:{id?:string;learnerId:string;eventDate:string;category:string;summary:string;followUpOwner?:string;dueDate?:string;status:"open"|"in_progress"|"closed";outcome:string})=>input).handler(async({data})=>{const me=await requireActor();requirePowerful(me,"manage confidential learner support records");if(!data.summary.trim()||data.summary.length>1500||!/^\d{4}-\d{2}-\d{2}$/.test(data.eventDate))throw new Error("Enter a dated, factual summary under 1500 characters.");const sql=await getSql();const id=data.id||newId("sup");if(data.id){await sql`update learner_support_events set status=${data.status},outcome=${data.outcome.slice(0,1000)},follow_up_owner=${data.followUpOwner||null},due_date=${data.dueDate||null}::date,updated_at=now() where id=${id}`;}else await sql`insert into learner_support_events(id,learner_id,event_date,category,summary,follow_up_owner,due_date,status,outcome,created_by) values(${id},${data.learnerId},${data.eventDate}::date,${data.category.slice(0,80)},${data.summary.trim()},${data.followUpOwner||null},${data.dueDate||null}::date,${data.status},${data.outcome.slice(0,1000)},${me.id})`;await writeServiceAudit(sql,me,"support_followup_saved","learner_support",id,`Confidential support follow-up ${data.status}.`);return{id};});
export const saveLearnerEmergencyProfile = createServerFn({method:"POST"}).validator((input:{learnerId:string;contactName:string;relationship:string;phone:string;criticalNote:string})=>input).handler(async({data})=>{const me=await requireActor();const sql=await getSql();await requireLearnerContactAccess(sql,me,data.learnerId);if(data.criticalNote.length>500)throw new Error("Keep urgent-response information under 500 characters.");await sql`insert into learner_emergency_profiles(learner_id,contact_name,relationship,phone,critical_note,updated_by) values(${data.learnerId},${data.contactName.slice(0,120)},${data.relationship.slice(0,80)},${data.phone.slice(0,60)},${data.criticalNote.trim()},${me.id}) on conflict(learner_id) do update set contact_name=excluded.contact_name,relationship=excluded.relationship,phone=excluded.phone,critical_note=excluded.critical_note,updated_by=excluded.updated_by,updated_at=now()`;await writeServiceAudit(sql,me,"emergency_profile_saved","learner",data.learnerId,"Emergency contact/critical response profile updated.");return{ok:true};});

export const createDesktopSyncPairingCode = createServerFn({ method: "POST" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the Super Admin can pair offline school devices.");
  const sql = await getSql();
  return createPairCode(sql, me.id);
});

export const getDesktopSyncDevices = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the Super Admin can manage offline school devices.");
  return listSyncDevices(await getSql(), me.id);
});

export const revokeDesktopSyncDevice = createServerFn({ method: "POST" })
  .validator((input: { deviceId: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the Super Admin can revoke offline school laptops.");
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(data.deviceId)) throw new Error("Invalid laptop device identifier.");
    const removed = await revokeSyncDevice(await getSql(), me.id, data.deviceId);
    if (!removed) throw new Error("That laptop is not registered to this Super Admin.");
    return { ok: true };
  });

function requireDesktopBuild() {
  if (process.env.MUKUYU_DESKTOP_BUILD !== "1") throw new Error("This operation is available only in the installed school desktop application.");
}

export const getDesktopLocalSyncChanges = createServerFn({ method: "GET" }).handler(async () => {
  requireDesktopBuild();
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the local Super Admin can synchronize school data.");
  return buildLocalSyncChanges(await getSql());
});

export const applyDesktopRemoteSyncResponse = createServerFn({ method: "POST" })
  .validator((input: { result: unknown }) => input)
  .handler(async ({ data }) => {
    requireDesktopBuild();
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the local Super Admin can apply synchronization results.");
    return applyDesktopSyncResponse(await getSql(), me.id, data.result);
  });

export const getDesktopLocalSyncConflicts = createServerFn({ method: "GET" }).handler(async () => {
  requireDesktopBuild();
  const me = await requireActor();
  if (!isTrueSuper(me)) throw new Error("Only the local Super Admin can view synchronization conflicts.");
  return listDesktopLocalConflicts(await getSql());
});

export const resolveDesktopLocalSyncConflict = createServerFn({ method: "POST" })
  .validator((input: { entity: string; key: string; choice: "local" | "remote" }) => input)
  .handler(async ({ data }) => {
    requireDesktopBuild();
    const me = await requireActor();
    if (!isTrueSuper(me)) throw new Error("Only the local Super Admin can resolve synchronization conflicts.");
    return resolveDesktopLocalConflict(await getSql(), me.id, data.entity, data.key, data.choice);
  });


type TextbookLearnerDb = { id: string; fullName: string; gradeId: string; streamId: string; gradeName: string; streamName: string };
type TextbookRecordDb = {
  id: string; learnerId: string; learnerName: string; gradeId: string; streamId: string; gradeName: string; streamName: string;
  subjectId: string | null; title: string; author: string; subjectName: string; dueDate: string | null; notes: string;
  assignedAt: string; assignedByName: string; assignedById: string | null;
  assignmentGroupId: string | null; sharedWithCount: number;
};

export const getTextbookWorkspace = createServerFn({ method: "GET" })
  .validator((input: Record<string, never>) => input)
  .handler(async (): Promise<TextbookWorkspace> => {
    const me = await requireActor();
    if (me.role !== "student" && me.role !== "teacher" && !isAdmin(me.role)) {
      throw new Error("Textbook assignments are available to learners, teachers, and school administrators.");
    }
    const sql = await getSql();
    const assignments = me.role === "teacher" ? await serviceAssignments(sql, me) : [];
    const roster = await sql<TextbookLearnerDb>`
      select l.id, l.full_name as "fullName", l.grade_id as "gradeId", l.stream_id as "streamId",
        g.name as "gradeName", s.name as "streamName"
      from learners l join grades g on g.id = l.grade_id join streams s on s.id = l.stream_id
      where l.status = 'active' and (${me.role !== "student"} or l.id = ${me.learnerId ?? ""})
      order by g.level, s.sort, l.roll, l.full_name`;
    const allowedLearners = me.role === "student"
      ? []
      : roster.filter((learner) => isAdmin(me.role) || (me.role === "teacher" && (
        canAssignTextbook(me, assignments, learner, "") || (assignments.some((assignment) =>
          (assignment.kind === "subject_teacher" || assignment.kind === "hod") &&
          (!assignment.gradeId || assignment.gradeId === learner.gradeId) &&
          (!assignment.streamId || assignment.streamId === learner.streamId) &&
          Boolean(assignment.subjectId),
        ))
      )));
    const subjectRows = me.role === "student"
      ? []
      : await sql<{ id: string; name: string }>`select id, name from subjects order by sort, name`;
    const allowedSubjects = me.role === "teacher"
      ? subjectRows.filter((subject) => allowedLearners.some((learner) => canAssignTextbook(me, assignments, learner, subject.id)))
      : subjectRows;
    const candidateById = new Map(roster.map((learner) => [learner.id, learner]));
    const recordRows = await sql<TextbookRecordDb>`
      select b.id, b.assignment_group_id as "assignmentGroupId", b.assigned_by as "assignedById",
        coalesce((select count(*)::int from learner_textbook_assignments g where g.assignment_group_id is not null and g.assignment_group_id = b.assignment_group_id), 1) as "sharedWithCount",
        b.learner_id as "learnerId", l.full_name as "learnerName", l.grade_id as "gradeId", l.stream_id as "streamId",
        g.name as "gradeName", s.name as "streamName", b.subject_id as "subjectId", b.title, b.author,
        coalesce(sub.name, '') as "subjectName", b.due_date::text as "dueDate", b.notes,
        b.assigned_at::text as "assignedAt", coalesce(u.full_name, 'School staff') as "assignedByName"
      from learner_textbook_assignments b
      join learners l on l.id = b.learner_id
      join grades g on g.id = l.grade_id
      join streams s on s.id = l.stream_id
      left join subjects sub on sub.id = b.subject_id
      left join users u on u.id = b.assigned_by
      where l.status = 'active' and (${me.role !== "student"} or b.learner_id = ${me.learnerId ?? ""})
      order by b.assigned_at desc, b.title`;
    const visibleAssignments = recordRows.filter((record) => {
      const learner = candidateById.get(record.learnerId);
      return Boolean(learner && canViewTextbookAssignment(me, assignments, learner, record.learnerId, record.subjectId ?? ""));
    });
    const subjectRequired = me.role === "teacher" && !assignments.some((assignment) =>
      (assignment.kind === "class_teacher" || assignment.kind === "dos") &&
      allowedLearners.some((learner) => canAssignTextbook(me, [assignment], learner, "")),
    );
    return {
      canAssign: me.role === "teacher" || isAdmin(me.role),
      subjectRequired,
      learners: allowedLearners.map(({ id, fullName, gradeId, gradeName, streamId, streamName }) => ({ id, fullName, gradeId, gradeName, streamId, streamName })),
      subjects: allowedSubjects,
      assignments: visibleAssignments.map((record) => ({
        id: record.id, assignmentGroupId: record.assignmentGroupId,
        sharedWithCount: record.sharedWithCount,
        learnerId: record.learnerId, learnerName: record.learnerName,
        gradeName: record.gradeName, streamName: record.streamName, title: record.title,
        author: record.author, subjectName: record.subjectName, dueDate: record.dueDate,
        notes: record.notes, assignedAt: record.assignedAt, assignedByName: record.assignedByName,
        canDelete: canDeleteTextbookAssignment(me, record.assignedById, true),
      })),
    };
  });

export const createTextbookAssignment = createServerFn({ method: "POST" })
  .validator((input: { learnerIds: string[]; title: string; author?: string; subjectId?: string; dueDate?: string; notes?: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "teacher" && !isAdmin(me.role)) throw new Error("Only a teacher or school administrator can assign a textbook.");
    if (!Array.isArray(data.learnerIds) || data.learnerIds.length === 0 || data.learnerIds.length > MAX_TEXTBOOK_RECIPIENTS || data.learnerIds.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error(`Choose between 1 and ${MAX_TEXTBOOK_RECIPIENTS} active learners.`);
    }
    const learnerIds = data.learnerIds.map((id) => id.trim());
    if (new Set(learnerIds).size !== learnerIds.length) throw new Error("Each learner can be selected only once per assignment.");
    const title = String(data.title ?? "").trim().replace(/\s+/g, " ");
    const author = String(data.author ?? "").trim().replace(/\s+/g, " ");
    const subjectId = String(data.subjectId ?? "").trim();
    const dueDate = String(data.dueDate ?? "").trim();
    const notes = String(data.notes ?? "").trim();
    if (!title || title.length > 160 || author.length > 120 || notes.length > 500) {
      throw new Error("Enter a book title; author, title, or notes are too long.");
    }
    const parsedDueDate = dueDate ? new Date(`${dueDate}T00:00:00.000Z`) : null;
    if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !parsedDueDate || Number.isNaN(parsedDueDate.getTime()) || parsedDueDate.toISOString().slice(0, 10) !== dueDate)) {
      throw new Error("Enter a valid due date.");
    }
    const sql = await getSql();
    const learnerRows = await sql<{ id: string; gradeId: string; streamId: string }>`
      select id, grade_id as "gradeId", stream_id as "streamId"
      from learners where id = any(${learnerIds}::text[]) and status = 'active'`;
    if (learnerRows.length !== learnerIds.length) throw new Error("Choose only active learners.");
    const assignments = me.role === "teacher" ? await serviceAssignments(sql, me) : [];
    if (!subjectId && me.role === "teacher" && learnerRows.some((learner) => !assignments.some((assignment) =>
      (assignment.kind === "class_teacher" || assignment.kind === "dos") &&
      canAssignTextbook(me, [assignment], learner, ""),
    ))) {
      throw new Error("Choose one of your assigned subjects for every selected learner outside your class or DOS scope.");
    }
    if (!canAssignTextbookToAll(me, assignments, learnerRows, subjectId)) {
      throw new Error("You are not assigned to every selected learner or subject and cannot share this textbook with them.");
    }
    if (subjectId) {
      const subject = await sql<{ id: string }>`select id from subjects where id = ${subjectId}`;
      if (!subject[0]) throw new Error("Choose a valid subject.");
    }
    const assignmentGroupId = newId("tbg");
    const ids = await withExistingTransactionCapture(sql, async (tx, capture) => {
      const created: string[] = [];
      for (const learnerId of learnerIds) {
        const id = newId("tbk");
        await tx`
          insert into learner_textbook_assignments
            (id, learner_id, assignment_group_id, title, author, subject_id, due_date, notes, assigned_by)
          values (${id}, ${learnerId}, ${assignmentGroupId}, ${title}, ${author}, ${subjectId || null}, ${dueDate || null}::date, ${notes}, ${me.id})`;
        created.push(id);
      }
      await captureRowsAfterWrite(tx, capture, "textbook_assignments", created.map((id) => [id]), { actorId: me.id, origin: "web" });
      return created;
    });
    return { ok: true, ids, count: ids.length, assignmentGroupId };
  });

export const deleteTextbookAssignment = createServerFn({ method: "POST" })
  .validator((input: { id: string; wholeGroup?: boolean }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (me.role !== "teacher" && !isAdmin(me.role)) throw new Error("Only a teacher or school administrator can remove a textbook assignment.");
    const id = String(data.id ?? "").trim();
    if (!id) throw new Error("Choose a textbook assignment to remove.");
    const sql = await getSql();
    const rows = await sql<{
      id: string; learnerId: string; gradeId: string; streamId: string; subjectId: string | null;
      assignmentGroupId: string | null; assignedById: string | null;
    }>`
      select b.id, b.learner_id as "learnerId", l.grade_id as "gradeId", l.stream_id as "streamId",
        b.subject_id as "subjectId", b.assignment_group_id as "assignmentGroupId", b.assigned_by as "assignedById"
      from learner_textbook_assignments b join learners l on l.id = b.learner_id
      where b.id = ${id}`;
    const record = rows[0];
    if (!record) throw new Error("That textbook assignment was not found.");
    const assignments = me.role === "teacher" ? await serviceAssignments(sql, me) : [];
    const canView = canViewTextbookAssignment(me, assignments, record, record.learnerId, record.subjectId ?? "");
    if (!canDeleteTextbookAssignment(me, record.assignedById, canView)) {
      throw new Error("You can only remove textbook assignments you created.");
    }
    if (data.wholeGroup && record.assignmentGroupId) {
      const removed = await withSyncCapture(sql, async (tx, capture) => {
        const snapshots = await snapshotSyncRows(tx, capture, "textbook_assignments", "assignment_group_id = $1", [record.assignmentGroupId]);
        const rows = await tx<{ id: string }>`
          delete from learner_textbook_assignments
          where assignment_group_id = ${record.assignmentGroupId}
            and (${me.role !== "teacher"} or assigned_by = ${me.id})
          returning id`;
        const removedIds = new Set(rows.map((row) => row.id));
        await captureSnapshottedRows(
          tx,
          capture,
          "textbook_assignments",
          snapshots.filter((snapshot) => removedIds.has(String(snapshot.id))),
          { actorId: me.id, origin: "web" },
        );
        return rows;
      });
      return { ok: true, count: removed.length };
    }
    await withSyncCapture(sql, async (tx, capture) => {
      const snapshots = await snapshotSyncRows(tx, capture, "textbook_assignments", "id = $1", [record.id]);
      await tx`delete from learner_textbook_assignments where id = ${record.id}`;
      await captureSnapshottedRows(tx, capture, "textbook_assignments", snapshots, { actorId: me.id, origin: "web" });
    });
    return { ok: true, count: 1 };
  });


// --- School documents (tranche C) ---
// Metadata syncs to native devices as the `documents` registry entity;
// content bytes are stored separately and fetched on demand. Web upload
// sends base64 (same pattern as report PDF email attachments); the
// service validates type by magic bytes, never by client MIME.
export const listSchoolDocuments = createServerFn({ method: "GET" }).handler(async () => {
  const me = await requireActor();
  const sql = await getSql();
  return { documents: await listSchoolDocumentRecords(sql, me) };
});

export const uploadSchoolDocument = createServerFn({ method: "POST" })
  .validator((input: { id?: string; title: string; filename: string; visibility: DocumentVisibility; learnerId?: string | null; contentBase64: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    if (typeof data.contentBase64 !== "string" || !data.contentBase64 || data.contentBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.contentBase64)) {
      throw new Error("Document content must be base64.");
    }
    const bytes = Buffer.from(data.contentBase64, "base64");
    if (!bytes.length || bytes.toString("base64") !== data.contentBase64) {
      throw new Error("Document content must be base64.");
    }
    if (bytes.length > DOCUMENT_MAX_BYTES) {
      throw new Error(`Documents must be ${Math.round(DOCUMENT_MAX_BYTES / (1024 * 1024))} MB or smaller.`);
    }
    const sql = await getSql();
    const document = await uploadSchoolDocumentRecord(sql, me, {
      id: data.id,
      title: data.title,
      filename: data.filename,
      visibility: data.visibility,
      learnerId: data.learnerId ?? null,
      bytes,
      origin: "web",
    });
    return { document };
  });

export const downloadSchoolDocument = createServerFn({ method: "GET" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    const { document, bytes } = await downloadSchoolDocumentRecord(sql, me, String(data.id ?? ""));
    return { document, contentBase64: Buffer.from(bytes).toString("base64") };
  });

export const deleteSchoolDocument = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => input)
  .handler(async ({ data }) => {
    const me = await requireActor();
    const sql = await getSql();
    return deleteSchoolDocumentRecord(sql, me, String(data.id ?? ""), { origin: "web" });
  });

// Scanned-report parent dashboard: public-safe notices + contact update request.
export const getPublicParentDashboard = createServerFn({ method: "GET" }).validator((input:{code:string})=>input).handler(async({data})=>{
 const code=data.code.trim().toLowerCase(); if(!/^[a-z0-9]{4,12}$/.test(code)) return {notices:[]};
 const sql=await getSql();
 const learner=(await sql<{gradeName:string;streamName:string}>`select g.name as "gradeName",s.name as "streamName" from learners l join grades g on g.id=l.grade_id join streams s on s.id=l.stream_id where l.public_code=${code} and l.status='active'`)[0];
 if(!learner) return {notices:[]};
 const notices=await sql<{id:string;title:string;body:string;kind:string;scopeLabel:string;createdAt:string}>`
  select n.id,n.title,n.body,n.kind,n.scope_label as "scopeLabel",n.created_at::text as "createdAt" from notifications n
  where n.to_user is null and (n.to_role is null or n.to_role='parent' or n.scope_label='All parents' or n.scope_label=${"Parents · "+learner.gradeName+" · "+learner.streamName})
  order by n.created_at desc limit 20`;
 return {notices};
});
export const submitParentContactUpdate = createServerFn({ method: "POST" }).validator((input:{code:string;parentName:string;phone:string;email?:string;relationship?:string;note?:string;website?:string})=>input).handler(async({data})=>{
 if(data.website?.trim()) throw new Error("Unable to submit this request.");
 const code=data.code.trim().toLowerCase(), parentName=data.parentName.trim(), phone=normalizeParentPhone(data.phone??""), email=(data.email??"").trim().toLowerCase();
 if(!isValidParentPhone(phone)) throw new Error(PARENT_PHONE_REQUIRED);
 if(parentName.length<2||parentName.length>120) throw new Error("Enter your full name.");
 if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address or leave it blank.");
 const sql=await getSql();
 const learner=(await sql<{id:string;fullName:string;gradeName:string;streamName:string}>`select l.id,l.full_name as "fullName",g.name as "gradeName",s.name as "streamName" from learners l join grades g on g.id=l.grade_id join streams s on s.id=l.stream_id where l.public_code=${code} and l.status='active'`)[0];
 if(!learner) throw new Error("This report link is no longer active.");
 const recent=await sql<{n:number}>`select count(*)::int as n from qr_parent_feedback where learner_id=${learner.id} and created_at>now()-interval '1 hour'`;
 if(Number(recent[0]?.n??0)>=8) throw new Error("Please wait before sending another request for this report.");
 const message=`CONTACT UPDATE REQUEST\nRelationship: ${(data.relationship??"Parent/guardian").slice(0,60)}\nPhone (required): ${phone}\nEmail: ${email||"not provided"}\nNote: ${(data.note??"Please add/update my contact details for this learner.").slice(0,800)}`;
 const id=newId("qrf");
 await withSyncCapture(sql, async(tx,capture)=>{await tx`insert into qr_parent_feedback(id,learner_id,learner_name,grade_name,stream_name,parent_name,parent_email,teacher_user_id,teacher_user_ids,recipient_scope,message) values(${id},${learner.id},${learner.fullName},${learner.gradeName},${learner.streamName},${parentName},${email},null,${[]},'admin',${message})`;await captureRowAfterWrite(tx,capture,"qr_parent_feedback",[id],{actorId:null,origin:"web"});});
 return {ok:true};
});
