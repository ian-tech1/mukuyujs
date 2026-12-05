#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  findDesktopExcludedStatements,
  stripDesktopPersonalDataSeeds,
} from "./desktop-migration-sanitizer.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE_MIGRATIONS = join(ROOT, "migrations");
const STAGED_MIGRATIONS = join(ROOT, "desktop-migrations");
const OUTPUT_DIR = join(ROOT, ".output");
const RUNTIME_DIR = join(ROOT, "desktop-runtime");
const VITE_ENTRY = join(ROOT, "node_modules", "vite", "bin", "vite.js");
const SERVER_ENTRY = join(OUTPUT_DIR, "server", "index.mjs");
const PACKAGED_SERVER_ENTRY = join(RUNTIME_DIR, "server", "index.mjs");

/** @returns {NodeJS.ProcessEnv} */
function buildEnvironment() {
  const home = process.env.HOME || process.env.USERPROFILE || ROOT;
  const temp = process.env.TMPDIR || process.env.TEMP || "/tmp";
  const env = {
    PATH: process.env.PATH || "",
    HOME: home,
    USERPROFILE: process.env.USERPROFILE || home,
    TMPDIR: temp,
    TEMP: process.env.TEMP || temp,
    TMP: process.env.TMP || temp,
    LANG: process.env.LANG || "en_US.UTF-8",
    NODE_ENV: "production",
    MUKUYU_DESKTOP_BUILD: "1",
    VITE_AUTH_ENABLED: "false",
  };
  for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "APPDATA", "LOCALAPPDATA", "COMSPEC"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

/** @param {string} entry @param {string[]} [args] */
function runNode(entry, args = []) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: ROOT,
    env: buildEnvironment(),
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Desktop build step failed (${relative(ROOT, entry)}; exit ${result.status ?? "unknown"}).`);
  }
}

function stageSanitizedMigrations() {
  rmSync(STAGED_MIGRATIONS, { recursive: true, force: true });
  mkdirSync(STAGED_MIGRATIONS, { recursive: true });
  const names = readdirSync(SOURCE_MIGRATIONS).filter((name) => name.endsWith(".sql"));
  if (names.length === 0) throw new Error("No school database migrations were found.");
  const excluded = [];
  for (const name of names) {
    const source = readFileSync(join(SOURCE_MIGRATIONS, name), "utf8");
    excluded.push(...findDesktopExcludedStatements(source));
    const safeCopy = stripDesktopPersonalDataSeeds(name, source);
    if (findDesktopExcludedStatements(safeCopy).length > 0) {
      throw new Error("The staged desktop migrations still contain restricted learner or mark seed rows.");
    }
    writeFileSync(join(STAGED_MIGRATIONS, name), safeCopy, { mode: 0o600 });
  }
  if (excluded.length < 2) {
    throw new Error("Expected sensitive learner/mark seed statements were not found; refusing to package an unverified database.");
  }
  return excluded;
}

/** @param {string} directory @returns {string[]} */
function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** @param {string[]} excludedStatements */
function assertBundleDoesNotContainPersonalSeeds(excludedStatements) {
  const files = listFiles(OUTPUT_DIR);
  if (files.length === 0) throw new Error("The desktop build output is empty.");
  const bundleTexts = files
    .filter((path) => /\.(?:mjs|js|map|json|sql|html)$/i.test(path))
    .map((path) => readFileSync(path, "utf8"));

  for (const statement of excludedStatements) {
    const insertStart = statement.search(/\binsert\s+into\s+(?:public\s*\.\s*)?(?:learners|marks)\b/i);
    if (insertStart < 0) continue;
    const sql = statement.slice(insertStart).trim();
    const needles = [JSON.stringify(sql), sql];
    if (bundleTexts.some((text) => needles.some((needle) => text.includes(needle)))) {
      throw new Error("The desktop bundle contains restricted learner or mark seed SQL; packaging has been stopped.");
    }
  }
}

function main() {
  if (!existsSync(VITE_ENTRY)) throw new Error("Vite's build entry is missing; reinstall the locked project dependencies.");
  rmSync(OUTPUT_DIR, { recursive: true, force: true });
  rmSync(RUNTIME_DIR, { recursive: true, force: true });
  const excludedStatements = stageSanitizedMigrations();
  try {
    runNode(VITE_ENTRY, ["build"]);
    runNode(join(ROOT, "scripts", "copy-pglite-assets.mjs"), [".output/server"]);
    if (!existsSync(SERVER_ENTRY)) throw new Error("Desktop build did not produce .output/server/index.mjs.");
    assertBundleDoesNotContainPersonalSeeds(excludedStatements);
    cpSync(OUTPUT_DIR, RUNTIME_DIR, { recursive: true, dereference: true });
    if (!existsSync(PACKAGED_SERVER_ENTRY)) throw new Error("Desktop runtime staging did not produce desktop-runtime/server/index.mjs.");
    console.log("[desktop-build] Sanitized Node server staged at desktop-runtime/server/index.mjs; restricted learner/mark seeds and Neon credentials were excluded.");
  } finally {
    rmSync(STAGED_MIGRATIONS, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(`[desktop-build] ${error instanceof Error ? error.message : "Build failed."}`);
  process.exitCode = 1;
}
