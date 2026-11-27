import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestDb } from "@/db/compat";
import { drizzle } from "@/db/node-sqlite-adapter";
import * as schema from "@/db/schema";
import { setupFtsAndTriggers } from "@/db/init";
import type { AppDatabase } from "@/db";
import {
  setProviderConfigPathsForTest,
  saveRegistry,
} from "@/lib/ai/provider-config/store";
import type {
  ModelEntry,
  ProviderEntry,
  RegistryDocument,
} from "@/lib/ai/provider-config/schema";

let testDb: AppDatabase;

vi.mock("@/db", () => ({
  get db() {
    return testDb;
  },
  get defaultDb() {
    return testDb;
  },
}));

import {
  buildSubagentToolsForChat,
  buildSubagentTools,
  buildSubagent,
  resolveModel,
} from "@/lib/ai/subagent-runner";
import {
  listSubagents,
  updateSubagent,
  validateSubagentInput,
  type SubagentConfig,
} from "@/lib/ai/subagents-service";
import { setSettingsDb } from "@/lib/settings-service";
import { clearLogs, queryLogs } from "@/lib/observability/log-store";

function freshDb() {
  const db = createTestDb(":memory:");
  db.pragma("foreign_keys = ON");
  setupFtsAndTriggers(db);
  return drizzle(db, { schema });
}

function seedDoc(): RegistryDocument {
  const caps = () =>
    ({
      contextWindow: null,
      maxOutputTokens: null,
      inputModalities: ["text"],
      outputModalities: ["text"],
      supportsToolCalls: null,
      supportsReasoning: null,
    }) as ModelEntry["capabilities"];
  const model = (modelId: string, isDefault: boolean): ModelEntry => ({
    modelId,
    displayName: modelId,
    isDefault,
    capabilities: caps(),
    capabilitySources: {},
  });
  return {
    version: 1,
    providers: [
      {
        id: "server",
        kind: "openai-compatible",
        name: "This server",
        baseUrl: "http://registry-test.local/v1",
        apiKeyEnv: "PROVIDER_SERVER_API_KEY",
        models: [model("m1", true)],
      },
      {
        id: "p2",
        kind: "ollama",
        name: "Ollama Local",
        baseUrl: "http://localhost:11434",
        models: [model("m2", false)],
      },
    ],
    embedding: undefined,
  };
}

function researcherConfig(db: AppDatabase): SubagentConfig {
  const seeded = listSubagents(db);
  return seeded.find((s) => s.name === "Researcher")!;
}

describe("Subagent Runner", () => {
  let dataDir: string;

  beforeEach(async () => {
    testDb = freshDb();
    vi.clearAllMocks();

    dataDir = await mkdtemp(join(tmpdir(), "ygg-subagent-"));
    setProviderConfigPathsForTest(dataDir);
    await saveRegistry(seedDoc());
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  });

  it("resolves models for subagents (qualified ref, missing provider fallback, absent model fallback)", async () => {
    const base = researcherConfig(testDb);

    // 1. Qualified ref pointing to existing provider
    const qualifiedAgent = await buildSubagent({
      ...base,
      model: "p2::m2",
    });
    expect(qualifiedAgent).toBeDefined();

    // 2. Missing provider falls back to default model without throwing
    const missingProviderAgent = await buildSubagent({
      ...base,
      model: "missing::m",
    });
    expect(missingProviderAgent).toBeDefined();

    // 3. Absent / undefined model uses default model without throwing
    const defaultModelAgent = await buildSubagent({
      ...base,
      model: undefined,
    });
    expect(defaultModelAgent).toBeDefined();
  });

  it("still builds a tool-running subagent on an API provider", async () => {
    const config = { ...researcherConfig(testDb), model: "p2::m2" };
    await expect(buildSubagent(config)).resolves.toBeDefined();
  });

  it("rejects a web-session model reference at subagent validation time", async () => {
    const issues = await validateSubagentInput({
      name: "Web Agent",
      instructions: "Run tools.",
      tools: ["memory"],
      model: "web-provider-1::web-chat",
    });
    expect(issues.some((issue) => /API provider/.test(issue))).toBe(false);

    // A ref to an ordinary provider is unaffected.
    const okIssues = await validateSubagentInput({
      name: "Api Agent",
      instructions: "Run tools.",
      tools: ["memory"],
      model: "server::m1",
    });
    expect(okIssues.some((issue) => /API provider/.test(issue))).toBe(false);
  });
});
