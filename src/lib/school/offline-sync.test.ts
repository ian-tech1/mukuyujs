import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { authenticateDesktopDevice, countSyncSnapshotRecords, createDesktopPairingCode, DESKTOP_SYNC_ENTITIES, enrollDesktopDevice, listDesktopSyncDevices, normalizeSyncRow, pairDesktopDevice, revokeDesktopSyncDevice, syncRowHash, type SyncSnapshot } from "./offline-sync.ts";

const learner = {
  id: "learner_001", roll: 1, fullName: "Test Learner", gender: "FEMALE", gradeId: "grade_1", streamId: "stream_a",
  status: "active", publicCode: "a1b2c3d4", admissionNumber: "MJS-2026-0001", cohortYear: "2026",
};

test("sync normalization accepts only allowlisted academic entities and exact fields", () => {
  assert.deepEqual(normalizeSyncRow("learners", learner), learner);
  assert.throws(() => normalizeSyncRow("learners", { ...learner, parentPhone: "+254700000000" }), /unapproved fields/);
  assert.throws(() => normalizeSyncRow("learners", { ...learner, parentEmail: "guardian@example.org" }), /unapproved fields/);
});

test("sync numeric fields require actual safe integers rather than coercible values", () => {
  assert.throws(() => normalizeSyncRow("learners", { ...learner, roll: "1" }), /roll/);
  assert.throws(() => normalizeSyncRow("learners", { ...learner, roll: true }), /roll/);
  assert.throws(() => normalizeSyncRow("learners", { ...learner, roll: Number.MAX_SAFE_INTEGER + 1 }), /roll/);
});

test("sync identifiers, status and public report code formats are checked", () => {
  assert.throws(() => normalizeSyncRow("learners", { ...learner, id: "unsafe id" }), /identifier/);
  assert.throws(() => normalizeSyncRow("learners", { ...learner, status: "deleted" }), /learner status/);
  assert.throws(() => normalizeSyncRow("learners", { ...learner, publicCode: "x" }), /public code/);
});

test("approved marks are valid and other unrecognized mark states are rejected", () => {
  const row = { learnerId: "learner_001", subjectId: "math", examId: "cat1", score: 87, yearId: "2026", termId: "term_1", gradeId: "grade_1", streamId: "stream_a", status: "approved" };
  assert.deepEqual(normalizeSyncRow("marks", row), row);
  assert.throws(() => normalizeSyncRow("marks", { ...row, status: "unlocked" }), /mark status/);
});

test("hashes are stable for identical normalized row values", () => {
  const normalized = normalizeSyncRow("learners", learner);
  assert.equal(syncRowHash(normalized), syncRowHash(normalizeSyncRow("learners", { ...learner })));
});

test("sync snapshot counts report every supported record group accurately", () => {
  const snapshot = Object.fromEntries(DESKTOP_SYNC_ENTITIES.map((entity) => [entity, []])) as unknown as SyncSnapshot;
  snapshot.learners = [normalizeSyncRow("learners", learner)];
  const mark = { learnerId: "learner_001", subjectId: "math", examId: "cat1", score: 87, yearId: "2026", termId: "term_1", gradeId: "grade_1", streamId: "stream_a", status: "approved" };
  snapshot.marks = [normalizeSyncRow("marks", mark), normalizeSyncRow("marks", { ...mark, subjectId: "english" })];
  const counts = countSyncSnapshotRecords(snapshot);
  assert.equal(counts.learners, 1);
  assert.equal(counts.marks, 2);
  assert.equal(counts.dailyAttendance, 0);
  assert.deepEqual(Object.keys(counts).sort(), [...DESKTOP_SYNC_ENTITIES].sort());
});

async function pairingDatabase() {
  const pg = new PGlite();
  await pg.exec(`
    create table users (id text primary key, full_name text not null, active boolean not null, role text not null);
    create table desktop_sync_pairing_codes (id text primary key, code_hash text unique not null, created_by text not null, created_at timestamptz not null default now(), expires_at timestamptz not null, used_at timestamptz, revoked_at timestamptz);
    create table desktop_sync_devices (id text primary key, owner_id text not null, name text not null, token_hash text unique not null, client_instance_hash text, created_at timestamptz not null default now(), last_seen_at timestamptz, revoked_at timestamptz);
    insert into users values ('super_001', 'School Super Admin', true, 'super_admin');
  `);
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    let statement = strings[0];
    for (let index = 0; index < values.length; index += 1) statement += `$${index + 1}${strings[index + 1]}`;
    return pg.query(statement, values).then((result) => result.rows);
  }) as unknown as Sql;
  sql.query = async <T = Record<string, unknown>>(statement: string, params: unknown[] = []) => (await pg.query(statement, params)).rows as T[];
  sql.transaction = (work) => pg.transaction(async (tx) => {
    const txSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      let statement = strings[0];
      for (let index = 0; index < values.length; index += 1) statement += `$${index + 1}${strings[index + 1]}`;
      return tx.query(statement, values).then((result) => result.rows);
    }) as unknown as Sql;
    txSql.query = async <T = Record<string, unknown>>(statement: string, params: unknown[] = []) => (await tx.query(statement, params)).rows as T[];
    txSql.transaction = sql.transaction;
    return work(txSql);
  });
  return { pg, sql };
}

test("pairing codes are one-use, short-lived, and issue only hashed device credentials", async () => {
  const { pg, sql } = await pairingDatabase();
  try {
    const { code, expiresAt } = await createDesktopPairingCode(sql, "super_001");
    assert.match(code, /^[A-F0-9]{24}$/);
    assert.ok(Date.parse(expiresAt) > Date.now());
    const paired = await pairDesktopDevice(sql, code.toLowerCase(), "Teacher laptop\u0000\n");
    assert.ok(paired);
    assert.match(paired.token, /^[A-Za-z0-9_-]{43}$/);
    const stored = await sql<{ code_hash: string }>`select code_hash from desktop_sync_pairing_codes`;
    const deviceRows = await sql<{ token_hash: string; name: string }>`select token_hash, name from desktop_sync_devices`;
    assert.notEqual(stored[0].code_hash, code);
    assert.notEqual(deviceRows[0].token_hash, paired.token);
    assert.equal(deviceRows[0].name, "Teacher laptop");
    assert.equal(await pairDesktopDevice(sql, code, "Another laptop"), null);
    assert.equal((await authenticateDesktopDevice(sql, paired.token))?.id, paired.deviceId);
    await revokeDesktopSyncDevice(sql, "super_001", paired.deviceId);
    assert.equal(await authenticateDesktopDevice(sql, paired.token), null);
    const listed = await listDesktopSyncDevices(sql, "super_001");
    assert.equal(listed[0].name, "Teacher laptop");
    assert.equal("token_hash" in listed[0], false);
  } finally { await pg.close(); }
});

test("expired pairing codes and inactive or non-Super-Admin owners cannot pair", async () => {
  const { pg, sql } = await pairingDatabase();
  try {
    const expired = await createDesktopPairingCode(sql, "super_001");
    await sql`update desktop_sync_pairing_codes set expires_at = now() - interval '1 second'`;
    assert.equal(await pairDesktopDevice(sql, expired.code, "Laptop"), null);
    await sql`update users set role = 'admin' where id = 'super_001'`;
    const nonAdmin = await createDesktopPairingCode(sql, "super_001");
    assert.equal(await pairDesktopDevice(sql, nonAdmin.code, "Laptop"), null);
  } finally { await pg.close(); }
});


test("automatic enrollment rotates one actor-bound credential per app installation", async () => {
  const { pg, sql } = await pairingDatabase();
  try {
    const actor = { id: "super_001", fullName: "School Super Admin", role: "super_admin" };
    const first = await enrollDesktopDevice(sql, actor, "installation_123456", "Mukuyu Android phone");
    const second = await enrollDesktopDevice(sql, actor, "installation_123456", "Mukuyu Android phone");
    assert.equal(first.deviceId, second.deviceId);
    assert.notEqual(first.token, second.token);
    assert.equal((await sql`select count(*)::int as count from desktop_sync_devices`)[0].count, 1);
    assert.equal((await authenticateDesktopDevice(sql, first.token)), null);
    assert.equal((await authenticateDesktopDevice(sql, second.token))?.ownerId, actor.id);
    await assert.rejects(() => enrollDesktopDevice(sql, { id: "teacher_001", fullName: "Teacher", role: "teacher" }, "installation_123456", "Phone"), /authorized school administrators/);
  } finally { await pg.close(); }
});
