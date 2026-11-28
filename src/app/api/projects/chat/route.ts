import { NextResponse } from "next/server";
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  generateId,
  InvalidToolInputError,
  NoSuchToolError,
  smoothStream,
  toUIMessageStream,
  type ToolSet,
  type UIMessage,
} from "ai";
import type { TextStreamPart } from "ai";
import { start, getRun } from "workflow/api";
import { createModelCallToUIChunkTransform } from "@ai-sdk/workflow";
import {
  createHarnessLoop,
  createHarnessPrepareStep,
  createHarnessStopConditions,
  formatHarnessRunEndLog,
  formatTimeoutForClient,
  harnessStopReason,
  timeoutAbortToErrorPart,
  HARNESS_BASH_TIMEOUT_MS,
  HARNESS_TIMEOUT,
} from "@/lib/ai/harness-loop";
import {
  harnessHistoryBudget,
  harnessToolOutputChars,
} from "@/lib/ai/harness-context";
import { validateProjectApiRequest } from "../guard";
import {
  getProject,
  getProjectSession,
  saveProjectSession,
  claimProjectSessionStream,
  releaseProjectSessionStream,
  claimProjectRun,
  releaseProjectRun,
  replaceProjectRunId,
  resolveCanonicalProjectPath,
} from "@/lib/project-service";
import {
  streamRegistry,
  publishStream,
} from "@/lib/ai/stream-registry";
import { createProjectHarnessTools } from "@/lib/project-harness-tools";
import { runHarnessAgentTurn } from "@/lib/ai/harness-agent-runner";
import { createProjectHarnessAgent } from "@/lib/ai/harness-agent";
import { registerAgent, unregisterAgent } from "@/lib/ai/harness-agent-registry";
import { listSkills, getSkillBody } from "@/lib/skills/store";
import { projectHarnessWorkflow } from "@/workflows/project-harness-workflow-harness";
import { collectMcpTools } from "@/lib/ai/mcp/manager";
import { synthesizeProjectSystemPrompt } from "@/lib/ai/project-prompt";
import {
  chatModelForEntry,
  getDefaultModelEntry,
} from "@/lib/ai/provider";
import {
  loadRegistry,
  resolveApiKey,
  ProviderConfigError,
} from "@/lib/ai/provider-config/store";
import type { ModelEntry } from "@/lib/ai/provider-config/schema";
import { decodeModelRef } from "@/lib/settings.client";
import { getHarnessSettings } from "@/lib/settings";
import { getSettingDb } from "@/lib/settings-service";
import { formatErrorDetail } from "@/lib/ai/errors";
import { processIncomingMessageAttachments } from "@/lib/ai/attachments.server";
import {
  compactAndPruneMessages,
  calculateContextTokenBudget,
  estimateTokens,
  estimateMessageTokens,
  getTokenRatio,
  recordTokenRatio,
} from "@/lib/ai/context-budget";
import { inferKnownModelCapabilities } from "@/lib/ai/model-heuristics";
import {
  calculateReasoningOutputBudget,
  classifyTaskReasoningEffort,
  reconcileThinkingBudget,
  resolveRequestedEffort,
  type ReasoningEffortTier,
} from "@/lib/ai/reasoning";
import { extractLearnedRulesAndPreferences } from "@/lib/ai/prompt";
import { evaluateToolApproval } from "@/lib/ai/tool-policy";
import { resolveApprovalSecret } from "@/lib/ai/approval-secret";
import { repairToolCallInput } from "@/lib/ai/tool-repair";
import { repairToolCallByName } from "@/lib/ai/tool-name-repair";
import { buildRuntimeContext } from "@/lib/ai/runtime-context";
import { secureFetch } from "@/lib/security/ssrf";
import { chatActiveTracker } from "@/lib/queue/tracker";
import { syslog, recordAgentMetric } from "@/lib/observability/log-store";
import { getRollingSummary, updateRollingSummary, formatSummaryForInjection } from "@/lib/memory/rolling-summary";
import { detectAndMarkTopicShift } from "@/lib/memory/topic-handoff";

export const dynamic = "force-dynamic";

function clearActiveSessionStream(sessionId: string, activeStreamId: string) {
  try {
    releaseProjectSessionStream(sessionId, activeStreamId);
  } catch (err) {
    console.warn("[projects/chat] Failed to clear active session stream:", err);
  }
}

export async function POST(req: Request) {
  const guardResponse = validateProjectApiRequest(req, { requireJsonBody: true });
  if (guardResponse) return guardResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch (err) {
    console.debug(`[route] Error: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const {
    projectId,
    sessionId,
    messages,
    model,
    effort,
  } = body as Record<string, unknown>;

  if (typeof projectId !== "string" || !projectId.trim()) {
    return NextResponse.json(
      { error: "projectId is required" },
      { status: 400 }
    );
  }

  if (typeof sessionId !== "string" || !sessionId.trim()) {
    return NextResponse.json(
      { error: "sessionId is required" },
      { status: 400 }
    );
  }

  const project = await getProject(projectId);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const session = await getProjectSession(sessionId);
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  if (session.projectId !== projectId) {
    return NextResponse.json(
      { error: "Session does not belong to project" },
      { status: 400 }
    );
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await resolveCanonicalProjectPath(project.directoryPath);
  } catch (err) {
    console.debug(`[route] Error: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json(
      { error: "Project directory no longer exists on disk" },
      { status: 404 }
    );
  }

  // Check for in-flight stream (cheap client-side guard; the authoritative
  // check is the atomic claimProjectSessionStream below which closes the
  // TOCTOU window between read and save).
  if (session.activeStreamId && streamRegistry.has(session.activeStreamId)) {
    // Logged because this return happens before any other instrumentation, so
    // without it a 409 leaves no server-side trace at all — which is why the
    // tab-return bug had to be diagnosed from source rather than from logs.
    syslog(
      "warn",
      "agent",
      `Rejected project send: session ${sessionId} already has a live stream (${session.activeStreamId})`
    );
    return NextResponse.json(
      { error: "Session stream is already in progress" },
      { status: 409 }
    );
  }

  let resolvedModelId: string;
  let resolvedModelEntry: ModelEntry | undefined;
  let resolvedProviderId: string | undefined;
  let resolvedBaseUrl = "";
  let resolvedApiKey: string | undefined;
  let resolvedIsOllama = false;
  let resolvedIsGguf = false;
  let resolved: Awaited<ReturnType<typeof chatModelForEntry>>;

  try {
    if (typeof model === "string" && model.trim()) {
      const { modelId, providerId } = decodeModelRef(model);
      const doc = await loadRegistry();
      const provider = doc.providers.find((p) => p.id === providerId);
      if (!provider) {
        return NextResponse.json(
          { error: `Provider "${providerId}" not found` },
          { status: 400 }
        );
      }
      const foundModel = provider.models.find((m) => m.modelId === modelId);
      if (!modelId || !foundModel) {
        return NextResponse.json(
          { error: `Model "${modelId ?? model}" not found in provider "${provider.name}"` },
          { status: 400 }
        );
      }
      // Spec §9: Project-harness chat explicitly rejects web-session providers.
      // They require a verified browser session which the project harness cannot
      // provide.
      if (provider.kind === "web-session") {
        return NextResponse.json(
          { error: "Web-session providers are not available in project chat." },
          { status: 400 }
        );
      }
      resolvedModelId = modelId;
      resolvedModelEntry = foundModel;
      resolvedProviderId = provider.id;
      resolvedBaseUrl = provider.baseUrl ?? "";
      resolvedApiKey =
        provider.kind === "ollama" || provider.kind === "gguf-model"
          ? undefined
          : await resolveApiKey(provider);
      resolvedIsOllama = provider.kind === "ollama";
      resolvedIsGguf = provider.kind === "gguf-model";
      if (
        provider.kind !== "ollama" &&
        provider.kind !== "gguf-model" &&
        provider.apiKeyEnv &&
        !resolvedApiKey
      ) {
        return NextResponse.json(
          { error: `API key not set for ${provider.name} (${provider.apiKeyEnv})` },
          { status: 400 }
        );
      }
      resolved = await chatModelForEntry(modelId, provider, resolvedApiKey);
    } else {
      const def = await getDefaultModelEntry();
      if (!def) {
        return NextResponse.json(
          { error: "No default model configured — add a provider and model in Settings → Providers." },
          { status: 400 }
        );
      }
      resolvedModelId = def.model.modelId;
      resolvedModelEntry = def.model;
      resolvedProviderId = def.provider.id;
      resolvedBaseUrl = def.provider.baseUrl ?? "";
      resolvedApiKey =
        def.provider.kind === "ollama" || def.provider.kind === "gguf-model"
          ? undefined
          : await resolveApiKey(def.provider);
      resolvedIsOllama = def.provider.kind === "ollama";
      resolvedIsGguf = def.provider.kind === "gguf-model";
      if (
        def.provider.kind !== "ollama" &&
        def.provider.kind !== "gguf-model" &&
        def.provider.apiKeyEnv &&
        !resolvedApiKey
      ) {
        return NextResponse.json(
          { error: `API key not set for ${def.provider.name} (${def.provider.apiKeyEnv})` },
          { status: 400 }
        );
      }
      resolved = await chatModelForEntry(def.model.modelId, def.provider, resolvedApiKey);
    }
  } catch (err) {
    if (err instanceof ProviderConfigError) {
      return NextResponse.json(
        { error: `Provider registry unavailable: ${err.message}` },
        { status: 500 }
      );
    }
    throw err;
  }

  // The harness is a tool-calling loop: without tool calling the model can
  // only chat, which is exactly the failure mode this route exists to avoid.
  // The registry exposes supportsToolCalls per model; only an explicit
  // `false` blocks the request (null = unknown, so we let it through).
  if (resolvedModelEntry?.capabilities?.supportsToolCalls === false) {
    return NextResponse.json(
      {
        error: `Model "${resolvedModelId}" does not support tool calling, which the project harness requires. Choose a tool-capable model in Settings → Providers.`,
      },
      { status: 400 }
    );
  }

  // When auto-trust is enabled, the harness runs in trusted mode regardless
  // of the project's individual trust status. Destructive operations are still
  // gated by the tool-approval policy (evaluateToolApproval) for QnA safety.
  const autoTrust = getSettingDb("harness_auto_trust") === true;
  const effectiveTrusted = project.trusted || autoTrust;

  const projectTools = createProjectHarnessTools({
    projectDirectory: project.directoryPath,
    canonicalRoot,
    trusted: effectiveTrusted,
    timeoutMs: HARNESS_BASH_TIMEOUT_MS,
    // Window-aware tool output caps. The thunk is called at tool-execution
    // time, after `budgetTokens` below is initialized: the tools are built
    // first because `combinedTools` feeds the `effort: "auto"` classification
    // that feeds the budget. `budgetTokens` is a `const` in this function
    // scope, so the closure can only observe it once assigned (no TDZ read
    // happens before initialization).
    maxOutputChars: () => harnessToolOutputChars(budgetTokens),
  });

  const mcp = await collectMcpTools().catch((err) => {
    console.warn("[projects/chat] MCP tool collection failed:", err);
    return undefined;
  });

  const combinedTools: ToolSet = {
    ...projectTools,
    ...(mcp
      ? Object.fromEntries(
          Object.entries(mcp.tools).filter(([name]) => !(name in projectTools))
        )
      : {}),
  } as unknown as ToolSet;

  const rawMessages = Array.isArray(messages) ? (messages as UIMessage[]) : [];
  const processedMessages = await processIncomingMessageAttachments(rawMessages);

  const inferredCaps = inferKnownModelCapabilities(resolvedModelId);
  const effectiveContextWindow =
    resolvedModelEntry?.capabilities?.contextWindow ??
    inferredCaps?.contextWindow ??
    null;
  const effectiveMaxOutput =
    resolvedModelEntry?.capabilities?.maxOutputTokens ??
    inferredCaps?.maxOutputTokens ??
    null;

  // Compute lastUserMessage before the budget pipeline so it is available
  // for topic-shift detection and rolling-summary update in onEnd.
  const lastUserMessage =
    rawMessages
      .findLast((m) => m.role === "user")
      ?.parts?.filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("\n") ?? "";

  // Topic handoff: detect if the user message shifts to a new topic
  // relative to recent conversation. When it does, a semantic boundary
  // marker is written so compaction/reflection start a fresh summary
  // instead of carrying old-topic context forward.
  if (lastUserMessage && sessionId) {
    void detectAndMarkTopicShift(sessionId, lastUserMessage).catch((err) => {
      syslog("warn", "memory", `Topic handoff detection failed: ${err}`);
    });
  }

  // Resolve reasoning effort. A missing or unrecognised value means "auto":
  // the Projects client sends no `effort` field, and defaulting to a fixed tier
  // (previously "xhigh", a 32k-token thinking budget) made every task as slow as
  // the most expensive tier and left the classifier unreachable from the UI.
  // An explicit tier is still honoured.
  const requestedEffort = resolveRequestedEffort(effort);
  let resolvedEffort: ReasoningEffortTier;
  if (requestedEffort.mode === "auto") {
    const { rules: learnedRules, preferences: userPreferences } =
      await extractLearnedRulesAndPreferences();
    resolvedEffort = classifyTaskReasoningEffort(lastUserMessage, {
      activeTools: Object.keys(combinedTools),
      learnedRules,
      userPreferences,
    });
    syslog(
      "info",
      "agent",
      `Task-adaptive reasoning auto-selected "${resolvedEffort}" effort for query "${lastUserMessage.slice(0, 40)}"`
    );
  } else {
    resolvedEffort = requestedEffort.effort;
  }

  const systemPrompt = await synthesizeProjectSystemPrompt(project);
  const approvalSecret = await resolveApprovalSecret();

  // 1. Calculate monotonic reasoning output budget based on model output capabilities
  const { targetThinking, requestedOutputTokens } = calculateReasoningOutputBudget(
    resolvedEffort,
    effectiveMaxOutput
  );

  // 2. Measure system prompt & tools token footprint
  const systemAndToolsTokens = estimateTokens(systemPrompt) + 2000;

  // 3. Calculate dynamic context budget with proportional output clamping.
  // Divide by the estimator's observed calibration ratio for this model:
  // when the provider counts more tokens than our ~4 chars/token heuristic
  // does, the guard compacts earlier so the provider never rejects an
  // over-limit prompt.
  const rawBudgetResult = calculateContextTokenBudget({
    contextWindow: effectiveContextWindow,
    requestedOutputTokens,
    systemAndToolsTokens,
  });
  const tokenRatio = getTokenRatio(resolvedModelId);
  const budgetTokens = Math.max(
    1_000,
    Math.floor(rawBudgetResult.budgetTokens / tokenRatio)
  );

  // 4. Reconcile thinking budget against effective output limit
  const { providerOptions } = reconcileThinkingBudget(
    rawBudgetResult.effectiveMaxOutputTokens,
    targetThinking,
    resolvedEffort,
    resolvedModelId
  );

  // 5. Inject rolling summary: prepend a [Conversation Summary: ...] text
  // block on the first user message so the model always gets a recap of
  // the conversation arc, even when the full history fits within the
  // token budget (no compaction triggered).
  let contextMessages = processedMessages;
  const rollingSummary = await getRollingSummary(sessionId);
  if (rollingSummary) {
    const firstUserIdx = contextMessages.findIndex((m) => m.role === "user");
    if (firstUserIdx !== -1) {
      const first = contextMessages[firstUserIdx];
      // Render through formatSummaryForInjection so the prior-turn-derived
      // content cannot spoof the recap delimiter ("[Conversation Summary: ...]")
      // or smuggle a higher-precedence directive; it is embedded as recap DATA.
      const summaryBlock = formatSummaryForInjection(rollingSummary.content);
      contextMessages = [
        ...contextMessages.slice(0, firstUserIdx),
        {
          ...first,
          parts: [
            { type: "text", text: summaryBlock },
            ...first.parts,
          ],
        },
        ...contextMessages.slice(firstUserIdx + 1),
      ];
    }
  }

  // 6. Compact and prune messages to the harness history budget.
  // The harness runs up to HARNESS_MAX_STEPS steps in one streamText call and
  // appends every tool result to the prompt on every step, so filling history
  // to the full budget would leave no headroom. Reserve room with
  // HARNESS_HISTORY_BUDGET_RATIO; the in-run guard (harness-context.ts) then
  // elides stale tool output against the full budgetTokens.
  const harnessHistoryBudgetTokens = harnessHistoryBudget(budgetTokens);
  const { messages: budgetedMessages, droppedCount } =
    compactAndPruneMessages(contextMessages, harnessHistoryBudgetTokens);
  if (droppedCount > 0) {
    syslog(
      "info",
      "agent",
      `Context guard compacted and pruned ${droppedCount} older messages to fit the ${harnessHistoryBudgetTokens} token harness history budget.`,
    );
  }

  // Estimator self-calibration input: the estimate of the full prompt we
  // are about to send (history + system + tools). The first finish-step's
  // real inputTokens is compared against this to correct the ~4 chars/token
  // heuristic for this model (see recordTokenRatio).
  const sentPromptEstimate =
    budgetedMessages.reduce(
      (sum, m) => sum + estimateMessageTokens(m),
      0
    ) + systemAndToolsTokens;

  // Track active chat for background queue GPU protection
  chatActiveTracker.startChat();
  let hasEndedChatTracking = false;
  const safeEndChatTracking = () => {
    if (!hasEndedChatTracking) {
      hasEndedChatTracking = true;
      chatActiveTracker.endChat();
    }
  };

  // Accumulators used by onStepEnd / onEnd for text aggregation and
  // self-calibration (first-step-only).
  let accumulatedText = "";
  let calibrationRecorded = false;

  // Context-guard telemetry for the run-end log (see prepareStep below).
  let contextElisions = 0;
  let contextWrapUp = false;

  // Last step index seen, so the finish metadata can classify the stop.
  // `onStepEnd` receives `stepNumber` (0-indexed); the count of steps taken is
  // therefore `stepNumber + 1`.
  let lastStepCount = 0;

  // Request-scoped runtime context: flows through streamText lifecycle
  // callbacks, prepareStep, and step results so telemetry/policy code can
  // correlate a generation to its sessionId, modelId, and feature flags
  // without reaching back into module-level state.
  const runtimeContext = buildRuntimeContext({
    chatId: sessionId,
    modelId: resolvedModelId,
  });

  // ── Durable path (Stage 2 gate). ────────────────────────────────────────────
  // Behind PROJECT_HARNESS_DURABLE so the proven fallback path stays the default
  // until the durable run is validated end-to-end. The durable harness runs the
  // same tools (bash + file_operations) as durable steps via WorkflowAgent, so a
  // crash mid-turn re-runs only the incomplete step. It claims activeRunId (not
  // activeStreamId) before starting; a stale pointer (a prior run that ended,
  // crashed, was cancelled, or was pruned) is reclaimed so the session is never
  // wedged (spec §4.5).
  if (process.env.PROJECT_HARNESS_DURABLE === "true") {
    const reservationId = `pending_${generateId()}`;
    const latestSession = await getProjectSession(sessionId);
    const previousRunId = latestSession?.activeRunId ?? null;
    let previousRunIsLive = false;
    if (previousRunId) {
      const previousRun = getRun(previousRunId);
      if (await previousRun.exists) {
        const status = await previousRun.status;
        previousRunIsLive = status === "pending" || status === "running";
      }
    }
    if (
      !claimProjectRun(
        sessionId,
        reservationId,
        (existingRunId) => existingRunId !== previousRunId || previousRunIsLive
      )
    ) {
      return NextResponse.json(
        { error: "Session run is already in progress" },
        { status: 409 }
      );
    }

    let run;
    try {
      // ── Create and register the HarnessAgent before starting the workflow ─
      // The agent is created here (in the route handler, which can import
      // Node.js modules and `@ai-sdk/*` packages) and registered for the
      // workflow function to retrieve by session id. This keeps all
      // Node.js built-in and `@ai-sdk/*` imports out of the workflow bundle
      // so the Workflow DevKit's `createNodeModuleErrorPlugin` does not
      // throw `workflow-node-module-error`.
      const { agent: harnessAgent } = createProjectHarnessAgent({
        projectDirectory: project.directoryPath,
        canonicalRoot,
        trusted: effectiveTrusted,
        modelId: resolvedModelId,
        providerId: resolvedProviderId ?? "",
        apiKey: resolvedApiKey,
        baseUrl: resolvedBaseUrl,
        isOllama: resolvedIsOllama,
        isGguf: resolvedIsGguf,
        budgetTokens,
        systemPrompt,
      });
      registerAgent(sessionId, harnessAgent);

      run = await start(projectHarnessWorkflow, [
        {
          projectId,
          sessionId,
          directoryPath: canonicalRoot,
          canonicalRoot,
          trusted: effectiveTrusted,
          modelInit: {
            providerId: resolvedProviderId ?? "",
            modelId: resolvedModelId,
            baseUrl: resolvedBaseUrl,
            apiKey: resolvedApiKey ?? "",
          },
          messages: budgetedMessages,
          budgetTokens,
          systemPrompt,
          // Time-slice mode: run wall-clock-bounded slices (750s default) instead
          // of semantic steps. Set PROJECT_HARNESS_TIME_SLICE=true to use it.
          useTimeSlice: process.env.PROJECT_HARNESS_TIME_SLICE === "true",
        },
      ]);
    } catch (error) {
      unregisterAgent(sessionId);
      releaseProjectRun(sessionId, reservationId);
      throw error;
    }

    if (!replaceProjectRunId(sessionId, reservationId, run.runId)) {
      await run.cancel({ cancelReason: "Project session was removed before run startup" });
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    return createUIMessageStreamResponse({
      stream: run.readable.pipeThrough(createModelCallToUIChunkTransform()),
      headers: {
        "x-workflow-run-id": run.runId,
        "x-reasoning-effort": resolvedEffort,
        "x-context-budget": String(budgetTokens),
        "x-context-dropped": String(droppedCount),
      },
    });
  }

  // HarnessAgent path (Stage 1 gate). Behind PROJECT_HARNESS_AGENT so the
  // proven streamText fallback stays the default until the HarnessAgent path
  // is validated end-to-end.
  const useHarnessAgent = process.env.PROJECT_HARNESS_AGENT !== "false";

  // Harness model settings read from the settings DB (set via the Projects
  // settings tab). Falls back to empty values when not configured.
  const harnessSettings = getHarnessSettings();

  const activeStreamId = generateId();

  // Atomically claim the stream via a conditional UPDATE
  // (active_stream_id IS NULL). If another concurrent request already
  // set a non-null activeStreamId, this affects 0 rows → 409 Conflict.
  // This eliminates the TOCTOU window between the read-check above and
  // the save — Spec §4.3: "At most 1 active LLM generation stream per
  // project_session."
  //
  // `streamRegistry.has` reconciles a stale pointer: active_stream_id is a
  // resume pointer into the in-process registry, so after a restart (or a
  // crash that skipped onEnd) the row keeps an id the registry no longer
  // knows. Without reconciliation the session would 409 forever.
  if (
    !claimProjectSessionStream(sessionId, activeStreamId, undefined, (id) =>
      streamRegistry.has(id)
    )
  ) {
    syslog(
      "warn",
      "agent",
      `Rejected project send: session ${sessionId} lost the atomic stream claim (another request won)`
    );
    return NextResponse.json(
      { error: "Session stream is already in progress" },
      { status: 409 }
    );
  }

  // HarnessAgent path (Stage 1 gate). Uses `HarnessAgent` + Cline instead of
  // the home-grown `streamText` loop. Enabled via PROJECT_HARNESS_AGENT=true.
  if (useHarnessAgent) {
    // Load enabled skills from the DB and disk for harness consumption.
    let harnessSkills: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any -- skills are dynamic HarnessAgentSkill[]
    try {
      const skillRows = await listSkills({ enabledOnly: true });
      harnessSkills = skillRows.map((row) => {
        const body = getSkillBody(row.name);
        return {
          name: row.name,
          description: row.description,
          content: body?.body ?? "",
          files: [],
        };
      });
    } catch (err) {
      syslog("warn", "skills", `Failed to load skills for harness agent: ${err instanceof Error ? err.message : String(err)}`);
    }

    const harnessResult = await runHarnessAgentTurn({
      sessionId,
      projectDirectory: project.directoryPath,
      canonicalRoot,
      trusted: effectiveTrusted,
      modelId: harnessSettings.modelId ?? resolvedModelId,
      providerId: harnessSettings.providerId ?? resolvedProviderId,
      apiKey: harnessSettings.apiKey ?? undefined,
      baseUrl: harnessSettings.baseUrl ?? "",
      isOllama: false,
      isGguf: false,
      budgetTokens,
      systemPrompt,
      skills: harnessSkills,
      experimental_toolApprovalSecret: approvalSecret,
      messages: await convertToModelMessages(budgetedMessages, {
        ignoreIncompleteToolCalls: true,
        tools: combinedTools,
      }),
      stream: true,
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any -- dynamic HarnessAgentTurnInput with extraTools/skills/prepareCall

    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: timeoutAbortToErrorPart(
          harnessResult.stream as ReadableStream<TextStreamPart<ToolSet>>
        ),
        originalMessages: rawMessages,
        generateMessageId: () => `pmsg_${Date.now()}_${generateId()}`,
        messageMetadata: ({ part }) => {
          if (part.type === "finish-step") {
            return { usage: part.usage, reasoningEffort: resolvedEffort };
          }
          if (part.type === "finish") {
            return {
              stopReason: harnessResult.stopReason,
            };
          }
          return undefined;
        },
        onError: (error) => {
          void clearActiveSessionStream(sessionId, activeStreamId);
          return formatTimeoutForClient(error) ?? formatErrorDetail(error);
        },
        onEnd: async (event) => {
          const finalMessages = event.messages;
          try {
            const currentSession = await getProjectSession(sessionId);
            if (currentSession) {
              releaseProjectSessionStream(sessionId, activeStreamId);
              await saveProjectSession({
                ...currentSession,
                activeStreamId: undefined,
                messages: finalMessages,
                updatedAt: Date.now(),
              });
            }
          } catch (err) {
            syslog(
              "warn",
              "agent",
              `Failed to save project session on end: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        },
      }),
      headers: {
        "x-reasoning-effort": resolvedEffort,
        "x-context-budget": String(budgetTokens),
        "x-context-dropped": String(droppedCount),
        "x-context-window": String(rawBudgetResult.effectiveWindow),
      },
      consumeSseStream: ({ stream }) => {
        publishStream(activeStreamId, sessionId, stream);
      },
    });
  }

  try {
    // No pre-stream saveProjectSession — persistence moves to
    // toUIMessageStream.onEnd and onAbort/catch. The pre-stream save wrote
    // activeStreamId: undefined before the stream started, breaking the
    // atomic claim and creating a race where a concurrent request could
    // claim the same stream.
    const result = createHarnessLoop({
      model: resolved,
      instructions: systemPrompt,
      maxOutputTokens: rawBudgetResult.effectiveMaxOutputTokens,
      maxRetries: 2,
      timeout: HARNESS_TIMEOUT,
      messages: await convertToModelMessages(budgetedMessages, {
        ignoreIncompleteToolCalls: true,
        tools: combinedTools,
      }),
      tools: combinedTools,
      providerOptions,
      // Resumable streams: DO NOT pass abortSignal: req.signal here.
      // The official docs call this out as the classic resume bug — a
      // client disconnect (page refresh, chat switch, tab close) would
      // abort the model generation, killing the very stream the
      // registry is supposed to keep alive for re-attachment. The
      // stop endpoint is the only legitimate cancellation path.
      experimental_download: async (requestedDownloads) => {
        return Promise.all(
          requestedDownloads.map(async ({ url, isUrlSupportedByModel }) => {
            if (isUrlSupportedByModel) return null;
            const res = await secureFetch(url.toString(), {
              signal: req.signal,
            });
            const buffer = await res.arrayBuffer();
            return {
              data: new Uint8Array(buffer),
              mediaType: res.headers.get("content-type") ?? undefined,
            };
          })
        );
      },
      runtimeContext,
      // Per-step policy (AI SDK v7 prepareStep): the harness never withholds
      // tools and never changes the temperature — `bash` must stay available
      // at every step for the Verification Gate. Two interventions remain:
      //
      // 1. Context guard (harness-context.ts): once the prompt passes 80% of
      //    `budgetTokens`, stale tool output is elided toward 55%; if it is
      //    still above 95% the run is forced to wrap up with a status report.
      //    A returned `messages` override carries forward, so elision is
      //    cumulative and already-elided outputs are never re-processed.
      // 2. On the last permitted step (HARNESS_MAX_STEPS) the policy forces
      //    toolChoice "none" plus a wrap-up instruction so a capped run
      //    reports status instead of ending silently mid-task.
      prepareStep: createHarnessPrepareStep({
        contextBudgetTokens: budgetTokens,
        // Attribute a context wrap-up in the run-end log: it finishes with
        // finishReason=stop and fewer than HARNESS_MAX_STEPS steps, which is
        // otherwise indistinguishable from a natural stop.
        onContextGuard: (event) => {
          if (event.action === "elide") {
            contextElisions += 1;
          } else {
            contextWrapUp = true;
          }
        },
      }),
      // Policy-based tool approvals (spec: tool-approvals-qna-design §3):
      // destructive bash commands, skill mutations and destructive-verb MCP
      // tools pause the loop in "approval-requested" until the user accepts
      // or denies via the Confirmation card (addToolApprovalResponse).
      // MCP tools are NOT blanket-gated: the spec scopes approvals to
      // destructive verbs (delete/drop/destroy), which evaluateToolApproval
      // already detects in slugged MCP names. Blanket-gating every dynamic
      // tool froze safe calls like parallel-search__web_search in
      // approval-requested forever.
      toolApproval: async ({ toolCall }) => {
        return evaluateToolApproval(toolCall.toolName, toolCall.input);
      },
      // HMAC-sign tool-approval requests so the server can verify that
      // approval responses replayed by the client were actually issued by
      // this server, preventing client-side forgery of approvals.
      experimental_toolApprovalSecret: approvalSecret,
      // Deterministic repair for common tool-input shape mistakes (e.g.
      // a model sending "search_queries": "gold price" where the schema
      // wants an array). Without this the call is marked invalid, never
      // executes, and the user sees "Could not execute tool(s): …".
      // Repair is schema-driven coercion, not an LLM round-trip; null
      // falls through to the SDK's default invalid-call handling.
      repairToolCall: async ({ toolCall, inputSchema, error }) => {
        // Branch 1: hallucinated tool name → deterministic alias mapping.
        if (NoSuchToolError.isInstance(error)) {
          const repaired = repairToolCallByName(toolCall, Object.keys(combinedTools));
          if (repaired) {
            const repairedAction = (() => {
              try {
                const p = JSON.parse(repaired.input) as Record<string, unknown>;
                return typeof p["action"] === "string" ? p["action"] : "n/a";
              } catch {
                return "n/a";
              }
            })();
            syslog(
              "info",
              "agent",
              `Tool call repaired: ${toolCall.toolName} -> ${repaired.toolName}(action=${repairedAction})`,
            );
            return repaired;
          }
          return null;
        }

        // Branch 2: wrong input shape for a known tool → schema coercion.
        if (!InvalidToolInputError.isInstance(error)) return null;
        try {
          const schema = await inputSchema({ toolName: toolCall.toolName });
          const repaired = repairToolCallInput(toolCall, schema);
          if (repaired) {
            syslog(
              "info",
              "agent",
              `Repaired tool input for ${toolCall.toolName} (schema coercion)`,
            );
            return { ...toolCall, input: repaired.input };
          }
        } catch (err) {
          syslog(
            "debug",
            "chat",
            `Tool input repair failed, returning null: ${err instanceof Error ? err.message : String(err)}`,
          );
          return null;
        }
        return null;
      },
      // The harness stops only on its own step cap (HARNESS_MAX_STEPS); it has
      // no `ask_user_question` tool, so the chat stop conditions (15 steps +
      // that tool call) must not be reused here. The active chat mutex keeps
      // background jobs off the GPU meanwhile.
      stopWhen: createHarnessStopConditions(),
      // No artificial inter-chunk delay: a coding harness streams tool calls and
      // long outputs, where the typing effect only adds wall-clock time. The
      // chat route keeps its delay for readability; here speed wins.
      experimental_transform: smoothStream({ chunking: "word", delayInMs: 0 }),
      // ── Lifecycle observability (AI SDK v7) ───────────────────────
      // Full callback surface wired into streamText. Callbacks that carry
      // timing/token data also record a structured metric via
      // recordAgentMetric (bounded ring buffer keyed by callId); the rest
      // emit syslog lines. syslog and recordAgentMetric swallow errors
      // internally, and the SDK isolates callback throws, so these never
      // jeopardize the generation path.
      onStart: ({ provider, modelId, messages }) => {
        syslog(
          "info",
          "agent",
          `Generation started: provider=${provider} model=${modelId} messages=${messages.length}`,
        );
      },

      onStepStart: ({ callId, stepNumber, activeTools }) => {
        const toolNames = (activeTools ?? []).join(", ");
        syslog(
          "debug",
          "agent",
          `Step ${stepNumber} starting (call ${callId}); active tools: ${toolNames || "(none)"}`,
        );
      },

      onLanguageModelCallStart: ({ callId, provider, modelId }) => {
        syslog(
          "debug",
          "agent",
          `Model call started: provider=${provider} model=${modelId} (call ${callId})`,
        );
      },

      onLanguageModelCallEnd: ({
        callId,
        finishReason,
        usage,
        performance,
      }) => {
        const responseTimeMs = performance?.responseTimeMs ?? null;
        const throughput = performance?.outputTokensPerSecond ?? null;
        syslog(
          "debug",
          "agent",
          `Model call ended: finishReason=${finishReason} responseTimeMs=${responseTimeMs ?? "n/a"} outputTokensPerSec=${throughput ?? "n/a"} totalTokens=${usage?.totalTokens ?? 0}`,
        );
        recordAgentMetric({
          callId,
          durationMs: responseTimeMs,
          inputTokens: usage?.inputTokens ?? null,
          outputTokens: usage?.outputTokens ?? null,
          totalTokens: usage?.totalTokens ?? null,
          finishReason,
        });
      },

      onToolExecutionStart: ({ toolCall }) => {
        syslog(
          "debug",
          "agent",
          `Tool execution started: ${toolCall.toolName} (${toolCall.toolCallId})`,
        );
      },

      onToolExecutionEnd: ({ callId, toolCall, toolExecutionMs, toolOutput }) => {
        const success = toolOutput.type === "tool-result";
        syslog(
          "info",
          "agent",
          `Tool execution finished: ${toolCall.toolName} (${toolCall.toolCallId}) durationMs=${toolExecutionMs} success=${success}`,
        );
        recordAgentMetric({
          callId,
          toolName: toolCall.toolName,
          durationMs: toolExecutionMs,
        });
      },

      onStepEnd: ({
        callId,
        stepNumber,
        text,
        usage,
        finishReason,
        performance,
      }) => {
        lastStepCount = stepNumber + 1;
        // (a) Accumulate text for onEnd's rolling summary update.
        if (text) {
          accumulatedText = accumulatedText ? `${accumulatedText}\n${text}` : text;
        }
        // (b) First step's inputTokens is the full sent prompt — feed the
        // calibration so the next request's budget already accounts for the
        // estimator's error on this model. Later steps include prior step
        // output (content the estimate never counted), so only the first
        // step is a valid calibration point.
        if (
          !calibrationRecorded &&
          usage?.inputTokens &&
          usage.inputTokens > 0
        ) {
          calibrationRecorded = true;
          recordTokenRatio(
            resolvedModelId,
            sentPromptEstimate,
            usage.inputTokens
          );
        }
        // (c) Per-step token usage + finish reason.
        syslog(
          "debug",
          "agent",
          `Step ${stepNumber} finished: finishReason=${finishReason} totalTokens=${usage?.totalTokens ?? 0}`,
        );
        recordAgentMetric({
          callId,
          stepNumber,
          durationMs: performance?.stepTimeMs ?? null,
          inputTokens: usage?.inputTokens ?? null,
          outputTokens: usage?.outputTokens ?? null,
          totalTokens: usage?.totalTokens ?? null,
          finishReason,
        });
      },
      onEnd: async ({ text, steps, finishReason }) => {
        safeEndChatTracking();
        await mcp?.close();
        // Run-end observability: the harness loop has no per-turn summary
        // line, so a capped run (which forces a text wrap-up) would
        // otherwise be indistinguishable from a natural stop in the logs.
        const totalSteps = steps.length;
        syslog(
          "info",
          "agent",
          formatHarnessRunEndLog({
            steps: totalSteps,
            finishReason,
            contextElisions,
            contextWrapUp,
          }),
        );
        try {
          const finalText = (text && text.trim().length > 0 ? text : accumulatedText).trim();
          // Update the rolling summary with this turn's content so the
          // next request always has a fresh recap available.
          if (lastUserMessage && sessionId) {
            void updateRollingSummary(
              sessionId,
              lastUserMessage,
              finalText
            ).catch((err) => {
              syslog("warn", "memory", `Rolling summary update failed: ${err}`);
            });
          }
        } catch (err) {
          syslog(
            "warn",
            "agent",
            `streamText onEnd post-processing failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      },
      onError: ({ error }) => {
        syslog("error", "agent", formatErrorDetail(error));
        safeEndChatTracking();
        void mcp?.close();
      },
      onAbort: (event) => {
        // An abort is NOT an error in the SDK, so it never reaches onError.
        // Without this line a timeout that aborts the run would leave no
        // trace anywhere (this was the "runs stop after ~6 steps with no
        // information" bug). Log it, then let the stream transform below
        // surface a timeout to the client as a real error part.
        //
        // `reason` is supplied by the runtime (it serialises
        // `abortSignal.reason` into the abort event) but is absent from this
        // SDK version's `StreamTextOnAbortCallback` type. Narrow with `in`
        // rather than casting, so the read stays checked.
        const reason: unknown = "reason" in event ? event.reason : undefined;
        syslog(
          "warn",
          "agent",
          `Harness run aborted: ${reason !== undefined ? String(reason) : "(no reason provided)"}`,
        );
        safeEndChatTracking();
        void mcp?.close();
      },
    });

    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        // Convert a timeout abort into an `error` part so it reaches the
        // client: abort parts are ignored by `useChat`, which made a timed-out
        // run look like a silent, successful stop. Non-timeout aborts pass
        // through untouched.
        stream: timeoutAbortToErrorPart(result.stream),
        originalMessages: rawMessages,
        generateMessageId: () => `pmsg_${Date.now()}_${generateId()}`,
        // Attach per-step token usage and resolved reasoning effort to the
        // assistant message metadata so the client can render usage stats
        // and the next request can carry forward the reasoning tier.
        messageMetadata: ({ part }) => {
          if (part.type === "finish-step") {
            return { usage: part.usage, reasoningEffort: resolvedEffort };
          }
          if (part.type === "finish") {
            return {
              stopReason: harnessStopReason({
                steps: lastStepCount,
                finishReason: part.finishReason,
                contextWrapUp,
              }),
            };
          }
          return undefined;
        },
        // No shared state: the timeout classification is derived from the
        // error itself, because this mapper can run before streamText's
        // onError callback fires.
        onError: (error) => {
          void clearActiveSessionStream(sessionId, activeStreamId);
          return formatTimeoutForClient(error) ?? formatErrorDetail(error);
        },
        // Server-authoritative save (resumable-stream contract): the
        // client's settle-save remains for the live client, but a client
        // that died mid-stream (refresh, tab close, navigation) leaves
        // the finished turn in the database anyway.
        onEnd: async (event) => {
          const finalMessages = event.messages;
          try {
            const currentSession = await getProjectSession(sessionId);
            if (currentSession) {
              // Atomically release our stream only if it still matches.
              // If another request claimed a new stream in the meantime,
              // releaseProjectSessionStream affects 0 rows — we must NOT
              // clobber the new stream ID.
              releaseProjectSessionStream(sessionId, activeStreamId);
              // Persist final messages without touching activeStreamId
              // (saveProjectSession preserves the existing value when
              // activeStreamId is undefined).
              await saveProjectSession({
                ...currentSession,
                activeStreamId: undefined,
                messages: finalMessages,
                updatedAt: Date.now(),
              });
            }
          } catch (err) {
            syslog(
              "warn",
              "agent",
              `Failed to save project session on end: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        },
      }),
      headers: {
        "x-reasoning-effort": resolvedEffort,
        // Report the exact budget the guard enforces so the client's next
        // pre-send compaction targets the same number.
        "x-context-budget": String(budgetTokens),
        "x-context-dropped": String(droppedCount),
        // Report the effective context window so the client's display
        // matches what the server actually budgets against.
        "x-context-window": String(rawBudgetResult.effectiveWindow),
      },
      // Publish a resumable copy of the SSE stream: the registry holds
      // its branch open, so the generation survives the HTTP response
      // closing (page refresh, chat switch, tab hide) and a reconnect
      // via GET /api/projects/chat/[sessionId]/stream re-attaches to it.
      consumeSseStream: ({ stream }) => {
        publishStream(activeStreamId, sessionId, stream);
      },
    });
  } catch (err) {
    safeEndChatTracking();
    void mcp?.close();
    await clearActiveSessionStream(sessionId, activeStreamId);
    throw err;
  }
}
