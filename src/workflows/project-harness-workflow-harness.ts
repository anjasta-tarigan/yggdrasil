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
 *
 * The `HarnessAgent` is created by the route handler (which can freely import
 * Node.js modules) and registered via `harness-agent-registry`. The workflow
 * function retrieves it by session id — this keeps all Node.js built-in and
 * `@ai-sdk/*` imports out of the workflow bundle so the Workflow DevKit's
 * `createNodeModuleErrorPlugin` does not throw `workflow-node-module-error`.
 */

import {
  createHarnessWorkflowState,
  finalizeHarnessWorkflow,
  runHarnessAgentStep,
  runHarnessAgentTimeSlice,
  type HarnessWorkflowState,
} from "@ai-sdk/workflow-harness";
import type { UIMessage } from "ai";
import { getAgent, unregisterAgent } from "@/lib/ai/harness-agent-registry";

/**
 * Serializable model init data — resolved from the registry in the route
 * handler and carried into `HarnessAgent` construction on each subsequent step.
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
 * One durable Projects turn using `@ai-sdk/workflow-harness`.
 *
 * The workflow function builds `HarnessWorkflowState` and calls
 * `runHarnessAgentStep()` in a loop until the turn finishes. The `HarnessAgent`
 * is pre-created by the route handler and retrieved from the agent registry —
 * no Node.js modules or `@ai-sdk/*` packages are imported in this module.
 *
 * `HarnessWorkflowState` carries all durable state between steps: sessionId,
 * prompt, messages, status, resumeFrom, continueFrom.
 */
export async function projectHarnessWorkflow(
  input: ProjectHarnessInput
): Promise<ProjectHarnessResult> {
  "use workflow";

  // modelInit is pre-resolved by the route handler (registry lookup, API key
  // resolution). No node:fs or node:path access happens in this module.
  const modelInit = input.modelInit;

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

  // Retrieve the pre-created HarnessAgent from the registry. The route handler
  // created it (with all Node.js-dependent imports) before starting this
  // workflow run.
  const agent = getAgent(input.sessionId);
  if (!agent) {
    throw new Error(
      `Durable harness: no agent registered for session "${input.sessionId}". ` +
        "The route handler must register the agent before starting the workflow."
    );
  }

  // Semantic steps: one agent step per call. Time slices: let the agent run
  // until the time slice budget expires (no stopWhen).
  if (!input.useTimeSlice) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic agent options
    (agent as any).stopWhen = { type: "step-count", count: 1 };
  }

  // Loop until the turn finishes.
  while (state.status !== "finished" && state.status !== "failed") {
    if (input.useTimeSlice) {
      state = await runHarnessAgentTimeSlice({
        agent,
        state,
        timeSliceSeconds: 750,
      });
    } else {
      state = await runHarnessAgentStep({
        agent,
        state,
      });
    }
  }

  // Clean up the agent registry entry.
  unregisterAgent(input.sessionId);

  // Finalize and return the result.
  const finalResult = finalizeHarnessWorkflow(state);

  return {
    finishReason: finalResult.finishReason,
    stopReason: finalResult.finishReason,
    messages: [],
  };
}
