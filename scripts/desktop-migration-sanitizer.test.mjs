import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findDesktopExcludedStatements, stripDesktopPersonalDataSeeds } from "./desktop-migration-sanitizer.mjs";

const initialSchoolMigration = readFileSync(
  new URL("../migrations/0002_school.sql", import.meta.url),
  "utf8",
);

test("desktop sanitizer removes learner and mark seed rows but keeps schema and reference data", () => {
  const sanitized = stripDesktopPersonalDataSeeds(
    "/migrations/0002_school.sql",
    initialSchoolMigration,
  );
  assert.doesNotMatch(sanitized, /^\s*insert\s+into\s+learners\b/im);
  assert.doesNotMatch(sanitized, /^\s*insert\s+into\s+marks\b/im);
  assert.match(sanitized, /create\s+table(?:\s+if\s+not\s+exists)?\s+learners\b/i);
  assert.match(sanitized, /create\s+table(?:\s+if\s+not\s+exists)?\s+marks\b/i);
  assert.match(sanitized, /insert\s+into\s+grades\b/i);
  assert.match(sanitized, /insert\s+into\s+subjects\b/i);
  assert.match(sanitized, /insert\s+into\s+school_profile\b/i);
});

test("sanitizer preserves migrations without excluded personal data", () => {
  const harmlessSql = "-- no personal rows\nselect 1;\n";
  assert.equal(
    stripDesktopPersonalDataSeeds("0003_terms.sql", harmlessSql),
    harmlessSql,
  );
  assert.equal(
    stripDesktopPersonalDataSeeds("/migrations/0002_school.sql", "-- no personal rows\n"),
    "-- no personal rows\n",
  );
});

test("desktop migration copy omits hard-coded learner public report access codes", () => {
  const termsMigration = readFileSync(new URL("../migrations/0003_terms.sql", import.meta.url), "utf8");
  const sanitized = stripDesktopPersonalDataSeeds("0003_terms.sql", termsMigration);
  assert.ok(findDesktopExcludedStatements(termsMigration).length > 0);
  assert.doesNotMatch(sanitized, /^\s*update\s+learners\s+set\s+public_code\b/im);
  assert.match(sanitized, /create\s+table\s+if\s+not\s+exists\s+academic_years\b/i);
});

test("statement scanning preserves other SQL containing quoted semicolons", () => {
  const input = [
    "create table learners (id text);",
    "insert into learners values ('a;still-one-row');",
    "insert into school_profile values ('value;kept');",
    "do $body$ begin raise notice 'inside;body'; end $body$;",
  ].join("\n");
  const sanitized = stripDesktopPersonalDataSeeds("0002_school.sql", input);
  assert.doesNotMatch(sanitized, /insert\s+into\s+learners\b/i);
  assert.match(sanitized, /insert\s+into\s+school_profile\s+values\s*\('value;kept'\)/i);
  assert.match(sanitized, /inside;body/);
});
