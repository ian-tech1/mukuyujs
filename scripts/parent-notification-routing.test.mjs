import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const here = dirname(fileURLToPath(import.meta.url));
const apiSource = await readFile(join(here, "..", "src", "lib", "school", "api.ts"), "utf8");
const viewSource = await readFile(join(here, "..", "src", "components", "school", "communications-view.tsx"), "utf8");
const optionsBlock = apiSource.slice(apiSource.indexOf("export const getCommunicationOptions"), apiSource.indexOf("export const listPortalCommunications"));
const sendBlock = apiSource.slice(apiSource.indexOf("export const sendParentTeacherMessage"), apiSource.indexOf("export const deleteCommunication"));

test("parent notification routing exposes active staff assigned to linked learners", async () => {
  assert.match(optionsBlock, /const linkedLearnerIds = me\.role === "parent" \? await linkedFamilyLearnerIds\(sql, me\) : \[\];/);
  assert.match(sendBlock, /const linkedLearnerIds = await linkedFamilyLearnerIds\(sql, me\);/);
  assert.match(sendBlock, /alsoEmail\?: boolean/);
  assert.match(sendBlock, /optionallyEmailCommunication\(sql, recipient, title, body, Boolean\(data\.alsoEmail\)\)/);
  assert.match(viewSource, /checked=\{parentMessageEmail\}/);
  assert.match(viewSource, /alsoEmail: parentMessageEmail/);
  for (const block of [optionsBlock, sendBlock]) {
    assert.match(block, /a\.kind in \('class_teacher','subject_teacher','hod','dos'\)/);
    assert.match(block, /u\.role in \('teacher','admin','super_admin'\)/);
  }

  const db = new PGlite();
  try {
    await db.exec(`
      create table users (id text primary key, full_name text not null, role text not null, active boolean not null, learner_id text);
      create table parent_links (parent_user_id text not null, learner_id text not null);
      create table grades (id text primary key, name text not null);
      create table streams (id text primary key, grade_id text not null, name text not null);
      create table learners (id text primary key, full_name text not null, status text not null, grade_id text not null, stream_id text not null);
      create table assignments (user_id text not null, kind text not null, grade_id text, stream_id text, subject_id text);
      insert into users values
        ('parent-1','Parent One','parent',true,null), ('parent-legacy','Legacy Parent','parent',true,'learner-legacy'),
        ('teacher-class','Class Teacher','teacher',true,null), ('staff-dos','Assigned DOS','admin',true,null),
        ('teacher-subject','Subject Teacher','teacher',true,null), ('teacher-inactive','Inactive Teacher','teacher',false,null),
        ('teacher-other-class','Other Class Teacher','teacher',true,null);
      insert into parent_links values ('parent-1','learner-a'), ('parent-2','learner-b');
      insert into grades values ('grade-1','Grade 1'), ('grade-2','Grade 2');
      insert into streams values ('stream-a','grade-1','A'), ('stream-b','grade-2','B');
      insert into learners values
        ('learner-a','Learner A','active','grade-1','stream-a'),
        ('learner-b','Learner B','active','grade-2','stream-b'),
        ('learner-legacy','Legacy Learner','active','grade-1','stream-a');
      insert into assignments values
        ('teacher-class','class_teacher','grade-1','stream-a',null),
        ('staff-dos','dos','grade-1','stream-a',null),
        ('teacher-subject','subject_teacher','grade-1',null,'subject-1'),
        ('teacher-inactive','class_teacher','grade-1','stream-a',null),
        ('teacher-other-class','class_teacher','grade-2','stream-b',null);
    `);

    const linked = await db.query(`
      select learner_id as "learnerId" from parent_links where parent_user_id = 'parent-1'
      union select learner_id as "learnerId" from users where id = 'parent-1' and learner_id is not null
    `);
    const linkedLearnerIds = linked.rows.map((row) => row.learnerId);
    assert.deepEqual(linkedLearnerIds, ["learner-a"]);

    const options = await db.query(`
      select distinct u.id as "teacherId", u.full_name as "teacherName", l.id as "learnerId", l.full_name as "learnerName",
        case when a.kind = 'class_teacher' then 'Class teacher'
          when a.kind = 'dos' then 'Director of Studies'
          when a.kind = 'hod' then 'Head of department'
          else 'Teacher' end as "assignmentLabel"
      from learners l join grades g on g.id = l.grade_id join streams s on s.id = l.stream_id
      join assignments a on a.kind in ('class_teacher','subject_teacher','hod','dos')
        and (a.grade_id is null or a.grade_id = l.grade_id) and (a.stream_id is null or a.stream_id = l.stream_id)
      join users u on u.id = a.user_id and u.active = true and u.role in ('teacher','admin','super_admin')
      where l.status = 'active' and l.id = any($1::text[])
      order by u.full_name, l.full_name
    `, [linkedLearnerIds]);
    assert.deepEqual(options.rows, [
      { teacherId: "staff-dos", teacherName: "Assigned DOS", learnerId: "learner-a", learnerName: "Learner A", assignmentLabel: "Director of Studies" },
      { teacherId: "teacher-class", teacherName: "Class Teacher", learnerId: "learner-a", learnerName: "Learner A", assignmentLabel: "Class teacher" },
      { teacherId: "teacher-subject", teacherName: "Subject Teacher", learnerId: "learner-a", learnerName: "Learner A", assignmentLabel: "Teacher" },
    ]);

    const legacyLinked = await db.query(`
      select learner_id as "learnerId" from parent_links where parent_user_id = 'parent-legacy'
      union select learner_id as "learnerId" from users where id = 'parent-legacy' and learner_id is not null
    `);
    assert.deepEqual(legacyLinked.rows.map((row) => row.learnerId), ["learner-legacy"]);
  } finally {
    await db.close();
  }
});
