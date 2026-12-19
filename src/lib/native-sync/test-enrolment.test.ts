import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import {
  isDesignatedNativeSyncTestAccount,
  nativeCapabilities,
  nativeLogin,
  nativeMe,
} from "./auth.ts";
import { NativeSyncError } from "./errors.ts";

/**
 * Test-account-only enrolment gate (migration 0064) on embedded PGlite.
 * The settings fixture mirrors the production defaults: sync off,
 * enrolment_test_accounts_only TRUE. All accounts/passwords are fake.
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
    sql.transaction = (work) => pg.transaction(async (tx) => work(make(tx as never)));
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
      enrolment_student boolean not null default false,
      enrolment_test_accounts_only boolean not null default true,
      offline_window_staff_days int not null default 30,
      offline_window_family_days int not null default 14,
      min_protocol_version int not null default 1,
      min_app_version_code int not null default 0,
      change_log_retention_days int not null default 180);
    insert into native_sync_settings (id) values (1);
    create table native_sync_test_accounts (
      user_id text primary key, designated_by text, note text not null default '',
      expires_at timestamptz, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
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
  const users: [string, string, string][] = [
    ["usr_real_sa", "real-sa@example.test", "super_admin"],
    ["usr_real_teacher", "real-teacher@example.test", "teacher"],
    ["usr_real_parent", "real-parent@example.test", "parent"],
    ["usr_test_teacher", "test-teacher@example.test", "teacher"],
    ["usr_test_parent", "test-parent@example.test", "parent"],
  ];
  for (const [id, email, role] of users) {
    await sql.query(
      `insert into users (id, email, password_hash, full_name, role, active, learner_id)
       values ($1, $2, $3, $4, $5, true, null)`,
      [id, email, hashPassword("correct-test-password"), `Fake ${role}`, role],
    );
  }
  return { pg, sql };
}

function loginInput(email: string, overrides: Record<string, unknown> = {}) {
  return {
    protocolVersion: 1,
    email,
    password: "correct-test-password",
    installationId: "install-test-0001",
    deviceName: "Test phone",
    appVersionCode: 100,
    platform: "android",
    ...overrides,
  };
}

function codeOf(error: unknown): string {
  assert.ok(error instanceof NativeSyncError, String(error));
  return error.code;
}

async function openSyncForAllRoles(sql: Sql) {
  await sql.query(
    `update native_sync_settings
        set sync_enabled = true, enrolment_teacher = true,
            enrolment_parent = true, enrolment_student = true
      where id = 1`,
  );
}

test("defaults: sync off and test-accounts-only on; capabilities say so", async () => {
  const { pg, sql } = await setup();
  try {
    const caps = await nativeCapabilities(sql, { env: ENV_ON });
    assert.equal(caps.enrolmentTestAccountsOnly, true);
    assert.deepEqual(caps.enrolment, {
      super_admin: false, admin: false, teacher: false, parent: false, student: false,
    });
    await assert.rejects(
      nativeLogin(sql, loginInput("test-teacher@example.test"), { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "SYNC_DISABLED",
    );
  } finally {
    await pg.close();
  }
});

test("sync on + every role flag on: real accounts still cannot enrol, designated test accounts can", async () => {
  const { pg, sql } = await setup();
  try {
    await openSyncForAllRoles(sql);
    const caps = await nativeCapabilities(sql, { env: ENV_ON });
    assert.equal(caps.enrolmentTestAccountsOnly, true);
    assert.equal(caps.enrolment.teacher, true, "role flag is open, test gate still applies");

    for (const email of [
      "real-sa@example.test",
      "real-teacher@example.test",
      "real-parent@example.test",
      // Even the (not yet designated) test accounts are closed.
      "test-teacher@example.test",
    ]) {
      await assert.rejects(
        nativeLogin(sql, loginInput(email), { env: ENV_ON }),
        (error: unknown) =>
          codeOf(error) === "ENROLMENT_TEST_ACCOUNTS_ONLY" &&
          (error as NativeSyncError).status === 403,
        email,
      );
    }
    assert.equal((await sql.query("select id from native_devices")).length, 0);
    const events = await sql.query<{ detail: { reason?: string } }>(
      "select detail from native_device_events where event_type = 'login_failed' order by id",
    );
    assert.equal(events.length, 4);
    assert.ok(events.every((e) => e.detail.reason === "enrolment_test_accounts_only"));

    // Designate only the test teacher (dated window) and test parent.
    await sql.query(
      `insert into native_sync_test_accounts (user_id, designated_by, note, expires_at)
       values ('usr_test_teacher', 'usr_real_sa', 'acceptance', now() + interval '14 days'),
              ('usr_test_parent', 'usr_real_sa', 'acceptance', now() + interval '14 days')`,
    );
    assert.equal(await isDesignatedNativeSyncTestAccount(sql, "usr_test_teacher"), true);
    assert.equal(await isDesignatedNativeSyncTestAccount(sql, "usr_real_teacher"), false);

    const teacher = await nativeLogin(sql, loginInput("test-teacher@example.test"), {
      env: ENV_ON,
    });
    assert.equal(teacher.actor.id, "usr_test_teacher");
    const parent = await nativeLogin(
      sql,
      loginInput("test-parent@example.test", { installationId: "install-test-0002" }),
      { env: ENV_ON },
    );
    assert.equal(parent.actor.id, "usr_test_parent");
    // Real accounts remain closed after test enrolment succeeds.
    await assert.rejects(
      nativeLogin(
        sql,
        loginInput("real-teacher@example.test", { installationId: "install-test-0003" }),
        { env: ENV_ON },
      ),
      (error: unknown) => codeOf(error) === "ENROLMENT_TEST_ACCOUNTS_ONLY",
    );
    // A wrong password never reaches the gate: it stays the generic
    // credential failure, for real and designated accounts alike.
    for (const email of ["real-teacher@example.test", "test-teacher@example.test"]) {
      await assert.rejects(
        nativeLogin(
          sql,
          loginInput(email, { password: "wrong-test-password" }),
          { env: ENV_ON },
        ),
        (error: unknown) =>
          codeOf(error) === "INVALID_CREDENTIALS" &&
          (error as NativeSyncError).status === 401,
        email,
      );
    }
  } finally {
    await pg.close();
  }
});

test("expired or removed designation closes enrolment and existing-device sync", async () => {
  const { pg, sql } = await setup();
  try {
    await openSyncForAllRoles(sql);
    await sql.query(
      `insert into native_sync_test_accounts (user_id, expires_at)
       values ('usr_test_teacher', now() + interval '1 day')`,
    );
    const login = await nativeLogin(sql, loginInput("test-teacher@example.test"), {
      env: ENV_ON,
    });
    await nativeMe(sql, login.deviceToken, { env: ENV_ON });

    // Expiry passes: re-enrolment and device sync both close.
    await sql.query(
      "update native_sync_test_accounts set expires_at = now() - interval '1 minute' where user_id = 'usr_test_teacher'",
    );
    assert.equal(await isDesignatedNativeSyncTestAccount(sql, "usr_test_teacher"), false);
    await assert.rejects(
      nativeMe(sql, login.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "ENROLMENT_TEST_ACCOUNTS_ONLY",
    );
    await assert.rejects(
      nativeLogin(sql, loginInput("test-teacher@example.test"), { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "ENROLMENT_TEST_ACCOUNTS_ONLY",
    );

    // Removal has the same effect even without an expiry.
    await sql.query(
      "update native_sync_test_accounts set expires_at = null where user_id = 'usr_test_teacher'",
    );
    await nativeMe(sql, login.deviceToken, { env: ENV_ON });
    await sql.query("delete from native_sync_test_accounts where user_id = 'usr_test_teacher'");
    await assert.rejects(
      nativeMe(sql, login.deviceToken, { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "ENROLMENT_TEST_ACCOUNTS_ONLY",
    );
  } finally {
    await pg.close();
  }
});

test("turning the gate off is the explicit real-rollout step", async () => {
  const { pg, sql } = await setup();
  try {
    await openSyncForAllRoles(sql);
    await assert.rejects(
      nativeLogin(sql, loginInput("real-sa@example.test"), { env: ENV_ON }),
      (error: unknown) => codeOf(error) === "ENROLMENT_TEST_ACCOUNTS_ONLY",
    );
    await sql.query(
      "update native_sync_settings set enrolment_test_accounts_only = false where id = 1",
    );
    const caps = await nativeCapabilities(sql, { env: ENV_ON });
    assert.equal(caps.enrolmentTestAccountsOnly, false);
    const login = await nativeLogin(sql, loginInput("real-sa@example.test"), { env: ENV_ON });
    assert.equal(login.actor.role, "super_admin");
  } finally {
    await pg.close();
  }
});
