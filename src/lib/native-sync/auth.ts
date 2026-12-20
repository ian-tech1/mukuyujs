import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { actorFromUserRow, type ActorUserRow } from "../school/actor.ts";
import {
  ACCOUNT_ESCALATED_LOCK_MS,
  ACCOUNT_FAILURE_LIMIT,
  ACCOUNT_LOCK_MS,
  ACCOUNT_WINDOW_MS,
  IP_LOCK_MS,
  IP_WINDOW_MS,
  LOGIN_LOCKOUT_MESSAGE,
  evaluateLoginLimits,
  isLoginRateLimitEnabled,
  loginAccountKey,
  loginFailureLimit,
  loginIpKey,
  type LoginLimitState,
} from "../school/login-rate-limit.ts";
import { can, isAdmin, type Assignment, type Me, type Role } from "../school/model.ts";
import {
  canActorAccess,
  normalizeRoleAccess,
  type RoleAccessPolicy,
} from "../school/role-access.ts";
import {
  NATIVE_SYNC_PROTOCOL_VERSION,
  NATIVE_SYNC_REGISTRY_VERSION,
  syncEntitiesForRegistryVersion,
  canonicalJson,
  nativeSyncEnvKillSwitch,
} from "../school/sync-registry.ts";
import { NativeSyncError, deviceTokenInvalid, syncDisabled, validationError } from "./errors.ts";
import { MARK_CONTROL_DEFAULT } from "./mark-controls.ts";
import { checkNativeRateLimit } from "./ratelimit.ts";

/**
 * Native sync v2 authentication and device lifecycle (Phase 1, package S3;
 * design §§2.2, 2.4, 2.8).
 *
 * Enrolment happens at online school login: the same scrypt school
 * credentials as the web portal are verified (rate-limited by the shared
 * login limiter before verification), a `native_devices` row is created or
 * rotated for the installation, and a bearer device token is returned once.
 * Only SHA-256 token/installation hashes are stored. Later requests present
 * the device token; the actor is rebuilt from a fresh `users` row through
 * the shared S2 `actor.ts` on every request, never from token-embedded
 * claims, so role/privilege/deputy changes bite on the next sync.
 *
 * Everything is OFF by default: enrolment requires
 * `native_sync_settings.sync_enabled`, plus the per-role enrolment flag
 * (seeded off for teacher/parent/student in migration 0063), both switched
 * on by the super admin in the portal (Settings → Offline sync).
 * `NATIVE_SYNC_ENABLED` is only an incident kill switch: `=false` disables
 * everything regardless of the database settings, while unset/`true` lets
 * the database settings govern. On top of
 * that, `enrolment_test_accounts_only` (migration 0064, default TRUE)
 * restricts enrolment and device sync to explicitly designated test
 * accounts, so acceptance testing can run while real teacher/parent/
 * student/admin accounts stay closed; opening real enrolment is the
 * separate reviewed step of setting it false. With the flags off,
 * capabilities report enrolment closed for every role and login returns
 * `SYNC_DISABLED` without verifying a password. This package is the
 * profile/scope handshake only: no school data endpoints exist here.
 *
 * Cookie sessions are not accepted on native data routes and device tokens
 * are not accepted by web functions; the two session systems stay
 * independent. The single exception is `POST /auth/enroll-session`: a valid
 * portal cookie session may enrol this installation (no password re-entry,
 * e.g. auto-init right after portal login in the app WebView) and receives
 * exactly the same device token/grant as password enrolment. Every other
 * native route still requires the device bearer token.
 */

export const NATIVE_TOKEN_ROTATION_GRACE_MS = 10 * 60 * 1000;
const STAFF_TOKEN_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
const FAMILY_TOKEN_IDLE_MS = 45 * 24 * 60 * 60 * 1000;
const TOKEN_ABSOLUTE_MS = 180 * 24 * 60 * 60 * 1000;
const ROTATE_DIRECTIVE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export type NativeSyncEnv = Record<string, string | undefined>;

export interface NativeSyncOptions {
  env?: NativeSyncEnv;
  /** Injectable clock for tests; production callers omit it (server time). */
  nowMs?: number;
  /** Client IP for the shared login limiter (route adapter extracts it). */
  ip?: string;
}

function nowOf(options: NativeSyncOptions): number {
  return options.nowMs ?? Date.now();
}

function envOf(options: NativeSyncOptions): NativeSyncEnv {
  return options.env ?? process.env;
}

/**
 * Domain-separated signing/HMAC secret derived from `SESSION_SECRET` (no new
 * secret to manage; rotating it invalidates grants at next renewal and
 * resets hashed rate-limit buckets, both documented). Mirrors the web
 * session secret fallback for local preview only.
 */
function sessionSecret(env: NativeSyncEnv): string {
  const secret =
    env.SESSION_SECRET ??
    (env.NODE_ENV === "production" ? "" : "mukuyu-local-preview-only-session-secret");
  if (!secret) {
    throw new NativeSyncError(
      "INTERNAL",
      "Native sync is not configured on the server. Please contact the school office.",
    );
  }
  return secret;
}

export function nativeSyncSecret(env: NativeSyncEnv = process.env): string {
  return createHmac("sha256", sessionSecret(env)).update("native-sync-v2").digest("hex");
}

export interface NativeSyncSettings {
  /** Effective switch: database on and env kill switch not set. */
  syncEnabled: boolean;
  /** Raw `native_sync_settings.sync_enabled` value (false if row absent). */
  dbSyncEnabled: boolean;
  /** True only when `NATIVE_SYNC_ENABLED=false` forces sync off. */
  envKillSwitch: boolean;
  /** Raw per-role flags from `native_sync_settings`. */
  enrolmentFlags: Record<Role, boolean>;
  /** Effective enrolment per role (sync switch AND role flag). */
  enrolment: Record<Role, boolean>;
  /**
   * Acceptance gate (0064): while true, only designated test accounts may
   * enrol/sync, regardless of the per-role flags above.
   */
  enrolmentTestAccountsOnly: boolean;
  offlineWindowStaffDays: number;
  offlineWindowFamilyDays: number;
  minProtocolVersion: number;
  minAppVersionCode: number;
  changeLogRetentionDays: number;
}

const CLOSED_SETTINGS: Omit<
  NativeSyncSettings,
  "syncEnabled" | "dbSyncEnabled" | "envKillSwitch" | "enrolment"
> = {
  // Fail closed: a missing settings table/row/column (pre-0064 database)
  // means test-accounts-only, never open enrolment.
  enrolmentTestAccountsOnly: true,
  enrolmentFlags: {
    super_admin: false,
    admin: false,
    teacher: false,
    parent: false,
    student: false,
  },
  offlineWindowStaffDays: 30,
  offlineWindowFamilyDays: 14,
  minProtocolVersion: 1,
  minAppVersionCode: 0,
  changeLogRetentionDays: 180,
};

/**
 * Load singleton settings, failing closed (everything off) when the S1
 * tables do not exist yet or no settings row is seeded, so this package is
 * safe before/after the schema package and never opens enrolment by
 * accident.
 */
export async function loadNativeSyncSettings(
  sql: Sql,
  env: NativeSyncEnv = process.env,
): Promise<NativeSyncSettings> {
  const envKillSwitch = nativeSyncEnvKillSwitch(env);
  let base = CLOSED_SETTINGS;
  let dbEnabled = false;
  try {
    const rows = await sql.query<{
      sync_enabled: boolean;
      enrolment_super_admin: boolean;
      enrolment_admin: boolean;
      enrolment_teacher: boolean;
      enrolment_parent: boolean;
      enrolment_student: boolean;
      enrolment_test_accounts_only: boolean;
      offline_window_staff_days: number;
      offline_window_family_days: number;
      min_protocol_version: number;
      min_app_version_code: number;
      change_log_retention_days: number;
    }>(
      `select sync_enabled, enrolment_super_admin, enrolment_admin,
              enrolment_teacher, enrolment_parent, enrolment_student,
              enrolment_test_accounts_only,
              offline_window_staff_days, offline_window_family_days,
              min_protocol_version, min_app_version_code,
              change_log_retention_days
         from native_sync_settings where id = 1`,
    );
    const row = rows[0];
    if (row) {
      dbEnabled = row.sync_enabled === true;
      base = {
        enrolmentFlags: {
          super_admin: row.enrolment_super_admin === true,
          admin: row.enrolment_admin === true,
          teacher: row.enrolment_teacher === true,
          parent: row.enrolment_parent === true,
          student: row.enrolment_student === true,
        },
        // Anything other than an explicit false keeps the gate on.
        enrolmentTestAccountsOnly: row.enrolment_test_accounts_only !== false,
        offlineWindowStaffDays: Number(row.offline_window_staff_days) || 30,
        offlineWindowFamilyDays: Number(row.offline_window_family_days) || 14,
        minProtocolVersion: Number(row.min_protocol_version) || 1,
        minAppVersionCode: Number(row.min_app_version_code) || 0,
        changeLogRetentionDays: Number(row.change_log_retention_days) || 180,
      };
    }
  } catch {
    // Settings table absent (pre-S1 database): stay closed.
    dbEnabled = false;
    base = CLOSED_SETTINGS;
  }
  const syncEnabled = !envKillSwitch && dbEnabled;
  const enrolment = Object.fromEntries(
    (Object.keys(base.enrolmentFlags) as Role[]).map((role) => [
      role,
      syncEnabled && base.enrolmentFlags[role],
    ]),
  ) as Record<Role, boolean>;
  return { ...base, syncEnabled, dbSyncEnabled: dbEnabled, envKillSwitch, enrolment };
}

export function requireSyncEnabled(settings: NativeSyncSettings): void {
  if (!settings.syncEnabled) throw syncDisabled();
}

/** Capabilities handshake (no auth): protocol, enrolment per role, flags. */
export async function nativeCapabilities(sql: Sql, options: NativeSyncOptions = {}) {
  const settings = await loadNativeSyncSettings(sql, envOf(options));
  return {
    protocol: {
      current: NATIVE_SYNC_PROTOCOL_VERSION,
      minSupported: settings.minProtocolVersion,
    },
    registryVersion: NATIVE_SYNC_REGISTRY_VERSION,
    // Entities per registry version: a client declares the version it can
    // store in bootstrap/pull; absent means v1 (previous app release).
    registryEntities: syncEntitiesForRegistryVersion(NATIVE_SYNC_REGISTRY_VERSION),
    minAppVersionCode: settings.minAppVersionCode,
    enrolment: settings.enrolment,
    // Unauthenticated callers cannot be told whether THEY are designated;
    // this flag tells the app/admin that enrolment is test-accounts-only
    // so a real account's refusal is expected, not a fault.
    enrolmentTestAccountsOnly: settings.enrolmentTestAccountsOnly,
    features: {
      nativeAuth: settings.syncEnabled,
      enrollSession: settings.syncEnabled,
      // Bootstrap/pull (S5) and push (S7) advertise only when sync is on;
      // per-role enrolment flags still gate who may enrol a device.
      bootstrap: settings.syncEnabled,
      pull: settings.syncEnabled,
      push: settings.syncEnabled,
    },
  };
}

// ---------------------------------------------------------------------------
// Actor scope / capabilities handshake
// ---------------------------------------------------------------------------

export interface ActorScope {
  assignments: Assignment[];
  linkedLearnerIds: string[];
  roleAccess: RoleAccessPolicy;
  familyResultsView: boolean;
  /**
   * True only when this actor's sync scope contains the whole school
   * cohort (all learners + all marks), so offline report-card positions
   * computed from the replica match the portal. Teacher/family scopes are
   * partial by design, and a non-deputy admin is partial while any mark
   * control hides marks from admins; clients must hide/annotate positions
   * when this is false instead of ranking a partial cohort.
   */
  reportCohortComplete: boolean;
  privileges: { settings: boolean; staff: boolean; import: boolean; calendar: boolean };
  dataScopeVersion: string;
  capabilityVersion: string;
}

function versionHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/**
 * Compute the actor's data scope and capability versions from fresh database
 * state (design §2.4). `dataScopeVersion` changes when anything that decides
 * which records may reach the device changes (role, linked/self learner,
 * assignments, deputy flag, family-results visibility, restrictive
 * mark-control view flags); a mismatch on a
 * later sync forces purge-and-rebootstrap rather than incremental scope
 * diffing, which is provably leak-free at school data volumes.
 */
export async function loadActorScope(sql: Sql, actor: Me): Promise<ActorScope> {
  const [assignmentRows, linkRows, policyRows, controlRows] = await Promise.all([
    sql.query<{
      id: string;
      user_id: string;
      kind: string;
      grade_id: string | null;
      stream_id: string | null;
      subject_id: string | null;
    }>(
      "select id, user_id, kind, grade_id, stream_id, subject_id from assignments where user_id = $1 order by kind, grade_id, stream_id, subject_id",
      [actor.id],
    ),
    actor.role === "parent"
      ? sql.query<{ learner_id: string }>(
          // Mirror web linkedFamilyLearnerIds: a parent may be linked
          // through parent_links and/or users.learner_id.
          `select learner_id from parent_links where parent_user_id = $1
           union
           select learner_id from users where id = $1 and learner_id is not null
           order by learner_id`,
          [actor.id],
        )
      : Promise.resolve([] as { learner_id: string }[]),
    sql.query<{ policy_json: unknown }>(
      "select policy_json from role_access_policy where id = 1",
    ),
    sql
      .query<Record<string, unknown>>(
        `select year_id, term_id, exam_id, entry_allowed, edit_allowed,
                deadline_at, admins_can_view_marks, subject_teachers_can_view_marks,
                class_teachers_can_view_marks
           from mark_controls order by year_id, term_id, exam_id`,
      )
      .catch(() => [] as Record<string, unknown>[]),
  ]);
  const assignments: Assignment[] = assignmentRows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    gradeId: row.grade_id,
    streamId: row.stream_id,
    subjectId: row.subject_id,
  }));
  const linkedLearnerIds = linkRows.map((row) => row.learner_id).sort();
  const roleAccess = normalizeRoleAccess(policyRows[0]?.policy_json);
  const familyResultsView = canActorAccess(roleAccess, actor.role, "familyResults", "view");
  const privileges = {
    settings: can(actor, "settings"),
    staff: can(actor, "staff"),
    import: can(actor, "import"),
    calendar: can(actor, "calendar"),
  };
  // Mark-control view flags decide which marks may reach admin/teacher
  // devices (scope.ts), so restrictive flags are part of the data scope:
  // toggling one changes the version and forces purge-and-rebootstrap
  // instead of leaving now-hidden marks on the device. Only restrictions
  // are hashed — a control row with every view flag on does not change
  // anyone's scope, and devices enrolled before this was included keep
  // their scope version (and any in-flight bootstrap) when nothing is
  // restricted.
  const markControlViewRestrictions = controlRows
    .filter(
      (row) =>
        row.admins_can_view_marks === false ||
        row.subject_teachers_can_view_marks === false ||
        row.class_teachers_can_view_marks === false,
    )
    .map((row) => [
      row.year_id,
      row.term_id,
      row.exam_id,
      row.admins_can_view_marks ?? null,
      row.subject_teachers_can_view_marks ?? null,
      row.class_teachers_can_view_marks ?? null,
    ]);
  const dataScopeVersion = versionHash({
    role: actor.role,
    learnerId: actor.learnerId,
    linkedLearnerIds,
    assignments: assignments.map((a) => [a.kind, a.gradeId, a.streamId, a.subjectId]),
    isDeputy: actor.isDeputy,
    familyResultsView,
    ...(markControlViewRestrictions.length > 0
      ? { markControlViewRestrictions }
      : {}),
  });
  const capabilityVersion = versionHash({
    role: actor.role,
    roleAccess:
      actor.role === "super_admin"
        ? "super_admin"
        : roleAccess[actor.role as keyof RoleAccessPolicy],
    privileges,
    delegatedResponsibilities: actor.delegatedResponsibilities ?? [],
    isDeputy: actor.isDeputy,
    markControls: controlRows.map((row) => [
      row.year_id,
      row.term_id,
      row.exam_id,
      row.entry_allowed,
      row.edit_allowed,
      row.deadline_at instanceof Date
        ? row.deadline_at.toISOString()
        : (row.deadline_at ?? null),
      row.admins_can_view_marks ?? null,
      row.subject_teachers_can_view_marks ?? null,
      row.class_teachers_can_view_marks ?? null,
    ]),
  });
  const reportCohortComplete =
    actor.role === "super_admin" ||
    (actor.role === "admin" &&
      (actor.isDeputy ||
        !controlRows.some((row) => row.admins_can_view_marks === false)));
  return {
    assignments,
    linkedLearnerIds,
    roleAccess,
    familyResultsView,
    reportCohortComplete,
    privileges,
    dataScopeVersion,
    capabilityVersion,
  };
}

function actorProfile(actor: Me) {
  return {
    id: actor.id,
    email: actor.email,
    fullName: actor.fullName,
    role: actor.role,
    learnerId: actor.learnerId,
    mustChangePassword: Boolean(actor.mustChangePassword),
    isDeputy: actor.isDeputy,
  };
}

function capabilitiesProfile(actor: Me, scope: ActorScope) {
  return {
    roleAccess:
      actor.role === "super_admin"
        ? null
        : scope.roleAccess[actor.role as keyof RoleAccessPolicy],
    privileges: scope.privileges,
    isDeputy: actor.isDeputy,
    delegatedResponsibilities: actor.delegatedResponsibilities ?? [],
    assignments: scope.assignments,
    linkedLearnerIds: scope.linkedLearnerIds,
    familyResultsView: scope.familyResultsView,
    reportCohortComplete: scope.reportCohortComplete,
    // Explicit mark-entry settings default: a (year, term, exam) with
    // no synced mark_controls row is OPEN with exactly these settings
    // (online markControlFor semantics) -- never "settings not synced".
    markControlDefault: MARK_CONTROL_DEFAULT,
  };
}

// ---------------------------------------------------------------------------
// Offline grant (authorisation-expiry instrument, never a password verifier)
// ---------------------------------------------------------------------------

export interface OfflineGrant {
  grantId: string;
  deviceId: string;
  userId: string;
  role: Role;
  dataScopeVersion: string;
  capabilityVersion: string;
  issuedAt: string;
  validUntil: string;
  windowDays: number;
  signature: string;
}

function signGrant(
  secret: string,
  claims: Omit<OfflineGrant, "signature" | "windowDays">,
): string {
  return createHmac("sha256", secret)
    .update(`native-offline-grant:${canonicalJson(claims)}`)
    .digest("base64url");
}

function issueGrant(
  secret: string,
  settings: NativeSyncSettings,
  actor: Me,
  scope: ActorScope,
  deviceId: string,
  nowMs: number,
): OfflineGrant {
  const windowDays =
    actor.role === "parent" || actor.role === "student"
      ? settings.offlineWindowFamilyDays
      : settings.offlineWindowStaffDays;
  const claims = {
    grantId: `grt_${randomBytes(12).toString("hex")}`,
    deviceId,
    userId: actor.id,
    role: actor.role,
    dataScopeVersion: scope.dataScopeVersion,
    capabilityVersion: scope.capabilityVersion,
    issuedAt: new Date(nowMs).toISOString(),
    validUntil: new Date(nowMs + windowDays * 24 * 60 * 60 * 1000).toISOString(),
  };
  return { ...claims, windowDays, signature: signGrant(secret, claims) };
}

/** Verify a grant signature (constant-time); expiry is the caller's check. */
export function verifyOfflineGrant(grant: OfflineGrant, secret: string): boolean {
  const { signature, windowDays: _windowDays, ...claims } = grant;
  const expected = Buffer.from(signGrant(secret, claims));
  const actual = Buffer.from(signature ?? "");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---------------------------------------------------------------------------
// Device rows, audit events, token helpers
// ---------------------------------------------------------------------------

export interface NativeDeviceRow {
  id: string;
  owner_id: string;
  installation_id_hash: string;
  name: string;
  platform: string;
  app_version_code: number | null;
  protocol_version: number;
  token_hash: string;
  previous_token_hash: string | null;
  previous_token_valid_until: Date | string | null;
  token_issued_at: Date | string;
  token_expires_at: Date | string | null;
  offline_grant_id: string | null;
  offline_grant_valid_until: Date | string | null;
  data_scope_version: string | null;
  capability_version: string | null;
  bootstrap_epoch: number | string | null;
  last_acked_seq: number | string;
  last_seen_at: Date | string | null;
  last_sync_at: Date | string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
}

const DEVICE_COLUMNS = `id, owner_id, installation_id_hash, name, platform,
  app_version_code, protocol_version, token_hash, previous_token_hash,
  previous_token_valid_until, token_issued_at, token_expires_at,
  offline_grant_id, offline_grant_valid_until, data_scope_version,
  capability_version, bootstrap_epoch, last_acked_seq, last_seen_at,
  last_sync_at, revoked_at, created_at`;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function toMs(value: Date | string | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function iso(value: Date | string | null | undefined): string | null {
  const ms = toMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

export type NativeDeviceEventType =
  | "enrolled"
  | "refreshed"
  | "revoked"
  | "login_failed"
  | "scope_changed"
  | "rebootstrap_forced"
  | "upgrade_forced";

/** Audit a device lifecycle event. Detail must never hold secrets/learner data. */
export async function auditDeviceEvent(
  sql: Sql,
  deviceId: string | null,
  ownerId: string | null,
  eventType: NativeDeviceEventType,
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    await sql.query(
      "insert into native_device_events (device_id, owner_id, event_type, detail) values ($1, $2, $3, $4::jsonb)",
      [deviceId, ownerId, eventType, JSON.stringify(detail)],
    );
  } catch (error) {
    // Audit must never break enrolment/revocation itself.
    console.error(
      "[native-sync-audit] event write failed:",
      error instanceof Error ? error.name : "unknown error",
    );
  }
}

async function syncState(sql: Sql): Promise<{ epoch: number; highWaterSeq: number }> {
  try {
    const rows = await sql.query<{ epoch: number | string }>(
      "select epoch from native_sync_state where id = 1",
    );
    const seqRows = await sql.query<{ high: number | string | null }>(
      "select max(seq) as high from native_sync_change_log",
    );
    return {
      epoch: rows[0] ? Number(rows[0].epoch) : 1,
      highWaterSeq: seqRows[0]?.high != null ? Number(seqRows[0].high) : 0,
    };
  } catch {
    return { epoch: 1, highWaterSeq: 0 };
  }
}

function tokenExpiryMs(actor: Me, deviceCreatedMs: number, nowMs: number): number {
  const idle =
    actor.role === "parent" || actor.role === "student"
      ? FAMILY_TOKEN_IDLE_MS
      : STAFF_TOKEN_IDLE_MS;
  return Math.min(nowMs + idle, deviceCreatedMs + TOKEN_ABSOLUTE_MS);
}

// ---------------------------------------------------------------------------
// Shared login rate limiting (same counters as the web portal)
// ---------------------------------------------------------------------------

interface LoginGuard {
  accountKey: string;
  ipKey: string;
  ip: string;
}

async function checkSharedLoginLimit(
  sql: Sql,
  email: string,
  ip: string,
  secret: string,
  env: NativeSyncEnv,
  nowMs: number,
): Promise<LoginGuard | null> {
  if (!isLoginRateLimitEnabled(env.LOGIN_RATE_LIMIT_ENABLED)) return null;
  const guard: LoginGuard = {
    accountKey: loginAccountKey(email, secret),
    ipKey: loginIpKey(ip, secret),
    ip,
  };
  try {
    const rows = await sql.query<{ key: string; locked_until: Date | string | null }>(
      "select key, locked_until from login_attempt_limits where key in ($1, $2)",
      [guard.accountKey, guard.ipKey],
    );
    const byKey = new Map<string, LoginLimitState>(
      rows.map((row) => [
        row.key,
        {
          windowStartedAt: null,
          failureCount: 0,
          lockedUntil: toMs(row.locked_until),
          lastLockedAt: null,
        },
      ]),
    );
    const decision = evaluateLoginLimits(
      byKey.get(guard.accountKey),
      byKey.get(guard.ipKey),
      nowMs,
    );
    if (!decision.allowed) {
      throw new NativeSyncError("RATE_LIMITED", LOGIN_LOCKOUT_MESSAGE, {
        retryAfterSeconds: decision.retryAfterSeconds,
      });
    }
    return guard;
  } catch (error) {
    if (error instanceof NativeSyncError) throw error;
    // Fail open like the web limiter: a limiter bug must not lock the school out.
    console.error(
      "[native-login-rate-limit] check failed; allowing attempt:",
      error instanceof Error ? error.name : "unknown error",
    );
    return null;
  }
}

async function recordSharedLoginFailure(sql: Sql, guard: LoginGuard | null): Promise<void> {
  if (!guard) return;
  const upsert = async (
    key: string,
    failureLimit: number,
    windowMs: number,
    lockMs: number,
    escalatedLockMs: number,
  ) => {
    await sql.query(
      `insert into login_attempt_limits (key, window_started_at, failure_count, locked_until, last_locked_at, updated_at)
       values ($1, now(), 1, null, null, now())
       on conflict (key) do update set
         window_started_at = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.window_started_at
           when login_attempt_limits.window_started_at <= now() - make_interval(mins => $3::int) then now()
           else login_attempt_limits.window_started_at end,
         failure_count = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.failure_count
           when login_attempt_limits.window_started_at <= now() - make_interval(mins => $3::int) then 1
           else login_attempt_limits.failure_count + 1 end,
         locked_until = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.locked_until
           when login_attempt_limits.window_started_at <= now() - make_interval(mins => $3::int) then null
           when login_attempt_limits.failure_count + 1 >= $2::int
             then now() + make_interval(mins => case when login_attempt_limits.last_locked_at > now() - interval '24 hours' then $5::int else $4::int end)
           else null end,
         last_locked_at = case
           when login_attempt_limits.locked_until > now() then login_attempt_limits.last_locked_at
           when login_attempt_limits.window_started_at > now() - make_interval(mins => $3::int)
             and login_attempt_limits.failure_count + 1 >= $2::int then now()
           else login_attempt_limits.last_locked_at end,
         updated_at = now()`,
      [
        key,
        failureLimit,
        Math.round(windowMs / 60000),
        Math.round(lockMs / 60000),
        Math.round(escalatedLockMs / 60000),
      ],
    );
  };
  try {
    await upsert(
      guard.accountKey,
      ACCOUNT_FAILURE_LIMIT,
      ACCOUNT_WINDOW_MS,
      ACCOUNT_LOCK_MS,
      ACCOUNT_ESCALATED_LOCK_MS,
    );
    await upsert(
      guard.ipKey,
      loginFailureLimit("ip", guard.ip),
      IP_WINDOW_MS,
      IP_LOCK_MS,
      IP_LOCK_MS,
    );
  } catch (error) {
    console.error(
      "[native-login-rate-limit] recording failure failed; continuing:",
      error instanceof Error ? error.name : "unknown error",
    );
  }
}

async function clearSharedLoginLimit(sql: Sql, guard: LoginGuard | null): Promise<void> {
  if (!guard) return;
  try {
    await sql.query(
      "update login_attempt_limits set failure_count = 0, locked_until = null, window_started_at = now(), updated_at = now() where key = $1",
      [guard.accountKey],
    );
  } catch {
    // Clearing is best-effort; the counter decays by window regardless.
  }
}

// ---------------------------------------------------------------------------
// Password verification (same scrypt `salt:hash` format as the web portal)
// ---------------------------------------------------------------------------

function verifySchoolPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "hex");
  if (prev.length !== next.length) return false;
  return timingSafeEqual(prev, next);
}

// Fixed dummy so unknown-email attempts cost the same scrypt as real ones.
const DUMMY_PASSWORD_HASH = `${"0".repeat(32)}:${"0".repeat(64)}`;

// ---------------------------------------------------------------------------
// Input validation (strict: unknown fields rejected, caps per design §2.8)
// ---------------------------------------------------------------------------

function strictObject(
  input: unknown,
  allowed: readonly string[],
  label: string,
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError(`Invalid ${label} request.`);
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) throw validationError(`Invalid ${label} request.`);
  }
  return record;
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
  label: string,
): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw validationError(`Invalid ${label} request.`);
  }
  return value;
}

function optionalString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
  label: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > maxLength) {
    throw validationError(`Invalid ${label} request.`);
  }
  return value;
}

function requiredInt(
  record: Record<string, unknown>,
  key: string,
  label: string,
): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw validationError(`Invalid ${label} request.`);
  }
  return value;
}

function optionalInt(
  record: Record<string, unknown>,
  key: string,
  label: string,
): number | undefined {
  if (record[key] === undefined) return undefined;
  return requiredInt(record, key, label);
}

/** Device fields shared by password enrolment and portal-session enrolment. */
export interface NativeDeviceEnrolmentInput {
  protocolVersion: number;
  installationId: string;
  deviceName: string;
  appVersionCode: number;
  platform: string;
  osApiLevel?: number;
}

export interface NativeLoginInput extends NativeDeviceEnrolmentInput {
  email: string;
  password: string;
}

function parseDeviceEnrolmentFields(
  record: Record<string, unknown>,
  label: string,
): NativeDeviceEnrolmentInput {
  const installationId = requiredString(record, "installationId", 128, label);
  if (installationId.length < 8) throw validationError(`Invalid ${label} request.`);
  const platform = optionalString(record, "platform", 32, label) ?? "android";
  if (!["android", "ios", "web", "desktop"].includes(platform)) {
    throw validationError(`Invalid ${label} request.`);
  }
  return {
    protocolVersion: requiredInt(record, "protocolVersion", label),
    installationId,
    deviceName: optionalString(record, "deviceName", 120, label) ?? "",
    appVersionCode: requiredInt(record, "appVersionCode", label),
    platform,
    osApiLevel: optionalInt(record, "osApiLevel", label),
  };
}

export function parseNativeLoginInput(input: unknown): NativeLoginInput {
  const record = strictObject(
    input,
    [
      "protocolVersion",
      "email",
      "password",
      "installationId",
      "deviceName",
      "appVersionCode",
      "platform",
      "osApiLevel",
    ],
    "sign-in",
  );
  return {
    ...parseDeviceEnrolmentFields(record, "sign-in"),
    email: requiredString(record, "email", 254, "sign-in").trim().toLowerCase(),
    password: requiredString(record, "password", 512, "sign-in"),
  };
}

/**
 * Portal-session enrolment input: device fields only. Email/password are
 * deliberately not accepted (strict object), so a client cannot smuggle
 * credentials into this endpoint or enrol a different account than the
 * cookie session's.
 */
export function parseNativeEnrollSessionInput(
  input: unknown,
): NativeDeviceEnrolmentInput {
  const record = strictObject(
    input,
    [
      "protocolVersion",
      "installationId",
      "deviceName",
      "appVersionCode",
      "platform",
      "osApiLevel",
    ],
    "enrol-session",
  );
  return parseDeviceEnrolmentFields(record, "enrol-session");
}

function checkProtocolAndApp(
  settings: NativeSyncSettings,
  protocolVersion: number,
  appVersionCode: number,
): void {
  if (protocolVersion < settings.minProtocolVersion) {
    throw new NativeSyncError(
      "UPGRADE_REQUIRED",
      "This app version is too old for offline sync. Please update the app; offline work on this device is kept.",
      {
        details: {
          minProtocolVersion: settings.minProtocolVersion,
          minAppVersionCode: settings.minAppVersionCode,
        },
      },
    );
  }
  if (protocolVersion > NATIVE_SYNC_PROTOCOL_VERSION) {
    throw validationError("Unsupported sync protocol version.");
  }
  if (settings.minAppVersionCode > 0 && appVersionCode < settings.minAppVersionCode) {
    throw new NativeSyncError(
      "UPGRADE_REQUIRED",
      "This app version is too old for offline sync. Please update the app; offline work on this device is kept.",
      { details: { minAppVersionCode: settings.minAppVersionCode } },
    );
  }
}

/**
 * Whether this account is a designated native-sync test account
 * (migration 0064) whose designation has not expired. Fails closed when
 * the allow-list table does not exist yet.
 */
export async function isDesignatedNativeSyncTestAccount(
  sql: Sql,
  userId: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  try {
    const rows = await sql.query<{ user_id: string }>(
      `select user_id from native_sync_test_accounts
        where user_id = $1 and (expires_at is null or expires_at > $2)`,
      [userId, new Date(nowMs).toISOString()],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

async function requireTestAccountIfGated(
  sql: Sql,
  settings: NativeSyncSettings,
  actor: Me,
  nowMs: number,
  deviceId: string | null,
  via?: "password" | "portal_session",
): Promise<void> {
  if (!settings.enrolmentTestAccountsOnly) return;
  if (await isDesignatedNativeSyncTestAccount(sql, actor.id, nowMs)) return;
  await auditDeviceEvent(sql, deviceId, actor.id, "login_failed", {
    reason: "enrolment_test_accounts_only",
    role: actor.role,
    ...(via ? { via } : {}),
  });
  throw new NativeSyncError(
    "ENROLMENT_TEST_ACCOUNTS_ONLY",
    "Offline access is currently open only to designated test accounts. Please contact the school office.",
  );
}

// ---------------------------------------------------------------------------
// Enrolment login, device authentication, refresh, logout, device management
// ---------------------------------------------------------------------------

export interface NativeLoginResult {
  deviceId: string;
  deviceToken: string;
  tokenExpiresAt: string;
  actor: ReturnType<typeof actorProfile>;
  capabilities: ReturnType<typeof capabilitiesProfile>;
  dataScopeVersion: string;
  capabilityVersion: string;
  offlineGrant: OfflineGrant;
  sync: { epoch: number; highWaterSeq: number; protocolVersion: number; registryVersion: number };
}

/**
 * Enrol (or re-enrol) this installation after online school login and issue
 * a device token. One active device per (owner, installation); an active
 * device belonging to a different owner on the same installation is revoked
 * (`superseded`, single active account per device) — the client must warn
 * about the previous account's pending work before calling this, because
 * the server cannot see that outbox.
 */
export async function nativeLogin(
  sql: Sql,
  input: unknown,
  options: NativeSyncOptions = {},
): Promise<NativeLoginResult> {
  const env = envOf(options);
  const nowMs = nowOf(options);
  const parsed = parseNativeLoginInput(input);
  const settings = await loadNativeSyncSettings(sql, env);
  requireSyncEnabled(settings);
  checkProtocolAndApp(settings, parsed.protocolVersion, parsed.appVersionCode);

  const guard = await checkSharedLoginLimit(
    sql,
    parsed.email,
    options.ip ?? "unknown",
    // Raw SESSION_SECRET, exactly as the web limiter keys its counters, so
    // native and web failures share one account/IP lockout.
    sessionSecret(env),
    env,
    nowMs,
  );
  const userRows = await sql.query<ActorUserRow & { password_hash: string }>(
    `select id, email, full_name, role, learner_id, active, session_version,
            priv_settings, priv_staff, priv_import, priv_calendar, is_deputy,
            delegated_responsibilities, must_change_password, password_hash
       from users where email = $1`,
    [parsed.email],
  );
  const userRow = userRows[0];
  const passwordOk = verifySchoolPassword(
    parsed.password,
    userRow?.password_hash ?? DUMMY_PASSWORD_HASH,
  );
  if (!userRow || !passwordOk) {
    // Unknown email and wrong password are identical, including for a
    // disabled account: nothing about the account leaks before the
    // password verifies.
    await recordSharedLoginFailure(sql, guard);
    await auditDeviceEvent(sql, null, userRow?.id ?? null, "login_failed", {
      reason: "invalid_credentials",
      platform: parsed.platform,
    });
    throw new NativeSyncError(
      "INVALID_CREDENTIALS",
      "Email or password is not correct.",
    );
  }
  const actor = actorFromUserRow(userRow);
  if (!actor) {
    // Password verified but the account is inactive. The portal login
    // distinguishes this case, so native enrolment does too (and counts
    // it against the shared login limiter, as the portal does).
    await recordSharedLoginFailure(sql, guard);
    await auditDeviceEvent(sql, null, userRow.id, "login_failed", {
      reason: "account_disabled",
      platform: parsed.platform,
    });
    throw new NativeSyncError(
      "ACCOUNT_DISABLED",
      "This account is disabled. Please contact the school office.",
    );
  }
  await requireEnrolmentGates(sql, settings, actor, nowMs, "password");
  await clearSharedLoginLimit(sql, guard);
  return enrolDeviceForActor(sql, actor, parsed, settings, env, nowMs, "password");
}

/** Enrolment gates shared by password and portal-session enrolment. */
async function requireEnrolmentGates(
  sql: Sql,
  settings: NativeSyncSettings,
  actor: Me,
  nowMs: number,
  via: "password" | "portal_session",
): Promise<void> {
  if (actor.mustChangePassword) {
    await auditDeviceEvent(sql, null, actor.id, "login_failed", {
      reason: "password_change_required",
      role: actor.role,
      via,
    });
    throw new NativeSyncError(
      "PASSWORD_CHANGE_REQUIRED",
      "Please choose a new password in the school portal before setting up offline access.",
    );
  }
  if (!settings.enrolment[actor.role]) {
    await auditDeviceEvent(sql, null, actor.id, "login_failed", {
      reason: "enrolment_closed_for_role",
      role: actor.role,
      via,
    });
    throw new NativeSyncError(
      "ENROLMENT_CLOSED_FOR_ROLE",
      "Offline access is not open for your account type yet. Please contact the school office.",
    );
  }
  // Test-account-only gate: even with sync and the role flag on, a
  // non-designated (real) account cannot enrol during acceptance testing.
  await requireTestAccountIfGated(sql, settings, actor, nowMs, null, via);
}

/**
 * Create/rotate the device row for an already-authenticated, gate-checked
 * actor and build the LoginResult. This is the one enrolment path: password
 * login and portal-session enrolment differ only in how the actor was
 * authenticated, never in the device, grant, scope or audit they receive
 * (audit detail records `via`).
 */
async function enrolDeviceForActor(
  sql: Sql,
  actor: Me,
  parsed: NativeDeviceEnrolmentInput,
  settings: NativeSyncSettings,
  env: NativeSyncEnv,
  nowMs: number,
  via: "password" | "portal_session",
): Promise<NativeLoginResult> {
  const secret = nativeSyncSecret(env);

  const scope = await loadActorScope(sql, actor);
  const installationHash = sha256Hex(parsed.installationId);
  const deviceToken = randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(deviceToken);

  const enrolled = await sql.transaction(async (tx) => {
    // Single active account per device: supersede another owner's device.
    const superseded = await tx.query<{ id: string; owner_id: string }>(
      `update native_devices
          set revoked_at = now(), revoked_by = $1, revoke_reason = 'superseded',
              updated_at = now()
        where installation_id_hash = $2 and owner_id <> $1 and revoked_at is null
        returning id, owner_id`,
      [actor.id, installationHash],
    );
    for (const row of superseded) {
      await auditDeviceEvent(tx, row.id, row.owner_id, "revoked", {
        reason: "superseded",
      });
    }

    const existingRows = await tx.query<NativeDeviceRow>(
      `select ${DEVICE_COLUMNS} from native_devices
        where owner_id = $1 and installation_id_hash = $2 and revoked_at is null
        for update`,
      [actor.id, installationHash],
    );
    let existing: NativeDeviceRow | undefined = existingRows[0];
    // Absolute token cap reached: retire the row and enrol a fresh device.
    if (existing && tokenExpiryMs(actor, toMs(existing.created_at) ?? nowMs, nowMs) <= nowMs) {
      await tx.query(
        "update native_devices set revoked_at = now(), revoke_reason = 'absolute_expiry', updated_at = now() where id = $1",
        [existing.id],
      );
      await auditDeviceEvent(tx, existing.id, actor.id, "revoked", {
        reason: "absolute_expiry",
      });
      existing = undefined;
    }

    const deviceId = existing?.id ?? `dev_${randomBytes(12).toString("hex")}`;
    const createdMs = existing ? (toMs(existing.created_at) ?? nowMs) : nowMs;
    const expiresMs = tokenExpiryMs(actor, createdMs, nowMs);
    const grant = issueGrant(secret, settings, actor, scope, deviceId, nowMs);
    if (existing) {
      await tx.query(
        `update native_devices set
           name = $2, platform = $3, app_version_code = $4, protocol_version = $5,
           previous_token_hash = token_hash,
           previous_token_valid_until = $6,
           token_hash = $7, token_issued_at = $8, token_expires_at = $9,
           offline_grant_id = $10, offline_grant_valid_until = $11,
           data_scope_version = $12, capability_version = $13,
           last_seen_at = $8, updated_at = now()
         where id = $1`,
        [
          deviceId,
          parsed.deviceName,
          parsed.platform,
          parsed.appVersionCode,
          parsed.protocolVersion,
          new Date(nowMs + NATIVE_TOKEN_ROTATION_GRACE_MS).toISOString(),
          tokenHash,
          new Date(nowMs).toISOString(),
          new Date(expiresMs).toISOString(),
          grant.grantId,
          grant.validUntil,
          scope.dataScopeVersion,
          scope.capabilityVersion,
        ],
      );
    } else {
      await tx.query(
        `insert into native_devices
           (id, owner_id, installation_id_hash, name, platform, app_version_code,
            protocol_version, token_hash, token_issued_at, token_expires_at,
            offline_grant_id, offline_grant_valid_until, data_scope_version,
            capability_version, last_seen_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $9)`,
        [
          deviceId,
          actor.id,
          installationHash,
          parsed.deviceName,
          parsed.platform,
          parsed.appVersionCode,
          parsed.protocolVersion,
          tokenHash,
          new Date(nowMs).toISOString(),
          new Date(expiresMs).toISOString(),
          grant.grantId,
          grant.validUntil,
          scope.dataScopeVersion,
          scope.capabilityVersion,
        ],
      );
    }
    await auditDeviceEvent(tx, deviceId, actor.id, existing ? "refreshed" : "enrolled", {
      via,
      role: actor.role,
      platform: parsed.platform,
      appVersionCode: parsed.appVersionCode,
      reenrolment: Boolean(existing),
    });
    return { deviceId, expiresMs, grant };
  });

  const state = await syncState(sql);
  return {
    deviceId: enrolled.deviceId,
    deviceToken,
    tokenExpiresAt: new Date(enrolled.expiresMs).toISOString(),
    actor: actorProfile(actor),
    capabilities: capabilitiesProfile(actor, scope),
    dataScopeVersion: scope.dataScopeVersion,
    capabilityVersion: scope.capabilityVersion,
    offlineGrant: enrolled.grant,
    sync: {
      epoch: state.epoch,
      highWaterSeq: state.highWaterSeq,
      protocolVersion: NATIVE_SYNC_PROTOCOL_VERSION,
      registryVersion: NATIVE_SYNC_REGISTRY_VERSION,
    },
  };
}

/** Portal session cookie name (`sessionApi` in school/api.ts). */
export const PORTAL_SESSION_COOKIE = "mukuyu";

/**
 * Decode and verify the portal session cookie from a raw `Cookie` header.
 * Mirrors `sessionApi` in school/api.ts exactly: base64url JSON
 * `{userId, v}` plus an HMAC-SHA256 signature over the payload, keyed by
 * the raw SESSION_SECRET. Returns null for a missing, malformed or
 * forged cookie; the caller still re-checks the fresh users row
 * (active + session_version), so a signed cookie alone never enrols.
 */
export function decodePortalSessionCookie(
  cookieHeader: string | null | undefined,
  env: NativeSyncEnv = process.env,
): { userId: string; v: number } | null {
  if (!cookieHeader) return null;
  let raw: string | undefined;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === PORTAL_SESSION_COOKIE) {
      raw = part.slice(eq + 1).trim();
      break;
    }
  }
  if (!raw) return null;
  try {
    raw = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const separator = raw.lastIndexOf(".");
  if (separator <= 0) return null;
  const value = raw.slice(0, separator);
  const signature = raw.slice(separator + 1);
  const expected = Buffer.from(
    createHmac("sha256", sessionSecret(env)).update(value).digest("base64url"),
  );
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as Partial<{ userId: unknown; v: unknown }>;
    if (typeof parsed.userId !== "string" || !parsed.userId) return null;
    if (!Number.isFinite(Number(parsed.v))) return null;
    return { userId: parsed.userId, v: Number(parsed.v) };
  } catch {
    return null;
  }
}

export interface NativeEnrollSessionOptions extends NativeSyncOptions {
  /** Request Origin header, when present (CSRF defence in depth). */
  origin?: string | null;
  /** Request Host header, when present. */
  host?: string | null;
}

function sessionInvalid(): NativeSyncError {
  return new NativeSyncError(
    "SESSION_INVALID",
    "Your portal session has expired. Sign in to the portal again, then set up offline access.",
  );
}

/**
 * Enrol (or re-enrol) this installation from an already-authenticated
 * portal cookie session — no password. This is the auto-init path: the
 * app signs the user into the portal, then calls this once with the
 * session cookie so offline setup needs no second credential prompt.
 *
 * Security shape:
 * - The cookie is HMAC-verified and the actor is rebuilt from a fresh
 *   users row; session_version must still match (password change /
 *   disable / role change revokes), exactly like web `readActor`.
 * - Distinct errors, mirroring password enrolment where the holder of a
 *   once-valid session may know them: SESSION_INVALID (missing/forged/
 *   stale session), ACCOUNT_DISABLED, PASSWORD_CHANGE_REQUIRED,
 *   ENROLMENT_CLOSED_FOR_ROLE, ENROLMENT_TEST_ACCOUNTS_ONLY, plus
 *   SYNC_DISABLED / UPGRADE_REQUIRED / RATE_LIMITED.
 * - CSRF: the cookie is SameSite=Lax (not sent on cross-site POSTs);
 *   additionally a present Origin must match Host. The response carries a
 *   device token, so it is no-store like every native response and must
 *   only ever be called same-origin from the app/portal.
 * - Rate-limited per account and per IP (native bucket, 10/hour each);
 *   every refusal and success is audited with `via: "portal_session"`.
 * - Returns the identical NativeLoginResult as password enrolment.
 */
export async function nativeEnrollSession(
  sql: Sql,
  cookieHeader: string | null | undefined,
  input: unknown,
  options: NativeEnrollSessionOptions = {},
): Promise<NativeLoginResult> {
  const env = envOf(options);
  const nowMs = nowOf(options);
  const parsed = parseNativeEnrollSessionInput(input);
  const settings = await loadNativeSyncSettings(sql, env);
  requireSyncEnabled(settings);
  checkProtocolAndApp(settings, parsed.protocolVersion, parsed.appVersionCode);
  const secret = nativeSyncSecret(env);
  const ip = options.ip ?? "unknown";

  if (options.origin) {
    let originHost: string | null = null;
    try {
      originHost = new URL(options.origin).host;
    } catch {
      originHost = null;
    }
    if (!originHost || !options.host || originHost !== options.host) {
      await auditDeviceEvent(sql, null, null, "login_failed", {
        reason: "enroll_session_origin_mismatch",
        via: "portal_session",
        platform: parsed.platform,
      });
      throw new NativeSyncError(
        "PERMISSION_DENIED",
        "Offline setup must be started from the school portal or app.",
      );
    }
  }

  const session = decodePortalSessionCookie(cookieHeader, env);
  if (!session) {
    // Bound forged/missing-cookie probing per IP before any DB lookup.
    await checkNativeRateLimit(sql, "enrollSession", `ip:${ip}`, secret, nowMs);
    await auditDeviceEvent(sql, null, null, "login_failed", {
      reason: "session_invalid",
      via: "portal_session",
      platform: parsed.platform,
    });
    throw sessionInvalid();
  }
  await checkNativeRateLimit(sql, "enrollSession", `user:${session.userId}`, secret, nowMs);
  await checkNativeRateLimit(sql, "enrollSession", `ip:${ip}`, secret, nowMs);

  const userRows = await sql.query<ActorUserRow>(
    `select id, email, full_name, role, learner_id, active, session_version,
            priv_settings, priv_staff, priv_import, priv_calendar, is_deputy,
            delegated_responsibilities, must_change_password
       from users where id = $1`,
    [session.userId],
  );
  const userRow = userRows[0];
  if (!userRow) {
    await auditDeviceEvent(sql, null, session.userId, "login_failed", {
      reason: "session_invalid",
      via: "portal_session",
      platform: parsed.platform,
    });
    throw sessionInvalid();
  }
  if (!userRow.active) {
    // The holder of a once-valid signed session may be told the account
    // is disabled (portal login distinguishes this too), even though
    // disabling also bumps session_version.
    await auditDeviceEvent(sql, null, userRow.id, "login_failed", {
      reason: "account_disabled",
      via: "portal_session",
      platform: parsed.platform,
    });
    throw new NativeSyncError(
      "ACCOUNT_DISABLED",
      "This account is disabled. Please contact the school office.",
    );
  }
  const actor = actorFromUserRow(userRow, session.v);
  if (!actor) {
    await auditDeviceEvent(sql, null, userRow.id, "login_failed", {
      reason: "session_stale",
      via: "portal_session",
      platform: parsed.platform,
    });
    throw sessionInvalid();
  }
  await requireEnrolmentGates(sql, settings, actor, nowMs, "portal_session");
  return enrolDeviceForActor(sql, actor, parsed, settings, env, nowMs, "portal_session");
}

export interface AuthenticatedNativeDevice {
  device: NativeDeviceRow;
  actor: Me;
  /** True when the presented token was the previous (grace) token. */
  usedPreviousToken: boolean;
}

/**
 * Resolve a bearer device token to a fresh actor via S2 `actor.ts`.
 * Unknown/revoked/expired tokens and inactive owners are one identical
 * `DEVICE_TOKEN_INVALID` failure. The previous token stays valid only
 * inside its rotation-grace window.
 */
export async function authenticateNativeDevice(
  sql: Sql,
  token: string,
  options: NativeSyncOptions = {},
): Promise<AuthenticatedNativeDevice> {
  const nowMs = nowOf(options);
  if (!token || token.length < 32 || token.length > 200) throw deviceTokenInvalid();
  const tokenHash = sha256Hex(token);
  const rows = await sql.query<NativeDeviceRow>(
    `select ${DEVICE_COLUMNS} from native_devices
      where token_hash = $1 or previous_token_hash = $1`,
    [tokenHash],
  );
  const device = rows[0];
  if (!device || device.revoked_at) throw deviceTokenInvalid();
  const usedPreviousToken = device.token_hash !== tokenHash;
  if (usedPreviousToken) {
    const graceUntil = toMs(device.previous_token_valid_until);
    if (graceUntil === null || graceUntil <= nowMs) throw deviceTokenInvalid();
  }
  const expiresMs = toMs(device.token_expires_at);
  if (expiresMs !== null && expiresMs <= nowMs) throw deviceTokenInvalid();

  const userRows = await sql.query<ActorUserRow>(
    `select id, email, full_name, role, learner_id, active, session_version,
            priv_settings, priv_staff, priv_import, priv_calendar, is_deputy,
            delegated_responsibilities, must_change_password
       from users where id = $1`,
    [device.owner_id],
  );
  const actor = actorFromUserRow(userRows[0]);
  if (!actor) throw deviceTokenInvalid();

  // Touch last_seen at most hourly; a write on every auth serialises syncs.
  const lastSeenMs = toMs(device.last_seen_at);
  if (lastSeenMs === null || nowMs - lastSeenMs >= 60 * 60 * 1000) {
    await sql
      .query("update native_devices set last_seen_at = $2 where id = $1", [
        device.id,
        new Date(nowMs).toISOString(),
      ])
      .catch(() => undefined);
  }
  return { device, actor, usedPreviousToken };
}

export async function requireEnabledDevice(
  sql: Sql,
  token: string,
  options: NativeSyncOptions,
): Promise<{
  auth: AuthenticatedNativeDevice;
  settings: NativeSyncSettings;
  secret: string;
}> {
  const env = envOf(options);
  const settings = await loadNativeSyncSettings(sql, env);
  requireSyncEnabled(settings);
  const auth = await authenticateNativeDevice(sql, token, options);
  // A device enrolled before the gate was switched on (or whose test
  // designation expired/was removed) stops syncing too; logout/revoke
  // deliberately bypass this so revocation always works.
  await requireTestAccountIfGated(
    sql,
    settings,
    auth.actor,
    nowOf(options),
    auth.device.id,
  );
  return { auth, settings, secret: nativeSyncSecret(env) };
}

/**
 * Rotate the device token with overlap grace and renew the offline grant,
 * capabilities and scope versions. The token presented becomes the grace
 * token, so a lost refresh response can be retried with the same token
 * inside the grace window instead of stranding the device.
 */
export async function nativeRefresh(sql: Sql, token: string, options: NativeSyncOptions = {}) {
  const nowMs = nowOf(options);
  const { auth, settings, secret } = await requireEnabledDevice(sql, token, options);
  await checkNativeRateLimit(sql, "refresh", auth.device.id, secret, nowMs);
  const { actor, device } = auth;
  const createdMs = toMs(device.created_at) ?? nowMs;
  const expiresMs = tokenExpiryMs(actor, createdMs, nowMs);
  if (expiresMs <= nowMs) throw deviceTokenInvalid();
  const scope = await loadActorScope(sql, actor);
  const deviceToken = randomBytes(32).toString("base64url");
  const grant = issueGrant(secret, settings, actor, scope, device.id, nowMs);
  await sql.query(
    `update native_devices set
       previous_token_hash = $2, previous_token_valid_until = $3,
       token_hash = $4, token_issued_at = $5, token_expires_at = $6,
       offline_grant_id = $7, offline_grant_valid_until = $8,
       data_scope_version = $9, capability_version = $10,
       last_seen_at = $5, updated_at = now()
     where id = $1 and revoked_at is null`,
    [
      device.id,
      sha256Hex(token),
      new Date(nowMs + NATIVE_TOKEN_ROTATION_GRACE_MS).toISOString(),
      sha256Hex(deviceToken),
      new Date(nowMs).toISOString(),
      new Date(expiresMs).toISOString(),
      grant.grantId,
      grant.validUntil,
      scope.dataScopeVersion,
      scope.capabilityVersion,
    ],
  );
  await auditDeviceEvent(sql, device.id, actor.id, "refreshed", {
    role: actor.role,
    viaPreviousToken: auth.usedPreviousToken,
  });
  const state = await syncState(sql);
  return {
    deviceId: device.id,
    deviceToken,
    tokenExpiresAt: new Date(expiresMs).toISOString(),
    actor: actorProfile(actor),
    capabilities: capabilitiesProfile(actor, scope),
    dataScopeVersion: scope.dataScopeVersion,
    capabilityVersion: scope.capabilityVersion,
    offlineGrant: grant,
    sync: {
      epoch: state.epoch,
      highWaterSeq: state.highWaterSeq,
      protocolVersion: NATIVE_SYNC_PROTOCOL_VERSION,
      registryVersion: NATIVE_SYNC_REGISTRY_VERSION,
    },
  };
}

/**
 * Cheap reconnect authorisation check: fresh actor/capabilities/scope
 * versions, grant renewal and directives (`rescope_required`,
 * `capabilities_changed`, `rotate_token`). No school records are returned.
 */
export async function nativeMe(sql: Sql, token: string, options: NativeSyncOptions = {}) {
  const nowMs = nowOf(options);
  const { auth, settings, secret } = await requireEnabledDevice(sql, token, options);
  await checkNativeRateLimit(sql, "me", auth.device.id, secret, nowMs);
  const { actor, device } = auth;
  const scope = await loadActorScope(sql, actor);
  const directives: string[] = [];
  if (device.data_scope_version && device.data_scope_version !== scope.dataScopeVersion) {
    directives.push("rescope_required");
    await auditDeviceEvent(sql, device.id, actor.id, "scope_changed", {
      role: actor.role,
    });
  }
  if (device.capability_version && device.capability_version !== scope.capabilityVersion) {
    directives.push("capabilities_changed");
  }
  const issuedMs = toMs(device.token_issued_at) ?? nowMs;
  if (auth.usedPreviousToken || nowMs - issuedMs > ROTATE_DIRECTIVE_AFTER_MS) {
    directives.push("rotate_token");
  }
  const grant = issueGrant(secret, settings, actor, scope, device.id, nowMs);
  await sql.query(
    `update native_devices set offline_grant_id = $2, offline_grant_valid_until = $3,
       data_scope_version = $4, capability_version = $5, last_seen_at = $6,
       updated_at = now()
     where id = $1 and revoked_at is null`,
    [
      device.id,
      grant.grantId,
      grant.validUntil,
      scope.dataScopeVersion,
      scope.capabilityVersion,
      new Date(nowMs).toISOString(),
    ],
  );
  const state = await syncState(sql);
  return {
    deviceId: device.id,
    actor: actorProfile(actor),
    capabilities: capabilitiesProfile(actor, scope),
    dataScopeVersion: scope.dataScopeVersion,
    capabilityVersion: scope.capabilityVersion,
    offlineGrant: grant,
    directives,
    sync: {
      epoch: state.epoch,
      highWaterSeq: state.highWaterSeq,
      protocolVersion: NATIVE_SYNC_PROTOCOL_VERSION,
      registryVersion: NATIVE_SYNC_REGISTRY_VERSION,
    },
  };
}

async function revokeDeviceRows(
  sql: Sql,
  rows: { id: string; owner_id: string }[],
  revokedBy: string,
  reason: string,
): Promise<number> {
  let revoked = 0;
  for (const row of rows) {
    const updated = await sql.query<{ id: string }>(
      `update native_devices set revoked_at = now(), revoked_by = $2,
         revoke_reason = $3, updated_at = now()
       where id = $1 and revoked_at is null returning id`,
      [row.id, revokedBy, reason],
    );
    if (updated[0]) {
      revoked += 1;
      await auditDeviceEvent(sql, row.id, row.owner_id, "revoked", { reason });
    }
  }
  return revoked;
}

/**
 * Revoke this device server-side. Allowed even while the sync kill switch
 * is off: revocation must never depend on the feature being enabled.
 */
export async function nativeLogout(sql: Sql, token: string, options: NativeSyncOptions = {}) {
  const auth = await authenticateNativeDevice(sql, token, options);
  await revokeDeviceRows(
    sql,
    [{ id: auth.device.id, owner_id: auth.actor.id }],
    auth.actor.id,
    "logout",
  );
  return { ok: true, deviceId: auth.device.id };
}

function deviceProfile(row: NativeDeviceRow, currentDeviceId: string) {
  return {
    deviceId: row.id,
    ownerId: row.owner_id,
    name: row.name,
    platform: row.platform,
    appVersionCode: row.app_version_code,
    protocolVersion: row.protocol_version,
    isCurrent: row.id === currentDeviceId,
    createdAt: iso(row.created_at),
    lastSeenAt: iso(row.last_seen_at),
    lastSyncAt: iso(row.last_sync_at),
    tokenExpiresAt: iso(row.token_expires_at),
    offlineGrantValidUntil: iso(row.offline_grant_valid_until),
    revokedAt: iso(row.revoked_at),
  };
}

function canManageDevices(actor: Me): boolean {
  return actor.role === "super_admin" || (isAdmin(actor.role) && can(actor, "staff"));
}

/** Own devices; super admin / staff-privileged admin may list by owner. */
export async function listNativeDevices(
  sql: Sql,
  token: string,
  ownerId: string | undefined,
  options: NativeSyncOptions = {},
) {
  const nowMs = nowOf(options);
  const auth = await authenticateNativeDevice(sql, token, options);
  await checkNativeRateLimit(
    sql,
    "devices",
    auth.device.id,
    nativeSyncSecret(envOf(options)),
    nowMs,
  );
  const targetOwner =
    ownerId && canManageDevices(auth.actor) ? ownerId : auth.actor.id;
  const rows = await sql.query<NativeDeviceRow>(
    `select ${DEVICE_COLUMNS} from native_devices
      where owner_id = $1 order by created_at desc limit 100`,
    [targetOwner],
  );
  return { devices: rows.map((row) => deviceProfile(row, auth.device.id)) };
}

/** Revoke one device: own, or any device for super admin / staff admin. */
export async function revokeNativeDevice(
  sql: Sql,
  token: string,
  deviceId: string,
  options: NativeSyncOptions = {},
) {
  const nowMs = nowOf(options);
  const auth = await authenticateNativeDevice(sql, token, options);
  await checkNativeRateLimit(
    sql,
    "devices",
    auth.device.id,
    nativeSyncSecret(envOf(options)),
    nowMs,
  );
  if (!/^dev_[A-Za-z0-9_-]{1,80}$/.test(deviceId)) {
    throw new NativeSyncError("DEVICE_NOT_FOUND", "That device was not found.");
  }
  const rows = await sql.query<{ id: string; owner_id: string; revoked_at: Date | string | null }>(
    "select id, owner_id, revoked_at from native_devices where id = $1",
    [deviceId],
  );
  const row = rows[0];
  // Non-owned devices are indistinguishable from missing ones.
  if (!row || (row.owner_id !== auth.actor.id && !canManageDevices(auth.actor))) {
    throw new NativeSyncError("DEVICE_NOT_FOUND", "That device was not found.");
  }
  const revoked = await revokeDeviceRows(
    sql,
    [{ id: row.id, owner_id: row.owner_id }],
    auth.actor.id,
    row.id === auth.device.id ? "logout" : "revoked_by_owner_or_admin",
  );
  return { ok: true, deviceId: row.id, alreadyRevoked: revoked === 0 };
}

/**
 * Revoke every active device for the actor (lost-phone recovery), or for a
 * target owner when the actor is super admin / staff-privileged admin.
 */
export async function revokeAllNativeDevices(
  sql: Sql,
  token: string,
  input: unknown,
  options: NativeSyncOptions = {},
) {
  const nowMs = nowOf(options);
  const auth = await authenticateNativeDevice(sql, token, options);
  await checkNativeRateLimit(
    sql,
    "devices",
    auth.device.id,
    nativeSyncSecret(envOf(options)),
    nowMs,
  );
  const record =
    input === undefined || input === null
      ? {}
      : strictObject(input, ["ownerId"], "revoke-all");
  const requestedOwner = optionalString(record, "ownerId", 120, "revoke-all");
  const targetOwner =
    requestedOwner && canManageDevices(auth.actor) ? requestedOwner : auth.actor.id;
  const rows = await sql.query<{ id: string; owner_id: string }>(
    "select id, owner_id from native_devices where owner_id = $1 and revoked_at is null",
    [targetOwner],
  );
  const revoked = await revokeDeviceRows(sql, rows, auth.actor.id, "revoke_all");
  return { ok: true, ownerId: targetOwner, revokedCount: revoked };
}
