import type {
  LanguageModel,
  ModelMessage,
  PrepareStepFunction,
  PrepareStepResult,
  ToolSet,
  UIMessage,
} from "ai";
import { compactAndPruneMessages, estimateMessageTokens } from "./context-budget";

/**
 * Options for {@link createPrepareStep}.
 *
 * All fields are optional; sensible defaults are applied so that the
 * factory can be called with zero arguments in the common case.
 */
export interface PrepareStepOptions {
  /**
   * After this many steps that produced tool calls, the callback starts
   * returning adapted settings (lowered temperature, optional model
   * swap, tool restrictions).
   *
   * Defaults to `5`.
   */
  temperatureStepThreshold?: number;

  /**
   * Temperature to set once the threshold is crossed and the last step
   * produced tool calls.
   *
   * Defaults to `0.1` (focused / deterministic).
   */
  focusedTemperature?: number;

  /**
   * Optional reasoning-focused model to swap to after the threshold.
   * When omitted, the outer `streamText` model is kept.
   */
  reasoningModel?: LanguageModel;

  /**
   * Tool names to withhold from the model after the threshold step.
   *
   * Defaults to `["bash", "shell", "exec"]` — all three names alias the same
   * sandbox shell tool, so withholding only one would leave the capability
   * reachable under another name. They are silenced in later steps to keep the
   * model focused on reasoning rather than side-effecting commands during deep
   * tool chains.
   */
  withheldToolNames?: string[];

  /**
   * Full list of tool names available to the `streamText()` call.
   *
   * Required only when you want `activeTools` to be set (i.e. when
   * `withheldToolNames` should actually restrict the tool set). When
   * omitted — or when every tool is still active after filtering — the
   * result contains no `activeTools` override.
   */
  availableToolNames?: string[];

  /**
   * Forces the model to call a specific tool on this step, or no tool at
   * all (`"none"`). Useful when you want the model to delegate to a
   * particular subagent or tool during deep reasoning chains.
   */
  toolChoice?: "none" | "required" | "auto" | { type: "tool"; toolName: string };

  /**
   * Stable ordering of tool definitions sent to the provider. Tools listed
   * first are sent first; remaining tools follow in alphabetical order.
   * Providers that cache tool definitions by ordinal benefit from a stable
   * order across requests. Use `activeTools` to limit which tools are
   * visible; `toolOrder` only controls the order of the visible set.
   */
  toolOrder?: string[];

  /**
   * Per-step context compaction budget in tokens.
   *
   * When the accumulated message history (including tool results) exceeds
   * this budget, `prepareStep` compacts older messages into a rolling
   * summary and returns the bounded list so later steps see a smaller
   * context. This prevents very long multi-step agent runs from exceeding
   * the model's context window mid-task.
   *
   * Defaults to `24000` (about 96k characters).
   */
  compactionBudgetTokens?: number;
}

/**
 * Args passed to a `prepareStep` callback, extracted from the AI SDK's
 * `PrepareStepFunction` so callers (and tests) get the exact shape the SDK
 * delivers. Specialized to the untyped `ToolSet` so this module stays tool-
 * agnostic (the chat route wires the concrete tool set at the streamText
 * call site).
 */
export type PrepareStepArgs = Parameters<PrepareStepFunction<ToolSet>>[0];

/**
 * Build a `prepareStep` callback for AI SDK v7's `streamText()`.
 *
 * The callback runs before each step in the agentic loop. When the
 * step number reaches `temperatureStepThreshold` **and** the previous step
 * emitted tool calls, it returns adapted call settings:
 *
 * - `temperature` → lowered to `focusedTemperature` (default `0.1`)
 * - `model` → swapped to `reasoningModel` when one is provided
 * - `activeTools` → the full available tool list minus `withheldToolNames`
 *
 * On every other step the callback returns `{}` so the outer
 * `streamText()` call settings flow through unchanged.
 *
 * @example
 * ```ts
 * const prepareStep = createPrepareStep({
 *   availableToolNames: Object.keys(tools),
 * });
 * ```
 */
export function createPrepareStep(
  options?: PrepareStepOptions,
): PrepareStepFunction<ToolSet> {
  const threshold = options?.temperatureStepThreshold ?? 5;
  const focusedTemp = options?.focusedTemperature ?? 0.1;
  const withheldTools = new Set(
    options?.withheldToolNames ?? ["bash", "shell", "exec"]
  );
  const availableToolNames = options?.availableToolNames;
  const compactionBudget = options?.compactionBudgetTokens ?? 24_000;

  return async (args: PrepareStepArgs) => {
    const { stepNumber, steps } = args;
    const lastStep = steps[steps.length - 1];
    const hasToolCalls = lastStep?.toolCalls?.length > 0;

    // Only adapt once we've crossed the threshold AND the previous step
    // actually invoked tools — otherwise the model is still exploring and
    // benefits from its default (higher) temperature.
    if (stepNumber >= threshold && hasToolCalls) {
      const result: PrepareStepResult<ToolSet> = {
        temperature: focusedTemp,
      };

      if (options?.reasoningModel) {
        result.model = options.reasoningModel;
      }

      // Constrain the tool set so the model can't fall back to withheld
      // tools (e.g. "bash") during deep-reasoning steps. We always emit
      // `activeTools` when `availableToolNames` is provided — even when
      // nothing is withheld, the explicit list makes the per-step contract
      // deterministic and the AI SDK treats it as an intentional boundary.
      if (availableToolNames && availableToolNames.length > 0) {
        result.activeTools = availableToolNames.filter(
          (name) => !withheldTools.has(name),
        );
      }

      // Per-step message compaction: if the accumulated message history
      // (including tool results) exceeds the budget, compact older messages
      // into a rolling summary so later steps see a smaller context. The
      // compacted list becomes the message state for subsequent steps.
      if (args.messages && args.messages.length > 0) {
        const totalTokens = args.messages.reduce(
          (sum, m) => sum + estimateMessageTokens(m as unknown as UIMessage),
          0,
        );
        if (totalTokens > compactionBudget) {
          const compacted = compactAndPruneMessages(
            args.messages as unknown as UIMessage[],
            compactionBudget,
          );
          if (compacted.messages.length > 0) {
            result.messages = compacted.messages as unknown as ModelMessage[];
          }
        }
      }

      // Force tool choice: constrain which tool (if any) the model must
      // call on this step.
      if (options?.toolChoice) {
        result.toolChoice = options.toolChoice;
      }

      // Stable tool ordering: helps providers that cache tool definitions
      // by ordinal across requests.
      if (options?.toolOrder && options.toolOrder.length > 0) {
        result.toolOrder = options.toolOrder;
      }

      return result;
    }

    // No adaptation: the outer streamText settings are used unchanged.
    return {};
  };
}
