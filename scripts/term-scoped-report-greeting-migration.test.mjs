import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const here = dirname(fileURLToPath(import.meta.url));
const migration = await readFile(join(here, "..", "migrations", "0059_report_link_and_term_greeting_options.sql"), "utf8");

test("legacy greeting and requirements carry into only the active year-term without overwriting scoped data", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table school_profile (
        id integer primary key,
        active_year_id text not null,
        active_term_id text not null,
        greeting text not null,
        requirements text not null
      );
      create table term_dates (
        year_id text not null,
        term_id text not null,
        requirements text not null default '',
        primary key (year_id, term_id)
      );
      insert into school_profile values (1, 'y2026', 't3', 'JS Teachers wish you a Merry Christmas!', 'Calculator | Geometrical set');
      insert into term_dates (year_id, term_id, requirements) values
        ('y2026', 't1', ''), ('y2026', 't2', 'Term 2 items'),
        ('y2026', 't3', ''), ('y2025', 't3', 'Older year items');
    `);

    await db.exec(migration);
    const first = await db.query(`select year_id, term_id, requirements, greeting from term_dates order by year_id, term_id`);
    assert.deepEqual(first.rows, [
      { year_id: "y2025", term_id: "t3", requirements: "Older year items", greeting: "" },
      { year_id: "y2026", term_id: "t1", requirements: "", greeting: "" },
      { year_id: "y2026", term_id: "t2", requirements: "Term 2 items", greeting: "" },
      { year_id: "y2026", term_id: "t3", requirements: "Calculator | Geometrical set", greeting: "JS Teachers wish you a Merry Christmas!" },
    ]);

    await db.exec(`update term_dates set requirements = '2026 T3 revised', greeting = 'Happy New Year' where year_id = 'y2026' and term_id = 't3'`);
    await db.exec(migration);
    const second = await db.query(`select requirements, greeting from term_dates where year_id = 'y2026' and term_id = 't3'`);
    assert.deepEqual(second.rows, [{ requirements: "2026 T3 revised", greeting: "Happy New Year" }], "rerunning the migration must preserve term-specific edits");

    const defaults = await db.query(`select show_report_primary_link, show_report_backup_link, report_cat_position_color, underline_cat_positions, cat_position_line_style from school_profile where id = 1`);
    assert.deepEqual(defaults.rows, [{ show_report_primary_link: true, show_report_backup_link: true, report_cat_position_color: "#0e2a4a", underline_cat_positions: true, cat_position_line_style: "solid" }]);
  } finally {
    await db.close();
  }
});
