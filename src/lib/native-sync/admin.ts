import { randomBytes } from "node:crypto";
import type { Sql } from "../db.ts";
import { isTrueSuper } from "../school/actor.ts";
import type { Me, Role } from "../school/model.ts";
import {
  loadNativeSyncSettings,
  type NativeSyncEnv,
} from "./auth.ts";
import { NativeSyncError } from "./errors.ts";

/**
 * Native sync v2 admin visibility (Phase 1, package S9; design §2.8):
 * rendered by the super-admin Offline sync card in portal Settings
 * (`native-sync-admin-card.tsx`) through the server functions in
 * `api.ts`, and exercised by tests.
 *
 * Super-admin only (design S9 SA-only guards). Responses never contain
 * token hashes, installation hashes, passwords, or change-log payloads;
 * conflict rows expose entity/key/actor/device metadata only, not the
 * stored push response. Every mutation here writes a `school_audit_log`
 * row in the same transaction.
 */

function requireSuperAdmin(actor: Me): void {
  if (!isTrueSuper(actor)) {
    throw new NativeSyncError(
      "PERMISSION_DENIED",
      "Only the super admin can view or change native sync administration.",
    );
  }
}

async function auditAdminAction(
  tx: Sql,
  actor: Me,
  action: string,
  targetType: string,
  targetId: string,
  summary: string,
): Promise<void> {
  await tx.query(
    `insert into school_audit_log
       (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      `aud_${randomBytes(9).toString("hex")}`,
      actor.id,
      actor.fullName,
      actor.role,
      action,
      targetType,
      targetId.slice(0, 180),
      summary.slice(0, 500),
    ],
  );
}

/**
 * JSON value as stored in `native_device_events.detail`. A concrete
 * serializable type (not `Record<string, unknown>`) so the admin overview
 * can cross the TanStack Start server-function boundary, whose strict
 * serializability check rejects `unknown`-valued records.
 */
export type NativeSyncJsonValue =
  | string
  | number
  | boolean
  | null
  | NativeSyncJsonValue[]
  | { [key: string]: NativeSyncJsonValue };

/**
 * Admin overview shape. A type alias (not an interface) for the same
 * server-function serializability reason: interfaces have no implicit
 * index signature and fail TanStack Start's strict output check.
 */
export type NativeSyncAdminOverview = {
  settings: {
    syncEnabled: boolean;
    dbSyncEnabled: boolean;
    envKillSwitch: boolean;
    enrolment: Record<Role, boolean>;
    enrolmentFlags: Record<Role, boolean>;
    enrolmentTestAccountsOnly: boolean;
    offlineWindowStaffDays: number;
    offlineWindowFamilyDays: number;
    minProtocolVersion: number;
    minAppVersionCode: number;
    changeLogRetentionDays: number;
  };
  state: {
    epoch: number;
    minAvailableSeq: number;
    registryVersion: number;
    highWaterSeq: number;
  };
  counts: {
    devicesActive: number;
    devicesRevoked: number;
    changeLogRows: number;
    rowStateRows: number;
    rowStateTombstones: number;
    ledgerConflicts: number;
    ledgerRejected: number;
    testAccounts: number;
  };
  devices: {
    deviceId: string;
    ownerId: string;
    ownerName: string;
    ownerRole: string;
    name: string;
    platform: string;
    appVersionCode: number | null;
    protocolVersion: number;
    bootstrapEpoch: number | null;
    lastAckedSeq: number;
    lastSeenAt: string | null;
    lastSyncAt: string | null;
    tokenExpiresAt: string | null;
    offlineGrantValidUntil: string | null;
    revokedAt: string | null;
    revokeReason: string | null;
    createdAt: string | null;
  }[];
  recentEvents: {
    id: number;
    deviceId: string | null;
    ownerId: string | null;
    eventType: string;
    detail: Record<string, NativeSyncJsonValue>;
    createdAt: string | null;
  }[];
  recentConflicts: {
    operationId: string;
    actorId: string;
    deviceId: string | null;
    entity: string;
    key: string;
    createdAt: string | null;
    updatedAt: string | null;
  }[];
  testAccounts: {
    userId: string;
    fullName: string;
    email: string;
    role: string;
    active: boolean;
    designatedBy: string | null;
    note: string;
    expiresAt: string | null;
    createdAt: string | null;
  }[];
};

function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

async function count(sql: Sql, query: string, params: unknown[] = []): Promise<number> {
  const rows = await sql.query<{ n: number | string }>(query, params);
  return Number(rows[0]?.n ?? 0);
}

/**
 * One super-admin snapshot: effective settings (including the
 * test-accounts-only gate), epoch/retention floor/high-water, device
 * counts and list, recent device events, recent push conflicts,
 * designated test accounts, and row-state/change-log health counts.
 */
export async function getNativeSyncAdminOverview(
  sql: Sql,
  actor: Me,
  env: NativeSyncEnv = process.env,
): Promise<NativeSyncAdminOverview> {
  requireSuperAdmin(actor);
  const settings = await loadNativeSyncSettings(sql, env);
  const stateRows = await sql.query<{
    epoch: number | string;
    min_available_seq: number | string;
    registry_version: number | string;
  }>("select epoch, min_available_seq, registry_version from native_sync_state where id = 1");
  const highRows = await sql.query<{ high: number | string | null }>(
    "select max(seq) as high from native_sync_change_log",
  );

  const devices = await sql.query<{
    id: string;
    owner_id: string;
    owner_name: string;
    owner_role: string;
    name: string;
    platform: string;
    app_version_code: number | null;
    protocol_version: number;
    bootstrap_epoch: number | string | null;
    last_acked_seq: number | string;
    last_seen_at: Date | string | null;
    last_sync_at: Date | string | null;
    token_expires_at: Date | string | null;
    offline_grant_valid_until: Date | string | null;
    revoked_at: Date | string | null;
    revoke_reason: string | null;
    created_at: Date | string;
  }>(
    `select d.id, d.owner_id, u.full_name as owner_name, u.role as owner_role,
            d.name, d.platform, d.app_version_code, d.protocol_version,
            d.bootstrap_epoch, d.last_acked_seq, d.last_seen_at, d.last_sync_at,
            d.token_expires_at, d.offline_grant_valid_until, d.revoked_at,
            d.revoke_reason, d.created_at
       from native_devices d join users u on u.id = d.owner_id
      order by d.created_at desc limit 200`,
  );
  const events = await sql.query<{
    id: number | string;
    device_id: string | null;
    owner_id: string | null;
    event_type: string;
    detail: Record<string, unknown>;
    created_at: Date | string;
  }>(
    `select id, device_id, owner_id, event_type, detail, created_at
       from native_device_events order by id desc limit 50`,
  );
  const conflicts = await sql.query<{
    operation_id: string;
    actor_id: string;
    device_id: string | null;
    entity_type: string;
    entity_key: string;
    created_at: Date | string;
    updated_at: Date | string;
  }>(
    `select operation_id, actor_id, device_id, entity_type,
            entity_id as entity_key, created_at, updated_at
       from local_first_operation_ledger
      where school_id = 1 and status = 'conflict'
      order by updated_at desc limit 50`,
  );
  const testAccounts = await sql.query<{
    user_id: string;
    full_name: string;
    email: string;
    role: string;
    active: boolean;
    designated_by: string | null;
    note: string;
    expires_at: Date | string | null;
    created_at: Date | string;
  }>(
    `select t.user_id, u.full_name, u.email, u.role, u.active,
            t.designated_by, t.note, t.expires_at, t.created_at
       from native_sync_test_accounts t join users u on u.id = t.user_id
      order by t.created_at`,
  );

  return {
    settings: {
      syncEnabled: settings.syncEnabled,
      dbSyncEnabled: settings.dbSyncEnabled,
      envKillSwitch: settings.envKillSwitch,
      enrolment: settings.enrolment,
      enrolmentFlags: settings.enrolmentFlags,
      enrolmentTestAccountsOnly: settings.enrolmentTestAccountsOnly,
      offlineWindowStaffDays: settings.offlineWindowStaffDays,
      offlineWindowFamilyDays: settings.offlineWindowFamilyDays,
      minProtocolVersion: settings.minProtocolVersion,
      minAppVersionCode: settings.minAppVersionCode,
      changeLogRetentionDays: settings.changeLogRetentionDays,
    },
    state: {
      epoch: stateRows[0] ? Number(stateRows[0].epoch) : 1,
      minAvailableSeq: stateRows[0] ? Number(stateRows[0].min_available_seq) : 0,
      registryVersion: stateRows[0] ? Number(stateRows[0].registry_version) : 1,
      highWaterSeq: highRows[0]?.high != null ? Number(highRows[0].high) : 0,
    },
    counts: {
      devicesActive: await count(
        sql,
        "select count(*) as n from native_devices where revoked_at is null",
      ),
      devicesRevoked: await count(
        sql,
        "select count(*) as n from native_devices where revoked_at is not null",
      ),
      changeLogRows: await count(sql, "select count(*) as n from native_sync_change_log"),
      rowStateRows: await count(sql, "select count(*) as n from native_sync_row_state"),
      rowStateTombstones: await count(
        sql,
        "select count(*) as n from native_sync_row_state where deleted_at is not null",
      ),
      ledgerConflicts: await count(
        sql,
        "select count(*) as n from local_first_operation_ledger where school_id = 1 and status = 'conflict'",
      ),
      ledgerRejected: await count(
        sql,
        "select count(*) as n from local_first_operation_ledger where school_id = 1 and status = 'rejected'",
      ),
      testAccounts: testAccounts.length,
    },
    devices: devices.map((row) => ({
      deviceId: row.id,
      ownerId: row.owner_id,
      ownerName: row.owner_name,
      ownerRole: row.owner_role,
      name: row.name,
      platform: row.platform,
      appVersionCode: row.app_version_code,
      protocolVersion: row.protocol_version,
      bootstrapEpoch: row.bootstrap_epoch != null ? Number(row.bootstrap_epoch) : null,
      lastAckedSeq: Number(row.last_acked_seq),
      lastSeenAt: iso(row.last_seen_at),
      lastSyncAt: iso(row.last_sync_at),
      tokenExpiresAt: iso(row.token_expires_at),
      offlineGrantValidUntil: iso(row.offline_grant_valid_until),
      revokedAt: iso(row.revoked_at),
      revokeReason: row.revoke_reason,
      createdAt: iso(row.created_at),
    })),
    recentEvents: events.map((row) => ({
      id: Number(row.id),
      deviceId: row.device_id,
      ownerId: row.owner_id,
      eventType: row.event_type,
      detail: (row.detail ?? {}) as Record<string, NativeSyncJsonValue>,
      createdAt: iso(row.created_at),
    })),
    recentConflicts: conflicts.map((row) => ({
      operationId: row.operation_id,
      actorId: row.actor_id,
      deviceId: row.device_id,
      entity: row.entity_type,
      key: row.entity_key,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
    testAccounts: testAccounts.map((row) => ({
      userId: row.user_id,
      fullName: row.full_name,
      email: row.email,
      role: row.role,
      active: row.active,
      designatedBy: row.designated_by,
      note: row.note,
      expiresAt: iso(row.expires_at),
      createdAt: iso(row.created_at),
    })),
  };
}

export type DesignateTestAccountInput = {
  userId: string;
  note?: string;
  /** ISO timestamp; omit/null for no expiry (prefer a dated test window). */
  expiresAt?: string | null;
};

/**
 * Designate an existing active account as a native-sync test account.
 * This never creates an account and never touches a password; while the
 * test-accounts-only gate is on, designation is what lets this account
 * enrol/sync and keeps every non-designated account closed.
 */
export async function designateNativeSyncTestAccount(
  sql: Sql,
  actor: Me,
  input: DesignateTestAccountInput,
) {
  requireSuperAdmin(actor);
  const userId = String(input.userId ?? "").trim();
  if (!userId || userId.length > 120) {
    throw new NativeSyncError("VALIDATION_FAILED", "Choose the test account to designate.");
  }
  const note = String(input.note ?? "").trim().slice(0, 200);
  let expiresAt: string | null = null;
  if (input.expiresAt) {
    const parsed = new Date(input.expiresAt);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      throw new NativeSyncError(
        "VALIDATION_FAILED",
        "Test-account expiry must be a future date and time.",
      );
    }
    expiresAt = parsed.toISOString();
  }
  const users = await sql.query<{ id: string; role: string; active: boolean }>(
    "select id, role, active from users where id = $1",
    [userId],
  );
  if (!users[0]) {
    throw new NativeSyncError("VALIDATION_FAILED", "That account was not found.");
  }
  if (!users[0].active) {
    throw new NativeSyncError(
      "VALIDATION_FAILED",
      "Enable the account before designating it as a test account.",
    );
  }
  await sql.transaction(async (tx) => {
    await tx.query(
      `insert into native_sync_test_accounts (user_id, designated_by, note, expires_at)
       values ($1, $2, $3, $4)
       on conflict (user_id) do update
         set designated_by = excluded.designated_by, note = excluded.note,
             expires_at = excluded.expires_at, updated_at = now()`,
      [userId, actor.id, note, expiresAt],
    );
    await auditAdminAction(
      tx,
      actor,
      "native_sync_test_account_designated",
      "user",
      userId,
      `Designated ${users[0].role} account as a native-sync test account${expiresAt ? ` until ${expiresAt}` : ""}.`,
    );
  });
  return { ok: true, userId, role: users[0].role, expiresAt };
}

/** Remove a test-account designation; the account can no longer enrol/sync while the gate is on. */
export async function removeNativeSyncTestAccount(sql: Sql, actor: Me, userId: string) {
  requireSuperAdmin(actor);
  const target = String(userId ?? "").trim();
  if (!target) {
    throw new NativeSyncError("VALIDATION_FAILED", "Choose the test account to remove.");
  }
  const removed = await sql.transaction(async (tx) => {
    const rows = await tx.query<{ user_id: string }>(
      "delete from native_sync_test_accounts where user_id = $1 returning user_id",
      [target],
    );
    if (rows[0]) {
      await auditAdminAction(
        tx,
        actor,
        "native_sync_test_account_removed",
        "user",
        target,
        "Removed native-sync test-account designation.",
      );
    }
    return rows.length;
  });
  return { ok: true, userId: target, removed: removed > 0 };
}

export type NativeSyncSettingsPatch = {
  syncEnabled?: boolean;
  enrolmentTestAccountsOnly?: boolean;
  enrolment?: Partial<Record<Role, boolean>>;
  offlineWindowStaffDays?: number;
  offlineWindowFamilyDays?: number;
  minProtocolVersion?: number;
  minAppVersionCode?: number;
  changeLogRetentionDays?: number;
};

const ENROLMENT_COLUMNS: Record<Role, string> = {
  super_admin: "enrolment_super_admin",
  admin: "enrolment_admin",
  teacher: "enrolment_teacher",
  parent: "enrolment_parent",
  student: "enrolment_student",
};

function checkedBool(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new NativeSyncError("VALIDATION_FAILED", `${label} must be true or false.`);
  }
  return value;
}

function checkedInt(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new NativeSyncError(
      "VALIDATION_FAILED",
      `${label} must be a whole number between ${min} and ${max}.`,
    );
  }
  return value;
}

/**
 * Super-admin settings editor (S9). Only the fields present in the patch
 * change; nothing here flips a production default by itself -- the super
 * admin must explicitly pass each value from the portal, and the
 * `NATIVE_SYNC_ENABLED=false` kill switch still overrides `syncEnabled`.
 * Audited with the changed field names.
 */
export async function updateNativeSyncSettings(
  sql: Sql,
  actor: Me,
  patch: NativeSyncSettingsPatch,
  env: NativeSyncEnv = process.env,
) {
  requireSuperAdmin(actor);
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new NativeSyncError("VALIDATION_FAILED", "Invalid native sync settings.");
  }
  const sets: string[] = [];
  const params: unknown[] = [];
  const changed: string[] = [];
  const add = (column: string, value: unknown, label: string) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
    changed.push(label);
  };
  if (patch.syncEnabled !== undefined) {
    add("sync_enabled", checkedBool(patch.syncEnabled, "Sync enabled"), "syncEnabled");
  }
  if (patch.enrolmentTestAccountsOnly !== undefined) {
    add(
      "enrolment_test_accounts_only",
      checkedBool(patch.enrolmentTestAccountsOnly, "Test accounts only"),
      "enrolmentTestAccountsOnly",
    );
  }
  if (patch.enrolment !== undefined) {
    if (!patch.enrolment || typeof patch.enrolment !== "object") {
      throw new NativeSyncError("VALIDATION_FAILED", "Invalid enrolment flags.");
    }
    for (const [role, value] of Object.entries(patch.enrolment)) {
      const column = ENROLMENT_COLUMNS[role as Role];
      if (!column) {
        throw new NativeSyncError("VALIDATION_FAILED", `Unknown enrolment role ${role}.`);
      }
      add(column, checkedBool(value, `Enrolment ${role}`), `enrolment.${role}`);
    }
  }
  if (patch.offlineWindowStaffDays !== undefined) {
    add(
      "offline_window_staff_days",
      checkedInt(patch.offlineWindowStaffDays, "Staff offline window", 1, 365),
      "offlineWindowStaffDays",
    );
  }
  if (patch.offlineWindowFamilyDays !== undefined) {
    add(
      "offline_window_family_days",
      checkedInt(patch.offlineWindowFamilyDays, "Family offline window", 1, 365),
      "offlineWindowFamilyDays",
    );
  }
  if (patch.minProtocolVersion !== undefined) {
    add(
      "min_protocol_version",
      checkedInt(patch.minProtocolVersion, "Minimum protocol version", 1, 100),
      "minProtocolVersion",
    );
  }
  if (patch.minAppVersionCode !== undefined) {
    add(
      "min_app_version_code",
      checkedInt(patch.minAppVersionCode, "Minimum app version", 0, 2_147_483_647),
      "minAppVersionCode",
    );
  }
  if (patch.changeLogRetentionDays !== undefined) {
    add(
      "change_log_retention_days",
      checkedInt(patch.changeLogRetentionDays, "Change-log retention days", 1, 3650),
      "changeLogRetentionDays",
    );
  }
  if (sets.length === 0) {
    throw new NativeSyncError("VALIDATION_FAILED", "No native sync settings were changed.");
  }
  params.push(actor.id);
  await sql.transaction(async (tx) => {
    await tx.query(
      `insert into native_sync_settings (id) values (1) on conflict (id) do nothing`,
    );
    await tx.query(
      `update native_sync_settings set ${sets.join(", ")},
         updated_by = $${params.length}, updated_at = now() where id = 1`,
      params,
    );
    await auditAdminAction(
      tx,
      actor,
      "native_sync_settings_updated",
      "native_sync_settings",
      "1",
      `Native sync settings changed: ${changed.join(", ")}.`,
    );
  });
  return getNativeSyncAdminOverview(sql, actor, env);
}
