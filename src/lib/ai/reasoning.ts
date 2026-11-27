export type ReasoningEffortTier = "xhigh" | "high" | "medium" | "low" | "none";

export const TARGET_THINKING_BUDGETS: Record<ReasoningEffortTier, number> = {
  xhigh: 32_000,
  high: 16_000,
  medium: 8_000,
  low: 2_000,
  none: 0,
};

export const MIN_THINKING_BUDGET = 1_024;

export function calculateReasoningOutputBudget(
  effort: ReasoningEffortTier,
  modelMaxOutput: number | null | undefined
): { targetThinking: number; requestedOutputTokens: number } {
  const modelMax = modelMaxOutput && modelMaxOutput > 0 ? modelMaxOutput : 16_384;
  const responseFloor = Math.max(1_000, Math.min(4_000, Math.floor(modelMax * 0.25)));
  const maxThinking = Math.max(0, modelMax - responseFloor);
  const targetThinking = Math.min(TARGET_THINKING_BUDGETS[effort], maxThinking);
  const noneOutput = Math.min(4_000, modelMax);
  const requestedOutputTokens = Math.min(
    modelMax,
    Math.max(noneOutput, targetThinking + responseFloor)
  );

  return { targetThinking, requestedOutputTokens };
}

export function reconcileThinkingBudget(
  effectiveMaxOutputTokens: number,
  targetThinking: number,
  tier: ReasoningEffortTier,
  modelId: string
): {
  finalThinkingBudget: number;
  thinkingEnabled: boolean;
  // Top-level reasoning parameter (AI SDK Core v7 portable reasoning control).
  // providerOptions reasoning takes precedence over this, so we only keep
  // Anthropic thinking budget here for exact token control.
  reasoning: ReasoningEffortTier;
  providerOptions: Record<string, Record<string, string | number | boolean | Record<string, string | number | boolean>>>;
} {
  const clampedFloor = Math.max(
    1_000,
    Math.min(4_000, Math.floor(effectiveMaxOutputTokens * 0.25))
  );
  const reconciledThinking = Math.min(
    targetThinking,
    Math.max(0, effectiveMaxOutputTokens - clampedFloor)
  );

  const isAnthropic = modelId.toLowerCase().includes("claude");

  if (tier === "none" || reconciledThinking < MIN_THINKING_BUDGET) {
    let providerOptions: Record<string, Record<string, string | number | boolean | Record<string, string | number | boolean>>>;
    if (isAnthropic) {
      providerOptions = { anthropic: { thinking: { type: "disabled" } } };
    } else {
      providerOptions = {};
    }

    return {
      finalThinkingBudget: 0,
      thinkingEnabled: false,
      reasoning: "none",
      providerOptions,
    };
  }

  const finalThinkingBudget = reconciledThinking;
  const thinkingEnabled = true;
  let providerOptions: Record<string, Record<string, string | number | boolean | Record<string, string | number | boolean>>>;

  if (isAnthropic) {
    // Keep Anthropic thinking budget in providerOptions for exact token
    // budget control (docs: keep providerOptions for exact budget).
    providerOptions = {
      anthropic: {
        thinking: { type: "enabled", budgetTokens: finalThinkingBudget },
      },
    };
  } else {
    // OpenAI and other providers: reasoning is handled by top-level
    // `reasoning` parameter, not providerOptions.
    providerOptions = {};
  }

  return {
    finalThinkingBudget,
    thinkingEnabled,
    reasoning: tier,
    providerOptions,
  };
}

export function getReasoningProviderOptions(
  modelId: string,
  requestedEffort: ReasoningEffortTier = "xhigh"
): Record<string, Record<string, string | number | boolean | Record<string, string | number | boolean>>> {
  const isAnthropic = modelId.toLowerCase().includes("claude");
  const isOpenAiReasoning =
    modelId.toLowerCase().startsWith("o1") ||
    modelId.toLowerCase().startsWith("o3") ||
    modelId.toLowerCase().includes("reasoning");

  if (isOpenAiReasoning) {
    const oaiEffort = requestedEffort === "xhigh" ? "high" : requestedEffort;
    return {
      openai: { reasoningEffort: oaiEffort },
    };
  }

  if (isAnthropic) {
    const budgetTokens =
      requestedEffort === "xhigh"
        ? 16000
        : requestedEffort === "high"
          ? 8000
          : requestedEffort === "medium"
            ? 4000
            : 2048;
    return {
      anthropic: {
        thinking: { type: "enabled", budgetTokens },
      },
    };
  }

  // Open-weight / custom vLLM passthrough
  return {
    openai: {
      reasoningEffort: requestedEffort === "xhigh" ? "high" : requestedEffort,
    },
  };
}

export function extractThinkTags(rawText: string): { reasoning: string | null; text: string } {
  const match = rawText.match(/<think>([\s\S]*?)<\/think>/);
  if (!match) {
    return { reasoning: null, text: rawText };
  }
  const reasoning = match[1].trim();
  const text = rawText.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  return { reasoning, text };
}

type ThinkStreamPart =
  | { type: "text-delta"; text: string }
  | { type: "reasoning"; text: string }
  | Record<string, unknown>;

export function createThinkTagStreamTransformer(): TransformStream<ThinkStreamPart, ThinkStreamPart> {
  let insideThink = false;
  let buffer = "";

  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.type !== "text-delta" || typeof chunk.text !== "string") {
        controller.enqueue(chunk);
        return;
      }

      buffer += chunk.text;

      while (buffer.length > 0) {
        if (!insideThink) {
          const thinkStart = buffer.indexOf("<think>");
          if (thinkStart === -1) {
            // Check for partial '<think' at the end of buffer
            const partialIndex = buffer.lastIndexOf("<");
            if (partialIndex !== -1 && "<think>".startsWith(buffer.slice(partialIndex))) {
              const safeText = buffer.slice(0, partialIndex);
              if (safeText) controller.enqueue({ type: "text-delta", text: safeText });
              buffer = buffer.slice(partialIndex);
              break;
            }
            controller.enqueue({ type: "text-delta", text: buffer });
            buffer = "";
            break;
          }

          const before = buffer.slice(0, thinkStart);
          if (before) controller.enqueue({ type: "text-delta", text: before });
          insideThink = true;
          buffer = buffer.slice(thinkStart + "<think>".length);
        } else {
          const thinkEnd = buffer.indexOf("</think>");
          if (thinkEnd === -1) {
            const partialIndex = buffer.lastIndexOf("<");
            if (partialIndex !== -1 && "</think>".startsWith(buffer.slice(partialIndex))) {
              const safeReasoning = buffer.slice(0, partialIndex);
              if (safeReasoning) controller.enqueue({ type: "reasoning", text: safeReasoning });
              buffer = buffer.slice(partialIndex);
              break;
            }
            controller.enqueue({ type: "reasoning", text: buffer });
            buffer = "";
            break;
          }

          const reasoning = buffer.slice(0, thinkEnd);
          if (reasoning) controller.enqueue({ type: "reasoning", text: reasoning });
          insideThink = false;
          buffer = buffer.slice(thinkEnd + "</think>".length);
        }
      }
    },
    flush(controller) {
      if (buffer.length > 0) {
        if (insideThink) {
          controller.enqueue({ type: "reasoning", text: buffer });
        } else {
          controller.enqueue({ type: "text-delta", text: buffer });
        }
        buffer = "";
      }
    },
  });
}

export type AutoReasoningContext = {
  activeTools?: string[];
  enabledSubagentTools?: string[];
  learnedRules?: string[];
  userPreferences?: string[];
  /** Recent conversation turns for follow-up context. */
  recentHistory?: Array<{ role: string; content: string }>;
};

const TIERS_ORDER: ReasoningEffortTier[] = ["none", "low", "medium", "high", "xhigh"];

const CASUAL_OR_TRANSLATE_PATTERNS = [
  /^(hi|hello|hey|howdy|greetings|thanks|thank you|good (morning|afternoon|evening))\b/i,
  /\bhow are you\b/i,
  /\b(translate\b|translation\b)/i,
];

const XHIGH_REASONING_PATTERNS = [
  /\b(race condition|deadlock|toctou|concurrency|atomic|thread safety|memory leak|mutex)\b/i,
  /\b(prove|proof|theorem|calculus|integral|combinatorics|dynamic programming)\b/i,
  /\b(security audit|vulnerability|exploit|reverse engineer|formal verification)\b/i,
  /\b(algorithmic complexity|big o|benchmark analysis)\b/i,
];

const MEDIUM_EXPLANATION_PATTERNS = [
  /\b(compare|comparison|versus|\bvs\b|difference between|pros and cons)\b/i,
  /\b(explain\s+how|explain\s+why|overview of|what is\b|walk me through)\b/i,
  /\b(review\s+this|critique\s+this)\b/i,
];

const HIGH_REASONING_PATTERNS = [
  /\b(implement|refactor|architecture|design system|custom hook|migration|database pool)\b/i,
  /\b(optimize|performance bottleneck|memory safety|debug|exception trace)\b/i,
  /\b(sql|drizzle|prisma|schema design|state machine)\b/i,
];

const LOW_REASONING_PATTERNS = [
  /\b(margin|padding|color|css|tailwind|typo|spelling|syntax|format this|rename variable)\b/i,
  /\b(add parameter|simple function|quick edit|one-liner)\b/i,
];

/**
 * Operations that can destroy data or systems. Regardless of keyword tier,
 * these deserve at least `high` reasoning so the model pauses to consider
 * side effects before generating destructive code.
 */
const DESTRUCTIVE_COMMAND_PATTERNS = [
  // rm with recursive flag (rm -r, rm -rf, rm -fr, rm -r -f, etc.)
  /\brm\s+-[a-zA-Z0-9]*r[a-zA-Z0-9]*\b/i,
  /\brm\s+--recursive\b/i,
  /\bdrop\s+(table|database|schema|collection|index)\b/i,
  /\bdelete\s+(from\s+|all\s+)\w/i,
  /\btruncate\s+(table\s+)?\w/i,
  /\bwipe\s+(out\s+|the\s+)?(disk|drive|volume|database|data)\b/i,
  /\bpurge\s+(all\s+|everything\s+)?\w/i,
  /\bformat\s+(disk|drive|volume|partition)\b/i,
  /\bmkfs\b/i,
  /\bfdisk\b/i,
  /\bshred\b/i,
];

/**
 * Exclusion rules: keyword collisions that should NOT trigger a high tier
 * because the surrounding context makes the operation low-risk.
 * Each rule caps the tier at `maxTier` when both the query matches the
 * pattern and the current base tier exceeds it.
 */
type ExclusionRule = { pattern: RegExp; maxTier: ReasoningEffortTier };

const EXCLUSION_PATTERNS: ExclusionRule[] = [
  {
    // "race condition in my CSS" is a styling tweak, not a concurrency bug.
    pattern: /\b(css|tailwind|scss|less|style\s*(sheet)?|margin|padding|color|typo|spelling|font)\b/i,
    maxTier: "medium",
  },
];

/**
 * Detects whether the most recent assistant turn emitted code (fenced blocks,
 * function/const/class declarations). Used for follow-up elevation.
 */
const CODE_GENERATION_PATTERN =
  /```\w*\n|function\s+\w+|const\s+\w+\s*=|class\s+\w+/;

/**
 * Follow-up elevation patterns: when the previous assistant turn generated
 * code and the user asks to harden/secure/optimize it, elevate one tier.
 */
const FOLLOW_UP_ELEVATION_PATTERNS = [
  /\b(make it (production-?ready|robust|secure))\b/i,
  /\b(add (error handling|logging|input validation|tests|retry))\b/i,
  /\b(harden|secure this|productionize)\b/i,
  /\b(optimize (this|for|the))\b/i,
];

/**
 * What a caller asked for, before the classifier runs.
 *
 * `auto` is a request to classify; `fixed` is a caller-chosen tier. The two are
 * kept distinct so the caller of {@link resolveRequestedEffort} can tell "the
 * user asked for auto" from "the user asked for xhigh" — the route logs and
 * reports which one happened.
 */
export type RequestedEffort =
  | { mode: "auto" }
  | { mode: "fixed"; effort: ReasoningEffortTier };

const EXPLICIT_TIERS: readonly ReasoningEffortTier[] = [
  "xhigh",
  "high",
  "medium",
  "low",
  "none",
];

/**
 * Decides whether to classify the task or use an explicit tier.
 *
 * A missing or unrecognised value means **auto**, not the ceiling. The Projects
 * client sends no `effort` field, and the route previously fell through to a
 * hardcoded `"xhigh"` — a 32k-token thinking budget on every task, including
 * trivial ones. That made the auto-classifier unreachable from the UI and made
 * every step as slow as the most expensive tier. Defaulting to auto lets the
 * classifier pick a tier per task; callers that want a fixed tier still get one.
 *
 * Unrecognised values are treated as auto rather than silently coerced to a
 * neighbouring tier, so a client typo degrades to sensible behaviour instead of
 * quietly selecting the wrong budget.
 */
export function resolveRequestedEffort(requested: unknown): RequestedEffort {
  if (typeof requested !== "string" || requested.trim() === "") {
    return { mode: "auto" };
  }
  const value = requested.trim();
  if (value === "auto") return { mode: "auto" };
  if ((EXPLICIT_TIERS as readonly string[]).includes(value)) {
    return { mode: "fixed", effort: value as ReasoningEffortTier };
  }
  return { mode: "auto" };
}

/**
 * Proactive task reasoning classifier with learned self-improvement hooks.
 * Analyzes query syntax, complexity, tool signals, and memory context
 * (learned procedural rules and user preferences) to select the optimal tier.
 */
export function classifyTaskReasoningEffort(
  userQuery: string,
  context?: AutoReasoningContext
): ReasoningEffortTier {
  const query = userQuery?.trim() ?? "";
  if (!query) return "none";

  // 1. Initial base tier via syntactic pattern classification
  let baseTier: ReasoningEffortTier = "medium";

  if (CASUAL_OR_TRANSLATE_PATTERNS.some((p) => p.test(query))) {
    baseTier = "none";
  } else if (XHIGH_REASONING_PATTERNS.some((p) => p.test(query))) {
    baseTier = "xhigh";
  } else if (MEDIUM_EXPLANATION_PATTERNS.some((p) => p.test(query))) {
    // Explanations/comparisons take precedence over high keywords (e.g. "Explain database pool" or "Compare Drizzle vs Prisma")
    baseTier = "medium";
  } else if (HIGH_REASONING_PATTERNS.some((p) => p.test(query))) {
    baseTier = "high";
  } else if (LOW_REASONING_PATTERNS.some((p) => p.test(query))) {
    baseTier = "low";
  }

  // 1b. Exclusion caps: prevent false positives from keyword collisions.
  // E.g. "race condition in my CSS" is a styling tweak, not a concurrency bug.
  for (const rule of EXCLUSION_PATTERNS) {
    if (
      rule.pattern.test(query) &&
      TIERS_ORDER.indexOf(baseTier) > TIERS_ORDER.indexOf(rule.maxTier)
    ) {
      baseTier = rule.maxTier;
    }
  }

  // 1c. Follow-up elevation: when the prior assistant turn generated code and
  // the user asks to harden/secure/optimize it, elevate one tier.
  if (context?.recentHistory?.length) {
    const lastAssistant = [...context.recentHistory]
      .reverse()
      .find((m) => m.role === "assistant");
    const generatedCode = lastAssistant
      ? CODE_GENERATION_PATTERN.test(lastAssistant.content)
      : false;
    if (
      generatedCode &&
      FOLLOW_UP_ELEVATION_PATTERNS.some((p) => p.test(query))
    ) {
      const idx = TIERS_ORDER.indexOf(baseTier);
      if (idx < TIERS_ORDER.length - 1) {
        baseTier = TIERS_ORDER[idx + 1];
      }
    }
  }

  // Heavy tool execution signal (e.g. delegated subagents or sandbox bash) elevates minimal tiers
  if (baseTier === "none" && context?.activeTools) {
    const subagentToolNames = new Set(context.enabledSubagentTools ?? []);
    if (
      context.activeTools.some(
        (t) => t.startsWith("delegate_") || subagentToolNames.has(t) || t === "bash"
      )
    ) {
      baseTier = "low";
    }
  }

  // 2. Self-Improvement Layer: evaluate learned procedural rules and preferences
  let tierIndex = TIERS_ORDER.indexOf(baseTier);

  const allRules = [
    ...(context?.learnedRules ?? []),
    ...(context?.userPreferences ?? []),
  ];

  for (const rule of allRules) {
    const rLower = rule.toLowerCase();
    // Demotion / speed signal (check negative constraints first)
    if (
      rLower.includes("fast") ||
      rLower.includes("concise") ||
      rLower.includes("without deep thinking") ||
      rLower.includes("skip reasoning") ||
      rLower.includes("no thinking") ||
      rLower.includes("fast and concise")
    ) {
      tierIndex = Math.max(1, tierIndex - 2); // lower by up to 2 tiers (e.g. high -> low)
      break;
    }

    // Elevation signal
    if (
      rLower.includes("deep reasoning") ||
      rLower.includes("maximize reasoning") ||
      rLower.includes("high reasoning") ||
      rLower.includes("deep thinking") ||
      rLower.includes("thorough analysis")
    ) {
      tierIndex = Math.min(TIERS_ORDER.length - 1, tierIndex + 1);
      break;
    }
  }

  // 3. Destructive command floor: data-destroying operations deserve at least
  //    `high` reasoning regardless of learned preferences (safety first).
  if (
    DESTRUCTIVE_COMMAND_PATTERNS.some((p) => p.test(query)) &&
    tierIndex < TIERS_ORDER.indexOf("high")
  ) {
    tierIndex = TIERS_ORDER.indexOf("high");
  }

  return TIERS_ORDER[tierIndex];
}

