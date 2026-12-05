/* eslint-disable @typescript-eslint/no-require-imports -- Node.js CommonJS module and built-in test runner. */
const { chmodSync, readFileSync, renameSync, writeFileSync } = require("node:fs");

function readDesktopSyncSettings(filePath) {
  try {
    const value = JSON.parse(readFileSync(filePath, "utf8"));
    return {
      autoSync: value?.autoSync === true,
      lastSync: typeof value?.lastSync === "string" && Number.isFinite(Date.parse(value.lastSync)) ? value.lastSync : "",
    };
  } catch {
    return { autoSync: false, lastSync: "" };
  }
}

function writeDesktopSyncSettings(filePath, input, platform = process.platform) {
  if (!input || typeof input.autoSync !== "boolean") throw new Error("Invalid desktop sync settings.");
  const current = readDesktopSyncSettings(filePath);
  const lastSync = input.lastSync === undefined ? current.lastSync : input.lastSync;
  if (typeof lastSync !== "string" || (lastSync !== "" && !Number.isFinite(Date.parse(lastSync)))) {
    throw new Error("Invalid last synchronization timestamp.");
  }
  const temporaryPath = `${filePath}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify({ autoSync: input.autoSync, lastSync })}\n`, { mode: 0o600 });
  if (platform !== "win32") chmodSync(temporaryPath, 0o600);
  renameSync(temporaryPath, filePath);
  return { autoSync: input.autoSync, lastSync };
}

module.exports = { readDesktopSyncSettings, writeDesktopSyncSettings };
