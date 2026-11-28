# Harness Adapter Adoption — Implementation Plan

Spec: `docs/superpowers/specs/2026-09-21-project-coding-harness-design.md` (spec §9.1 currently rejects `HarnessAgent`)
Research: `docs/research/RESEARCH-plugins-skills.md`
AI SDK docs: `node_modules/ai/docs/03-ai-sdk-harnesses/` (ai@7.0.97)

## Goal

Adopt the real AI SDK Harness agent system (`HarnessAgent` + a harness adapter + sandbox provider) as the engine for the Projects coding harness, replacing the current native `streamText`-based loop (`src/lib/ai/harness-loop.ts` + `createProjectHarnessTools`).

## Why now

The current Projects harness is a home-grown loop over AI SDK Core `streamText`/`generateText`. It works for the fallback path and has a durable `WorkflowAgent` stage behind `PROJECT_HARNESS_DURABLE`, but it duplicates capability the AI SDK now ships natively through `HarnessAgent` + adapters (`@ai-sdk/harness-claude-code`, `@ai-sdk/harness-codex`, `@ai-sdk/harness-cline`, …). Adopting it means:

- Battle-tested agent runtimes (Claude Code, Codex, Cline, OpenCode, …) instead of a hand-rolled tool loop.
- Built-in session lifecycle (`createSession`/`detach`/`stop`/`destroy`, `resumeFrom`, `suspendTurn`/`continueStream`).
- Skills (`{name, description, content, files[]}`) and `callOptionsSchema`/`prepareCall` for per-turn settings.
- `@ai-sdk/workflow-harness` for durable turns (`runHarnessAgentStep`/`runHarnessAgentTimeSlice`).
- Less custom loop code to maintain.

## The blocker that must be solved first: sandbox vs. local disk

Spec §9.1 rejected `HarnessAgent` because the Claude Code and Codex adapters require a **network sandbox** (`@ai-sdk/sandbox-vercel`), while Projects operate on **local disk directories**. That rejection still stands for Claude Code/Codex *unless* we sandbox the project directory.

However, the AI SDK docs (`02-harness-agent.mdx`, `05-harness-adapters.mdx`) distinguish adapter runtime locations:

| Adapter | Runtime location | Local-disk viable? |
|---|---|---|
| Claude Code | Sandbox bridge | ❌ needs `@ai-sdk/sandbox-vercel` |
| Codex | Sandbox bridge | ❌ needs `@ai-sdk/sandbox-vercel` |
| Cline | **Host process** | ✅ runs in-process, local filesystem |
| Cursor | Sandbox via ACP | ❌ |
| Deep Agents | Sandbox bridge | ❌ |
| fx | Sandbox via ACP | ❌ |
| GitHub Copilot | Sandbox via ACP | ❌ |
| Grok Build | Sandbox via ACP | ❌ |
| OpenCode | Sandbox bridge | ❌ |
| Pi | Host process | ✅ but not a coding harness |

**Decision: adopt `@ai-sdk/harness-cline` as the first adapter.** Cline is a coding harness (file read/write/edit, bash, search) that runs in the host process, so it can operate on the project's local directory without a network sandbox. Claude Code / Codex remain future options behind a sandbox.

> Honesty note: Cline has not been evaluated against yggdrasil's tool set, prompt engine, or approval policy yet. The plan below treats adoption as a phased experiment with explicit gates, not a committed swap.

## Scope

**In scope:**
- Install `@ai-sdk/harness`, `@ai-sdk/harness-cline`, `@ai-sdk/sandbox-vercel` (or `@ai-sdk/sandbox-just-bash` if Cline doesn't need a port), `@ai-sdk/workflow-harness`.
- `HarnessAgent` wired behind `src/app/api/projects/chat/route.ts` durable path (and optionally the fallback path).
- Project tools exposed as host-executed AI SDK `tool()`s (`bash`, `file_operations`, `manage_tasks`, `create_artifact`, `web_search`, `web_fetch`) via `HarnessAgent.tools`.
- Approval policy via `toolApproval` map + `experimental_toolApprovalSecret` (re-express `tool-policy.ts` semantics through `needsApproval`).
- Skills pattern (`{name, description, content, files[]}`) layered onto the existing skill surface.
- Context guard: keep `harness-context.ts` elision/wrap-up via `prepareStep` (the harness loop policy stays native; `HarnessAgent` does not replace it).
- Stop reasons: keep `harnessStopReason` + `formatHarnessRunEndLog` for client-visible stop attribution.

**Out of scope (for this plan):**
- Replacing the fallback (`streamText`) path on day one. The durable path is the adoption target; the fallback stays until exit criteria are met.
- Claude Code / Codex / OpenCode adapters (sandbox-blocked; future phases).
- Autonomous multi-task backlog (deferred; YAGNI).
- `@ai-sdk/tui` terminal UI (future).

## Phases

### Phase 0 — Spike: Cline on a local directory

1. `pnpm add @ai-sdk/harness @ai-sdk/harness-cline @ai-sdk/sandbox-vercel @ai-sdk/workflow-harness --filter yggdrasil`
2. Write a throwaway script (`tmp/harness-cline-spike.ts`) that:
   - Creates a `HarnessAgent` with `cline`, a `createVercelSandbox({ runtime: 'node24' })`, and a local workDir pointing at a scratch project directory.
   - Runs one turn: "read the directory and list the files".
   - Confirms Cline can read/write files in the host process without a network sandbox.
   - Confirms host-executed `tools` (bash, file_operations) work alongside Cline's built-ins.
   - Confirms `activeTools`/`inactiveTools` filtering works (mutually exclusive per docs).
3. Record: whether Cline needs a sandbox port, whether host tools execute, whether `activeTools`/`inactiveTools` throws when both set, and what built-in tool names Cline exposes.
4. If Cline fails the spike, fall back to evaluating `@ai-sdk/harness-pi` (host process, but not a coding harness — likely a dead end) or sandboxing the project dir for Claude Code.

### Phase 1 — Adapter + session layer

1. Create `src/lib/ai/harness-agent.ts`:
   - Build a `HarnessAgent` with `cline`, sandbox provider, `tools` (host-executed project tools), `activeTools` allowlist, `toolApproval` map, `skills`, `instructions`.
   - Expose `createHarnessSession(sessionId, resumeFrom?)` / `detachAndPersist(sessionId, session)` helpers mirroring the docs' `07-ui.mdx` session store.
2. Wire `HarnessAgent` into the durable route path behind `PROJECT_HARNESS_DURABLE=true`, replacing the `WorkflowAgent`+`DurableLanguageModel`+durable-steps composition **only where it adds value** (model resolution and tool execution move into the adapter). Keep `activeRunId` claim/release and `WORKFLOW_LOCAL_DATA_DIR=data/workflow`.
3. Re-express `tool-policy.ts` semantics through `needsApproval` on each host tool (spec §7.4 gate 1 — approval equivalence).
4. Wire `experimental_toolApprovalSecret` (HMAC anti-forgery) per docs §3.3 (≥32-byte secret, per-worker availability, key-rotation rules).
5. Keep `harness-context.ts` context guard via `prepareStep` — `HarnessAgent.prepareCall` may change model/instructions/skills/tools between turns; the guard stays native.
6. Keep `harnessStopReason` + `formatHarnessRunEndLog` for stop attribution.

### Phase 2 — Skills + per-turn settings

1. Define skills shape: `{ name, description, content, files[] }` (docs `04-skills.mdx`).
2. Add `callOptionsSchema` + `prepareCall` to the `HarnessAgent` so skills/instructions/tools can be swapped between completed turns (not mid-turn).
3. Layer skills onto the existing `chatTools` skill surface: skills are instruction bundles injected via `prepareCall`, not a replacement for `chatTools`.
4. Tests: skill swap between turns, `activeTools`/`inactiveTools` mutual exclusion, `prepareCall` not called mid-turn.

### Phase 3 — Durable turns via `@ai-sdk/workflow-harness`

1. Replace the ad-hoc durable composition (`project-harness-workflow.ts` + `durable-model.ts` + per-tool steps) with `@ai-sdk/workflow-harness`:
   - `runHarnessAgentStep` for semantic agent steps (`stopWhen: isStepCount(1)`).
   - `runHarnessAgentTimeSlice` for time slices (750s default budget).
   - `createHarnessWorkflowState` / `finalizeHarnessWorkflow`.
2. Persist `resumeFrom` state per `sessionId` (docs `06-workflow-utilities.mdx` "Resume Persistence").
3. Delete `DurableLanguageModel`, `durable-model-step.ts`, `project-harness-steps.ts`, `project-harness-mcp.ts`, `project-harness-finalize.ts` — replaced by the workflow-harness package.
4. Keep `activeRunId` claim/release in the route; the workflow no longer owns the model serialization problem (the adapter handles it).

### Phase 4 — UI + rendering

1. `projects-view.tsx`: render harness stream parts (`text`, `reasoning`, `tool-*`, `dynamic-tool` for `fileChange`/`compaction`) per docs `07-ui.mdx` "Rendering Harness Parts".
2. Client `useChat<HarnessMessage>()` with `InferUITools<typeof agent.tools>` for type-safe tool parts.
3. Stop button: cancel via `streamRegistry.cancelStream` / `getRun(runId).cancel()` (stop at step boundary, per spec §5.4 — no `req.signal` abort).

### Phase 5 — Verification & exit criteria

Exit criteria for removing the `PROJECT_HARNESS_DURABLE` flag (spec §7.2):
- ≥ 20 consecutive successful durable runs over ≥ 7 days with zero resume failures.
- `evals/harness/` suite green.
- No 409/reconciliation anomalies.
- Acceptance criteria (spec §6.1):
  1. "build a landing page" completes in one run — no unexplained mid-task stop.
  2. Every run ends with a recorded reason (natural / cap / context wrap-up / total timeout).
  3. Refreshing mid-run reconnects the stream with no duplicated output.
  4. Restarting mid-run resumes with a consistent transcript.
  5. Task list persists across a resume.
  6. No tool side effect is applied twice across a resume.
  7. Transcript is saved even with no client attached.

## What stays native (does NOT move to HarnessAgent)

| Component | Reason |
|---|---|
| `src/lib/ai/harness-context.ts` | In-run elision/wrap-up guard; `HarnessAgent` has no equivalent. |
| `src/lib/ai/tool-policy.ts` | Semantics re-expressed through `needsApproval`, but the rule engine stays. |
| `src/lib/ai/harness-loop.ts` | `isTimeoutError`/`classifyTimeoutError`/`timeoutAbortToErrorPart`/`formatTimeoutForClient` — Core timeout handling the harness docs don't cover. Kept for any fallback-path use. |
| `src/lib/ai/stream-registry.ts` | Stream resumption for the fallback path; durable path uses Workflow instead. |
| `src/app/api/chat/route.ts` | Main chat route — out of scope (spec §2.2: regular chat behaviour untouched). |

## Approval policy: "never ask the user"

The user's policy change (ask → never ask) maps onto `evaluateToolApproval` in `tool-policy.ts` and the two predicates in `project-harness-approval.ts` (`bashToolNeedsApproval`, `fileOperationsNeedsApproval`). To make Projects "never ask":

- `evaluateToolApproval` must never return `"user-approval"` for project-harness tools (bash, file_operations), OR
- `bashToolNeedsApproval` / `fileOperationsNeedsApproval` must always return `false`.

This is a **policy decision**, not an architecture decision. The Harness adoption supports either: `toolApproval: { bash: 'approved', file_operations: 'approved' }` when never-ask, or `user-approval` when ask. The plan does not hardcode either; it wires the `toolApproval` map so the policy can be flipped by configuration.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Cline host-process doesn't expose local filesystem access as expected | Phase 0 spike confirms before any wiring. |
| Cline's built-in tool names don't match canonical names (`bash`, `file_operations`, …) | Use `activeTools`/`inactiveTools` to expose only compatible tools; host tools via `HarnessAgent.tools` for the rest. |
| `@ai-sdk/harness` packages are experimental (breaking changes expected) | Pin exact versions; keep the native fallback path until exit criteria met. |
| Version dedupe: app may resolve `ai@7.0.77` while `@ai-sdk/workflow` resolves `ai@7.0.97` | Bump app `ai` to `^7.0.97` / `pnpm.overrides`; remove casts in `durable-agents.ts` (spec §7.4 gate 2). |
| `toolsContext` not reaching tool `execute` at runtime | Verify in Phase 1 with a real provider (spec §7.4 gate 9). |
| MCP tools blocked on durable path (EventTarget missing in Workflow VM) | `project-harness-mcp.ts` is already BLOCKED; MCP discovery deferred to a discovery step (spec §3.8) — not part of this phase. |
| `prepareStep` non-determinism diverging on replay | Audit + replay test (spec §7.4 gate 6). `createHarnessPrepareStep` is already pure. |

## Conventions

- Follow existing module style: pure shared config modules, server managers, sanitized API routes, in-shell views.
- Tests colocated in `__tests__` dirs; vitest single-runner rule; no empty catches; bounded inputs at every boundary.
- No commits to main by the agent — leave changes in the working tree for review (Git invariant).
- Follow Conventional Commits for any commits.
- Update `CHANGELOG.md` under `[Unreleased]` for user-visible changes.

## Open questions (to resolve in Phase 0)

1. Does `@ai-sdk/harness-cline` actually run in-process with local filesystem access, or does it still need a sandbox port?
2. What built-in tool names does Cline expose (`read`/`write`/`edit`/`bash`/…), and do they collide with canonical project tool names?
3. Does `@ai-sdk/sandbox-vercel` add value for Cline, or is `@ai-sdk/sandbox-just-bash` sufficient / none needed?
4. Does Cline respect `activeTools`/`inactiveTools`, or does it enforce its own tool allowlist?
5. What model does Cline use by default, and can `prepareCall` override it per turn?

## Files to create / modify

**Create:**
- `src/lib/ai/harness-agent.ts` — `HarnessAgent` factory + session helpers.
- `src/lib/ai/harness-skills.ts` (optional) — skills catalog + `prepareCall` wiring.
- `tmp/harness-cline-spike.ts` — Phase 0 throwaway script.

**Modify:**
- `src/app/api/projects/chat/route.ts` — wire `HarnessAgent` behind `PROJECT_HARNESS_DURABLE`.
- `src/lib/ai/tool-policy.ts` — ensure `evaluateToolApproval` can express "never ask".
- `src/lib/project-harness-approval.ts` — `bashToolNeedsApproval` / `fileOperationsNeedsApproval` honor the never-ask config.
- `package.json` — add harness/sandbox/workflow-harness deps.
- `CHANGELOG.md` — `[Unreleased]` entry.

**Delete (Phase 3, after workflow-harness adoption):**
- `src/lib/ai/durable-model.ts`, `durable-model-step.ts`
- `src/workflows/project-harness-steps.ts`, `project-harness-mcp.ts`, `project-harness-finalize.ts`
- `src/workflows/project-harness-workflow.ts` (replaced by `@ai-sdk/workflow-harness` runners)

---

**Next step:** Run Phase 0 spike. Confirm `@ai-sdk/harness-cline` works on a local directory before committing to any wiring. No code has been changed yet — this plan is read-only until you approve proceeding.