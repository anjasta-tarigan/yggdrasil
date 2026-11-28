// src/workflows/project-harness-workflow-harness.ts
/**
 * Phase 3: Durable Projects harness using `@ai-sdk/workflow-harness`.
 *
 * Replaces the ad-hoc `WorkflowAgent` + `DurableLanguageModel` composition
 * with `@ai-sdk/workflow-harness` runners (`runHarnessAgentStep`,
 * `runHarnessAgentTimeSlice`, `createHarnessWorkflowState`,
 * `finalizeHarnessWorkflow`).
 *
 * The workflow function itself does no I/O: it builds `HarnessWorkflowState`
 * and calls `runHarnessAgentStep()`. Each step creates a `HarnessAgent`
 * backed by Cline + just-bash sandbox, reconstructing the model provider
 * from serializable init data resolved in a prior step.
 *
 * `HarnessWorkflowState` is the serializable state machine threaded between
 * steps — it carries `sessionId`, `prompt`, `messages`, `status`,
 * `resumeFrom`, and `continueFrom`. The Workflow DevKit persists this state
 * between steps, providing crash recovery and resume.
 */

import {
  createHarnessWorkflowState,
  finalizeHarnessWorkflow,
  runHarnessAgentStep,
  runHarnessAgentTimeSlice,
  type HarnessWorkflowState,
} from "@ai-sdk/workflow-harness";
import { HarnessAgent } from "@ai-sdk/harness/agent";
import { isStepCount, type UIMessage } from "ai";
import { createProjectHarnessAgent } from "@/lib/ai/harness-agent";
import { loadRegistry, resolveApiKey } from "@/lib/ai/provider-config/store";

/**
 * Serializable model init data — resolved from the registry in a step and
 * carried into `HarnessAgent` construction on each subsequent step.
 */
export interface DurableModelInit {
  providerId: string;
  modelId: string;
  baseUrl: string;
  apiKey: string;
  isOllama?: boolean;
  isGguf?: boolean;
}

/**
 * Input to the durable harness workflow. All values are plain/serializable.
 */
export interface ProjectHarnessInput {
  projectId: string;
  sessionId: string;
  directoryPath: string;
  canonicalRoot: string;
  trusted: boolean;
  modelInit: DurableModelInit;
  messages: UIMessage[];
  budgetTokens: number;
  systemPrompt: string;
  /** When true, run time-boxed slices (750s default) instead of semantic steps. */
  useTimeSlice?: boolean;
}

/**
 * Result of the durable harness workflow.
 */
export interface ProjectHarnessResult {
  finishReason: string;
  stopReason: string;
  messages: any[]; // eslint-disable-line @typescript-eslint/no-explicit-any -- ModelMessage[] is dynamic
}

/**
 * Resolve model connection data from the registry inside a step.
 * The registry reads node:fs, which is only allowed in step bundles.
 */
async function resolveModelStep(init: DurableModelInit): Promise<DurableModelInit> {
  "use step";
  const doc = await loadRegistry();
  const provider = doc.providers.find((p) => p.id === init.providerId);
  if (!provider) {
    throw new Error(`Durable model: provider "${init.providerId}" is not in the registry.`);
  }
  const entry = provider.models.find((m) => m.modelId === init.modelId);
  if (!entry) {
    throw new Error(`Durable model: model "${init.modelId}" is not in provider "${provider.name}".`);
  }
  const isOllama = provider.kind === "ollama";
  const isGguf = provider.kind === "gguf-model";
  const isKeyless = isOllama || isGguf;
  const apiKey = isKeyless ? "llamacpp" : (await resolveApiKey(provider)) ?? "";
  if (!isKeyless && provider.apiKeyEnv && !apiKey) {
    throw new Error(`Durable model: API key not set for ${provider.name} (${provider.apiKeyEnv}).`);
  }
  return {
    providerId: init.providerId,
    modelId: init.modelId,
    baseUrl: provider.baseUrl ?? "",
    apiKey,
    isOllama,
    isGguf,
  };
}

/**
 * Build a `HarnessAgent` backed by Cline + just-bash sandbox, reconstructed
 * each step from serializable init data.
 */
function buildHarnessAgent(options: {
  projectDirectory: string;
  canonicalRoot: string;
  trusted: boolean;
  modelInit: DurableModelInit;
  budgetTokens: number;
  systemPrompt: string;
  /** When true (time slices), omit `stopWhen` so the agent runs until the
   *  time slice budget expires. When false (semantic steps), set
   *  `stopWhen: isStepCount(1)` for one step per call. */
  useTimeSlice?: boolean;
}): HarnessAgent {
  const { projectDirectory, canonicalRoot, trusted, modelInit, budgetTokens, systemPrompt, useTimeSlice } = options;

  const agent = createProjectHarnessAgent({
    projectDirectory,
    canonicalRoot,
    trusted,
    modelId: modelInit.modelId,
    providerId: modelInit.providerId,
    apiKey: modelInit.apiKey,
    baseUrl: modelInit.baseUrl,
    isOllama: modelInit.isOllama,
    isGguf: modelInit.isGguf,
    budgetTokens,
    systemPrompt,
  }).agent;

  // Semantic steps: one agent step per call. Time slices: let the agent run
  // until the time slice budget expires (no stopWhen).
  if (!useTimeSlice) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic agent options
    (agent as any).stopWhen = isStepCount(1);
  }

  return agent;
}

/**
 * One durable Projects turn using `@ai-sdk/workflow-harness`.
 *
 * The workflow function builds `HarnessWorkflowState` and calls
 * `runHarnessAgentStep()` in a loop until the turn finishes. Each step
 * reconstructs the `HarnessAgent` (not serialized) from `DurableModelInit`
 * (serializable plain data) and creates a fresh just-bash sandbox session.
 *
 * `HarnessWorkflowState` carries all durable state between steps: sessionId,
 * prompt, messages, status, resumeFrom, continueFrom.
 */
export async function projectHarnessWorkflow(
  input: ProjectHarnessInput
): Promise<ProjectHarnessResult> {
  "use workflow";

  // Resolve model connection data inside a step (registry reads node:fs).
  const modelInit = await resolveModelStep(input.modelInit);

  // Build initial workflow state from the user's prompt.
  const userPrompt = input.messages
    .filter((m) => m.role === "user")
    .map((m) =>
      (m.parts ?? [])
        .filter((p) => p.type === "text")
        .map((p) => (p as { text: string }).text)
        .join(" ")
    )
    .join("\n");

  let state: HarnessWorkflowState = createHarnessWorkflowState({
    sessionId: input.sessionId,
    prompt: userPrompt,
  });

  // Loop until the turn finishes.
  while (state.status !== "finished" && state.status !== "failed") {
    if (input.useTimeSlice) {
      state = await runHarnessAgentTimeSlice({
        agent: buildHarnessAgent({
          projectDirectory: input.directoryPath,
          canonicalRoot: input.canonicalRoot,
          trusted: input.trusted,
          modelInit,
          budgetTokens: input.budgetTokens,
          systemPrompt: input.systemPrompt,
          useTimeSlice: true,
        }),
        state,
        timeSliceSeconds: 750,
      });
    } else {
      state = await runHarnessAgentStep({
        agent: buildHarnessAgent({
          projectDirectory: input.directoryPath,
          canonicalRoot: input.canonicalRoot,
          trusted: input.trusted,
          modelInit,
          budgetTokens: input.budgetTokens,
          systemPrompt: input.systemPrompt,
          useTimeSlice: false,
        }),
        state,
      });
    }
  }

  // Finalize and return the result.
  const finalResult = finalizeHarnessWorkflow(state);

  return {
    finishReason: finalResult.finishReason,
    stopReason: finalResult.finishReason,
    messages: [],
  };
}
