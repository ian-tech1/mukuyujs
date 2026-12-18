import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

// S1 native-sync schema (migrations 0062 + 0063). Applies both files to a
// minimal PGlite database shaped like production at 0060 (users,
// school_profile, and the 0052 operation ledger), checks the seeded flags
// are OFF, then re-runs both files to prove idempotency. This file is picked
// up by the existing `node --test 'scripts/**/*.test.mjs'` test script.

const here = dirname(fileURLToPath(import.meta.url));
const devicesMigration = await readFile(
  join(here, "..", "migrations", "0062_native_devices.sql"),
  "utf8",
);
const logMigration = await readFile(
  join(here, "..", "migrations", "0063_native_sync_log.sql"),
  "utf8",
);

const HEX64 = "a".repeat(64);
const HEX64_B = "b".repeat(64);

async function migratedDatabase() {
  const db = new PGlite();
  await db.exec(`
    create table users (id text primary key);
    create table school_profile (id int primary key check (id = 1));
    insert into users (id) values ('usr_example');
    insert into school_profile (id) values (1);
    -- local_first_operation_ledger exactly as created by
    -- 0052_local_first_operation_ledger.sql (foreign keys kept).
    create table local_first_operation_ledger (
      school_id int not null references school_profile(id) on delete cascade,
      operation_id text not null,
      actor_id text not null references users(id) on delete cascade,
      entity_type text not null,
      entity_id text not null,
      operation_kind text not null,
      payload_hash char(64) not null,
      status text not null check (status in ('processing', 'acknowledged', 'conflict', 'rejected')) default 'processing',
      response jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (school_id, operation_id)
    );
  `);
  await db.exec(devicesMigration);
  await db.exec(logMigration);
  return db;
}

test("0062/0063 create the native sync tables with flags seeded OFF", async () => {
  const db = await migratedDatabase();
  try {
    const tables = await db.query(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_name like 'native_%'
       order by table_name`,
    );
    assert.deepEqual(
      tables.rows.map((row) => row.table_name),
      [
        "native_device_events",
        "native_devices",
        "native_sync_change_log",
        "native_sync_rate_limits",
        "native_sync_row_state",
        "native_sync_settings",
        "native_sync_state",
      ],
    );

    const settings = await db.query(`select * from native_sync_settings`);
    assert.equal(settings.rows.length, 1);
    const seeded = settings.rows[0];
    assert.equal(seeded.sync_enabled, false, "sync must seed OFF");
    assert.equal(seeded.enrolment_super_admin, true);
    assert.equal(seeded.enrolment_admin, true);
    assert.equal(seeded.enrolment_teacher, false);
    assert.equal(seeded.enrolment_parent, false);
    assert.equal(seeded.enrolment_student, false);
    assert.equal(seeded.offline_window_staff_days, 30);
    assert.equal(seeded.offline_window_family_days, 14);
    assert.equal(seeded.change_log_retention_days, 180);
    assert.equal(seeded.min_protocol_version, 1);

    const state = await db.query(`select * from native_sync_state`);
    assert.equal(state.rows.length, 1);
    assert.equal(Number(state.rows[0].epoch), 1);
    assert.equal(Number(state.rows[0].min_available_seq), 0);
    assert.equal(state.rows[0].registry_version, 1);
  } finally {
    await db.close();
  }
});

test("0063 adds the ledger columns and indexes without touching existing rows", async () => {
  const db = await migratedDatabase();
  try {
    const columns = await db.query(
      `select column_name from information_schema.columns
       where table_name = 'local_first_operation_ledger'
       order by column_name`,
    );
    const names = columns.rows.map((row) => row.column_name);
    for (const expected of ["device_id", "change_seq", "completed_at", "expires_at"]) {
      assert.ok(names.includes(expected), `ledger is missing ${expected}`);
    }

    const indexes = await db.query(
      `select indexname from pg_indexes where schemaname = 'public'`,
    );
    const indexNames = new Set(indexes.rows.map((row) => row.indexname));
    for (const expected of [
      "native_devices_owner_installation_active_idx",
      "native_devices_owner_idx",
      "native_sync_change_log_entity_idx",
      "native_sync_change_log_learner_idx",
      "native_sync_change_log_created_idx",
      "native_sync_row_state_tombstone_idx",
      "native_device_events_device_idx",
      "native_sync_rate_limits_window_idx",
      "local_first_operation_expires_idx",
    ]) {
      assert.ok(indexNames.has(expected), `missing index ${expected}`);
    }
  } finally {
    await db.close();
  }
});

test("devices, change log, row state, events, and rate limits accept design-shaped rows", async () => {
  const db = await migratedDatabase();
  try {
    await db.query(
      `insert into native_devices (id, owner_id, installation_id_hash, name, token_hash)
       values ('dev_example', 'usr_example', $1, 'Example phone', $2)`,
      [HEX64, HEX64_B],
    );
    // A second active device for the same owner + installation is rejected.
    await assert.rejects(
      db.query(
        `insert into native_devices (id, owner_id, installation_id_hash, token_hash)
         values ('dev_other', 'usr_example', $1, $2)`,
        [HEX64, "c".repeat(64)],
      ),
    );
    // Raw (non-hash) tokens and installation IDs are rejected by shape.
    await assert.rejects(
      db.query(
        `insert into native_devices (id, owner_id, installation_id_hash, token_hash)
         values ('dev_raw', 'usr_example', 'raw-installation', 'raw-token')`,
      ),
    );

    const inserted = await db.query(
      `insert into native_sync_change_log
         (entity_type, entity_key, operation, row_version, row_hash, payload,
          learner_id, actor_id, device_id, origin)
       values ('marks', 'lrn_example|sub_example', 'upsert', 1, $1,
               '{"score":74}'::jsonb, 'lrn_example', 'usr_example',
               'dev_example', 'legacy_sync')
       returning seq`,
      [HEX64],
    );
    assert.ok(Number(inserted.rows[0].seq) >= 1);

    // A delete tombstone must carry null payload/hash; an upsert must not.
    await db.query(
      `insert into native_sync_change_log
         (entity_type, entity_key, operation, row_version, origin)
       values ('marks', 'lrn_example|sub_example', 'delete', 2, 'web')`,
    );
    await assert.rejects(
      db.query(
        `insert into native_sync_change_log
           (entity_type, entity_key, operation, row_version, payload, origin)
         values ('marks', 'k', 'delete', 3, '{"score":1}'::jsonb, 'web')`,
      ),
    );
    await assert.rejects(
      db.query(
        `insert into native_sync_change_log
           (entity_type, entity_key, operation, row_version, origin)
         values ('marks', 'k', 'upsert', 1, 'web')`,
      ),
    );

    await db.query(
      `insert into native_sync_row_state
         (entity_type, entity_key, version, row_hash, learner_id)
       values ('marks', 'lrn_example|sub_example', 1, $1, 'lrn_example')`,
      [HEX64],
    );
    await db.query(
      `insert into native_device_events (device_id, owner_id, event_type)
       values ('dev_example', 'usr_example', 'enrolled')`,
    );
    await db.query(
      `insert into native_sync_rate_limits (bucket_key_hash, window_start, request_count)
       values ($1, now(), 1)`,
      [HEX64],
    );
  } finally {
    await db.close();
  }
});

test("re-running 0062 and 0063 is idempotent and preserves changed settings", async () => {
  const db = await migratedDatabase();
  try {
    // Simulate a reviewed later change, then re-run both migrations: the
    // seed inserts must not reset flags and no statement may fail.
    await db.exec(
      `update native_sync_settings set sync_enabled = true, enrolment_teacher = true where id = 1`,
    );
    await db.exec(devicesMigration);
    await db.exec(logMigration);

    const settings = await db.query(
      `select sync_enabled, enrolment_teacher from native_sync_settings where id = 1`,
    );
    assert.deepEqual(settings.rows, [{ sync_enabled: true, enrolment_teacher: true }]);
    const state = await db.query(`select count(*)::int as count from native_sync_state`);
    assert.equal(state.rows[0].count, 1);
  } finally {
    await db.close();
  }
});
