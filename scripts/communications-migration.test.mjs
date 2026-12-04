import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const here = dirname(fileURLToPath(import.meta.url));
const migration = await readFile(join(here, "..", "migrations", "0049_portal_communications.sql"), "utf8");

async function seedLegacyDatabase() {
  const db = new PGlite();
  await db.exec(`
    create table users (id text primary key, role text not null, active boolean not null, learner_id text);
    create table notifications (
      id text primary key, from_user text not null, to_role text, to_user text,
      title text not null, body text not null, created_at timestamptz not null default now(), read_at timestamptz
    );
    insert into users values
      ('teacher-1','teacher',true,null), ('parent-1','parent',true,null),
      ('student-1','student',true,null), ('parent-inactive','parent',false,null);
    insert into notifications (id,from_user,to_role,to_user,title,body,read_at) values
      ('role-parent','teacher-1','parent',null,'Parent notice','Body',null),
      ('direct','teacher-1','parent','teacher-1','Direct notice','Body','2026-01-02T00:00:00Z'),
      ('global','teacher-1',null,null,'Legacy notice','Body','2026-01-01T00:00:00Z');
  `);
  await db.exec(migration);
  return db;
}

test("communications migration backfills role, direct and global recipients with direct-target precedence", async () => {
  const db = await seedLegacyDatabase();
  try {
    const result = await db.query(`
      select n.id, array_agg(nr.user_id order by nr.user_id) as recipients
      from notifications n left join notification_recipients nr on nr.notification_id = n.id
      group by n.id order by n.id
    `);
    const byId = Object.fromEntries(result.rows.map((row) => [row.id, row.recipients]));
    assert.deepEqual(byId["role-parent"], ["parent-1"]);
    assert.deepEqual(byId.direct, ["teacher-1"]);
    assert.deepEqual(byId.global, ["parent-1", "student-1", "teacher-1"]);
    const directReceipt = await db.query("select read_at is not null as is_read from notification_recipients where notification_id = 'direct' and user_id = 'teacher-1'");
    assert.equal(directReceipt.rows[0].is_read, true);
  } finally {
    await db.close();
  }
});

test("communication read receipts are independent for each recipient", async () => {
  const db = await seedLegacyDatabase();
  try {
    await db.exec("update notification_recipients set read_at = now() where notification_id = 'global' and user_id = 'parent-1'");
    const rows = await db.query("select user_id, read_at is not null as is_read from notification_recipients where notification_id = 'global' order by user_id");
    assert.deepEqual(rows.rows, [
      { user_id: "parent-1", is_read: true },
      { user_id: "student-1", is_read: false },
      { user_id: "teacher-1", is_read: false },
    ]);
  } finally {
    await db.close();
  }
});
