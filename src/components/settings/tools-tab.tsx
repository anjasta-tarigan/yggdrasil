"use client";

import {
  CaretDoubleLeft,
  CaretDoubleRight,
  CaretLeft,
  CaretRight,
  Check,
  Lock,
  MagnifyingGlass,
  Plug,
  SlidersHorizontal,
  Wrench,
} from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { CustomToolsTab } from "@/components/settings/custom-tools-tab";
import {
  WEB_SEARCH_LABELS,
  WEB_SEARCH_PROVIDER_META,
} from "@/components/settings/shared";
import type { WebSearchProviderKind } from "@/lib/settings.client";
import { useMemo, useState } from "react";

/**
 * Tools tab — chat tool toggles. The web_search tool carries its own
 * provider configuration in a dialog opened from its row; the provider
 * setup (keys, URLs, fallback chain) is not a separate card.
 *
 * Row layout follows the app-wide list contract: content on the left,
 * status + controls on the right. Status uses the dot language
 * (success = ready, warning = cooling down, muted = not configured).
 */

export type ToolsTabProps = {
  tools: Array<{
    name: string;
    description: string;
    configured: boolean;
    requires: string | null;
    /** Current toggle state from the server (false = user disabled it). */
    enabled: boolean;
    /** False for protected tools the UI renders locked. */
    disableable: boolean;
  }> | null;
  webSearch: {
    providers: Array<{
      kind: WebSearchProviderKind;
      enabled: boolean;
      ready: boolean;
      coolingDown: boolean;
      keyCount?: number;
    }>;
    chain: WebSearchProviderKind[];
  } | null;
  /** Built-in tools also served by released MCP duplicates (row hints). */
  mcpDuplicates?: Array<{
    tool: string;
    servers: Array<{ name: string; exposedName: string; primary?: boolean }>;
  }>;
  wsForm: Record<
    WebSearchProviderKind,
    { enabled: boolean; apiKey: string; apiKeys: Array<{ id: string; configured: true }>; removeApiKeyIds: string[]; baseUrl: string }
  >;
  updateWsForm: (
    kind: WebSearchProviderKind,
    patch: Partial<ToolsTabProps["wsForm"][WebSearchProviderKind]>
  ) => void;
  wsSaved: boolean;
  wsSaveError: string | null;
  saveWebSearch: () => Promise<void>;
  /** Flip one tool's enabled flag and persist immediately (auto-save
   *  with rollback on failure). */
  toggleTool: (name: string, enabled: boolean) => void;
  toolsSaved: boolean;
  toolsSaveError: string | null;
};

/** Status dot colors for a web search provider row. */
function wsDotClass(ready: boolean, coolingDown: boolean): string {
  if (coolingDown) return "bg-warning";
  if (ready) return "bg-success";
  return "bg-muted-foreground/40";
}

/** Props for the shared provider configuration body. */
type WsConfigProps = Pick<
  ToolsTabProps,
  | "webSearch"
  | "wsForm"
  | "updateWsForm"
  | "wsSaved"
  | "wsSaveError"
  | "saveWebSearch"
>;

/**
 * Web search provider configuration — provider rows with dots, badges,
 * key/URL inputs and the numbered fallback chain. Rendered inside the
 * web_search tool's Configure dialog.
 */
function WebSearchConfigBody({
  webSearch,
  wsForm,
  updateWsForm,
  wsSaved,
  wsSaveError,
  saveWebSearch,
}: WsConfigProps) {
  return (
    <div className="flex flex-col gap-3">
      <ul className="space-y-2">
        {WEB_SEARCH_PROVIDER_META.map((meta) => {
          const status = webSearch?.providers.find(
            (p) => p.kind === meta.kind
          );
          const form = wsForm[meta.kind];
          const badge = status?.coolingDown
            ? { label: "Cooling down", variant: "outline" as const }
            : status?.ready
              ? { label: "Ready", variant: "secondary" as const }
              : {
                  label: meta.needsUrl ? "Needs URL" : "Missing key",
                  variant: "outline" as const,
                };
          return (
            <li className="flex flex-col gap-3 rounded-lg border p-3" key={meta.kind}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`inline-block size-2 shrink-0 rounded-full ${wsDotClass(status?.ready ?? false, status?.coolingDown ?? false)}`}
                  />
                  <FieldLabel className="cursor-pointer" htmlFor={`ws-${meta.kind}`}>
                    {meta.label}
                  </FieldLabel>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                  <Switch
                    checked={form.enabled}
                    id={`ws-${meta.kind}`}
                    onCheckedChange={(checked) =>
                      updateWsForm(meta.kind, { enabled: checked })
                    }
                  />
                </div>
              </div>
              {form.enabled && (
                <Field>
                  {meta.needsUrl ? (
                    <>
                      <FieldLabel htmlFor={`ws-${meta.kind}-url`}>
                        SearXNG URL
                      </FieldLabel>
                      <Input
                        id={`ws-${meta.kind}-url`}
                        onChange={(e) =>
                          updateWsForm(meta.kind, {
                            baseUrl: e.target.value,
                          })
                        }
                        placeholder="http://localhost:8080"
                        value={form.baseUrl}
                      />
                      <FieldDescription>
                        SearXNG instance URL — enable the JSON format on the
                        instance (search.formats: [html, json]).{" "}
                        {meta.envHint}.
                      </FieldDescription>
                    </>
                  ) : (
                    <>
                      <FieldLabel htmlFor={`ws-${meta.kind}-key`}>
                        Add API key
                      </FieldLabel>
                      <Input
                        id={`ws-${meta.kind}-key`}
                        onChange={(e) =>
                          updateWsForm(meta.kind, {
                            apiKey: e.target.value,
                          })
                        }
                        placeholder="Enter another API key"
                        type="password"
                        value={form.apiKey}
                      />
                      <FieldDescription>{meta.envHint}. Keys rotate across searches; rejected or rate-limited keys cool down individually.</FieldDescription>
                    </>
                  )}
                </Field>
              )}
              {!meta.needsUrl && form.apiKeys.map((key, index) => (
                <div className="flex items-center justify-between gap-2 text-xs" key={key.id}>
                  <span className="text-muted-foreground">API key {index + 1}{form.removeApiKeyIds.includes(key.id) ? " (will be removed)" : " configured"}</span>
                  <Button
                    aria-label={`Remove ${meta.label} API key ${index + 1}`}
                    disabled={form.removeApiKeyIds.includes(key.id)}
                    onClick={() => updateWsForm(meta.kind, { removeApiKeyIds: [...form.removeApiKeyIds, key.id] })}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >Remove</Button>
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {webSearch && (
        <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
          Fallback order:
          {webSearch.chain.length > 0 ? (
            webSearch.chain.map((kind, i) => (
              <span className="flex items-center gap-1.5" key={kind}>
                {i > 0 && <span aria-hidden="true">→</span>}
                <Badge variant="outline">
                  {i + 1} {WEB_SEARCH_LABELS[kind]}
                </Badge>
              </span>
            ))
          ) : (
            <span>no provider ready</span>
          )}
        </p>
      )}

      <div className="flex items-center gap-3">
        <Button onClick={() => void saveWebSearch()} type="button">
          {wsSaved ? <Check className="size-4" /> : null}
          {wsSaved ? "Saved" : "Save web search settings"}
        </Button>
        {wsSaveError ? (
          <p className="text-destructive text-xs">{wsSaveError}</p>
        ) : null}
      </div>
    </div>
  );
}

export function ToolsTab({
  tools,
  webSearch,
  mcpDuplicates,
  wsForm,
  updateWsForm,
  wsSaved,
  wsSaveError,
  saveWebSearch,
  toggleTool,
  toolsSaved,
  toolsSaveError,
}: ToolsTabProps) {
  const [customToolsOpen, setCustomToolsOpen] = useState(true);
  const [filter, setFilter] = useState("");
  const [wsDialogOpen, setWsDialogOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(6);

  const PAGE_SIZE_OPTIONS = [6, 12, 24];

  // Released MCP duplicates indexed by the built-in they replace or
  // accompany, for the per-row hint.
  const duplicatesByTool = useMemo(() => {
    const map = new Map<
      string,
      Array<{ name: string; exposedName: string; primary?: boolean }>
    >();
    for (const entry of mcpDuplicates ?? []) {
      map.set(entry.tool, entry.servers);
    }
    return map;
  }, [mcpDuplicates]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q || !tools) return tools ?? [];
    return tools.filter((tool) =>
      `${tool.name} ${tool.description}`.toLowerCase().includes(q)
    );
  }, [filter, tools]);

  const totalItems = visible.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);

  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const pagedTools = useMemo(() => {
    return visible.slice(startIndex, endIndex);
  }, [visible, startIndex, endIndex]);

  const enabledCount = useMemo(
    () => (tools ?? []).filter((t) => t.enabled).length,
    [tools]
  );
  const protectedCount = useMemo(
    () => (tools ?? []).filter((t) => !t.disableable).length,
    [tools]
  );

  return (
    <>
      {/* ── Chat tools ─────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Wrench className="size-4" />
            Chat tools{" "}
            {tools && (
              <span className="font-normal text-muted-foreground">
                ({tools.length})
              </span>
            )}
          </CardTitle>
          <CardDescription>
            {tools
              ? `${enabledCount} enabled · ${protectedCount} protected. Toggle each tool the assistant may call; disabled tools are hidden from the model.`
              : "Toggle each tool the assistant may call."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {tools && tools.length > 0 && (
            <div className="relative w-full sm:w-64">
              <MagnifyingGlass className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Filter tools"
                className="pl-8"
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter tools…"
                value={filter}
              />
            </div>
          )}

          {tools === null && (
            <div className="space-y-2" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div className="rounded-lg border p-3" key={i}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="h-4 w-32 rounded-sm bg-muted" />
                      <div className="h-3 w-52 rounded-sm bg-muted/80" />
                    </div>
                    <div className="h-5 w-14 rounded-sm bg-muted" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {tools !== null && visible.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center">
              <p className="font-medium text-sm">No tools match</p>
              <p className="text-muted-foreground text-xs">
                Nothing matches “{filter.trim()}”.
              </p>
            </div>
          )}

          {visible.length > 0 && (
            <>
              <ul className="space-y-2">
                {pagedTools.map((tool) => (
                  <li
                    className={
                      tool.enabled
                        ? "flex items-center justify-between gap-3 rounded-lg border p-3"
                        : "flex items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/20 p-3 opacity-75"
                    }
                    key={tool.name}
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium text-sm">
                        <span className="truncate">{tool.name}</span>
                        {tool.requires && (
                          <span className="text-muted-foreground text-xs">
                            requires {tool.requires}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-muted-foreground text-xs">
                        {tool.description}
                      </p>
                      {(() => {
                        const servers = duplicatesByTool.get(tool.name);
                        if (!servers || servers.length === 0) return null;
                        const primary = servers.find((server) => server.primary);
                        const alternatives = servers.filter((server) => !server.primary);
                        // The builtin is off but an MCP duplicate carries the
                        // capability — say so, with the exact tool name.
                        return (
                          <p className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                            <Plug className="shrink-0 size-3.5 text-success" />
                            <span>
                              {primary
                                ? `Routed through primary MCP provider ${primary.name}`
                                : tool.enabled
                                ? "Also available via MCP:"
                                : "Disabled here, served by MCP:"}{" "}
                              {(primary ? alternatives : servers).map((s, i) => (
                                <span key={s.exposedName}>
                                  {(i > 0 || primary) && (i > 0 ? ", " : primary && alternatives.length ? " Additional tools: " : "")}
                                  <code>{s.exposedName}</code>
                                </span>
                              ))}
                            </span>
                          </p>
                        );
                      })()}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={tool.configured ? "secondary" : "outline"}>
                        {tool.configured ? "Ready" : "Missing key"}
                      </Badge>
                      {tool.name === "web_search" && (
                        <Button
                          aria-label="Configure web search providers"
                          onClick={() => setWsDialogOpen(true)}
                          size="icon-sm"
                          type="button"
                          variant="ghost"
                        >
                          <SlidersHorizontal className="size-4" />
                        </Button>
                      )}
                      {tool.disableable ? (
                        <Switch
                          aria-label={`Toggle tool ${tool.name}`}
                          checked={tool.enabled}
                          id={`tool-${tool.name}`}
                          onCheckedChange={(checked) =>
                            toggleTool(tool.name, checked)
                          }
                        />
                      ) : (
                        <span
                          className="flex size-7 items-center justify-center text-muted-foreground"
                          title="Protected tool — always on"
                        >
                          <Lock className="size-4" />
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              {/* Pagination controls */}
              <div
                className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-border/60 pt-3 text-xs"
                data-testid="tools-pagination"
              >
                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <span>
                    Showing <strong className="font-medium text-foreground">{startIndex + 1}</strong>–<strong className="font-medium text-foreground">{endIndex}</strong> of{" "}
                    <strong className="font-medium text-foreground">{totalItems}</strong> tools
                  </span>
                  {totalItems > PAGE_SIZE_OPTIONS[0] && (
                    <div className="flex items-center gap-1.5 ml-2">
                      <span className="text-[11px] text-muted-foreground">Per page:</span>
                      <div className="flex items-center gap-1">
                        {PAGE_SIZE_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            aria-pressed={pageSize === opt}
                            onClick={() => {
                              setPageSize(opt);
                              setPage(1);
                            }}
                            className={`h-6 px-1.5 rounded text-[11px] font-medium transition-colors ${
                              pageSize === opt
                                ? "bg-muted font-semibold text-foreground border border-border/50"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => setPage(1)}
                      disabled={currentPage <= 1}
                      aria-label="First page of tools"
                      title="First page"
                    >
                      <CaretDoubleLeft className="size-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage <= 1}
                      aria-label="Previous page of tools"
                      title="Previous page"
                    >
                      <CaretLeft className="size-3.5" />
                    </Button>

                    <div className="flex items-center gap-1 px-1">
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => {
                        if (totalPages > 5) {
                          const isFirst = p === 1;
                          const isLast = p === totalPages;
                          const isNear = Math.abs(p - currentPage) <= 1;
                          if (!isFirst && !isLast && !isNear) {
                            if (p === 2 || p === totalPages - 1) {
                              return (
                                <span key={p} className="px-1 text-muted-foreground">
                                  …
                                </span>
                              );
                            }
                            return null;
                          }
                        }

                        return (
                          <Button
                            key={p}
                            variant={p === currentPage ? "default" : "ghost"}
                            size="icon-sm"
                            onClick={() => setPage(p)}
                            aria-label={`Go to page ${p} of tools`}
                            aria-current={p === currentPage ? "page" : undefined}
                            className="size-7 text-xs font-mono"
                          >
                            {p}
                          </Button>
                        );
                      })}
                    </div>

                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={currentPage >= totalPages}
                      aria-label="Next page of tools"
                      title="Next page"
                    >
                      <CaretRight className="size-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => setPage(totalPages)}
                      disabled={currentPage >= totalPages}
                      aria-label="Last page of tools"
                      title="Last page"
                    >
                      <CaretDoubleRight className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}

          <div className="flex items-center gap-3 pt-1 text-muted-foreground text-xs">
            {/* Toggles save automatically when flipped; this line only
                reports save failures so a switch never silently lies. */}
            {toolsSaveError ? (
              <p className="text-destructive">{toolsSaveError}</p>
            ) : toolsSaved ? (
              <p className="flex items-center gap-1.5">
                <Check className="size-3.5" />
                Saved automatically
              </p>
            ) : (
              <p>Changes save automatically</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Custom Tools collapsible section ────────────────────── */}
      <Collapsible open={customToolsOpen} onOpenChange={setCustomToolsOpen} className="space-y-2">
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="flex items-center gap-2 px-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <CaretRight
              className={`size-3.5 transition-transform duration-200 ${customToolsOpen ? "rotate-90" : ""}`}
            />
            <span>Custom Tools</span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CustomToolsTab />
        </CollapsibleContent>
      </Collapsible>

      {/* ── Web search provider configuration dialog ──────────── */}
      <Dialog onOpenChange={setWsDialogOpen} open={wsDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Web search providers</DialogTitle>
            <DialogDescription>
              The web_search tool tries enabled providers in priority order and
              automatically falls back when one fails or returns nothing. A
              provider that hits a quota or auth error is put on a 15-minute
              cooldown so an exhausted key is not hammered on every search.
            </DialogDescription>
          </DialogHeader>
          <WebSearchConfigBody
            saveWebSearch={saveWebSearch}
            updateWsForm={updateWsForm}
            webSearch={webSearch}
            wsForm={wsForm}
            wsSaveError={wsSaveError}
            wsSaved={wsSaved}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
