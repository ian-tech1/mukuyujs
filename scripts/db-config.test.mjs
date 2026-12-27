// @ts-check
import assert from "node:assert/strict";
import test from "node:test";
import {
  isNeonDatabaseUrl,
  isPooledDatabaseUrl,
  migrationDatabaseUrl,
  migrationDecision,
  runtimeDbDecision,
} from "./db-config.mjs";

// Fake hosts only — no real credentials anywhere in this file.
const POOLED = "postgres://user:pass@ep-example-pooler.eu-central-1.aws.neon.tech/db";
const DIRECT = "postgres://user:pass@ep-example.eu-central-1.aws.neon.tech/db";

test("pooled vs direct Neon host detection", () => {
  assert.equal(isPooledDatabaseUrl(POOLED), true);
  assert.equal(isPooledDatabaseUrl(DIRECT), false);
  assert.equal(isNeonDatabaseUrl(POOLED), true);
  assert.equal(isPooledDatabaseUrl("not a url"), false);
  assert.equal(isPooledDatabaseUrl(undefined), false);
  assert.equal(isPooledDatabaseUrl("  "), false);
});

test("production without DATABASE_URL fails closed, no silent fallback", () => {
  const d = runtimeDbDecision({ VERCEL_ENV: "production" });
  assert.equal(d.backend, "pglite");
  assert.match(d.fatal ?? "", /DATABASE_URL is not set/);
  // Desktop local database is deliberate, not a fallback.
  const desktop = runtimeDbDecision({
    VERCEL_ENV: "production",
    MUKUYU_PGLITE_DATA_DIR: "/tmp/school-db",
  });
  assert.equal(desktop.fatal, undefined);
  // Preview/local keep the embedded fallback.
  assert.equal(runtimeDbDecision({ VERCEL_ENV: "preview" }).fatal, undefined);
  assert.equal(runtimeDbDecision({}).fatal, undefined);
});

test("production direct endpoint warns to use pooled runtime URL", () => {
  const pooled = runtimeDbDecision({ VERCEL_ENV: "production", DATABASE_URL: POOLED });
  assert.equal(pooled.backend, "neon");
  assert.deepEqual(pooled.warnings, []);
  const direct = runtimeDbDecision({ VERCEL_ENV: "production", DATABASE_URL: DIRECT });
  assert.equal(direct.backend, "neon");
  assert.match(direct.warnings.join(" "), /pooled \(-pooler\)/);
  const preview = runtimeDbDecision({ VERCEL_ENV: "preview", DATABASE_URL: POOLED });
  assert.match(preview.warnings.join(" "), /never the production database/);
});

test("preview builds never migrate; production and local do", () => {
  const preview = migrationDecision({ VERCEL_ENV: "preview", DATABASE_URL: POOLED });
  assert.equal(preview.run, false);
  assert.match(preview.reason, /preview build can never/);
  assert.equal(
    migrationDecision({ VERCEL_ENV: "development", DATABASE_URL: POOLED }).run,
    false,
  );
  assert.equal(
    migrationDecision({
      VERCEL_ENV: "preview",
      DATABASE_URL: POOLED,
      MUKUYU_ALLOW_MIGRATIONS: "1",
    }).run,
    true,
  );
  assert.equal(migrationDecision({ VERCEL_ENV: "production", DATABASE_URL: POOLED }).run, true);
  assert.equal(migrationDecision({ DATABASE_URL: POOLED }).run, true);
  assert.equal(migrationDecision({ VERCEL_ENV: "production" }).run, false);
});

test("migrations prefer unpooled/direct URL and warn on pooled", () => {
  const env = {
    VERCEL_ENV: "production",
    DATABASE_URL: POOLED,
    DATABASE_URL_UNPOOLED: DIRECT,
  };
  const d = migrationDecision(env);
  assert.equal(d.source, "DATABASE_URL_UNPOOLED");
  assert.deepEqual(d.warnings, []);
  assert.equal(migrationDatabaseUrl(env), DIRECT);
  assert.equal(
    migrationDecision({ VERCEL_ENV: "production", DATABASE_URL: POOLED, DIRECT_URL: DIRECT })
      .source,
    "DIRECT_URL",
  );
  const pooledOnly = migrationDecision({ VERCEL_ENV: "production", DATABASE_URL: POOLED });
  assert.match(pooledOnly.warnings.join(" "), /DATABASE_URL_UNPOOLED/);
});
