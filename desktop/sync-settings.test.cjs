/* eslint-disable @typescript-eslint/no-require-imports -- Node.js CommonJS module and built-in test runner. */
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { readDesktopSyncSettings, writeDesktopSyncSettings } = require("./sync-settings.cjs");

test("missing sync-settings file safely defaults to manual sync", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mukuyu-sync-settings-"));
  try {
    assert.deepEqual(readDesktopSyncSettings(path.join(directory, "settings.json")), { autoSync: false, lastSync: "" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("opt-in and last successful transfer persist across reads", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mukuyu-sync-settings-"));
  const filePath = path.join(directory, "settings.json");
  try {
    const state = { autoSync: true, lastSync: "2026-12-05T18:00:00.000Z" };
    assert.deepEqual(writeDesktopSyncSettings(filePath, state), state);
    assert.deepEqual(readDesktopSyncSettings(filePath), state);
    assert.deepEqual(JSON.parse(readFileSync(filePath, "utf8")), state);
    assert.deepEqual(writeDesktopSyncSettings(filePath, { autoSync: false }), { autoSync: false, lastSync: state.lastSync });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("corrupt stored settings fail closed without enabling automatic sync", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mukuyu-sync-settings-"));
  const filePath = path.join(directory, "settings.json");
  try {
    writeFileSync(filePath, "not-json");
    assert.deepEqual(readDesktopSyncSettings(filePath), { autoSync: false, lastSync: "" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("invalid setting values and timestamps are rejected", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mukuyu-sync-settings-"));
  const filePath = path.join(directory, "settings.json");
  try {
    assert.throws(() => writeDesktopSyncSettings(filePath, { autoSync: "yes" }), /Invalid desktop sync settings/);
    assert.throws(() => writeDesktopSyncSettings(filePath, { autoSync: true, lastSync: "tomorrow" }), /Invalid last synchronization timestamp/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
