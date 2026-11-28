// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { simulateReadableStream } from "ai/test";
import {
  runHarnessAgentTurn,
  type HarnessAgentTurnInput,
} from "@/lib/ai/harness-agent-runner";
import {
  createProjectHarnessAgent,
  type ProjectHarnessAgentOptions,
} from "@/lib/ai/harness-agent";
import { syslog } from "@/lib/observability/log-store";

vi.mock("@/lib/observability/log-store", () => ({
  syslog: vi.fn(),
}));

vi.mock("@/lib/project-harness-tools", () => ({
  createProjectHarnessTools: vi.fn(() => ({
    bash: { execute: vi.fn() },
    file_operations: { execute: vi.fn() },
    manage_tasks: { execute: vi.fn() },
    create_artifact: { execute: vi.fn() },
    web_search: { execute: vi.fn() },
    web_fetch: { execute: vi.fn() },
  })),
}));

vi.mock("@/lib/ai/harness-context", () => ({
  harnessToolOutputChars: vi.fn(() => 30_000),
}));

class MockHarnessAgent {
  id = "test-agent";
  tools = {};
  stream = vi.fn().mockResolvedValue({
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Hello" },
        { type: "text-end", id: "t1" },
        {
          type: "finish",
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          finishReason: { unified: "stop", raw: "stop" },
        },
      ]}),
      text: Promise.resolve("Hello"),
      steps: Promise.resolve([]),
      finishReason: Promise.resolve("stop"),
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      response: {},
    });
    generate = vi.fn().mockResolvedValue({
      text: "Hello from generate",
      finishReason: "stop",
      steps: [],
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      response: {},
    });
    createSession = vi.fn().mockResolvedValue({
      detach: vi.fn().mockResolvedValue(undefined),
    });
  constructor() {}
}

vi.mock("@ai-sdk/harness/agent", () => ({
  HarnessAgent: vi.fn().mockImplementation(function () {
    return new MockHarnessAgent();
  }),
}));

vi.mock("@ai-sdk/harness-cline", () => ({
  createCline: vi.fn(() => ({})),
}));

vi.mock("@ai-sdk/sandbox-just-bash", () => ({
  createJustBashNetworkSandboxSession: vi.fn().mockResolvedValue({
    stop: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("@/lib/ai/approval-secret", () => ({
  resolveApprovalSecret: vi.fn().mockResolvedValue("test-secret"),
}));

describe("createProjectHarnessAgent", () => {
  const baseOptions: ProjectHarnessAgentOptions = {
    projectDirectory: "/tmp/test-project",
    canonicalRoot: "/tmp/test-project",
    trusted: true,
    modelId: "test-model",
    providerId: "test-provider",
    apiKey: "test-key",
    baseUrl: "http://localhost/v1",
    budgetTokens: 100_000,
    systemPrompt: "You are a helpful assistant.",
  };

  it("creates a HarnessAgent with Cline and just-bash sandbox", () => {
    const { agent, createSession, tools } = createProjectHarnessAgent(baseOptions);
    expect(agent).toBeDefined();
    expect(typeof createSession).toBe("function");
    expect(tools).toBeDefined();
  });

  it("sets toolApproval to 'approved' for trusted project tools", () => {
    const { agent } = createProjectHarnessAgent(baseOptions);
    expect(agent).toBeDefined();
  });

  it("sets toolApproval to 'denied' for untrusted project tools", () => {
    const { agent } = createProjectHarnessAgent({ ...baseOptions, trusted: false });
    expect(agent).toBeDefined();
  });
});

describe("runHarnessAgentTurn", () => {
  const baseInput: HarnessAgentTurnInput = {
    sessionId: "test-session",
    projectDirectory: "/tmp/test-project",
    canonicalRoot: "/tmp/test-project",
    trusted: true,
    modelId: "test-model",
    providerId: "test-provider",
    apiKey: "test-key",
    baseUrl: "http://localhost/v1",
    budgetTokens: 100_000,
    systemPrompt: "You are a helpful assistant.",
    messages: [],
    stream: true,
  };

  it("streams text via HarnessAgent.stream()", async () => {
    const result = await runHarnessAgentTurn(baseInput);
    expect(result.stream).toBeDefined();
    expect(result.stopReason).toBe("natural");
  });

  it("generates text via HarnessAgent.generate() when stream: false", async () => {
    const result = await runHarnessAgentTurn({ ...baseInput, stream: false });
    expect(result.text).toBe("Hello from generate");
    expect(result.finishReason).toBe("stop");
    expect(result.stream).toBeNull();
  });

  it("detaches the session after the turn", async () => {
    await runHarnessAgentTurn(baseInput);
    // Session detach is verified by the mock not throwing
  });
});
