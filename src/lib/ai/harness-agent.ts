// src/lib/ai/harness-agent.ts
/**
 * Project Harness agent built on AI SDK `HarnessAgent` + `@ai-sdk/harness-cline`.
 *
 * This replaces the home-grown `streamText` loop (`src/lib/ai/harness-loop.ts`)
 * for the durable Projects path. The agent owns the model call, tool loop,
 * session lifecycle, and stop conditions; this module only wires yggdrasil's
 * project tools, approval policy, and sandbox session into the harness.
 *
 * Cline runs in-process (`@cline/agents`), so it operates on local disk
 * directories without a network sandbox. A `just-bash` sandbox session is
 * still required by `HarnessAgent.createSession()` — it provides the working
 * directory and file isolation for each session.
 *
 * Model authentication (providerId + apiKey) comes from the provider registry
 * and is passed to `createCline()`. The `model` setting on `HarnessAgent`
 * selects which model Cline uses.
 *
 * The "never ask for user approval" policy is expressed through the
 * `toolApproval` map: project tools are `approved` (never `user-approval`).
 * Flip individual entries to `user-approval` to re-enable confirmation prompts.
 */

import { HarnessAgent } from "@ai-sdk/harness/agent";
import type {
  HarnessAgentSession,
  HarnessAgentResumeSessionState,
  HarnessAgentSkill,
} from "@ai-sdk/harness/agent";
import { createCline } from "@ai-sdk/harness-cline";
import { createJustBashNetworkSandboxSession } from "@ai-sdk/sandbox-just-bash";
import { createProjectHarnessTools } from "@/lib/project-harness-tools";
import { evaluateToolApproval } from "@/lib/ai/tool-policy";
import { resolveApprovalSecret } from "@/lib/ai/approval-secret";
import { harnessToolOutputChars } from "@/lib/ai/harness-context";
import { z } from "zod";

/**
 * Options for {@link createProjectHarnessAgent}. All values are resolved
 * per-request in the route (model from registry, budgetTokens from the
 * context pipeline, trusted from project settings).
 */
export interface ProjectHarnessAgentOptions {
  projectDirectory: string;
  canonicalRoot: string;
  trusted: boolean;
  modelId: string;
  providerId: string;
  apiKey?: string;
  baseUrl: string;
  isOllama?: boolean;
  isGguf?: boolean;
  /** Window-aware token budget for this turn. */
  budgetTokens: number;
  /** System prompt injected as agent instructions. */
  systemPrompt: string;
  /** Optional resume state to continue a previous turn. */
  resumeFrom?: HarnessAgentResumeSessionState;
  /** MCP tools merged into the agent's tool surface (host-executed). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic tool surface
  extraTools?: Record<string, any>;
  /** Skills made available to the harness runtime (Phase 2). */
  skills?: HarnessAgentSkill[];
  /** Zod schema for validating per-call options (callOptionsSchema pattern). */
  callOptionsSchema?: z.ZodTypeAny;
  /** Derives per-turn settings (model, skills, instructions, tools) between completed turns. */
  prepareCall?: (
    options: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic call options
      options: any;
      model?: string;
      skills?: HarnessAgentSkill[];
      instructions?: string;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic tool surface
      tools?: Record<string, any>;
    }
  ) => {
    model?: string;
    skills?: HarnessAgentSkill[];
    instructions?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic tool surface
    tools?: Record<string, any>;
  };
}

/**
 * Result of {@link createProjectHarnessAgent}: the agent, its host tools,
 * and a session factory that creates just-bash sandbox sessions bound to
 * the project dir.
 */
export interface ProjectHarnessAgent {
  agent: HarnessAgent;
  /** All host-executed tools (project tools + MCP extra tools). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic tool surface
  tools: Record<string, any>;
  /** Create a harness session with a just-bash sandbox session bound to `projectDirectory`. */
  createSession: (sessionId: string) => Promise<HarnessAgentSession>;
}

/**
 * Build a `HarnessAgent` backed by Cline (`@ai-sdk/harness-cline`) running
 * in-process via `@ai-sdk/sandbox-just-bash`.
 *
 * Host-executed project tools (`bash`, `file_operations`, `manage_tasks`,
 * `create_artifact`, `web_search`, `web_fetch`) are passed via `tools` and
 * run on the host when Cline calls them. Cline's own built-ins
 * (`read`, `write`, `edit`, `bash`, `glob`, `grep`, `ls`, `askUserQuestions`,
 * `skills`) are merged automatically.
 *
 * The `toolApproval` map implements the approval policy:
 * - `approved`: tool runs without prompting (used for "never ask" mode)
 * - `user-approval`: turn pauses for user confirmation
 * - `denied`: tool returns an execution-denied result immediately
 *
 * `experimental_toolApprovalSecret` HMAC-signs approval requests so the
 * server can verify that client-replayed approval responses were issued by
 * this server (anti-forgery).
 */
export function createProjectHarnessAgent(
  options: ProjectHarnessAgentOptions
): ProjectHarnessAgent {
  const {
    projectDirectory,
    canonicalRoot,
    trusted,
    modelId,
    providerId,
    apiKey,
    baseUrl,
    isOllama,
    isGguf,
    budgetTokens,
    systemPrompt,
    extraTools,
    skills = [],
    callOptionsSchema,
    prepareCall,
  } = options;

  // ── Cline adapter (in-process; no bridge port or Vercel OIDC needed) ────
  const cline = createCline({
    providerId,
    apiKey,
    baseUrl: isOllama || isGguf ? `${baseUrl.replace(/\/$/, "")}/v1` : baseUrl,
  });

  // ── Project tools (host-executed) ──────────────────────────────────────
  // `maxOutputChars` is a thunk called at tool-execution time, after
  // `budgetTokens` is in scope. It closes over `budgetTokens` from this
  // call's options, so each turn gets the right cap.
  const projectTools = createProjectHarnessTools({
    projectDirectory,
    canonicalRoot,
    trusted,
    timeoutMs: 240_000,
    maxOutputChars: () => Math.min(30_000, harnessToolOutputChars(budgetTokens)),
  }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any -- dynamic tool surface

  // Merge MCP extra tools into the tool surface.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic tool surface
  const tools: Record<string, any> = { ...projectTools };
  if (extraTools) {
    for (const [name, tool] of Object.entries(extraTools)) {
      if (!(name in tools)) {
        tools[name] = tool;
      }
    }
  }

  // ── Tool approval map: "never ask" by default ─────────────────────────
  // `approved` means the tool runs without user confirmation. To re-enable
  // prompts for specific tools, change their entry to `user-approval`.
  const toolApproval: Record<string, "not-applicable" | "approved" | "denied" | "user-approval"> = {
    bash: trusted ? "approved" : "denied",
    file_operations: trusted ? "approved" : "denied",
    manage_tasks: "approved",
    create_artifact: "approved",
    web_search: "approved",
    web_fetch: "approved",
  };

  // Approve any extra (MCP) tools by default ("never ask" policy).
  if (extraTools) {
    for (const name of Object.keys(extraTools)) {
      if (!(name in toolApproval)) {
        toolApproval[name] = "approved";
      }
    }
  }

  // ── HarnessAgent ──────────────────────────────────────────────────────
  const agent = new HarnessAgent({
    harness: cline,
    model: modelId,
    instructions: systemPrompt,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic tool surface
    tools: tools as any,
    activeTools: Object.keys(tools),
    toolApproval,
    permissionMode: trusted ? "allow-all" : "allow-reads",
    skills,
    callOptionsSchema: callOptionsSchema as any, // eslint-disable-line @typescript-eslint/no-explicit-any -- dynamic schema
    prepareCall: prepareCall as any, // eslint-disable-line @typescript-eslint/no-explicit-any -- dynamic signature
  });

  /**
   * Create a harness session backed by a just-bash sandbox session whose
   * working directory is the project directory. Each session gets its own
   * sandbox, so concurrent sessions for different projects are isolated.
   */
  async function createSession(sessionId: string): Promise<HarnessAgentSession> {
    const sandboxSession = await createJustBashNetworkSandboxSession({
      cwd: projectDirectory,
    });
    return agent.createSession({
      sessionId,
      sandboxSession,
    });
  }

  return { agent, tools, createSession };
}

/**
 * Evaluate whether a tool call requires user approval, using yggdrasil's
 * shared policy engine. Returns `"user-approval"` or `undefined` (approved).
 *
 * Used by the durable workflow's tool `needsApproval` predicates so the
 * durable path cannot drift from the fallback route.
 */
export async function projectToolNeedsApproval(
  toolName: string,
  input: unknown
): Promise<boolean> {
  const verdict = await evaluateToolApproval(toolName, input);
  return verdict === "user-approval";
}

/**
 * Resolve the HMAC secret for signing tool-approval requests.
 * Centralized here so the agent factory and the route share the same value.
 */
export async function resolveHarnessApprovalSecret(): Promise<string> {
  return resolveApprovalSecret();
}

/**
 * Converts stored yggdrasil skill data to `HarnessAgentSkill[]` for passing
 * to `HarnessAgent`. Each skill's SKILL.md body becomes `content`, and
 * bundled files become `files`.
 *
 * Skills are expected to already be parsed (frontmatter + files) by the
 * skills store. The `name` from frontmatter is used as the skill identifier;
 * if absent, the skill's DB name is used.
 */
export function skillsToHarnessSkills(
  skills: Array<{
    name: string;
    description?: string;
    content: string;
    files?: Array<{ path: string; content: string }>;
  }>
): HarnessAgentSkill[] {
  return skills.map((s) => ({
    name: s.name,
    description: s.description ?? "",
    content: s.content,
    files: s.files,
  }));
}
