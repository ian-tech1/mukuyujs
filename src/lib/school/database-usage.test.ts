import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_DATABASE_LIMIT_BYTES,
  formatBytes,
  parseStorageLimit,
  usageSummary,
} from "./database-usage.ts";

test("formatBytes uses decimal units like Neon plan limits", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(999), "999 B");
  assert.equal(formatBytes(1_500), "1.50 KB");
  assert.equal(formatBytes(34_740_000), "34.7 MB");
  assert.equal(formatBytes(1_000_000_000), "1.00 GB");
  assert.equal(formatBytes(Number.NaN), "0 B");
});

test("usageSummary reports remaining space and warning levels", () => {
  const half = usageSummary(500_000_000, 1_000_000_000);
  assert.equal(half.remainingBytes, 500_000_000);
  assert.equal(half.usedPercent, 50);
  assert.equal(half.level, "ok");
  assert.equal(usageSummary(720_000_000, 1_000_000_000).level, "watch");
  assert.equal(usageSummary(900_000_000, 1_000_000_000).level, "warning");
  const over = usageSummary(1_200_000_000, 1_000_000_000);
  assert.equal(over.remainingBytes, 0);
  assert.equal(over.level, "critical");
});

test("storage limit defaults to Neon Free 1 GB and honours env overrides", () => {
  assert.deepEqual(parseStorageLimit({}), {
    limitBytes: DEFAULT_DATABASE_LIMIT_BYTES,
    limitSource: "neon-free-default",
  });
  assert.deepEqual(parseStorageLimit({ NEON_STORAGE_LIMIT_MB: "512" }), {
    limitBytes: 512_000_000,
    limitSource: "env",
  });
  assert.deepEqual(
    parseStorageLimit({ DATABASE_STORAGE_LIMIT_BYTES: "2000000000", NEON_STORAGE_LIMIT_MB: "512" }),
    { limitBytes: 2_000_000_000, limitSource: "env" },
  );
  assert.equal(parseStorageLimit({ NEON_STORAGE_LIMIT_MB: "junk" }).limitSource, "neon-free-default");
});

import { DATABASE_CLEANUP_CATEGORIES, normalizeCleanupSelection } from "./database-usage.ts";

test("cleanup allowlist never includes core or sync tables", () => {
  const ids = DATABASE_CLEANUP_CATEGORIES.map((c) => c.id);
  for (const banned of ["learners", "marks", "documents", "native_sync_change_log", "users"]) {
    assert.equal(ids.includes(banned as never), false);
  }
  assert.ok(ids.includes("expired_codes"));
  assert.ok(ids.includes("excess_snapshots"));
});

test("normalizeCleanupSelection drops unknowns and clamps retention", () => {
  assert.deepEqual(normalizeCleanupSelection("junk"), []);
  assert.deepEqual(
    normalizeCleanupSelection([
      { id: "learners", days: 1 },
      { id: "read_notifications", days: 999 },
      { id: "read_notifications", days: 90 },
      { id: "expired_codes", days: 365 },
    ]),
    [
      { id: "read_notifications", days: 180 },
      { id: "expired_codes", days: 0 },
    ],
  );
});

import { readFileSync } from "node:fs";
import { cacheHitPercent, formatSeconds } from "./database-usage.ts";

test("compute helpers: cache hit and durations", () => {
  assert.equal(cacheHitPercent(0, 0), null);
  assert.equal(cacheHitPercent(90, 10), 90);
  assert.equal(formatSeconds(45), "45s");
  assert.equal(formatSeconds(125), "2m 5s");
  assert.equal(formatSeconds(3725), "1h 2m");
});

test("cleanup preview alias regression: office_backups uses t.kind", () => {
  const source = readFileSync(new URL("./database-cleanup-server.ts", import.meta.url), "utf8");
  assert.ok(source.includes("b2.kind = t.kind"));
  assert.equal(source.includes("= office_backups.kind"), false);
  assert.ok(source.includes("delete from ${part.table} t where"));
});
