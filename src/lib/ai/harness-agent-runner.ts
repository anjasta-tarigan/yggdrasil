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

import { isStepCount, type UIMessage } from "ai";
import type { HarnessAgentSkill } from "@ai-sdk/harness/agent";
import { createProjectHarnessAgent } from "./harness-agent";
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
  messages: UIMessage[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- HarnessAgent toolChoice is dynamic (string | object)
  toolChoice?: any;
  activeTools?: string[];
  toolOrder?: string[];
  abortSignal?: AbortSignal;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- telemetry options are provider-specific
  telemetry?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- include options are provider-specific
  include?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- runtime context is provider-specific
  runtimeContext?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- MCP tools have dynamic schemas
  extraTools?: Record<string, any>;
  /** Skills made available to the harness runtime (Phase 2). */
  skills?: HarnessAgentSkill[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Zod schema is dynamic
  callOptionsSchema?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- prepareCall signature is complex
  prepareCall?: any;
  /** HMAC secret for signing tool-approval requests (anti-forgery). */
  experimental_toolApprovalSecret?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onStart?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onStepStart?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onLanguageModelCallStart?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onLanguageModelCallEnd?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onToolExecutionStart?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onToolExecutionEnd?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onStepEnd?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onEnd?: (...args: any[]) => void | Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onError?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onAbort?: (...args: any[]) => void;
  /** Per-chunk stream processing (e.g. raw chunk logging). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lifecycle callback signatures vary
  onChunk?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- smoothStream options are dynamic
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stream parts are dynamic HarnessAgent parts
  stream: ReadableStream<any> | null;
  text: string;
  finishReason: string;
  stopReason: HarnessStopReason;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- step records are dynamic
  steps: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- usage metrics are provider-specific
  usage: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- response metadata is provider-specific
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
    experimental_toolApprovalSecret,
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
      tools,
      toolChoice,
      activeTools,
      toolOrder,
      abortSignal,
      telemetry,
      experimental_transform,
      streamRetries,
      stopWhen: isStepCount(HARNESS_MAX_STEPS),
      runtimeContext,
      experimental_toolApprovalSecret,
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- abort event shape is dynamic
      onAbort: (event: any) => {
        const reason: unknown = "reason" in event ? event.reason : undefined;
        syslog(
          "warn",
          "agent",
          `Harness run aborted: ${reason !== undefined ? String(reason) : "(no reason provided)"}`
        );
        onAbort?.(event);
      },
    } as any; // eslint-disable-line @typescript-eslint/no-explicit-any -- commonCallOptions contains dynamic HarnessAgent call options

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- stream parts are dynamic HarnessAgent parts
    let streamResult: ReadableStream<any> | null = null;
    let text = "";
    let finishReason = "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- step records are dynamic
    let steps: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- usage metrics are provider-specific
    let usage: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- response metadata is provider-specific
    let response: any;

    if (stream) {
      // Streaming path: do NOT await result.text/result.steps — that would
      // consume the stream. Return the raw stream so the route can pipe it
      // through toUIMessageStream. The stop reason is computed by the route
      // from the finish part.
      const result = await agent.stream({
        ...commonCallOptions,
        onEnd: async (event: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any -- event shape is dynamic
          syslog(
            "info",
            "agent",
            `Harness turn ended: steps=${event.steps.length} finishReason=${event.finishReason}`
          );
          await onEnd?.(event);
        },
      } as any); // eslint-disable-line @typescript-eslint/no-explicit-any -- stream/generate accepts dynamic options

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
      } as any); // eslint-disable-line @typescript-eslint/no-explicit-any -- stream/generate accepts dynamic options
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
