# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [Unreleased]

### Fixed

- **Windows `yggdrasil uninstall` fails with "The system cannot find the path specified"**: Added robust error handling to the uninstall command. Each cleanup step (service removal, PATH cleanup, PID file, app/bin directories) now catches and logs errors individually instead of letting a single failure abort the entire uninstall. Non-existent paths are handled gracefully with debug logging instead of surfacing raw Windows error messages.
- **ONNX reranker smoke test native crash on Windows (DML)**: Fixed race condition where child process exited before parent received IPC error message. Added proper fallback logic matching `onnx-session.ts` — if DML/CoreML fails, retry with CPU. Added `ONNX_SMOKE_TEST_FORCE_CPU=1` env var to force CPU-only execution as escape hatch for native crashes that bypass JS error handling.
- **DevToolsTelemetry registered in production builds**: `@ai-sdk/devtools` was being registered unconditionally in `instrumentation.ts`, causing a hard crash on startup in production (`Error: @ai-sdk/devtools should not be used in production`). Now only registers DevToolsTelemetry when `NODE_ENV=development` AND `AI_SDK_DEVTOOLS_ENABLED=true`.
- **ONNX reranker smoke test defaults to CPU on Windows/macOS**: GPU providers (DML on Windows, CoreML on macOS) can cause native crashes during model initialization that bypass JS error handling. Smoke tests now default to CPU-only on these platforms (`ONNX_SMOKE_TEST_FORCE_CPU=0` to opt out).

### Added

- **Neural reranker ONNX enabled by default**: `RERANKER_ENABLED` now defaults to
  `true` (was `false`), so the bge-reranker-v2-m3 INT8 cross-encoder activates
  automatically when a valid model file (`data/models/reranker/bge-reranker-v2-m3-int8.onnx`,
  ≥50 MB) is present. `onnxruntime-node` is now a required dependency and is
  included in the packaged Electron app. Place your own model file to enable
  neural reranking; when no valid model exists, the system falls back to cosine
  RRF. `RERANKER_IDLE_TIMEOUT_MS` accepts `0` to keep the session always-on.

## [v0.9.7] - 2026-12-04

### Fixed

- **Windows `yggdrasil update` fails with quoting error**: `buildWindowsPnpmArgs()` produced
  `""C:\path\to\pnpm.cmd" install"` (double-quoted entire command) which `cmd.exe /c` stripped
  the outer quotes from, leaving the inner quotes as part of the executable name. Now quotes only
  the executable path: `"C:\path\to\pnpm.cmd" install`, so paths with spaces (e.g. `Program Files`)
  work correctly on Windows.
- **Windows PowerShell installer rejects `-Verified` (`install.ps1`)**: Phase 1 forwarded
  `@PSBoundParameters` when re-launching through `powershell.exe`, which stringified the
  `[switch]$Verified = $true` to `-Verified "True"`; the child script's switch parameter
  rejected the string with `ParameterArgumentTransformationError`. Forward `-TargetDir`
  explicitly and `-Verified` only as a bare switch when set.
- **ONNX reranker smoke test false "native crash" on desktop**: The child-process smoke
  test reported `Native crash or abnormal termination during model initialization: exit code 1`
  when a real ORT load error was still in flight over IPC — the parent processed the child's
  exit event before its error message. IPC results now take priority over exit events, and a
  short yield lets an in-flight message arrive before declaring a native crash.
- **Electron packaged app smoke test missing worker script**: `smoke-worker.mjs` was not
  copied into the standalone Electron bundle, so `resolveWorkerPath()` could not find it
  after packaging. The build script now copies it alongside `server.js` so the isolated
  child-process smoke test works in production Electron builds.
- **Smoke test execution-provider mismatch**: `smoke-worker.mjs` hard-coded `cpu` as the
  execution provider while the real session uses `resolveDefaultExecutionProviders()` (DML on
  Windows, CoreML on macOS, CPU elsewhere). The worker now mirrors the same provider ladder,
  so a smoke-test pass/fail reflects the actual runtime path.
- **ONNX reranker smoke test fails when preferred execution provider is unavailable**: The
  smoke test worker (`smoke-worker.mjs`) now mirrors the fallback logic from the main ONNX
  session (`onnx-session.ts`). On Windows, if DirectML (DML) fails, the smoke test gracefully
  retries with CPU instead of failing the entire model installation. Same fix applies to CoreML
  on macOS. This resolves "Smoke test failed" errors during ONNX reranker model download when
  the preferred GPU provider is unavailable.
- **Projects provider select stays in sync with the provider registry**:
  `ProjectsTab` now listens for provider add/edit/delete events so the
  Projects coding harness provider dropdown shows newly added providers
  without reopening the settings dialog.
- **MCP Connect/Not Connected badge now syncs with test results**:
  `testServer()` now refreshes the snapshot after probing, and the badge
  considers the latest test result, so the Connect / Not Connected label
  updates when you add or test an MCP server instead of staying on a stale
  snapshot value.
- **Desktop app icon now shows in the app menu / Start menu / Dock**: Electron now sets
  `app.setAppUserModelId` on Windows and `app.dock.setIcon` on macOS, and `iconPath()` falls
  back from the packaged `dist/electron/assets/` to the source `electron/assets/` during
  development so the Yggdrasil icon renders instead of the default document icon.
- **Electron desktop app stuck on loading screen**: `Home` gated client
  rendering on `useSyncExternalStore` with a no-op `subscribe`, so React never
  re-checked `getSnapshot()` after hydration and `mounted` stayed `false`,
  leaving the app on the Spinner forever. Replaced with `useState` +
  `useEffect` so the client render reliably transitions past the loading gate.
- **Electron desktop app opens a window again**: `session.defaultSession` was
  accessed at module load time before `app` was ready, throwing
  `Session can only be received when app is ready` and crashing the main
  process before any window was created. The download handler is now
  registered inside `app.on("ready")`.
- **Arch `makepkg -si` no longer 404s on release artifacts**:
  `electron-release.yml` now triggers when the `Release` workflow completes
  (`workflow_run`), guaranteeing the Linux `.tar.xz` installer is built and
  uploaded to the matching release before `makepkg` downloads it. Previously it
  only ran via manual `workflow_dispatch`, because `release: published` never
  fires when `release.yml` creates the release with `GITHUB_TOKEN`.
- **Packaged app stuck on loading screen due to data directory permissions**:
  The standalone server ignored `YGGDRASIL_DATA_DIR` when resolving the SQLite
  database path and provider registry location, so when installed by Pacman into
  the read-only `/opt/yggdrasil/resources/standalone/` it tried to create
  `data/` there and failed with `EACCES: permission denied`. This made
  `/api/providers` and `/api/settings` return `500`, so the client never
  hydrated past the loading screen. `DB_PATH`, `resolveInstallPaths()`,
  `REGISTRY_PATH`, and `electron/main.ts` now all respect `YGGDRASIL_DATA_DIR`
  (defaulting to `~/.yggdrasil`), and Electron passes it to the child server
  process env.
- **Remaining `useSyncExternalStore` hydration mismatches**:
  `KnowledgeGraphGlobe.tsx` (prefers-reduced-motion) and `settings-view.tsx`
  (mobile breakpoint) both used `useSyncExternalStore` with no-op subscribe,
  causing the same hydration/loading stall as `page.tsx`. Both replaced with
  `useState` + `useEffect`.
- **Electron app stuck on loading screen due to CSP blocking inline scripts**:
  `session.defaultSession.webRequest.onHeadersReceived` set
  `script-src 'self' 'unsafe-eval'` without `'unsafe-inline'`, so Next.js 16's
  inline scripts (theme initialization + RSC payload delivery via
  `self.__next_f.push()`) were blocked by Content Security Policy. Without them
  the page could never hydrate past the spinner. Added `'unsafe-inline'` to
  `script-src` in the Electron CSP header.
- **MCP page showed "Alya hit a snag"**: Radix UI `CollapsibleTrigger` was
  rendered outside its parent `Collapsible` component in `McpView`'s server
  card, so it threw `useContext(CollapsibleContext)` during render. React's
  error boundary caught it and displayed the generic error message. Moved
  `CollapsibleTrigger` inside `Collapsible` so both the web MCP page and the
  desktop "add new server" flow render correctly.
- **MCP OAuth button disabled when discovery failed**: automatic OAuth
  discovery (`RFC 9728` / `RFC 8414`) does not publish metadata for some MCP
  servers (e.g. Exa, Parallel Search), so the OAuth button stayed disabled and
  there was no way to proceed. Added a manual authorization server metadata
  URL input field shown when discovery fails, so users can enter the provider's
  `RFC 8414` metadata URL (e.g.
  `https://auth.example.com/.well-known/oauth-authorization-server`) and
  complete the OAuth flow.
- **PowerShell installer trampoline downgraded to Windows PowerShell 5.1 (`install.ps1`)**: The
  execution-policy bypass trampoline re-launched the script through `powershell.exe`, which is
  Windows PowerShell 5.1, even when the user's default shell was PowerShell 7. The version guard
  then rejected the downgraded session as "PowerShell 7 or newer is required". Use `pwsh.exe`
  (PowerShell 7+) in the trampoline so the child process matches the edition the user launched
  from.

### Changed

- **Release workflow**: `electron-release.yml` now uses `workflow_run` on the
  `Release` workflow instead of `release: published` (which never fires for
  `GITHUB_TOKEN`-created releases) or manual `workflow_dispatch`. Electron
  installers now build automatically on every release.

## [v0.8.22] - 2026-11-29

### Fixed

- **Electron desktop app now launches**: fixed ESM extensionless imports in `main.ts`/`preload.mts` (added `.js`), `__dirname` shim via `fileURLToPath(import.meta.url)`, preload renamed to `preload.mts` (emits `.mjs`) so Electron loads it as ESM, second `extraResources` entry for `standalone/node_modules`, `public` + `.next/static` copied into standalone, server spawned with `ELECTRON_RUN_AS_NODE=1`, `APP_SECRET` loaded from/generated into `~/.yggdrasil/.env`, tray icon uses `icon.png`.
- **Arch PKGBUILD**: matches real artifact names/arch/dir (`Yggdrasil-x64`), adds `alsa-lib`/`libcups`/`mesa`/`libdrm` depends, `chrome-sandbox` chmod `4755`, app icon installed to hicolor, drops `aarch64`.
- **GitHub release publishing**: `publish.releaseType` set to `release` so assets upload to existing releases; Windows `CSC_LINK`/`CSC_KEY_PASSWORD` exported to `$GITHUB_ENV` so code signing runs.
- **Electron release build**: `pnpm build` / `pnpm electron:build` now succeeds.
  - Removed invalid `turbo` experimental key from `next.config.ts` (Next.js
    16.3.2 does not accept it).
  - Split `settings.ts` into server-only `settings.ts` and client-safe
    `settings.client.ts`, so `sqlite-vec` is no longer traced into the client
    bundle through `use-chats.ts` → `settings.ts` → `settings-service.ts` →
    `db/index.ts` (fixes `Module not found: Can't resolve ('sqlite-vec-…')`).
  - Split `attachments.ts` into client-safe `attachments.ts` and server-only
    `attachments.server.ts`, so `adm-zip`'s Node.js builtins (`fs`, etc.) are
    not traced into client bundles (fixes `Module not found: Can't resolve 'fs'`).
  - Refactored `project-harness-workflow-harness.ts` to import no Node.js
    built-ins; `HarnessAgent` is created in the route handler and shared via
    `harness-agent-registry`, so the Workflow DevKit's
    `createNodeModuleErrorPlugin` no longer throws `workflow-node-module-error`.

### Added

- **Electron desktop app icons**: real tray and window icons
  (`electron/assets/icon.svg`, `electron/assets/icon.png`) replace the
  1x1 base64 placeholder; `electron-builder.json` declares them for macOS,
  Windows, and Linux; `scripts/electron-build.mjs` copies assets into
  `dist/electron/` so they resolve at runtime.

- **Collapsible MCP server cards**: each configured MCP server card in the
  MCP settings page now collapses/expands so you can hide details you don't
  need right now.

## [v0.8.19] - 2026-11-28

### Added

- **Electron desktop wrapper**: `electron/` serves the production Next.js build
  (standalone output) from Electron's main process on localhost, with window
  controls, GitHub Release update checks/downloads via `electron-updater`,
  external-link handling, and a user-selectable data directory (`~/.yggdrasil`
  by default, parity with `install.sh` / `install.ps1`). Cross-platform
  packaging via electron-builder (macOS DMG, Windows NSIS `.exe`, Linux Arch
  `pacman`) with GitHub Actions publishing on releases. Scripts:
  `pnpm electron:dev`, `pnpm electron:build`,
  `scripts/setup-electron-secrets.sh` (configures GitHub release secrets;
  empty defaults = free unsigned installers — users bypass SmartScreen /
  Gatekeeper warnings manually).

- **Website download button**: `site/` landing page now has an auto-detecting
  desktop download card. It reads the user's OS from the browser, fetches the
  latest release assets from the GitHub API, and serves the matching installer
  (`.dmg` on macOS, `.exe` on Windows, `.pkg.tar.zst` on Linux). Falls back to
  manual OS links if detection or the API fails.

### Fixed

- **MCP OAuth discovery**: servers that don't publish RFC 9728 protected resource
  metadata at well-known URLs now fall back to parsing the `WWW-Authenticate:
  Bearer resource_metadata="..."` header (RFC 9728) on 401/403 responses.
  Discovery requests now send the `MCP-Protocol-Version` header, matching the
  @ai-sdk/mcp client. Error messages distinguish "server doesn't support OAuth"
  from "discovery endpoint unreachable" instead of a generic 404 warning.

- **Reasoning effort auto-classification**: data-destroying commands (`rm -rf`,
  `drop table`, `truncate`, etc.) now floor at `high` effort regardless of
  keyword tier; keyword collisions are capped via exclusion rules (e.g. "CSS
  race condition" stays `medium`, not `xhigh`); follow-up prompts like "make it
  production-ready" elevate one tier when the prior turn generated code. The
  `recentHistory` context field carries conversation turns into the classifier.

### Added

- **AI SDK Core v7 — remaining gaps closed**: 9 new API routes expose the full
  AI SDK Core v7 surface (embeddings, reranking, file uploads, workflow agent,
  skills, provider management, code mode, image generation, realtime audio,
  transcription, speech synthesis, translation, video generation, batch
  processing, and testing/mock models) at `/api/ai/*` and `/api/embeddings/*`.
  Installed `@ai-sdk/code-mode@^1.0.140` for the code mode route.

- **AI SDK Core v7 — streamText/generateText top-level feature parity**: Closed
  all remaining gaps between Yggdrasil's chat/project harness usage and the AI
  SDK Core v7 `streamText()`/`generateText()` API surface:
  - `toolChoice` at top level (`'auto' | 'required' | 'none' | { type: 'tool', toolName }`)
  - `activeTools` at top level (limit which tools the model can call)
  - `toolOrder` at top level (stable ordering for provider caching)
  - `abortSignal` passed to `streamText`/`generateText` via a registry-owned
    `AbortSignal` (cancel via stop endpoint, not `req.signal` — avoiding the
    classic resume bug)
  - `include.requestMessages` / `include.requestBody` / `include.responseBody`
    / `include.rawChunks` for debug/retained body info
  - `onChunk` callback for per-chunk stream processing
  - Telemetry per-call `functionId` and per-call `integrations` (DevTools)
  - `stream: false` support in both chat routes, falling through to
    `generateText()` via a new `executeHarnessGenerate()` / `createHarnessGenerateLoop()`
    wrapper in `src/lib/ai/harness-loop.ts`
  - Stream registry gains `getOrCreateStreamAbortController()` for server-side
    cancellation without coupling to the client request signal.

- **AI SDK Harness — Claude Code/Codex-class engine for Projects harness**:
  Added `@ai-sdk/harness` + `@ai-sdk/harness-cline` + `@ai-sdk/sandbox-just-bash`
  as an in-process coding harness engine behind `PROJECT_HARNESS_AGENT=true`.
  `HarnessAgent` runs Cline on local disk directories (no network sandbox
  required), with host-executed project tools (`bash`, `file_operations`,
  `manage_tasks`, `create_artifact`, `web_search`, `web_fetch`), HMAC-signed
  tool approval (`experimental_toolApprovalSecret`), skills via
  `callOptionsSchema`/`prepareCall`, and durable turns via
  `@ai-sdk/workflow-harness` (`runHarnessAgentStep`,
  `runHarnessAgentTimeSlice`, `createHarnessWorkflowState`,
  `finalizeHarnessWorkflow`). The fallback `streamText` path remains the default
  until the harness-agent path passes exit criteria (≥ 20 consecutive durable
  runs, zero resume failures, no 409/reconciliation anomalies).

- **Document text extraction — PDF, DOCX, XLSX, PPTX**: the model can now read text
  from Office documents and PDFs attached to chats. Extraction runs server-side
  in `src/lib/ai/attachments.ts` using `pdf-parse`, `mammoth`, `xlsx`, and
  `adm-zip` (no LibreOffice or system dependencies required). Extracted text is
  merged into the conversation as `[Attached File: …]` markdown blocks, with a
  25 MB size cap and graceful fallback that preserves the raw file part if
  extraction fails or yields no text.

## [0.7.10] - 2026-11-07

### Fixed

- **Settings / maintenance — HTTP 415 from the global CSRF guard**: mutating UI
  calls that sent no body were rejected before reaching their handlers, breaking
  the embedding index rebuild, model-change dismissal, embedding backfill,
  database reset, persona reset, and reranker pre-warming. Each now sends
  `Content-Type: application/json` with an empty JSON body. The rebuild dialog
  also surfaces the server's error message instead of a bare status code.

## [0.7.9] - 2026-11-03

### Changed

- **Refactor — oversized settings view decomposition**: split `src/components/settings-view.tsx`
  from 2,738 lines to 747 lines (−73% / −1,991 lines) by extracting modal dialogs and Radix tab state hooks.
  - Dialogs extracted to standalone components: `GgufAddDialog`, `EmbeddingChangeDialog`,
    `EmbeddingRebuildDialog`, `WebProvidersDialog`, `ProviderEditDialog`, `ModelEditDialog`,
    `NimProviderDialog`, and `OllamaAddDialog`.
  - State hooks extracted with shell-level persistence across Radix tab unmounts:
    `useProviderRegistry`, `useEmbeddingSettings`, `useRerankerSettings`, `useDatabaseMaintenance`,
    `usePersonaSettings`, and `useToolsSettings`.
  - Added 63 new unit tests across tab hooks with 100% settings coverage maintained (16 test files / 166 passing tests).
- **Refactor — chat route web-session responses**: extracted web session response helpers
  (`isWebSessionStale`, `webSessionFeatureDisabledResponse`, `webSessionRequiredResponse`,
  `webSessionStaleResponse`) from `src/app/api/chat/route.ts` into
  `src/lib/ai/web-provider/chat-responses.ts`.

## [0.7.8] - 2026-11-03

### Fixed

- **Security — centralized CSRF guard**: a `proxy.ts` now enforces the
  loopback + Origin/Referer + Content-Type guard on every mutating `/api/*`
  route by default. Previously ~40 of ~60 mutating routes (settings, maintenance,
  model install, skill/plugin install, cron, llama server, subagents) shipped
  with no CSRF protection, leaving a no-login loopback app open to drive-by
  `fetch` from any webpage the user visits (DB wipe, secret overwrite, server
  spawn). Per-route guards for projects/events/web-providers/system remain and
  are exempted to avoid double-enforcement.
- **Security — MCP secrets encrypted at rest + per-server namespacing**: MCP
  secrets are now stored AES-256-GCM encrypted in the shared secrets env file,
  and each server's secrets are namespaced under `mcp_<serverId>_<key>` so two
  servers defining the same env name no longer collide and a caller cannot plant
  a secret for another server.
- **Security — log redaction**: the global console-capture layer now redacts
  token/secret/key material before it is written to the on-disk log file served
  by `/api/system/logs`.
- **Self-hosted SearXNG (production)**: the SSRF `allowLoopback` opt-in is now
  honoured in every environment, so a SearXNG instance on `localhost` /
  `127.0.0.1` works when yggdrasil runs with `NODE_ENV=production` (the mode
  set by `install.sh`). Previously the loopback bypass was gated on
  non-production, producing `Blocked hostname or IP: localhost`.
- **Self-hosted SearXNG image search**: the image-search provider now applies
  the same loopback opt-in to its configured `baseUrl`, so localhost / private
  SearXNG and Firecrawl endpoints are reachable (result-derived image URLs stay
  strictly SSRF-blocked).
- **MCP app-host tools gated by drift/collision policy**: the
  `mcp-app-host/call-tool` route now rejects tools that the drift layer has
  withheld (rug-pulled or colliding definitions), not just app-invisible ones, so
  an iframe cannot invoke a tool the model side has not re-approved.
- **Persistence — transaction nesting across Drizzle and compat layers**:
  depth tracking now keys on a single shared identity (the proxy), so a Drizzle
  transaction that opens an inner compat transaction (as `vector-index`
  desync-rebuild does inside `addSemanticMemory`) uses a savepoint instead of
  throwing `cannot start a transaction within a transaction`.
- **Persistence — commit-failure no longer poisons the connection**: a failed
  `COMMIT` is now rolled back before the error propagates, so the shared SQLite
  connection is not left wedged open (which would have made every later
  `.transaction()` throw forever). The Drizzle adapter path no longer masks the
  original error with a failed rollback.
- **llama-server runner — no duplicate spawns, no wedged retries**: a second
  `ensureRunning()` call after the first settled no longer spawns a duplicate
  server (it now reuses a live `this.child`); the in-flight promise is owned
  once and reused across flag-fallback/crash-loop retries, and the crash-limit
  branch now rejects the pending caller so a failed spawn cannot hang forever.
- **Queue runner — per-job execution timeout**: a single job handler can no
  longer wedge the single-concurrency loop forever; handlers are now bounded by
  a 10-minute execution timeout and fail the job on overrun.
- **Queue tracker — HMR-safe**: the chat-active tracker is now pinned to
  `globalThis` (like the runner state) so a dev-server HMR reload cannot leak
  the counter (old in-flight request decrementing a stale instance while the
  live check reads a fresh one), which would permanently defer background jobs.
- **Cron projection — bounded loop**: `getNextRunIso` no longer spins up to
  ~525k iterations / forever on a never-matching schedule; it is bounded to a
  ~5-year horizon with a no-forward-progress guard.
- **Skill install — TOCTOU fix**: concurrent installs of the same name are
  serialized per name so the collision-suffix check and the DB insert cannot
  race on the unique `name` constraint (one clobbering the other's files or
  throwing a unique violation).
- **API error-message leakage**: mutating routes (maintenance/reset, models
  install/delete/search/reranker-warm, custom-tools [id], gguf/server) no
  longer mirror raw `err.message`/`String(err)` to clients. They log the real
  error server-side and return a generic message (a `safeErrorMessage` helper
  allows surfacing only known-safe operational categories).
- **Settings lost-update race**: added atomic `mutateSetting(key, mutator)`
  that performs the read-modify-write inside one SQLite transaction; the model
  delete route now clears the reranker selection via it (and uses an exact
  model-name match instead of a substring `.includes()` that could unset the
  wrong model).
- **Fuzzy model-delete match**: the reranker-selection clear on model delete is
  now an exact `selectedModel === model` comparison (was a bidirectional
  substring match that could clear an unrelated selection).
- **Installer — systemd/launchd use resolved install paths**: the generated
  systemd unit and launchd plist no longer hardcode `~/.yggdrasil/app`,
  `~/.yggdrasil/.env`, and the log paths; they now use the resolved
  `appDir`/`envFile`/`logsDir` (and the launchd agent honors a `PORT=` override
  from `.env`), so custom `--dir` installs point at the right files instead of a
  phantom default directory.
- **Installer — PowerShell ExecutionPolicy guard**: `install.ps1` now re-launches
  itself with `-ExecutionPolicy Bypass` when run directly from disk under a
  restrictive policy (Restricted/RemoteSigned/AllSigned), instead of dying with
  "running scripts is disabled".
- **AI pipeline — rolling-summary prompt-injection hardening**: the per-chat
  rolling summary is injected via `formatSummaryForInjection`, which escapes any
  embedded `[Conversation Summary: …]` marker (so a planted block cannot spoof
  the recap delimiter or smuggle a higher-precedence directive) and bounds its
  length. The summary is embedded as recap DATA per the invariants contract.
- **UI — events inbox no longer resurrects dismissed items**: `useProactiveEvents`
  now tracks locally-dismissed ids and filters stale/late polls against them, so a
  poll that began before a mark-read click cannot repopulate a just-cleared inbox.
- **UI — double-submit guard in NewProjectDialog**: `handleSubmit` early-returns
  when already loading, so a fast second submit (Enter + click) cannot create the
  project twice.
- **UI — announce custom-tools error region**: the custom-tools error banner now
  uses `role="alert"` so it is announced to assistive tech.
- **AI pipeline — same rolling-summary hardening in the main chat route**: the
  primary `api/chat` route injected the recap with the same un-escaped
  `[Conversation Summary: …]` pattern as `api/projects/[id]/chat`; both now use
  the shared `formatSummaryForInjection` helper (dedupes the injection logic and
  closes the prompt-injection gap in the main route too).

## [0.7.5] - 2026-10-30

### Fixed

- **Turbopack build warnings**: the model directory path is now opaque to
  Turbopack, so `next build` no longer reports resolution warnings for it.

## [0.7.4] - 2026-10-30

### Fixed

- **Self-hosted SearXNG**: web search accepts loopback endpoints again, so a
  SearXNG instance on `localhost` or `127.0.0.1` can be selected as the search
  provider.

## [0.7.3] - 2026-10-30

### Fixed

- **Reranker settings**: changing provider options saves the edited values
  instead of a stale snapshot of the form.

## [0.7.2] - 2026-10-30

### Fixed

- **Reranker API key field**: the remote reranker form shows the API-key
  environment-variable field again, and long provider names no longer collapse
  the dropdown label.

## [0.7.1] - 2026-10-30

### Fixed

- **Build warnings and favicon**: removed the Turbopack warnings emitted during
  `next build` and fixed the favicon error that could fail the production build.

## [0.7.0] - 2026-10-30

### Added

- **Project website**: a static landing page (English) for the project now
  lives in `site/` and deploys automatically to GitHub Pages whenever it
  changes on `main` or `development`
  ([anjasta-tarigan.github.io/yggdrasil](https://anjasta-tarigan.github.io/yggdrasil/)).
  It is plain HTML/CSS with a small amount of progressive-enhancement JS,
  lives entirely outside the Next.js app, and the Pages workflow never
  touches the application build or its tests.
- **Site release tracking**: the version shown on the website updates
  automatically from the release, so the published site cannot lag a tag.
- **MIT license**: the repository now carries an MIT `LICENSE` file
  (Copyright (c) 2026 Anjasta Tarigan).
- **Security policy**: `SECURITY.md` documents supported versions, the
  private vulnerability-reporting flow, response timeline, report scope, and
  safe-harbor terms for good-faith research.
- **Support link**: a Ko-fi badge now appears on the README and a floating
  "Buy me food" widget renders on the project website.
- **Site SEO & discoverability**: the page now carries canonical URL,
  robots, Open Graph and Twitter card metadata (with a generated
  1200x630 social card, `og.png`), JSON-LD `SoftwareApplication` schema,
  a `robots.txt` with sitemap link, a sitemap, a floating back-to-top
  button, and the Google site verification file
  (`googlec0b274707295f878.html`) at the site root.
- **Notification inbox retention**: read (dismissed) proactive events older
  than 30 days are now pruned automatically by the nightly maintenance sweep
  instead of accumulating forever. Unread events are never touched.
- **Out-of-memory protection**: the Linux service now applies systemd cgroup
  memory limits and `OOMScoreAdjust`, and a memory-pressure monitor warns
  before the kernel kills the app.

### Fixed

- **No more notification replays on chat remount**: reopening an old chat no
  longer replays the chime and operating-system notification for
  days-old `notify_user` receipts. Side effects now fire only for fresh
  deliveries (stamped within the last minute) and once per delivery per
  browser session.
- **Faster memory search**: optimized the FTS5/BM25 hybrid search path used
  when no reranker is configured.
- **Database constraints**: `drizzle-orm` versions are pinned and the schema now
  carries the missing `CHECK`/`UNIQUE` constraints, ending the drift between
  fresh installs and upgrades.

## [0.6.0] - 2026-10-29

### Added

- **Dual-mode neural reranker**: the reranker can now run as a local ONNX
  cross-encoder (the original bge-reranker-v2-m3 INT8 path) **or** as a remote
  [OpenAI-compatible `/v1/rerank` endpoint](https://integrate.api.nvidia.com/v1).
  Choose the provider in Settings → Reranker → Provider. The local path is
  unchanged; the remote path sends `query`, `documents`, `top_k`, and the
  configured model name, then merges results back into the post-RRF ordering.
  API keys are resolved the same way as embeddings — via the provider registry's
  `apiKeyEnv` or a direct env-var reference — and are never persisted to the
  settings DB.
- Environment variables `RERANKER_PROVIDER`, `RERANKER_REMOTE_URL`, and
  `RERANKER_MODEL_ID` for declarative remote-reranker configuration.

### Fixed

- NVIDIA NIM embedding endpoints (`integrate.api.nvidia.com/v1`) now send the
  `input_type` field required by asymmetric models (e.g. `nvidia/nv-embedqa-e5-0b3`).
  Memory storage embeddings automatically use `input_type: "passage"`; search
  queries use `input_type: "query"`. The dimension probe (Settings → Embedding
  → Test connection) and the embedding rebuild both succeed without the
  `HTTP 400 — 'input_type' parameter is required` error. Non-NVIDIA endpoints are unaffected.

## [0.5.0] - 2026-10-29

### Added

- Chat sessions now track title ownership (`title_source`: `auto` or `user`).
  A manual rename is never overwritten by automatic naming or a stale
  client settle-save. Sessions that predate the column are backfilled as
  `user`, so an upgrade cannot rename a historical chat.
- Chat titles are generated proactively: once from the opening exchange
  (user message **and** the assistant's reply) and once more when
  `detectAndMarkTopicShift` flags a new topic. Only auto titles are
  refined.
- Newly generated titles reach the sidebar within a couple of seconds of
  the turn settling via a metadata-only refresh (`GET /api/chats?meta=1`),
  instead of waiting for the 60s/focus sync.
- The sandbox blocks the Windows destructive-command set (`Remove-Item -Recurse`,
  `del /s`, `rd /s`, `Format-Volume`, `Stop-Process`, `Set-ExecutionPolicy`, …)
  and requires tool-policy approval for it, matching the POSIX guardrails.
- `yggdrasil uninstall` refuses drive roots, system directories and user
  profiles, and refuses directories that carry no Yggdrasil install marker.
- `install.ps1` refuses drive-root/system/profile targets, warns when the target
  is inside OneDrive, and checks free disk space before cloning.

### Changed

- Settings → Embedding now takes a Base URL, API key and Model ID directly
  (any OpenAI-compatible `/embeddings` endpoint) instead of asking for a
  provider type or registry provider. Local ONNX remains the only other
  option. Existing provider-based and legacy Ollama configurations still
  resolve and convert to the direct form on the next save.
- The Windows agent shell now **requires PowerShell 7+** (`pwsh.exe`) and
  rejects Windows PowerShell 5.1 with an actionable install message — 5.1
  starts in 5-9 s on some hosts, writes OEM-encoded output, and has no `&&`.
  Resolution order is `YGGDRASIL_POWERSHELL` → PATH → well-known PowerShell 7
  install locations, and the project prompt reports the shell actually used.
- `install.ps1` refuses to run on PowerShell 5.1, runs its build child on
  `pwsh.exe`, skips build telemetry, reuses the pnpm store (`--prefer-offline`),
  resolves the `pnpm.cmd` shim instead of a policy-gated `.ps1` shim, and allows
  a 4 GB V8 heap on 16 GB+ machines.

### Fixed

- Embedding dimension auto-detect (“Test connection”) no longer always fails:
  the probe reuses the stored API key for the same endpoint, normalizes a
  pasted `/embeddings` URL, waits longer for cold endpoints, and surfaces the
  provider's real error (401/404/…). Saving now probes first and offers
  “Save without testing” when the endpoint is unreachable.
- Windows command resolution: the bundled runtime copy was named `yggdrasil.exe`,
  which on Windows has higher `PATHEXT` precedence than `yggdrasil.cmd`. This
  shadowed the CLI wrapper, so `yggdrasil update` / `yggdrasil uninstall` invoked
  `node.exe <command>` and failed with `Cannot find module '<cwd>/<command>'`.
  The runtime is now named `yggdrasil-runtime.exe`, `uninstallService()` removes
  any legacy `yggdrasil.exe` left by prior installs, and `installService()` no
  longer overwrites a running runtime.
- Windows user-PATH registration no longer rewrites `%VAR%` entries or converts
  `REG_EXPAND_SZ` to `REG_SZ`; the environment broadcast now sends only
  `WM_SETTINGCHANGE`, and PATH comparisons are case-insensitive.
- The Windows agent and project sandboxes pass the environment Windows actually
  needs (`PATHEXT`, `ComSpec`, `SystemRoot`, `USERPROFILE`, `TEMP`, …), so
  `node`, `git` and `.cmd` shims resolve instead of reporting "not recognized".
- The project harness runs PowerShell on Windows instead of spawning the
  nonexistent `bash`, kills process trees with `taskkill /T`, and no longer sets
  `detached`, which made Windows PowerShell exit with empty output.
- `file_operations` `find`/`grep` fall back to a bounded Node walk on Windows
  instead of the Windows `find.exe` (which rejects `-name`) and a missing
  `grep`, which returned zero matches silently.
- Service `status`, `stop` and `uninstall` verify the PID's image name before
  killing a tree, so a recycled PID belonging to an unrelated program is left
  alone. Task and Startup-launcher cleanup only touches entries that point into
  the install being removed.
- `yggdrasil update` fails clearly when the install is not a git checkout,
  builds through `scripts/build.mjs` (avoiding `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`
  from an unrelated ancestor workspace), and health-checks the configured port.
- `install.ps1` retries a build that dies from a Windows heap abort
  (`0xC0000409`) or a logged "JavaScript heap out of memory".
- Windows installer no longer hangs at "Starting service…" when the
  scheduled task registration fails and Yggdrasil falls back to the Startup
  folder. `runCommand` resolved on the `"close"` event, which never fires
  when a background process (yggdrasil.exe) inherits the PowerShell child's
  stdio pipe handles; it now resolves on `"exit"` with a `setImmediate`
  yield so buffered `data` events are still captured.
- Embedding dimension probe now accepts a client-supplied `apiKey` override
  when probing a registry provider, so the probe succeeds even when the
  stored secret is missing. The error message also names the provider id,
  model, and endpoint for faster debugging.
- System-prompt memory layers now exclude both Indonesian content and non-Latin
  script text (Chinese, Japanese, Korean, Arabic, etc.) via `hasNonLatinScript`,
  so snippets in other scripts no longer contaminate the AI's response language.
  Latin-script "unknown" text (short technical phrases) is still included.

## [0.4.1] - 2026-10-22

### Fixed

- Windows background server processes now appear as `yggdrasil.exe` in Task Manager while keeping the per-user Yggdrasil scheduled task.
- Windows installs refresh the named runtime and scheduled task during updates.

## [0.4.0] - 2026-10-22

### Fixed

- Sidebar expand/collapse controls now expose their state and navigation target to assistive technology.
- The Add Schedule dialog stays within short mobile viewports and scrolls its content.
- The Import Existing Project dialog stays within short mobile viewports and scrolls its content.
- The chat composer attachment menu now has an accessible name.
- Visible event counts, selected model text, and system status are included in their controls’ accessible names.
- Low-contrast muted text uses a darker light-theme token, and scrollable logs/code can receive keyboard focus.
- Disabled subagent details remain readable at normal contrast.
- Disabled schedule details remain readable at normal contrast.
- An empty chat draft no longer dims the model and attachment controls when send is disabled.

- Hardened Projects run lifecycle, stream resumption, bounded shell execution, mobile layout, and keyboard-accessible session controls.

- Update announcements now deduplicate per release, prerelease versions follow SemVer ordering, and notification event routes use the shared API request guard.
- Clarified that active chat notifications require the chat to be open, while reminders are delivered to the persistent inbox.

### Added

- Windows installs now start a Yggdrasil notification-area icon with controls to open the app, manage the service, and check for or install updates.

### Changed

- Subagent tools are called by their normalized names (for example, `octopus`) instead of the `delegate_` prefix.
- Plugin reinstalls stage the replacement file tree before removing the current install; system and tool guidance limits how installed skills are followed.
- Tailwind now scans the installed Streamdown plugin bundles so their styles are included in generated CSS.
- Anti-slop feedback now labels heuristic style flags without implying a factual accuracy score, and the scanner flags repeated substantive sentences.
- System prompts now prioritize direct, non-repetitive answers and evidence-based web research with source citations and explicit uncertainty.

### Added

- Built-in Exa and Firecrawl search settings accept multiple API keys, rotate
  them round-robin, and cool down rejected or rate-limited keys independently.
  Stored key values remain server-side; the Settings UI only receives key IDs.
- MCP server authentication can be managed after setup. Optional API keys are
  available for manually configured servers, and OAuth is offered only when
  the server publishes valid OAuth protected-resource and authorization-server
  metadata.

### Security

- MCP OAuth state now expires after ten minutes, is checked in constant time,
  and can only be consumed once per app process. Token callbacks validate the
  registered server and never return provider error bodies to the browser.
- Disconnecting or removing an MCP server clears its stored OAuth tokens and
  expiry metadata.

### Changed

- MCP servers can be selected as the primary `web_search` or `web_fetch`
  provider. The selected MCP implementation uses the canonical tool name,
  with a built-in fallback when its arguments can be mapped; other released
  duplicates keep server-prefixed names.

### Security

- MCP web results are marked as untrusted, size limited, and configurable web
  requests use SSRF-safe fetching with redirects disabled for credentialed APIs.

### Fixed

- **System prompt metadata no longer leaks into Windows requests.** The prompt
  loader now parses CRLF YAML frontmatter, and the invariants clarify that
  Yggdrasil's current tools and their results define available capabilities.
- **Memory vectors are isolated by provider endpoint and model.** sqlite-vec
  synchronization and the fallback RAG scan now reject vectors tagged for a
  different embedding source, and the fallback keeps only the nearest 50 hits
  per memory tier in memory.
- **Embedding rebuilds retain old vectors and report unfinished work.** Stale
  vectors count as pending after provider failures, and the Settings dialog
  stays open until every row is embedded with the selected model.
- **Standalone embedding endpoints retain their selected protocol.** Settings
  now explicitly distinguishes Ollama from OpenAI-compatible endpoints, so
  Ollama works on custom ports and its model list/probe use the right API.
- **Database diagnostics report sqlite-vec only when the active connection can
  create a `vec0` table.** This fixes detection on Windows builds that omit
  `vec_version()`. The documented reranker default now matches its opt-in gate.
- **Windows shell tools use PowerShell.** Their command guardrails now cover
  destructive PowerShell operations and timeouts kill the process tree.
- **Settings modal responsive layout hydrates consistently.** Mobile breakpoint
  detection now runs after hydration so server and initial client markup match.
- **Monospace font token no longer references itself**, allowing the configured
  JetBrains Mono font to resolve through Tailwind's `font-mono` utility.
- **Embedding settings now describe offline behavior accurately.** Memories
  remain text-searchable and are backfilled when the embedding endpoint returns.
- **Development server no longer inherits production mode or port from the
  installed app's environment file.** `pnpm dev` now runs in development mode
  on Next.js's default dev port, alongside the installed service.
- **POSIX installation uses production mode from dependency installation onward.**
  The development-only mode is selected by the dev command, not the install
  environment template copied into an installed app.
- **Windows CLI commands use pnpm.cmd for updates and honor `--dir` for service
  controls.** Node cannot spawn pnpm's Windows command shim directly; update now
  runs it through `cmd.exe`, and start/stop/restart/status/logs resolve the
  requested install directory.
- **Windows service startup uses the executable pnpm shim and reports launch
  failures.** Select a CRLF-clean `.cmd` path from `where.exe`, stop the generated
  launcher on `Start-Process` errors, and hide only its child window so
  `yggdrasil start` leaves the caller's terminal visible.
- **PowerShell installer no longer closes the caller's terminal.** The documented
  `irm ... | iex` flow now returns from the installer script block on success and
  reports failures as terminating errors instead of calling `exit` on the host.
- **Windows startup under restricted PowerShell defaults.** Launch the generated
  background script with a process-scoped execution-policy override, without
  changing the user's or machine's persistent policy.
- **Windows service registration fallback.** If Task Scheduler denies access,
  install and start Yggdrasil for the current user and launch it again at sign-in
  through the user's Startup folder. This path does not require administrator access.
- **Windows installation and release publishing.** Invoke Next.js through its
  `build` command, limit clean builds to one worker, safely launch the build
  through PowerShell, and avoid release-guard shell parsing of commit JSON.
- **Installer CI coverage.** Run Windows PowerShell parsing and build-command
  path checks on CI and before release asset publishing.

### Added

- **New `GGUF Model` provider** — run local `.gguf` chat models through a
  Yggdrasil-managed `llama-server` (fixed port 2301) with OOM-safe resource
  planning, idle auto-unload, and an "Add GGUF Model" flow in Settings →
  Providers. Place `.gguf` files in `data/models/GGUF-chatModel/`; install the
  server with `curl -LsSf https://llama.app/install.sh | sh`.
- **Enterprise CI/release pipeline.**
  - `ci.yml` — a merge gate that runs `tsc --noEmit`, `eslint`, the unit suite,
    and a POSIX + PowerShell syntax check of both installer scripts on every PR
    and push to `development`, so a broken installer can never reach `main`.
  - `publish-installer.yml` — re-publishes the four installer assets
    (`install.sh`, `install.sh.sha256`, `install.ps1`, `install.ps1.sha256`) to
    the latest GitHub release on every merge into `main`, with a release-merge
    guard so it never races `release.yml`. New installs therefore always run the
    freshest merged `main` code.
  - `release.yml` strengthened into a full release gate (type-check + tests +
    installer validation) that publishes the installer assets on every `v*`
    tag push, sharing a concurrency group with `publish-installer.yml`.
- **GGUF resource section** on provider cards: displays the computed
  llama-server CLI flags (context, KV dtype, threads, batch, idle timeout,
  GPU layers) using the same memory-budgeting planner the runner uses, with
  real-time status (running / standby / stopped) and Start/Stop controls.
  The plan and status are fetched through new server-side endpoints
  (`/api/gguf/plan`, `/api/gguf/server`) so the client bundle stays free of
  Node.js built-ins.
- **`mapGgufHealth()`** in `service-status.ts` — maps `RunnerStatus` (running
  → "running", standby → "standby", unload → error label or "llama-server
  not installed") to the shared `ServiceHealth` vocabulary, mirroring the
  existing `mapEmbeddingHealth`/`mapRerankerHealth` pattern. The mapped
  `health` object is attached to the `GET /api/gguf/server` response
  alongside the raw runner status.
- **llama-server status in `/api/health`** — the `"gguf"` service aggregates
  the best lifecycle state across all GGUF-model providers' models and reports
  it in the `SystemHealth.services` payload.
- **Server path picker** in the Add GGUF Model dialog — lets users probe a
  specific `llama-server` binary location for non-PATH installs.
- **Env-gated integration test** `gguf-server.integration.test.ts` — spawns a
  real `llama-server` (gated on `LLAMA_TEST_BINARY` + `LLAMA_TEST_MODEL`) to
  validate flag planning, `/health` + `/v1/models` contract, and an OpenAI
  `/v1/chat/completions` round-trip.

### Fixed

- **Hardened the Windows installer (2026-10-21).** TLS setup now works with
  Windows PowerShell 5.1, pnpm discovery checks common install paths before
  failing, and build log paths containing apostrophes no longer break the build
  command.
- **Windows install no longer gets stuck.** `APP_SECRET` is now generated by
  `yggdrasil seed-env` and verified (64-hex) **before** the production build, so
  `next build` can no longer abort on a missing-secret `ZodError` and leave the
  install hanging. A hung `next build` is now bounded by a wall-clock timeout
  (`YGGDRASIL_BUILD_TIMEOUT`, default 1800s) that kills the whole pnpm → node
  tree and fails loudly instead of hanging forever.
- **Default installs now track `main`, not the frozen release tag.** The
  checksum-verified `irm …/install.ps1 | iex` and `curl …/install.sh | bash`
  paths resolve the latest release only to verify the installer, then check out
  `main` (the latest merged `development`) unless `YGGDRASIL_VERSION` is
  explicitly pinned — so merged fixes reach new installs immediately.
- **Installer line endings are normalized to LF** in `.gitattributes`, removing
  cross-platform CRLF/LF drift that could trip the SHA-256 verification gate.
- **LlamaRunner `stop()` now clears `this.planned` and `this.child`**, so stopped
  servers correctly report `state: "unload"` (not `"standby"` with a stale PID)
  in `/api/gguf/server` status responses. Previously, `stop()` killed the child
  process and cleared the pidfile but left `planned` and `child` references in
  place, causing the status getter to surface a dead PID and a stale plan.
- **Exit listener removed after successful health check.** `pollHealth()` now
  calls `child.removeAllListeners("exit")` once the server is confirmed healthy,
  preventing a post-startup crash (within the 10s `CRASH_WINDOW_MS`) from
  triggering the spawn-time crash-loop retry path. The idle-timer and explicit
  `stop()` continue to manage the post-startup lifecycle.
- **`readyResolve`/`readyReject` cleared after `pollHealth()`** resolves or
  rejects, preventing stale promise references from lingering beyond a single
  spawn cycle.
- **`VERSION_RE` regex hardened against false-positive version matches.** The
  bare `b` alternative in `src/lib/llama/detect.ts` could match any 'b' followed
  by 3-5 digits in arbitrary text (e.g. `"sub12345"`). Changed to `(?<=^|\s)b(?=\d)`
  requiring a word boundary before 'b', while preserving the short-form `"b7488"`
  format used by older llama.cpp builds.
- **"Start now" button in GgufResourceSection is now functional.** Previously
  `handleStart` was a no-op (only cleared the error state). It now sends `POST
  /api/gguf/server` with `action: "start"`, mirroring `handleStop`.
- **Status polling in GgufResourceSection now actually refetches.** The 2s
  interval now increments a `refreshKey` consumed by `useGgufStatus`, causing
  the status `useEffect` to re-fetch instead of just calling `forceUpdate({})`
  on a stale response.
- **`getDefaultModel()` now rejects `gguf-model` defaults for background jobs.**
  A GGUF-model set as the default would auto-spawn `llama-server` via
  `chatModelForEntry → ensureGgufServerRunning` whenever unattended cognitive
  jobs (`reflect_turn`, `sleep_consolidation`) resolved the default model,
  holding the server (and its RAM) alive for the idle-timeout window. This
  mirrors the existing `web-session` rejection guard with a user-actionable
  error pointing to Settings → Providers. Manual chat routes remain unaffected.
- **Build error: `onnxruntime_binding.node` in client bundle.** The GGUF
  resource section in the settings UI imported `getAvailableMemoryBytes`
  from `@/lib/system-stats`, which transitively pulled in
  `onnxruntime-node` (a native addon) into the browser client bundle,
  breaking the build. The memory function has been extracted to a new
  lightweight `@/lib/system-memory` module with zero heavy dependencies,
  and all importers (`runner.ts`, `detect.ts`, `tabs.tsx`) now import from
  it.
- **Turbopack error: client component importing Node.js built-ins.** The
  `GgufResourceSection` in the settings UI imported `node:os`, `node:fs/promises`,
  `node:path`, `@/lib/llama/runner`, and `@/lib/llama/detect` directly into a
  `"use client"` component, causing Turbopack to fail with "the chunking context
  (unknown) does not support external modules (request: node:fs)". The resource
  planning and server status checks now go through new API endpoints
  (`/api/gguf/plan` and `/api/gguf/server`) so the client bundle stays free of
  Node.js built-ins.
- **GGUF provider now follows foreign-port reassignments.** When `llama-server`
  could not bind the default port 2301 because a *foreign* healthy server held
  it, the runner already reassigns to a free port and persists the new
  `baseUrl` to the registry — but the chat and durable-model paths rebuilt the
  AI SDK provider from the *stale* in-memory `entry.baseUrl`, pointing requests
  at the foreign server on 2301. `chatModelForEntry` and `buildDurableModel`
  now build from the `baseUrl` **returned** by `ensureGgufServerRunning` (the
  runner's SSoT), so a reassigned provider is never shadowed by a stale
  `entry.baseUrl`.
- **Foreign-port reassign now triggers on any healthy foreign port, not only
  on a `/props` mismatch.** A foreign server on 2301 whose `/props` happened to
  name the *same* model file was neither adopted (no pidfile claim) nor
  reassigned — it fell through to a doomed spawn on the occupied port. Since
  `tryAdopt` already claims the legitimate-or-orphan path (pidfile claim +
  `/health` + `/props` match) and returns early, a healthy port reached in
  `spawnAndAwait` is by definition a server we did not spawn: the runner now
  reassigns unconditionally in that branch.

## [0.3.4] - 2026-10-18

### Fixed

- **Windows `pnpm build` now works.** The `build`/`dev`/`build:ci` npm scripts
  used POSIX inline-env syntax (`NEXT_TELEMETRY_DISABLED=1 TURBOPACK_WORKERS=1
  next build`). npm runs lifecycle scripts under `cmd.exe` on Windows, which has
  no `VAR=value command` form, so the build aborted with
  `'NEXT_TELEMETRY_DISABLED' is not recognized as an internal or external command`
  and the installer failed at the `pnpm build` step. These scripts now delegate
  to small Node wrappers (`scripts/build.mjs`, `scripts/dev.mjs`) that set the
  env vars in-process and spawn `next`, so the build succeeds on Windows and
  POSIX alike without any new dependency (keeping `install.ps1`'s frozen
  lockfile intact).

- **Windows scheduled-task registration is now robust to paths with spaces.**
  The `schtasks /Create` command was built as a single quoted string and run
  through `cmd.exe /c`, whose backslash-escaping mangles `\"` and splits the
  `/TR` argument at the first space. For any non-default install directory (e.g.
  `C:\My Apps\yggdrasil`) the task's `-File` path was truncated and the service
  silently never started at logon. `generateWindowsTaskCommand` now returns an
  `argv[]` array passed verbatim to `schtasks` (no `cmd.exe` wrapper), with the
  script path single-quoted so PowerShell accepts spaces. `installService` also
  resolves `pnpm`'s absolute path at install time and embeds it in
  `start-background.ps1`, so the limited logon session no longer depends on
  inheriting a PATH that includes pnpm's shim directory. Task creation now throws
  (and fails the install) on `schtasks` error instead of silently continuing.

- **Windows service status is now locale-independent.** `WindowsManager.status()`
  previously parsed the localized `schtasks /Query` "Running" string, so on a
  non-English Windows it always reported inactive and `start()` could spawn a
  duplicate `next start` on port 2302. It now prefers pidfile liveness via
  `tasklist` (a numeric PID, language-agnostic), falling back to `schtasks` only
  when no pidfile exists yet.

- **Windows installer can no longer wipe the user PATH.** Root cause: `bin.test.ts`
  ran the real `install`/`uninstall` commands against a temp `--dir` and redirected
  `HOME` (so the POSIX symlink stayed in temp) but never isolated the Windows
  registry. On Windows, `addPathToWindowsUserPath`/`removePathFromWindowsUserPath`
  write the real `HKCU\Environment\Path`, so running the suite appended — and on
  an interrupted run replaced — the developer's actual PATH with a temp dir, wiping
  their environment. Fixes: (1) both PATH functions plus `broadcastEnvChange` now
  short-circuit whenever `VITEST` is set, so no registry write happens under test;
  (2) a data-loss guard refuses any write that would *shrink* the existing PATH
  (a sign the read was truncated and a naive write would clobber it); (3) a new
  regression test asserts the real registry PATH is byte-for-byte unchanged across
  an add+remove pair under test. As a result, `yggdrasil install`/`uninstall` can
  no longer destroy existing PATH entries.

- **Installer now repairs a stale `.env` instead of trusting it.** Root cause:
  `writeEnvFile` skipped secret generation whenever `~/.yggdrasil/.env` already
  *existed*. After a previous botched install the file could be empty or missing
  `APP_SECRET`, so the server booted with no secret (and, without `PORT`, fell
  back to Next's default port 3000). The installer now merges managed keys
  (`APP_SECRET`, `NODE_ENV=production`, `PORT`) into the existing file and always
  (re)generates a valid 64-hex `APP_SECRET`, preserving any user-managed keys.

- **Service no longer inherits a non-standard `NODE_ENV` from the environment.**
  Next.js refuses to override an already-set process env var with a `.env` value,
  so a user profile exporting a non-standard `NODE_ENV` leaked into the server and
  triggered Next's "non-standard NODE_ENV" warning. The Windows `start-background.ps1`
  (and systemd `Environment=`, launchd `EnvironmentVariables`) now forcibly set
  `NODE_ENV=production` and load the canonical `.env` before launching `pnpm start`,
  so the service always runs with a valid secret and production mode regardless of
  the ambient environment. The launchd plist also now uses POSIX paths (previously
  `path.join` emitted Windows backslashes on a Windows build host, producing an
  unparseable `/Users/...` → `\Users\...` path).

- **Installer now self-heals a prior broken clone and restarts a stale service.**
  Root cause of repeated "refs/tags/X is not a commit" + detached-HEAD installs:
  the project publishes *annotated* tags, so `git clone --branch <tag>` aborts and
  leaves a partial `.git`; a later re-run reused that contaminated repo and never
  converged. Both `install.ps1` and `install.sh` now (1) detect a corrupt local
  `.git` and wipe it before cloning, (2) resolve a tag to its commit SHA via the
  GitHub commits API and clone by SHA (annotated tags dereference correctly), and
  (3) verify `HEAD` equals the expected commit, failing loudly instead of silently
  detaching. Separately, `yggdrasil install` now **restarts** an already-active
  service rather than letting the idempotent `start()` early-return — otherwise the
  stale process kept serving the old, secret-less state (the "APP_SECRET is
  required" / non-standard-NODE_ENV symptom) even after a fresh `.env` was written.

- **Installer now self-verifies `APP_SECRET` and `pnpm dev` loads `.env`.**
  A broken `.env` from an earlier botched install could persist across later
  installs that failed *before* reaching secret generation, so the server kept
  booting without `APP_SECRET` and throwing the cryptic ZodError. Hardening:
  `writeEnvFile` now re-reads what it wrote and throws a clear, actionable error
  (naming `~/.yggdrasil/.env`) if a valid 64-hex `APP_SECRET` did not land, so a
  broken install is never reported as success. Separately, `scripts/dev.mjs` now
  loads the install's `.env` into the dev server's environment (matching the
  production service), so `pnpm dev` no longer silently runs without `APP_SECRET`
  — the most common path that produced the "next dev" runtime error. The
  production-missing-secret ZodError message is also now actionable.

- **Secret is now seeded BEFORE `pnpm build` (Fixes: "auto generate app secret
  never works").** Root cause: both installers ran `pnpm build` *before*
  `yggdrasil install`, and the secret is only generated inside that later step.
  `next build` evaluates `src/env.ts` (`envSchema.parse(process.env)`); under
  `NODE_ENV=production` with no `APP_SECRET` it throws the ZodError and the build
  aborts *before* `writeEnvFile` ever runs — so the secret was "never generated."
  Fix: a new `yggdrasil seed-env` CLI command (reusing `writeEnvFile`, the single
  source of truth) seeds `~/.yggdrasil/.env` with a valid `APP_SECRET` and links
  `app/.env`. Both `install.ps1` and `install.sh` now (1) copy `.env.example` to
  `.env` right after clone, then (2) call `seed-env` immediately after
  `pnpm install` and before `pnpm build`, guaranteeing a valid secret for the
  build and the service. Verified end-to-end: `seed-env` produces a 64-hex
  `APP_SECRET` and an `app/.env` symlink/copy.

- **Windows installer no longer reports false success.** `install.ps1` previously
  printed the "installation complete" banner unconditionally, so a failed
  `pnpm build` or CLI handoff looked identical to a success and the terminal
  closed with no signal. Each stage (dependency install, build, CLI installer)
  is now checked; any failure prints a `YGGDRASIL INSTALLATION FAILED` banner
  and exits non-zero, and `exit 0` is reachable only on full success. Added a
  Windows-only OS guard that routes Linux/macOS users to `install.sh` before any
  download.

- **Windows service manager is now idempotent and orphan-free.**
  `WindowsManager` (`src/cli/platform/windows.ts`) no longer spawns a second
  instance when already running (`start()` is a no-op when active), and
  `stop`/`uninstallService`/`restart` now kill the live `pnpm`→`node` process
  tree via `taskkill /PID /T /F` before ending the scheduled task — eliminating
  zombie processes and the duplicate `next start` port-2302 conflict.

### Added

- **Windows CLI on PATH (shipped).** Commit `0cd6414` added Windows
  user-PATH registration (registry `HKCU\Environment\Path`) and a
  `yggdrasil.cmd` wrapper so the `yggdrasil` command works from any new
  terminal, but it landed *after* the `v0.3.3` tag and was never released. This
  release finally ships it — `yggdrasil` is now recognized on Windows after
  install. (Also shipped: the `install.ps1` completion banner with service URL,
  data/logs paths, and a note to reopen the terminal for PATH to take effect.)

## [0.3.3] - 2026-10-18

### Fixed

- **Nested transaction handling after `node:sqlite` migration:** the compat
  layer's `.transaction()` and Drizzle's `NodeSqliteSession.transaction()`
  now share a single transaction-depth tracker (`txDepthMap`), so nested
  calls use savepoints instead of attempting a second `BEGIN`. Previously
  calling a compat-layer transaction inside a Drizzle transaction raised
  "cannot start a transaction within a transaction". This fixes the unit
  test failure in `memory-managers.test.ts`.

## [0.3.2] - 2026-10-18

### Changed

- **Migrated from `better-sqlite3` to `node:sqlite` (Node.js built-in):** replaced
  the native C++ addon (which required Visual Studio Build Tools on Windows) with
  Node.js's built-in `node:sqlite` module (`DatabaseSync`), available since Node
  v22.5.0 and required on Node >= 24.0.0. A custom sync Drizzle adapter
  (`src/db/node-sqlite-adapter.ts`) bridges `DatabaseSync` to Drizzle's
  `SQLiteSyncDialect`, providing the `.transaction()`, `.prepare()`, and
  `.pragma()` semantics that `better-sqlite3`'s API provided. The compat layer
  (`src/db/compat.ts`) adds `.pragma()` and `.transaction()` to `DatabaseSync`
  for backward compatibility with existing raw-SQL call sites. Removed
  `better-sqlite3` and `@types/better-sqlite3` from `package.json`, removed the
  `allowBuilds.better-sqlite3` entry from `pnpm-workspace.yaml`, and removed
  `better-sqlite3` from `serverExternalPackages` in `next.config.ts`. Updated
  `install.ps1` to require Node >= 24.0.0 (matching `install.sh` and
  `package.json` engines), fixing the mismatched version check.

### Fixed

- **GGUF Model add flow:** Clicking "Add GGUF Model" now opens a working
  dialog that probes for `llama-server` via `/api/gguf/status`, shows an
  install banner (with link to https://llama.app/ and copyable `curl`
  script) when the binary is absent, scans `data/models/GGUF-chatModel/`
  for `.gguf` files, and lets the user select model(s) to add. Selected
  models are created as a `gguf-model` provider entry on port 2301 with
  `displayName` derived from the filename stem. The `toWriteInput`
  serializer no longer drops the `gguf` settings block.
- **`isProviderConfig` now recognizes `"gguf-model"` providers**, so they
  are no longer silently stripped from the client cache on save/hydration.
  Previously GGUF providers persisted on the server but were invisible in
  the UI.
- **GGUF dialog error handling:** network/HTTP failures during the status
  probe are now surfaced as an error message instead of silently showing
  the install banner as if the binary were missing. The confirm step
  catches server rejections and displays them in-dialog rather than
  throwing an unhandled rejection. AbortController guards prevent
  `setState` after unmount.
- **`llama-server` detection now falls back to the `llama` binary** on
  PATH. The `llama.app` installer ships a unified `llama` binary (with a
  `serve` subcommand) rather than a standalone `llama-server`, so
  previously-installed binaries were not detected. The version regex now
  also matches the `build N` format used by the unified binary.
- **Model directories auto-created on startup:** `data/models/GGUF-chatModel`
  and `data/models/embedding` are now created by the instrumentation hook
  on first boot, so users can drop `.gguf` files without manual `mkdir`.
- **Fixed GGUF model directory path**: `modelsDirPath()` now resolves to
  `data/models/GGUF-chatModel` (previously `data/GGUF-chatModel`, missing
  the `models` subdirectory), matching the user-facing instructions in the
  dialog and the actual directory layout.
- **GGUF dialog footer now shows llama-server status**: build version
  with a green dot when detected, yellow dot when detected but version
  unparseable, red dot when the binary is not found.
- **Settings dialog footer now shows system status**: system operational
  (daemon running), embedding health, and reranker status with colored
  status dots, placed below the tabs in the main Settings dialog.
- **Windows install now works**: `bin/yggdrasil.mjs` previously imported the
  CLI entry with a bare `C:\…` path, which Node's ESM loader rejects on
  Windows with `ERR_UNSUPPORTED_ESM_URL_SCHEME` — aborting the whole install,
  since both `install.sh` and `install.ps1` finish by running that wrapper.
  The entry is now imported via a `file://` URL, so the install CLI runs on
  Windows as it already did on Linux/macOS.
- **Windows background service uses the resolved install path**: the Windows
  service manager hardcoded `%USERPROFILE%\.yggdrasil` and relative
  `..\data\logs` redirects, so the scheduled task pointed at the wrong
  directory and `start-background.ps1` failed when launched from a non-app
  CWD (e.g. system32 at logon). It now derives every path from the resolved
  `InstallPaths`, matching the systemd and launchd managers, so custom-directory
  installs and the default install both start correctly.

## [0.3.0] - 2026-09-30

### Added

- **GGUF model provider:** New provider kind backed by a Yggdrasil-supervised
  `llama-server` child process. Users download `.gguf` files from HuggingFace
  and place them in `data/models/GGUF-chatModel/`. Yggdrasil spawns and
  supervises llama-server on port 2301 with OOM-safe resource planning
  (thread clamping to cores-1, KV cache limits, crash-loop protection,
  idle-timeout shutdown). The provider integrates as a keyless OpenAI-compatible
  endpoint, mirroring Ollama's handling. Settings UI shows an "Add GGUF Model"
  button and a "GGUF" badge. `chatModelForEntry` is now async and ensures the
  server is running before constructing the provider.

## [0.2.18] - 2026-09-30

### Added

- **Database reset:** The Settings → Database tab now has a "Reset database"
  action (behind a confirmation dialog) that permanently erases all
  conversations, memories, project sessions and queued jobs, reclaims the
  space with VACUUM, and returns per-table counts. Settings, API keys,
  providers, plugins and cron schedules are preserved; trusted projects must
  be re-authorized.
- **Storage maintenance:** Settings → Database now offers "Optimize planner"
  (`PRAGMA optimize`, fast and safe any time) and "Optimize + VACUUM"
  (reclaims free disk pages). Planner optimization also runs automatically
  inside the daily deep sleep sweep, with a weekly VACUUM on Sundays.
- **Query diagnostics:** Settings → Database now shows maintenance operation
  timings parsed from the system log (total/slow/avg/max, slow = >100ms),
  and `POST /api/maintenance/diagnostics` runs `EXPLAIN QUERY PLAN` for a
  single caller-supplied SELECT (writes rejected) to support slow-query
  inspection.
- **Settings modal overlay:** The Settings panel is now a large centered modal
  with a two-pane layout (vertical icon navigation on desktop, horizontal
  scrollable nav on mobile) overlaid on a dimmed/blurred backdrop. The chat
  remains mounted and visible behind the overlay. A close-guard blocks dismissal
  during active SSE rebuild and prompts for confirmation before discarding
  unsaved drafts.
- **Project harness auto-trust setting:** A new "Project Harness Auto-Trust"
  toggle in Settings → General automatically trusts all project directories,
  eliminating manual trust approval prompts for shell commands and file writes.
  Destructive operations (delete, git restore/checkout, etc.) and QnA operations
  still require approval via the tool-approval policy, preserving safety.
- **MCP server authentication flow:** MCP servers from the marketplace that
  declare OAuth or API key auth now prompt for credentials during installation
  via a dedicated auth dialog. OAuth opens an authorization URL in a new tab
  and polls for completion; API key prompts for a header name and value. Auth
  credentials are stored in the encrypted secret store (chmod 600), never in
  the SQLite settings JSON. The `McpServerConfig` type now includes an `auth`
  field tracking method, status (`not_configured`/`configured`/`needs_refresh`),
  OAuth scopes, and last-authenticated timestamp. Connection time overlays
  stored tokens onto the transport (Authorization header for HTTP/S, env vars
  for stdio).

### Changed

- **Build memory optimization:** Disabled source map generation in production
  builds (`productionBrowserSourceMaps: false`), eliminating ~300-500MB of
  memory overhead with no runtime impact. Enable via
  `ENABLE_SOURCE_MAPS=true` if needed.
- **Build memory optimization:** Set `TURBOPACK_WORKERS=1` as the default for
  the `build` script to avoid spawning parallel Turbopack workers that each
  consume 200-400MB. The `build:ci` script retains auto-parallel workers for
  high-RAM CI environments.
- **Build memory optimization:** `install.sh` now clears stale `.next` and
  `.turbo` caches before building, preventing memory eviction pressure from
  stale cache entries.
- **Build memory optimization:** Excluding dev-only packages (vitest,
  @testing-library/*, drizzle-kit) from the production bundle via
  `serverExternalPackages`, preventing ~400-600MB of unnecessary bundling.

### Fixed

- **MCP OAuth secret key scheme mismatch:** OAuth callback route now stores
  tokens keyed by `serverId` (from the HMAC-signed state token) instead of
  `serverName` (display name), matching the resolution scheme used by
  `overlayAuthCredentials` and `resolveSecretsIntoConfig` in the MCP manager.
- **MCP API key secret key scheme mismatch:** API key secrets are now stored
  with the `mcp_${config.id}_${apiKeyName}` prefix instead of bare key names,
  matching the `overlayAuthCredentials` resolution scheme.
- **MCP OAuth token expiration checking:** `overlayAuthCredentials` now reads
  the stored `token_expires_at` secret and, when the access token is expired,
  attempts to refresh it using the stored refresh token via `refreshOAuthToken`.
- **SSRF vulnerability in OAuth dynamic client registration:** The start route
  now wraps the dynamic client registration `fetch()` call with `secureFetch()`
  and `assertSafeUrl()` guard.
- **MCP OAuth polling memory leak:** The `McpAuthDialog` now clears `setInterval`
  and `setTimeout` timers on unmount via `useEffect` cleanup with `stopPolling()`.
- **MCP OAuth polling stale closure:** The 5-minute timeout now reads from
  `busyRef.current` instead of a stale render-time `busy` capture.
- **MCP OAuth polling silent error swallowing:** Poll errors are now tracked
  via `consecutiveErrorsRef` and surfaced to the user after 3 consecutive
  failures instead of being silently swallowed.
- **MCP auth-dialog postMessage wildcard origin:** The OAuth complete route
  now uses `window.location.origin` instead of `"*"` as the `postMessage`
  target origin.
- **MCP marketplace detail env_vars auth method:** Servers declaring
  `env_vars` auth are no longer silently dropped; they are correctly mapped
  to the `"none"` auth method.
- **MCP auth-dialog poll function reference ordering:** Fixed a TypeScript
  error where `pollServerStatus` was referenced in a `useEffect` before its
  `useCallback` declaration.
- **Settings dirty-guard misses ONNX dimension changes:** The `isDirty` check
  in `SettingsView` now correctly tracks embedding dimension changes for the
  ONNX provider, preventing silent loss of unsaved work when closing the
  settings dialog.
- **Settings snapshot fetch deferred:** `SettingsView` no longer fires a
  `GET /api/settings` request on mount when the dialog is closed; the fetch
  is gated on `open` and re-runs when the dialog is opened.
- **Harness Auto-Trust event listener:** `HarnessAutoTrustCard` now listens
  for the `yggdrasil:harness-auto-trust-changed` custom event (dispatched by
  `saveHarnessAutoTrust`) instead of the `storage` event, which never fired
  for server-side saves.
- **Duplicate image results in chat:** Multiple `image_search` tool calls in a
  single assistant message now render as a single consolidated gallery with
  deduplication by image URL. Previously, each `image_search` call produced its
  own `ImageGallery` component, leading to duplicate thumbnails and separate
  dialog popups when calls returned overlapping results. Hover effects and
  interactions are now isolated per thumbnail instead of syncing across
  duplicated galleries.
- **Reranker no longer activates by default:** `RERANKER_ENABLED` now defaults
  to `false` instead of `true`, so the ONNX reranker session is not
  pre-warmed or searched for model files unless the user explicitly opts in.
- **Reranker model path configuration:** Additionally, all hardcoded references to
  `bge-reranker-v2-m3-int8.onnx` (`CANONICAL_MODEL_PATH`,
  `DEFAULT_RERANKER_FILENAME`) have been removed; the reranker model path must
  now be configured entirely by the user via
  `RERANKER_MODEL_PATH` or by placing a model in `data/models/reranker/` and
  selecting it in Settings.

## [0.2.17] - 2026-09-29

### Fixed

- **Settings modal centered on desktop:** Replaced `md:static` (which broke
  floating positioning) with `md:inset-auto md:top-1/2 md:left-1/2
  md:-translate-x-1/2 md:-translate-y-1/2` so the dialog is properly
  centered as an overlay instead of falling into normal document flow.
  Also added `translate-x-0 translate-y-0` to the mobile classes to
  prevent Radix's base translate transforms from pushing the fullscreen
  dialog off-screen on mobile.
- **Settings modal blur overlay:** Removed the duplicate `<DialogOverlay />`
  rendered in `SettingsView` (DialogContent already renders one internally),
  and lowered the overlay `z-index` from `z-50` to `z-40` so it sits behind
  the dialog content. The overlay now correctly shows a dimmed, blurred
  background instead of full black.
- **Settings modal layout on desktop:** Restructured the Tabs layout to use
  `flex flex-col h-full min-h-0` with `md:flex-row` on the Tabs root so the
  sidebar stretches to full height and the header renders above content.
  Previously the Tabs container lacked a flex-column-to-flex-row breakpoint,
  and the sidebar `TabsList`'s `h-full` was overridden by the
  `group-data-vertical/tabs:h-fit` rule hardcoded in the `tabs.tsx` base
  (higher specificity than the consumer's plain utility). The `TabsList` base
  no longer forces a height, so the sidebar's plain `h-full` stretches the
  tablist across the full dialog height without `!important`.
- **Settings modal content rendered wider than the dialog (Reranker tab):**
  `DialogContent` is a CSS grid with a single auto track, and the track was
  sized by the Tabs root's min-content contribution (wide `<pre>`/URL content
  → ~1227px). The pane therefore laid out ~331px wider than the 896px dialog
  and `overflow-hidden` clipped text mid-line (toggle/buttons pushed past the
  edge). Fixed by adding `min-w-0` to the Tabs root so its minimum
  contribution to the track is 0, clamping the track to the dialog width;
  `overflow-x-hidden` on the scroll container remains as paint-level defense
  for wide `<pre>` blocks. Verified all 8 tabs report zero pixels past the
  dialog edge with the sidebar still full height.
- **Settings sidebar menu items oversized and spaced too far apart:** Each
  `TabsTrigger` inherits `flex-1` from the tabs base (needed for equal widths
  in horizontal mode), which in the vertical sidebar stretched every item to
  ~70px — `flex-basis: 0%` + `grow: 1` override the intended `h-9`. Added
  `flex-none` so items render at their content height (36px) with the designed
  4px gap between them, and set an explicit `w-56` (224px) panel width in
  place of the base `w-fit`, which had sized the panel to its content.
- **Settings sidebar menu vertically centered instead of top-aligned:** The
  tabs base carries `justify-center`, which in the column sidebar centered the
  menu block in the middle of the panel. Added `justify-start` so items run
  normally from the top downward (`General` sits directly under the panel's
  top padding).
- **Settings modal mobile tab strip clipped:** The strip's `h-auto` was
  overridden by the `group-data-horizontal/tabs:h-8` rule hardcoded in the
  `tabs.tsx` base, pinning the strip to 32px while its own `p-3` padding and
  36px triggers needed ~60px — nav items collapsed into an unusable 8px-tall
  scroll region. The base no longer forces heights (the standard horizontal
  strip height is set explicitly as `h-8` by its consumers), so the settings
  strip sizes to its content.
- **Settings modal first tabs unreachable on mobile:** The mobile `TabsList`
  inherited the base `justify-center`; with 8 labels (~600px) overflowing a
  ~375px container, flexbox centered the row past the start edge and
  `scrollLeft` cannot go negative — `General` and part of `Persona` were
  permanently clipped and unscrollable. Added `justify-start`.
- **Settings modal capped at 448px on tablet-width viewports:** The
  `DialogContent` base's `sm:max-w-md` survived tailwind-merge (unprefixed
  `max-w-*` classes don't dedupe a variant-scoped one), so on 640–767px
  viewports the fullscreen dialog was capped at 448px and anchored to the
  left edge instead of filling the screen. Added a same-modifier
  `sm:max-w-none` override.

## [0.2.5] - 2026-09-28

### Changed

- The assistant "warming up" placeholder no longer shows the bouncing dots.
  It now cycles through varied shimmering status phrases (Thinking it
  through…, Gathering context…, …) so an idle first response still reads as
  alive, while keeping the shimmer sweep.
- Available updates now surface in the header notification center (the Events
  inbox), not only the About-tab banner (banner removed).

### Fixed

- The shimmer sweep animation used `repeat: Number.POSITIVE_INFINITY` without an
  explicit `repeatType`, which could render as a non-looping static fade. Set
  `repeatType: "loop"` so the shimmer sweep (used by both the warming-up
  placeholder and the reasoning "Thinking" label) animates continuously.

- **Project file explorer was broken:** Only dotfiles appeared because one
  huge dependency directory (`.venv`) consumed the 5000-entry quota before root
  entries like `src/`, `tests/`, `README.md` were reached. Fixed by removing
  the mid-walk truncation and adding depth-first sorting with per-directory
  fairness caps so shallow/root entries always survive.

- File panel now supports manual width adjustment via drag-to-resize on the
  left border edge (minimum 150px, default 300px).

## [0.2.4] - 2026-09-28

### Fixed

- The Statistics page "System logs" tab showed nothing: the log viewer's
  `GET`/`DELETE`/download endpoints under `/api/system/logs` did not exist and
  every request 404'd. The endpoints are now implemented over the existing
  log store. They had never shipped because `.gitignore` had a bare `logs/`
  pattern that matched at any depth and silently excluded
  `src/app/api/system/logs/`; it is now anchored to the repo root.

## [0.2.3] - 2026-09-28

### Fixed

- Tool approvals had no Accept/Deny control for built-in tools, so a call
  paused at "Awaiting approval …" (e.g. `manage_subagent`) and the turn hung
  with no way to proceed. A tool in `approval-requested` was rendered by the
  non-interactive tool-call trail; it is now always rendered by the
  confirmation card, which carries the buttons.

## [0.2.2] - 2026-09-28

### Fixed

- `yggdrasil update` failed at the build step on every installed instance
  because Turbopack statically traced filesystem calls whose paths resolve
  under `data/`, followed the installed `app/data` symlink out of the app root,
  and aborted with "Symlink [project]/data/... is invalid, it points out of the
  filesystem root". A fresh install was unaffected because `install.sh` builds
  before creating the symlink. The affected calls now carry the codebase's
  `turbopackIgnore` marker, and a static guard test catches any future omission.

## [0.2.1] - 2026-09-28

### Fixed

- Running `yggdrasil` from any directory other than the app root failed with
  `ERR_MODULE_NOT_FOUND: Cannot find package '@/lib'`. tsx resolved
  `tsconfig.json` relative to the current directory, so the `@/*` path alias
  was unresolved when the CLI was invoked through the `~/.local/bin/yggdrasil`
  symlink. The launcher now pins `TSX_TSCONFIG_PATH` to the app tsconfig.

## [0.2.0] - 2026-09-28

### Added

- `http_request` built-in tool: a generic SSRF-guarded outbound HTTP client (the
  `curl` equivalent) for REST/JSON APIs, webhooks, and raw-protocol requests,
  with a choice of method, headers, and body. Mutating methods (POST/PUT/PATCH/
  DELETE) require user approval; response bodies are framed as untrusted data.
- `conversation_search` built-in tool: literal keyword search over past
  conversation messages, complementing the semantic `memory_search`. The
  current chat is excluded by default.
- Subagent capability grants expanded beyond web/memory/sandbox/tasks to include
  `image_search`, `file_operations`, `notify_user`, `host_info`, and device
  `location`.
- Prompt protocols documenting long-term memory, `file_operations`,
  `conversation_search`, `http_request`, and skill usage.

### Changed

- **Unified `file_operations` into a single implementation**
  (`lib/ai/tools/file-operations-core.ts`), shared by the built-in chat tool,
  the project-harness fallback, and the durable workflow step. The three
  historical copies had silently drifted (one supported `jump`, another an
  overwrite guard, another carried a `$&`-substitution bug); they now behave
  identically.
- The built-in `file_operations` tool is scoped to a dedicated chat workspace
  (`data/workspace`, override via `YGGDRASIL_WORKSPACE_DIR`) instead of
  `process.cwd()`, which pointed at the Yggdrasil install tree in production.

### Fixed

- `file_operations` `edit` no longer treats `$&`, `$$`, `` $` `` and `$'` in
  the replacement string as substitution patterns — the harness fallback and
  durable step now use a replacer function like the built-in tool, so written
  code is byte-exact.
- `file_operations` `find` accepts glob-style patterns (e.g. `*.ts`): fd was
  receiving them as a regex and erroring out, returning no matches.
- `file_operations` creates its workspace directory on first use, so a fresh
  install no longer fails with an ENOENT from `realpath`.
- Destructive-tool approval now covers `remove`, `purge`, `reset`, `clear`,
  `terminate`, `revoke`, `wipe`, and `truncate` verbs, plus irreversible shell
  mutations (`git restore`, `git checkout -- <path>`, `find -delete`, `xargs rm`,
  `truncate`, `shred`).
- `manage_skill` mutations (create/update/delete) now require user approval:
  a skill body is injected into the system prompt on later turns, making it a
  persisted instruction surface like MCP servers and custom tools.

## [0.1.9] - 2026-09-27

### Fixed

- **Installer/update build failure.** `next build` collected page data with
  parallel workers, each importing `@/db` and running additive schema migrations
  against the same live database. The non-atomic check-then-`ALTER` let two
  workers race, and the loser aborted the build with
  `SqliteError: duplicate column name: active_stream_id`. The migration now runs
  inside a single `BEGIN IMMEDIATE` transaction and tolerates the duplicate
  column if another connection still wins.
- Importing `@/db` no longer opens or migrates the database. The SQLite client
  is created on first use, so a production build is side-effect-free and never
  mutates the user's data while bundling.
- Silence Turbopack "Dynamic filesystem access causes tracing of the whole
  project" warnings for the installer/uninstall, project-service, sandbox, and
  project-harness filesystem calls.

## [0.1.8] - 2026-09-27

### Fixed

- `yggdrasil uninstall` now performs a complete cleanup: removes the PATH export
  block it added to the shell profile, deletes the PID file, and clears
  platform-specific remnants.

## [0.1.7] - 2026-09-27

### Changed

- Polished the installer UI with TTY-gated formatting, panel output, and
  progress reporting.

## [0.1.6] - 2026-09-26

### Security

- Neutralized third-party address and memory text against prompt block-forging.

## [0.1.5] - 2026-09-26

### Fixed

- Kept the original update error visible when rollback steps fail, instead of
  letting a secondary rollback failure mask the real cause.

## [0.1.4] - 2026-09-26

### Fixed

- Stopped the `data` symlink from blocking `yggdrasil update`.

## [0.1.3] - 2026-09-26

### Added

- `yggdrasil check-update` command, a system update-check API endpoint, and an
  UpdateCheck component in the settings About tab.
- Passive update check during startup.

### Fixed

- Coalesced update fetches under the lock, isolated tests, and persisted the
  channel marker.
- Kept the `Content-Type` check outside the Bearer CSRF bypass.

## [0.1.2] - 2026-09-26

### Fixed

- Generated `APP_SECRET` on install by dropping the env-schema import from the
  CLI path.
- Pinned the installed code to the verified release tag.

## [0.1.1] - 2026-09-25

### Fixed

- Refused HTTP and TLS downgrades when fetching the installer.
- Linked `.env` into the app root so `APP_SECRET` loads at runtime.
- Repaired the release workflow (Node floor, route typegen, pnpm version).

## [0.1.0] - 2026-09-25

### Added

- Initial release: autonomous cognitive system, resumable chat streams,
  projects, plugins/skills, web providers, and the `yggdrasil` installer CLI.

[Unreleased]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.10...HEAD
[0.7.10]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.9...v0.7.10
[0.7.9]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.8...v0.7.9
[0.7.8]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.7...v0.7.8
[0.7.7]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.6...v0.7.7
[0.7.6]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.5...v0.7.6
[0.7.5]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.5.0...v0.6.0
[0.4.1]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.3.25...v0.4.0
[0.2.18]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.2.17...v0.2.18
[0.2.5]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.9...v0.2.0
[0.1.9]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/anjasta-tarigan/yggdrasil/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/anjasta-tarigan/yggdrasil/releases/tag/v0.1.0
