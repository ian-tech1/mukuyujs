import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Sql } from "../db.ts";
import { actorFromUserRow, canAccessStream, isPowerful, isTrueSuper, resolveMarkControl, type ActorUserRow, type MarkControlRow } from "../school/actor.ts";
import { normalizeAdmissionNumberSettings } from "../school/admission-number.ts";
import {
  captureSnapshottedRows,
  readSyncRow,
  snapshotSyncRows,
} from "../school/domain/capture.ts";
import {
  can,
  canEditMark,
  canEnterMark,
  canViewMark,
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
 * devices can never write. Conflict policy is explicit, never
 * last-writer-wins: a stale base version conflicts for marks, attendance
 * status and learner identity; only attendance note-only changes and
 * disjoint learner non-identity changes field-merge, and only when the
 * base snapshot is available in the change log to prove disjointness.
 *
 * Pushable entities: marks, daily_attendance, learners, guardian_contacts.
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
  if (op.kind === "upsert") {
    const invalid = validateDataFields(op, new Set(["gradeId", "streamId", "note"]));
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
  if (op.kind === "upsert") {
    for (const [table, id, label] of [
      ["academic_years", String(data.yearId), "academic year"],
      ["terms", String(data.termId), "term"],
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
          yearId: data.yearId as string,
          termId: data.termId as string,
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
  if (op.entity !== "daily_attendance" && op.entity !== "learners") return null;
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
  } else {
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
