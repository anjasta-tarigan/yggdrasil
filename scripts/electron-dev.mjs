//! /usr/bin/env node
// scripts/electron-dev.mjs
//
// Runs yggdrasil in Electron during development:
//
//   1. Compiles electron/main.ts + preload.mts to dist/electron/.
//   2. Starts `next dev -H 127.0.0.1` (port 2302).
//   3. Waits until the dev server accepts connections.
//   4. Launches Electron (`electron dist/electron/main.js`) which opens the
//      BrowserWindow at http://127.0.0.1:2302.
//
// Use: pnpm electron:dev
//
// Requirements: node >= 24, pnpm, and `pnpm install` (electron runtime +
// TypeScript for the compile step). No production build step is required.

import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 2302;
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSC = fileURLToPath(new URL("../node_modules/.bin/tsc", import.meta.url));
const NEXT_BIN = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const ELECTRON_BIN = fileURLToPath(
  new URL(
    `../node_modules/.bin/electron${process.platform === "win32" ? ".cmd" : ""}`,
    import.meta.url,
  ),
);

if (process.env.NODE_OPTIONS === undefined) {
  process.env.NODE_OPTIONS = "--max-old-space-size=2048";
}
process.env.NODE_ENV = "development";

// Mirror the production service env so the dev server boots with the same
// non-secret values the installed service uses (~/.yggdrasil/.env).
// Secret-looking keys (API keys, tokens, passwords) are NOT injected — they
// must be set explicitly in the environment to avoid propagating plaintext
// secrets across the desktop-process boundary (CLAUDE.md secrets rule).
const SECRET_KEY_PATTERNS = [/_KEY$/, /_TOKEN$/, /_SECRET$/, /_PASSWORD$/, /APP_SECRET/];
function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERNS.some((re) => re.test(key));
}

const envFile = path.join(os.homedir(), ".yggdrasil", ".env");
if (fs.existsSync(envFile)) {
  for (const raw of fs.readFileSync(envFile, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key === "NODE_ENV" || key === "PORT") continue;
    if (isSecretKey(key)) continue;
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

// Mark this as the Electron desktop target (dev value; no standalone build needed).
process.env.YGGDRASIL_ELECTRON = "dev";

// 1. Compile the Electron main/preload processes. This must happen before the
// port helpers are imported: they live in the compiled dist/electron output.
const compile = spawnSync(TSC, ["-p", "electron/tsconfig.build.json"], {
  shell: true,
  stdio: "inherit",
  env: process.env,
  cwd: ROOT,
});
if (compile.status !== 0) {
  process.exit(compile.status ?? 1);
}

const { portIsFree, waitForPort } = await import("../dist/electron/shared/port.js");

if (!(await portIsFree(PORT))) {
  console.error(`[Yggdrasil Electron] port ${PORT} is already in use.`);
  process.exit(1);
}

// 2. Start the Next.js dev server in a child process.
const nextChild = spawn(process.execPath, [NEXT_BIN, "dev", "-H", "127.0.0.1"], {
  stdio: "inherit",
  env: process.env,
  cwd: ROOT,
});

nextChild.on("exit", (code) => {
  console.error(`[Yggdrasil Electron] Next.js dev server exited early (code ${code})`);
});

try {
  await waitForPort(PORT);
  console.log("[Yggdrasil Electron] Next.js dev server ready on http://127.0.0.1:2302");
} catch (err) {
  nextChild.kill();
  console.error("[Yggdrasil Electron]", err instanceof Error ? err.message : String(err));
  process.exit(1);
}

// 3. Launch Electron, pointing at the compiled main process.
const electronProcess = spawn(ELECTRON_BIN, [path.join(ROOT, "dist/electron/main.js")], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "development" },
  cwd: ROOT,
  // .bin/electron is a .cmd shim on Windows.
  shell: process.platform === "win32",
});

let electronExited = false;
electronProcess.on("exit", (code) => {
  electronExited = true;
  nextChild.kill();
  process.exit(code ?? 1);
});

nextChild.on("exit", () => {
  if (!electronExited) {
    electronProcess.kill();
    process.exit(1);
  }
});

process.on("SIGINT", () => {
  electronProcess.kill("SIGINT");
  nextChild.kill("SIGINT");
});
process.on("SIGTERM", () => {
  electronProcess.kill("SIGTERM");
  nextChild.kill("SIGTERM");
});
