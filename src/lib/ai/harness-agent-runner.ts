// src/lib/ai/harness-agent-runner.ts
/**
 * Runs a Projects harness turn via `HarnessAgent` + Cline.
 *
 * Integration layer between `/api/projects/chat/route.ts` and
 * `src/lib/ai/harness-agent.ts`. Encapsulates session creation, the
 * harness turn, and session teardown so the route stays thin.
 *
 * The fallback (non-durable) path uses this instead of `createHarnessLoop()`
 * / `executeHarnessGenerate()`. The durable path (`PROJECT_HARNESS_DURABLE`)
 * continues to use `projectHarnessWorkflow` until Phase 3 replaces it with
 * `@ai-sdk/workflow-harness`.
 */

import { HarnessAgent } from "@ai-sdk/harness/agent";
import type { HarnessAgentSession } from "@ai-sdk/harness/agent";
import { isStepCount } from "ai";
import { createProjectHarnessAgent, type ProjectHarnessAgentOptions } from "./harness-agent";
import { HARNESS_MAX_STEPS } from "./harness-policy";
import { harnessStopReason } from "./harness-policy";
import type { HarnessStopReason } from "./harness-policy";
import { syslog } from "@/lib/observability/log-store";
import { formatErrorDetail } from "@/lib/ai/errors";

/**
 * Inputs for {@link runHarnessAgentTurn}. Mirrors the route's per-request
 * resolution: model, tools, budget, session.
 */
export interface HarnessAgentTurnInput {
  sessionId: string;
  projectDirectory: string;
  canonicalRoot: string;
  trusted: boolean;
  modelId: string;
  providerId: string;
  apiKey?: string;
  baseUrl: string;
  isOllama?: boolean;
  isGguf?: boolean;
  budgetTokens: number;
  systemPrompt: string;
  messages: any[]; // UIMessage[] converted to model messages
  toolChoice?: any;
  activeTools?: string[];
  toolOrder?: string[];
  abortSignal?: AbortSignal;
  telemetry?: any;
  include?: any;
  runtimeContext: any;
  /** MCP tools merged into the agent's tool surface (host-executed). */
  extraTools?: Record<string, any>;
  /** Skills made available to the harness runtime (Phase 2). */
  skills?: any[];
  /** Zod schema for per-call options (callOptionsSchema pattern). */
  callOptionsSchema?: any;
  /** Derives per-turn settings between completed turns. */
  prepareCall?: any;
  /** Per-call lifecycle callbacks, forwarded to HarnessAgent.stream()/generate(). */
  onStart?: (...args: any[]) => void;
  onStepStart?: (...args: any[]) => void;
  onLanguageModelCallStart?: (...args: any[]) => void;
  onLanguageModelCallEnd?: (...args: any[]) => void;
  onToolExecutionStart?: (...args: any[]) => void;
  onToolExecutionEnd?: (...args: any[]) => void;
  onStepEnd?: (...args: any[]) => void;
  onEnd?: (...args: any[]) => void | Promise<void>;
  onError?: (...args: any[]) => void;
  onAbort?: (...args: any[]) => void;
  /** Per-chunk stream processing (e.g. raw chunk logging). */
  onChunk?: (...args: any[]) => void;
  /** Stream transform (e.g. smoothStream). */
  experimental_transform?: any;
  /** Max retries for transient provider errors. */
  streamRetries?: number;
  /** When false, uses `agent.generate()` (non-streaming) instead of `agent.stream()`. */
  stream?: boolean;
}

/**
 * Result of {@link runHarnessAgentTurn}.
 */
export interface HarnessAgentTurnResult {
  /** The ReadableStream of stream parts, present only when `stream: true`. */
  stream: ReadableStream<any> | null;
  text: string;
  finishReason: string;
  stopReason: HarnessStopReason;
  steps: any[];
  usage: any;
  response: any;
}

/**
 * Run one harness turn via `HarnessAgent`.
 *
 * Creates a `HarnessAgent` backed by Cline, a just-bash sandbox session
 * bound to the project directory, runs the turn, then detaches and returns.
 * The caller persists the session's resume state and clears `activeRunId`.
 */
export async function runHarnessAgentTurn(
  input: HarnessAgentTurnInput
): Promise<HarnessAgentTurnResult> {
  const {
    sessionId,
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
    messages,
    toolChoice,
    activeTools,
    toolOrder,
    abortSignal,
    telemetry,
    runtimeContext,
    extraTools,
    skills,
    callOptionsSchema,
    prepareCall,
    onStart,
    onStepStart,
    onLanguageModelCallStart,
    onLanguageModelCallEnd,
    onToolExecutionStart,
    onToolExecutionEnd,
    onStepEnd,
    onEnd,
    onError,
    onAbort,
    experimental_transform,
    streamRetries = 2,
    stream = true,
  } = input;

  // ── Build the HarnessAgent ────────────────────────────────────────────
  const { agent, createSession, tools } = createProjectHarnessAgent({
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
    skills,
    callOptionsSchema,
    prepareCall,
  });

  // ── Create a session with a just-bash sandbox bound to the project dir ─
  const session = await createSession(sessionId);

  try {
    // ── Run the turn ────────────────────────────────────────────────────
    const commonCallOptions = {
      session,
      messages,
      abortSignal,
      telemetry,
      experimental_transform,
      streamRetries,
      stopWhen: isStepCount(HARNESS_MAX_STEPS),
      runtimeContext,
      onStart,
      onStepStart,
      onLanguageModelCallStart,
      onLanguageModelCallEnd,
      onToolExecutionStart,
      onToolExecutionEnd,
      onStepEnd,
      onError: ({ error }: { error: unknown }) => {
        syslog("error", "agent", formatErrorDetail(error));
        onError?.({ error });
      },
      onAbort: (event: any) => {
        const reason: unknown = "reason" in event ? event.reason : undefined;
        syslog(
          "warn",
          "agent",
          `Harness run aborted: ${reason !== undefined ? String(reason) : "(no reason provided)"}`
        );
        onAbort?.(event);
      },
    } as any;

    let streamResult: ReadableStream<any> | null = null;
    let text = "";
    let finishReason = "";
    let steps: any[] = [];
    let usage: any;
    let response: any;

    if (stream) {
      // Streaming path: do NOT await result.text/result.steps — that would
      // consume the stream. Return the raw stream so the route can pipe it
      // through toUIMessageStream. The stop reason is computed by the route
      // from the finish part.
      const result = await agent.stream({
        ...commonCallOptions,
        onEnd: async (event: any) => {
          syslog(
            "info",
            "agent",
            `Harness turn ended: steps=${event.steps.length} finishReason=${event.finishReason}`
          );
          await onEnd?.(event);
        },
      } as any);

      streamResult = result.stream;
      text = "";
      finishReason = "";
      steps = [];
      usage = result.usage;
      response = result.response;
    } else {
      // Non-streaming path: await everything.
      const result = await agent.generate({
        ...commonCallOptions,
      } as any);
      text = result.text ?? "";
      finishReason = String(await result.finishReason);
      steps = result.steps;
      usage = result.usage;
      response = result.response;
    }

    const stopReason = harnessStopReason({
      steps: steps.length,
      finishReason: String(finishReason),
      contextWrapUp: false,
    });

    return {
      stream: streamResult,
      text: text ?? "",
      finishReason: String(finishReason),
      stopReason,
      steps,
      usage,
      response,
    };
  } finally {
    // ── Detach the session (parks the runtime, keeps sandbox warm) ─────
    try {
      await session.detach();
    } catch (err) {
      syslog(
        "warn",
        "agent",
        `Failed to detach harness session: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}
