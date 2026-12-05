/* eslint-disable @typescript-eslint/no-require-imports -- Electron's main process is CommonJS. */
const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } = require("electron");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { createHmac, randomBytes } = require("node:crypto");
const { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { isAllowedWindowUrl, isSafeHttpsUrl, isTrustedLocalUrl } = require("./navigation-policy.cjs");
const { findLatestDesktopRelease, isNewerDesktopRelease } = require("./update-checker.cjs");
const { readDesktopSyncSettings, writeDesktopSyncSettings } = require("./sync-settings.cjs");

const SCHOOL_URL = "https://mukuyujs.vercel.app";
const DESKTOP_RELEASE_API = "https://api.github.com/repos/ian-tech1/mukuyujs/releases?per_page=100";
const DESKTOP_RELEASES_URL = "https://github.com/ian-tech1/mukuyujs/releases/latest";
const BUILD_INFO_FILE = path.join(__dirname, "build-info.json");
const TOKEN_FILE = "offline-sync-token.bin";
const SECRET_FILE = "desktop-session-secret";
let embeddedServer = null;
let localOrigin = "";
let mainWindow = null;
let mainWindowMode = "online";
let quitting = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

function userDataFile(name) {
  return path.join(app.getPath("userData"), name);
}

function ensurePrivateDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(directory, 0o700);
}

function prepareLocalStorage() {
  ensurePrivateDirectory(app.getPath("userData"));
  ensurePrivateDirectory(userDataFile("school-database"));
}

function getSessionSecret() {
  const secretPath = userDataFile(SECRET_FILE);
  if (existsSync(secretPath)) {
    if (process.platform !== "win32") chmodSync(secretPath, 0o600);
    return readFileSync(secretPath, "utf8").trim();
  }
  const secret = randomBytes(32).toString("hex");
  writeFileSync(secretPath, `${secret}\n`, { mode: 0o600 });
  return secret;
}

function getInstalledBuildTag() {
  try {
    const buildInfo = JSON.parse(readFileSync(BUILD_INFO_FILE, "utf8"));
    return typeof buildInfo.tag === "string" ? buildInfo.tag : null;
  } catch {
    return null;
  }
}

async function checkForDesktopUpdate({ manual = false } = {}) {
  try {
    const response = await fetch(DESKTOP_RELEASE_API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Mukuyu-Junior-School-Desktop" },
      signal: AbortSignal.timeout(6_000),
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
    const releases = await response.json();
    const release = findLatestDesktopRelease(releases);
    const latestTag = typeof release?.tag_name === "string" ? release.tag_name : "";
    const releaseUrl = latestTag
      ? `https://github.com/ian-tech1/mukuyujs/releases/tag/${encodeURIComponent(latestTag)}`
      : DESKTOP_RELEASES_URL;
    const installedTag = getInstalledBuildTag();
    const isNewer = isNewerDesktopRelease(latestTag, installedTag);

    if (!isNewer) {
      if (manual) {
        const { response: choice } = await dialog.showMessageBox(mainWindow || undefined, {
          type: "info",
          buttons: ["OK", "Open GitHub Releases"],
          defaultId: 0,
          cancelId: 0,
          title: "No newer desktop build found",
          message: "This desktop app is up to date.",
          detail: `Installed build: ${installedTag || "local development build"}. Latest published build: ${latestTag || "not available"}.`,
        });
        if (choice === 1) await shell.openExternal(releaseUrl);
      }
      return;
    }

    const stateFile = userDataFile("desktop-update-notice.json");
    let lastNotifiedTag = "";
    try { lastNotifiedTag = JSON.parse(readFileSync(stateFile, "utf8")).lastNotifiedTag || ""; } catch { /* first check */ }
    if (!manual && lastNotifiedTag === latestTag) return;

    const { response: choice } = await dialog.showMessageBox(mainWindow || undefined, {
      type: "info",
      buttons: ["Open Release / Download", "Later"],
      defaultId: 0,
      cancelId: 1,
      title: "A desktop update is available",
      message: `A newer desktop build (${latestTag}) is available.`,
      detail: "The app will not install updates silently. Open the official GitHub release page to download the Windows setup or portable app; close the app before installing.",
    });
    if (!manual) writeFileSync(stateFile, JSON.stringify({ lastNotifiedTag: latestTag }), { mode: 0o600 });
    if (choice === 0) await shell.openExternal(releaseUrl);
  } catch {
    // Never interrupt normal startup when the network or GitHub API is unavailable.
    if (manual) {
      const { response: choice } = await dialog.showMessageBox(mainWindow || undefined, {
        type: "warning",
        buttons: ["OK", "Open GitHub Releases"],
        defaultId: 0,
        cancelId: 0,
        title: "Could not check for updates",
        message: "The latest desktop release could not be checked right now.",
        detail: "Check your internet connection and try again, or open the official release page to check manually.",
      });
      if (choice === 1) await shell.openExternal(DESKTOP_RELEASES_URL);
    }
  }
}

function minimalServerEnvironment() {
  const home = app.getPath("home");
  const temp = app.getPath("temp");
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
    ELECTRON_RUN_AS_NODE: "1",
    SESSION_SECRET: getSessionSecret(),
    MUKUYU_PGLITE_DATA_DIR: userDataFile("school-database"),
    VITE_AUTH_ENABLED: "false",
    BETTER_AUTH_URL: "http://127.0.0.1",
  };
  for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "APPDATA", "LOCALAPPDATA", "COMSPEC"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function getFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not select a local portal port.")));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForPortal(child, url, healthSecret, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.startupError) throw child.startupError;
    if (child.exitCode !== null || child.signalCode) {
      throw new Error("The embedded school portal stopped before it was ready.");
    }
    try {
      const nonce = randomBytes(32).toString("hex");
      const expected = createHmac("sha256", healthSecret).update(nonce).digest("hex");
      const health = await fetch(`${url}/api/desktop-health`, {
        headers: { "x-mukuyu-desktop-nonce": nonce },
        signal: AbortSignal.timeout(2_000),
      });
      const result = await health.json();
      if (health.ok && result?.proof === expected) {
        const home = await fetch(url, { signal: AbortSignal.timeout(2_000) });
        if (home.status === 200) return;
      }
    } catch {
      // A free-port race or an early server failure is retried until the child exits.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The embedded school portal did not start in time.");
}

function recordServerDiagnostic(message) {
  const logPath = userDataFile("desktop-server.log");
  try {
    appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, { encoding: "utf8", mode: 0o600 });
    if (process.platform !== "win32") chmodSync(logPath, 0o600);
  } catch (error) {
    console.error("Could not write the embedded-server diagnostic log:", error);
  }
  return logPath;
}

async function startEmbeddedPortal() {
  const appRoot = app.getAppPath();
  const serverEntryCandidates = [
    path.join(appRoot, "desktop-runtime", "server", "index.mjs"),
    path.join(appRoot, ".output", "server", "index.mjs"),
  ];
  const serverEntry = serverEntryCandidates.find((candidate) => existsSync(candidate));
  if (!serverEntry) {
    const checkedPaths = serverEntryCandidates.join("; ");
    const logPath = recordServerDiagnostic(`No embedded portal server entry was found. app.getAppPath()=${appRoot}; process.resourcesPath=${process.resourcesPath}; checked=${checkedPaths}`);
    throw new Error(`The local school server is missing from this installation. Checked: ${checkedPaths}. Diagnostics: ${logPath}`);
  }
  const port = await getFreeLoopbackPort();
  localOrigin = `http://127.0.0.1:${port}`;
  const childEnv = minimalServerEnvironment();
  const healthSecret = randomBytes(32).toString("hex");
  childEnv.MUKUYU_DESKTOP_HEALTH_SECRET = healthSecret;
  childEnv.BETTER_AUTH_URL = localOrigin;
  childEnv.HOST = "127.0.0.1";
  childEnv.NITRO_HOST = "127.0.0.1";
  childEnv.PORT = String(port);
  childEnv.NITRO_PORT = String(port);

  const logPath = userDataFile("desktop-server.log");
  const logFd = openSync(logPath, "a", 0o600);
  if (process.platform !== "win32") chmodSync(logPath, 0o600);
  const previousUmask = process.platform === "win32" ? null : process.umask(0o077);
  try {
    embeddedServer = spawn(process.execPath, [serverEntry], {
      cwd: appRoot,
      env: childEnv,
      stdio: ["ignore", logFd, logFd],
      windowsHide: true,
    });
    embeddedServer.once("error", (error) => { embeddedServer.startupError = error; });
  } finally {
    if (previousUmask !== null) process.umask(previousUmask);
    closeSync(logFd);
  }
  await waitForPortal(embeddedServer, `${localOrigin}/`, healthSecret);
}

function isTrustedLocalSender(event) {
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  return Boolean(localOrigin) && isTrustedLocalUrl(senderUrl, localOrigin);
}

function readSyncToken() {
  if (!safeStorage.isEncryptionAvailable()) return null;
  const tokenPath = userDataFile(TOKEN_FILE);
  if (!existsSync(tokenPath)) return null;
  return safeStorage.decryptString(readFileSync(tokenPath));
}

function clearSyncToken() {
  const tokenPath = userDataFile(TOKEN_FILE);
  if (existsSync(tokenPath)) unlinkSync(tokenPath);
}

const SYNC_SETTINGS_FILE = "desktop-sync-settings.json";

ipcMain.handle("mukuyu:desktop-sync-settings:get", (event) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  return readDesktopSyncSettings(userDataFile(SYNC_SETTINGS_FILE));
});

ipcMain.handle("mukuyu:desktop-sync-settings:set", (event, input) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  return writeDesktopSyncSettings(userDataFile(SYNC_SETTINGS_FILE), input);
});

function sendSyncRequest(pathname, body, token) {
  return fetch(`${SCHOOL_URL}${pathname}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  }).then(async (response) => {
    let data;
    try {
      data = await response.json();
    } catch {
      data = { error: "The school server returned an unreadable response." };
    }
    return { ok: response.ok, status: response.status, data };
  });
}

ipcMain.handle("mukuyu:desktop-status", (event) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  return {
    isDesktop: true,
    paired: Boolean(readSyncToken()),
    secureTokenStorage: safeStorage.isEncryptionAvailable(),
    schoolUrl: SCHOOL_URL,
  };
});

ipcMain.handle("mukuyu:desktop-pair", async (event, input) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure device storage is unavailable on this computer.");
  const code = typeof input?.code === "string" ? input.code.trim() : "";
  const deviceName = typeof input?.deviceName === "string" ? input.deviceName.trim().slice(0, 80) : "";
  if (!/^[-A-Za-z0-9]{8,32}$/.test(code)) throw new Error("Enter the pairing code shown by the school Super Admin.");
  const result = await sendSyncRequest("/api/offline-sync/pair", { code, deviceName: deviceName || app.getName() }, null);
  if (!result.ok || typeof result.data?.token !== "string" || !result.data.token) {
    return { ok: false, status: result.status, error: result.data?.error || "Device pairing failed." };
  }
  const tokenPath = userDataFile(TOKEN_FILE);
  writeFileSync(tokenPath, safeStorage.encryptString(result.data.token), { mode: 0o600 });
  return { ok: true, deviceName: result.data.deviceName || deviceName || app.getName() };
});

ipcMain.handle("mukuyu:desktop-sync", async (event, payload) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  if (!readSyncToken()) return { ok: false, status: 401, error: "Pair this laptop with the school server first." };
  let encoded;
  try {
    encoded = JSON.stringify(payload);
  } catch {
    throw new Error("The sync request must be valid JSON.");
  }
  if (Buffer.byteLength(encoded, "utf8") > 8 * 1024 * 1024) throw new Error("This sync batch exceeds the 8 MB safety limit.");
  return sendSyncRequest("/api/offline-sync", payload, readSyncToken());
});

ipcMain.handle("mukuyu:desktop-unpair", (event) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  clearSyncToken();
  return { ok: true };
});

ipcMain.handle("mukuyu:open-external", async (event, url) => {
  if (!isTrustedLocalSender(event)) throw new Error("Untrusted desktop page.");
  const parsed = new URL(String(url));
  if (parsed.protocol !== "https:") throw new Error("Only secure HTTPS links can be opened externally.");
  await shell.openExternal(parsed.toString());
  return { ok: true };
});

function createApplicationMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "MUKUYU JUNIOR SCHOOL",
      submenu: [
        {
          label: "Online portal (use your website login)",
          accelerator: "Control+Shift+O",
          click: () => createMainWindow("online"),
        },
        {
          label: "Offline local database",
          accelerator: "Control+Shift+L",
          enabled: Boolean(localOrigin),
          click: () => {
            if (!localOrigin) return;
            const result = dialog.showMessageBoxSync(mainWindow, {
              type: "warning",
              buttons: ["Cancel", "Open online portal", "Continue to local data"],
              defaultId: 0,
              cancelId: 0,
              title: "Prepare this laptop for offline school data",
              message: "Offline mode opens only the records stored on this Windows account. A new laptop can be empty until it is paired and refreshed while online.",
              detail: "Before the first offline session: connect this laptop to Wi-Fi or an internet-enabled phone hotspot; ask the Super Admin for a one-use code from the online portal under Settings → Device synchronization; enter the code in this app's sync settings; then choose Refresh from school and confirm the data has downloaded. Refresh only downloads. When online, use Sync now (two-way) manually or enable opt-in Automatic sync while the sync screen is open to send supported laptop edits and receive school updates. Android's copy is read-only. Sync is limited to supported academic setup, learner, mark, attendance and term-note records; it is not a full portal backup. Keep this laptop secured; offline mode does not sign you in to the website.",
            });
            if (result === 1) createMainWindow("online");
            if (result === 2) createMainWindow("local");
          },
        },
        {
          label: "Check for updates…",
          click: () => { void checkForDesktopUpdate({ manual: true }); },
        },
        { type: "separator" },
        { role: "quit", label: "Exit" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload", label: "Refresh" },
        { type: "separator" },
        { role: "zoomIn", label: "Zoom in" },
        { role: "zoomOut", label: "Zoom out" },
        { role: "resetZoom", label: "Reset zoom" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Toggle full screen", accelerator: "F11" },
      ],
    },
  ]));
}

function createMainWindow(mode = "online") {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindowMode === mode) {
    mainWindow.focus();
    return;
  }
  if (mode === "local" && !localOrigin) throw new Error("The local school database is not ready on this computer.");
  const previousWindow = mainWindow;
  const isLocalMode = mode === "local";
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    // Keep the window resizable on 720p displays at 150% Windows scaling.
    minWidth: 800,
    minHeight: 420,
    show: false,
    backgroundColor: "#f5f7fb",
    icon: path.join(app.getAppPath(), "desktop-runtime", "public", "icons", "mukuyu-app-512.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...(isLocalMode
        ? { preload: path.join(__dirname, "preload.cjs") }
        : { partition: "persist:mukuyu-online-portal" }),
    },
  });
  mainWindow = window;
  mainWindowMode = mode;
  window.setTitle(isLocalMode ? "MUKUYU JUNIOR SCHOOL — Offline local database" : "MUKUYU JUNIOR SCHOOL — Online portal");
  window.once("ready-to-show", () => { if (!window.isDestroyed()) window.show(); });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpsUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    const allowed = isAllowedWindowUrl(url, isLocalMode, localOrigin);
    if (allowed) return;
    event.preventDefault();
    if (isSafeHttpsUrl(url)) void shell.openExternal(url);
  });
  window.webContents.on("will-redirect", (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame === false || isAllowedWindowUrl(url, isLocalMode, localOrigin)) return;
    // Redirects are not user-initiated: block them rather than opening an unexpected site.
    event.preventDefault();
  });
  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
      if (!quitting) app.quit();
    }
  });
  void window.loadURL(isLocalMode ? `${localOrigin}/` : SCHOOL_URL);
  if (previousWindow && !previousWindow.isDestroyed()) previousWindow.close();
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  try {
    prepareLocalStorage();
    await startEmbeddedPortal();
    createApplicationMenu();
    createMainWindow("online");
    void checkForDesktopUpdate();
  } catch (error) {
    recordServerDiagnostic(`Desktop startup failed: ${error instanceof Error ? error.stack || error.message : String(error)}`);
    dialog.showErrorBox(
      "MUKUYU JUNIOR SCHOOL could not start",
      `${error instanceof Error ? error.message : "An unexpected error occurred."}\n\nYour school database remains in this computer's application data folder. Local diagnostics: ${userDataFile("desktop-server.log")}. Restart the app or contact the school office if the problem continues.`,
    );
    app.quit();
  }
});

app.on("before-quit", () => {
  quitting = true;
  if (embeddedServer && embeddedServer.exitCode === null && !embeddedServer.killed) {
    embeddedServer.kill();
  }
});

app.on("window-all-closed", () => app.quit());
