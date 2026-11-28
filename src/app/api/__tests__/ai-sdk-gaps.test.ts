// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { createTestDb } from "@/db/compat";
import { drizzle } from "@/db/node-sqlite-adapter";
import * as schema from "@/db/schema";
import { setupFtsAndTriggers } from "@/db/init";
import {
  saveRegistry,
  setProviderConfigPathsForTest,
} from "@/lib/ai/provider-config/store";
import type { ModelEntry, RegistryDocument } from "@/lib/ai/provider-config/schema";
import { writeSecretsEnv } from "@/lib/ai/provider-config/secrets";
import { createScriptedChatModel } from "@/test-utils/provider-registry";
import { cancelStream, streamRegistry } from "@/lib/ai/stream-registry";
import type { TextStreamPart } from "ai";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lastStreamTextOptions: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lastGenerateTextOptions: any = null;

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    streamText: vi.fn((opts) => {
      lastStreamTextOptions = opts;
      return actual.streamText(opts);
    }),
    generateText: vi.fn((opts) => {
      lastGenerateTextOptions = opts;
      return actual.generateText(opts);
    }),
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let testDb: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let testSqlite: any;

vi.mock("@/db", () => ({
  get db() {
    return testDb;
  },
  get sqlite() {
    return testSqlite;
  },
}));

vi.mock("@/lib/ai/ai-sdk-devtools", () => ({
  getDevToolsInstance: vi.fn(),
}));

vi.mock("@/lib/ai/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/provider")>();
  const model = createScriptedChatModel({ text: "Hello AI SDK gaps test" });
  return {
    ...actual,
    chatModelForEntry: vi.fn().mockImplementation(() => model),
  };
});

import { POST as chatPost } from "@/app/api/chat/route";

function seedDoc(): RegistryDocument {
  const caps = {
    contextWindow: 128_000,
    maxOutputTokens: 4096,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportsToolCalls: true,
    supportsReasoning: false,
  } as ModelEntry["capabilities"];

  return {
    version: 1,
    providers: [
      {
        id: "server",
        kind: "openai-compatible",
        name: "This server",
        baseUrl: "http://registry-test.local/v1",
        apiKeyEnv: "PROVIDER_SERVER_API_KEY",
        models: [
          {
            modelId: "m1",
            displayName: "m1",
            isDefault: true,
            capabilities: caps,
            capabilitySources: {},
          },
        ],
      },
    ],
    embedding: undefined,
  };
}

describe("AI SDK Gaps Implementation (Chat Route)", () => {
  let dataDir: string;

  beforeEach(async () => {
    lastStreamTextOptions = null;
    lastGenerateTextOptions = null;
    streamRegistry.resetStreamRegistry();

    const sqlite = createTestDb(":memory:");
    sqlite.pragma("foreign_keys = ON");
    setupFtsAndTriggers(sqlite);
    testSqlite = sqlite;
    testDb = drizzle(sqlite, { schema });

    dataDir = await mkdtemp(join(tmpdir(), "ygg-gaps-"));
    setProviderConfigPathsForTest(dataDir);
    await saveRegistry(seedDoc());
    await writeSecretsEnv(
      new Map([["PROVIDER_SERVER_API_KEY", "sk-chat-gaps-test"]])
    );
  });

  afterEach(async () => {
    streamRegistry.resetStreamRegistry();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("passes toolChoice, activeTools, and toolOrder at top level of streamText", async () => {
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Hi", id: "u1", parts: [{ type: "text", text: "Hi" }] }],
        toolChoice: "required",
        activeTools: ["get_device_location"],
        toolOrder: ["get_device_location"],
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);

    expect(lastStreamTextOptions).toBeDefined();
    // 1. toolChoice at top level
    expect(lastStreamTextOptions.toolChoice).toBe("required");
    // 2. activeTools at top level
    expect(lastStreamTextOptions.activeTools).toEqual(["get_device_location"]);
    // 3. toolOrder at top level
    expect(lastStreamTextOptions.toolOrder).toEqual(["get_device_location"]);
  });

  it("defaults toolChoice, activeTools, and toolOrder when not explicitly specified", async () => {
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Hi", id: "u1", parts: [{ type: "text", text: "Hi" }] }],
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);

    expect(lastStreamTextOptions).toBeDefined();
    expect(lastStreamTextOptions.toolChoice).toBe("auto");
    expect(Array.isArray(lastStreamTextOptions.activeTools)).toBe(true);
    expect(Array.isArray(lastStreamTextOptions.toolOrder)).toBe(true);
  });

  it("passes abortSignal to streamText and aborts when cancelStream is called", async () => {
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chatId: "chat-abort-test",
        messages: [{ role: "user", content: "Hi", id: "u1", parts: [{ type: "text", text: "Hi" }] }],
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);

    expect(lastStreamTextOptions).toBeDefined();
    expect(lastStreamTextOptions.abortSignal).toBeDefined();
    expect(lastStreamTextOptions.abortSignal.aborted).toBe(false);

    // Consume the stream slightly to trigger consumeSseStream
    const reader = res.body?.getReader();
    await reader?.read();

    // Now cancel the stream via stream registry
    const activeStreams = streamRegistry.activeStreamIds();
    expect(activeStreams.length).toBeGreaterThan(0);
    const streamId = activeStreams[0].streamId;

    cancelStream(streamId);
    expect(lastStreamTextOptions.abortSignal.aborted).toBe(true);
    await reader?.cancel();
  });

  it("passes include options to streamText", async () => {
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Hi", id: "u1", parts: [{ type: "text", text: "Hi" }] }],
        include: {
          requestBody: true,
          requestMessages: true,
          rawChunks: true,
        },
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);

    expect(lastStreamTextOptions.include).toEqual({
      requestBody: true,
      requestMessages: true,
      rawChunks: true,
    });
  });

  it("wires onChunk callback to streamText", async () => {
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Hi", id: "u1", parts: [{ type: "text", text: "Hi" }] }],
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);

    expect(typeof lastStreamTextOptions.onChunk).toBe("function");

    // Call onChunk directly to verify it executes safely
    expect(() => {
      lastStreamTextOptions.onChunk({
        chunk: { type: "raw" } as TextStreamPart<Record<string, never>>,
      });
    }).not.toThrow();
  });

  it("passes telemetry with functionId and integrations to streamText", async () => {
    const customIntegration = { record: vi.fn() };
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Hi", id: "u1", parts: [{ type: "text", text: "Hi" }] }],
        telemetry: {
          functionId: "custom-chat-func",
          integrations: [customIntegration],
        },
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);

    expect(lastStreamTextOptions.telemetry).toBeDefined();
    expect(lastStreamTextOptions.telemetry.functionId).toBe("custom-chat-func");
    expect(Array.isArray(lastStreamTextOptions.telemetry.integrations)).toBe(true);
    expect(lastStreamTextOptions.telemetry.integrations.length).toBeGreaterThan(0);
  });

  it("supports generateText when stream: false is specified in main chat", async () => {
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stream: false,
        chatId: "chat-gen-test",
        messages: [{ role: "user", content: "Hello non-streaming", id: "u1", parts: [{ type: "text", text: "Hello non-streaming" }] }],
        toolChoice: "none",
        telemetry: {
          functionId: "my-gen-func",
        },
        include: {
          requestBody: true,
          requestMessages: true,
          responseBody: true,
        },
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");

    const json = await res.json();
    expect(json.text).toBe("Hello AI SDK gaps test");
    expect(json.finishReason).toBe("stop");
    expect(lastGenerateTextOptions).toBeDefined();
    expect(lastGenerateTextOptions.toolChoice).toBe("none");
    expect(lastGenerateTextOptions.telemetry.functionId).toBe("my-gen-func");
    expect(lastGenerateTextOptions.include).toEqual({
      requestBody: true,
      requestMessages: true,
      responseBody: true,
    });
  });
});
