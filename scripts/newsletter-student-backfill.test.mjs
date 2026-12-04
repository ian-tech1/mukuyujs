import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const here = dirname(fileURLToPath(import.meta.url));
const migration0049 = await readFile(join(here, "..", "migrations", "0049_portal_communications.sql"), "utf8");
const migration0050 = await readFile(join(here, "..", "migrations", "0050_newsletters_for_students.sql"), "utf8");

async function seedDatabase() {
  const db = new PGlite();
  await db.exec(`
    create table users (id text primary key, role text not null, active boolean not null, learner_id text);
    create table grades (id text primary key, name text not null);
    create table streams (id text primary key, grade_id text not null, name text not null);
    create table learners (
      id text primary key, full_name text not null, status text not null,
      grade_id text not null, stream_id text not null
    );
    create table notifications (
      id text primary key, from_user text not null, to_role text, to_user text,
      title text not null, body text not null, created_at timestamptz not null default now(), read_at timestamptz
    );
    insert into users values
      ('teacher-1','teacher',true,null), ('parent-1','parent',true,null),
      ('student-1','student',true,'learner-1'), ('student-2','student',true,'learner-2'),
      ('student-inactive-learner','student',true,'learner-3'), ('student-inactive-account','student',false,'learner-1');
    insert into grades values ('grade-1','Grade 1'), ('grade-2','Grade 2');
    insert into streams values ('stream-1','grade-1','A'), ('stream-2','grade-2','B');
    insert into learners values
      ('learner-1','Learner One','active','grade-1','stream-1'),
      ('learner-2','Learner Two','active','grade-2','stream-2'),
      ('learner-3','Learner Three','inactive','grade-1','stream-1');
  `);
  await db.exec(migration0049);
  await db.exec(`
    insert into notifications (id,from_user,title,body,kind,scope_label) values
      ('all-news','teacher-1','School news','Body','newsletter','All parents'),
      ('class-one-news','teacher-1','Grade 1 news','Body','newsletter','Parents · Grade 1 · A'),
      ('class-two-news','teacher-1','Grade 2 news','Body','newsletter','Parents · Grade 2 · B'),
      ('not-a-newsletter','teacher-1','Notice','Body','notification','All parents');
    insert into notification_recipients (notification_id,user_id) values ('all-news','parent-1');
  `);
  return db;
}

test("existing newsletters reach matching active student accounts with independent unread receipts", async () => {
  const db = await seedDatabase();
  try {
    await db.exec(migration0050);
    await db.exec(migration0050);
    const result = await db.query(`
      select notification_id, user_id, read_at is not null as is_read
      from notification_recipients where user_id like 'student-%'
      order by notification_id, user_id
    `);
    assert.deepEqual(result.rows, [
      { notification_id: "all-news", user_id: "student-1", is_read: false },
      { notification_id: "all-news", user_id: "student-2", is_read: false },
      { notification_id: "class-one-news", user_id: "student-1", is_read: false },
      { notification_id: "class-two-news", user_id: "student-2", is_read: false },
    ]);
    const parentStillHasNewsletter = await db.query("select 1 from notification_recipients where notification_id = 'all-news' and user_id = 'parent-1'");
    assert.equal(parentStillHasNewsletter.rows.length, 1);
  } finally {
    await db.close();
  }
});
