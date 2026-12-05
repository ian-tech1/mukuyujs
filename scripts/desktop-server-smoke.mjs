#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const [electronExecutableArg, appRootArg] = process.argv.slice(2);
if (!electronExecutableArg || !appRootArg) {
  console.error(
    "Usage: node scripts/desktop-server-smoke.mjs <packaged-electron-executable> <installed-app-root>",
  );
  process.exit(2);
}

const electronExecutable = resolve(electronExecutableArg);
const appRoot = resolve(appRootArg);
const serverEntry = join(appRoot, "desktop-runtime", "server", "index.mjs");
if (!existsSync(electronExecutable))
  throw new Error(`Packaged Electron executable not found: ${electronExecutable}`);
if (!existsSync(serverEntry)) throw new Error(`Packaged embedded server not found: ${serverEntry}`);

function chooseLoopbackPort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() =>
          reject(
            new Error("Could not allocate a loopback port for the packaged-server smoke test."),
          ),
        );
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

const pause = (ms) => new Promise((resolvePause) => setTimeout(resolvePause, ms));
const port = await chooseLoopbackPort();
const origin = `http://127.0.0.1:${port}`;
const healthSecret = randomBytes(32).toString("hex");
const dataRoot = mkdtempSync(join(tmpdir(), "mukuyu-desktop-server-smoke-"));
const env = {
  PATH: process.env.PATH ?? "",
  HOME: dataRoot,
  USERPROFILE: dataRoot,
  TMPDIR: dataRoot,
  TEMP: dataRoot,
  TMP: dataRoot,
  APPDATA: join(dataRoot, "AppData", "Roaming"),
  LOCALAPPDATA: join(dataRoot, "AppData", "Local"),
  NODE_ENV: "production",
  MUKUYU_DESKTOP_BUILD: "1",
  ELECTRON_RUN_AS_NODE: "1",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  MUKUYU_PGLITE_DATA_DIR: join(dataRoot, "school-database"),
  MUKUYU_DESKTOP_HEALTH_SECRET: healthSecret,
  HOST: "127.0.0.1",
  NITRO_HOST: "127.0.0.1",
  PORT: String(port),
  NITRO_PORT: String(port),
  BETTER_AUTH_URL: origin,
};
for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC"]) {
  if (process.env[key]) env[key] = process.env[key];
}

const child = spawn(electronExecutable, [serverEntry], {
  cwd: appRoot,
  env,
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});
let childOutput = "";
let startupError = null;
child.stdout.on("data", (chunk) => {
  childOutput = `${childOutput}${chunk}`.slice(-8000);
});
child.stderr.on("data", (chunk) => {
  childOutput = `${childOutput}${chunk}`.slice(-8000);
});
child.once("error", (error) => {
  startupError = error;
});
const exited = new Promise((resolveExit) =>
  child.once("exit", (code, signal) => resolveExit({ code, signal })),
);

try {
  const deadline = Date.now() + 60_000;
  let lastIssue = "No health response yet.";
  let ready = false;
  while (Date.now() < deadline) {
    if (startupError) throw startupError;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Packaged server process exited early (code=${child.exitCode}, signal=${child.signalCode}). ${childOutput}`,
      );
    }
    try {
      const nonce = randomBytes(32).toString("hex");
      const response = await fetch(`${origin}/api/desktop-health`, {
        headers: { "x-mukuyu-desktop-nonce": nonce },
        signal: AbortSignal.timeout(2_000),
      });
      const payload = await response.json();
      const expectedProof = createHmac("sha256", healthSecret).update(nonce).digest("hex");
      if (response.ok && payload?.proof === expectedProof) {
        const home = await fetch(`${origin}/`, { signal: AbortSignal.timeout(3_000) });
        if (home.status === 200) {
          console.log(
            `Packaged desktop server smoke test passed: signed database-ready health check and portal HTTP ${home.status}.`,
          );
          ready = true;
          break;
        }
        lastIssue = `Portal returned HTTP ${home.status}.`;
      } else {
        lastIssue = `Health endpoint returned HTTP ${response.status} without the expected signed proof.`;
      }
    } catch (error) {
      lastIssue = error instanceof Error ? error.message : String(error);
    }
    await pause(250);
  }
  if (!ready)
    throw new Error(
      `Packaged server did not become ready within 60 seconds. Last issue: ${lastIssue}. ${childOutput}`,
    );
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await Promise.race([exited, pause(5_000)]);
  try {
    rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    /* The runner removes its temporary directory after the job. */
  }
}
