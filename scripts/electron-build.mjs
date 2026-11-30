//! /usr/bin/env node
// scripts/electron-build.mjs
//
// Packages yggdrasil as an Electron desktop app:
//
//   1. Builds the Next.js app with YGGDRASIL_ELECTRON=1, which enables
//      `output: "standalone"` in next.config.ts (self-contained server at
//      .next/standalone/server.js + node_modules).
//   2. Compiles electron/main.ts + preload.ts to dist/electron/.
//   3. Runs electron-builder to produce platform installers:
//
//      macOS  -> Apple Silicon + Intel DMG
//      Windows -> NSIS installer
//      Linux  -> AppImage + deb
//
// Use: pnpm electron:build        (build installers locally)
//      CI:   pnpm electron:build --publish=always  (requires GH_TOKEN)
//
// Requires: node >= 24, pnpm. Code signing on macOS/Windows needs the usual
// certificates/env vars; unsigned builds are produced otherwise.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSC = fileURLToPath(new URL("../node_modules/.bin/tsc", import.meta.url));
const ELECTRON_BUILDER = fileURLToPath(
  new URL("../node_modules/.bin/electron-builder", import.meta.url),
);

const buildArgs = process.argv.slice(2);

// 1. Standalone Next.js build consumed by Electron's main process.
const buildEnv = { ...process.env, YGGDRASIL_ELECTRON: "1" };
const buildResult = spawnSync(process.execPath, [
  fileURLToPath(new URL("build.mjs", import.meta.url)),
  "build",
], {
  stdio: "inherit",
  env: buildEnv,
  cwd: ROOT,
});

if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

// 1b. Next's standalone output does not include static assets or public files;
// they must be copied next to server.js by hand. smoke-worker.mjs is also
// not statically imported by Next.js (it is resolved at runtime by
// src/lib/models/smoke.ts via resolveWorkerPath()), so it must be copied
// alongside server.js for the isolated child-process smoke test to work in
// the packaged Electron app.
const standaloneDir = path.join(ROOT, ".next", "standalone");
fs.cpSync(path.join(ROOT, "public"), path.join(standaloneDir, "public"), {
  recursive: true,
});
fs.cpSync(path.join(ROOT, ".next", "static"), path.join(standaloneDir, ".next", "static"), {
  recursive: true,
});
fs.cpSync(
  path.join(ROOT, "src", "lib", "models", "smoke-worker.mjs"),
  path.join(standaloneDir, "smoke-worker.mjs"),
);

// File tracing pulls repo files (including .git, which can carry an
// actions/checkout auth header) and local data into standalone/. The server
// only needs .next, node_modules, package.json and server.js.
for (const entry of [
  ".git",
  ".gitignore",
  "AGENTS.md",
  "CLAUDE.md",
  "bin",
  "data",
  "docs",
  "electron",
  "electron-builder.json",
  "evals",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "prompts",
  "scripts",
  "src",
  "tsconfig.json",
]) {
  fs.rmSync(path.join(standaloneDir, entry), { recursive: true, force: true });
}

// 2. Compile the Electron main/preload processes.
// shell: true so .bin scripts run on Windows (.cmd files) as well as
// Linux/macOS (shebang scripts).
const compileResult = spawnSync(TSC, ["-p", "electron/tsconfig.build.json"], {
  shell: true,
  stdio: "inherit",
  env: process.env,
  cwd: ROOT,
});

if (compileResult.status !== 0) {
  process.exit(compileResult.status ?? 1);
}

// Copy electron assets (tray icon, app icon) into dist/electron/ so
// createTray() can find them at runtime via __dirname.
const assetsSrc = path.join(ROOT, "electron", "assets");
const assetsDst = path.join(ROOT, "dist", "electron", "assets");
if (fs.existsSync(assetsSrc)) {
  fs.cpSync(assetsSrc, assetsDst, { recursive: true });
}

// 3. Sanity-check everything electron-builder will bundle. A server.js alone is
// not runnable: it needs its dependencies and the static assets.
const required = [
  path.join(standaloneDir, "server.js"),
  path.join(standaloneDir, "node_modules", "next", "package.json"),
  path.join(standaloneDir, ".next", "static"),
  path.join(standaloneDir, "public"),
];
for (const file of required) {
  if (!fs.existsSync(file)) {
    console.error(`[Yggdrasil Electron] standalone build incomplete: missing ${path.relative(ROOT, file)}`);
    process.exit(1);
  }
}

const packResult = spawnSync(ELECTRON_BUILDER, buildArgs, {
  shell: true,
  stdio: "inherit",
  env: process.env,
  cwd: ROOT,
});

process.exit(packResult.status ?? 1);
