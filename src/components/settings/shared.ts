import type { WebSearchProviderKind } from "@/lib/settings.client";

/**
 * Shared constants and pure helpers for the Settings page. One module
 * so the shell and the tab components stay in sync (labels, web-search
 * metadata, formatters) without circular imports.
 */

/** The settings tabs in switcher order, with short labels. */
import type { ComponentType } from "react";
import {
  Cpu,
  Database,
  Funnel,
  Gear,
  Info,
  Plugs,
  Terminal,
  Wrench,
} from "@phosphor-icons/react";

type TabIcon = ComponentType<{ className?: string }>;

export const SETTINGS_TABS = [
  { value: "general", label: "General", icon: Gear },
  { value: "provider", label: "Providers", icon: Plugs },
  { value: "embedding", label: "Embedding", icon: Cpu },
  { value: "reranker", label: "Reranker", icon: Funnel },
  { value: "database", label: "Database", icon: Database },
  { value: "tools", label: "Tools", icon: Wrench },
  { value: "projects", label: "Projects", icon: Terminal },
  { value: "about", label: "About", icon: Info },
] as const satisfies ReadonlyArray<{
  value: string;
  label: string;
  icon: TabIcon;
}>;

export type SettingsTab = (typeof SETTINGS_TABS)[number]["value"];

/** Intro paragraph shown under the tab bar for the active section. */
export const SETTINGS_TAB_INTROS: Record<SettingsTab, string> = {
  general: "Theme preference and general assistant behavior.",
  provider:
    "Every provider you add becomes active immediately — all of their models appear grouped in the chat model selector.",
  embedding:
    "Embeddings power vector memory search. Memories remain text-searchable while the embedding endpoint is unavailable, and are backfilled when it returns.",
  reranker:
    "Cross-encoder reranking refines memory retrieval by scoring candidate relevance. Discovered local ONNX models run entirely on-device.",
  database:
    "Conversations, settings and memories persist in a local SQLite database on this server. Statistics are read live from the database file.",
  tools:
    "Toggle the tools the assistant may call, and configure the web_search provider chain.",
  projects:
    "Configure which model provider and model the Projects coding harness (Cline) uses, plus an optional custom base URL and API key.",
  about: "About this Alya instance.",
};

/** Display metadata for the web search providers in priority order. */
export const WEB_SEARCH_PROVIDER_META: Array<{
  kind: WebSearchProviderKind;
  label: string;
  /** SearXNG needs an instance URL; the others need an API key. */
  needsUrl: boolean;
  envHint: string;
}> = [
  {
    kind: "exa",
    label: "Exa",
    needsUrl: false,
    envHint: "Falls back to EXA_API_KEY when empty",
  },
  {
    kind: "firecrawl",
    label: "Firecrawl",
    needsUrl: false,
    envHint: "Falls back to FIRECRAWL_API_KEY when empty",
  },
  {
    kind: "searxng",
    label: "SearXNG (self-hosted)",
    needsUrl: true,
    envHint: "Falls back to SEARXNG_BASE_URL when empty",
  },
];

export const WEB_SEARCH_LABELS: Record<WebSearchProviderKind, string> = {
  exa: "Exa",
  firecrawl: "Firecrawl",
  searxng: "SearXNG",
};

/** Human labels for cognitive job types in the last-run list. */
export const COGNITIVE_JOB_LABELS: Record<string, string> = {
  ingest_turn: "Turn ingestion",
  reflect_turn: "Reflection",
  sleep_consolidation: "Light sleep",
  dream_graph_discovery: "Dream cycle",
  decay_sweep: "Deep sleep sweep",
  scheduled_reminder: "Reminders",
};

export const MAINTENANCE_LABELS: Record<
  "light_sleep" | "dream_cycle" | "decay_sweep",
  string
> = {
  light_sleep: "Light sleep",
  dream_cycle: "Dream cycle",
  decay_sweep: "Deep sleep sweep",
};

export function formatIsoLocal(iso: string | null | undefined): string {
  if (!iso) return "never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "never";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const value = bytes / 1024 ** i;
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/** Locale-grouped integer ("12,345"). */
export function formatCount(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString() : "—";
}

/**
 * Maintenance timing aggregates served by GET /api/maintenance/diagnostics.
 * Timings are parsed back out of the syslog lines the maintenance functions
 * already emit, so the panel can never drift from what was recorded.
 */
export interface DatabaseDiagnostics {
  metrics: {
    totalOperations: number;
    slowOperations: number;
    avgDurationMs: number;
    maxDurationMs: number;
  };
  slowOperations: Array<{
    kind: string;
    durationMs: number;
    detail: string;
    at: string;
  }>;
}
