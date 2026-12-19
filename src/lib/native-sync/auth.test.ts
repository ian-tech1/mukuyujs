import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import {
  authenticateNativeDevice,
  listNativeDevices,
  nativeCapabilities,
  nativeLogin,
  nativeLogout,
  nativeMe,
  nativeRefresh,
  nativeSyncSecret,
  revokeAllNativeDevices,
  revokeNativeDevice,
  verifyOfflineGrant,
} from "./auth.ts";
import { NativeSyncError } from "./errors.ts";
import { checkNativeRateLimit } from "./ratelimit.ts";

/**
 * S3 native auth/devices tests on embedded PGlite (DATABASE_URL unset).
 * Schema is the minimal S1-shaped subset (foreign keys omitted; see
 * migrations 0062/0063). All accounts/passwords are fake test fixtures.
 */

function pgliteSql(pg: PGlite): Sql {
  const make = (runner: {
    query: (statement: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  }): Sql => {
    const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      let statement = strings[0];
      for (let index = 0; index < values.length; index += 1) {
        statement += `$${index + 1}${strings[index + 1]}`;
      }
      return runner.query(statement, values).then((result) => result.rows);
    }) as unknown as Sql;
    sql.query = async <T = Record<string, unknown>>(
      statement: string,
      params: unknown[] = [],
    ) => (await runner.query(statement, params)).rows as T[];
    sql.transaction = (work) =>
      pg.transaction(async (tx) => work(make(tx as never)));
    return sql;
  };
  return make(pg as never);
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

const ENV_ON = {
  NATIVE_SYNC_ENABLED: "true",
  SESSION_SECRET: "test-only-session-secret",
  NODE_ENV: "test",
};
const ENV_UNSET = { SESSION_SECRET: "test-only-session-secret", NODE_ENV: "test" };
const ENV_KILL = { ...ENV_UNSET, NATIVE_SYNC_ENABLED: "false" };

async function setup() {
  const pg = new PGlite();
  await pg.exec(`
    create table users (
      id text primary key, email text not null unique, password_hash text not null,
      full_name text not null, role text not null, active boolean not null default true,
      learner_id text, session_version int not null default 1,
      priv_settings boolean not null default false, priv_staff boolean not null default false,
      priv_import boolean not null default false, priv_calendar boolean not null default false,
      is_deputy boolean not null default false,
      delegated_responsibilities text[] not null default array['settings','staff','import','calendar'],
      must_change_password boolean not null default false);
    create table assignments (
      id text primary key, user_id text not null, kind text not null,
      grade_id text, stream_id text, subject_id text);
    create table parent_links (parent_user_id text not null, learner_id text not null,
      primary key (parent_user_id, learner_id));
    create table role_access_policy (id smallint primary key, policy_json jsonb not null);
    create table mark_controls (
      year_id text not null, term_id text not null, exam_id text not null,
      entry_allowed boolean not null default true, edit_allowed boolean not null default true,
      deadline_at timestamptz, admins_can_view_marks boolean,
      subject_teachers_can_view_marks boolean, class_teachers_can_view_marks boolean,
      primary key (year_id, term_id, exam_id));
    create table login_attempt_limits (
      key text primary key, window_started_at timestamptz not null default now(),
      failure_count int not null default 0, locked_until timestamptz,
      last_locked_at timestamptz, updated_at timestamptz not null default now());
    create table native_devices (
      id text primary key, owner_id text not null, installation_id_hash char(64) not null,
      name text not null default '', platform text not null default 'android',
      app_version_code int, protocol_version int not null default 1,
      token_hash char(64) not null unique, previous_token_hash char(64),
      previous_token_valid_until timestamptz,
      token_issued_at timestamptz not null default now(), token_expires_at timestamptz,
      offline_grant_id text, offline_grant_valid_until timestamptz,
      data_scope_version text, capability_version text, bootstrap_epoch bigint,
      last_acked_seq bigint not null default 0, last_seen_at timestamptz,
      last_sync_at timestamptz, revoked_at timestamptz, revoked_by text,
      revoke_reason text, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
    create unique index native_devices_owner_installation_active_idx
      on native_devices (owner_id, installation_id_hash) where revoked_at is null;
    create table native_sync_settings (
      id smallint primary key, sync_enabled boolean not null default false,
      enrolment_super_admin boolean not null default true,
      enrolment_admin boolean not null default true,
      enrolment_teacher boolean not null default false,
      enrolment_parent boolean not null default false,
      enrolment_test_accounts_only boolean not null default false,
      enrolment_student boolean not null default false,
      offline_window_staff_days int not null default 30,
      offline_window_family_days int not null default 14,
      min_protocol_version int not null default 1,
      min_app_version_code int not null default 0,
      change_log_retention_days int not null default 180);
    insert into native_sync_settings (id) values (1);
    create table native_sync_state (
      id smallint primary key, epoch bigint not null default 1,
      min_available_seq bigint not null default 0, registry_version int not null default 1);
    insert into native_sync_state (id) values (1);
    create table native_sync_change_log (seq bigserial primary key);
    create table native_device_events (
      id bigserial primary key, device_id text, owner_id text,
      event_type text not null, detail jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now());
    create table native_sync_rate_limits (
      bucket_key_hash char(64) not null, window_start timestamptz not null,
      request_count int not null default 0, expires_at timestamptz,
      updated_at timestamptz not null default now(),
      primary key (bucket_key_hash, window_start));
  `);
  const sql = pgliteSql(pg);
  const users: [string, string, string, boolean][] = [
    // id, email, role, mustChangePassword
    ["usr_sa", "sa@example.test", "super_admin", false],
    ["usr_admin", "admin@example.test", "admin", false],
    ["usr_teacher", "teacher@example.test", "teacher", false],
    ["usr_parent", "parent@example.test", "parent", false],
    ["usr_student", "student@example.test", "student", false],
    ["usr_newparent", "newparent@example.test", "parent", true],
    ["usr_disabled", "disabled@example.test", "teacher", false],
  ];
  for (const [id, email, role, mustChange] of users) {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, active,
         learner_id, must_change_password, priv_staff)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        email,
        hashPassword("correct-test-password"),
        `Test ${role}`,
        role,
        id !== "usr_disabled",
        role === "student" ? "lrn_self" : null,
        mustChange,
        id === "usr_admin",
      ],
    );
  }
  await sql.query(
    "insert into assignments (id, user_id, kind, grade_id, stream_id, subject_id) values ('asg_1','usr_teacher','subject_teacher','grd_1','str_1','sub_1')",
  );
  await sql.query(
    "insert into parent_links (parent_user_id, learner_id) values ('usr_parent','lrn_child1'), ('usr_parent','lrn_child2')",
  );
  return { pg, sql };
}

function loginInput(email: string, overrides: Record<string, unknown> = {}) {
  return {
    protocolVersion: 1,
    email,
    password: "correct-test-password",
    installationId: "install-0001",
    deviceName: "Test phone",
    appVersionCode: 100,
    platform: "android",
    ...overrides,
  };
}

async function enableSync(sql: Sql, roles: string[] = []) {
  const sets = roles.map((role) => `enrolment_${role} = true`).join(", ");
  await sql.query(
    `update native_sync_settings set sync_enabled = true${sets ? `, ${sets}` : ""} where id = 1`,
  );
}

function codeOf(error: unknown): string {
  assert.ok(error instanceof NativeSyncError, String(error));
  return error.code;
}

test("capabilities and login are closed by default (flags off)", async () => {
  const { pg, sql } = await setup();
  try {
    const caps = await nativeCapabilities(sql, { env: ENV_UNSET });
    assert.deepEqual(caps.enrolment, {
      super_admin: false,
      admin: false,
      teacher: false,
      parent: false,
      student: false,
    });
    assert.equal(caps.features.nativeAuth, false);
    assert.equal(caps.features.bootstrap, false);
    // Database settings govern: with the env var unset, the super admin
    // switching sync on in the portal is enough -- no env change needed.
    await enableSync(sql, ["teacher", "parent", "student"]);
    const caps2 = await nativeCapabilities(sql, { env: ENV_UNSET });
    assert.equal(caps2.enrolment.teacher, true);
    assert.equal(caps2.features.nativeAuth, true);
    assert.equal(caps2.enrolmentTestAccountsOnly, false, "fixture default; production default is true (0064)");
    // Only an explicit NATIVE_SYNC_ENABLED=false (kill switch) overrides
    // the database settings and closes everything again.
    const caps3 = await nativeCapabilities(sql, { env: ENV_KILL });
    assert.equal(caps3.enrolment.teacher, false);
    assert.equal(caps3.features.nativeAuth, false);
    await assert.rejects(
      nativeLogin(sql, loginInput("sa@example.test"), { env: ENV_KILL }),
      (error: unknown) => codeOf(error) === "SYNC_DISABLED",
    );
    // No device was created and no password was verified into a session.
    const devices = await sql.query("select id from native_devices");
    assert.equal(devices.length, 0);
  } finally {
    await pg.close();
  }
});

test("teacher/parent/student enrolment stays closed until their flag opens", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql);
    const caps = await nativeCapabilities(sql, { env: ENV_ON });
    assert.deepEqual(caps.enrolment, {
      super_admin: true,
      admin: true,
      teacher: false,
      parent: false,
      student: false,
    });
    for (const email of ["teacher@example.test", "parent@example.test", "student@example.test"]) {
      await assert.rejects(
        nativeLogin(sql, loginInput(email), { env: ENV_ON }),
        (error: unknown) =>
          codeOf(error) === "ENROLMENT_CLOSED_FOR_ROLE" &&
          (error as NativeSyncError).status === 403,
        email,
      );
    }
    // Opening the teacher flag admits the teacher, with assignment scope.
    await enableSync(sql, ["teacher"]);
    const teacher = await nativeLogin(sql, loginInput("teacher@example.test"), {
      env: ENV_ON,
    });
    assert.equal(teacher.actor.role, "teacher");
    assert.equal(teacher.capabilities.assignments.length, 1);
    assert.equal(teacher.offlineGrant.windowDays, 30);
    assert.ok(verifyOfflineGrant(teacher.offlineGrant, nativeSyncSecret(ENV_ON)));
  } finally {
    await pg.close();
  }
});

test("super admin enrols; token resolves a fresh actor; grant is signed", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql);
    const result = await nativeLogin(sql, loginInput("sa@example.test"), { env: ENV_ON });
    assert.match(result.deviceId, /^dev_/);
    assert.ok(result.deviceToken.length >= 40);
    assert.equal(result.actor.role, "super_admin");
    assert.ok(result.dataScopeVersion.length === 64);
    // Raw token / installation id are never stored.
    const rows = await sql.query<{ token_hash: string; installation_id_hash: string }>(
      "select token_hash, installation_id_hash from native_devices where id = $1",
      [result.deviceId],
    );
    assert.notEqual(rows[0].token_hash, result.deviceToken);
    assert.match(rows[0].token_hash, /^[a-f0-9]{64}$/);
    assert.match(rows[0].installation_id_hash, /^[a-f0-9]{64}$/);

    const auth = await authenticateNativeDevice(sql, result.deviceToken, { env: ENV_ON });
    assert.equal(auth.actor.id, "usr_sa");
    assert.equal(auth.usedPreviousToken, false);

    const me = await nativeMe(sql, result.deviceToken, { env: ENV_ON });
    assert.equal(me.actor.id, "usr_sa");
    assert.deepEqual(me.directives, []);

    const events = await sql.query<{ event_type: string }>(
      "select event_type from native_device_events order by id",
    );
    assert.deepEqual(events.map((e) => e.event_type), ["enrolled"]);
  } finally {
    await pg.close();
  }
});

test("wrong password and unknown email are generic; disabled is distinct only after a correct password", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["teacher"]);
    for (const input of [
      loginInput("sa@example.test", { password: "wrong-test-password" }),
      loginInput("nobody@example.test"),
      // Disabled account + wrong password: still generic, nothing leaks.
      loginInput("disabled@example.test", { password: "wrong-test-password" }),
    ]) {
      await assert.rejects(
        nativeLogin(sql, input, { env: ENV_ON, ip: "203.0.113.9" }),
        (error: unknown) =>
          codeOf(error) === "INVALID_CREDENTIALS" &&
          (error as NativeSyncError).status === 401,
      );
    }
    // Disabled account + correct password: distinct code, as in the portal.
    await assert.rejects(
      nativeLogin(sql, loginInput("disabled@example.test"), {
        env: ENV_ON,
        ip: "203.0.113.9",
      }),
      (error: unknown) =>
        codeOf(error) === "ACCOUNT_DISABLED" &&
        (error as NativeSyncError).status === 403,
    );
    assert.equal((await sql.query("select id from native_devices")).length, 0);
    const events = await sql.query<{ event_type: string; detail: { reason: string } }>(
      "select event_type, detail from native_device_events order by id",
    );
    assert.equal(events.length, 4);
    assert.ok(events.every((e) => e.event_type === "login_failed"));
    assert.deepEqual(
      events.map((e) => e.detail.reason),
      [
        "invalid_credentials",
        "invalid_credentials",
        "invalid_credentials",
        "account_disabled",
      ],
    );
    // Shared login limiter counted the failures (hashed keys only).
    const limits = await sql.query<{ key: string }>("select key from login_attempt_limits");
    assert.ok(limits.length >= 2);
    assert.ok(limits.every((row) => !row.key.includes("@")));
  } finally {
    await pg.close();
  }
});

test("repeated wrong passwords lock native login with RATE_LIMITED", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["teacher"]);
    // Account limit is 5 failures / 15 minutes (shared with the portal).
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await assert.rejects(
        nativeLogin(
          sql,
          loginInput("teacher@example.test", { password: "wrong-test-password" }),
          { env: ENV_ON, ip: "203.0.113.10" },
        ),
        (error: unknown) => codeOf(error) === "INVALID_CREDENTIALS",
      );
    }
    // Even the correct password is refused while locked, with retry-after.
    await assert.rejects(
      nativeLogin(sql, loginInput("teacher@example.test"), {
        env: ENV_ON,
        ip: "203.0.113.10",
      }),
      (error: unknown) =>
        codeOf(error) === "RATE_LIMITED" &&
        (error as NativeSyncError).status === 429 &&
        ((error as NativeSyncError).retryAfterSeconds ?? 0) > 0,
    );
    assert.equal((await sql.query("select id from native_devices")).length, 0);
  } finally {
    await pg.close();
  }
});

test("must-change-password accounts get no token", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["parent"]);
    await assert.rejects(
      nativeLogin(sql, loginInput("newparent@example.test"), { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "PASSWORD_CHANGE_REQUIRED",
    );
    assert.equal((await sql.query("select id from native_devices")).length, 0);
  } finally {
    await pg.close();
  }
});

test("refresh rotates with grace; old token dies after grace; revoked/expired fail", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql);
    const login = await nativeLogin(sql, loginInput("admin@example.test"), { env: ENV_ON });
    const refreshed = await nativeRefresh(sql, login.deviceToken, { env: ENV_ON });
    assert.notEqual(refreshed.deviceToken, login.deviceToken);
    // Previous token works inside the grace window (lost-response retry).
    const viaGrace = await authenticateNativeDevice(sql, login.deviceToken, { env: ENV_ON });
    assert.equal(viaGrace.usedPreviousToken, true);
    // After grace it is indistinguishable from an unknown token.
    await sql.query(
      "update native_devices set previous_token_valid_until = now() - interval '1 minute' where id = $1",
      [login.deviceId],
    );
    await assert.rejects(
      authenticateNativeDevice(sql, login.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
    // Current token still works, then expiry kills it.
    await authenticateNativeDevice(sql, refreshed.deviceToken, { env: ENV_ON });
    await sql.query(
      "update native_devices set token_expires_at = now() - interval '1 minute' where id = $1",
      [login.deviceId],
    );
    await assert.rejects(
      authenticateNativeDevice(sql, refreshed.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
    // Revoked token fails the same way.
    await sql.query(
      "update native_devices set token_expires_at = now() + interval '1 day', revoked_at = now() where id = $1",
      [login.deviceId],
    );
    await assert.rejects(
      nativeMe(sql, refreshed.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
    const events = await sql.query<{ event_type: string }>(
      "select event_type from native_device_events order by id",
    );
    assert.deepEqual(events.map((e) => e.event_type), ["enrolled", "refreshed"]);
  } finally {
    await pg.close();
  }
});

test("logout, device list, revoke and revoke-all enforce ownership", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["teacher"]);
    const teacher = await nativeLogin(sql, loginInput("teacher@example.test"), {
      env: ENV_ON,
    });
    const admin = await nativeLogin(
      sql,
      loginInput("admin@example.test", { installationId: "install-0002" }),
      { env: ENV_ON },
    );
    // Teacher sees only own devices and cannot revoke the admin's device.
    const own = await listNativeDevices(sql, teacher.deviceToken, undefined, { env: ENV_ON });
    assert.equal(own.devices.length, 1);
    assert.equal(own.devices[0].isCurrent, true);
    await assert.rejects(
      revokeNativeDevice(sql, teacher.deviceToken, admin.deviceId, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_NOT_FOUND",
    );
    // Staff-privileged admin may list and revoke the teacher's device.
    const teachers = await listNativeDevices(sql, admin.deviceToken, "usr_teacher", {
      env: ENV_ON,
    });
    assert.equal(teachers.devices.length, 1);
    const revoked = await revokeNativeDevice(sql, admin.deviceToken, teacher.deviceId, {
      env: ENV_ON,
    });
    assert.equal(revoked.alreadyRevoked, false);
    await assert.rejects(
      authenticateNativeDevice(sql, teacher.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
    // Logout revokes the current device even with the kill switch off.
    await nativeLogout(sql, admin.deviceToken, { env: ENV_UNSET });
    await assert.rejects(
      authenticateNativeDevice(sql, admin.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
    const events = await sql.query<{ event_type: string }>(
      "select event_type from native_device_events where event_type = 'revoked'",
    );
    assert.equal(events.length, 2);
  } finally {
    await pg.close();
  }
});

test("revoke-all revokes every active device of the actor", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql);
    const first = await nativeLogin(sql, loginInput("sa@example.test"), { env: ENV_ON });
    const second = await nativeLogin(
      sql,
      loginInput("sa@example.test", { installationId: "install-0002" }),
      { env: ENV_ON },
    );
    const result = await revokeAllNativeDevices(sql, first.deviceToken, {}, { env: ENV_ON });
    assert.equal(result.revokedCount, 2);
    await assert.rejects(
      authenticateNativeDevice(sql, second.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
  } finally {
    await pg.close();
  }
});

test("a second account on the same installation supersedes the first device", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["teacher"]);
    const teacher = await nativeLogin(sql, loginInput("teacher@example.test"), {
      env: ENV_ON,
    });
    const admin = await nativeLogin(sql, loginInput("admin@example.test"), { env: ENV_ON });
    assert.notEqual(admin.deviceId, teacher.deviceId);
    await assert.rejects(
      authenticateNativeDevice(sql, teacher.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "DEVICE_TOKEN_INVALID",
    );
    const events = await sql.query<{ detail: { reason?: string } }>(
      "select detail from native_device_events where event_type = 'revoked'",
    );
    assert.equal(events[0].detail.reason, "superseded");
  } finally {
    await pg.close();
  }
});

test("re-enrolment on the same installation rotates instead of duplicating", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql);
    const first = await nativeLogin(sql, loginInput("sa@example.test"), { env: ENV_ON });
    const second = await nativeLogin(sql, loginInput("sa@example.test"), { env: ENV_ON });
    assert.equal(second.deviceId, first.deviceId);
    assert.notEqual(second.deviceToken, first.deviceToken);
    assert.equal((await sql.query("select id from native_devices")).length, 1);
    // The earlier token is inside its rotation grace.
    const viaGrace = await authenticateNativeDevice(sql, first.deviceToken, { env: ENV_ON });
    assert.equal(viaGrace.usedPreviousToken, true);
  } finally {
    await pg.close();
  }
});

test("parent scope handshake carries linked learners and the 14-day window", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["parent"]);
    const parent = await nativeLogin(sql, loginInput("parent@example.test"), { env: ENV_ON });
    assert.deepEqual(parent.capabilities.linkedLearnerIds, ["lrn_child1", "lrn_child2"]);
    assert.equal(parent.offlineGrant.windowDays, 14);
    // Scope version changes when links change -> rescope directive on /me.
    await sql.query("delete from parent_links where learner_id = 'lrn_child2'");
    const me = await nativeMe(sql, parent.deviceToken, { env: ENV_ON });
    assert.ok(me.directives.includes("rescope_required"));
    assert.notEqual(me.dataScopeVersion, parent.dataScopeVersion);
  } finally {
    await pg.close();
  }
});

test("native rate-limit buckets throw 429 with retry-after", async () => {
  const { pg, sql } = await setup();
  try {
    const secret = nativeSyncSecret(ENV_ON);
    const now = Date.now();
    for (let index = 0; index < 10; index += 1) {
      await checkNativeRateLimit(sql, "refresh", "dev_example", secret, now);
    }
    await assert.rejects(
      checkNativeRateLimit(sql, "refresh", "dev_example", secret, now),
      (error: unknown) =>
        codeOf(error) === "RATE_LIMITED" &&
        ((error as NativeSyncError).retryAfterSeconds ?? 0) > 0,
    );
    // A different device has its own bucket; raw identity is never stored.
    await checkNativeRateLimit(sql, "refresh", "dev_other", secret, now);
    const rows = await sql.query<{ bucket_key_hash: string }>(
      "select bucket_key_hash from native_sync_rate_limits",
    );
    assert.ok(rows.every((row) => /^[a-f0-9]{64}$/.test(row.bucket_key_hash)));
  } finally {
    await pg.close();
  }
});

test("protocol/app minimums and strict validation are enforced", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql);
    await sql.query(
      "update native_sync_settings set min_app_version_code = 200 where id = 1",
    );
    await assert.rejects(
      nativeLogin(sql, loginInput("sa@example.test"), { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "UPGRADE_REQUIRED",
    );
    await assert.rejects(
      nativeLogin(
        sql,
        loginInput("sa@example.test", { appVersionCode: 200, unexpected: true }),
        { env: ENV_ON },
      ),
      (error: unknown) => codeOf(error) === "VALIDATION_FAILED",
    );
    await assert.rejects(
      nativeLogin(
        sql,
        loginInput("sa@example.test", { appVersionCode: 200, protocolVersion: 99 }),
        { env: ENV_ON },
      ),
      (error: unknown) => codeOf(error) === "VALIDATION_FAILED",
    );
  } finally {
    await pg.close();
  }
});
