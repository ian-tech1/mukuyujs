import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import type { Me } from "../school/model.ts";
import {
  designateNativeSyncTestAccount,
  getNativeSyncAdminOverview,
  removeNativeSyncTestAccount,
  updateNativeSyncSettings,
} from "./admin.ts";
import { NativeSyncError } from "./errors.ts";

/**
 * S9 admin visibility tests on embedded PGlite. Fake fixtures only;
 * production defaults (sync off, test-accounts-only on) are asserted
 * unchanged until a super admin explicitly patches them.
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

const ENV_ON = { NATIVE_SYNC_ENABLED: "true", NODE_ENV: "test" };

function actor(role: Me["role"], id = `usr_${role}`): Me {
  return {
    id,
    email: `${role}@example.test`,
    fullName: `Fake ${role}`,
    role,
    learnerId: null,
    active: true,
    privSettings: true,
    privStaff: true,
    privImport: true,
    privCalendar: true,
    isDeputy: false,
  };
}

async function setup() {
  const pg = new PGlite();
  await pg.exec(`
    create table users (
      id text primary key, email text not null, full_name text not null,
      role text not null, active boolean not null default true);
    insert into users values
      ('usr_super_admin', 'sa@example.test', 'Fake SA', 'super_admin', true),
      ('usr_admin', 'admin@example.test', 'Fake Admin', 'admin', true),
      ('usr_test_teacher', 'test-teacher@example.test', 'Fake Test Teacher', 'teacher', true),
      ('usr_disabled', 'disabled@example.test', 'Fake Disabled', 'teacher', false);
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
      change_log_retention_days int not null default 180,
      updated_by text, updated_at timestamptz not null default now());
    insert into native_sync_settings (id) values (1);
    create table native_sync_test_accounts (
      user_id text primary key, designated_by text, note text not null default '',
      expires_at timestamptz, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
    create table native_sync_state (
      id smallint primary key, epoch bigint not null default 1,
      min_available_seq bigint not null default 0, registry_version int not null default 1,
      updated_at timestamptz not null default now());
    insert into native_sync_state (id, epoch, min_available_seq) values (1, 2, 5);
    create table native_sync_change_log (
      seq bigserial primary key, entity_type text, entity_key text, operation text);
    insert into native_sync_change_log (entity_type, entity_key, operation)
      values ('marks', 'lrn_1|sub_1', 'upsert');
    create table native_sync_row_state (
      entity_type text not null, entity_key text not null, version bigint not null,
      deleted_at timestamptz, primary key (entity_type, entity_key));
    insert into native_sync_row_state values
      ('marks', 'lrn_1|sub_1', 2, null), ('marks', 'lrn_2|sub_1', 3, now());
    create table native_devices (
      id text primary key, owner_id text not null, name text not null default '',
      platform text not null default 'android', app_version_code int,
      protocol_version int not null default 1, token_hash char(64) not null,
      installation_id_hash char(64) not null, bootstrap_epoch bigint,
      last_acked_seq bigint not null default 0, last_seen_at timestamptz,
      last_sync_at timestamptz, token_expires_at timestamptz,
      offline_grant_valid_until timestamptz, revoked_at timestamptz,
      revoke_reason text, created_at timestamptz not null default now());
    insert into native_devices (id, owner_id, name, token_hash, installation_id_hash, last_acked_seq)
      values ('dev_1', 'usr_test_teacher', 'Test phone', repeat('a', 64), repeat('b', 64), 7);
    create table native_device_events (
      id bigserial primary key, device_id text, owner_id text,
      event_type text not null, detail jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now());
    insert into native_device_events (device_id, owner_id, event_type, detail)
      values ('dev_1', 'usr_test_teacher', 'enrolled', '{"role":"teacher"}'::jsonb);
    create table local_first_operation_ledger (
      school_id int not null default 1, operation_id text not null, actor_id text,
      entity_type text, entity_id text, status text not null, response jsonb,
      device_id text, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (school_id, operation_id));
    insert into local_first_operation_ledger
      (operation_id, actor_id, entity_type, entity_id, status, response, device_id)
      values ('op_conflict', 'usr_test_teacher', 'marks', 'lrn_1|sub_1', 'conflict',
              '{"serverData":{"score":99}}'::jsonb, 'dev_1');
    create table school_audit_log (
      id text primary key, actor_id text, actor_name text not null default '',
      actor_role text not null default '', action text not null,
      target_type text not null, target_id text not null default '',
      summary text not null default '', created_at timestamptz not null default now());
  `);
  return { pg, sql: pgliteSql(pg) };
}

test("overview is super-admin only and leaks no token/installation hashes or payloads", async () => {
  const { pg, sql } = await setup();
  try {
    for (const role of ["admin", "teacher", "parent", "student"] as const) {
      await assert.rejects(
        getNativeSyncAdminOverview(sql, actor(role), ENV_ON),
        (error: unknown) =>
          error instanceof NativeSyncError && error.code === "PERMISSION_DENIED",
        role,
      );
    }
    const overview = await getNativeSyncAdminOverview(sql, actor("super_admin"), {});
    assert.equal(overview.settings.syncEnabled, false, "production default stays off");
    assert.equal(overview.settings.dbSyncEnabled, false);
    assert.equal(overview.settings.envKillSwitch, false);
    assert.equal(overview.settings.enrolmentTestAccountsOnly, true);
    assert.equal(overview.state.epoch, 2);
    assert.equal(overview.state.minAvailableSeq, 5);
    assert.equal(overview.counts.devicesActive, 1);
    assert.equal(overview.counts.rowStateTombstones, 1);
    assert.equal(overview.counts.ledgerConflicts, 1);
    assert.equal(overview.devices[0].ownerName, "Fake Test Teacher");
    assert.equal(overview.recentConflicts[0].entity, "marks");
    const serialized = JSON.stringify(overview);
    assert.equal(serialized.includes("a".repeat(64)), false, "token hash must not appear");
    assert.equal(serialized.includes("b".repeat(64)), false, "installation hash must not appear");
    assert.equal(serialized.includes("serverData"), false, "conflict payload must not appear");
  } finally {
    await pg.close();
  }
});

test("designate/remove test account is audited and validated", async () => {
  const { pg, sql } = await setup();
  try {
    const sa = actor("super_admin");
    await assert.rejects(
      designateNativeSyncTestAccount(sql, actor("admin"), { userId: "usr_test_teacher" }),
      /Only the super admin/,
    );
    await assert.rejects(
      designateNativeSyncTestAccount(sql, sa, { userId: "usr_missing" }),
      /not found/,
    );
    await assert.rejects(
      designateNativeSyncTestAccount(sql, sa, { userId: "usr_disabled" }),
      /Enable the account/,
    );
    await assert.rejects(
      designateNativeSyncTestAccount(sql, sa, {
        userId: "usr_test_teacher",
        expiresAt: "2020-01-01T00:00:00.000Z",
      }),
      /future/,
    );
    const expiresAt = new Date(Date.now() + 14 * 86_400_000).toISOString();
    const designated = await designateNativeSyncTestAccount(sql, sa, {
      userId: "usr_test_teacher",
      note: "acceptance",
      expiresAt,
    });
    assert.equal(designated.role, "teacher");
    const overview = await getNativeSyncAdminOverview(sql, sa, ENV_ON);
    assert.equal(overview.testAccounts.length, 1);
    assert.equal(overview.testAccounts[0].expiresAt, expiresAt);

    const removed = await removeNativeSyncTestAccount(sql, sa, "usr_test_teacher");
    assert.equal(removed.removed, true);
    const removedAgain = await removeNativeSyncTestAccount(sql, sa, "usr_test_teacher");
    assert.equal(removedAgain.removed, false);

    const audit = await sql.query<{ action: string }>(
      "select action from school_audit_log order by created_at, id",
    );
    assert.deepEqual(
      audit.map((row) => row.action).sort(),
      ["native_sync_test_account_designated", "native_sync_test_account_removed"],
    );
  } finally {
    await pg.close();
  }
});

test("settings patch changes only named fields, validates, and audits", async () => {
  const { pg, sql } = await setup();
  try {
    const sa = actor("super_admin");
    await assert.rejects(
      updateNativeSyncSettings(sql, actor("admin"), { syncEnabled: true }, ENV_ON),
      /Only the super admin/,
    );
    await assert.rejects(updateNativeSyncSettings(sql, sa, {}, ENV_ON), /No native sync/);
    await assert.rejects(
      updateNativeSyncSettings(sql, sa, { changeLogRetentionDays: 0 }, ENV_ON),
      /between 1 and 3650/,
    );
    // The one portal tap: env unset, database settings govern.
    const overview = await updateNativeSyncSettings(
      sql,
      sa,
      { syncEnabled: true, enrolment: { teacher: true } },
      {},
    );
    assert.equal(overview.settings.syncEnabled, true);
    assert.equal(overview.settings.dbSyncEnabled, true);
    assert.equal(overview.settings.envKillSwitch, false);
    // The kill switch still overrides the database switch in the overview
    // the portal renders, so the card can warn instead of claiming "on".
    const killed = await getNativeSyncAdminOverview(sql, sa, {
      NATIVE_SYNC_ENABLED: "false",
    });
    assert.equal(killed.settings.dbSyncEnabled, true);
    assert.equal(killed.settings.envKillSwitch, true);
    assert.equal(killed.settings.syncEnabled, false);
    assert.equal(killed.settings.enrolment.teacher, false);
    assert.equal(overview.settings.enrolment.teacher, true);
    assert.equal(
      overview.settings.enrolmentTestAccountsOnly,
      true,
      "enabling sync for tests must not open real enrolment",
    );
    assert.equal(overview.settings.enrolment.parent, false);
    const audit = await sql.query<{ summary: string }>(
      "select summary from school_audit_log where action = 'native_sync_settings_updated'",
    );
    assert.equal(audit.length, 1);
    assert.ok(audit[0].summary.includes("syncEnabled"));
    assert.ok(audit[0].summary.includes("enrolment.teacher"));
  } finally {
    await pg.close();
  }
});
