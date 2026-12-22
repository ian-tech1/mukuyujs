import { createHash } from "node:crypto";
import type { Sql } from "@/lib/db";

/**
 * Native sync v2 entity registry and change capture (Phase 1, package S4).
 *
 * This module is the single source of truth for which school entities may
 * sync to native devices, under what natural key, with which allow-listed
 * fields, how scope columns are extracted, and what conflict policy applies
 * (design: Phase 1 offline foundation §§2.5, 2.6, 3.1, 3.2).
 *
 * Capture is OFF by default and fails closed: `appendChange` writes only
 * when `native_sync_settings.sync_enabled` is true (schema package S1),
 * which the super admin switches on in the portal (Settings → Offline
 * sync). `NATIVE_SYNC_ENABLED` is only an incident kill switch:
 * `=false` disables capture regardless of the database settings, while
 * unset/`true` lets the database settings govern, so enablement needs no
 * environment change or redeploy. With the kill switch on it performs no
 * database queries at all.
 *
 * Web-mutation capture for every registry entity is wired in
 * `domain/capture.ts` + `api.ts` (marks/learners/daily_attendance in S6;
 * structure/settings/notes/remarks/mark-controls/staff in the
 * consolidated tranche) and the legacy offline-sync write path captures
 * with `origin='legacy_sync'`. The grep guard in `sync-registry.test.ts`
 * keeps direct writes to registered tables at a zero baseline outside
 * capture spans, apart from the documented restore-epoch exception.
 */

export const NATIVE_SYNC_PROTOCOL_VERSION = 1;
/**
 * Registry v2 (rebuild tranche C) adds the remaining portal modules:
 * timetable periods/entries, homework tasks/progress, school events,
 * textbook assignments, notifications + recipients (mail inbox and
 * newsletters), parent meeting requests, QR parent feedback and document
 * metadata. A client declares the registry version it can store in its
 * bootstrap/pull request; an absent declaration means v1, so devices on
 * the previous app release keep receiving exactly the 20 v1 entities and
 * never hit a partial-scope bootstrap failure. Capture records v2
 * changes immediately (the change log is version-agnostic); a device
 * that upgrades must re-bootstrap once to baseline the new entities,
 * because pre-upgrade rows have row-state but no change-log entries.
 *
 * Registry v3 adds `pathway_scores` (KJSEA pathway outputs) so offline
 * report cards match the portal; v1/v2 clients keep their exact entity
 * sets. It also adds 21 report-card fields to `school_profile` and
 * `catNote`/`greeting` to `term_dates`. Installed v1/v2 clients reject
 * unknown fields during integrity checks, so those fields are NOT sent
 * to them: bootstrap and pull project every row to the client's
 * declared registry version (`projectRowForRegistryVersion`) and hash
 * the projected row. The change log / row state always store the full
 * current-registry row and hash.
 *
 * Registry v4 adds `term_assessments` (which CATs are active per
 * year/term) and `learner_year_placements` (the class a learner was in
 * each year), both read-only on devices. v1-v3 clients keep their
 * exact entity sets and field projections.
 */
export const NATIVE_SYNC_REGISTRY_VERSION = 4;
export const NATIVE_SYNC_HASH_VERSION = 1;

export type SyncFieldType = "string" | "number" | "boolean" | "date" | "timestamp" | "json";

export interface SyncFieldDef {
  /** camelCase field name used in sync payloads. */
  name: string;
  /** Database column the field is read from / written to. */
  column: string;
  type: SyncFieldType;
  nullable: boolean;
  maxLength?: number;
  /**
   * First registry version whose clients may receive this field.
   * Bootstrap/pull project rows to the client-declared version, so a
   * field added in v3 never reaches (and never breaks) a v1/v2 client.
   * Absent means v1.
   */
  sinceRegistryVersion?: number;
}

export interface SyncScopeDef {
  /**
   * `school` rows may reach any role subject to the entity scope predicate;
   * `staff` rows never reach parent/student devices.
   */
  audience: "school" | "staff";
  learnerIdField?: string;
  gradeIdField?: string;
  streamIdField?: string;
  subjectIdField?: string;
  ownerUserIdField?: string;
}

export type SyncConflictPolicy =
  | "explicit"
  | "explicit_note_merge"
  | "field_merge"
  | "field_merge_identity_explicit"
  | "read_only";

export interface SyncEntityDef {
  entity: string;
  table: string;
  keyFields: readonly string[];
  fields: readonly SyncFieldDef[];
  scope: SyncScopeDef;
  conflictPolicy: SyncConflictPolicy;
  /** First phase in which offline writes are accepted, or `never`. */
  offlineWritePhase: 1 | 2 | 3 | 4 | "never";
  sensitivity: "normal" | "sensitive";
  /** Bootstrap/push ordering rank; lower syncs first. */
  dependencyRank: number;
  hashVersion: number;
  /**
   * First registry version whose clients may receive this entity.
   * Bootstrap/pull filter on the client-declared version (absent = 1).
   */
  sinceRegistryVersion: number;
}

function field(
  name: string,
  column: string,
  type: SyncFieldType = "string",
  nullable = false,
  maxLength?: number,
  sinceRegistryVersion?: number,
): SyncFieldDef {
  return { name, column, type, nullable, maxLength, sinceRegistryVersion };
}

function entity(
  def: Omit<SyncEntityDef, "hashVersion" | "sinceRegistryVersion"> &
    Partial<Pick<SyncEntityDef, "sinceRegistryVersion">>,
): SyncEntityDef {
  return {
    ...def,
    hashVersion: NATIVE_SYNC_HASH_VERSION,
    sinceRegistryVersion: def.sinceRegistryVersion ?? 1,
  };
}

const SCHOOL_SCOPE: SyncScopeDef = { audience: "school" };
const STAFF_SCOPE: SyncScopeDef = { audience: "staff" };

export const SYNC_REGISTRY: Readonly<Record<string, SyncEntityDef>> = {
  // --- Academic structure: read for all roles, admin edit in Phase 3. ---
  grades: entity({
    entity: "grades",
    table: "grades",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("name", "name", "string", false, 100),
      field("level", "level", "number"),
      field("reportTitle", "report_title", "string", false, 200),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 10,
  }),
  streams: entity({
    entity: "streams",
    table: "streams",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("gradeId", "grade_id", "string", false, 120),
      field("name", "name", "string", false, 100),
      field("classTeacherLabel", "class_teacher_label", "string", false, 160),
      field("sort", "sort", "number"),
    ],
    scope: { audience: "school", gradeIdField: "gradeId" },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 11,
  }),
  subjects: entity({
    entity: "subjects",
    table: "subjects",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("name", "name", "string", false, 120),
      field("shortName", "short_name", "string", false, 40),
      field("sort", "sort", "number"),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 10,
  }),
  exams: entity({
    entity: "exams",
    table: "exams",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("name", "name", "string", false, 100),
      field("code", "code", "string", false, 120),
      field("sort", "sort", "number"),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 10,
  }),
  academic_years: entity({
    entity: "academic_years",
    table: "academic_years",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("name", "name", "string", false, 40),
      field("sort", "sort", "number"),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 10,
  }),
  terms: entity({
    entity: "terms",
    table: "terms",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("name", "name", "string", false, 60),
      field("sort", "sort", "number"),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 10,
  }),
  term_dates: entity({
    entity: "term_dates",
    table: "term_dates",
    keyFields: ["yearId", "termId"],
    fields: [
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("closingDate", "closing_date", "string", false, 100),
      field("openingDate", "opening_date", "string", false, 100),
      field("reportTitle", "report_title", "string", false, 200),
      field("requirements", "requirements", "string", false, 800),
      // Term-scoped report text (migrations 0058/0059): the CAT note and
      // greeting printed on this term's report cards.
      field("catNote", "cat_note", "string", false, 600, 3),
      field("greeting", "greeting", "string", false, 600, 3),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 12,
  }),
  grading_bands: entity({
    entity: "grading_bands",
    table: "grading_bands",
    // Keyed by minScore today (verified); stable band IDs are a Phase 3
    // decision, so band deletes stay online-only until then.
    keyFields: ["minScore"],
    fields: [
      field("minScore", "min_score", "number"),
      field("code", "code", "string", false, 20),
      field("points", "points", "number"),
      field("subjectRemark", "subject_remark", "string", false, 300),
      field("headRemark", "head_remark", "string", false, 300),
      field("classRemark", "class_remark", "string", false, 300),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 12,
  }),

  // --- Learners and Phase 2 pilot records. ---
  learners: entity({
    entity: "learners",
    table: "learners",
    keyFields: ["id"],
    // `public_code` is a report-access credential and is deliberately NOT
    // allow-listed (design §3.1); guardian contacts sync as their own
    // staff-audience entity below, never riding along on the learner row.
    fields: [
      field("id", "id", "string", false, 120),
      field("roll", "roll", "number"),
      field("fullName", "full_name", "string", false, 160),
      field("gender", "gender", "string", false, 24),
      field("gradeId", "grade_id", "string", false, 120),
      field("streamId", "stream_id", "string", false, 120),
      field("status", "status", "string", false, 32),
      field("admissionNumber", "admission_number", "string", true, 80),
      field("cohortYear", "cohort_year", "string", false, 120),
    ],
    scope: {
      audience: "school",
      learnerIdField: "id",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
    },
    conflictPolicy: "field_merge_identity_explicit",
    offlineWritePhase: 3,
    sensitivity: "sensitive",
    dependencyRank: 20,
  }),
  marks: entity({
    entity: "marks",
    table: "marks",
    keyFields: ["learnerId", "subjectId", "examId", "yearId", "termId"],
    fields: [
      field("learnerId", "learner_id", "string", false, 120),
      field("subjectId", "subject_id", "string", false, 120),
      field("examId", "exam_id", "string", false, 120),
      // Nullable for absent/excused semantics; manual entry stays integer
      // 0-100 and import values are hashed exactly as stored.
      field("score", "score", "number", true),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("gradeId", "grade_id", "string", false, 120),
      field("streamId", "stream_id", "string", false, 120),
      field("status", "status", "string", false, 32),
    ],
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
      subjectIdField: "subjectId",
    },
    conflictPolicy: "explicit",
    offlineWritePhase: 2,
    sensitivity: "normal",
    dependencyRank: 30,
  }),
  daily_attendance: entity({
    entity: "daily_attendance",
    table: "daily_attendance",
    keyFields: ["learnerId", "attendanceDate"],
    fields: [
      field("learnerId", "learner_id", "string", false, 120),
      field("attendanceDate", "attendance_date", "date"),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("gradeId", "grade_id", "string", false, 120),
      field("streamId", "stream_id", "string", false, 120),
      field("status", "status", "string", false, 32),
      field("note", "note", "string", false, 600),
    ],
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
    },
    // Present vs absent is a safeguarding fact: explicit conflict, with
    // note-only differences field-merged (design §3.2).
    conflictPolicy: "explicit_note_merge",
    offlineWritePhase: 2,
    sensitivity: "normal",
    dependencyRank: 30,
  }),
  term_notes: entity({
    entity: "term_notes",
    table: "learner_term_notes",
    keyFields: ["learnerId", "yearId", "termId"],
    fields: [
      field("learnerId", "learner_id", "string", false, 120),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("daysPresent", "days_present", "number", true),
      field("daysExpected", "days_expected", "number", true),
      field("conduct", "conduct", "string", false, 300),
      field("comment", "comment", "string", false, 600),
    ],
    scope: { audience: "school", learnerIdField: "learnerId" },
    conflictPolicy: "field_merge",
    offlineWritePhase: 2,
    sensitivity: "normal",
    dependencyRank: 31,
  }),
  subject_remarks: entity({
    entity: "subject_remarks",
    table: "subject_remarks",
    keyFields: ["learnerId", "subjectId", "yearId", "termId"],
    fields: [
      field("learnerId", "learner_id", "string", false, 120),
      field("subjectId", "subject_id", "string", false, 120),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("remark", "remark", "string", false, 600),
    ],
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      subjectIdField: "subjectId",
    },
    conflictPolicy: "field_merge",
    offlineWritePhase: 2,
    sensitivity: "normal",
    dependencyRank: 31,
  }),
  mark_controls: entity({
    entity: "mark_controls",
    table: "mark_controls",
    keyFields: ["yearId", "termId", "examId"],
    fields: [
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("examId", "exam_id", "string", false, 120),
      field("entryAllowed", "entry_allowed", "boolean"),
      field("editAllowed", "edit_allowed", "boolean"),
      field("reason", "reason", "string", false, 600),
      field("deadlineAt", "deadline_at", "timestamp", true),
      field("adminsCanEnter", "admins_can_enter", "boolean"),
      field("subjectTeachersCanEnter", "subject_teachers_can_enter", "boolean"),
      field("classTeachersCanEnter", "class_teachers_can_enter", "boolean"),
      field("classTeachersAllSubjects", "class_teachers_all_subjects", "boolean"),
      field("adminsCanViewMarks", "admins_can_view_marks", "boolean"),
      field("subjectTeachersCanViewMarks", "subject_teachers_can_view_marks", "boolean"),
      field("classTeachersCanViewMarks", "class_teachers_can_view_marks", "boolean"),
      field("adminsCanEditLocked", "admins_can_edit_locked", "boolean"),
      field("subjectTeachersCanEditLocked", "subject_teachers_can_edit_locked", "boolean"),
      field("classTeachersCanEditLocked", "class_teachers_can_edit_locked", "boolean"),
    ],
    // Locks must be visible offline before mark entry (design §3.1).
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 13,
  }),

  // --- Settings singletons (explicit conflict, privileged edit later). ---
  school_profile: entity({
    entity: "school_profile",
    table: "school_profile",
    keyFields: ["id"],
    // Report-card completeness: logo, vision/mission, every report
    // display flag and colour the portal report uses, so an offline
    // report card is identical to the online one. Still excluded:
    // app-icon/welcome presentation columns and the WhatsApp invite
    // (not report data; the invite URL is not needed on devices).
    // logoData is a data URL capped at upload (~1 MB image); it rides
    // this singleton row once per bootstrap/pull change, and the
    // bootstrap byte cap always delivers a single oversized row.
    fields: [
      field("id", "id", "number"),
      field("name", "name", "string", false, 200),
      field("poBox", "po_box", "string", false, 200),
      field("mission", "mission", "string", false, 1200),
      field("vision", "vision", "string", false, 1200),
      field("motto", "motto", "string", false, 600),
      field("headTeacher", "head_teacher", "string", false, 200),
      field("dos", "dos", "string", false, 200),
      field("location", "location", "string", false, 200),
      field("contact", "contact", "string", false, 200),
      field("email", "email", "string", false, 200),
      field("academicYear", "academic_year", "string", false, 40),
      field("termName", "term_name", "string", false, 60),
      field("reportTitle", "report_title", "string", false, 300),
      field("closingDate", "closing_date", "string", false, 100),
      field("resumptionDate", "resumption_date", "string", false, 100),
      field("catNote", "cat_note", "string", false, 600),
      field("activeYearId", "active_year_id", "string", false, 120),
      field("activeTermId", "active_term_id", "string", false, 120),
      field("showRemarks", "show_remarks", "boolean"),
      field("showPositions", "show_positions", "boolean"),
      field("requirements", "requirements", "string", false, 800, 3),
      field("greeting", "greeting", "string", false, 600, 3),
      field("homeNote", "home_note", "string", false, 1200, 3),
      field("publicBaseUrl", "public_base_url", "string", false, 300, 3),
      field("logoData", "logo_data", "string", false, 1500000, 3),
      field("showQr", "show_qr", "boolean", false, undefined, 3),
      field("showChart", "show_chart", "boolean"),
      field("reportExamCount", "report_exam_count", "number"),
      field("showTeacherInitials", "show_teacher_initials", "boolean"),
      field("showSubjectTeacherInitials", "show_subject_teacher_initials", "boolean"),
      field("showSubjectRank", "show_subject_rank", "boolean"),
      field("showMarkLevels", "show_mark_levels", "boolean"),
      field("showMarkPoints", "show_mark_points", "boolean"),
      field("showSubjectSpotlight", "show_subject_spotlight", "boolean", false, undefined, 3),
      field("showPreviousTerm", "show_previous_term", "boolean", false, undefined, 3),
      field("showAttendance", "show_attendance", "boolean", false, undefined, 3),
      field("showCustomRemarks", "show_custom_remarks", "boolean", false, undefined, 3),
      field("term1Color", "color_t1", "string", false, 32, 3),
      field("term2Color", "color_t2", "string", false, 32, 3),
      field("term3Color", "color_t3", "string", false, 32, 3),
      field("reportMarksColor", "report_marks_color", "string", false, 32),
      field("reportTotalMarksColor", "report_total_marks_color", "string", false, 32),
      field("reportPointsColor", "report_points_color", "string", false, 32),
      field("reportLevelsColor", "report_levels_color", "string", false, 32),
      field("reportPositionColor", "report_position_color", "string", false, 32),
      field("reportCatPositionColor", "report_cat_position_color", "string", false, 32),
      field("underlineCatPositions", "underline_cat_positions", "boolean", false, undefined, 3),
      field("catPositionLineStyle", "cat_position_line_style", "string", false, 16, 3),
      field("reportLevelColors", "report_level_colors", "json", false, undefined, 3),
      field("reportPrimaryDomain", "report_primary_domain", "string", false, 300, 3),
      field("reportBackupDomain", "report_backup_domain", "string", false, 300, 3),
      field("showReportLinksOnCard", "show_report_links_on_card", "boolean", false, undefined, 3),
      field("showReportPrimaryLink", "show_report_primary_link", "boolean", false, undefined, 3),
      field("showReportBackupLink", "show_report_backup_link", "boolean", false, undefined, 3),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 5,
  }),
  role_access_policy: entity({
    entity: "role_access_policy",
    table: "role_access_policy",
    keyFields: ["id"],
    fields: [field("id", "id", "number"), field("policy", "policy_json", "json")],
    scope: STAFF_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 6,
  }),
  admission_number_settings: entity({
    entity: "admission_number_settings",
    table: "admission_number_settings",
    keyFields: ["id"],
    fields: [
      field("id", "id", "number"),
      field("prefix", "prefix", "string", false, 20),
      field("includeYear", "include_year", "boolean"),
      field("numberDigits", "number_digits", "number"),
    ],
    scope: STAFF_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 6,
  }),

  // --- Staff directory + assignments: read-only offline, online-managed. ---
  staff_directory: entity({
    entity: "staff_directory",
    // Minimised projection of `users`: credential columns (password_hash,
    // session_version, privileges) and email are never allow-listed. Email
    // stays admin-only on the web (design §3.1).
    table: "users",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("fullName", "full_name", "string", false, 200),
      field("role", "role", "string", false, 40),
      field("initials", "initials", "string", true, 20),
      field("active", "active", "boolean"),
      field("isDeputy", "is_deputy", "boolean"),
    ],
    scope: STAFF_SCOPE,
    conflictPolicy: "read_only",
    offlineWritePhase: "never",
    sensitivity: "sensitive",
    dependencyRank: 15,
  }),
  assignments: entity({
    entity: "assignments",
    table: "assignments",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("userId", "user_id", "string", false, 120),
      field("kind", "kind", "string", false, 60),
      field("gradeId", "grade_id", "string", true, 120),
      field("streamId", "stream_id", "string", true, 120),
      field("subjectId", "subject_id", "string", true, 120),
    ],
    scope: {
      audience: "staff",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
      subjectIdField: "subjectId",
      ownerUserIdField: "userId",
    },
    conflictPolicy: "read_only",
    offlineWritePhase: "never",
    sensitivity: "normal",
    dependencyRank: 16,
  }),
  guardian_contacts: entity({
    entity: "guardian_contacts",
    table: "guardian_contacts",
    keyFields: ["id"],
    // Guardian contact details are sensitive personal data. Access policy
    // mirrors the web rule (requireLearnerContactAccess): school admins and
    // the learner's class teacher / DOS only -- never parents or students,
    // not even for their own child. Audience is therefore "staff" and
    // scope.ts adds the class-teacher stream clause; grade/stream scope
    // columns are populated from the learner row at capture/push/seed time
    // (the contact row itself carries no grade/stream). `created_by` and
    // `updated_at` are deliberately not allow-listed: minimisation, and a
    // re-save with identical details must hash as unchanged.
    fields: [
      field("id", "id", "string", false, 120),
      field("learnerId", "learner_id", "string", false, 120),
      field("name", "name", "string", false, 120),
      field("relationship", "relationship", "string", false, 80),
      field("phone", "phone", "string", false, 60),
      field("email", "email", "string", false, 160),
      field("preferredChannel", "preferred_channel", "string", false, 20),
      field("notes", "notes", "string", false, 500),
    ],
    scope: { audience: "staff", learnerIdField: "learnerId" },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "sensitive",
    dependencyRank: 21,
  }),

  // --- Registry v2 (tranche C): remaining portal modules. ---
  // Timetable lesson times + entries. Web visibility: timetable managers
  // (super admin / deputy, or admins when timetable_admin_permissions
  // allows) see drafts; everyone else sees published year/term scopes
  // only, and teachers are further filtered to their own lessons and
  // assigned classes. scope.ts mirrors that exactly. Offline writes stay
  // online-only this tranche: entry editing has conflict/published-state
  // rules that need their own push design, so devices read the bell and
  // lessons offline but cannot change them.
  timetable_periods: entity({
    entity: "timetable_periods",
    table: "timetable_periods",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("label", "label", "string", false, 80),
      field("startTime", "start_time", "string", false, 20),
      field("endTime", "end_time", "string", false, 20),
      field("sort", "sort", "number"),
      field("isBreak", "is_break", "boolean"),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 4,
    sensitivity: "normal",
    dependencyRank: 14,
    sinceRegistryVersion: 2,
  }),
  timetable_entries: entity({
    entity: "timetable_entries",
    table: "timetable_entries",
    keyFields: ["id"],
    // `created_by`/timestamps are not allow-listed (minimisation; a
    // re-save with identical lesson details must hash as unchanged).
    fields: [
      field("id", "id", "string", false, 120),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("dayOfWeek", "day_of_week", "number"),
      field("periodId", "period_id", "string", false, 120),
      field("gradeId", "grade_id", "string", false, 120),
      field("streamId", "stream_id", "string", true, 120),
      field("subjectId", "subject_id", "string", false, 120),
      field("teacherUserId", "teacher_user_id", "string", false, 120),
      field("room", "room", "string", false, 120),
      field("notes", "notes", "string", false, 300),
      field("blockLength", "block_length", "number"),
      field("locked", "locked", "boolean"),
    ],
    scope: {
      audience: "school",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
      subjectIdField: "subjectId",
      ownerUserIdField: "teacherUserId",
    },
    conflictPolicy: "explicit",
    offlineWritePhase: 4,
    sensitivity: "normal",
    dependencyRank: 15,
    sinceRegistryVersion: 2,
  }),
  homework_tasks: entity({
    entity: "homework_tasks",
    table: "homework_tasks",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("title", "title", "string", false, 140),
      field("instructions", "instructions", "string", false, 3000),
      field("subjectId", "subject_id", "string", false, 120),
      field("gradeId", "grade_id", "string", false, 120),
      field("streamId", "stream_id", "string", true, 120),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("dueDate", "due_date", "date"),
      field("assignedBy", "assigned_by", "string", true, 120),
    ],
    scope: {
      audience: "school",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
      subjectIdField: "subjectId",
      ownerUserIdField: "assignedBy",
    },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 32,
    sinceRegistryVersion: 2,
  }),
  homework_progress: entity({
    entity: "homework_progress",
    table: "homework_progress",
    keyFields: ["taskId", "learnerId"],
    // Grade/stream scope columns are populated from the learner row at
    // capture/push/seed time (the progress row carries neither), the
    // same pattern as guardian_contacts.
    fields: [
      field("taskId", "task_id", "string", false, 120),
      field("learnerId", "learner_id", "string", false, 120),
      field("status", "status", "string", false, 20),
    ],
    scope: { audience: "school", learnerIdField: "learnerId" },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 33,
    sinceRegistryVersion: 2,
  }),
  school_events: entity({
    entity: "school_events",
    table: "school_events",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("title", "title", "string", false, 140),
      field("eventDate", "event_date", "date"),
      field("audience", "audience", "string", false, 20),
      field("venue", "venue", "string", false, 160),
      field("details", "details", "string", false, 2000),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 17,
    sinceRegistryVersion: 2,
  }),
  textbook_assignments: entity({
    entity: "textbook_assignments",
    table: "learner_textbook_assignments",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("learnerId", "learner_id", "string", false, 120),
      field("title", "title", "string", false, 160),
      field("author", "author", "string", false, 120),
      field("subjectId", "subject_id", "string", true, 120),
      field("dueDate", "due_date", "date", true),
      field("notes", "notes", "string", false, 500),
      field("assignedBy", "assigned_by", "string", true, 120),
      field("assignmentGroupId", "assignment_group_id", "string", true, 120),
    ],
    // Grade/stream scope comes from the learner row (see
    // homework_progress note); subject scope is on the row itself.
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      subjectIdField: "subjectId",
      ownerUserIdField: "assignedBy",
    },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 34,
    sinceRegistryVersion: 2,
  }),
  // Portal mail inbox + newsletters. A notification reaches a device
  // only when the actor is a recipient or the sender (scope.ts checks
  // notification_recipients; the single owner scope column cannot
  // represent fan-out, so it carries the sender). Recipients sync as
  // their own owner-scoped entity so read state converges per device.
  // Deleting a notification captures recipient tombstones first, so a
  // former recipient's device drops the inbox row even though the
  // notification tombstone itself is no longer recipient-visible.
  notifications: entity({
    entity: "notifications",
    table: "notifications",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("fromUser", "from_user", "string", false, 120),
      field("toRole", "to_role", "string", true, 40),
      field("toUser", "to_user", "string", true, 120),
      field("title", "title", "string", false, 200),
      field("body", "body", "string", false, 8000),
      field("kind", "kind", "string", false, 30),
      field("scopeLabel", "scope_label", "string", false, 200),
      field("createdAt", "created_at", "timestamp"),
    ],
    scope: { audience: "school", ownerUserIdField: "fromUser" },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "sensitive",
    dependencyRank: 35,
    sinceRegistryVersion: 2,
  }),
  notification_recipients: entity({
    entity: "notification_recipients",
    table: "notification_recipients",
    keyFields: ["notificationId", "userId"],
    fields: [
      field("notificationId", "notification_id", "string", false, 120),
      field("userId", "user_id", "string", false, 120),
      field("readAt", "read_at", "timestamp", true),
    ],
    scope: { audience: "school", ownerUserIdField: "userId" },
    conflictPolicy: "field_merge",
    offlineWritePhase: 3,
    sensitivity: "normal",
    dependencyRank: 36,
    sinceRegistryVersion: 2,
  }),
  parent_meeting_requests: entity({
    entity: "parent_meeting_requests",
    table: "parent_meeting_requests",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("learnerId", "learner_id", "string", false, 120),
      field("parentUserId", "parent_user_id", "string", false, 120),
      field("topic", "topic", "string", false, 300),
      field("preferredMethod", "preferred_method", "string", false, 20),
      field("preferredDate", "preferred_date", "date", true),
      field("status", "status", "string", false, 20),
      field("staffResponse", "staff_response", "string", false, 800),
      field("createdAt", "created_at", "timestamp"),
    ],
    // Grade/stream scope from the learner row, as above.
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      ownerUserIdField: "parentUserId",
    },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "sensitive",
    dependencyRank: 37,
    sinceRegistryVersion: 2,
  }),
  // QR parent feedback: staff-only. `parent_email` is deliberately NOT
  // allow-listed (minimisation; replies go through the web flow which
  // reads it server-side), and the denormalised learner/grade/stream
  // names are excluded because the device already holds the learner.
  qr_parent_feedback: entity({
    entity: "qr_parent_feedback",
    table: "qr_parent_feedback",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("learnerId", "learner_id", "string", false, 120),
      field("parentName", "parent_name", "string", false, 120),
      field("teacherUserId", "teacher_user_id", "string", true, 120),
      field("teacherUserIds", "teacher_user_ids", "json"),
      field("recipientScope", "recipient_scope", "string", false, 30),
      field("message", "message", "string", false, 1500),
      field("status", "status", "string", false, 20),
      field("staffReply", "staff_reply", "string", false, 1200),
      field("createdAt", "created_at", "timestamp"),
    ],
    scope: { audience: "staff", learnerIdField: "learnerId" },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "sensitive",
    dependencyRank: 38,
    sinceRegistryVersion: 2,
  }),
  // Document metadata only. Content bytes live in
  // school_document_contents (never sync) and are fetched on demand via
  // the authenticated native document endpoint, then cached on device;
  // contentHash lets the device verify its cached copy.
  documents: entity({
    entity: "documents",
    table: "school_documents",
    keyFields: ["id"],
    fields: [
      field("id", "id", "string", false, 120),
      field("title", "title", "string", false, 200),
      field("filename", "filename", "string", false, 200),
      field("kind", "kind", "string", false, 20),
      field("mimeType", "mime_type", "string", false, 160),
      field("sizeBytes", "size_bytes", "number"),
      field("contentHash", "content_hash", "string", false, 80),
      field("visibility", "visibility", "string", false, 20),
      field("learnerId", "learner_id", "string", true, 120),
      field("uploadedBy", "uploaded_by", "string", true, 120),
      field("createdAt", "created_at", "timestamp"),
    ],
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      ownerUserIdField: "uploadedBy",
    },
    conflictPolicy: "explicit",
    offlineWritePhase: 3,
    sensitivity: "sensitive",
    dependencyRank: 39,
    sinceRegistryVersion: 2,
  }),
  // --- Registry v3: KJSEA pathway outputs for report-card parity. ---
  pathway_scores: entity({
    entity: "pathway_scores",
    table: "learner_pathway_scores",
    keyFields: ["learnerId", "yearId", "termId"],
    // Official KJSEA pathway outputs entered by authorised admins on the
    // web (savePathwayScores); numeric(7,4) columns sync as numbers,
    // each nullable (a pathway may be unrecorded). Read-only on devices
    // this tranche: offline editing of official outputs needs its own
    // permission/conflict design, so push rejects it as not-yet-syncable.
    fields: [
      field("learnerId", "learner_id", "string", false, 120),
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("artsSports", "arts_sports", "number", true),
      field("socialSciences", "social_sciences", "number", true),
      field("stem", "stem", "number", true),
    ],
    scope: { audience: "school", learnerIdField: "learnerId" },
    conflictPolicy: "explicit",
    offlineWritePhase: 4,
    sensitivity: "sensitive",
    dependencyRank: 34,
    sinceRegistryVersion: 3,
  }),
  // --- Registry v4: term CAT configuration + historical placements. ---
  // Which exams are active for a year/term (web saveTermAssessments).
  // Natural key is (yearId, termId, examId); the surrogate `id` column
  // is deliberately not allow-listed. Structure-scoped like
  // mark_controls: every role may read it, devices never write it.
  term_assessments: entity({
    entity: "term_assessments",
    table: "term_assessments",
    keyFields: ["yearId", "termId", "examId"],
    fields: [
      field("yearId", "year_id", "string", false, 120),
      field("termId", "term_id", "string", false, 120),
      field("examId", "exam_id", "string", false, 120),
      field("active", "active", "boolean"),
    ],
    scope: SCHOOL_SCOPE,
    conflictPolicy: "read_only",
    offlineWritePhase: "never",
    sensitivity: "normal",
    dependencyRank: 13,
    sinceRegistryVersion: 4,
  }),
  // The grade/stream a learner was placed in for each academic year
  // (historical cohorts, learners year filter). `recorded_at` is not
  // allow-listed (a re-save of the same placement must hash unchanged).
  // Grade/stream scope columns ride the row itself.
  learner_year_placements: entity({
    entity: "learner_year_placements",
    table: "learner_year_placements",
    keyFields: ["learnerId", "yearId"],
    fields: [
      field("learnerId", "learner_id", "string", false, 120),
      field("yearId", "year_id", "string", false, 120),
      field("gradeId", "grade_id", "string", false, 120),
      field("streamId", "stream_id", "string", false, 120),
    ],
    scope: {
      audience: "school",
      learnerIdField: "learnerId",
      gradeIdField: "gradeId",
      streamIdField: "streamId",
    },
    conflictPolicy: "read_only",
    offlineWritePhase: "never",
    sensitivity: "normal",
    dependencyRank: 21,
    sinceRegistryVersion: 4,
  }),
};

export const SYNC_ENTITY_NAMES: readonly string[] = Object.keys(SYNC_REGISTRY);

/**
 * Entities a client declaring `registryVersion` may receive. An absent
 * or invalid declaration is treated as v1 (the previous app release),
 * never as "everything": sending unknown entities to an old client
 * breaks its bootstrap completeness check.
 */
export function syncEntitiesForRegistryVersion(
  registryVersion: number | undefined | null,
): string[] {
  const version =
    typeof registryVersion === "number" &&
    Number.isInteger(registryVersion) &&
    registryVersion >= 1
      ? Math.min(registryVersion, NATIVE_SYNC_REGISTRY_VERSION)
      : 1;
  return SYNC_ENTITY_NAMES.filter(
    (name) => SYNC_REGISTRY[name].sinceRegistryVersion <= version,
  );
}

/**
 * Entities that must never sync (design §3.1): user credentials, backups,
 * mail outbox, and audit logs. Registry-enforced below and asserted absent
 * by tests. `staff_directory` is a minimised projection of `users`, not the
 * `users` entity; its field allow-list excludes every credential column.
 */
export const NEVER_SYNC_ENTITIES: readonly string[] = [
  "users",
  "user_credentials",
  "backups",
  "office_backups",
  "mail_outbox",
  "audit_log",
  "school_audit_log",
  "mark_audit_log",
  "parent_login_codes",
  "parent_password_reset_codes",
  "desktop_sync_pairing_codes",
  "native_devices",
];

export const NEVER_SYNC_TABLES: readonly string[] = [
  "office_backups",
  "mail_outbox",
  "school_audit_log",
  "mark_audit_log",
  "parent_login_codes",
  "parent_password_reset_codes",
  "parent_login_events",
  "desktop_sync_pairing_codes",
  "native_devices",
  "native_sync_change_log",
  "native_sync_row_state",
  "local_first_operation_ledger",
  // Document bytes are fetched on demand, never bulk-synced.
  "school_document_contents",
];

export const NEVER_SYNC_FIELD_NAMES: readonly string[] = [
  "password_hash",
  "passwordHash",
  "last_password",
  "lastPassword",
  "token_hash",
  "tokenHash",
  "previous_token_hash",
  "previousTokenHash",
  "code_hash",
  "codeHash",
  "session_version",
  "sessionVersion",
  "public_code",
  "publicCode",
];

/** Legacy snapshot-sync entity name -> native registry entity name. */
export const LEGACY_SYNC_ENTITY_MAP: Readonly<Record<string, string>> = {
  grades: "grades",
  streams: "streams",
  subjects: "subjects",
  exams: "exams",
  academicYears: "academic_years",
  terms: "terms",
  termDates: "term_dates",
  gradingBands: "grading_bands",
  learners: "learners",
  marks: "marks",
  dailyAttendance: "daily_attendance",
  learnerTermNotes: "term_notes",
};

export function isSyncEntity(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(SYNC_REGISTRY, name);
}

export function getSyncEntity(name: string): SyncEntityDef {
  const def = SYNC_REGISTRY[name];
  if (!def) {
    throw new Error(
      NEVER_SYNC_ENTITIES.includes(name)
        ? `Entity "${name}" must never sync.`
        : `Unknown sync entity "${name}".`,
    );
  }
  return def;
}

/** Structural registry checks; runs at module load so drift fails loudly. */
export function validateSyncRegistry(
  registry: Readonly<Record<string, SyncEntityDef>> = SYNC_REGISTRY,
): string[] {
  const problems: string[] = [];
  for (const [name, def] of Object.entries(registry)) {
    if (def.entity !== name) problems.push(`${name}: entity field mismatch`);
    if (NEVER_SYNC_ENTITIES.includes(name)) {
      problems.push(`${name}: never-sync entity is registered`);
    }
    if (NEVER_SYNC_TABLES.includes(def.table)) {
      problems.push(`${name}: never-sync table ${def.table} is registered`);
    }
    if (def.table === "users" && name !== "staff_directory") {
      problems.push(`${name}: only staff_directory may project the users table`);
    }
    const fieldNames = new Set<string>();
    for (const f of def.fields) {
      if (fieldNames.has(f.name)) problems.push(`${name}: duplicate field ${f.name}`);
      fieldNames.add(f.name);
      if (NEVER_SYNC_FIELD_NAMES.includes(f.name) || NEVER_SYNC_FIELD_NAMES.includes(f.column)) {
        problems.push(`${name}: never-sync field ${f.name} is allow-listed`);
      }
    }
    if (def.keyFields.length === 0) problems.push(`${name}: no key fields`);
    for (const keyField of def.keyFields) {
      if (!fieldNames.has(keyField)) {
        problems.push(`${name}: key field ${keyField} is not allow-listed`);
      }
    }
    for (const f of def.fields) {
      const fieldSince = f.sinceRegistryVersion ?? 1;
      if (
        !Number.isInteger(fieldSince) ||
        fieldSince < 1 ||
        fieldSince > NATIVE_SYNC_REGISTRY_VERSION
      ) {
        problems.push(`${name}: field ${f.name} sinceRegistryVersion out of range`);
      }
      // A client that may receive the entity must receive its key fields,
      // or it cannot address the row at all.
      if (def.keyFields.includes(f.name) && fieldSince > def.sinceRegistryVersion) {
        problems.push(`${name}: key field ${f.name} is newer than the entity`);
      }
    }
    if (
      !Number.isInteger(def.sinceRegistryVersion) ||
      def.sinceRegistryVersion < 1 ||
      def.sinceRegistryVersion > NATIVE_SYNC_REGISTRY_VERSION
    ) {
      problems.push(`${name}: sinceRegistryVersion out of range`);
    }
    for (const scopeField of [
      def.scope.learnerIdField,
      def.scope.gradeIdField,
      def.scope.streamIdField,
      def.scope.subjectIdField,
      def.scope.ownerUserIdField,
    ]) {
      if (scopeField && !fieldNames.has(scopeField)) {
        problems.push(`${name}: scope field ${scopeField} is not allow-listed`);
      }
    }
  }
  for (const [legacy, native] of Object.entries(LEGACY_SYNC_ENTITY_MAP)) {
    if (!registry[native]) problems.push(`legacy ${legacy} maps to unregistered ${native}`);
  }
  return problems;
}

const registryProblems = validateSyncRegistry();
if (registryProblems.length > 0) {
  throw new Error(`Invalid sync registry: ${registryProblems.join("; ")}`);
}

/**
 * Canonical JSON (design §2.6): object keys sorted, explicit nulls, numbers
 * normalised (`74` and `74.0` canonicalise identically, `-0` becomes `0`),
 * dates `YYYY-MM-DD` and timestamps ISO-8601 UTC with milliseconds when the
 * field type says so. Changing canonicalisation requires bumping
 * `NATIVE_SYNC_HASH_VERSION` and forcing a re-bootstrap.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Cannot canonicalise a non-finite number.");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error("Cannot canonicalise an invalid date.");
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  throw new Error(`Cannot canonicalise a value of type ${typeof value}.`);
}

function normalizeFieldValue(def: SyncFieldDef, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (def.type === "number" && typeof value === "string") {
    // Postgres numeric columns can arrive as strings; hash the number.
    const parsed = Number(value);
    if (value.trim() !== "" && Number.isFinite(parsed)) return parsed;
    throw new Error(`Field ${def.name} must be a number.`);
  }
  if (def.type === "timestamp") {
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new Error(`Field ${def.name} must be a timestamp.`);
    return date.toISOString();
  }
  if (def.type === "date" && value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error(`Field ${def.name} must be a date.`);
    return value.toISOString().slice(0, 10);
  }
  return value;
}

/**
 * Project a row onto the entity allow-list with explicit nulls. Unknown
 * fields (including credential-shaped ones) are dropped, never stored in a
 * change-log payload.
 */
export function canonicalRowData(
  entityName: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const def = getSyncEntity(entityName);
  const out: Record<string, unknown> = {};
  for (const f of def.fields) out[f.name] = normalizeFieldValue(f, data[f.name]);
  return out;
}

export function canonicalRowJson(entityName: string, data: Record<string, unknown>): string {
  return canonicalJson(canonicalRowData(entityName, data));
}

/** SHA-256 hex of the canonical row JSON. Version is primary, hash secondary. */
export function nativeSyncRowHash(entityName: string, data: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalRowJson(entityName, data)).digest("hex");
}

/**
 * Project a full row to the fields a client declaring `registryVersion`
 * may receive: canonical allow-list projection, then drop fields whose
 * `sinceRegistryVersion` is newer than the client. This is what makes
 * additive fields non-breaking for installed clients that reject
 * unknown fields; the caller must hash the projected row, not the full
 * row, so the client's integrity check verifies exactly what it got.
 * An absent/invalid declaration means v1, matching entity gating.
 */
export function projectRowForRegistryVersion(
  entityName: string,
  data: Record<string, unknown>,
  registryVersion: number | undefined | null,
): Record<string, unknown> {
  const version =
    typeof registryVersion === "number" &&
    Number.isInteger(registryVersion) &&
    registryVersion >= 1
      ? Math.min(registryVersion, NATIVE_SYNC_REGISTRY_VERSION)
      : 1;
  const def = getSyncEntity(entityName);
  const canonical = canonicalRowData(entityName, data);
  if (version >= NATIVE_SYNC_REGISTRY_VERSION) return canonical;
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    if ((f.sinceRegistryVersion ?? 1) <= version) out[f.name] = canonical[f.name];
  }
  return out;
}

/** SHA-256 hex of the canonical JSON of an already-projected row. */
export function projectedRowHash(projected: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalJson(projected)).digest("hex");
}

/**
 * Entity key string: key values joined by `|` with `%`-escaping
 * (`%` -> `%25`, `|` -> `%7C`), per design §2.6.
 */
export function escapeEntityKeyPart(value: unknown): string {
  if (value === null || value === undefined) {
    throw new Error("Entity key parts must not be null.");
  }
  const text = typeof value === "number" ? String(Object.is(value, -0) ? 0 : value) : String(value);
  return text.replace(/%/g, "%25").replace(/\|/g, "%7C");
}

export function entityKeyFromParts(parts: readonly unknown[]): string {
  if (parts.length === 0) throw new Error("Entity key needs at least one part.");
  return parts.map(escapeEntityKeyPart).join("|");
}

export function entityKeyFor(entityName: string, data: Record<string, unknown>): string {
  const def = getSyncEntity(entityName);
  return entityKeyFromParts(def.keyFields.map((keyField) => data[keyField]));
}

export function parseEntityKey(key: string): string[] {
  return key
    .split("|")
    .map((part) =>
      part.replace(/%(25|7C)/gi, (match) => (match.toUpperCase() === "%25" ? "%" : "|")),
    );
}

export interface SyncScopeColumns {
  learnerId: string | null;
  gradeId: string | null;
  streamId: string | null;
  subjectId: string | null;
  ownerUserId: string | null;
  audience: string;
}

function scopeValue(data: Record<string, unknown>, fieldName?: string): string | null {
  if (!fieldName) return null;
  const value = data[fieldName];
  return value === null || value === undefined ? null : String(value);
}

export function extractScope(entityName: string, data: Record<string, unknown>): SyncScopeColumns {
  const def = getSyncEntity(entityName);
  return {
    learnerId: scopeValue(data, def.scope.learnerIdField),
    gradeId: scopeValue(data, def.scope.gradeIdField),
    streamId: scopeValue(data, def.scope.streamIdField),
    subjectId: scopeValue(data, def.scope.subjectIdField),
    ownerUserId: scopeValue(data, def.scope.ownerUserIdField),
    audience: def.scope.audience,
  };
}

export type SyncOrigin = "web" | "native" | "import" | "restore" | "system" | "legacy_sync";

const SYNC_ORIGINS: readonly string[] = [
  "web",
  "native",
  "import",
  "restore",
  "system",
  "legacy_sync",
];

/**
 * Incident kill switch: only an explicit `NATIVE_SYNC_ENABLED=false`
 * disables native sync. Unset or `true` lets the database settings
 * (`native_sync_settings`, edited by the super admin in the portal)
 * govern, so turning sync on is one portal action with no environment
 * change or redeploy.
 */
export function nativeSyncEnvKillSwitch(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NATIVE_SYNC_ENABLED?.trim().toLowerCase() === "false";
}

/**
 * Capture is enabled when the database switch
 * `native_sync_settings.sync_enabled` is on and the environment kill
 * switch is not. Fails closed when the S1 settings table/row does not
 * exist yet, so this package is safe to merge before or after the schema
 * package and never opens capture by accident.
 */
export async function isNativeSyncCaptureEnabled(
  tx: Sql,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (nativeSyncEnvKillSwitch(env)) return false;
  const present = await tx.query<{ reg: string | null }>(
    "select to_regclass('public.native_sync_settings') as reg",
  );
  if (!present[0]?.reg) return false;
  const rows = await tx.query<{ sync_enabled: boolean }>(
    "select sync_enabled from native_sync_settings where id = 1",
  );
  return rows[0]?.sync_enabled === true;
}

export interface AppendChangeInput {
  entity: string;
  operation: "upsert" | "delete";
  /** Row data for upserts; for deletes, at least the key fields (for scope). */
  data?: Record<string, unknown> | null;
  /** Precomputed entity key; defaults to the key fields of `data`. */
  key?: string;
  actorId?: string | null;
  deviceId?: string | null;
  operationId?: string | null;
  origin: SyncOrigin;
  schoolId?: number;
  /** Scope override, mainly for deletes whose row is already gone. */
  scope?: Partial<SyncScopeColumns>;
}

export interface AppendChangeResult {
  applied: boolean;
  reason?: "disabled" | "unchanged";
  entity: string;
  entityKey: string;
  version?: number;
  hash?: string | null;
  seq?: number;
}

export interface AppendChangeOptions {
  env?: Record<string, string | undefined>;
  /**
   * Set when the caller already verified capture is enabled inside this
   * transaction (avoids a settings query per row in a batch).
   */
  captureEnabled?: boolean;
}

/**
 * Record one captured mutation: upsert `native_sync_row_state` (version + 1,
 * tombstone on delete) and insert the `native_sync_change_log` row, in the
 * caller's transaction so capture can never diverge from the domain write.
 *
 * A same-hash upsert or a repeated delete is a no-op (`reason: "unchanged"`,
 * no version bump, no log row), mirroring the web unchanged-mark rule.
 * When capture is disabled this writes nothing and returns
 * `reason: "disabled"`.
 */
export async function appendChange(
  tx: Sql,
  input: AppendChangeInput,
  options: AppendChangeOptions = {},
): Promise<AppendChangeResult> {
  const def = getSyncEntity(input.entity);
  if (!SYNC_ORIGINS.includes(input.origin)) {
    throw new Error(`Unknown sync origin "${input.origin}".`);
  }
  if (input.operation !== "upsert" && input.operation !== "delete") {
    throw new Error(`Unknown sync operation "${String(input.operation)}".`);
  }
  const data = input.data ?? null;
  if (input.operation === "upsert" && !data) {
    throw new Error(`appendChange upsert for ${def.entity} needs row data.`);
  }
  const entityKey = input.key ?? (data ? entityKeyFor(def.entity, data) : null);
  if (!entityKey) {
    throw new Error(`appendChange for ${def.entity} needs a key or key fields in data.`);
  }

  const enabled = options.captureEnabled ?? (await isNativeSyncCaptureEnabled(tx, options.env));
  if (!enabled) {
    return { applied: false, reason: "disabled", entity: def.entity, entityKey };
  }

  const payload = input.operation === "upsert" ? canonicalRowData(def.entity, data!) : null;
  const hash = payload ? nativeSyncRowHash(def.entity, payload) : null;
  const scope: SyncScopeColumns = {
    ...extractScope(def.entity, payload ?? data ?? {}),
    ...input.scope,
  };
  const schoolId = input.schoolId ?? 1;

  const stateRows = await tx.query<{ epoch: number | string }>(
    "select epoch from native_sync_state where id = 1",
  );
  const epoch = stateRows[0] ? Number(stateRows[0].epoch) : 1;

  const upserted =
    input.operation === "upsert"
      ? await tx.query<{ version: number | string }>(
          `insert into native_sync_row_state
             (entity_type, entity_key, school_id, version, row_hash, last_seq,
              deleted_at, learner_id, grade_id, stream_id, subject_id,
              owner_user_id, audience, updated_at)
           values ($1, $2, $3, 1, $4, null, null, $5, $6, $7, $8, $9, $10, now())
           on conflict (entity_type, entity_key) do update set
             version = native_sync_row_state.version + 1,
             school_id = excluded.school_id,
             row_hash = excluded.row_hash,
             deleted_at = null,
             learner_id = excluded.learner_id,
             grade_id = excluded.grade_id,
             stream_id = excluded.stream_id,
             subject_id = excluded.subject_id,
             owner_user_id = excluded.owner_user_id,
             audience = excluded.audience,
             updated_at = now()
           where native_sync_row_state.row_hash is distinct from excluded.row_hash
              or native_sync_row_state.deleted_at is not null
           returning version`,
          [
            def.entity,
            entityKey,
            schoolId,
            hash,
            scope.learnerId,
            scope.gradeId,
            scope.streamId,
            scope.subjectId,
            scope.ownerUserId,
            scope.audience,
          ],
        )
      : await tx.query<{ version: number | string }>(
          `insert into native_sync_row_state
             (entity_type, entity_key, school_id, version, row_hash, last_seq,
              deleted_at, learner_id, grade_id, stream_id, subject_id,
              owner_user_id, audience, updated_at)
           values ($1, $2, $3, 1, null, null, now(), $4, $5, $6, $7, $8, $9, now())
           on conflict (entity_type, entity_key) do update set
             version = native_sync_row_state.version + 1,
             school_id = excluded.school_id,
             row_hash = null,
             deleted_at = now(),
             learner_id = excluded.learner_id,
             grade_id = excluded.grade_id,
             stream_id = excluded.stream_id,
             subject_id = excluded.subject_id,
             owner_user_id = excluded.owner_user_id,
             audience = excluded.audience,
             updated_at = now()
           where native_sync_row_state.deleted_at is null
           returning version`,
          [
            def.entity,
            entityKey,
            schoolId,
            scope.learnerId,
            scope.gradeId,
            scope.streamId,
            scope.subjectId,
            scope.ownerUserId,
            scope.audience,
          ],
        );

  if (!upserted[0]) {
    const existing = await tx.query<{ version: number | string; last_seq: number | string | null }>(
      "select version, last_seq from native_sync_row_state where entity_type = $1 and entity_key = $2",
      [def.entity, entityKey],
    );
    return {
      applied: false,
      reason: "unchanged",
      entity: def.entity,
      entityKey,
      version: existing[0] ? Number(existing[0].version) : undefined,
      hash,
      seq: existing[0]?.last_seq != null ? Number(existing[0].last_seq) : undefined,
    };
  }

  const version = Number(upserted[0].version);
  const logged = await tx.query<{ seq: number | string }>(
    `insert into native_sync_change_log
       (school_id, epoch, entity_type, entity_key, operation, row_version,
        row_hash, payload, learner_id, grade_id, stream_id, subject_id,
        owner_user_id, audience, actor_id, device_id, operation_id, origin)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13,
             $14, $15, $16, $17, $18)
     returning seq`,
    [
      schoolId,
      epoch,
      def.entity,
      entityKey,
      input.operation,
      version,
      hash,
      payload ? JSON.stringify(payload) : null,
      scope.learnerId,
      scope.gradeId,
      scope.streamId,
      scope.subjectId,
      scope.ownerUserId,
      scope.audience,
      input.actorId ?? null,
      input.deviceId ?? null,
      input.operationId ?? null,
      input.origin,
    ],
  );
  const seq = Number(logged[0].seq);
  await tx.query(
    "update native_sync_row_state set last_seq = $1 where entity_type = $2 and entity_key = $3",
    [seq, def.entity, entityKey],
  );
  return { applied: true, entity: def.entity, entityKey, version, hash, seq };
}
