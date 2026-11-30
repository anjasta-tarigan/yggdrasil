// electron/main.ts
//
// Electron main process for the Yggdrasil desktop wrapper.
//
// Architecture: yggdrasil is a Next.js app that already runs as a local server
// (next start -H 127.0.0.1 on port 2302 by default). Electron wraps that server
// instead of rewriting it:
//   1. `next build` with YGGDRASIL_ELECTRON=1 enables `output: "standalone"` in
//      next.config.ts, producing a self-contained server at
//      .next/standalone/server.js (+ node_modules).
//   2. electron-builder copies .next/standalone into the app package's resources
//      directory (extraResources). The main process finds a free localhost port,
//      spawns the standalone server as a child Node process, waits for it to
//      accept connections, then opens a BrowserWindow at
//      http://127.0.0.1:<port>.
//   3. The renderer talks to the desktop shell through a narrow contextBridge
//      API (window.yggdrasil): window controls, update checks/downloads,
//      external links, data-directory choice. Everything else stays in the
//      Next.js server process, exactly like the installed service.
//
// Data directory: ~/.yggdrasil by default (parity with install.sh /
// install.ps1), overridable with YGGDRASIL_DATA_DIR before launch. The Next.js
// server resolves resolveInstallPaths() from HOME, so no server code change is
// required.
//
// See electron/preload.ts for the renderer-side contract and
// electron/shared/contract.ts for shared channel names/types.

import { app, BrowserWindow, ipcMain, session, shell, Tray, nativeImage, Menu, dialog } from "electron";
import { spawn, ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { portIsFree } from "./shared/port.js";
import {
  DEFAULT_PORT,
  ELECTRON_CHANNELS,
  PORT_RANGE_END,
  PORT_RANGE_START,
  type DownloadProgress,
  type UpdateDownloaded,
  type UpdateInfo,
} from "./shared/contract.js";

// electron-updater is CommonJS; its `autoUpdater` getter is not statically
// detectable, so an ESM named import would fail at runtime.
const require = createRequire(import.meta.url);
const { autoUpdater } = require("electron-updater") as typeof import("electron-updater");

// `__dirname` does not exist in ESM, but the packaged main process is ESM.
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const IS_DEV = process.env.NODE_ENV === "development" || !app.isPackaged;
const IS_MAC = process.platform === "darwin";
const DEV_PORT = 2302;
const DEV_ROOT = path.join(__dirname, "..");
const PACKAGED_SERVER_DIR = path.join(process.resourcesPath, "standalone");
let serverRoot = IS_DEV ? DEV_ROOT : PACKAGED_SERVER_DIR;

/** Platform-specific app icon so the Start menu / Dock / app menu render it. */
function iconPath(): string {
  // 1. Packaged location: assets copied next to main.js by electron-build.mjs
  const bundled = path.join(__dirname, "assets");
  if (fs.existsSync(path.join(bundled, platformIconName()))) return bundled;
  // 2. Source location: used by electron-dev.mjs (assets not copied to dist/)
  const source = path.join(__dirname, "..", "assets");
  if (fs.existsSync(path.join(source, platformIconName()))) return source;
  return bundled;
}

function platformIconName(): string {
  if (IS_MAC) return "icon.icns";
  if (process.platform === "win32") return "icon.ico";
  return "icon.png";
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverProcess: ChildProcess | null = null;
let serverPort = 0;
let serverLogStream: fs.WriteStream | null = null;
let isQuitting = false;
let nextDownloadId = 0;

async function getDataDir(): Promise<string> {
  if (process.env.YGGDRASIL_DATA_DIR) return process.env.YGGDRASIL_DATA_DIR;
  return path.join(os.homedir(), ".yggdrasil");
}

async function ensureDataDir(): Promise<string> {
  const dir = await getDataDir();
  await fsPromises.mkdir(dir, { recursive: true });
  await fsPromises.mkdir(path.join(dir, "logs"), { recursive: true }).catch(() => {});
  return dir;
}

/**
 * The Next.js server validates APP_SECRET at import time but never reads the
 * env file itself, so the desktop app must provide it. Generate one on first
 * launch, then let `node --env-file` load the rest of ~/.yggdrasil/.env.
 */
async function ensureAppSecret(dir: string): Promise<string> {
  const envPath = path.join(dir, ".env");
  let text = "";
  try {
    text = await fsPromises.readFile(envPath, "utf8");
  } catch {
    /* first launch: create the file */
  }
  if (/^APP_SECRET=.{32,}$/m.test(text)) return envPath;

  const line = `APP_SECRET=${randomBytes(32).toString("hex")}\n`;
  const separator = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
  await fsPromises.writeFile(envPath, text + separator + line, { mode: 0o600 });
  return envPath;
}

/**
 * Root-owned installs (pacman's /opt) cannot create data/ next to the server.
 * Mirror the bundle into the user data dir with symlinks; server.js is copied
 * so its __dirname, and therefore process.cwd(), lands in the writable dir.
 */
function ensureWritableServerRoot(baseDir: string): string {
  try {
    fs.accessSync(PACKAGED_SERVER_DIR, fs.constants.W_OK);
    return PACKAGED_SERVER_DIR;
  } catch {
    /* read-only install: fall through to the runtime mirror */
  }

  const runtime = path.join(baseDir, "desktop-runtime");
  fs.mkdirSync(runtime, { recursive: true });
  for (const entry of fs.readdirSync(PACKAGED_SERVER_DIR)) {
    if (entry === "data") continue;
    const src = path.join(PACKAGED_SERVER_DIR, entry);
    const dst = path.join(runtime, entry);
    fs.rmSync(dst, { recursive: true, force: true });
    if (entry === "server.js") fs.copyFileSync(src, dst);
    else fs.symlinkSync(src, dst);
  }

  const dataTarget = path.join(baseDir, "data");
  fs.mkdirSync(dataTarget, { recursive: true });
  const dataLink = path.join(runtime, "data");
  try {
    fs.unlinkSync(dataLink);
  } catch {
    /* absent, or a real directory from an older run */
  }
  if (!fs.existsSync(dataLink)) fs.symlinkSync(dataTarget, dataLink);
  return runtime;
}

function logStream(dir: string): fs.WriteStream {
  if (!serverLogStream) {
    serverLogStream = fs.createWriteStream(path.join(dir, "logs", "electron-server.log"), {
      flags: "a",
    });
  }
  return serverLogStream;
}

/** Find a free port starting at preferred, then scanning the configured range. */
async function findFreePort(preferred: number): Promise<number | null> {
  const candidates = [preferred];
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) {
    if (p !== preferred) candidates.push(p);
  }
  for (const port of candidates) {
    if (await portIsFree(port)) return port;
  }
  return null;
}

/** Wait until the server accepts TCP connections, or it exits / times out. */
async function waitForServer(port: number, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverProcess?.exitCode != null && serverProcess.exitCode !== 0) {
      throw new Error(`server process exited with code ${serverProcess.exitCode} before becoming ready`);
    }
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = new Socket();
        const timer = setTimeout(() => {
          socket.destroy();
          reject(new Error("timeout"));
        }, 800);
        socket.once("connect", () => {
          clearTimeout(timer);
          socket.end();
          resolve();
        });
        socket.once("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        socket.connect(port, "127.0.0.1");
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`server did not become ready on port ${port} within ${timeoutMs}ms`);
}

function startServer(port: number, envPath: string): ChildProcess {
  const nodeBin = process.env.YGGDRASIL_ELECTRON_NODE ?? process.execPath;

  // Inherit the user's environment so NODE_OPTIONS etc. are honored, then pin
  // production mode and the loopback-only bind address the app already uses.
  // ELECTRON_RUN_AS_NODE is required: process.execPath is the packaged Electron
  // binary, which would otherwise start a second copy of the app.
  const dataDir = process.env.YGGDRASIL_DATA_DIR ?? path.join(os.homedir(), ".yggdrasil");

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production" as const,
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    YGGDRASIL_DATA_DIR: dataDir,
  };

  const logDir = path.join(dataDir, "logs");
  fs.mkdirSync(logDir, { recursive: true });
  const log = logStream(path.dirname(logDir));

  const child = spawn(nodeBin, ["--env-file", envPath, path.join(serverRoot, "server.js")], {
    cwd: serverRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  }) as unknown as ChildProcess & {
    stdout: NodeJS.ReadableStream;
    stderr: NodeJS.ReadableStream;
  };

  child.stdout?.on("data", (chunk: Buffer) => {
    log.write(chunk);
    if (IS_DEV) process.stdout.write(chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log.write(chunk);
    if (IS_DEV) process.stderr.write(chunk);
  });

  return child;
}

async function launchServer(): Promise<number> {
  const port = await findFreePort(DEFAULT_PORT);
  if (!port) {
    throw new Error(`could not find a free port in ${PORT_RANGE_START}-${PORT_RANGE_END}`);
  }

  let lastError: unknown = null;
  let attempted = port;
  const dataBase = await ensureDataDir();
  if (!IS_DEV) serverRoot = ensureWritableServerRoot(dataBase);
  const envPath = await ensureAppSecret(dataBase);
  while (true) {
    serverProcess = startServer(attempted, envPath);
    try {
      await waitForServer(attempted);
      serverPort = attempted;
      return attempted;
    } catch (err) {
      lastError = err;
      if (serverProcess) {
        try {
          serverProcess.kill("SIGTERM");
        } catch {
          /* best effort */
        }
        serverProcess = null;
      }
      const next = await findFreePort(attempted + 1);
      if (!next) break;
      attempted = next;
    }
  }
  throw lastError ?? new Error("failed to start the local server");
}

function stopServer(): void {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill("SIGTERM");
  }
  serverProcess = null;
  if (serverLogStream) {
    serverLogStream.end();
    serverLogStream = null;
  }
}

async function restartServer(): Promise<number> {
  // In dev the Next.js dev server is managed by scripts/electron-dev.mjs.
  if (IS_DEV) return serverPort;
  stopServer();
  const port = await launchServer();
  return port;
}

function sendToAllWindows(channel: string, payload: unknown): void {
  for (const wc of BrowserWindow.getAllWindows()) {
    if (!wc.isDestroyed()) wc.webContents.send(channel, payload);
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: "Yggdrasil",
    titleBarStyle: IS_MAC ? "hiddenInset" : "default",
    icon: nativeImage.createFromPath(iconPath()),
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: IS_DEV,
    },
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
    if (isQuitting) return;
    console.error("[Yggdrasil Electron] renderer load failed:", errorCode, errorDescription);
  });

  mainWindow.webContents.on("did-finish-load", () => {
    if (!mainWindow) return;
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on("close", (event) => {
    if (!IS_MAC && !isQuitting) {
      // On Windows/Linux, closing the window minimizes to tray instead of quitting.
      event.preventDefault();
      mainWindow?.hide();
      return;
    }
  });

  mainWindow.on("closed", () => {
    if (mainWindow !== null) mainWindow = null;
  });

  const url = `http://127.0.0.1:${serverPort}`;
  mainWindow.loadURL(url).catch((err) => {
    console.error("[Yggdrasil Electron] loadURL failed:", err);
  });
}

function createTray(): void {
  const icon = nativeImage.createFromPath(iconPath());
  tray = new Tray(icon);
  const contextMenu = Menu.buildFromTemplate([
    { label: "Show Yggdrasil", click: () => mainWindow?.show() },
    { type: "separator" },
    { label: "Quit", click: quitApp },
  ]);
  tray.setToolTip("Yggdrasil");
  tray.setContextMenu(contextMenu);
  tray.on("click", () => {
    const win = mainWindow;
    if (!win) return;
    if (win.isVisible()) win.hide();
    else win.show();
  });
}

function quitApp(): void {
  isQuitting = true;
  stopServer();
  app.quit();
}

/* ------------------------------------------------------------------ */
/* Updates (electron-updater)                                         */
/* ------------------------------------------------------------------ */

// electron-updater is configured to check GitHub Releases for new versions.
// In production the feed URL is also embedded by electron-builder via the
// `publish` config in electron-builder.json; here we set it explicitly so
// dev mode works too.
autoUpdater.autoDownload = false;
autoUpdater.allowPrerelease = false;
autoUpdater.setFeedURL({
  provider: "github",
  owner: "anjasta-tarigan",
  repo: "yggdrasil",
});

let pendingDownloadId = 0;

function setupUpdaterEvents(): void {
  autoUpdater.on("checking-for-update", () => {
    console.log("[Yggdrasil Electron] checking for updates...");
  });

  autoUpdater.on("update-available", (info) => {
    const updateInfo: UpdateInfo = {
      version: info.version,
      releaseNotes:
        typeof info.releaseNotes === "string"
          ? info.releaseNotes.slice(0, 2000).trim()
          : null,
      releaseUrl: null,
    };
    sendToAllWindows(ELECTRON_CHANNELS["electron:update-available"], updateInfo);
  });

  autoUpdater.on("update-not-available", (info) => {
    console.log("[Yggdrasil Electron] no update available — already on %s", info.version);
  });

  autoUpdater.on("download-progress", (progress) => {
    pendingDownloadId++;
    sendToAllWindows(ELECTRON_CHANNELS["electron:update-progress"], {
      downloadId: pendingDownloadId,
      receivedBytes: progress.transferred,
      totalBytes: progress.total,
    });
  });

  autoUpdater.on("update-downloaded", (event) => {
    const payload: UpdateDownloaded = {
      downloadId: pendingDownloadId,
      savePath: event.downloadedFile ?? null,
      version: event.version,
    };
    sendToAllWindows(ELECTRON_CHANNELS["electron:update-downloaded"], payload);
  });

  autoUpdater.on("error", (err, message) => {
    console.error(
      "[Yggdrasil Electron] updater error:",
      err instanceof Error ? err.message : String(err),
      message ?? "",
    );
  });
}

ipcMain.handle(ELECTRON_CHANNELS["electron:get-version"], () => app.getVersion());

ipcMain.handle(ELECTRON_CHANNELS["electron:check-for-updates"], async () => {
  try {
    const result = await autoUpdater.checkForUpdates();
    const available = result ? result.isUpdateAvailable : false;
    const info = result?.updateInfo
      ? {
          version: result.updateInfo.version,
          releaseNotes:
            typeof result.updateInfo.releaseNotes === "string"
              ? result.updateInfo.releaseNotes.slice(0, 2000).trim()
              : null,
          releaseUrl: null,
        }
      : null;
    return { available, info };
  } catch (err) {
    return {
      available: false,
      info: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

ipcMain.handle(ELECTRON_CHANNELS["electron:download-update"], async () => {
  try {
    pendingDownloadId++;
    sendToAllWindows(ELECTRON_CHANNELS["electron:download-started"], {
      downloadId: pendingDownloadId,
      url: "",
    });
    await autoUpdater.downloadUpdate();
    return { downloadId: pendingDownloadId };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle(ELECTRON_CHANNELS["electron:quit-and-install"], () => {
  autoUpdater.quitAndInstall();
});

ipcMain.handle(ELECTRON_CHANNELS["electron:open-external"], async (_event, url: string) => {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new Error("only http/https links may be opened");
    }
    await shell.openExternal(url);
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle(ELECTRON_CHANNELS["electron:minimize"], () => mainWindow?.minimize());
ipcMain.handle(ELECTRON_CHANNELS["electron:maximize"], () => {
  const win = mainWindow;
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.handle(ELECTRON_CHANNELS["electron:unmaximize"], () => mainWindow?.unmaximize());
ipcMain.handle(ELECTRON_CHANNELS["electron:close"], () => mainWindow?.close());

ipcMain.handle(ELECTRON_CHANNELS["electron:get-data-directory"], async () => {
  const dir = await ensureDataDir();
  return { path: dir };
});

ipcMain.handle(ELECTRON_CHANNELS["electron:choose-data-directory"], async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: "Choose Yggdrasil data directory",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return { canceled: true };
  const dir = result.filePaths[0];
  process.env.YGGDRASIL_DATA_DIR = dir;
  await ensureDataDir();
  // Restart the server so the Next.js child process picks up the new data dir.
  await restartServer();
  if (mainWindow) {
    void mainWindow.webContents.reload();
  }
  return { path: dir };
});

// Forward download progress / completion to all renderer windows.
// Registered after `app` is ready: session.defaultSession is only available
// once the app has finished starting up.
function setupDownloadHandlers(): void {
  session.defaultSession.on("will-download", (_event, downloadItem) => {
    const downloadId = ++nextDownloadId;
    sendToAllWindows(ELECTRON_CHANNELS["electron:download-started"], { downloadId, url: downloadItem.getURL() });

    downloadItem.on("updated", () => {
      if (downloadItem.getState() !== "progressing") return;
      const progress: DownloadProgress = {
        downloadId,
        receivedBytes: downloadItem.getReceivedBytes(),
        totalBytes: downloadItem.getTotalBytes(),
      };
      sendToAllWindows(ELECTRON_CHANNELS["electron:update-progress"], progress);
    });

    downloadItem.once("done", (_, state) => {
      const payload: UpdateDownloaded = {
        downloadId,
        savePath: state === "completed" ? (downloadItem.getSavePath ? downloadItem.getSavePath() : null) : null,
        version: null,
      };
      sendToAllWindows(ELECTRON_CHANNELS["electron:update-downloaded"], payload);
      if (state === "completed" && payload.savePath) {
        shell.openPath(payload.savePath).catch(() => {});
      }
    });
  });
}

function setupSecurityHeaders(): void {
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ["http://127.0.0.1/*"] },
    (details, callback) => {
      const headers: Record<string, string> = {};
      for (const [key, values] of Object.entries(details.responseHeaders ?? {})) {
        headers[key] = Array.isArray(values) ? values.join(", ") : String(values);
      }
      headers["x-content-type-options"] = "nosniff";
      headers["x-frame-options"] = "DENY";
      // Same-origin-only policy for the local server. `unsafe-inline` on
      // script-src is required: Next.js 16 uses inline scripts for theme
      // initialization and RSC payload delivery; without them the page can't
      // hydrate and stays stuck on the spinner.
      headers["content-security-policy"] =
        "default-src 'self'; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; " +
        "connect-src 'self'; " +
        "base-uri 'self';";
      callback({ responseHeaders: headers });
    },
  );
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "App",
      submenu: [
        { label: "About Yggdrasil", role: "about" },
        { type: "separator" },
        {
          label: "Check for Updates...",
          click: () => {
            void autoUpdater.checkForUpdates();
          },
        },
        { type: "separator" },
        { label: "Quit", accelerator: IS_MAC ? "Cmd+Q" : "Ctrl+Q", click: quitApp },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { label: "Undo", role: "undo" },
        { label: "Redo", role: "redo" },
        { type: "separator" },
        { label: "Cut", role: "cut" },
        { label: "Copy", role: "copy" },
        { label: "Paste", role: "paste" },
        { label: "Select All", role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Reload", role: "reload" },
        { label: "Toggle Developer Tools", role: "toggleDevTools", visible: IS_DEV },
        { type: "separator" },
        { label: "Actual Size", role: "resetZoom" },
        { label: "Zoom In", role: "zoomIn" },
        { label: "Zoom Out", role: "zoomOut" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { label: "Minimize", role: "minimize" },
        { label: "Bring All to Front", role: "front" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "GitHub Releases",
          click: () => shell.openExternal("https://github.com/anjasta-tarigan/yggdrasil/releases"),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on("second-instance", () => {
  // Someone tried to open a second instance; focus the existing window.
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("ready", async () => {
  setupSecurityHeaders();
  buildMenu();

  // Set explicit app identity so the OS shows the custom icon in the
  // taskbar (Windows) / dock (macOS) / app menu instead of the default
  // document icon.
  if (process.platform === "win32") {
    app.setAppUserModelId("dev.yggdrasil.desktop");
  }
  if (IS_MAC && app.dock) {
    app.dock.setIcon(nativeImage.createFromPath(iconPath()));
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  try {
    await ensureDataDir();
    setupDownloadHandlers();
    if (IS_DEV) {
      // scripts/electron-dev.mjs already runs `next dev` on this port.
      serverPort = DEV_PORT;
    } else {
      serverPort = await launchServer();
    }
    createWindow();
    createTray();
    setupUpdaterEvents();
    console.log(`[Yggdrasil Electron] server ready on http://127.0.0.1:${serverPort}`);
  } catch (err) {
    console.error("[Yggdrasil Electron] failed to start:", err);
    dialog.showErrorBox("Yggdrasil failed to start", String(err));
    app.quit();
  }
});

app.on("activate", () => {
  // macOS: re-open window when dock icon is clicked.
  if (mainWindow === null) {
    void (async () => {
      if (serverProcess === null && !IS_DEV) {
        try {
          await launchServer();
        } catch {
          app.quit();
          return;
        }
      }
      createWindow();
    })();
  } else {
    mainWindow.show();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  stopServer();
});

app.on("window-all-closed", () => {
  if (!IS_MAC) app.quit();
});
