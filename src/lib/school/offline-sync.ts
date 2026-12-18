import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "@/lib/db";
import {
  appendChange,
  isNativeSyncCaptureEnabled,
  LEGACY_SYNC_ENTITY_MAP,
} from "./sync-registry.ts";

export const DESKTOP_SYNC_ENTITIES = [
  "grades",
  "streams",
  "subjects",
  "exams",
  "academicYears",
  "terms",
  "termDates",
  "gradingBands",
  "learners",
  "marks",
  "dailyAttendance",
  "learnerTermNotes",
] as const;
export type DesktopSyncEntity = typeof DESKTOP_SYNC_ENTITIES[number];
export type SyncPrimitive = string | number | boolean | null;
export type SyncRecord = Record<string, SyncPrimitive>;
export type SyncSnapshot = Record<DesktopSyncEntity, SyncRecord[]>;
export type SyncRecordCounts = Record<DesktopSyncEntity, number>;

export function countSyncSnapshotRecords(snapshot: SyncSnapshot): SyncRecordCounts {
  return Object.fromEntries(DESKTOP_SYNC_ENTITIES.map((entity) => [entity, snapshot[entity].length])) as SyncRecordCounts;
}

const ENTITY_FIELDS: Record<DesktopSyncEntity, readonly string[]> = {
  grades: ["id", "name", "level", "reportTitle"],
  streams: ["id", "gradeId", "name", "classTeacherLabel", "sort"],
  subjects: ["id", "name", "shortName", "sort"],
  exams: ["id", "name", "code", "sort"],
  academicYears: ["id", "name", "sort"],
  terms: ["id", "name", "sort"],
  termDates: ["yearId", "termId", "closingDate", "openingDate", "reportTitle", "requirements"],
  gradingBands: ["minScore", "code", "points", "subjectRemark", "headRemark", "classRemark"],
  learners: ["id", "roll", "fullName", "gender", "gradeId", "streamId", "status", "publicCode", "admissionNumber", "cohortYear"],
  marks: ["learnerId", "subjectId", "examId", "score", "yearId", "termId", "gradeId", "streamId", "status"],
  dailyAttendance: ["learnerId", "attendanceDate", "yearId", "termId", "gradeId", "streamId", "status"],
  learnerTermNotes: ["learnerId", "yearId", "termId", "daysPresent", "daysExpected", "conduct", "comment"],
};

const KEY_FIELDS: Record<DesktopSyncEntity, readonly string[]> = {
  grades: ["id"],
  streams: ["id"],
  subjects: ["id"],
  exams: ["id"],
  academicYears: ["id"],
  terms: ["id"],
  termDates: ["yearId", "termId"],
  gradingBands: ["minScore"],
  learners: ["id"],
  marks: ["learnerId", "subjectId", "examId", "yearId", "termId"],
  dailyAttendance: ["learnerId", "attendanceDate"],
  learnerTermNotes: ["learnerId", "yearId", "termId"],
};

const SELECT_SQL: Record<DesktopSyncEntity, string> = {
  grades: `select id, name, level, report_title as "reportTitle" from grades order by level, id`,
  streams: `select id, grade_id as "gradeId", name, class_teacher_label as "classTeacherLabel", sort from streams order by grade_id, sort, id`,
  subjects: `select id, name, short_name as "shortName", sort from subjects order by sort, id`,
  exams: `select id, name, code, sort from exams order by sort, id`,
  academicYears: `select id, name, sort from academic_years order by sort, id`,
  terms: `select id, name, sort from terms order by sort, id`,
  termDates: `select year_id as "yearId", term_id as "termId", closing_date as "closingDate", opening_date as "openingDate", report_title as "reportTitle", requirements from term_dates order by year_id, term_id`,
  gradingBands: `select min_score as "minScore", code, points, subject_remark as "subjectRemark", head_remark as "headRemark", class_remark as "classRemark" from grading_bands order by min_score desc`,
  learners: `select id, roll, full_name as "fullName", gender, grade_id as "gradeId", stream_id as "streamId", status, public_code as "publicCode", admission_number as "admissionNumber", cohort_year as "cohortYear" from learners order by id`,
  marks: `select learner_id as "learnerId", subject_id as "subjectId", exam_id as "examId", score, year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", status from marks order by year_id, term_id, exam_id, learner_id, subject_id`,
  dailyAttendance: `select learner_id as "learnerId", to_char(attendance_date, 'YYYY-MM-DD') as "attendanceDate", year_id as "yearId", term_id as "termId", grade_id as "gradeId", stream_id as "streamId", status from daily_attendance order by attendance_date, learner_id`,
  learnerTermNotes: `select learner_id as "learnerId", year_id as "yearId", term_id as "termId", days_present as "daysPresent", days_expected as "daysExpected", conduct, comment from learner_term_notes order by year_id, term_id, learner_id`,
};

const MAX_TEXT = 1_200;
const HASH_RE = /^[a-f0-9]{64}$/;
// Offline hard-deletes are intentionally disabled until durable deletion
// tombstones and explicit deletion resolution are implemented.
const DELETE_SUPPORTED = new Set<DesktopSyncEntity>();
const REMOTE_DELETE_SUPPORTED = new Set<DesktopSyncEntity>(["marks", "dailyAttendance", "learnerTermNotes"]);
const LOCAL_DELETED_SENTINEL = { $localDeleted: true };

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A sync record must be a JSON object.");
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max = 300, nullable = false): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" || value.length > max || value.includes("\u0000")) {
    throw new Error(`Invalid ${field} value in the sync batch.`);
  }
  return value;
}

function identifier(value: unknown, field: string): string {
  const result = text(value, field, 120);
  if (!result || !/^[A-Za-z0-9_.:-]+$/.test(result)) throw new Error(`Invalid ${field} identifier in the sync batch.`);
  return result;
}

function integer(value: unknown, field: string, min = -2_000_000_000, max = 2_000_000_000, nullable = false): number | null {
  if (value === null && nullable) return null;
  if (typeof value !== "number") throw new Error(`Invalid ${field} value in the sync batch.`);
  const result = value;
  if (!Number.isSafeInteger(result) || result < min || result > max) throw new Error(`Invalid ${field} value in the sync batch.`);
  return result;
}

function checkedStatus(value: unknown, allowed: readonly string[], field: string): string {
  const result = text(value, field, 32);
  if (!result || !allowed.includes(result)) throw new Error(`Invalid ${field} value in the sync batch.`);
  return result;
}

export function normalizeSyncRow(entity: DesktopSyncEntity, value: unknown): SyncRecord {
  const raw = objectValue(value);
  const fields = ENTITY_FIELDS[entity];
  const actual = Object.keys(raw).sort();
  const expected = [...fields].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`The ${entity} record has missing or unapproved fields.`);
  }
  const out: SyncRecord = {};
  for (const key of fields) out[key] = raw[key] as SyncPrimitive;
  const id = (key: string, max = 120) => identifier(out[key], key).slice(0, max);
  const str = (key: string, max = MAX_TEXT, nullable = false) => text(out[key], key, max, nullable);
  const num = (key: string, min = -2_000_000_000, max = 2_000_000_000, nullable = false) => integer(out[key], key, min, max, nullable);
  switch (entity) {
    case "grades":
      id("id"); str("name", 100); num("level", 1, 20); str("reportTitle", 200); break;
    case "streams":
      id("id"); id("gradeId"); str("name", 100); str("classTeacherLabel", 160); num("sort"); break;
    case "subjects":
      id("id"); str("name", 120); str("shortName", 40); num("sort"); break;
    case "exams":
      id("id"); str("name", 100); id("code"); num("sort"); break;
    case "academicYears":
      id("id"); str("name", 40); num("sort"); break;
    case "terms":
      id("id"); str("name", 60); num("sort"); break;
    case "termDates":
      id("yearId"); id("termId"); str("closingDate", 100); str("openingDate", 100); str("reportTitle", 200); str("requirements", 800); break;
    case "gradingBands":
      num("minScore", 0, 100); str("code", 20); num("points", 0, 20); str("subjectRemark", 300); str("headRemark", 300); str("classRemark", 300); break;
    case "learners":
      id("id"); num("roll", 1, 1_000_000); str("fullName", 160); str("gender", 24); id("gradeId"); id("streamId"); checkedStatus(out.status, ["active", "archived"], "learner status");
      if (typeof out.status !== "string") throw new Error("Invalid learner status.");
      if (typeof out.publicCode !== "string" || !/^[A-Za-z0-9_-]{6,32}$/.test(out.publicCode)) throw new Error("Invalid learner public code.");
      str("admissionNumber", 80, true); id("cohortYear"); break;
    case "marks":
      id("learnerId"); id("subjectId"); id("examId"); num("score", 0, 100); id("yearId"); id("termId"); id("gradeId"); id("streamId"); checkedStatus(out.status, ["recorded", "missing", "absent", "excused", "withheld", "approved"], "mark status"); break;
    case "dailyAttendance":
      id("learnerId");
      if (typeof out.attendanceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(out.attendanceDate)) throw new Error("Invalid attendance date.");
      id("yearId"); id("termId"); id("gradeId"); id("streamId"); checkedStatus(out.status, ["present", "absent", "late", "excused"], "attendance status"); break;
    case "learnerTermNotes":
      id("learnerId"); id("yearId"); id("termId"); num("daysPresent", 0, 500, true); num("daysExpected", 0, 500, true); str("conduct", 300); str("comment", 600); break;
  }
  return out;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

export function syncRowHash(row: SyncRecord): string {
  return createHash("sha256").update(JSON.stringify(stableValue(row))).digest("hex");
}

export function syncRecordKey(entity: DesktopSyncEntity, row: SyncRecord): string {
  return JSON.stringify(KEY_FIELDS[entity].map((field) => row[field]));
}

function parseRecordKey(entity: DesktopSyncEntity, key: unknown): SyncPrimitive[] {
  if (typeof key !== "string" || key.length > 600) throw new Error("Invalid sync record key.");
  let value: unknown;
  try { value = JSON.parse(key); } catch { throw new Error("Invalid sync record key."); }
  if (!Array.isArray(value) || value.length !== KEY_FIELDS[entity].length) throw new Error("Invalid sync record key.");
  return value.map((part) => {
    if (typeof part === "string" && part.length <= 120 && !part.includes("\u0000")) return part;
    if (typeof part === "number" && Number.isSafeInteger(part)) return part;
    throw new Error("Invalid sync record key.");
  });
}

export async function readDesktopSyncSnapshot(sql: Sql): Promise<SyncSnapshot> {
  const snapshot = {} as SyncSnapshot;
  let total = 0;
  for (const entity of DESKTOP_SYNC_ENTITIES) {
    const rows = await sql.query<SyncRecord>(SELECT_SQL[entity]);
    if (rows.length > 50_000) throw new Error("The school data set exceeds the offline-sync safety limit.");
    const safeRows = rows.map((row) => normalizeSyncRow(entity, row));
    total += safeRows.length;
    if (total > 100_000) throw new Error("The school data set exceeds the offline-sync safety limit.");
    snapshot[entity] = safeRows;
  }
  return snapshot;
}

function snapshotMap(snapshot: SyncSnapshot): Map<string, SyncRecord> {
  const map = new Map<string, SyncRecord>();
  for (const entity of DESKTOP_SYNC_ENTITIES) {
    for (const row of snapshot[entity]) map.set(`${entity}\u0000${syncRecordKey(entity, row)}`, row);
  }
  return map;
}

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("hex")}`;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createDesktopPairingCode(sql: Sql, ownerId: string) {
  const code = randomBytes(12).toString("hex").toUpperCase();
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  await sql.transaction(async (tx) => {
    await tx`update desktop_sync_pairing_codes set revoked_at = now() where created_by = ${ownerId} and used_at is null and revoked_at is null`;
    await tx`insert into desktop_sync_pairing_codes (id, code_hash, created_by, expires_at) values (${makeId("pair")}, ${hashToken(code)}, ${ownerId}, ${expiresAt})`;
  });
  return { code, expiresAt };
}

export async function listDesktopSyncDevices(sql: Sql, ownerId: string) {
  return sql<{ id: string; name: string; createdAt: string; lastSeenAt: string | null; revokedAt: string | null }>`
    select id, name, created_at::text as "createdAt", last_seen_at::text as "lastSeenAt", revoked_at::text as "revokedAt"
    from desktop_sync_devices where owner_id = ${ownerId} order by created_at desc limit 50`;
}

export async function revokeDesktopSyncDevice(sql: Sql, ownerId: string, deviceId: string) {
  const rows = await sql<{ id: string }>`update desktop_sync_devices set revoked_at = coalesce(revoked_at, now()) where id = ${deviceId} and owner_id = ${ownerId} returning id`;
  return rows.length > 0;
}

export async function pairDesktopDevice(sql: Sql, rawCode: string, rawName: string) {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-F0-9]{24}$/.test(code)) return null;
  const printableName = Array.from(rawName, (character) => {
    const point = character.codePointAt(0) ?? 0;
    return point < 32 || point === 127 ? " " : character;
  }).join("");
  const name = printableName.replace(/\s+/g, " ").trim().slice(0, 80) || "School laptop";
  return sql.transaction(async (tx) => {
    const rows = await tx<{ id: string; created_by: string }>`
      select id, created_by from desktop_sync_pairing_codes
      where code_hash = ${hashToken(code)} and used_at is null and revoked_at is null and expires_at > now()
      for update`;
    const pair = rows[0];
    if (!pair) return null;
    const owners = await tx<{ id: string; full_name: string; active: boolean; role: string }>`
      select id, full_name, active, role from users where id = ${pair.created_by}`;
    const owner = owners[0];
    if (!owner || !owner.active || owner.role !== "super_admin") {
      await tx`update desktop_sync_pairing_codes set revoked_at = now() where id = ${pair.id}`;
      return null;
    }
    const token = randomBytes(32).toString("base64url");
    const deviceId = makeId("device");
    await tx`insert into desktop_sync_devices (id, owner_id, name, token_hash) values (${deviceId}, ${owner.id}, ${name}, ${hashToken(token)})`;
    await tx`update desktop_sync_pairing_codes set used_at = now() where id = ${pair.id} and used_at is null`;
    return { token, deviceId, deviceName: name };
  });
}

function printableDeviceName(rawName: string) {
  const printable = Array.from(rawName || "Mukuyu Android phone", (character) => {
    const point = character.codePointAt(0) ?? 0;
    return point < 32 || point === 127 ? " " : character;
  }).join("");
  return printable.replace(/\s+/g, " ").trim().slice(0, 80) || "Mukuyu Android phone";
}

function validInstallationId(value: string) {
  return /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

/** Issue or rotate the credential for the currently authenticated app installation. */
export async function enrollDesktopDevice(
  sql: Sql,
  actor: { id: string; fullName: string; role: string },
  rawInstallationId: string,
  rawName: string,
) {
  if (!validInstallationId(rawInstallationId)) throw new Error("This app installation could not be identified safely.");
  if (!["super_admin", "admin"].includes(actor.role)) {
    throw new Error("Automatic offline synchronization is available only for authorized school administrators.");
  }
  const installationHash = hashToken(rawInstallationId);
  const token = randomBytes(32).toString("base64url");
  const deviceName = printableDeviceName(rawName);
  const deviceId = makeId("device");
  return sql.transaction(async (tx) => {
    await tx`update desktop_sync_devices set revoked_at=now()
      where client_instance_hash=${installationHash} and owner_id <> ${actor.id} and revoked_at is null`;
    const existing = await tx<{ id: string }>`
      select id from desktop_sync_devices
      where owner_id = ${actor.id} and client_instance_hash = ${installationHash} and revoked_at is null
      for update`;
    const id = existing[0]?.id ?? deviceId;
    if (existing[0]) {
      await tx`update desktop_sync_devices set token_hash=${hashToken(token)}, name=${deviceName}, last_seen_at=now() where id=${id}`;
    } else {
      await tx`insert into desktop_sync_devices (id, owner_id, name, token_hash, client_instance_hash, last_seen_at) values (${id}, ${actor.id}, ${deviceName}, ${hashToken(token)}, ${installationHash}, now())`;
    }
    return { token, deviceId: id, deviceName };
  });
}

export async function authenticateDesktopDevice(sql: Sql, token: string) {
  if (token.length < 40 || token.length > 100) return null;
  return sql.transaction(async (tx) => {
    const rows = await tx<{ id: string; ownerId: string; ownerName: string; ownerRole: string }>`
      select d.id, d.owner_id as "ownerId", u.full_name as "ownerName", u.role as "ownerRole"
      from desktop_sync_devices d join users u on u.id = d.owner_id
      where d.token_hash = ${hashToken(token)} and d.revoked_at is null and u.active = true
        and u.role in ('super_admin', 'admin')
      limit 1 for update of d`;
    const device = rows[0];
    if (!device) return null;
    await tx`update desktop_sync_devices set last_seen_at = now() where id = ${device.id} and revoked_at is null`;
    return device;
  });
}

async function writeSyncRow(sql: Sql, entity: DesktopSyncEntity, row: SyncRecord, actorId: string) {
  const s = (key: string) => row[key] as string;
  const n = (key: string) => row[key] as number;
  const nullable = (key: string) => row[key] as string | null;
  switch (entity) {
    case "grades":
      await sql`insert into grades (id, name, level, report_title) values (${s("id")}, ${s("name")}, ${n("level")}, ${s("reportTitle")}) on conflict (id) do update set name=excluded.name, level=excluded.level, report_title=excluded.report_title`;
      return;
    case "streams":
      await sql`insert into streams (id, grade_id, name, class_teacher_label, sort) values (${s("id")}, ${s("gradeId")}, ${s("name")}, ${s("classTeacherLabel")}, ${n("sort")}) on conflict (id) do update set grade_id=excluded.grade_id, name=excluded.name, class_teacher_label=excluded.class_teacher_label, sort=excluded.sort`;
      return;
    case "subjects":
      await sql`insert into subjects (id, name, short_name, sort) values (${s("id")}, ${s("name")}, ${s("shortName")}, ${n("sort")}) on conflict (id) do update set name=excluded.name, short_name=excluded.short_name, sort=excluded.sort`;
      return;
    case "exams":
      await sql`insert into exams (id, name, code, sort) values (${s("id")}, ${s("name")}, ${s("code")}, ${n("sort")}) on conflict (id) do update set name=excluded.name, code=excluded.code, sort=excluded.sort`;
      return;
    case "academicYears":
      await sql`insert into academic_years (id, name, sort) values (${s("id")}, ${s("name")}, ${n("sort")}) on conflict (id) do update set name=excluded.name, sort=excluded.sort`;
      return;
    case "terms":
      await sql`insert into terms (id, name, sort) values (${s("id")}, ${s("name")}, ${n("sort")}) on conflict (id) do update set name=excluded.name, sort=excluded.sort`;
      return;
    case "termDates":
      await sql`insert into term_dates (year_id, term_id, closing_date, opening_date, report_title, requirements) values (${s("yearId")}, ${s("termId")}, ${s("closingDate")}, ${s("openingDate")}, ${s("reportTitle")}, ${s("requirements")}) on conflict (year_id, term_id) do update set closing_date=excluded.closing_date, opening_date=excluded.opening_date, report_title=excluded.report_title, requirements=excluded.requirements`;
      return;
    case "gradingBands":
      await sql`insert into grading_bands (min_score, code, points, subject_remark, head_remark, class_remark) values (${n("minScore")}, ${s("code")}, ${n("points")}, ${s("subjectRemark")}, ${s("headRemark")}, ${s("classRemark")}) on conflict (min_score) do update set code=excluded.code, points=excluded.points, subject_remark=excluded.subject_remark, head_remark=excluded.head_remark, class_remark=excluded.class_remark`;
      return;
    case "learners":
      await sql`insert into learners (id, roll, full_name, gender, grade_id, stream_id, status, public_code, admission_number, cohort_year) values (${s("id")}, ${n("roll")}, ${s("fullName")}, ${s("gender")}, ${s("gradeId")}, ${s("streamId")}, ${s("status")}, ${s("publicCode")}, ${nullable("admissionNumber")}, ${s("cohortYear")}) on conflict (id) do update set roll=excluded.roll, full_name=excluded.full_name, gender=excluded.gender, grade_id=excluded.grade_id, stream_id=excluded.stream_id, status=excluded.status, public_code=excluded.public_code, admission_number=excluded.admission_number, cohort_year=excluded.cohort_year`;
      return;
    case "marks":
      await sql`insert into marks (learner_id, subject_id, exam_id, score, year_id, term_id, grade_id, stream_id, status, updated_by, updated_at) values (${s("learnerId")}, ${s("subjectId")}, ${s("examId")}, ${n("score")}, ${s("yearId")}, ${s("termId")}, ${s("gradeId")}, ${s("streamId")}, ${s("status")}, ${actorId}, now()) on conflict (learner_id, subject_id, exam_id, year_id, term_id) do update set score=excluded.score, grade_id=excluded.grade_id, stream_id=excluded.stream_id, status=excluded.status, updated_by=excluded.updated_by, updated_at=now()`;
      return;
    case "dailyAttendance":
      await sql`insert into daily_attendance (id, learner_id, attendance_date, year_id, term_id, grade_id, stream_id, status, recorded_by, updated_at) values (${makeId("att")}, ${s("learnerId")}, ${s("attendanceDate")}, ${s("yearId")}, ${s("termId")}, ${s("gradeId")}, ${s("streamId")}, ${s("status")}, ${actorId}, now()) on conflict (learner_id, attendance_date) do update set year_id=excluded.year_id, term_id=excluded.term_id, grade_id=excluded.grade_id, stream_id=excluded.stream_id, status=excluded.status, recorded_by=excluded.recorded_by, updated_at=now()`;
      return;
    case "learnerTermNotes":
      await sql`insert into learner_term_notes (learner_id, year_id, term_id, days_present, days_expected, conduct, comment) values (${s("learnerId")}, ${s("yearId")}, ${s("termId")}, ${row.daysPresent as number | null}, ${row.daysExpected as number | null}, ${s("conduct")}, ${s("comment")}) on conflict (learner_id, year_id, term_id) do update set days_present=excluded.days_present, days_expected=excluded.days_expected, conduct=excluded.conduct, comment=excluded.comment`;
      return;
  }
}

async function deleteSyncRow(sql: Sql, entity: DesktopSyncEntity, key: string) {
  if (!DELETE_SUPPORTED.has(entity)) throw new Error(`Deleting ${entity} records is not allowed through offline sync.`);
  const parts = parseRecordKey(entity, key);
  if (entity === "marks") {
    await sql`delete from marks where learner_id=${String(parts[0])} and subject_id=${String(parts[1])} and exam_id=${String(parts[2])} and year_id=${String(parts[3])} and term_id=${String(parts[4])}`;
  } else if (entity === "dailyAttendance") {
    await sql`delete from daily_attendance where learner_id=${String(parts[0])} and attendance_date=${String(parts[1])}`;
  } else if (entity === "learnerTermNotes") {
    await sql`delete from learner_term_notes where learner_id=${String(parts[0])} and year_id=${String(parts[1])} and term_id=${String(parts[2])}`;
  }
}

export type DesktopSyncConflict = {
  entity: DesktopSyncEntity;
  key: string;
  local: SyncRecord | null;
  remote: SyncRecord | null;
  remoteHash: string | null;
};
export type DesktopSyncChange = {
  entity: DesktopSyncEntity;
  key: string;
  baseHash: string | null;
  deleted?: boolean;
  data?: SyncRecord;
};

function normalizeChange(value: unknown): DesktopSyncChange {
  const raw = objectValue(value);
  const allowed = new Set(["entity", "key", "baseHash", "deleted", "data"]);
  if (Object.keys(raw).some((key) => !allowed.has(key))) throw new Error("The sync batch contains an unapproved field.");
  const entity = raw.entity;
  if (typeof entity !== "string" || !(DESKTOP_SYNC_ENTITIES as readonly string[]).includes(entity)) throw new Error("The sync batch contains an unapproved data type.");
  const syncEntity = entity as DesktopSyncEntity;
  const key = text(raw.key, "record key", 600);
  if (!key) throw new Error("Invalid sync record key.");
  const baseHash = raw.baseHash;
  if (baseHash !== null && (typeof baseHash !== "string" || !HASH_RE.test(baseHash))) throw new Error("Invalid base hash in the sync batch.");
  if (raw.deleted === true) {
    if (raw.data !== undefined || !DELETE_SUPPORTED.has(syncEntity)) throw new Error("This record type cannot be deleted through offline sync.");
    parseRecordKey(syncEntity, key);
    return { entity: syncEntity, key, baseHash: baseHash as string | null, deleted: true };
  }
  const data = normalizeSyncRow(syncEntity, raw.data);
  if (syncRecordKey(syncEntity, data) !== key) throw new Error("The sync record key does not match its data.");
  return { entity: syncEntity, key, baseHash: baseHash as string | null, data };
}

function insertBaselineRows(sql: Sql, deviceId: string, rows: Array<{ entity: DesktopSyncEntity; key: string; hash: string }>) {
  return (async () => {
    for (let offset = 0; offset < rows.length; offset += 250) {
      const batch = rows.slice(offset, offset + 250);
      const params: unknown[] = [];
      const tuples = batch.map((item, index) => {
        const n = index * 4;
        params.push(deviceId, item.entity, item.key, item.hash);
        return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, now())`;
      });
      await sql.query(
        `insert into desktop_sync_baselines (device_id, entity_type, record_key, row_hash, updated_at) values ${tuples.join(",")}
         on conflict (device_id, entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`,
        params,
      );
    }
  })();
}

/**
 * Native sync v2 capture for legacy writes (package S4). Called only after
 * `isNativeSyncCaptureEnabled` verified both flags inside this transaction;
 * with capture off (the default) the legacy path is byte-for-byte unchanged.
 * All three legacy write paths capture: the server batch
 * (`syncDesktopDevice`, device-attributed) and the local apply/resolve
 * paths (`applyDesktopSyncResponse` / `resolveDesktopLocalConflict`,
 * actor-attributed, no device). On a desktop-local database without the
 * native tables the capture check fails closed (settings table absent).
 */
async function captureLegacySyncChange(
  tx: Sql,
  context: { actorId: string; deviceId: string | null },
  entity: DesktopSyncEntity,
  operation: "upsert" | "delete",
  row: SyncRecord,
) {
  const data: Record<string, unknown> = { ...row };
  if (entity === "dailyAttendance" && operation === "upsert") {
    // The legacy row shape has no attendance note; capture the stored note
    // so the change-log payload is the true row, not a note-less projection.
    const notes = await tx<{ note: string }>`
      select note from daily_attendance
      where learner_id = ${String(row.learnerId)} and attendance_date = ${String(row.attendanceDate)}`;
    data.note = notes[0]?.note ?? "";
  }
  await appendChange(
    tx,
    {
      entity: LEGACY_SYNC_ENTITY_MAP[entity],
      operation,
      data,
      actorId: context.actorId,
      deviceId: context.deviceId,
      origin: "legacy_sync",
    },
    { captureEnabled: true },
  );
}

export async function syncDesktopDevice(sql: Sql, device: { id: string; ownerId: string; ownerName: string; ownerRole: string }, rawChanges: unknown) {
  if (!Array.isArray(rawChanges) || rawChanges.length > 2_000) throw new Error("A sync batch may contain no more than 2,000 changes.");
  const changes = rawChanges.map(normalizeChange);
  const uniqueKeys = new Set<string>();
  for (const change of changes) {
    const combined = `${change.entity}\u0000${change.key}`;
    if (uniqueKeys.has(combined)) throw new Error("A sync batch contains duplicate records.");
    uniqueKeys.add(combined);
  }

  return sql.transaction(async (tx) => {
    // SSI ensures a concurrent web edit that overlaps a read/write in this
    // batch aborts instead of being silently overwritten. Callers can retry.
    await tx.query("set transaction isolation level serializable");
    const activeDevice = await tx<{ id: string }>`select id from desktop_sync_devices where id=${device.id} and owner_id=${device.ownerId} and revoked_at is null for update`;
    if (!activeDevice[0]) throw new Error("This enrolled device is no longer authorized or its access has been revoked.");
    await tx.query("select pg_advisory_xact_lock(hashtext($1), hashtext('mukuyu-desktop-sync'))", [device.ownerId]);
    const before = await readDesktopSyncSnapshot(tx);
    const currentRows = snapshotMap(before);
    const baselines = await tx<{ entity: string; key: string; hash: string }>`
      select entity_type as entity, record_key as key, row_hash as hash from desktop_sync_baselines where device_id = ${device.id}`;
    const baselineMap = new Map(baselines.map((row) => [`${row.entity}\u0000${row.key}`, row.hash.trim()]));
    const conflicts: DesktopSyncConflict[] = [];
    const applied: Array<{ entity: DesktopSyncEntity; key: string; hash: string | null }> = [];
    // Checked once per batch inside the transaction. When the env switch is
    // unset (default) this performs no query and capture stays off.
    const captureEnabled = await isNativeSyncCaptureEnabled(tx);

    for (const change of changes) {
      const combined = `${change.entity}\u0000${change.key}`;
      const current = currentRows.get(combined) ?? null;
      const currentHash = current ? syncRowHash(current) : null;
      const base = baselineMap.get(combined) ?? null;
      const incomingHash = change.deleted ? null : syncRowHash(change.data!);
      const baselineMatches = change.baseHash === base;
      const identical = currentHash === incomingHash;
      const currentMatchesBase = currentHash === base;

      if (change.deleted && !current) {
        await tx`delete from desktop_sync_baselines where device_id=${device.id} and entity_type=${change.entity} and record_key=${change.key}`;
        applied.push({ entity: change.entity, key: change.key, hash: null });
        currentRows.delete(combined);
        baselineMap.delete(combined);
        continue;
      }
      if (identical) {
        if (incomingHash) {
          await tx`insert into desktop_sync_baselines (device_id, entity_type, record_key, row_hash) values (${device.id}, ${change.entity}, ${change.key}, ${incomingHash}) on conflict (device_id, entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
          baselineMap.set(combined, incomingHash);
        } else {
          await tx`delete from desktop_sync_baselines where device_id=${device.id} and entity_type=${change.entity} and record_key=${change.key}`;
          baselineMap.delete(combined);
        }
        applied.push({ entity: change.entity, key: change.key, hash: incomingHash });
        continue;
      }
      if (!baselineMatches || !currentMatchesBase) {
        conflicts.push({ entity: change.entity, key: change.key, local: change.deleted ? null : change.data!, remote: current, remoteHash: currentHash });
        if (currentHash) {
          await tx`insert into desktop_sync_baselines (device_id, entity_type, record_key, row_hash) values (${device.id}, ${change.entity}, ${change.key}, ${currentHash}) on conflict (device_id, entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
          baselineMap.set(combined, currentHash);
        } else {
          await tx`delete from desktop_sync_baselines where device_id=${device.id} and entity_type=${change.entity} and record_key=${change.key}`;
          baselineMap.delete(combined);
        }
        continue;
      }

      if (change.deleted) {
        await deleteSyncRow(tx, change.entity, change.key);
        if (captureEnabled) {
          const parts = parseRecordKey(change.entity, change.key);
          const keyRow: SyncRecord = {};
          KEY_FIELDS[change.entity].forEach((fieldName, index) => {
            keyRow[fieldName] = parts[index];
          });
          await captureLegacySyncChange(tx, { actorId: device.ownerId, deviceId: device.id }, change.entity, "delete", keyRow);
        }
        currentRows.delete(combined);
        baselineMap.delete(combined);
        await tx`delete from desktop_sync_baselines where device_id=${device.id} and entity_type=${change.entity} and record_key=${change.key}`;
      } else {
        const row = change.data!;
        await writeSyncRow(tx, change.entity, row, device.ownerId);
        currentRows.set(combined, row);
        const nextHash = syncRowHash(row);
        baselineMap.set(combined, nextHash);
        await tx`insert into desktop_sync_baselines (device_id, entity_type, record_key, row_hash) values (${device.id}, ${change.entity}, ${change.key}, ${nextHash}) on conflict (device_id, entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
        if (change.entity === "marks") {
          const old = current;
          const learner = await tx<{ full_name: string }>`select full_name from learners where id=${String(row.learnerId)}`;
          const subject = await tx<{ name: string }>`select name from subjects where id=${String(row.subjectId)}`;
          await tx`insert into mark_audit_log (id, actor_id, actor_name, actor_role, action, source, learner_id, learner_name, subject_id, subject_name, exam_id, year_id, term_id, old_score, new_score, reason)
            values (${makeId("mka")}, ${device.ownerId}, ${device.ownerName}, ${device.ownerRole}, ${old ? "edited" : "entered"}, 'offline-sync', ${String(row.learnerId)}, ${learner[0]?.full_name ?? ""}, ${String(row.subjectId)}, ${subject[0]?.name ?? ""}, ${String(row.examId)}, ${String(row.yearId)}, ${String(row.termId)}, ${old ? Number(old.score) : null}, ${Number(row.score)}, 'Synchronized from an authorized enrolled Android device')`;
        }
        if (captureEnabled) {
          await captureLegacySyncChange(tx, { actorId: device.ownerId, deviceId: device.id }, change.entity, "upsert", row);
        }
      }
      applied.push({ entity: change.entity, key: change.key, hash: incomingHash });
    }

    const snapshot = await readDesktopSyncSnapshot(tx);
    const conflictSet = new Set(conflicts.map((item) => `${item.entity}\u0000${item.key}`));
    const baselineRows: Array<{ entity: DesktopSyncEntity; key: string; hash: string }> = [];
    const liveKeys = new Set<string>();
    for (const entity of DESKTOP_SYNC_ENTITIES) {
      for (const row of snapshot[entity]) {
        const key = syncRecordKey(entity, row);
        const combined = `${entity}\u0000${key}`;
        liveKeys.add(combined);
        if (!conflictSet.has(combined)) baselineRows.push({ entity, key, hash: syncRowHash(row) });
      }
    }
    await insertBaselineRows(tx, device.id, baselineRows);
    const existingBaselines = await tx<{ entity: string; key: string }>`select entity_type as entity, record_key as key from desktop_sync_baselines where device_id=${device.id}`;
    for (const row of existingBaselines) {
      const combined = `${row.entity}\u0000${row.key}`;
      if (!liveKeys.has(combined) && !conflictSet.has(combined)) {
        await tx`delete from desktop_sync_baselines where device_id=${device.id} and entity_type=${row.entity} and record_key=${row.key}`;
      }
    }
    return { snapshot, applied, conflicts };
  });
}


export async function getDesktopLocalSyncChanges(sql: Sql) {
  const state = await sql<{ initialized: boolean }>`select initialized from desktop_sync_local_state where id = 1`;
  if (!state[0]?.initialized) return [] as DesktopSyncChange[];
  const snapshot = await readDesktopSyncSnapshot(sql);
  const baselineRows = await sql<{ entity: string; key: string; hash: string }>`select entity_type as entity, record_key as key, row_hash as hash from desktop_sync_local_baselines`;
  const baseline = new Map(baselineRows.map((row) => [`${row.entity}\u0000${row.key}`, row.hash.trim()]));
  const conflicts = await sql<{ entity: string; key: string }>`select entity_type as entity, record_key as key from desktop_sync_local_conflicts`;
  const conflictKeys = new Set(conflicts.map((row) => `${row.entity}\u0000${row.key}`));
  const changes: DesktopSyncChange[] = [];
  for (const entity of DESKTOP_SYNC_ENTITIES) {
    for (const row of snapshot[entity]) {
      const key = syncRecordKey(entity, row);
      const combined = `${entity}\u0000${key}`;
      if (conflictKeys.has(combined)) continue;
      const baseHash = baseline.get(combined) ?? null;
      const rowHash = syncRowHash(row);
      if (rowHash !== baseHash) changes.push({ entity, key, baseHash, data: row });
    }
  }
  if (changes.length > 2_000) throw new Error("There are over 2,000 offline changes. Sync smaller batches before adding more.");
  return changes;
}

function localSnapshotMap(snapshot: SyncSnapshot) {
  const map = new Map<string, SyncRecord>();
  for (const entity of DESKTOP_SYNC_ENTITIES) for (const row of snapshot[entity]) map.set(`${entity}\u0000${syncRecordKey(entity, row)}`, row);
  return map;
}

async function deleteLocalSyncRow(sql: Sql, entity: DesktopSyncEntity, key: string) {
  if (!REMOTE_DELETE_SUPPORTED.has(entity)) throw new Error(`Deleting ${entity} records from this laptop is not supported by sync.`);
  const parts = parseRecordKey(entity, key);
  if (entity === "marks") await sql`delete from marks where learner_id=${String(parts[0])} and subject_id=${String(parts[1])} and exam_id=${String(parts[2])} and year_id=${String(parts[3])} and term_id=${String(parts[4])}`;
  else if (entity === "dailyAttendance") await sql`delete from daily_attendance where learner_id=${String(parts[0])} and attendance_date=${String(parts[1])}`;
  else if (entity === "learnerTermNotes") await sql`delete from learner_term_notes where learner_id=${String(parts[0])} and year_id=${String(parts[1])} and term_id=${String(parts[2])}`;
}

function legacyKeyRow(entity: DesktopSyncEntity, key: string): SyncRecord {
  const parts = parseRecordKey(entity, key);
  const row: SyncRecord = {};
  KEY_FIELDS[entity].forEach((fieldName, index) => {
    row[fieldName] = parts[index];
  });
  return row;
}

export async function applyDesktopSyncResponse(sql: Sql, actorId: string, rawResult: unknown) {
  const result = objectValue(rawResult);
  if (!Array.isArray(result.snapshot) || !result.conflicts || !Array.isArray(result.conflicts)) throw new Error("The server sync response is incomplete.");
  const snapshot = result.snapshot as unknown as Partial<SyncSnapshot>;
  const normalized = {} as SyncSnapshot;
  for (const entity of DESKTOP_SYNC_ENTITIES) {
    if (!Array.isArray(snapshot[entity])) throw new Error(`The server sync response is missing ${entity}.`);
    normalized[entity] = snapshot[entity]!.map((row) => normalizeSyncRow(entity, row));
  }
  if (result.conflicts.length > 2_000) throw new Error("The server returned too many conflicts.");
  const serverConflicts = new Map<string, { local: SyncRecord | null; remote: SyncRecord | null }>();
  for (const item of result.conflicts) {
    const conflict = objectValue(item);
    if (typeof conflict.entity !== "string" || !(DESKTOP_SYNC_ENTITIES as readonly string[]).includes(conflict.entity) || typeof conflict.key !== "string") throw new Error("The server returned an invalid conflict record.");
    const entity = conflict.entity as DesktopSyncEntity;
    const local = conflict.local === null ? null : normalizeSyncRow(entity, conflict.local);
    const remote = conflict.remote === null ? null : normalizeSyncRow(entity, conflict.remote);
    if ((local && syncRecordKey(entity, local) !== conflict.key) || (remote && syncRecordKey(entity, remote) !== conflict.key)) throw new Error("The server returned a conflict with an invalid record key.");
    serverConflicts.set(`${entity}\u0000${conflict.key}`, { local, remote });
  }

  return sql.transaction(async (tx) => {
    const captureEnabled = await isNativeSyncCaptureEnabled(tx);
    const localSnapshot = await readDesktopSyncSnapshot(tx);
    const localRows = localSnapshotMap(localSnapshot);
    const oldBaselines = await tx<{ entity: string; key: string; hash: string }>`select entity_type as entity, record_key as key, row_hash as hash from desktop_sync_local_baselines`;
    const oldBaselineMap = new Map(oldBaselines.map((row) => [`${row.entity}\u0000${row.key}`, row.hash.trim()]));
    const stateRows = await tx<{ initialized: boolean }>`select initialized from desktop_sync_local_state where id=1`;
    const wasInitialized = Boolean(stateRows[0]?.initialized);
    const remoteRows = localSnapshotMap(normalized);
    const nextConflicts = new Map(serverConflicts);

    for (const entity of DESKTOP_SYNC_ENTITIES) {
      for (const remote of normalized[entity]) {
        const key = syncRecordKey(entity, remote);
        const combined = `${entity}\u0000${key}`;
        const local = localRows.get(combined) ?? null;
        const oldHash = oldBaselineMap.get(combined) ?? null;
        const localHash = local ? syncRowHash(local) : null;
        const remoteHash = syncRowHash(remote);
        const unresolved = nextConflicts.get(combined);
        if (!local && oldHash && !unresolved) {
          nextConflicts.set(combined, { local: null, remote });
          await tx`insert into desktop_sync_local_conflicts (entity_type, record_key, local_row, remote_row, remote_hash, detected_at)
            values (${entity}, ${key}, ${JSON.stringify(LOCAL_DELETED_SENTINEL)}::jsonb, ${JSON.stringify(remote)}::jsonb, ${remoteHash}, now())
            on conflict (entity_type, record_key) do update set local_row=excluded.local_row, remote_row=excluded.remote_row, remote_hash=excluded.remote_hash, detected_at=now()`;
          await tx`insert into desktop_sync_local_baselines (entity_type, record_key, row_hash) values (${entity}, ${key}, ${remoteHash}) on conflict (entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
          continue;
        }
        const localChanged = localHash !== null && (oldHash !== null ? localHash !== oldHash : !wasInitialized && localHash !== remoteHash);
        if (unresolved || (localChanged && localHash !== remoteHash)) {
            const localConflictRow = local ?? unresolved?.local;
            if (localConflictRow) {
            nextConflicts.set(combined, { local: localConflictRow, remote });
            await tx`insert into desktop_sync_local_conflicts (entity_type, record_key, local_row, remote_row, remote_hash, detected_at)
              values (${entity}, ${key}, ${JSON.stringify(localConflictRow)}::jsonb, ${JSON.stringify(remote)}::jsonb, ${remoteHash}, now())
              on conflict (entity_type, record_key) do update set local_row=excluded.local_row, remote_row=excluded.remote_row, remote_hash=excluded.remote_hash, detected_at=now()`;
          }
          await tx`insert into desktop_sync_local_baselines (entity_type, record_key, row_hash) values (${entity}, ${key}, ${remoteHash}) on conflict (entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
          continue;
        }
        await writeSyncRow(tx, entity, remote, actorId);
        if (captureEnabled) {
          await captureLegacySyncChange(tx, { actorId, deviceId: null }, entity, "upsert", remote);
        }
        await tx`insert into desktop_sync_local_baselines (entity_type, record_key, row_hash) values (${entity}, ${key}, ${remoteHash}) on conflict (entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
      }
    }

    for (const [combined, local] of localRows) {
      if (remoteRows.has(combined) || nextConflicts.has(combined)) continue;
      const separator = combined.indexOf("\u0000");
      const entity = combined.slice(0, separator) as DesktopSyncEntity;
      const key = combined.slice(separator + 1);
      const baseline = oldBaselineMap.get(combined) ?? null;
      const localHash = syncRowHash(local);
      if (baseline && localHash === baseline && REMOTE_DELETE_SUPPORTED.has(entity)) {
        await deleteLocalSyncRow(tx, entity, key);
        if (captureEnabled) {
          // Scope from the pre-delete local row (grade/stream survive).
          await captureLegacySyncChange(tx, { actorId, deviceId: null }, entity, "delete", local);
        }
        await tx`delete from desktop_sync_local_baselines where entity_type=${entity} and record_key=${key}`;
      } else if (baseline) {
        nextConflicts.set(combined, { local, remote: null });
        await tx`insert into desktop_sync_local_conflicts (entity_type, record_key, local_row, remote_row, remote_hash, detected_at)
          values (${entity}, ${key}, ${JSON.stringify(local)}::jsonb, null, null, now())
          on conflict (entity_type, record_key) do update set local_row=excluded.local_row, remote_row=null, remote_hash=null, detected_at=now()`;
        await tx`delete from desktop_sync_local_baselines where entity_type=${entity} and record_key=${key}`;
      }
    }

    for (const [combined, conflict] of serverConflicts) {
      if (remoteRows.has(combined)) continue;
      const local = localRows.get(combined) ?? conflict.local;
      if (!local) continue;
      const separator = combined.indexOf("\u0000");
      const entity = combined.slice(0, separator) as DesktopSyncEntity;
      const key = combined.slice(separator + 1);
      nextConflicts.set(combined, { local, remote: null });
      await tx`insert into desktop_sync_local_conflicts (entity_type, record_key, local_row, remote_row, remote_hash, detected_at)
        values (${entity}, ${key}, ${JSON.stringify(local)}::jsonb, null, null, now())
        on conflict (entity_type, record_key) do update set local_row=excluded.local_row, remote_row=null, remote_hash=null, detected_at=now()`;
      await tx`delete from desktop_sync_local_baselines where entity_type=${entity} and record_key=${key}`;
    }
    for (const [combined] of oldBaselineMap) {
      if (localRows.has(combined) || remoteRows.has(combined)) continue;
      const separator = combined.indexOf("\u0000");
      const entity = combined.slice(0, separator);
      const key = combined.slice(separator + 1);
      await tx`delete from desktop_sync_local_baselines where entity_type=${entity} and record_key=${key}`;
      await tx`delete from desktop_sync_local_conflicts where entity_type=${entity} and record_key=${key}`;
    }
    await tx`insert into desktop_sync_local_state (id, initialized, initialized_at) values (1, true, now()) on conflict (id) do update set initialized=true, initialized_at=coalesce(desktop_sync_local_state.initialized_at, now())`;
    return { conflicts: nextConflicts.size, initialized: true, recordCounts: countSyncSnapshotRecords(normalized) };
  });
}

export async function listDesktopLocalConflicts(sql: Sql) {
  const rows = await sql<{ entity_type: string; record_key: string; local_row: SyncRecord; remote_row: SyncRecord | null; remote_hash: string | null; detected_at: string }>`
    select entity_type, record_key, local_row, remote_row, remote_hash, detected_at::text from desktop_sync_local_conflicts order by detected_at`;
  return rows.map((row) => {
    if (!(DESKTOP_SYNC_ENTITIES as readonly string[]).includes(row.entity_type)) throw new Error("Invalid local conflict type.");
    const entity = row.entity_type as DesktopSyncEntity;
    const localDeleted = Boolean(row.local_row && typeof row.local_row === "object" && (row.local_row as Record<string, unknown>).$localDeleted === true);
    return { entity, key: row.record_key, local: localDeleted ? null : normalizeSyncRow(entity, row.local_row), localDeleted, remote: row.remote_row === null ? null : normalizeSyncRow(entity, row.remote_row), remoteHash: row.remote_hash?.trim() ?? null, detectedAt: row.detected_at };
  });
}

export async function resolveDesktopLocalConflict(sql: Sql, actorId: string, entityValue: unknown, keyValue: unknown, choice: unknown) {
  if (typeof entityValue !== "string" || !(DESKTOP_SYNC_ENTITIES as readonly string[]).includes(entityValue) || typeof keyValue !== "string" || (choice !== "local" && choice !== "remote")) throw new Error("Invalid conflict resolution choice.");
  const entity = entityValue as DesktopSyncEntity;
  const key = text(keyValue, "record key", 600);
  if (!key) throw new Error("Invalid conflict key.");
  const parts = parseRecordKey(entity, key);
  return sql.transaction(async (tx) => {
    const rows = await tx<{ local_row: SyncRecord; remote_row: SyncRecord | null; remote_hash: string | null }>`select local_row, remote_row, remote_hash from desktop_sync_local_conflicts where entity_type=${entity} and record_key=${key} for update`;
    const conflict = rows[0];
    if (!conflict) throw new Error("That conflict has already been resolved.");
    const localDeleted = Boolean(conflict.local_row && typeof conflict.local_row === "object" && (conflict.local_row as Record<string, unknown>).$localDeleted === true);
    if (choice === "local" && localDeleted) throw new Error("Local deletions are not synchronized yet. Choose the school server version to restore this record.");
    const local = localDeleted ? null : normalizeSyncRow(entity, conflict.local_row);
    const remote = conflict.remote_row === null ? null : normalizeSyncRow(entity, conflict.remote_row);
    const remoteHash = conflict.remote_hash?.trim() ?? null;
    if (choice === "remote") {
      const captureEnabled = await isNativeSyncCaptureEnabled(tx);
      if (!remote) {
        await deleteLocalSyncRow(tx, entity, key);
        if (captureEnabled) {
          await captureLegacySyncChange(
            tx,
            { actorId, deviceId: null },
            entity,
            "delete",
            local ?? legacyKeyRow(entity, key),
          );
        }
      } else {
        await writeSyncRow(tx, entity, remote, actorId);
        if (captureEnabled) {
          await captureLegacySyncChange(tx, { actorId, deviceId: null }, entity, "upsert", remote);
        }
      }
    } else {
      if (!local || syncRecordKey(entity, local) !== JSON.stringify(parts)) throw new Error("The local conflict record key is invalid.");
    }
    if (remoteHash) await tx`insert into desktop_sync_local_baselines (entity_type, record_key, row_hash) values (${entity}, ${key}, ${remoteHash}) on conflict (entity_type, record_key) do update set row_hash=excluded.row_hash, updated_at=now()`;
    else await tx`delete from desktop_sync_local_baselines where entity_type=${entity} and record_key=${key}`;
    await tx`delete from desktop_sync_local_conflicts where entity_type=${entity} and record_key=${key}`;
    return { ok: true, choice };
  });
}
