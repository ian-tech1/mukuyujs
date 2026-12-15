import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const here = dirname(fileURLToPath(import.meta.url));
const migration = await readFile(join(here, "..", "migrations", "0058_term_scoped_cat_notes.sql"), "utf8");

test("legacy CAT note carries into only its active year-term and leaves other term notes isolated", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table school_profile (
        id integer primary key,
        active_year_id text not null,
        active_term_id text not null,
        cat_note text not null
      );
      create table term_dates (
        year_id text not null,
        term_id text not null,
        primary key (year_id, term_id)
      );
      insert into school_profile values (1, 'y2026', 't3', 'CAT 1 IS END TERM 2 EXAM');
      insert into term_dates (year_id, term_id) values
        ('y2026', 't1'), ('y2026', 't2'), ('y2026', 't3'), ('y2025', 't3');
    `);

    await db.exec(migration);

    const firstPass = await db.query(`
      select year_id, term_id, cat_note
      from term_dates
      order by year_id, term_id
    `);
    assert.deepEqual(firstPass.rows, [
      { year_id: "y2025", term_id: "t3", cat_note: "" },
      { year_id: "y2026", term_id: "t1", cat_note: "" },
      { year_id: "y2026", term_id: "t2", cat_note: "" },
      { year_id: "y2026", term_id: "t3", cat_note: "CAT 1 IS END TERM 2 EXAM" },
    ]);

    await db.exec("update term_dates set cat_note = 'CAT 2 — term-specific note' where year_id = 'y2026' and term_id = 't2'");
    await db.exec(migration);
    const secondPass = await db.query(`
      select year_id, term_id, cat_note
      from term_dates
      order by year_id, term_id
    `);
    assert.deepEqual(secondPass.rows, [
      { year_id: "y2025", term_id: "t3", cat_note: "" },
      { year_id: "y2026", term_id: "t1", cat_note: "" },
      { year_id: "y2026", term_id: "t2", cat_note: "CAT 2 — term-specific note" },
      { year_id: "y2026", term_id: "t3", cat_note: "CAT 1 IS END TERM 2 EXAM" },
    ], "rerunning migration must not duplicate, overwrite, or spread the legacy note");
  } finally {
    await db.close();
  }
});
