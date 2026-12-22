import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Sql } from "../db.ts";
import { actorFromUserRow, canAccessStream, isPowerful, isTrueSuper, resolveMarkControl, type ActorUserRow, type MarkControlRow } from "../school/actor.ts";
import { normalizeAdmissionNumberSettings } from "../school/admission-number.ts";
import {
  captureRowsAfterWrite,
  captureSnapshottedRows,
  readSyncRow,
  snapshotSyncRows,
} from "../school/domain/capture.ts";
import { nextQrFeedbackStatus } from "../school/qr-feedback-status.ts";
import {
  can,
  canAssignTextbook,
  canEditLearner,
  canDeleteTextbookAssignment,
  canEditMark,
  canEnterMark,
  canViewMark,
  canViewTextbookAssignment,
  isAdmin,
  type Learner,
  type Me,
} from "../school/model.ts";
import {
  appendChange,
  canonicalJson,
  canonicalRowData,
  entityKeyFor,
  getSyncEntity,
  isSyncEntity,
  nativeSyncRowHash,
  parseEntityKey,
  NEVER_SYNC_ENTITIES,
  type SyncScopeColumns,
} from "../school/sync-registry.ts";
import {
  auditDeviceEvent,
  loadActorScope,
  requireEnabledDevice,
  type ActorScope,
  type NativeSyncOptions,
} from "./auth.ts";
import { loadSyncState } from "./bootstrap.ts";
import { NativeSyncError, deviceTokenInvalid, validationError } from "./errors.ts";
import { checkNativeRateLimit } from "./ratelimit.ts";

/**
 * Native sync v2 operation push (Phase 1, package S7; design §§2.2, 2.4,
 * 2.6, 2.7, 3.2).
 *
 * One transaction per batch, one savepoint per operation. The idempotency
 * ledger claim, permission re-checks, domain write, domain audit and
 * change-log capture for an operation commit or roll back together, so a
 * retry after a lost response replays the stored result as `duplicate`
 * instead of applying twice, and a crash before commit retries cleanly.
 * Partial success is normal: every operation gets its own
 * applied/duplicate/conflict/rejected/deferred result; whole-request
 * failure is only for auth, protocol, epoch, rate limit or a malformed
 * batch envelope.
 *
 * Permission decisions are re-made server-side at apply time from fresh
 * actor/assignment/mark-control state, reusing the web rulebook
 * (`canEditMark`/`canEnterMark`/`canViewMark`, `canAccessStream`,
 * `resolveMarkControl` with server time) — never token claims and never
 * the client's view of a lock, deadline or assignment. Parent/student
 * devices write only the narrow family exceptions in the registry-v2
 * prepares (own homework progress, meeting-request create, direct
 * message to an assigned teacher, own mark-read). Conflict policy is explicit, never
 * last-writer-wins: a stale base version conflicts for marks, attendance
 * status and learner identity; only attendance note-only changes and
 * disjoint learner non-identity changes field-merge, and only when the
 * base snapshot is available in the change log to prove disjointness.
 *
 * Pushable entities: marks, daily_attendance, learners, guardian_contacts,
 * term_notes and subject_remarks (field_merge: disjoint-field changes
 * merge against the base snapshot, same-field divergence conflicts),
 * and (registry v2, tranche C) homework_tasks, homework_progress,
 * school_events, textbook_assignments, notifications,
 * notification_recipients, parent_meeting_requests, qr_parent_feedback
 * (reply/status only) and documents (delete only; content uploads go
 * through the document endpoint). Timetable periods/entries sync
 * read-only this tranche.
 * A learner `delete` operation is an archive (status='archived' plus
 * linked-login deactivation, mirroring web deleteLearner), never a hard
 * delete: capture is an upsert of the archived row so other devices
 * converge on the archived state. Status-change upserts follow the same
 * rules; restore (archived -> active) is true-super-admin only, mirroring
 * web restoreArchivedLearner. Guardian contacts mirror the web contact
 * policy (admin or class teacher/DOS of the learner's stream).
 * Other registry entities are rejected per-operation until their phase;
 * read-only entities (staff directory, assignments) and never-sync
 * entities are always rejected. Everything is flag-gated OFF by default
 * (both native-sync switches), and teacher/parent/student enrolment stays
 * closed until their flags are deliberately opened after this passes.
 */

export const PUSH_MAX_OPERATIONS = 200;
export const PUSH_MAX_BODY_BYTES = 2 * 1024 * 1024;
const LEDGER_RETENTION_DAYS = 180;

const PUSHABLE_ENTITIES = new Set([
  "marks",
  "daily_attendance",
  "learners",
  "guardian_contacts",
  "term_notes",
  "subject_remarks",
  "homework_tasks",
  "homework_progress",
  "school_events",
  "textbook_assignments",
  "notifications",
  "notification_recipients",
  "parent_meeting_requests",
  "qr_parent_feedback",
  "documents",
]);
// Status is identity-class for merging: an archive/restore that races a
// server edit is an explicit conflict, never a field merge.
const LEARNER_IDENTITY_FIELDS = [
  "fullName",
  "gender",
  "admissionNumber",
  "cohortYear",
  "status",
];

export type PushOpStatus = "applied" | "duplicate" | "conflict" | "rejected" | "deferred";

export interface PushOpResult {
  operationId: string;
  status: PushOpStatus;
  /** For `duplicate` replays: the status stored by the first attempt. */
  originalStatus?: PushOpStatus;
  entity: string;
  key: string;
  version?: number;
  hash?: string | null;
  seq?: number;
  /** Final stored row for applied upserts (server-derived fields included). */
  data?: Record<string, unknown> | null;
  /** Server-assigned values on create (admission number). */
  assigned?: Record<string, unknown>;
  code?: string;
  message?: string;
  retryable?: boolean;
  serverVersion?: number;
  serverHash?: string | null;
  /** Current server row, only when the actor is authorised to view it. */
  serverData?: Record<string, unknown> | null;
}

interface PushOperation {
  operationId: string;
  entity: string;
  kind: "upsert" | "delete";
  key: string;
  baseVersion: number;
  baseHash: string | null;
  data: Record<string, unknown> | null;
  dependsOn: string[];
  clientCreatedAt?: string;
  confirmNotDuplicate?: boolean;
  /** Set when the operation envelope itself is invalid (per-op rejection). */
  invalidReason?: string;
}

interface PushContext {
  actor: Me;
  scope: ActorScope;
  deviceId: string;
  nowMs: number;
  /** Results of operations already processed in this batch, by id. */
  batchResults: Map<string, PushOpResult>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseOperation(raw: unknown): PushOperation {
  if (!isRecord(raw)) throw validationError("Invalid push request.");
  const operationId = raw.operationId;
  const entity = raw.entity;
  const kind = raw.kind;
  const key = raw.key;
  if (
    typeof operationId !== "string" ||
    !/^[A-Za-z0-9_-]{8,120}$/.test(operationId) ||
    typeof entity !== "string" ||
    entity.length === 0 ||
    entity.length > 80 ||
    (kind !== "upsert" && kind !== "delete") ||
    typeof key !== "string" ||
    key.length === 0 ||
    key.length > 600
  ) {
    throw validationError("Invalid push request.");
  }
  const op: PushOperation = {
    operationId,
    entity,
    kind,
    key,
    baseVersion: 0,
    baseHash: null,
    data: null,
    dependsOn: [],
  };
  const allowed = new Set([
    "operationId",
    "entity",
    "kind",
    "key",
    "baseVersion",
    "baseHash",
    "data",
    "dependsOn",
    "clientCreatedAt",
    "confirmNotDuplicate",
  ]);
  for (const field of Object.keys(raw)) {
    if (!allowed.has(field)) op.invalidReason = `Unknown operation field "${field}".`;
  }
  if (
    typeof raw.baseVersion !== "number" ||
    !Number.isInteger(raw.baseVersion) ||
    raw.baseVersion < 0
  ) {
    op.invalidReason = "baseVersion must be a non-negative integer.";
  } else {
    op.baseVersion = raw.baseVersion;
  }
  if (raw.baseHash !== undefined && raw.baseHash !== null) {
    if (typeof raw.baseHash !== "string" || !/^[a-f0-9]{64}$/.test(raw.baseHash)) {
      op.invalidReason = "baseHash must be a SHA-256 hex string or null.";
    } else {
      op.baseHash = raw.baseHash;
    }
  }
  if (raw.data !== undefined && raw.data !== null) {
    if (!isRecord(raw.data)) op.invalidReason = "data must be an object.";
    else op.data = raw.data;
  }
  if (kind === "upsert" && !op.data) op.invalidReason = "An upsert operation needs data.";
  if (raw.dependsOn !== undefined) {
    if (
      !Array.isArray(raw.dependsOn) ||
      raw.dependsOn.length > 50 ||
      raw.dependsOn.some(
        (dep) => typeof dep !== "string" || !/^[A-Za-z0-9_-]{8,120}$/.test(dep),
      )
    ) {
      op.invalidReason = "dependsOn must be an array of operation ids.";
    } else {
      op.dependsOn = [...new Set(raw.dependsOn as string[])];
    }
  }
  if (raw.clientCreatedAt !== undefined) {
    if (typeof raw.clientCreatedAt !== "string" || raw.clientCreatedAt.length > 40) {
      op.invalidReason = "clientCreatedAt must be an ISO timestamp string.";
    } else {
      op.clientCreatedAt = raw.clientCreatedAt;
    }
  }
  if (raw.confirmNotDuplicate !== undefined) {
    if (typeof raw.confirmNotDuplicate !== "boolean") {
      op.invalidReason = "confirmNotDuplicate must be a boolean.";
    } else {
      op.confirmNotDuplicate = raw.confirmNotDuplicate;
    }
  }
  return op;
}

function parsePushInput(input: unknown): {
  epoch?: number;
  dataScopeVersion?: string;
  protocolVersion?: number;
  operations: PushOperation[];
} {
  if (!isRecord(input)) throw validationError("Invalid push request.");
  for (const field of Object.keys(input)) {
    if (!["epoch", "dataScopeVersion", "protocolVersion", "operations"].includes(field)) {
      throw validationError("Invalid push request.");
    }
  }
  if (!Array.isArray(input.operations) || input.operations.length === 0) {
    throw validationError("Invalid push request.");
  }
  if (input.operations.length > PUSH_MAX_OPERATIONS) {
    throw new NativeSyncError(
      "PAYLOAD_TOO_LARGE",
      `Push at most ${PUSH_MAX_OPERATIONS} operations at a time.`,
    );
  }
  const operations = input.operations.map(parseOperation);
  const ids = new Set<string>();
  for (const op of operations) {
    if (ids.has(op.operationId)) throw validationError("Invalid push request.");
    ids.add(op.operationId);
  }
  const epoch =
    input.epoch === undefined
      ? undefined
      : typeof input.epoch === "number" && Number.isInteger(input.epoch) && input.epoch >= 0
        ? input.epoch
        : (() => {
            throw validationError("Invalid push request.");
          })();
  const dataScopeVersion =
    input.dataScopeVersion === undefined
      ? undefined
      : typeof input.dataScopeVersion === "string" && input.dataScopeVersion.length <= 128
        ? input.dataScopeVersion
        : (() => {
            throw validationError("Invalid push request.");
          })();
  const protocolVersion =
    input.protocolVersion === undefined
      ? undefined
      : typeof input.protocolVersion === "number" && Number.isInteger(input.protocolVersion)
        ? input.protocolVersion
        : (() => {
            throw validationError("Invalid push request.");
          })();
  return { epoch, dataScopeVersion, protocolVersion, operations };
}

/** Stable topological order: dependencies first, then registry rank. */
function sortOperations(operations: PushOperation[]): PushOperation[] {
  const byId = new Map(operations.map((op) => [op.operationId, op]));
  const rank = (op: PushOperation) =>
    isSyncEntity(op.entity) ? getSyncEntity(op.entity).dependencyRank : 999;
  const ordered: PushOperation[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (op: PushOperation) => {
    if (state.get(op.operationId) === "done") return;
    if (state.get(op.operationId) === "visiting") return; // cycle: dependency check defers it
    state.set(op.operationId, "visiting");
    for (const depId of op.dependsOn) {
      const dep = byId.get(depId);
      if (dep) visit(dep);
    }
    state.set(op.operationId, "done");
    ordered.push(op);
  };
  [...operations]
    .sort((a, b) => rank(a) - rank(b))
    .forEach(visit);
  return ordered;
}

function payloadHash(op: PushOperation): string {
  return createHash("sha256")
    .update(
      canonicalJson({
        operationId: op.operationId,
        entity: op.entity,
        kind: op.kind,
        key: op.key,
        baseVersion: op.baseVersion,
        baseHash: op.baseHash,
        data: op.data,
        dependsOn: [...op.dependsOn].sort(),
        clientCreatedAt: op.clientCreatedAt ?? null,
        confirmNotDuplicate: op.confirmNotDuplicate ?? false,
      }),
    )
    .digest("hex");
}

function rejected(op: PushOperation, code: string, message: string): PushOpResult {
  return {
    operationId: op.operationId,
    status: "rejected",
    entity: op.entity,
    key: op.key,
    code,
    message,
    retryable: false,
  };
}

function conflict(
  op: PushOperation,
  code: string,
  message: string,
  current: { version: number; hash: string | null; data: Record<string, unknown> | null },
  canViewCurrent: boolean,
): PushOpResult {
  return {
    operationId: op.operationId,
    status: "conflict",
    entity: op.entity,
    key: op.key,
    code,
    message,
    retryable: false,
    serverVersion: current.version,
    // Never leak another scope's row (or its hash) through a conflict.
    serverHash: canViewCurrent ? current.hash : null,
    serverData: canViewCurrent ? current.data : null,
  };
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("hex")}`;
}

async function freshPublicCode(tx: Sql): Promise<string> {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const generate = () => {
    let out = "";
    for (let i = 0; i < 8; i += 1) out += alphabet[randomInt(alphabet.length)];
    return out;
  };
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = generate();
    const taken = await tx.query("select id from learners where public_code = $1", [code]);
    if (!taken.length) return code;
  }
  return generate() + generate().slice(0, 2);
}

/** Mirror of the web `freshAdmissionNumber` generation rules. */
async function freshAdmissionNumber(tx: Sql): Promise<string> {
  const rows = await tx.query<{
    prefix: string;
    include_year: boolean;
    number_digits: number;
  }>("select prefix, include_year, number_digits from admission_number_settings where id = 1");
  const settings = normalizeAdmissionNumberSettings({
    prefix: rows[0]?.prefix,
    includeYear: rows[0]?.include_year,
    numberDigits: rows[0]?.number_digits,
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const parts = [settings.prefix];
    if (settings.includeYear) parts.push(String(new Date().getFullYear()));
    parts.push(String(randomInt(0, 10 ** settings.numberDigits)).padStart(settings.numberDigits, "0"));
    const value = parts.join("-");
    const exists = await tx.query(
      "select id from learners where upper(admission_number) = $1",
      [value],
    );
    if (!exists[0]) return value;
  }
  return `ADM-${randomBytes(4).toString("hex").toUpperCase()}`;
}

interface PreparedWrite {
  /** Final stored row for an upsert; null for a delete. */
  finalData: Record<string, unknown> | null;
  canViewCurrent: boolean;
  assigned?: Record<string, unknown>;
  /**
   * Capture operation when it differs from the client operation kind:
   * a learner archive arrives as `delete` but captures as an upsert of
   * the archived row (the domain row is retained).
   */
  captureOperation?: "upsert" | "delete";
  /** Scope-column override (guardian contacts: grade/stream from learner). */
  scopeOverride?: Partial<SyncScopeColumns>;
  /** Extra same-transaction captures (staff-directory side effects). */
  extraCapture?: (tx: Sql) => Promise<void>;
  /** Lock/approval/admission checks that run after conflict detection. */
  guard?: () => PushOpResult | null;
  apply: (tx: Sql) => Promise<void>;
  audit: (tx: Sql, oldData: Record<string, unknown> | null) => Promise<void>;
}

type PrepareOutcome = { prepared: PreparedWrite } | { result: PushOpResult };

function validateDataFields(
  op: PushOperation,
  optionalFields: ReadonlySet<string>,
): string | null {
  const def = getSyncEntity(op.entity);
  const data = op.data ?? {};
  const byName = new Map(def.fields.map((f) => [f.name, f]));
  for (const field of Object.keys(data)) {
    if (!byName.has(field)) return `Unknown field "${field}" for ${op.entity}.`;
  }
  for (const field of def.fields) {
    const value = data[field.name];
    if (value === undefined) {
      if (!field.nullable && !optionalFields.has(field.name)) {
        return `Field "${field.name}" is required.`;
      }
      continue;
    }
    if (value === null) {
      if (!field.nullable) return `Field "${field.name}" must not be null.`;
      continue;
    }
    if (field.type === "string" || field.type === "date" || field.type === "timestamp") {
      if (typeof value !== "string") return `Field "${field.name}" must be text.`;
      if (field.maxLength && value.length > field.maxLength) {
        return `Field "${field.name}" is too long.`;
      }
      if (field.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return `Field "${field.name}" must be a YYYY-MM-DD date.`;
      }
      if (field.type === "timestamp" && Number.isNaN(new Date(value).getTime())) {
        return `Field "${field.name}" must be a valid timestamp.`;
      }
    } else if (field.type === "json") {
      if (
        !Array.isArray(value) ||
        value.length > 12 ||
        value.some((item) => typeof item !== "string" || item.length > 120)
      ) {
        return `Field "${field.name}" must be a short list of ids.`;
      }
    } else if (field.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return `Field "${field.name}" must be a number.`;
      }
    } else if (field.type === "boolean") {
      if (typeof value !== "boolean") return `Field "${field.name}" must be true or false.`;
    }
  }
  return null;
}

async function learnerForMark(
  tx: Sql,
  learnerId: string,
  yearId: string,
): Promise<Learner | null> {
  const rows = await tx.query<{
    id: string;
    roll: number;
    full_name: string;
    gender: string;
    grade_id: string;
    stream_id: string;
    status: string;
    admission_number: string | null;
    cohort_year: string;
  }>(
    `select l.id, l.roll, l.full_name, l.gender,
            coalesce(p.grade_id, l.grade_id) as grade_id,
            coalesce(p.stream_id, l.stream_id) as stream_id,
            l.status, l.admission_number, l.cohort_year
       from learners l
       left join learner_year_placements p
         on p.learner_id = l.id and p.year_id = $2
      where l.id = $1`,
    [learnerId, yearId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    roll: Number(row.roll),
    fullName: row.full_name,
    gender: row.gender,
    gradeId: row.grade_id,
    streamId: row.stream_id,
    status: row.status,
    publicCode: "",
    admissionNumber: row.admission_number,
    cohortYear: row.cohort_year,
  };
}

async function existsRow(tx: Sql, table: string, id: string): Promise<boolean> {
  // Table names here are fixed literals from this module, never input.
  const rows = await tx.query(`select id from ${table} where id = $1`, [id]);
  return rows.length > 0;
}

async function prepareMark(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const data = op.data ?? {};
  const [learnerId, subjectId, examId, yearId, termId] = keyParts;
  if (op.kind === "upsert") {
    const invalid = validateDataFields(op, new Set(["gradeId", "streamId", "status"]));
    if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
    if (data.status !== undefined && data.status !== "recorded") {
      return {
        result: rejected(
          op,
          "PERMISSION_DENIED",
          "Marks are approved online by an authorised admin; offline entry records marks as recorded.",
        ),
      };
    }
    const score = data.score;
    if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 100) {
      return {
        result: rejected(op, "VALIDATION_FAILED", "Scores must be whole numbers between 0 and 100."),
      };
    }
  }
  const learner = await learnerForMark(tx, learnerId, yearId);
  if (!learner || learner.status !== "active") {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "A learner in this list no longer exists.") };
  }
  for (const [table, id, label] of [
    ["subjects", subjectId, "subject"],
    ["exams", examId, "assessment"],
    ["academic_years", yearId, "academic year"],
    ["terms", termId, "term"],
  ] as const) {
    if (!(await existsRow(tx, table, id))) {
      return { result: rejected(op, "UNKNOWN_REFERENCE", `Choose a valid ${label}.`) };
    }
  }
  const controlRows = await tx.query<MarkControlRow>(
    `select entry_allowed, edit_allowed, reason, deadline_at::text as deadline_at,
            admins_can_enter, subject_teachers_can_enter, class_teachers_can_enter,
            class_teachers_all_subjects, admins_can_edit_locked,
            subject_teachers_can_edit_locked, class_teachers_can_edit_locked
       from mark_controls where year_id = $1 and term_id = $2 and exam_id = $3`,
    [yearId, termId, examId],
  );
  const { control, entryLocked, editLocked, note } = resolveMarkControl(
    controlRows[0],
    { yearId, termId, examId },
    ctx.nowMs,
  );
  // Assignment re-check (wrong teacher / parent / student scope). Admins and
  // powerful actors pass canEditMark; lock flags are checked separately.
  if (!canEditMark(ctx.actor, ctx.scope.assignments, learner, subjectId)) {
    return {
      result: rejected(
        op,
        "PERMISSION_DENIED",
        "You are not permitted to enter or edit marks for this learner and subject.",
      ),
    };
  }
  const canViewCurrent = canViewMark(
    ctx.actor,
    ctx.scope.assignments,
    {
      learnerId,
      subjectId,
      examId,
      score: Number(current?.score ?? 0),
      yearId,
      termId,
      gradeId: String(current?.gradeId ?? learner.gradeId),
      streamId: String(current?.streamId ?? learner.streamId),
    },
    control,
  );
  const finalData =
    op.kind === "upsert"
      ? {
          learnerId,
          subjectId,
          examId,
          score: data.score as number,
          yearId,
          termId,
          gradeId: learner.gradeId,
          streamId: learner.streamId,
          status: "recorded",
        }
      : null;
  return {
    prepared: {
      finalData,
      canViewCurrent,
      guard: () => {
        if (
          current?.status === "approved" &&
          !isPowerful(ctx.actor) &&
          !(ctx.actor.role === "admin" && can(ctx.actor, "calendar"))
        ) {
          return rejected(
            op,
            "PERMISSION_DENIED",
            "These marks have been approved. Only the super admin, a deputy, or an admin with calendar permission can change them.",
          );
        }
        if (isPowerful(ctx.actor)) return null;
        const had = current !== null;
        const locked = had ? editLocked : entryLocked;
        if (locked && !canEnterMark(ctx.actor, ctx.scope.assignments, learner, subjectId, control, true)) {
          return rejected(
            op,
            "PERMISSION_DENIED",
            had
              ? `Editing existing results is locked${note}. Contact the Super Admin or a Deputy Super Admin.`
              : `Mark entry is locked for this academic year, term and CAT${note}. Contact the Super Admin or a Deputy Super Admin.`,
          );
        }
        if (!locked && !canEnterMark(ctx.actor, ctx.scope.assignments, learner, subjectId, control, false)) {
          return rejected(
            op,
            "PERMISSION_DENIED",
            "You are not permitted to enter or edit marks for this learner and subject.",
          );
        }
        return null;
      },
      apply: async (applyTx) => {
        if (op.kind === "delete") {
          await applyTx.query(
            "delete from marks where learner_id = $1 and subject_id = $2 and exam_id = $3 and year_id = $4 and term_id = $5",
            [learnerId, subjectId, examId, yearId, termId],
          );
        } else {
          await applyTx.query(
            `insert into marks (learner_id, subject_id, exam_id, year_id, term_id, grade_id, stream_id, score, updated_by, updated_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
             on conflict (learner_id, subject_id, exam_id, year_id, term_id)
             do update set score = excluded.score, grade_id = excluded.grade_id,
               stream_id = excluded.stream_id, status = 'recorded',
               updated_by = excluded.updated_by, updated_at = now()`,
            [
              learnerId,
              subjectId,
              examId,
              yearId,
              termId,
              learner.gradeId,
              learner.streamId,
              data.score,
              ctx.actor.id,
            ],
          );
        }
      },
      audit: async (auditTx, oldData) => {
        const subjectRows = await auditTx.query<{ name: string }>(
          "select name from subjects where id = $1",
          [subjectId],
        );
        await auditTx.query(
          `insert into mark_audit_log (id, actor_id, actor_name, actor_role, action, source,
             learner_id, learner_name, subject_id, subject_name, exam_id, year_id, term_id,
             old_score, new_score, reason)
           values ($1, $2, $3, $4, $5, 'native_sync', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            newId("mka"),
            ctx.actor.id,
            ctx.actor.fullName,
            ctx.actor.role,
            op.kind === "delete" ? "cleared" : oldData ? "edited" : "entered",
            learnerId,
            learner.fullName,
            subjectId,
            subjectRows[0]?.name ?? subjectId,
            examId,
            yearId,
            termId,
            oldData ? Number(oldData.score) : null,
            op.kind === "delete" ? null : (data.score as number),
            `Offline sync from device ${ctx.deviceId}`,
          ],
        );
      },
    },
  };
}

/**
 * Whether a table/columns exist, checked before querying them: a failed
 * query inside the push transaction would abort it, so optional-schema
 * reads must never rely on catch-and-continue.
 */
async function tableHasColumns(
  tx: Sql,
  table: string,
  columns: readonly string[],
): Promise<boolean> {
  const rows = await tx.query<{ column_name: string }>(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = $1 and column_name = any($2::text[])`,
    [table, [...columns]],
  );
  return rows.length === columns.length;
}

/**
 * The (year, term) an attendance date falls in, from `term_dates`.
 * Closing/opening dates are free text on the report card, so only
 * ISO `YYYY-MM-DD` values count: an explicit opening..closing interval
 * containing the date wins; otherwise the earliest closing date on or
 * after the date is the term that was running. Ambiguous or unparseable
 * configuration returns null (no inference, no rejection on a guess).
 */
async function termContainingDate(
  tx: Sql,
  attendanceDate: string,
): Promise<{ yearId: string; termId: string } | null> {
  if (
    !(await tableHasColumns(tx, "term_dates", [
      "year_id", "term_id", "closing_date", "opening_date",
    ]))
  ) {
    return null;
  }
  const rows = await tx.query<{
    year_id: string; term_id: string; closing_date: string; opening_date: string;
  }>("select year_id, term_id, closing_date, opening_date from term_dates");
  const iso = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") ? value : null;
  const parsed = rows
    .map((row) => ({
      yearId: row.year_id,
      termId: row.term_id,
      closing: iso(row.closing_date),
      opening: iso(row.opening_date),
    }))
    .filter((row) => row.closing !== null);
  const intervals = parsed.filter(
    (row) =>
      row.opening !== null &&
      row.opening <= row.closing! &&
      row.opening <= attendanceDate &&
      attendanceDate <= row.closing!,
  );
  if (intervals.length === 1) {
    return { yearId: intervals[0].yearId, termId: intervals[0].termId };
  }
  if (intervals.length > 1) return null;
  const upcoming = parsed
    .filter((row) => row.closing! >= attendanceDate)
    .sort((a, b) => (a.closing! < b.closing! ? -1 : 1));
  if (!upcoming.length) return null;
  const earliest = upcoming[0].closing;
  const tied = upcoming.filter((row) => row.closing === earliest);
  if (tied.length !== 1) return null;
  return { yearId: tied[0].yearId, termId: tied[0].termId };
}

async function prepareAttendance(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  _current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const data = op.data ?? {};
  const [learnerId, attendanceDate] = keyParts;
  const parsedDate = new Date(`${attendanceDate}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate) ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== attendanceDate
  ) {
    return { result: rejected(op, "VALIDATION_FAILED", "Choose a valid attendance date.") };
  }
  // Older clients (and registers already queued on devices) may omit
  // yearId/termId, or send them null/empty. Those are derived below
  // instead of rejecting a safeguarding record outright.
  const suppliedYearId =
    typeof data.yearId === "string" && data.yearId ? data.yearId : null;
  const suppliedTermId =
    typeof data.termId === "string" && data.termId ? data.termId : null;
  if (op.kind === "upsert") {
    const normalized: PushOperation = {
      ...op,
      data: { ...data, yearId: suppliedYearId ?? undefined, termId: suppliedTermId ?? undefined },
    };
    const invalid = validateDataFields(
      normalized,
      new Set(["gradeId", "streamId", "note", "yearId", "termId"]),
    );
    if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
    if (!["present", "absent", "late", "excused"].includes(String(data.status))) {
      return { result: rejected(op, "VALIDATION_FAILED", "Invalid attendance status.") };
    }
    if (typeof data.note === "string" && data.note.length > 300) {
      return { result: rejected(op, "VALIDATION_FAILED", "Attendance notes are limited to 300 characters.") };
    }
  }
  const learnerRows = await tx.query<{ grade_id: string; stream_id: string; status: string }>(
    "select grade_id, stream_id, status from learners where id = $1",
    [learnerId],
  );
  const learner = learnerRows[0];
  if (!learner || learner.status !== "active") {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "A learner in this list no longer exists.") };
  }
  // Same rule as web saveDailyAttendance: admins, class teacher, DOS.
  if (!canAccessStream(ctx.actor, ctx.scope.assignments, learner.stream_id, undefined, true)) {
    return {
      result: rejected(
        op,
        "PERMISSION_DENIED",
        "You do not have attendance access to one or more learners in this class.",
      ),
    };
  }
  // Resolve the register period. A supplied year/term that disagrees
  // with the term the attendance date falls in (per term_dates closing
  // dates) is rejected, never silently moved. A missing year/term is
  // derived from the active profile period, else from the term_dates
  // row containing the date, so queued registers from older installs
  // apply instead of stranding.
  let yearId = suppliedYearId;
  let termId = suppliedTermId;
  if (op.kind === "upsert") {
    const dateTerm = await termContainingDate(tx, attendanceDate);
    if (
      dateTerm &&
      ((suppliedYearId && suppliedYearId !== dateTerm.yearId) ||
        (suppliedTermId && suppliedTermId !== dateTerm.termId))
    ) {
      return {
        result: rejected(
          op,
          "VALIDATION_FAILED",
          "The attendance date does not fall in the selected academic year and term.",
        ),
      };
    }
    if (!yearId || !termId) {
      const profileRows = (await tableHasColumns(tx, "school_profile", [
        "active_year_id", "active_term_id",
      ]))
        ? await tx.query<{
            active_year_id: string | null;
            active_term_id: string | null;
          }>("select active_year_id, active_term_id from school_profile where id = 1")
        : [];
      const activeYearId = profileRows[0]?.active_year_id || null;
      const activeTermId = profileRows[0]?.active_term_id || null;
      // Fill only the missing parts, and only from a candidate pair
      // that does not contradict a supplied part.
      const candidates = [
        { yearId: activeYearId, termId: activeTermId },
        dateTerm,
      ];
      for (const candidate of candidates) {
        if (!candidate) continue;
        if (suppliedYearId && candidate.yearId && candidate.yearId !== suppliedYearId) continue;
        if (suppliedTermId && candidate.termId && candidate.termId !== suppliedTermId) continue;
        yearId = yearId ?? candidate.yearId;
        termId = termId ?? candidate.termId;
        if (yearId && termId) break;
      }
    }
    if (!yearId || !termId) {
      return {
        result: rejected(
          op,
          "VALIDATION_FAILED",
          "Choose the academic year and term for this attendance register.",
        ),
      };
    }
    for (const [table, id, label] of [
      ["academic_years", yearId, "academic year"],
      ["terms", termId, "term"],
    ] as const) {
      if (!(await existsRow(tx, table, id))) {
        return { result: rejected(op, "UNKNOWN_REFERENCE", `Choose a valid ${label}.`) };
      }
    }
  }
  const finalData =
    op.kind === "upsert"
      ? {
          learnerId,
          attendanceDate,
          yearId: yearId as string,
          termId: termId as string,
          gradeId: learner.grade_id,
          streamId: learner.stream_id,
          status: data.status as string,
          note: typeof data.note === "string" ? data.note : "",
        }
      : null;
  return {
    prepared: {
      finalData,
      canViewCurrent: true,
      apply: async (applyTx) => {
        if (op.kind === "delete") {
          await applyTx.query(
            "delete from daily_attendance where learner_id = $1 and attendance_date = $2::date",
            [learnerId, attendanceDate],
          );
        } else {
          await applyTx.query(
            `insert into daily_attendance (id, learner_id, attendance_date, year_id, term_id,
               grade_id, stream_id, status, note, recorded_by)
             values ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10)
             on conflict (learner_id, attendance_date) do update set
               year_id = excluded.year_id, term_id = excluded.term_id,
               grade_id = excluded.grade_id, stream_id = excluded.stream_id,
               status = excluded.status, note = excluded.note,
               recorded_by = excluded.recorded_by, updated_at = now()`,
            [
              newId("att"),
              learnerId,
              attendanceDate,
              finalData!.yearId,
              finalData!.termId,
              learner.grade_id,
              learner.stream_id,
              finalData!.status,
              finalData!.note,
              ctx.actor.id,
            ],
          );
        }
      },
      audit: async (auditTx) => {
        await auditTx.query(
          `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
           values ($1, $2, $3, $4, 'attendance_saved', 'daily_attendance', $5, $6)`,
          [
            newId("aud"),
            ctx.actor.id,
            ctx.actor.fullName,
            ctx.actor.role,
            attendanceDate,
            `1 attendance record ${op.kind === "delete" ? "cleared" : "saved"} via native sync (device ${ctx.deviceId}).`,
          ],
        );
      },
    },
  };
}


/**
 * Term notes (attendance summary + conduct/comment) push. Permission
 * mirrors web `saveTermNote`: admin, or class teacher / DOS of the
 * learner's stream for that year (`canEditLearner` over the placed
 * class). Null conduct/comment from older clients normalise to ""
 * (the stored web shape); days are nullable whole numbers with
 * present <= expected. Conflict policy is the registry's field_merge.
 */
async function prepareTermNote(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  _current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const data = op.data ?? {};
  const [learnerId, yearId, termId] = keyParts;
  let conduct = "";
  let comment = "";
  let daysPresent: number | null = null;
  let daysExpected: number | null = null;
  if (op.kind === "upsert") {
    const normalized: PushOperation = {
      ...op,
      data: {
        ...data,
        conduct: data.conduct ?? "",
        comment: data.comment ?? "",
        daysPresent: data.daysPresent ?? null,
        daysExpected: data.daysExpected ?? null,
      },
    };
    const invalid = validateDataFields(
      normalized,
      new Set(["daysPresent", "daysExpected", "conduct", "comment"]),
    );
    if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
    conduct = String(normalized.data!.conduct).trim();
    comment = String(normalized.data!.comment).trim();
    for (const [label, value] of [
      ["Days present", data.daysPresent],
      ["Days expected", data.daysExpected],
    ] as const) {
      if (value === undefined || value === null) continue;
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 366) {
        return {
          result: rejected(
            op,
            "VALIDATION_FAILED",
            `${label} must be a whole number from 0 to 366, or left blank.`,
          ),
        };
      }
    }
    daysPresent = (data.daysPresent as number | null | undefined) ?? null;
    daysExpected = (data.daysExpected as number | null | undefined) ?? null;
    if (daysPresent !== null && daysExpected !== null && daysPresent > daysExpected) {
      return {
        result: rejected(
          op,
          "VALIDATION_FAILED",
          "Days present cannot be more than the days expected.",
        ),
      };
    }
  }
  const learner = await learnerForMark(tx, learnerId, yearId);
  if (!learner || learner.status !== "active") {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "A learner in this list no longer exists.") };
  }
  for (const [table, id, label] of [
    ["academic_years", yearId, "academic year"],
    ["terms", termId, "term"],
  ] as const) {
    if (!(await existsRow(tx, table, id))) {
      return { result: rejected(op, "UNKNOWN_REFERENCE", `Choose a valid ${label}.`) };
    }
  }
  if (!canEditLearner(ctx.actor, ctx.scope.assignments, learner.streamId)) {
    return {
      result: rejected(
        op,
        "PERMISSION_DENIED",
        "Only the class teacher or an admin can record attendance and conduct.",
      ),
    };
  }
  const finalData =
    op.kind === "upsert"
      ? { learnerId, yearId, termId, daysPresent, daysExpected, conduct, comment }
      : null;
  return {
    prepared: {
      finalData,
      canViewCurrent: true,
      scopeOverride: { learnerId, gradeId: learner.gradeId, streamId: learner.streamId },
      apply: async (applyTx) => {
        if (op.kind === "delete") {
          await applyTx.query(
            "delete from learner_term_notes where learner_id = $1 and year_id = $2 and term_id = $3",
            [learnerId, yearId, termId],
          );
        } else {
          await applyTx.query(
            `insert into learner_term_notes (learner_id, year_id, term_id, days_present, days_expected, conduct, comment)
             values ($1, $2, $3, $4, $5, $6, $7)
             on conflict (learner_id, year_id, term_id) do update set
               days_present = excluded.days_present,
               days_expected = excluded.days_expected,
               conduct = excluded.conduct, comment = excluded.comment`,
            [learnerId, yearId, termId, daysPresent, daysExpected, conduct, comment],
          );
        }
      },
      audit: async (auditTx) => {
        await auditSchool(
          auditTx, ctx,
          op.kind === "delete" ? "term_note_deleted" : "term_note_saved",
          "learner_term_notes", learnerId,
          `Term note ${op.kind === "delete" ? "cleared" : "saved"} via native sync (device ${ctx.deviceId}).`,
        );
      },
    },
  };
}

/**
 * Subject remarks push. Permission mirrors web `saveSubjectRemarks`:
 * mark-entry assignment for that learner/subject (`canEditMark`:
 * admin, subject/HOD teacher, class teacher, DOS). Conflict visibility
 * follows the mark-control view flags (`canViewMark`), like marks.
 * A null remark from older clients normalises to "".
 */
async function prepareSubjectRemark(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  _current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const data = op.data ?? {};
  const [learnerId, subjectId, yearId, termId] = keyParts;
  let remark = "";
  if (op.kind === "upsert") {
    const normalized: PushOperation = {
      ...op,
      data: { ...data, remark: data.remark ?? "" },
    };
    const invalid = validateDataFields(normalized, new Set(["remark"]));
    if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
    remark = String(normalized.data!.remark).trim();
    if (remark.length > 600) {
      return { result: rejected(op, "VALIDATION_FAILED", "Remarks are limited to 600 characters.") };
    }
  }
  const learner = await learnerForMark(tx, learnerId, yearId);
  if (!learner || learner.status !== "active") {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "A learner in this list no longer exists.") };
  }
  for (const [table, id, label] of [
    ["subjects", subjectId, "subject"],
    ["academic_years", yearId, "academic year"],
    ["terms", termId, "term"],
  ] as const) {
    if (!(await existsRow(tx, table, id))) {
      return { result: rejected(op, "UNKNOWN_REFERENCE", `Choose a valid ${label}.`) };
    }
  }
  if (!canEditMark(ctx.actor, ctx.scope.assignments, learner, subjectId)) {
    return {
      result: rejected(
        op,
        "PERMISSION_DENIED",
        "You are not assigned to write a remark for this learner and subject.",
      ),
    };
  }
  // View-flag visibility for a conflict's server row, mirroring marks:
  // any exam control for the period carries the same view flags shape;
  // a missing row resolves to the open online default.
  type RemarkControlRow = MarkControlRow & {
    admins_can_view_marks?: boolean;
    subject_teachers_can_view_marks?: boolean;
    class_teachers_can_view_marks?: boolean;
  };
  const controlRows: RemarkControlRow[] = (await tableHasColumns(tx, "mark_controls", [
    "admins_can_view_marks", "subject_teachers_can_view_marks",
    "class_teachers_can_view_marks",
  ]))
    ? await tx.query<RemarkControlRow>(
        `select entry_allowed, edit_allowed, reason, deadline_at::text as deadline_at,
                admins_can_enter, subject_teachers_can_enter, class_teachers_can_enter,
                class_teachers_all_subjects, admins_can_edit_locked,
                subject_teachers_can_edit_locked, class_teachers_can_edit_locked,
                admins_can_view_marks, subject_teachers_can_view_marks,
                class_teachers_can_view_marks
           from mark_controls where year_id = $1 and term_id = $2 limit 1`,
        [yearId, termId],
      )
    : [];
  const { control } = resolveMarkControl(
    controlRows[0],
    { yearId, termId, examId: "" },
    ctx.nowMs,
  );
  // resolveMarkControl does not carry the view flags; set them from the
  // saved row (absent row/flags = open, the online default).
  control.adminsCanViewMarks = controlRows[0]?.admins_can_view_marks;
  control.subjectTeachersCanViewMarks = controlRows[0]?.subject_teachers_can_view_marks;
  control.classTeachersCanViewMarks = controlRows[0]?.class_teachers_can_view_marks;
  const canViewCurrent = canViewMark(
    ctx.actor,
    ctx.scope.assignments,
    {
      learnerId, subjectId, examId: "", score: 0, yearId, termId,
      gradeId: learner.gradeId, streamId: learner.streamId,
    },
    control,
  );
  const finalData =
    op.kind === "upsert" ? { learnerId, subjectId, yearId, termId, remark } : null;
  return {
    prepared: {
      finalData,
      canViewCurrent,
      scopeOverride: { learnerId, gradeId: learner.gradeId, streamId: learner.streamId },
      apply: async (applyTx) => {
        if (op.kind === "delete") {
          await applyTx.query(
            "delete from subject_remarks where learner_id = $1 and subject_id = $2 and year_id = $3 and term_id = $4",
            [learnerId, subjectId, yearId, termId],
          );
        } else {
          await applyTx.query(
            `insert into subject_remarks (learner_id, subject_id, year_id, term_id, remark)
             values ($1, $2, $3, $4, $5)
             on conflict (learner_id, subject_id, year_id, term_id)
             do update set remark = excluded.remark`,
            [learnerId, subjectId, yearId, termId, remark],
          );
        }
      },
      audit: async (auditTx) => {
        await auditSchool(
          auditTx, ctx,
          op.kind === "delete" ? "subject_remark_deleted" : "subject_remark_saved",
          "subject_remarks", learnerId,
          `Subject remark ${op.kind === "delete" ? "cleared" : "saved"} via native sync (device ${ctx.deviceId}).`,
        );
      },
    },
  };
}

async function prepareLearner(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [learnerId] = keyParts;
  const classTeacherOf = (stream: string) =>
    ctx.scope.assignments.some(
      (assignment) => assignment.kind === "class_teacher" && assignment.streamId === stream,
    );
  const staffCapture = (snapshots: Record<string, unknown>[]) =>
    snapshots.length === 0
      ? undefined
      : async (captureTx: Sql) => {
          await captureSnapshottedRows(captureTx, true, "staff_directory", snapshots, {
            actorId: ctx.actor.id,
            origin: "native",
            deviceId: ctx.deviceId,
            operationId: op.operationId,
          });
        };

  if (op.kind === "delete") {
    // Archive, mirroring web deleteLearner: status='archived' and linked
    // logins deactivated. Never a hard delete from a device. Permission:
    // admin, or class teacher of the learner's current stream.
    if (!current) {
      return {
        prepared: {
          finalData: null,
          canViewCurrent: false,
          captureOperation: "delete",
          apply: async () => {},
          audit: async () => {},
        },
      };
    }
    if (!isAdmin(ctx.actor.role) && !classTeacherOf(String(current.streamId))) {
      return { result: rejected(op, "PERMISSION_DENIED", "You cannot remove this learner.") };
    }
    const staffSnapshots =
      current.status === "archived"
        ? []
        : await snapshotSyncRows(tx, true, "staff_directory", "learner_id = $1", [learnerId]);
    const finalData = { ...current, status: "archived" };
    return {
      prepared: {
        finalData,
        canViewCurrent: true,
        captureOperation: "upsert",
        extraCapture: staffCapture(staffSnapshots),
        apply: async (applyTx) => {
          await applyTx.query("update learners set status = 'archived' where id = $1", [
            learnerId,
          ]);
          await applyTx.query(
            "update users set active = false, session_version = session_version + 1 where learner_id = $1",
            [learnerId],
          );
        },
        audit: async (auditTx) => {
          await auditTx.query(
            `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
             values ($1, $2, $3, $4, 'learner_archived', 'learner', $5, $6)`,
            [
              newId("aud"),
              ctx.actor.id,
              ctx.actor.fullName,
              ctx.actor.role,
              learnerId,
              `Learner archived via native sync (device ${ctx.deviceId}).`,
            ],
          );
        },
      },
    };
  }

  const data = op.data ?? {};
  const invalid = validateDataFields(
    op,
    new Set(["status", "admissionNumber", "cohortYear"]),
  );
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const fullName = typeof data.fullName === "string" ? data.fullName.trim().toUpperCase() : "";
  const roll = data.roll;
  if (!fullName) return { result: rejected(op, "VALIDATION_FAILED", "Learner name is required.") };
  if (typeof roll !== "number" || !Number.isInteger(roll) || roll < 1) {
    return { result: rejected(op, "VALIDATION_FAILED", "Roll number must be 1 or higher.") };
  }
  if (data.gender !== "MALE" && data.gender !== "FEMALE") {
    return { result: rejected(op, "VALIDATION_FAILED", "Gender must be MALE or FEMALE.") };
  }
  const gradeId = String(data.gradeId);
  const streamId = String(data.streamId);
  const streamRows = await tx.query<{ grade_id: string }>(
    "select grade_id from streams where id = $1",
    [streamId],
  );
  if (!streamRows[0] || streamRows[0].grade_id !== gradeId) {
    return {
      result: rejected(op, "UNKNOWN_REFERENCE", "The selected stream does not belong to the grade."),
    };
  }
  // Status changes mirror the web: archive = admin/class teacher (checked
  // below with the edit permission), restore = true super admin only.
  const currentStatus = String(current?.status ?? "active");
  const requestedStatus =
    data.status === undefined ? currentStatus : String(data.status);
  if (requestedStatus !== "active" && requestedStatus !== "archived") {
    return { result: rejected(op, "VALIDATION_FAILED", "Invalid learner status.") };
  }
  if (!current && requestedStatus !== "active") {
    return {
      result: rejected(op, "VALIDATION_FAILED", "New learners are created active; archive after creation."),
    };
  }
  const statusChange = current !== null && requestedStatus !== currentStatus;
  if (statusChange && requestedStatus === "active" && !isTrueSuper(ctx.actor)) {
    return {
      result: rejected(
        op,
        "PERMISSION_DENIED",
        "Only the super admin can restore archived learners.",
      ),
    };
  }
  // Mirror web saveLearner: admin, or class teacher of current + target stream.
  if (!isAdmin(ctx.actor.role)) {
    const allowed = current
      ? ctx.actor.role === "teacher" &&
        classTeacherOf(String(current.streamId)) &&
        classTeacherOf(streamId)
      : ctx.actor.role === "teacher" && classTeacherOf(streamId);
    if (!allowed) {
      return {
        result: rejected(
          op,
          "PERMISSION_DENIED",
          current
            ? "Class teachers can only edit learners in their stream."
            : "Only an admin or the class teacher can add learners.",
        ),
      };
    }
  }
  const canViewCurrent = isAdmin(ctx.actor.role) || classTeacherOf(String(current?.streamId ?? streamId));

  let admissionNumber: string | null;
  let assigned: Record<string, unknown> | undefined;
  const requestedAdmission =
    typeof data.admissionNumber === "string" && data.admissionNumber.trim()
      ? data.admissionNumber.trim().toUpperCase()
      : null;
  if (current && data.admissionNumber === undefined) {
    admissionNumber = (current.admissionNumber as string | null) ?? null;
  } else if (requestedAdmission) {
    admissionNumber = requestedAdmission;
  } else if (current) {
    admissionNumber = (current.admissionNumber as string | null) ?? null;
  } else {
    // Offline create without a number: the server assigns one; the device
    // shows "assigned on sync" and never invents a plausible number. The
    // assigned value returns in `assigned.admissionNumber` and in `data`.
    admissionNumber = await freshAdmissionNumber(tx);
    assigned = { admissionNumber };
  }
  let cohortYear: string;
  if (typeof data.cohortYear === "string" && data.cohortYear.trim()) {
    cohortYear = data.cohortYear.trim();
  } else if (current) {
    cohortYear = String(current.cohortYear);
  } else {
    const profile = await tx.query<{ academic_year: string }>(
      "select academic_year from school_profile where id = 1",
    );
    cohortYear = profile[0]?.academic_year || String(new Date(ctx.nowMs).getFullYear());
  }
  const finalData = {
    id: learnerId,
    roll,
    fullName,
    gender: data.gender as string,
    gradeId,
    streamId,
    status: requestedStatus,
    admissionNumber,
    cohortYear,
  };
  const staffSnapshots = statusChange
    ? await snapshotSyncRows(tx, true, "staff_directory", "learner_id = $1", [learnerId])
    : [];
  return {
    prepared: {
      finalData,
      canViewCurrent,
      assigned,
      extraCapture: staffCapture(staffSnapshots),
      apply: async (applyTx) => {
        if (current) {
          await applyTx.query(
            `update learners set roll = $1, full_name = $2, gender = $3, grade_id = $4,
               stream_id = $5, status = $6, admission_number = $7, cohort_year = $8 where id = $9`,
            [roll, fullName, data.gender, gradeId, streamId, requestedStatus, admissionNumber, cohortYear, learnerId],
          );
          if (statusChange) {
            await applyTx.query(
              requestedStatus === "archived"
                ? "update users set active = false, session_version = session_version + 1 where learner_id = $1"
                : "update users set active = true, session_version = session_version + 1 where learner_id = $1",
              [learnerId],
            );
          }
        } else {
          await applyTx.query(
            `insert into learners (id, roll, full_name, gender, grade_id, stream_id, status,
               public_code, admission_number, cohort_year)
             values ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9)`,
            [
              learnerId,
              roll,
              fullName,
              data.gender,
              gradeId,
              streamId,
              await freshPublicCode(applyTx),
              admissionNumber,
              cohortYear,
            ],
          );
        }
      },
      audit: async (auditTx) => {
        const action = !statusChange
          ? "learner_saved"
          : requestedStatus === "archived"
            ? "learner_archived"
            : "learner_restored";
        await auditTx.query(
          `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
           values ($1, $2, $3, $4, $5, 'learner', $6, $7)`,
          [
            newId("aud"),
            ctx.actor.id,
            ctx.actor.fullName,
            ctx.actor.role,
            action,
            learnerId,
            `Learner ${current ? (statusChange ? (requestedStatus === "archived" ? "archived" : "restored") : "updated") : "created"} via native sync (device ${ctx.deviceId}).`,
          ],
        );
      },
    },
  };
}

/**
 * Guardian contacts mirror the web policy (requireLearnerContactAccess):
 * school admins and the learner's class teacher / DOS only; parents and
 * students can never write (or receive) contacts. Upserts require an
 * active learner, as on the web; deletes are allowed for archived
 * learners so contacts can be cleaned up. A contact cannot move between
 * learners (delete + create instead).
 */
async function prepareGuardianContact(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [contactId] = keyParts;
  if (op.kind === "delete" && !current) {
    return {
      prepared: {
        finalData: null,
        canViewCurrent: false,
        apply: async () => {},
        audit: async () => {},
      },
    };
  }
  if (op.kind === "upsert") {
    const invalid = validateDataFields(op, new Set<string>());
    if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  }
  const data = op.data ?? {};
  const learnerId =
    op.kind === "delete" ? String(current?.learnerId ?? "") : String(data.learnerId ?? "");
  const learnerRows = await tx.query<{
    grade_id: string;
    stream_id: string;
    status: string;
  }>("select grade_id, stream_id, status from learners where id = $1", [learnerId]);
  const learner = learnerRows[0];
  if (!learner) {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "Learner not found.") };
  }
  if (
    !canAccessStream(ctx.actor, ctx.scope.assignments, learner.stream_id, undefined, true)
  ) {
    return {
      result: rejected(
        op,
        "PERMISSION_DENIED",
        "Only school admins and the assigned class teacher can access this learner's contact information.",
      ),
    };
  }
  if (op.kind === "upsert") {
    if (learner.status !== "active") {
      return { result: rejected(op, "VALIDATION_FAILED", "Active learner not found.") };
    }
    if (current && String(current.learnerId) !== learnerId) {
      return {
        result: rejected(
          op,
          "VALIDATION_FAILED",
          "A guardian contact cannot move between learners.",
        ),
      };
    }
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) {
      return { result: rejected(op, "VALIDATION_FAILED", "Enter a contact name.") };
    }
    if (!["phone", "email", "in_person"].includes(String(data.preferredChannel))) {
      return {
        result: rejected(op, "VALIDATION_FAILED", "Invalid preferred contact channel."),
      };
    }
    const finalData = {
      id: contactId,
      learnerId,
      name,
      relationship: String(data.relationship ?? "").slice(0, 80),
      phone: String(data.phone ?? "").slice(0, 60),
      email: String(data.email ?? "").slice(0, 160),
      preferredChannel: String(data.preferredChannel),
      notes: String(data.notes ?? "").trim().slice(0, 500),
    };
    return {
      prepared: {
        finalData,
        canViewCurrent: true,
        scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id },
        apply: async (applyTx) => {
          if (current) {
            await applyTx.query(
              `update guardian_contacts set name = $1, relationship = $2, phone = $3,
                 email = $4, preferred_channel = $5, notes = $6, updated_at = now()
               where id = $7`,
              [
                finalData.name,
                finalData.relationship,
                finalData.phone,
                finalData.email,
                finalData.preferredChannel,
                finalData.notes,
                contactId,
              ],
            );
          } else {
            await applyTx.query(
              `insert into guardian_contacts
                 (id, learner_id, name, relationship, phone, email, preferred_channel, notes, created_by)
               values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                contactId,
                learnerId,
                finalData.name,
                finalData.relationship,
                finalData.phone,
                finalData.email,
                finalData.preferredChannel,
                finalData.notes,
                ctx.actor.id,
              ],
            );
          }
        },
        audit: async (auditTx) => {
          await auditTx.query(
            `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
             values ($1, $2, $3, $4, 'guardian_contact_saved', 'learner', $5, $6)`,
            [
              newId("aud"),
              ctx.actor.id,
              ctx.actor.fullName,
              ctx.actor.role,
              learnerId,
              `Guardian contact record updated via native sync (device ${ctx.deviceId}).`,
            ],
          );
        },
      },
    };
  }
  return {
    prepared: {
      finalData: null,
      canViewCurrent: true,
      scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id },
      apply: async (applyTx) => {
        await applyTx.query("delete from guardian_contacts where id = $1", [contactId]);
      },
      audit: async (auditTx) => {
        await auditTx.query(
          `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
           values ($1, $2, $3, $4, 'guardian_contact_deleted', 'learner', $5, $6)`,
          [
            newId("aud"),
            ctx.actor.id,
            ctx.actor.fullName,
            ctx.actor.role,
            learnerId,
            `Guardian contact record deleted via native sync (device ${ctx.deviceId}).`,
          ],
        );
      },
    },
  };
}

/**
 * Registry-v2 push prepares (tranche C). Every prepare re-makes the web
 * permission decision from fresh actor/assignment/link state and returns
 * the exact final row; `applyPrepared` re-reads the stored row before
 * capture so server timestamps hash as stored. Family writes are narrow
 * exceptions: homework progress for an own/linked learner, a parent
 * meeting-request create, a parent direct message to an assigned
 * teacher, and marking own notifications read. Everything else family
 * actors attempt is rejected here, never silently widened.
 */

async function auditSchool(
  tx: Sql,
  ctx: PushContext,
  action: string,
  targetType: string,
  targetId: string,
  summary: string,
): Promise<void> {
  await tx.query(
    `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [newId("aud"), ctx.actor.id, ctx.actor.fullName, ctx.actor.role, action, targetType, targetId.slice(0, 180), summary.slice(0, 500)],
  );
}

interface LearnerScopeRow {
  grade_id: string;
  stream_id: string;
  status: string;
}

async function learnerScopeRow(tx: Sql, learnerId: string): Promise<LearnerScopeRow | null> {
  const rows = await tx.query<LearnerScopeRow>(
    "select grade_id, stream_id, status from learners where id = $1",
    [learnerId],
  );
  return rows[0] ?? null;
}

function familyLearnerIds(ctx: PushContext): string[] {
  if (ctx.actor.role === "parent") {
    return [...new Set([...ctx.scope.linkedLearnerIds, ...(ctx.actor.learnerId ? [ctx.actor.learnerId] : [])])];
  }
  if (ctx.actor.role === "student" && ctx.actor.learnerId) return [ctx.actor.learnerId];
  return [];
}

function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function captureContext(ctx: PushContext, op: PushOperation) {
  return {
    actorId: ctx.actor.id,
    origin: "native" as const,
    deviceId: ctx.deviceId,
    operationId: op.operationId,
  };
}

async function prepareHomeworkTask(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [taskId] = keyParts;
  const data = op.data ?? {};
  const canManageCurrent = () =>
    current !== null &&
    (isAdmin(ctx.actor.role) || current.assignedBy === ctx.actor.id);
  const canViewCurrent = async (): Promise<boolean> => {
    if (!current) return false;
    if (isAdmin(ctx.actor.role) || current.assignedBy === ctx.actor.id) return true;
    if (ctx.actor.role === "teacher") {
      return current.streamId
        ? canAccessStream(ctx.actor, ctx.scope.assignments, String(current.streamId), String(current.subjectId))
        : ctx.scope.assignments.some(
            (a) => a.gradeId === current.gradeId && (a.kind === "class_teacher" || a.kind === "dos" || ((a.kind === "subject_teacher" || a.kind === "hod") && a.subjectId === current.subjectId)),
          );
    }
    const ids = familyLearnerIds(ctx);
    if (!ids.length) return false;
    const rows = await tx.query<{ id: string }>(
      `select id from learners where id = any($1::text[]) and grade_id = $2
         and ($3::text is null or stream_id = $3) limit 1`,
      [ids, current.gradeId, current.streamId ?? null],
    );
    return rows.length > 0;
  };

  if (op.kind === "delete") {
    if (!current) {
      return { prepared: { finalData: null, canViewCurrent: false, apply: async () => {}, audit: async () => {} } };
    }
    if (!canManageCurrent()) {
      return { result: rejected(op, "PERMISSION_DENIED", "Only the teacher who set this homework or an administrator can remove it.") };
    }
    const progressSnapshots = await snapshotSyncRows(tx, true, "homework_progress", "task_id = $1", [taskId]);
    return {
      prepared: {
        finalData: null,
        canViewCurrent: true,
        extraCapture: async (captureTx) => {
          await captureSnapshottedRows(captureTx, true, "homework_progress", progressSnapshots, captureContext(ctx, op));
        },
        apply: async (applyTx) => {
          await applyTx.query("delete from homework_progress where task_id = $1", [taskId]);
          await applyTx.query("delete from homework_tasks where id = $1", [taskId]);
        },
        audit: async (auditTx) => {
          await auditSchool(auditTx, ctx, "homework_deleted", "homework", taskId, `Homework removed via native sync (device ${ctx.deviceId}).`);
        },
      },
    };
  }

  const invalid = validateDataFields(op, new Set(["assignedBy", "streamId"]));
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const title = trimmed(data.title);
  const instructions = trimmed(data.instructions);
  if (!title || title.length > 140 || instructions.length > 3000 || !isValidDate(data.dueDate)) {
    return { result: rejected(op, "VALIDATION_FAILED", "Enter a title under 140 characters, short instructions, and a due date.") };
  }
  if (data.assignedBy !== undefined && data.assignedBy !== null && data.assignedBy !== ctx.actor.id && !current) {
    return { result: rejected(op, "PERMISSION_DENIED", "Homework can only be assigned in your own name.") };
  }

  if (current) {
    // Class/subject/period are immutable offline: moving a task would
    // strand copies on devices that are no longer in scope.
    for (const field of ["subjectId", "gradeId", "streamId", "yearId", "termId"] as const) {
      if ((data[field] ?? null) !== (current[field] ?? null)) {
        return { result: rejected(op, "VALIDATION_FAILED", "Homework class, subject and period cannot change offline. Remove it and set it again.") };
      }
    }
    if (!canManageCurrent()) {
      return { result: rejected(op, "PERMISSION_DENIED", "Only the teacher who set this homework or an administrator can change it.") };
    }
    const finalData = { ...current, title, instructions, dueDate: data.dueDate as string };
    return {
      prepared: {
        finalData,
        canViewCurrent: true,
        apply: async (applyTx) => {
          await applyTx.query(
            "update homework_tasks set title = $1, instructions = $2, due_date = $3::date where id = $4",
            [title, instructions, data.dueDate, taskId],
          );
        },
        audit: async (auditTx) => {
          await auditSchool(auditTx, ctx, "homework_updated", "homework", taskId, `Homework updated via native sync (device ${ctx.deviceId}).`);
        },
      },
    };
  }

  const subjectId = String(data.subjectId);
  const gradeId = String(data.gradeId);
  const streamId = typeof data.streamId === "string" && data.streamId ? data.streamId : null;
  const yearId = String(data.yearId);
  const termId = String(data.termId);
  for (const [table, id, label] of [
    ["subjects", subjectId, "subject"],
    ["grades", gradeId, "grade"],
    ["academic_years", yearId, "academic year"],
    ["terms", termId, "term"],
  ] as const) {
    if (!(await existsRow(tx, table, id))) {
      return { result: rejected(op, "UNKNOWN_REFERENCE", `Choose a valid ${label}.`) };
    }
  }
  if (streamId) {
    const streamRows = await tx.query<{ grade_id: string }>("select grade_id from streams where id = $1", [streamId]);
    if (!streamRows[0] || streamRows[0].grade_id !== gradeId) {
      return { result: rejected(op, "UNKNOWN_REFERENCE", "Choose a valid class stream for this grade.") };
    }
  }
  const allowed =
    isAdmin(ctx.actor.role) ||
    (ctx.actor.role === "teacher" &&
      (streamId
        ? canAccessStream(ctx.actor, ctx.scope.assignments, streamId, subjectId)
        : ctx.scope.assignments.some(
            (a) => a.gradeId === gradeId && a.subjectId === subjectId && ["subject_teacher", "hod", "class_teacher", "dos"].includes(a.kind),
          )));
  if (!allowed) {
    return { result: rejected(op, "PERMISSION_DENIED", "You are not assigned to teach this class and subject.") };
  }
  const finalData = {
    id: taskId,
    title,
    instructions,
    subjectId,
    gradeId,
    streamId,
    yearId,
    termId,
    dueDate: data.dueDate as string,
    assignedBy: ctx.actor.id,
  };
  const seededLearnerIds: string[] = [];
  return {
    prepared: {
      finalData,
      canViewCurrent: await canViewCurrent(),
      extraCapture: async (captureTx) => {
        await captureRowsAfterWrite(
          captureTx,
          true,
          "homework_progress",
          seededLearnerIds.map((learnerId) => [taskId, learnerId]),
          captureContext(ctx, op),
          { deleteIfMissing: false },
        );
      },
      apply: async (applyTx) => {
        await applyTx.query(
          `insert into homework_tasks (id, title, instructions, subject_id, grade_id, stream_id, year_id, term_id, due_date, assigned_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10)`,
          [taskId, title, instructions, subjectId, gradeId, streamId, yearId, termId, data.dueDate, ctx.actor.id],
        );
        const learners = streamId
          ? await applyTx.query<{ id: string }>("select id from learners where stream_id = $1 and status = 'active'", [streamId])
          : await applyTx.query<{ id: string }>("select id from learners where grade_id = $1 and status = 'active'", [gradeId]);
        for (const learner of learners) {
          await applyTx.query(
            "insert into homework_progress (task_id, learner_id, status, updated_by) values ($1, $2, 'pending', $3) on conflict do nothing",
            [taskId, learner.id, ctx.actor.id],
          );
          seededLearnerIds.push(learner.id);
        }
      },
      audit: async (auditTx) => {
        await auditSchool(auditTx, ctx, "homework_created", "homework", taskId, `Homework assigned via native sync to ${seededLearnerIds.length} learner(s) (device ${ctx.deviceId}).`);
      },
    },
  };
}

async function prepareHomeworkProgress(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  _current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [taskId, learnerId] = keyParts;
  if (op.kind === "delete") {
    return { result: rejected(op, "VALIDATION_FAILED", "Homework progress cannot be deleted from a device. Set it back to pending instead.") };
  }
  const invalid = validateDataFields(op, new Set<string>());
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const data = op.data ?? {};
  if (data.status !== "pending" && data.status !== "complete") {
    return { result: rejected(op, "VALIDATION_FAILED", "Homework status must be pending or complete.") };
  }
  const taskRows = await tx.query<{ grade_id: string; stream_id: string | null; subject_id: string }>(
    "select grade_id, stream_id, subject_id from homework_tasks where id = $1",
    [taskId],
  );
  const task = taskRows[0];
  if (!task) return { result: rejected(op, "UNKNOWN_REFERENCE", "Homework item not found.") };
  const learner = await learnerScopeRow(tx, learnerId);
  if (!learner || learner.status !== "active" || learner.grade_id !== task.grade_id || (task.stream_id && learner.stream_id !== task.stream_id)) {
    return { result: rejected(op, "VALIDATION_FAILED", "This learner is not assigned this homework.") };
  }
  const own = familyLearnerIds(ctx).includes(learnerId);
  const staff =
    isAdmin(ctx.actor.role) ||
    (ctx.actor.role === "teacher" && canAccessStream(ctx.actor, ctx.scope.assignments, learner.stream_id, task.subject_id));
  if (!own && !staff) {
    return { result: rejected(op, "PERMISSION_DENIED", "You do not have access to this homework record.") };
  }
  const finalData = { taskId, learnerId, status: data.status as string };
  return {
    prepared: {
      finalData,
      canViewCurrent: true,
      scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id },
      apply: async (applyTx) => {
        await applyTx.query(
          `insert into homework_progress (task_id, learner_id, status, updated_by)
           values ($1, $2, $3, $4)
           on conflict (task_id, learner_id) do update set status = excluded.status,
             updated_by = excluded.updated_by, updated_at = now()`,
          [taskId, learnerId, data.status, ctx.actor.id],
        );
      },
      audit: async () => {},
    },
  };
}

async function prepareSchoolEvent(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  void tx;
  const [eventId] = keyParts;
  const audiencesByRole: Record<string, string[]> = {
    parent: ["all", "parents"],
    student: ["all", "students"],
    teacher: ["all", "teachers", "staff"],
    admin: ["all", "staff", "teachers", "students", "parents"],
    super_admin: ["all", "staff", "teachers", "students", "parents"],
  };
  const canViewCurrent = Boolean(
    current &&
      (can(ctx.actor, "calendar") || (audiencesByRole[ctx.actor.role] ?? []).includes(String(current.audience))),
  );
  if (!can(ctx.actor, "calendar")) {
    return { result: rejected(op, "PERMISSION_DENIED", "You do not have calendar permission.") };
  }
  if (op.kind === "delete") {
    return {
      prepared: {
        finalData: null,
        canViewCurrent,
        apply: async (applyTx) => {
          await applyTx.query("delete from school_events where id = $1", [eventId]);
        },
        audit: async (auditTx) => {
          await auditSchool(auditTx, ctx, "event_deleted", "event", eventId, `Event removed via native sync (device ${ctx.deviceId}).`);
        },
      },
    };
  }
  const invalid = validateDataFields(op, new Set<string>());
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const data = op.data ?? {};
  const title = trimmed(data.title);
  const details = trimmed(data.details);
  const venue = trimmed(data.venue).slice(0, 160);
  if (!["all", "parents", "students", "teachers", "staff"].includes(String(data.audience))) {
    return { result: rejected(op, "VALIDATION_FAILED", "Choose a valid event audience.") };
  }
  if (!title || title.length > 140 || !isValidDate(data.eventDate) || details.length > 2000) {
    return { result: rejected(op, "VALIDATION_FAILED", "Enter a title, valid date, and concise event details.") };
  }
  if (current && data.audience !== current.audience) {
    return { result: rejected(op, "VALIDATION_FAILED", "An event audience cannot change offline. Remove the event and create it again.") };
  }
  const finalData = {
    id: eventId,
    title,
    eventDate: data.eventDate as string,
    audience: data.audience as string,
    venue,
    details,
  };
  return {
    prepared: {
      finalData,
      canViewCurrent,
      apply: async (applyTx) => {
        if (current) {
          await applyTx.query(
            "update school_events set title = $1, event_date = $2::date, venue = $3, details = $4 where id = $5",
            [title, data.eventDate, venue, details, eventId],
          );
        } else {
          await applyTx.query(
            "insert into school_events (id, title, event_date, audience, venue, details, created_by) values ($1, $2, $3::date, $4, $5, $6, $7)",
            [eventId, title, data.eventDate, data.audience, venue, details, ctx.actor.id],
          );
        }
      },
      audit: async (auditTx) => {
        await auditSchool(auditTx, ctx, current ? "event_updated" : "event_created", "event", eventId, `${title} (native sync, device ${ctx.deviceId}).`);
      },
    },
  };
}

async function prepareTextbookAssignment(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [assignmentId] = keyParts;
  const data = op.data ?? {};
  if (op.kind === "delete") {
    if (!current) {
      return { prepared: { finalData: null, canViewCurrent: false, apply: async () => {}, audit: async () => {} } };
    }
    const learner = await learnerScopeRow(tx, String(current.learnerId));
    if (!learner) return { result: rejected(op, "UNKNOWN_REFERENCE", "Learner not found.") };
    const canView = canViewTextbookAssignment(
      ctx.actor,
      ctx.scope.assignments,
      { gradeId: learner.grade_id, streamId: learner.stream_id },
      String(current.learnerId),
      typeof current.subjectId === "string" ? current.subjectId : "",
    );
    if (!canDeleteTextbookAssignment(ctx.actor, typeof current.assignedBy === "string" ? current.assignedBy : null, canView)) {
      return { result: rejected(op, "PERMISSION_DENIED", "You can only remove textbook assignments you created.") };
    }
    return {
      prepared: {
        finalData: null,
        canViewCurrent: canView,
        scopeOverride: { learnerId: String(current.learnerId), gradeId: learner.grade_id, streamId: learner.stream_id },
        apply: async (applyTx) => {
          await applyTx.query("delete from learner_textbook_assignments where id = $1", [assignmentId]);
        },
        audit: async (auditTx) => {
          await auditSchool(auditTx, ctx, "textbook_assignment_deleted", "textbook_assignment", assignmentId, `Textbook assignment removed via native sync (device ${ctx.deviceId}).`);
        },
      },
    };
  }
  const invalid = validateDataFields(op, new Set(["subjectId", "dueDate", "assignedBy", "assignmentGroupId"]));
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const learnerId = String(data.learnerId ?? "");
  const learner = await learnerScopeRow(tx, learnerId);
  if (!learner || learner.status !== "active") {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "Choose an active learner.") };
  }
  const title = trimmed(data.title).replace(/\s+/g, " ");
  const author = trimmed(data.author).replace(/\s+/g, " ");
  const notes = trimmed(data.notes);
  const subjectId = typeof data.subjectId === "string" && data.subjectId ? data.subjectId : null;
  const dueDate = typeof data.dueDate === "string" && data.dueDate ? data.dueDate : null;
  if (!title || title.length > 160 || author.length > 120 || notes.length > 500 || (dueDate && !isValidDate(dueDate))) {
    return { result: rejected(op, "VALIDATION_FAILED", "Enter a book title; author, title, notes or due date is invalid.") };
  }
  if (subjectId && !(await existsRow(tx, "subjects", subjectId))) {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "Choose a valid subject.") };
  }
  const finalData = {
    id: assignmentId,
    learnerId,
    title,
    author,
    subjectId,
    dueDate,
    notes,
    assignedBy: current ? (current.assignedBy as string | null) : ctx.actor.id,
    assignmentGroupId:
      typeof data.assignmentGroupId === "string" && data.assignmentGroupId
        ? data.assignmentGroupId
        : current
          ? (current.assignmentGroupId as string | null)
          : null,
  };
  if (current) {
    if (canonicalJson(finalData) === canonicalJson(current)) {
      return {
        prepared: {
          finalData,
          canViewCurrent: true,
          scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id },
          apply: async () => {},
          audit: async () => {},
        },
      };
    }
    return { result: rejected(op, "VALIDATION_FAILED", "Textbook assignments cannot be edited offline. Remove the assignment and assign it again.") };
  }
  if (data.assignedBy !== undefined && data.assignedBy !== null && data.assignedBy !== ctx.actor.id) {
    return { result: rejected(op, "PERMISSION_DENIED", "Textbooks can only be assigned in your own name.") };
  }
  if (
    !canAssignTextbook(
      ctx.actor,
      ctx.scope.assignments,
      { gradeId: learner.grade_id, streamId: learner.stream_id },
      subjectId ?? "",
    )
  ) {
    return { result: rejected(op, "PERMISSION_DENIED", "You are not assigned to this learner or subject and cannot share this textbook with them.") };
  }
  return {
    prepared: {
      finalData,
      canViewCurrent: false,
      scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id },
      apply: async (applyTx) => {
        await applyTx.query(
          `insert into learner_textbook_assignments
             (id, learner_id, assignment_group_id, title, author, subject_id, due_date, notes, assigned_by)
           values ($1, $2, $3, $4, $5, $6, $7::date, $8, $9)`,
          [assignmentId, learnerId, finalData.assignmentGroupId, title, author, subjectId, dueDate, notes, ctx.actor.id],
        );
      },
      audit: async (auditTx) => {
        await auditSchool(auditTx, ctx, "textbook_assignment_created", "textbook_assignment", assignmentId, `Textbook assigned via native sync (device ${ctx.deviceId}).`);
      },
    },
  };
}

async function prepareNotification(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [notificationId] = keyParts;
  if (op.kind === "delete") {
    if (!isTrueSuper(ctx.actor)) {
      return { result: rejected(op, "PERMISSION_DENIED", "Only the Super Admin can remove a school notification or newsletter.") };
    }
    const recipientSnapshots = current
      ? await snapshotSyncRows(tx, true, "notification_recipients", "notification_id = $1", [notificationId])
      : [];
    return {
      prepared: {
        finalData: null,
        canViewCurrent: true,
        extraCapture: async (captureTx) => {
          await captureSnapshottedRows(captureTx, true, "notification_recipients", recipientSnapshots, captureContext(ctx, op));
        },
        apply: async (applyTx) => {
          await applyTx.query("delete from notification_recipients where notification_id = $1", [notificationId]);
          await applyTx.query("delete from notifications where id = $1", [notificationId]);
        },
        audit: async (auditTx) => {
          await auditSchool(auditTx, ctx, "notification_deleted", "notification", notificationId, `Notification removed via native sync (device ${ctx.deviceId}).`);
        },
      },
    };
  }
  const invalid = validateDataFields(op, new Set(["toRole", "toUser", "createdAt", "scopeLabel"]));
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const data = op.data ?? {};
  if (data.fromUser !== ctx.actor.id) {
    return { result: rejected(op, "PERMISSION_DENIED", "Messages can only be sent in your own name.") };
  }
  const kind = String(data.kind ?? "");
  const title = trimmed(data.title);
  const body = trimmed(data.body);
  const bodyLimit = kind === "newsletter" ? 8000 : 4000;
  if (!["notification", "newsletter", "parent_message"].includes(kind) || !title || title.length > 120 || !body || body.length > bodyLimit) {
    return { result: rejected(op, "VALIDATION_FAILED", "Enter a title and message within the size limits.") };
  }
  if (current) {
    const identical =
      current.fromUser === ctx.actor.id &&
      current.title === title &&
      current.body === body &&
      current.kind === kind &&
      (current.toRole ?? null) === (typeof data.toRole === "string" ? data.toRole : null) &&
      (current.toUser ?? null) === (typeof data.toUser === "string" ? data.toUser : null);
    if (identical) {
      return { prepared: { finalData: current, canViewCurrent: true, apply: async () => {}, audit: async () => {} } };
    }
    return { result: rejected(op, "VALIDATION_FAILED", "Sent messages cannot be edited. Send a new message instead.") };
  }

  const toUser = typeof data.toUser === "string" && data.toUser ? data.toUser : null;
  const toRole = typeof data.toRole === "string" && data.toRole ? data.toRole : null;
  const clientScopeLabel = trimmed(data.scopeLabel).slice(0, 200);
  let recipientIds: string[] = [];
  let finalToRole: string | null = toRole;
  let scopeLabel = clientScopeLabel;

  if (ctx.actor.role === "parent") {
    if (kind !== "parent_message" || !toUser) {
      return { result: rejected(op, "PERMISSION_DENIED", "Parents can only message a teacher assigned to a linked learner.") };
    }
    const linked = familyLearnerIds(ctx);
    const allowed = linked.length
      ? await tx.query<{ id: string; full_name: string; role: string }>(
          `select distinct u.id, u.full_name, u.role from users u
             join assignments a on a.user_id = u.id
               and a.kind in ('class_teacher', 'subject_teacher', 'hod', 'dos')
             join learners l on l.id = any($2::text[]) and l.status = 'active'
               and (a.grade_id is null or a.grade_id = l.grade_id)
               and (a.stream_id is null or a.stream_id = l.stream_id)
            where u.id = $1 and u.active = true and u.role in ('teacher', 'admin', 'super_admin')`,
          [toUser, linked],
        )
      : [];
    if (!allowed[0]) {
      return { result: rejected(op, "PERMISSION_DENIED", "That teacher is not assigned to a learner linked to your parent account.") };
    }
    recipientIds = [toUser];
    finalToRole = "teacher";
    scopeLabel = scopeLabel || `Direct · ${allowed[0].full_name}`;
  } else if (["teacher", "admin", "super_admin"].includes(ctx.actor.role)) {
    if (kind === "parent_message") {
      return { result: rejected(op, "VALIDATION_FAILED", "Staff messages use the notification kind.") };
    }
    if (toUser) {
      if (kind === "newsletter") {
        return { result: rejected(op, "VALIDATION_FAILED", "Newsletters are sent to parents as a group, not one person.") };
      }
      const targets = await tx.query<{ id: string; full_name: string; role: string }>(
        "select id, full_name, role from users where id = $1 and active = true",
        [toUser],
      );
      const target = targets[0];
      if (!target) return { result: rejected(op, "UNKNOWN_REFERENCE", "The selected recipient is no longer active.") };
      if (!isTrueSuper(ctx.actor) && target.role === "student") {
        return { result: rejected(op, "PERMISSION_DENIED", "Only the Super Admin can directly message a student account.") };
      }
      if (ctx.actor.role === "teacher" && !["teacher", "admin", "super_admin", "parent"].includes(target.role)) {
        return { result: rejected(op, "PERMISSION_DENIED", "That account is outside your notification audience.") };
      }
      if (ctx.actor.role === "teacher" && target.role === "parent") {
        const relation = await tx.query<{ id: string }>(
          `select u.id from users u where u.id = $1 and u.role = 'parent' and (
             exists (select 1 from parent_links pl join learners l on l.id = pl.learner_id
                       join assignments a on a.user_id = $2
                      where pl.parent_user_id = u.id and l.status = 'active'
                        and a.kind in ('class_teacher', 'subject_teacher', 'hod', 'dos')
                        and (a.grade_id is null or a.grade_id = l.grade_id)
                        and (a.stream_id is null or a.stream_id = l.stream_id))
             or exists (select 1 from learners l join assignments a on a.user_id = $2
                         where l.id = u.learner_id and l.status = 'active'
                           and a.kind in ('class_teacher', 'subject_teacher', 'hod', 'dos')
                           and (a.grade_id is null or a.grade_id = l.grade_id)
                           and (a.stream_id is null or a.stream_id = l.stream_id)))`,
          [target.id, ctx.actor.id],
        );
        if (!relation[0]) {
          return { result: rejected(op, "PERMISSION_DENIED", "You may only contact a parent whose learner is in a class assigned to you.") };
        }
      }
      recipientIds = [target.id];
      finalToRole = target.role;
      scopeLabel = `Direct · ${target.full_name}`;
    } else if (toRole === "staff" && kind === "notification") {
      const rows = await tx.query<{ id: string }>(
        "select id from users where active = true and role in ('teacher', 'admin', 'super_admin') order by full_name",
      );
      recipientIds = rows.map((row) => row.id);
      scopeLabel = "All teachers and admins";
    } else if (toRole === "parent" && kind === "notification") {
      if (!isAdmin(ctx.actor.role)) {
        return { result: rejected(op, "PERMISSION_DENIED", "Only an administrator can send a notice to all parents. Class-parent notices are sent online for now.") };
      }
      if (clientScopeLabel && clientScopeLabel !== "All parents") {
        return { result: rejected(op, "VALIDATION_FAILED", "Class-parent notices cannot be composed offline yet. Send this online so the class is recorded exactly.") };
      }
      const rows = await tx.query<{ id: string }>(
        "select id from users where active = true and role = 'parent' order by full_name",
      );
      recipientIds = rows.map((row) => row.id);
      scopeLabel = "All parents";
    } else if (toRole === "family" && kind === "newsletter") {
      if (!isAdmin(ctx.actor.role)) {
        return { result: rejected(op, "PERMISSION_DENIED", "Only an administrator can publish a newsletter to all parents. Class newsletters are sent online for now.") };
      }
      if (clientScopeLabel && clientScopeLabel !== "All parents and students") {
        return { result: rejected(op, "VALIDATION_FAILED", "Class newsletters cannot be composed offline yet. Send this online so the class is recorded exactly.") };
      }
      const rows = await tx.query<{ id: string }>(
        `select u.id from users u where u.active = true
           and (u.role = 'parent' or (u.role = 'student' and exists (
             select 1 from learners l where l.id = u.learner_id and l.status = 'active')))
          order by u.role, u.full_name`,
      );
      recipientIds = rows.map((row) => row.id);
      scopeLabel = "All parents and students";
    } else if (["teacher", "admin", "super_admin"].includes(toRole ?? "") && kind === "notification") {
      const rows = await tx.query<{ id: string }>(
        "select id from users where active = true and role = $1 order by full_name",
        [toRole],
      );
      recipientIds = rows.map((row) => row.id);
      scopeLabel = scopeLabel || `All ${toRole}s`;
    } else {
      return { result: rejected(op, "VALIDATION_FAILED", "Choose a direct recipient or a supported audience. Class-targeted messages are sent online for now.") };
    }
  } else {
    return { result: rejected(op, "PERMISSION_DENIED", "You cannot send school messages from this account.") };
  }

  recipientIds = [...new Set(recipientIds)];
  if (!recipientIds.length) {
    return { result: rejected(op, "UNKNOWN_REFERENCE", "There are no active recipients for this message.") };
  }
  const finalData = {
    id: notificationId,
    fromUser: ctx.actor.id,
    toRole: finalToRole,
    toUser,
    title,
    body,
    kind,
    scopeLabel: scopeLabel || "Direct message",
    createdAt: new Date(ctx.nowMs).toISOString(),
  };
  return {
    prepared: {
      finalData,
      canViewCurrent: false,
      extraCapture: async (captureTx) => {
        await captureRowsAfterWrite(
          captureTx,
          true,
          "notification_recipients",
          recipientIds.map((userId) => [notificationId, userId]),
          captureContext(ctx, op),
          { deleteIfMissing: false },
        );
      },
      apply: async (applyTx) => {
        await applyTx.query(
          `insert into notifications (id, from_user, to_role, to_user, title, body, kind, scope_label)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [notificationId, ctx.actor.id, finalToRole, toUser, title, body, kind, finalData.scopeLabel],
        );
        await applyTx.query(
          `insert into notification_recipients (notification_id, user_id)
           select $1, u.id from users u where u.id = any($2::text[]) and u.active = true
           on conflict (notification_id, user_id) do nothing`,
          [notificationId, recipientIds],
        );
      },
      audit: async (auditTx) => {
        await auditSchool(auditTx, ctx, "notification_sent", "notification", notificationId, `${kind} sent via native sync to ${recipientIds.length} recipient(s) (device ${ctx.deviceId}).`);
      },
    },
  };
}

async function prepareNotificationRecipient(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [notificationId, userId] = keyParts;
  if (op.kind === "delete") {
    return { result: rejected(op, "VALIDATION_FAILED", "Message recipients cannot be removed from a device.") };
  }
  if (userId !== ctx.actor.id) {
    return { result: rejected(op, "PERMISSION_DENIED", "You can only mark your own messages as read.") };
  }
  if (!current) {
    return { result: rejected(op, "PERMISSION_DENIED", "This message is not addressed to your account.") };
  }
  const invalid = validateDataFields(op, new Set(["readAt"]));
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const data = op.data ?? {};
  let requested: string | null = null;
  if (typeof data.readAt === "string" && data.readAt) {
    const parsed = new Date(data.readAt);
    if (Number.isNaN(parsed.getTime())) {
      return { result: rejected(op, "VALIDATION_FAILED", "Read time must be a valid timestamp.") };
    }
    requested = new Date(Math.min(parsed.getTime(), ctx.nowMs)).toISOString();
  } else if (data.readAt === undefined) {
    requested = new Date(ctx.nowMs).toISOString();
  }
  const existing = typeof current.readAt === "string" ? current.readAt : null;
  // Read state is monotonic: once read, a device can never unread it,
  // and the earliest read time wins.
  const readAt =
    existing && requested
      ? new Date(Math.min(new Date(existing).getTime(), new Date(requested).getTime())).toISOString()
      : (existing ?? requested);
  void tx;
  return {
    prepared: {
      finalData: { notificationId, userId, readAt },
      canViewCurrent: true,
      apply: async (applyTx) => {
        await applyTx.query(
          "update notification_recipients set read_at = $1::timestamptz where notification_id = $2 and user_id = $3",
          [readAt, notificationId, userId],
        );
      },
      audit: async () => {},
    },
  };
}

async function prepareMeetingRequest(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [requestId] = keyParts;
  if (op.kind === "delete") {
    return { result: rejected(op, "VALIDATION_FAILED", "Meeting requests cannot be deleted from a device.") };
  }
  const invalid = validateDataFields(op, new Set(["preferredDate", "status", "staffResponse", "createdAt"]));
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const data = op.data ?? {};

  if (!current) {
    if (ctx.actor.role !== "parent") {
      return { result: rejected(op, "PERMISSION_DENIED", "Meeting requests are for parent accounts.") };
    }
    if (data.parentUserId !== ctx.actor.id) {
      return { result: rejected(op, "PERMISSION_DENIED", "Meeting requests can only be made in your own name.") };
    }
    const learnerId = String(data.learnerId ?? "");
    if (!familyLearnerIds(ctx).includes(learnerId)) {
      return { result: rejected(op, "PERMISSION_DENIED", "You can request a meeting only for a linked child.") };
    }
    const learner = await learnerScopeRow(tx, learnerId);
    if (!learner || learner.status !== "active") {
      return { result: rejected(op, "UNKNOWN_REFERENCE", "Choose an active linked learner.") };
    }
    const topic = trimmed(data.topic);
    if (!topic || topic.length > 300) {
      return { result: rejected(op, "VALIDATION_FAILED", "Choose a brief topic under 300 characters.") };
    }
    if (!["phone", "email", "in_person"].includes(String(data.preferredMethod))) {
      return { result: rejected(op, "VALIDATION_FAILED", "Choose a preferred meeting method.") };
    }
    const preferredDate = typeof data.preferredDate === "string" && data.preferredDate ? data.preferredDate : null;
    if (preferredDate && !isValidDate(preferredDate)) {
      return { result: rejected(op, "VALIDATION_FAILED", "Choose a valid preferred date.") };
    }
    if ((data.status !== undefined && data.status !== "pending") || trimmed(data.staffResponse)) {
      return { result: rejected(op, "PERMISSION_DENIED", "New meeting requests start as pending without a staff response.") };
    }
    const finalData = {
      id: requestId,
      learnerId,
      parentUserId: ctx.actor.id,
      topic,
      preferredMethod: data.preferredMethod as string,
      preferredDate,
      status: "pending",
      staffResponse: "",
      createdAt: new Date(ctx.nowMs).toISOString(),
    };
    return {
      prepared: {
        finalData,
        canViewCurrent: false,
        scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id },
        apply: async (applyTx) => {
          await applyTx.query(
            `insert into parent_meeting_requests (id, learner_id, parent_user_id, topic, preferred_method, preferred_date)
             values ($1, $2, $3, $4, $5, $6::date)`,
            [requestId, learnerId, ctx.actor.id, topic, data.preferredMethod, preferredDate],
          );
        },
        audit: async (auditTx) => {
          await auditSchool(auditTx, ctx, "meeting_requested", "learner", learnerId, `Parent requested a school conversation via native sync (device ${ctx.deviceId}).`);
        },
      },
    };
  }

  const learner = await learnerScopeRow(tx, String(current.learnerId));
  if (!learner) return { result: rejected(op, "UNKNOWN_REFERENCE", "Learner not found.") };
  const canViewCurrent =
    isAdmin(ctx.actor.role) ||
    current.parentUserId === ctx.actor.id ||
    (ctx.actor.role === "teacher" && canAccessStream(ctx.actor, ctx.scope.assignments, learner.stream_id, undefined, true));
  const staffResponder =
    isAdmin(ctx.actor.role) ||
    (ctx.actor.role === "teacher" && canAccessStream(ctx.actor, ctx.scope.assignments, learner.stream_id, undefined, true));
  if (!staffResponder) {
    return { result: rejected(op, "PERMISSION_DENIED", "Only an administrator or the assigned class teacher can respond.") };
  }
  for (const field of ["learnerId", "parentUserId", "topic", "preferredMethod", "preferredDate"] as const) {
    if ((data[field] ?? null) !== (current[field] ?? null)) {
      return { result: rejected(op, "VALIDATION_FAILED", "A meeting request's learner, parent and topic cannot change. Only the staff response can be updated.") };
    }
  }
  const status = String(data.status ?? current.status);
  const staffResponse = trimmed(data.staffResponse ?? current.staffResponse);
  if (!["accepted", "declined", "follow_up"].includes(status) || staffResponse.length > 800) {
    return { result: rejected(op, "VALIDATION_FAILED", "Choose an accepted, declined or follow-up response under 800 characters.") };
  }
  const finalData = { ...current, status, staffResponse };
  return {
    prepared: {
      finalData,
      canViewCurrent,
      scopeOverride: { learnerId: String(current.learnerId), gradeId: learner.grade_id, streamId: learner.stream_id },
      apply: async (applyTx) => {
        await applyTx.query(
          "update parent_meeting_requests set status = $1, staff_response = $2, handled_by = $3, updated_at = now() where id = $4",
          [status, staffResponse, ctx.actor.id, requestId],
        );
      },
      audit: async (auditTx) => {
        await auditSchool(auditTx, ctx, "meeting_request_handled", "meeting_request", requestId, `Request status: ${status} (native sync, device ${ctx.deviceId}).`);
      },
    },
  };
}

async function prepareQrFeedback(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [feedbackId] = keyParts;
  if (op.kind === "delete" || !current) {
    return {
      result: rejected(
        op,
        "ENTITY_NOT_SYNCABLE",
        "Parent feedback is submitted through the QR report link online; devices can only reply or update its status.",
      ),
    };
  }
  if (!["teacher", "admin", "super_admin"].includes(ctx.actor.role)) {
    return { result: rejected(op, "PERMISSION_DENIED", "Only assigned staff can update parent feedback.") };
  }
  const invalid = validateDataFields(op, new Set<string>());
  if (invalid) return { result: rejected(op, "VALIDATION_FAILED", invalid) };
  const data = op.data ?? {};
  const learner = await learnerScopeRow(tx, String(current.learnerId));
  if (!learner) return { result: rejected(op, "UNKNOWN_REFERENCE", "Learner not found.") };
  const namedIds = Array.isArray(current.teacherUserIds) ? current.teacherUserIds.map(String) : [];
  let permitted =
    ctx.actor.role === "super_admin" ||
    namedIds.includes(ctx.actor.id) ||
    current.teacherUserId === ctx.actor.id;
  if (!permitted && ctx.actor.role === "admin") {
    permitted = current.recipientScope === "admin" || current.recipientScope === "class_teacher";
  }
  if (!permitted && ctx.actor.role === "teacher" && current.recipientScope === "class_teacher") {
    permitted = ctx.scope.assignments.some(
      (assignment) => assignment.kind === "class_teacher" && assignment.streamId === learner.stream_id,
    );
  }
  if (!permitted) {
    return { result: rejected(op, "PERMISSION_DENIED", "This parent message is not assigned to your account.") };
  }
  // Routing and the parent's message are immutable from a device; only
  // the staff reply and inbox status may change. `parent_email` is not
  // in the sync payload, so an offline reply is recorded here and the
  // parent email is not sent from push (the web reply flow sends it).
  const reply = trimmed(data.staffReply);
  const replyChanged = reply !== trimmed(current.staffReply);
  let status = String(data.status ?? current.status);
  if (replyChanged) {
    if (reply.length < 2 || reply.length > 1200) {
      return { result: rejected(op, "VALIDATION_FAILED", "Enter a brief reply (2–1,200 characters).") };
    }
    status = "replied";
  } else if (status !== current.status) {
    try {
      status = nextQrFeedbackStatus(String(current.status), status);
    } catch {
      return { result: rejected(op, "VALIDATION_FAILED", "That status transition is not allowed. Refresh the inbox and try again.") };
    }
  }
  const finalData = { ...current, status, staffReply: replyChanged ? reply : String(current.staffReply ?? "") };
  return {
    prepared: {
      finalData,
      canViewCurrent: true,
      scopeOverride: { learnerId: String(current.learnerId), gradeId: learner.grade_id, streamId: learner.stream_id },
      apply: async (applyTx) => {
        await applyTx.query(
          replyChanged
            ? "update qr_parent_feedback set staff_reply = $1, status = $2, replied_at = now() where id = $3"
            : "update qr_parent_feedback set staff_reply = $1, status = $2 where id = $3",
          [finalData.staffReply, status, feedbackId],
        );
      },
      audit: async (auditTx) => {
        await auditSchool(
          auditTx,
          ctx,
          replyChanged ? "parent_feedback_replied" : "parent_feedback_status",
          "qr_parent_feedback",
          feedbackId,
          `Parent feedback ${replyChanged ? "replied to" : `marked ${status}`} via native sync (device ${ctx.deviceId}).`,
        );
      },
    },
  };
}

async function prepareDocument(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  keyParts: string[],
  current: Record<string, unknown> | null,
): Promise<PrepareOutcome> {
  const [documentId] = keyParts;
  if (op.kind !== "delete") {
    return {
      result: rejected(
        op,
        "ENTITY_NOT_SYNCABLE",
        "Documents are uploaded through the document endpoint so the file content is stored and checked; metadata alone cannot be pushed.",
      ),
    };
  }
  if (!current) {
    return { prepared: { finalData: null, canViewCurrent: false, apply: async () => {}, audit: async () => {} } };
  }
  const learnerId = typeof current.learnerId === "string" ? current.learnerId : null;
  const learner = learnerId ? await learnerScopeRow(tx, learnerId) : null;
  const canViewCurrent =
    current.uploadedBy === ctx.actor.id ||
    current.visibility === "school" ||
    (current.visibility === "staff" && ["teacher", "admin", "super_admin"].includes(ctx.actor.role)) ||
    (current.visibility === "learner" &&
      (isAdmin(ctx.actor.role) ||
        (ctx.actor.role === "teacher" && learner !== null && canAccessStream(ctx.actor, ctx.scope.assignments, learner.stream_id, undefined, true)) ||
        (learnerId !== null && familyLearnerIds(ctx).includes(learnerId))));
  if (current.uploadedBy !== ctx.actor.id && !isAdmin(ctx.actor.role)) {
    return { result: rejected(op, "PERMISSION_DENIED", "Only the uploader or an administrator can remove this document.") };
  }
  return {
    prepared: {
      finalData: null,
      canViewCurrent,
      ...(learner && learnerId
        ? { scopeOverride: { learnerId, gradeId: learner.grade_id, streamId: learner.stream_id } }
        : {}),
      apply: async (applyTx) => {
        await applyTx.query("delete from school_document_contents where document_id = $1", [documentId]);
        await applyTx.query("delete from school_documents where id = $1", [documentId]);
      },
      audit: async (auditTx) => {
        await auditSchool(auditTx, ctx, "document_deleted", "document", documentId, `Document removed via native sync (device ${ctx.deviceId}).`);
      },
    },
  };
}


/**
 * Admission-number clash and possible-duplicate checks for learner writes.
 * These are conflicts (explicit resolution), never silent renumbering.
 */
async function learnerIdentityConflict(
  tx: Sql,
  op: PushOperation,
  finalData: Record<string, unknown>,
  current: Record<string, unknown> | null,
): Promise<PushOpResult | null> {
  const admissionNumber = finalData.admissionNumber as string | null;
  if (admissionNumber) {
    const clash = await tx.query<{ id: string }>(
      "select id from learners where upper(admission_number) = $1 and id <> $2",
      [admissionNumber, finalData.id],
    );
    if (clash[0]) {
      const suggestion = await freshAdmissionNumber(tx);
      return {
        ...conflict(
          op,
          "ADMISSION_NUMBER_TAKEN",
          "Admission number already used by another learner.",
          {
            version: 0,
            hash: null,
            data: null,
          },
          false,
        ),
        assigned: { admissionNumberSuggestion: suggestion },
      };
    }
  }
  if (!current && !op.confirmNotDuplicate) {
    const duplicates = await tx.query<{ id: string }>(
      `select id from learners
        where upper(full_name) = $1 and grade_id = $2 and stream_id = $3
          and gender = $4 and status = 'active' and id <> $5`,
      [finalData.fullName, finalData.gradeId, finalData.streamId, finalData.gender, finalData.id],
    );
    if (duplicates[0]) {
      const existing = await readSyncRow(tx, "learners", [duplicates[0].id]);
      return conflict(
        op,
        "POSSIBLE_DUPLICATE_LEARNER",
        "A learner with this name already exists in this class. Confirm this is a different learner to continue.",
        { version: 0, hash: existing ? nativeSyncRowHash("learners", existing) : null, data: existing },
        true,
      );
    }
  }
  return null;
}

async function baseSnapshot(
  tx: Sql,
  entity: string,
  key: string,
  baseVersion: number,
): Promise<Record<string, unknown> | null> {
  if (baseVersion < 1) return null;
  const rows = await tx.query<{ payload: Record<string, unknown> | null }>(
    `select payload from native_sync_change_log
      where entity_type = $1 and entity_key = $2 and row_version = $3
        and operation = 'upsert'
      order by seq desc limit 1`,
    [entity, key, baseVersion],
  );
  return rows[0]?.payload ?? null;
}

/**
 * Field-merge for the two policies that allow it. Returns merged final data
 * or null when merging is not provably safe (caller then conflicts).
 * Marks never merge.
 */
async function tryFieldMerge(
  tx: Sql,
  op: PushOperation,
  finalData: Record<string, unknown>,
  current: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (op.entity === "notification_recipients") {
    // Read state is monotonic: earliest non-null readAt wins, and a
    // stale device can never unread a message.
    const readTimes = [current.readAt, finalData.readAt]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .map((value) => new Date(value).getTime())
      .filter((value) => !Number.isNaN(value));
    const merged = {
      ...current,
      readAt: readTimes.length ? new Date(Math.min(...readTimes)).toISOString() : null,
    };
    return canonicalRowData(op.entity, merged);
  }
  if (
    op.entity !== "daily_attendance" &&
    op.entity !== "learners" &&
    op.entity !== "term_notes" &&
    op.entity !== "subject_remarks"
  ) {
    return null;
  }
  const base = await baseSnapshot(tx, op.entity, op.key, op.baseVersion);
  if (!base) return null;
  const fields = Object.keys(current);
  const clientChanged = fields.filter(
    (field) => canonicalJson(finalData[field] ?? null) !== canonicalJson(base[field] ?? null),
  );
  const serverChanged = new Set(
    fields.filter(
      (field) => canonicalJson(current[field] ?? null) !== canonicalJson(base[field] ?? null),
    ),
  );
  if (op.entity === "daily_attendance") {
    // Present vs absent is a safeguarding fact: only the note may merge.
    if (!clientChanged.every((field) => field === "note")) return null;
  } else if (op.entity === "learners") {
    // Learner identity never merges: an identity change that disagrees with
    // the server is an explicit conflict.
    for (const field of LEARNER_IDENTITY_FIELDS) {
      if (
        canonicalJson(finalData[field] ?? null) !== canonicalJson(current[field] ?? null) &&
        canonicalJson(finalData[field] ?? null) !== canonicalJson(base[field] ?? null)
      ) {
        return null;
      }
    }
  }
  for (const field of clientChanged) {
    if (
      serverChanged.has(field) &&
      canonicalJson(finalData[field] ?? null) !== canonicalJson(current[field] ?? null)
    ) {
      return null;
    }
  }
  const merged = { ...current };
  for (const field of clientChanged) merged[field] = finalData[field];
  return canonicalRowData(op.entity, merged);
}

async function applyOperation(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
): Promise<PushOpResult> {
  const hash = payloadHash(op);
  const ledgerRows = await tx.query<{
    actor_id: string;
    payload_hash: string;
    status: string;
    response: PushOpResult | null;
  }>(
    `select actor_id, payload_hash, status, response
       from local_first_operation_ledger
      where school_id = 1 and operation_id = $1 for update`,
    [op.operationId],
  );
  const existingLedger = ledgerRows[0];
  if (existingLedger) {
    if (existingLedger.actor_id !== ctx.actor.id || existingLedger.payload_hash !== hash) {
      // No stored response is leaked to a different actor/payload.
      return rejected(
        op,
        "IDEMPOTENCY_KEY_REUSE",
        "This operation id was already used for a different change.",
      );
    }
    if (existingLedger.status === "processing" || !existingLedger.response) {
      return {
        operationId: op.operationId,
        status: "deferred",
        entity: op.entity,
        key: op.key,
        code: "SERVER_BUSY",
        message: "This change is still being processed. Please sync again.",
        retryable: true,
      };
    }
    const stored = existingLedger.response;
    return { ...stored, status: "duplicate", originalStatus: stored.status };
  }

  // Dependencies: same-batch results first, then the ledger. Deferred
  // operations are not claimed, so the identical retry re-evaluates.
  for (const depId of op.dependsOn) {
    const batchDep = ctx.batchResults.get(depId);
    if (batchDep) {
      const depApplied =
        batchDep.status === "applied" ||
        (batchDep.status === "duplicate" && batchDep.originalStatus === "applied");
      if (!depApplied) {
        return {
          operationId: op.operationId,
          status: "deferred",
          entity: op.entity,
          key: op.key,
          code: "DEPENDENCY_FAILED",
          message: "A change this one depends on was not applied yet.",
          retryable: true,
        };
      }
      continue;
    }
    const depRows = await tx.query<{ status: string }>(
      "select status from local_first_operation_ledger where school_id = 1 and operation_id = $1",
      [depId],
    );
    if (depRows[0]?.status !== "acknowledged") {
      return {
        operationId: op.operationId,
        status: "deferred",
        entity: op.entity,
        key: op.key,
        code: "DEPENDENCY_FAILED",
        message: "A change this one depends on was not applied yet.",
        retryable: true,
      };
    }
  }

  await tx.query(
    `insert into local_first_operation_ledger
       (school_id, operation_id, actor_id, entity_type, entity_id, operation_kind,
        payload_hash, status, device_id, expires_at)
     values (1, $1, $2, $3, $4, $5, $6, 'processing', $7,
             now() + ($8 || ' days')::interval)`,
    [
      op.operationId,
      ctx.actor.id,
      op.entity.slice(0, 80),
      op.key.slice(0, 600),
      op.kind,
      hash,
      ctx.deviceId,
      String(LEDGER_RETENTION_DAYS),
    ],
  );

  const result = await evaluateOperation(tx, ctx, op);

  if (result.status === "deferred") {
    await tx.query(
      "delete from local_first_operation_ledger where school_id = 1 and operation_id = $1",
      [op.operationId],
    );
    return result;
  }
  const ledgerStatus =
    result.status === "applied"
      ? "acknowledged"
      : result.status === "conflict"
        ? "conflict"
        : "rejected";
  await tx.query(
    `update local_first_operation_ledger
        set status = $1, response = $2::jsonb, change_seq = $3,
            completed_at = now(), updated_at = now()
      where school_id = 1 and operation_id = $4`,
    [ledgerStatus, JSON.stringify(result), result.seq ?? null, op.operationId],
  );
  return result;
}

async function evaluateOperation(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
): Promise<PushOpResult> {
  if (op.invalidReason) return rejected(op, "VALIDATION_FAILED", op.invalidReason);
  if (NEVER_SYNC_ENTITIES.includes(op.entity)) {
    return rejected(op, "ENTITY_NOT_SYNCABLE", "This record type never syncs to devices.");
  }
  if (!isSyncEntity(op.entity)) {
    return rejected(op, "UNKNOWN_ENTITY", "Unknown record type.");
  }
  const def = getSyncEntity(op.entity);
  if (def.conflictPolicy === "read_only" || def.offlineWritePhase === "never") {
    return rejected(op, "READ_ONLY_OFFLINE_ENTITY", "This record type is read-only on devices.");
  }
  if (!PUSHABLE_ENTITIES.has(op.entity)) {
    return rejected(
      op,
      "ENTITY_NOT_SYNCABLE",
      "This record type cannot be changed from a device yet.",
    );
  }
  const keyParts = parseEntityKey(op.key);
  if (keyParts.length !== def.keyFields.length || keyParts.some((part) => !part)) {
    return rejected(op, "VALIDATION_FAILED", "Invalid record key.");
  }
  if (op.kind === "upsert" && op.data) {
    const keyData: Record<string, unknown> = {};
    for (const keyField of def.keyFields) keyData[keyField] = op.data[keyField];
    let dataKey: string;
    try {
      dataKey = entityKeyFor(op.entity, keyData);
    } catch {
      return rejected(op, "VALIDATION_FAILED", "Record key fields are required.");
    }
    if (dataKey !== op.key) {
      return rejected(op, "VALIDATION_FAILED", "Record key does not match its data.");
    }
  }

  // Serialise concurrent pushes of the same row inside this transaction.
  await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`${op.entity}|${op.key}`]);
  const stateRows = await tx.query<{
    version: number | string;
    row_hash: string | null;
    deleted_at: unknown;
  }>(
    `select version, row_hash, deleted_at from native_sync_row_state
      where entity_type = $1 and entity_key = $2 for update`,
    [op.entity, op.key],
  );
  const rowState = stateRows[0];
  const currentVersion = rowState ? Number(rowState.version) : 0;
  const tombstoned = Boolean(rowState?.deleted_at);
  const current = tombstoned ? null : await readSyncRow(tx, op.entity, keyParts);
  const currentHash = current ? nativeSyncRowHash(op.entity, current) : null;

  let mergedWrite = false;
  const outcome =
    op.entity === "marks"
      ? await prepareMark(tx, ctx, op, keyParts, current)
      : op.entity === "daily_attendance"
        ? await prepareAttendance(tx, ctx, op, keyParts, current)
        : op.entity === "guardian_contacts"
          ? await prepareGuardianContact(tx, ctx, op, keyParts, current)
          : op.entity === "term_notes"
            ? await prepareTermNote(tx, ctx, op, keyParts, current)
            : op.entity === "subject_remarks"
              ? await prepareSubjectRemark(tx, ctx, op, keyParts, current)
          : op.entity === "homework_tasks"
            ? await prepareHomeworkTask(tx, ctx, op, keyParts, current)
            : op.entity === "homework_progress"
              ? await prepareHomeworkProgress(tx, ctx, op, keyParts, current)
              : op.entity === "school_events"
                ? await prepareSchoolEvent(tx, ctx, op, keyParts, current)
                : op.entity === "textbook_assignments"
                  ? await prepareTextbookAssignment(tx, ctx, op, keyParts, current)
                  : op.entity === "notifications"
                    ? await prepareNotification(tx, ctx, op, keyParts, current)
                    : op.entity === "notification_recipients"
                      ? await prepareNotificationRecipient(tx, ctx, op, keyParts, current)
                      : op.entity === "parent_meeting_requests"
                        ? await prepareMeetingRequest(tx, ctx, op, keyParts, current)
                        : op.entity === "qr_parent_feedback"
                          ? await prepareQrFeedback(tx, ctx, op, keyParts, current)
                          : op.entity === "documents"
                            ? await prepareDocument(tx, ctx, op, keyParts, current)
                            : await prepareLearner(tx, ctx, op, keyParts, current);
  if ("result" in outcome) return outcome.result;
  const prepared = outcome.prepared;
  let finalData = prepared.finalData;

  // --- Conflict detection: explicit, never last-writer-wins. ---
  if (tombstoned) {
    if (op.kind === "delete") {
      return {
        operationId: op.operationId,
        status: "applied",
        entity: op.entity,
        key: op.key,
        version: currentVersion,
        hash: null,
        data: null,
      };
    }
    if (op.baseVersion !== currentVersion) {
      return conflict(
        op,
        "DELETED_ON_SERVER",
        "This record was deleted on the server. Review before recreating it.",
        { version: currentVersion, hash: null, data: null },
        prepared.canViewCurrent,
      );
    }
    // Base is the tombstone itself: explicit recreation is allowed.
  } else if (!current) {
    if (op.kind === "delete") {
      if (op.baseVersion === 0) {
        return {
          operationId: op.operationId,
          status: "applied",
          entity: op.entity,
          key: op.key,
          version: 0,
          hash: null,
          data: null,
        };
      }
      return conflict(
        op,
        "DELETED_ON_SERVER",
        "This record was deleted on the server.",
        { version: currentVersion, hash: null, data: null },
        prepared.canViewCurrent,
      );
    }
    if (op.baseVersion !== 0) {
      return conflict(
        op,
        "DELETED_ON_SERVER",
        "This record was deleted on the server. Review before recreating it.",
        { version: currentVersion, hash: null, data: null },
        prepared.canViewCurrent,
      );
    }
  } else {
    // Convergent edit: identical final row is an applied no-op (mirrors the
    // web unchanged-mark rule, including when locked).
    if (finalData && nativeSyncRowHash(op.entity, finalData) === currentHash) {
      return {
        operationId: op.operationId,
        status: "applied",
        entity: op.entity,
        key: op.key,
        version: currentVersion,
        hash: currentHash,
        data: current,
      };
    }
    const stale = op.baseVersion !== currentVersion && op.baseHash !== currentHash;
    if (stale) {
      const merged =
        op.kind === "upsert" && finalData
          ? await tryFieldMerge(tx, op, finalData, current)
          : null;
      if (!merged) {
        return conflict(
          op,
          "VERSION_CONFLICT",
          "This record changed on the server since it was downloaded. Review both versions before saving.",
          { version: currentVersion, hash: currentHash, data: current },
          prepared.canViewCurrent,
        );
      }
      finalData = merged;
      if (nativeSyncRowHash(op.entity, finalData) === currentHash) {
        return {
          operationId: op.operationId,
          status: "applied",
          entity: op.entity,
          key: op.key,
          version: currentVersion,
          hash: currentHash,
          data: current,
        };
      }
      // Merged write falls through to the same guard/identity checks, then
      // applies the merged row (generic registry-column update).
      mergedWrite = true;
    }
  }

  const guardResult = prepared.guard?.() ?? null;
  if (guardResult) return guardResult;
  if (op.entity === "learners" && op.kind === "upsert" && finalData) {
    const identityConflict = await learnerIdentityConflict(tx, op, finalData, current);
    if (identityConflict) return identityConflict;
  }
  return applyPrepared(tx, ctx, op, prepared, finalData, current, mergedWrite);
}

async function applyPrepared(
  tx: Sql,
  ctx: PushContext,
  op: PushOperation,
  prepared: PreparedWrite,
  finalData: Record<string, unknown> | null,
  current: Record<string, unknown> | null,
  merged: boolean,
): Promise<PushOpResult> {
  if (merged && finalData) {
    // Generic merged-row write through registry columns (identifiers from
    // the static registry only; values parameterised).
    const def = getSyncEntity(op.entity);
    const assignments: string[] = [];
    const params: unknown[] = [];
    for (const field of def.fields) {
      if (def.keyFields.includes(field.name)) continue;
      params.push(finalData[field.name] ?? null);
      assignments.push(`${field.column} = $${params.length}`);
    }
    const keyParts = parseEntityKey(op.key);
    const keyWhere = def.keyFields
      .map((keyField) => {
        const field = def.fields.find((f) => f.name === keyField)!;
        params.push(keyParts[def.keyFields.indexOf(keyField)]);
        return `${field.column} = $${params.length}${field.type === "date" ? "::date" : ""}`;
      })
      .join(" and ");
    await tx.query(`update ${def.table} set ${assignments.join(", ")} where ${keyWhere}`, params);
  } else {
    await prepared.apply(tx);
  }
  await prepared.audit(tx, current);
  const captureOperation =
    prepared.captureOperation ?? (op.kind === "delete" ? "delete" : "upsert");
  if (captureOperation === "upsert" && !merged) {
    // Capture/return the row as stored (server timestamps, derived
    // fields), never the client's approximation of it.
    const stored = await readSyncRow(tx, op.entity, parseEntityKey(op.key));
    if (!stored) throw new Error(`Push apply for ${op.entity} did not store a row.`);
    finalData = stored;
  }
  const captured = await appendChange(
    tx,
    {
      entity: op.entity,
      operation: captureOperation,
      data:
        captureOperation === "delete" ? (current ?? undefined) : (finalData ?? undefined),
      key: op.key,
      ...(prepared.scopeOverride ? { scope: prepared.scopeOverride } : {}),
      actorId: ctx.actor.id,
      deviceId: ctx.deviceId,
      operationId: op.operationId,
      origin: "native",
    },
    { captureEnabled: true },
  );
  await prepared.extraCapture?.(tx);
  return {
    operationId: op.operationId,
    status: "applied",
    entity: op.entity,
    key: op.key,
    version: captured.version,
    hash: captured.hash ?? null,
    seq: captured.seq,
    data: finalData,
    ...(prepared.assigned ? { assigned: prepared.assigned } : {}),
  };
}

/**
 * Push a batch of offline operations. See the module header for the
 * exactly-once, permission and conflict contract.
 */
export async function nativePush(
  sql: Sql,
  token: string,
  input: unknown,
  options: NativeSyncOptions = {},
) {
  const nowMs = options.nowMs ?? Date.now();
  const { auth, settings, secret } = await requireEnabledDevice(sql, token, options);
  await checkNativeRateLimit(sql, "push", auth.device.id, secret, nowMs);
  const parsed = parsePushInput(input);
  if (
    parsed.protocolVersion !== undefined &&
    parsed.protocolVersion < settings.minProtocolVersion
  ) {
    throw new NativeSyncError(
      "UPGRADE_REQUIRED",
      "Please update the app before syncing.",
      { details: { minProtocolVersion: settings.minProtocolVersion } },
    );
  }
  const state = await loadSyncState(sql);
  if (parsed.epoch !== undefined && parsed.epoch !== state.epoch) {
    await auditDeviceEvent(sql, auth.device.id, auth.actor.id, "rebootstrap_forced", {
      reason: "epoch_changed",
      during: "push",
    });
    throw new NativeSyncError(
      "EPOCH_CHANGED",
      "Offline data must be set up again before syncing. Offline work on this device is kept for review.",
      { details: { epoch: state.epoch } },
    );
  }

  const results = await sql.transaction(async (tx) => {
    // Fresh actor + scope inside the batch transaction: role, privilege,
    // assignment and policy changes since enrolment bite on this push.
    const userRows = await tx.query<ActorUserRow>(
      `select id, email, full_name, role, learner_id, active, session_version,
              priv_settings, priv_staff, priv_import, priv_calendar, is_deputy,
              delegated_responsibilities, must_change_password
         from users where id = $1`,
      [auth.actor.id],
    );
    const actor = actorFromUserRow(userRows[0]);
    if (!actor) throw deviceTokenInvalid();
    const scope = await loadActorScope(tx, actor);
    const ctx: PushContext = {
      actor,
      scope,
      deviceId: auth.device.id,
      nowMs,
      batchResults: new Map(),
    };
    const ordered = sortOperations(parsed.operations);
    for (const op of ordered) {
      await tx.query("savepoint native_push_op");
      try {
        const result = await applyOperation(tx, ctx, op);
        await tx.query("release savepoint native_push_op");
        ctx.batchResults.set(op.operationId, result);
      } catch (error) {
        await tx.query("rollback to savepoint native_push_op");
        await tx.query("release savepoint native_push_op");
        console.error(
          "[native-sync-push] operation failed:",
          error instanceof Error ? error.name : "unknown error",
        );
        ctx.batchResults.set(op.operationId, {
          operationId: op.operationId,
          status: "rejected",
          entity: op.entity,
          key: op.key,
          code: "INTERNAL",
          message: "Something went wrong on the server. Please sync again.",
          retryable: true,
        });
      }
    }
    const counts = { applied: 0, duplicate: 0, conflict: 0, rejected: 0, deferred: 0 };
    for (const result of ctx.batchResults.values()) counts[result.status] += 1;
    await tx.query(
      `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
       values ($1, $2, $3, $4, 'native_sync_push', 'native_device', $5, $6)`,
      [
        newId("aud"),
        ctx.actor.id,
        ctx.actor.fullName,
        ctx.actor.role,
        auth.device.id,
        `Native sync push: ${counts.applied} applied, ${counts.duplicate} duplicate, ${counts.conflict} conflict, ${counts.rejected} rejected, ${counts.deferred} deferred.`,
      ],
    );
    await tx.query("update native_devices set last_sync_at = now(), updated_at = now() where id = $1", [
      auth.device.id,
    ]);
    return { ordered: ctx.batchResults, scope };
  });

  const scope = results.scope;
  const directives: string[] = [];
  if (parsed.dataScopeVersion && parsed.dataScopeVersion !== scope.dataScopeVersion) {
    directives.push("rescope_required");
  }
  if (auth.usedPreviousToken) directives.push("rotate_token");
  if (auth.device.capability_version && auth.device.capability_version !== scope.capabilityVersion) {
    directives.push("capabilities_changed");
  }
  const after = await loadSyncState(sql);
  return {
    epoch: after.epoch,
    // Results in the client's original operation order.
    results: parsed.operations.map((op) => results.ordered.get(op.operationId)!),
    directives,
    dataScopeVersion: scope.dataScopeVersion,
    capabilityVersion: scope.capabilityVersion,
    highWaterSeq: after.highWaterSeq,
  };
}
