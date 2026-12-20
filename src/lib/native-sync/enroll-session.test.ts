import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import {
  authenticateNativeDevice,
  decodePortalSessionCookie,
  nativeCapabilities,
  nativeEnrollSession,
  nativeLogin,
} from "./auth.ts";
import { NativeSyncError } from "./errors.ts";

/**
 * Portal-session enrolment tests on embedded PGlite (DATABASE_URL unset).
 * All accounts are fake fixtures; the cookie is minted exactly as
 * `sessionApi` in school/api.ts mints it (base64url JSON + HMAC).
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

const SECRET = "test-session-secret-for-enroll-session";
const ENV_ON = { NATIVE_SYNC_ENABLED: "true", SESSION_SECRET: SECRET, NODE_ENV: "test" };

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

function portalCookie(userId: string, v = 1, secret = SECRET): string {
  const value = Buffer.from(JSON.stringify({ userId, v }), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(value).digest("base64url");
  return `other=1; mukuyu=${value}.${signature}; theme=dark`;
}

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
    create table native_sync_test_accounts (
      user_id text primary key, expires_at timestamptz);
  `);
  const sql = pgliteSql(pg);
  const users: [string, string, string, boolean, boolean][] = [
    // id, email, role, mustChangePassword, active
    ["usr_sa", "sa@example.test", "super_admin", false, true],
    ["usr_teacher", "teacher@example.test", "teacher", false, true],
    ["usr_parent", "parent@example.test", "parent", false, true],
    ["usr_newparent", "newparent@example.test", "parent", true, true],
    ["usr_disabled", "disabled@example.test", "teacher", false, false],
  ];
  for (const [id, email, role, mustChange, active] of users) {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, active,
         must_change_password)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, email, hashPassword("correct-test-password"), `Test ${role}`, role, active, mustChange],
    );
  }
  return { pg, sql };
}

function deviceInput(overrides: Record<string, unknown> = {}) {
  return {
    protocolVersion: 1,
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

async function expectCode(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof NativeSyncError, String(error));
    assert.equal(error.code, code);
    return true;
  });
}

test("portal cookie decode mirrors sessionApi and rejects forgeries", () => {
  assert.deepEqual(decodePortalSessionCookie(portalCookie("usr_sa", 3), ENV_ON), {
    userId: "usr_sa",
    v: 3,
  });
  assert.equal(decodePortalSessionCookie(null, ENV_ON), null);
  assert.equal(decodePortalSessionCookie("", ENV_ON), null);
  assert.equal(decodePortalSessionCookie("mukuyu=garbage", ENV_ON), null);
  assert.equal(
    decodePortalSessionCookie(portalCookie("usr_sa", 1, "wrong-secret"), ENV_ON),
    null,
  );
  // Tampered payload with the original signature.
  const good = portalCookie("usr_sa", 1);
  const tampered = good.replace(
    /mukuyu=[^.]+/,
    `mukuyu=${Buffer.from(JSON.stringify({ userId: "usr_teacher", v: 1 })).toString("base64url")}`,
  );
  assert.equal(decodePortalSessionCookie(tampered, ENV_ON), null);
});

test("enroll-session enrols the cookie account with the same LoginResult as password login", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["teacher"]);
    const caps = await nativeCapabilities(sql, { env: ENV_ON });
    assert.equal(caps.features.enrollSession, true);

    const viaSession = await nativeEnrollSession(
      sql,
      portalCookie("usr_teacher"),
      deviceInput(),
      { env: ENV_ON, ip: "203.0.113.9" },
    );
    assert.equal(viaSession.actor.id, "usr_teacher");
    assert.equal(viaSession.actor.role, "teacher");
    assert.ok(viaSession.deviceToken.length >= 32);
    assert.equal(viaSession.capabilities.reportCohortComplete, false);
    assert.equal(viaSession.sync.protocolVersion, 1);
    // The issued token authenticates as a normal device token.
    const auth = await authenticateNativeDevice(sql, viaSession.deviceToken, { env: ENV_ON });
    assert.equal(auth.actor.id, "usr_teacher");

    // Re-enrol same installation rotates the same device row.
    const again = await nativeEnrollSession(
      sql,
      portalCookie("usr_teacher"),
      deviceInput(),
      { env: ENV_ON, ip: "203.0.113.9" },
    );
    assert.equal(again.deviceId, viaSession.deviceId);
    assert.notEqual(again.deviceToken, viaSession.deviceToken);

    // Password login for the same account/installation lands on the same
    // device with the same scope/grant shape (one enrolment path).
    const viaPassword = await nativeLogin(
      sql,
      {
        ...deviceInput(),
        email: "teacher@example.test",
        password: "correct-test-password",
      },
      { env: ENV_ON, ip: "203.0.113.9" },
    );
    assert.equal(viaPassword.deviceId, viaSession.deviceId);
    assert.equal(viaPassword.dataScopeVersion, viaSession.dataScopeVersion);
    assert.equal(viaPassword.offlineGrant.windowDays, viaSession.offlineGrant.windowDays);

    // Audit records the via for each enrolment.
    const events = await sql.query<{ detail: { via?: string } }>(
      "select detail from native_device_events where event_type in ('enrolled','refreshed') order by id",
    );
    assert.deepEqual(
      events.map((row) => row.detail.via),
      ["portal_session", "portal_session", "password"],
    );
  } finally {
    await pg.close();
  }
});

test("enroll-session distinct errors: session, disabled, password-change, role, test-only, sync off", async () => {
  const { pg, sql } = await setup();
  try {
    // Sync off first: no enrolment even with a valid session.
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_sa"), deviceInput(), { env: ENV_ON }),
      "SYNC_DISABLED",
    );
    await enableSync(sql, ["parent"]);

    await expectCode(
      nativeEnrollSession(sql, null, deviceInput(), { env: ENV_ON }),
      "SESSION_INVALID",
    );
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_sa", 1, "forged"), deviceInput(), {
        env: ENV_ON,
      }),
      "SESSION_INVALID",
    );
    // Stale session version (password changed since the cookie was issued).
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_sa", 99), deviceInput(), { env: ENV_ON }),
      "SESSION_INVALID",
    );
    // Unknown user id in a correctly signed cookie.
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_ghost"), deviceInput(), { env: ENV_ON }),
      "SESSION_INVALID",
    );
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_disabled"), deviceInput(), { env: ENV_ON }),
      "ACCOUNT_DISABLED",
    );
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_newparent"), deviceInput(), { env: ENV_ON }),
      "PASSWORD_CHANGE_REQUIRED",
    );
    // Teacher role flag is off in this setup.
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_teacher"), deviceInput(), { env: ENV_ON }),
      "ENROLMENT_CLOSED_FOR_ROLE",
    );
    // Credentials in the body are rejected outright (strict input).
    await expectCode(
      nativeEnrollSession(
        sql,
        portalCookie("usr_sa"),
        deviceInput({ email: "sa@example.test", password: "x" }),
        { env: ENV_ON },
      ),
      "VALIDATION_FAILED",
    );
    // Cross-origin POST is refused even with a valid cookie.
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_sa"), deviceInput(), {
        env: ENV_ON,
        origin: "https://evil.example.test",
        host: "mukuyujs.vercel.app",
      }),
      "PERMISSION_DENIED",
    );

    // Test-accounts-only gate.
    await sql.query(
      "update native_sync_settings set enrolment_test_accounts_only = true where id = 1",
    );
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_sa"), deviceInput(), { env: ENV_ON }),
      "ENROLMENT_TEST_ACCOUNTS_ONLY",
    );
    await sql.query(
      "insert into native_sync_test_accounts (user_id) values ('usr_sa')",
    );
    const ok = await nativeEnrollSession(sql, portalCookie("usr_sa"), deviceInput(), {
      env: ENV_ON,
      origin: "https://mukuyujs.vercel.app",
      host: "mukuyujs.vercel.app",
    });
    assert.equal(ok.actor.id, "usr_sa");
    assert.equal(ok.capabilities.reportCohortComplete, true);

    // Every refusal above was audited with a reason.
    const failures = await sql.query<{ detail: { reason?: string; via?: string } }>(
      "select detail from native_device_events where event_type = 'login_failed'",
    );
    const reasons = failures.map((row) => row.detail.reason);
    for (const reason of [
      "session_invalid",
      "session_stale",
      "account_disabled",
      "password_change_required",
      "enrolment_closed_for_role",
      "enrolment_test_accounts_only",
      "enroll_session_origin_mismatch",
    ]) {
      assert.ok(reasons.includes(reason), `missing audit reason ${reason}: ${reasons}`);
    }
    assert.ok(failures.every((row) => row.detail.via === "portal_session"));
  } finally {
    await pg.close();
  }
});

test("enroll-session is rate limited per account", async () => {
  const { pg, sql } = await setup();
  try {
    await enableSync(sql, ["teacher"]);
    const nowMs = Date.UTC(2026, 11, 20, 9, 0, 0);
    for (let i = 0; i < 10; i += 1) {
      await nativeEnrollSession(sql, portalCookie("usr_teacher"), deviceInput(), {
        env: ENV_ON,
        ip: "198.51.100.7",
        nowMs,
      });
    }
    await expectCode(
      nativeEnrollSession(sql, portalCookie("usr_teacher"), deviceInput(), {
        env: ENV_ON,
        ip: "198.51.100.7",
        nowMs,
      }),
      "RATE_LIMITED",
    );
  } finally {
    await pg.close();
  }
});
