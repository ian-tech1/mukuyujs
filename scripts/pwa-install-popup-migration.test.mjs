import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const here = dirname(fileURLToPath(import.meta.url));
const migration = await readFile(join(here, "..", "migrations", "0060_pwa_install_popup_visibility.sql"), "utf8");

test("PWA install popup visibility defaults on and preserves the Super Admin choice", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create table welcome_page (id integer primary key); insert into welcome_page (id) values (1);`);
    await db.exec(migration);
    const defaults = await db.query(`select pwa_install_prompt_enabled from welcome_page where id = 1`);
    assert.deepEqual(defaults.rows, [{ pwa_install_prompt_enabled: true }]);

    await db.exec(`update welcome_page set pwa_install_prompt_enabled = false where id = 1`);
    await db.exec(migration);
    const saved = await db.query(`select pwa_install_prompt_enabled from welcome_page where id = 1`);
    assert.deepEqual(saved.rows, [{ pwa_install_prompt_enabled: false }], "rerunning the migration must preserve the saved choice");
  } finally {
    await db.close();
  }
});
