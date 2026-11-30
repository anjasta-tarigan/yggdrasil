"use client";

import { useEffect, useState } from "react";
import {
  ArrowClockwise,
  Brain,
  CaretRight,
  Check,
  CheckCircle,
  Cpu,
  Database,
  FileText,
  Headphones,
  Image as ImageIcon,
  MagnifyingGlass,
  MapPin,
  NavigationArrow,
  PencilSimple,
  Plus,
  ShieldCheck,
  Trash,
  Video,
  Warning,
  Wrench,
  X,
} from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Switch } from "@/components/ui/switch";
import { useDeviceLocation } from "@/hooks/use-device-location";
import { formatTokenCount } from "@/components/settings/model-form";
import { ModelBrowserDialog } from "@/components/settings/model-browser-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  COGNITIVE_JOB_LABELS,
  type DatabaseDiagnostics,
  formatBytes,
  formatCount,
  formatIsoLocal,
} from "@/components/settings/shared";
import type { ProviderConfig } from "@/lib/settings.client";
import {
  getHarnessSettings,
  getProviders,
  PROVIDERS_CHANGED_EVENT,
  saveHarnessSettings,
  type HarnessSettings,
} from "@/lib/settings.client";
import { getHarnessAutoTrust, saveHarnessAutoTrust, HARNESS_AUTO_TRUST_EVENT } from "@/lib/settings.client";
import type { ModelEntry } from "@/lib/ai/provider-config/schema";
import type { RunnerStatus, PlannedServer } from "@/lib/llama/types";
import { MODEL_DEFAULT_CTX } from "@/lib/llama/types";

// ── Small presentational helpers ──

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="truncate font-medium text-right" title={value}>
        {value}
      </span>
    </div>
  );
}

function StatusDot({ ok }: { ok: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-destructive"}`}
    />
  );
}

function formatCtxOrOut(val: number | null | undefined): string | null {
  return formatTokenCount(val);
}

/**
 * Card for the "Harness Auto-Trust" setting.
 * When enabled, the project harness runs in trusted mode automatically
 * (no manual trust approval needed for shell commands or file writes),
 * except for QnA operations which always require approval.
 */
function HarnessAutoTrustCard() {
  const [enabled, setEnabled] = useState(getHarnessAutoTrust());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Listen for changes from other components/tabs.
    const handler = () => setEnabled(getHarnessAutoTrust());
    window.addEventListener(HARNESS_AUTO_TRUST_EVENT, handler);
    return () => window.removeEventListener(HARNESS_AUTO_TRUST_EVENT, handler);
  }, []);

  const handleToggle = async (checked: boolean) => {
    setSaving(true);
    setError(null);
    try {
      await saveHarnessAutoTrust(checked);
      setEnabled(checked);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update setting");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              Project Harness Auto-Trust
            </CardTitle>
            <CardDescription>
              When enabled, the project harness runs in trusted mode automatically —
              shell commands and file writes execute without manual approval. Destructive
              operations and QnA still require confirmation via the tool-approval policy.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Switch
              id="harness-auto-trust"
              aria-label="Toggle harness auto-trust mode"
              checked={enabled}
              onCheckedChange={handleToggle}
              disabled={saving}
            />
          </div>
        </div>
        {error && (
          <CardContent className="pt-0">
            <p className="text-xs text-destructive">{error}</p>
          </CardContent>
        )}
      </CardHeader>
    </Card>
  );
}

// ── Tab components ──

export function GeneralTab() {
  const loc = useDeviceLocation();
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);

  async function handleSetManual(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    const ok = await loc.setManualLocation(searchQuery);
    setSearching(false);
    if (ok) {
      setSearchQuery("");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* ── Appearance Card ── */}
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>
            Theme preference applies immediately and is remembered on this device.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ThemeToggle />
        </CardContent>
      </Card>

      {/* ── Harness Auto-Trust Card ── */}
      <HarnessAutoTrustCard />

      {/* ── Device Location Card ── */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2">
                <MapPin className="size-4 text-primary" />
                Device Location
              </CardTitle>
              <CardDescription>
                Allow the assistant to use your physical location for weather, nearby places, navigation, and time-aware queries without missing.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Switch
                id="location-toggle"
                aria-label="Toggle device location sharing"
                checked={loc.enabled}
                onCheckedChange={loc.toggleLocation}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-0">
          {loc.enabled ? (
            <div className="rounded-lg border border-border/70 bg-muted/30 p-3.5 space-y-3.5 text-xs">
              {/* Mode Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3">
                <div className="flex items-center gap-1.5 p-0.5 rounded-md bg-muted border border-border/60">
                  <button
                    type="button"
                    aria-pressed={loc.mode === "gps"}
                    onClick={() => loc.setMode("gps")}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      loc.mode === "gps"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <NavigationArrow className="size-3.5" />
                    Auto-detect (GPS)
                  </button>
                  <button
                    type="button"
                    aria-pressed={loc.mode === "manual"}
                    onClick={() => loc.setMode("manual")}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      loc.mode === "manual"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <MapPin className="size-3.5" />
                    Custom / Manual
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-medium text-muted-foreground">Source:</span>
                  {loc.source === "manual_override" ? (
                    <Badge variant="outline" className="text-primary border-primary/30 bg-primary/10">
                      Manual Exact Location
                    </Badge>
                  ) : loc.status === "requesting" ? (
                    <Badge variant="outline" className="text-warning border-warning/30 bg-warning/10">
                      Requesting GPS…
                    </Badge>
                  ) : loc.status === "granted" && loc.coordinates ? (
                    <Badge variant="outline" className="text-success border-success/30 bg-success/10">
                      Device GPS Sensor
                    </Badge>
                  ) : loc.status === "denied" ? (
                    <Badge variant="outline" className="text-destructive border-destructive/30 bg-destructive/10">
                      Permission Denied
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">
                      Network IP Approximation
                    </Badge>
                  )}

                  {loc.mode === "gps" && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void loc.refreshLocation(false)}
                      disabled={loc.status === "requesting"}
                      className="h-7 text-xs gap-1.5 ml-1"
                    >
                      <ArrowClockwise className={`size-3.5 ${loc.status === "requesting" ? "animate-spin" : ""}`} />
                      Refresh
                    </Button>
                  )}
                </div>
              </div>

              {/* Manual search input */}
              {loc.mode === "manual" && (
                <form onSubmit={handleSetManual} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <MagnifyingGlass className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                      <Input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="e.g. Banyuning, Bali or Singaraja, Bali"
                        className="pl-8 h-8 text-xs font-mono"
                        disabled={searching}
                      />
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={searching || !searchQuery.trim()}
                      className="h-8 text-xs"
                    >
                      {searching ? "Searching…" : "Set Location"}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Set your exact physical location when your desktop browser or ISP gateway routes through another city (like Java or Surakarta).
                  </p>
                </form>
              )}

              {loc.error && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                  {loc.error}
                </div>
              )}

              {loc.coordinates && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div className="flex flex-col gap-0.5 rounded-md border border-border/50 bg-background/50 p-2">
                    <span className="text-[11px] text-muted-foreground font-medium">Coordinates</span>
                    <span className="font-mono text-xs text-foreground font-semibold">
                      {loc.coordinates.latitude.toFixed(4)}°, {loc.coordinates.longitude.toFixed(4)}°
                    </span>
                    {loc.coordinates.accuracyMeters && (
                      <span className="text-[11px] text-muted-foreground">
                        Accuracy: ±{Math.round(loc.coordinates.accuracyMeters)}m
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col gap-0.5 rounded-md border border-border/50 bg-background/50 p-2">
                    <span className="text-[11px] text-muted-foreground font-medium">Address / Region</span>
                    <span className="text-xs text-foreground font-medium truncate" title={loc.address?.formatted || undefined}>
                      {loc.address?.city
                        ? [loc.address.city, loc.address.region, loc.address.country].filter(Boolean).join(", ")
                        : loc.address?.formatted || "Resolving address…"}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Timezone: {loc.timezone}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Location sharing is disabled. When queries require geographical context, the assistant falls back to approximate IP network location or system timezone.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export type ProviderTabProps = {
  providers: ProviderConfig[];
  addOllama: () => void;
  addGguf: () => void;
  ollamaBusy: boolean;
  ollamaError: string | null;
  openaiFormOpen: boolean;
  setOpenaiFormOpen: (open: boolean) => void;
  oaName: string;
  setOaName: (name: string) => void;
  oaBaseUrl: string;
  setOaBaseUrl: (url: string) => void;
  oaApiKey: string;
  setOaApiKey: (key: string) => void;
  oaBusy: boolean;
  oaError: string | null;
  setOaError: (error: string | null) => void;
  addOpenaiProvider: () => void;
  addNimProvider?: () => void;
  deleteProvider: (id: string) => void;
  editProvider?: (provider: ProviderConfig) => void;
  addModel?: (providerId: string) => void;
  editModel?: (providerId: string, model: ModelEntry) => void;
  deleteModel?: (providerId: string, modelId: string) => void;
};

export function ProviderTab({
  providers,
  addOllama,
  addGguf,
  ollamaBusy,
  ollamaError,
  openaiFormOpen,
  setOpenaiFormOpen,
  oaName,
  setOaName,
  oaBaseUrl,
  setOaBaseUrl,
  oaApiKey,
  setOaApiKey,
  oaBusy,
  oaError,
  setOaError,
  addOpenaiProvider,
  addNimProvider,
  deleteProvider,
  editProvider,
  addModel,
  editModel,
  deleteModel,
}: ProviderTabProps) {
  // Destructive deletes need a confirm step: removing a provider takes every
  // model with it, so a misclick on the ghost trash icon is unrecoverable.
  const [confirmDeleteProvider, setConfirmDeleteProvider] =
    useState<ProviderConfig | null>(null);
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<{
    providerId: string;
    modelId: string;
    displayName: string;
  } | null>(null);
  // Web Providers are listed in their own section (Spec §10.1), never as API
  // providers — discovery registers the DeepSeek Web entry in the same
  // registry, so without this split it would also appear below as if it were a
  // key-based provider.
  const apiProviders = providers.filter(
    (provider) => provider.kind !== "web-session"
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Providers</CardTitle>
        <CardDescription>
          Every provider you add becomes active immediately — all of their
          models appear grouped in the chat model selector.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {apiProviders.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No extra providers yet. Add Ollama or any OpenAI-compatible
            endpoint below.
          </p>
        ) : (
          apiProviders.map((provider) => {
            const models = provider.models ?? [];
            return (
              <Collapsible
                className="flex flex-col rounded-lg border"
                key={provider.id}
              >
                {/* Cards start collapsed so a long provider list stays
                    scannable; the header carries the model count, which is the
                    signal you need before deciding to expand. The header row
                    holds two separate controls, never nested: the trigger (a
                    real <button>) toggles the models list, and the edit/remove
                    buttons sit beside it. Wrapping the whole row in the trigger
                    would nest <button> in <button>, which is invalid HTML and
                    breaks hydration. */}
                <div className="flex items-center gap-2 p-4">
                  <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                    <CaretRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 font-medium text-sm">
                        <span className="truncate" title={provider.name}>{provider.name}</span>
                        <Badge
                          variant="outline"
                          className={
                            provider.kind === "gguf-model"
                              ? "text-success border-success/30 bg-success/10"
                              : undefined
                          }
                        >
                          {provider.kind === "ollama"
                            ? "Ollama"
                            : provider.kind === "gguf-model"
                              ? "GGUF"
                              : "OpenAI-compatible"}
                        </Badge>
                      </p>
                      <p className="truncate text-muted-foreground text-xs" title={provider.baseUrl}>
                        {provider.baseUrl}
                      </p>
                    </div>
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {models.length}{" "}
                      {models.length === 1 ? "model" : "models"}
                    </span>
                  </CollapsibleTrigger>
                  <div className="flex shrink-0 items-center gap-1">
                    {editProvider && (
                      <Button
                        aria-label={`Edit ${provider.name}`}
                        onClick={() => editProvider(provider)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <PencilSimple className="size-4" />
                      </Button>
                    )}
                    <Button
                      aria-label={`Remove ${provider.name}`}
                      onClick={() => setConfirmDeleteProvider(provider)}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive/10"
                    >
                      <Trash className="size-4" />
                    </Button>
                  </div>
                </div>

                {/* Models Section */}
                <CollapsibleContent className="data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0">
                  <div className="flex flex-col gap-2 border-t p-4 pt-3">
                    <div className="flex items-center justify-between">
                      {/* The count lives in the header (it is the signal for
                          whether expanding is worth it while collapsed), so
                          repeating it here would just be noise. */}
                      <p className="font-semibold text-xs text-muted-foreground">
                        Models
                      </p>
                      <Button
                        aria-label={`Add model to ${provider.name}`}
                        onClick={() => addModel?.(provider.id)}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <Plus className="size-3.5" />
                        Add model
                      </Button>
                    </div>

                  {models.length === 0 ? (
                    <p className="text-muted-foreground text-xs">
                      No models added yet.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {models.map((m) => {
                        const ctxStr = formatCtxOrOut(m.capabilities?.contextWindow);
                        const outStr = formatCtxOrOut(m.capabilities?.maxOutputTokens);
                        const sources = m.capabilitySources ?? {};
                        const firstSource = Object.values(sources)[0];

                        return (
                          <div
                            className="flex items-center justify-between gap-2 rounded-md bg-muted/40 p-2.5 text-xs"
                            key={m.modelId}
                          >
                            <div className="flex min-w-0 flex-col gap-1">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground truncate" title={m.displayName}>
                                  {m.displayName}
                                </span>
                                {m.modelId !== m.displayName && (
                                  <span className="truncate text-muted-foreground text-[11px]" title={m.modelId}>
                                    ({m.modelId})
                                  </span>
                                )}
                                {m.isDefault && (
                                  <Badge variant="secondary">Default</Badge>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {ctxStr && (
                                  <Badge variant="outline">{ctxStr} ctx</Badge>
                                )}
                                {outStr && (
                                  <Badge variant="outline">{outStr} out</Badge>
                                )}
                                {m.capabilities?.supportsToolCalls && (
                                  <Badge className="gap-1" variant="outline">
                                    <Wrench className="size-3" /> Tools
                                  </Badge>
                                )}
                                {m.capabilities?.supportsReasoning && (
                                  <Badge className="gap-1" variant="outline">
                                    <Brain className="size-3" /> Reasoning
                                  </Badge>
                                )}
                                {m.capabilities?.inputModalities?.includes("image") && (
                                  <Badge className="gap-1" variant="outline">
                                    <ImageIcon className="size-3" /> Image
                                  </Badge>
                                )}
                                {m.capabilities?.inputModalities?.includes("audio") && (
                                  <Badge className="gap-1" variant="outline">
                                    <Headphones className="size-3" /> Audio
                                  </Badge>
                                )}
                                {m.capabilities?.inputModalities?.includes("video") && (
                                  <Badge className="gap-1" variant="outline">
                                    <Video className="size-3" /> Video
                                  </Badge>
                                )}
                                {m.capabilities?.inputModalities?.includes("pdf") && (
                                  <Badge className="gap-1" variant="outline">
                                    <FileText className="size-3" /> PDF
                                  </Badge>
                                )}
                                {firstSource && (
                                  <Badge className="text-[11px] opacity-70" variant="ghost">
                                    {firstSource}
                                  </Badge>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {editModel && (
                                <Button
                                  aria-label={`Edit model ${m.displayName}`}
                                  onClick={() => editModel(provider.id, m)}
                                  size="icon-sm"
                                  type="button"
                                  variant="ghost"
                                >
                                  <PencilSimple className="size-3.5" />
                                </Button>
                              )}
                              {deleteModel && (
                                <Button
                                  aria-label={`Delete model ${m.displayName}`}
                                  onClick={() =>
                                    setConfirmDeleteModel({
                                      providerId: provider.id,
                                      modelId: m.modelId,
                                      displayName: m.displayName,
                                    })
                                  }
                                  size="icon-sm"
                                  type="button"
                                  variant="ghost"
                                  className="text-destructive hover:bg-destructive/10"
                                >
                                  <Trash className="size-3.5" />
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* GGUF Resource Section — computed flags + editable overrides + start/stop */}
                {provider.kind === "gguf-model" && (
                  <GgufResourceSection provider={provider} />
                )}
                </CollapsibleContent>
              </Collapsible>
            );
          })
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            disabled={ollamaBusy}
            onClick={addOllama}
            type="button"
            variant="outline"
          >
            {ollamaBusy ? (
              <ArrowClockwise className="size-4 animate-spin" />
            ) : (
              <Plus className="size-4" />
            )}
            Add Ollama
          </Button>
          <Button
            onClick={() => {
              setOpenaiFormOpen(!openaiFormOpen);
              setOaError(null);
            }}
            type="button"
            variant="outline"
          >
            <Plus className="size-4" />
            Add OpenAI-compatible
          </Button>
          <Button
            onClick={addGguf}
            type="button"
            variant="outline"
          >
            <Plus className="size-4" />
            Add GGUF Model
          </Button>
          {addNimProvider && (
            <Button onClick={addNimProvider} type="button" variant="outline">
              <Plus className="size-4" />
              Add NVIDIA NIM
            </Button>
          )}
        </div>

        {ollamaError && (
          <p className="text-destructive text-xs">{ollamaError}</p>
        )}

        {openaiFormOpen && (
          <div className="flex flex-col gap-4 rounded-lg border p-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="oa-name">Name</FieldLabel>
                <Input
                  id="oa-name"
                  onChange={(e) => setOaName(e.target.value)}
                  placeholder="My provider"
                  value={oaName}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="oa-base-url">Base URL</FieldLabel>
                <Input
                  id="oa-base-url"
                  onChange={(e) => setOaBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  value={oaBaseUrl}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="oa-api-key">API key</FieldLabel>
                <Input
                  id="oa-api-key"
                  onChange={(e) => setOaApiKey(e.target.value)}
                  placeholder="Optional bearer token"
                  type="password"
                  value={oaApiKey}
                />
                <FieldDescription>
                  Stored server-side; never sent back to the browser. The connection is tested before saving.
                </FieldDescription>
              </Field>
              {oaError && (
                <p className="text-destructive text-xs">{oaError}</p>
              )}
            </FieldGroup>
            <Button
              disabled={oaBusy || !oaBaseUrl.trim()}
              onClick={addOpenaiProvider}
              type="button"
            >
              {oaBusy ? "Testing connection…" : "Validate & add"}
            </Button>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirmDeleteProvider !== null}
        onOpenChange={(open) => !open && setConfirmDeleteProvider(null)}
        title={`Remove ${confirmDeleteProvider?.name ?? ""}?`}
        description="This also deletes every model attached to the provider. This cannot be undone."
        confirmLabel="Remove provider"
        onConfirm={() => {
          if (confirmDeleteProvider) {
            deleteProvider(confirmDeleteProvider.id);
            setConfirmDeleteProvider(null);
          }
        }}
      />
      <ConfirmDialog
        open={confirmDeleteModel !== null}
        onOpenChange={(open) => !open && setConfirmDeleteModel(null)}
        title={`Delete model ${confirmDeleteModel?.displayName ?? ""}?`}
        confirmLabel="Delete model"
        onConfirm={() => {
          if (confirmDeleteModel) {
            deleteModel?.(
              confirmDeleteModel.providerId,
              confirmDeleteModel.modelId
            );
            setConfirmDeleteModel(null);
          }
        }}
      />
    </Card>
  );
}

export type EmbeddingSource = "remote" | "onnx";

export type EmbeddingTabProps = {
  /** Remote OpenAI-compatible endpoint, or a local ONNX model. */
  embSource: EmbeddingSource;
  setEmbSource: (source: EmbeddingSource) => void;
  /** Remote endpoint fields (all OpenAI-compatible). */
  embBaseUrl: string;
  setEmbBaseUrl: (url: string) => void;
  /** Write-only: non-empty stores a new key, empty leaves it unchanged. */
  embApiKey: string;
  setEmbApiKey: (key: string) => void;
  embApiKeyConfigured: boolean;
  clearEmbApiKey: () => void;
  embModel: string;
  setEmbModel: (model: string) => void;
  embDimensions: number | null;
  setEmbDimensions: (dimensions: number | null) => void;
  embeddingSaved: boolean;
  embSaveError: string | null;
  /** Shown after a failed save-probe; offers "Save without testing". */
  embCanForceSave: boolean;
  saveEmbedding: (force?: boolean) => Promise<void>;
  detectBusy: boolean;
  detectDimensions: () => Promise<void>;
  detectResult: { ok: boolean; text: string } | null;
  setDetectResult: (result: { ok: boolean; text: string } | null) => void;
  /** Set when the stored block still points at a registry provider. */
  legacyProviderName?: string | null;
  /** ONNX embedding model auto-discovered from data/models/embedding/. */
  onnxDiscoveredModels?: Array<{ filename: string; sizeBytes: number }>;
  onnxModelPath?: string | null;
  onnxLoaded?: boolean;
  setEmbOnnxModelPath?: (path: string) => void;
  onModelInstalled?: (repo?: string) => void;
  installedModelNotification?: { repo: string; kind: "embedding" | "reranker" } | null;
  onDismissInstallNotification?: () => void;
};

export function EmbeddingTab({
  embSource,
  setEmbSource,
  embBaseUrl,
  setEmbBaseUrl,
  embApiKey,
  setEmbApiKey,
  embApiKeyConfigured,
  clearEmbApiKey,
  embModel,
  setEmbModel,
  embDimensions,
  setEmbDimensions,
  embeddingSaved,
  embSaveError,
  embCanForceSave,
  saveEmbedding,
  detectBusy,
  detectDimensions,
  detectResult,
  setDetectResult,
  legacyProviderName = null,
  onnxDiscoveredModels = [],
  onnxModelPath = null,
  onnxLoaded = false,
  setEmbOnnxModelPath,
  onModelInstalled = () => {},
  installedModelNotification,
  onDismissInstallNotification,
}: EmbeddingTabProps) {
  return (
    <>
      {installedModelNotification && installedModelNotification.kind === "embedding" && (
        <Alert className="border-success/40 bg-success/10 text-success">
          <CheckCircle className="size-4 text-success" />
          <AlertTitle className="font-semibold text-success flex items-center justify-between">
            <span>Model Download Complete</span>
            {onDismissInstallNotification && (
              <button
                type="button"
                onClick={onDismissInstallNotification}
                className="text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors"
                aria-label="Dismiss notification"
              >
                <X className="size-3.5" />
              </button>
            )}
          </AlertTitle>
          <AlertDescription className="text-xs text-muted-foreground mt-0.5">
            Model <strong className="font-mono text-foreground">{installedModelNotification.repo}</strong> has been downloaded, verified, and is ready for use.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Embedding source</CardTitle>
          <CardDescription>
            Embeddings power memory search. Point Yggdrasil at any
            OpenAI-compatible <code className="font-mono text-xs">/embeddings</code>{" "}
            endpoint, or run a model locally. Memories remain text-searchable
            while the source is unavailable and are backfilled when it returns.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center gap-1.5 p-0.5 rounded-md bg-muted border border-border/60 w-fit">
            <button
              type="button"
              aria-pressed={embSource === "remote"}
              onClick={() => {
                setEmbSource("remote");
                setDetectResult(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                embSource === "remote"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Remote endpoint
            </button>
            <button
              type="button"
              aria-pressed={embSource === "onnx"}
              onClick={() => {
                setEmbSource("onnx");
                setDetectResult(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                embSource === "onnx"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Local ONNX
            </button>
          </div>

          {legacyProviderName && embSource === "remote" ? (
            <Alert className="border-warning/40 bg-warning/10">
              <AlertTitle className="text-xs font-semibold">
                Currently using provider “{legacyProviderName}”
              </AlertTitle>
              <AlertDescription className="text-xs text-muted-foreground">
                Saving this form switches to a direct endpoint. If the base URL
                is unchanged, its stored API key is reused automatically.
              </AlertDescription>
            </Alert>
          ) : null}

          {embSource === "onnx" ? (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="emb-onnx-model">ONNX model file</FieldLabel>
                {onnxDiscoveredModels.length > 0 ? (
                  <Select
                    onValueChange={(value) => {
                      setEmbOnnxModelPath?.(value);
                      setEmbDimensions(null);
                      setDetectResult(null);
                    }}
                    value={onnxModelPath ?? ""}
                  >
                    <SelectTrigger className="w-full" id="emb-onnx-model">
                      <SelectValue placeholder="Select an ONNX model…" />
                    </SelectTrigger>
                    <SelectContent>
                      {onnxDiscoveredModels.map((m) => (
                        <SelectItem key={m.filename} value={m.filename}>
                          <span className="font-mono text-xs">{m.filename}</span>{" "}
                          <span className="text-muted-foreground text-xs font-normal">
                            ({formatBytes(m.sizeBytes)})
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="emb-onnx-model"
                    onChange={(e) => setEmbOnnxModelPath?.(e.target.value)}
                    placeholder="model.onnx"
                    value={onnxModelPath ?? ""}
                  />
                )}
                <FieldDescription>
                  Auto-discovers ONNX models in{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                    data/models/embedding/
                  </code>{" "}
                  (files &ge; 50 MB). The session loads on demand and releases
                  itself after 2 minutes idle — zero RAM when unused.
                </FieldDescription>
              </Field>
              {onnxDiscoveredModels.length === 0 ? (
                <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
                  <div className="flex items-start gap-2">
                    <Warning className="mt-0.5 size-4 shrink-0 text-warning" />
                    <div className="flex flex-col gap-1">
                      <span className="font-medium text-foreground">
                        No ONNX embedding models discovered
                      </span>
                      <span className="text-muted-foreground text-xs">
                        Export an embedder with{" "}
                        <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                          optimum-cli export onnx
                        </code>{" "}
                        (e.g. BAAI/bge-small-en-v1.5, sentence-transformers/all-MiniLM-L6-v2)
                        into{" "}
                        <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                          data/models/embedding/
                        </code>
                        . The export writes both the{" "}
                        <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                          .onnx
                        </code>{" "}
                        graph and its{" "}
                        <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                          tokenizer.json
                        </code>{" "}
                        — both are required; without the tokenizer, memory is
                        stored unembedded rather than with meaningless vectors.
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <StatusDot ok={onnxLoaded} />
                  <span className="text-muted-foreground">
                    {onnxLoaded
                      ? "Session loaded in memory"
                      : "Session unloaded — loads on first use"}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <Button
                  disabled={detectBusy}
                  onClick={detectDimensions}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <ArrowClockwise
                    className={detectBusy ? "size-4 animate-spin" : "size-4"}
                  />
                  {detectBusy ? "Loading…" : "Load & detect dimensions"}
                </Button>
                <ModelBrowserDialog kind="embedding" onInstalled={onModelInstalled} />
              </div>
            </FieldGroup>
          ) : (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="emb-base-url">Base URL</FieldLabel>
                <Input
                  id="emb-base-url"
                  onChange={(e) => {
                    setEmbBaseUrl(e.target.value);
                    setEmbDimensions(null);
                    setDetectResult(null);
                  }}
                  placeholder="https://api.openai.com/v1"
                  value={embBaseUrl}
                />
                <FieldDescription>
                  Root of the OpenAI-compatible API — not the full{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                    /embeddings
                  </code>{" "}
                  URL. Use{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                    /v1
                  </code>{" "}
                  for OpenAI, LM Studio, vLLM, and Ollama
                  (e.g. <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">http://localhost:11434/v1</code>).
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="emb-oa-api-key">
                  API key (write-only)
                </FieldLabel>
                <div className="flex gap-2">
                  <Input
                    id="emb-oa-api-key"
                    onChange={(e) => setEmbApiKey(e.target.value)}
                    placeholder={
                      embApiKeyConfigured
                        ? "•••••• configured — type to replace"
                        : "sk-… (leave empty for keyless endpoints)"
                    }
                    type="password"
                    value={embApiKey}
                  />
                  {embApiKeyConfigured ? (
                    <Button
                      onClick={clearEmbApiKey}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      Clear
                    </Button>
                  ) : null}
                </div>
                <FieldDescription>
                  Stored server-side; never sent back to the browser. Leave
                  empty to keep the current key.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="emb-oa-model">Model ID</FieldLabel>
                <Input
                  id="emb-oa-model"
                  onChange={(e) => {
                    setEmbModel(e.target.value);
                    setEmbDimensions(null);
                    setDetectResult(null);
                  }}
                  placeholder="text-embedding-3-small / nomic-embed-text"
                  value={embModel}
                />
                <FieldDescription>
                  Embedding model ID as exposed by the endpoint. Browse the
                  provider&apos;s <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">/models</code>{" "}
                  list if unsure.
                </FieldDescription>
              </Field>
              <div className="pt-1">
                <Button
                  disabled={
                    detectBusy || !embBaseUrl.trim() || !embModel.trim()
                  }
                  onClick={detectDimensions}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <ArrowClockwise
                    className={detectBusy ? "size-4 animate-spin" : "size-4"}
                  />
                  {detectBusy ? "Testing…" : "Test connection"}
                </Button>
              </div>
            </FieldGroup>
          )}

          {detectResult ? (
            <p
              className={
                detectResult.ok
                  ? "text-xs text-success"
                  : "text-destructive text-xs"
              }
            >
              {detectResult.text}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Dimensions & chunking</CardTitle>
          <CardDescription>
            The vector dimension is auto-detected by testing the endpoint. Long
            memories are split into overlapping chunks and mean-pooled into one
            vector per memory.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel>Vector dimensions</FieldLabel>
              <FieldDescription>
                Native output size of the configured model
              </FieldDescription>
            </FieldContent>
            <Badge variant="secondary">
              {embDimensions ? `${embDimensions}d` : "not detected"}
            </Badge>
          </Field>

          <Field className="border-t pt-4" orientation="horizontal">
            <FieldContent>
              <FieldLabel>Text chunking</FieldLabel>
              <FieldDescription>
                Preset to recommended 2,000 chars (≈512 tokens) with 200 char
                overlap (10%)
              </FieldDescription>
            </FieldContent>
            <Badge variant="secondary">2,000 / 200</Badge>
          </Field>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => void saveEmbedding()} type="button">
              {embeddingSaved ? <Check className="size-4" /> : null}
              {embeddingSaved ? "Saved" : "Save embedding settings"}
            </Button>
            {embCanForceSave ? (
              <Button
                onClick={() => void saveEmbedding(true)}
                type="button"
                variant="outline"
              >
                Save without testing
              </Button>
            ) : null}
            {embSaveError ? (
              <p className="text-destructive text-xs">{embSaveError}</p>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </>
  );
}

export type DatabaseTabProps = {
  database: {
    engine: string;
    driver: string;
    features: string[];
    path: string;
    sizeBytes: number;
    chatCount: number;
    messageCount: number;
    memories: { episodic: number; semantic: number; working: number };
    queue: { pending: number; completed: number; failed: number };
    cognitive?: {
      daemonRunning: boolean;
      queueRunnerRunning: boolean;
      relations: number;
      unembedded: { episodic: number; semantic: number };
      lastRuns: Array<{ type: string; at: string | null }>;
      lastFailure: { type: string; error: string | null; at: string | null } | null;
    };
  } | null;
  maintenanceBusy: string | null;
  maintenanceNote: string | null;
  runMaintenancePass: (
    pass: "light_sleep" | "dream_cycle" | "decay_sweep"
  ) => Promise<void>;
  runEmbeddingBackfillNow: () => Promise<void>;
  dbBusy: string | null;
  /** Which card the current dbNote belongs to; notes persist after busy clears. */
  dbNote: string | null;
  dbNoteKind: "storage" | "reset" | null;
  optimizeDatabase: (includeVacuum: boolean) => Promise<void>;
  resetDatabaseNow: () => Promise<void>;
  diagnostics: DatabaseDiagnostics | null;
  diagnosticsBusy: boolean;
  refreshDiagnostics: () => Promise<void>;
};

export function DatabaseTab({
  database,
  maintenanceBusy,
  maintenanceNote,
  runMaintenancePass,
  runEmbeddingBackfillNow,
  dbBusy,
  dbNote,
  dbNoteKind,
  optimizeDatabase,
  resetDatabaseNow,
  diagnostics,
  diagnosticsBusy,
  refreshDiagnostics,
}: DatabaseTabProps) {
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const db = database;
  const dbMemories = db?.memories;
  const dbQueue = db?.queue;
  const dbCognitive = db?.cognitive;

  const tiles = db
    ? [
        { label: "Chats", value: formatCount(db.chatCount ?? 0) },
        { label: "Messages", value: formatCount(db.messageCount ?? 0) },
        {
          label: "Memories",
          value: formatCount(
            (dbMemories?.episodic ?? 0) +
              (dbMemories?.semantic ?? 0) +
              (dbMemories?.working ?? 0)
          ),
        },
        {
          label: "Queue pending",
          value: formatCount(dbQueue?.pending ?? 0),
        },
      ]
    : null;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="size-4" />
            Storage
          </CardTitle>
          <CardDescription>
            Conversations, settings and memories persist in a local SQLite
            database on this server.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {tiles && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {tiles.map((tile) => (
                <div className="rounded-lg border px-3 py-2.5" key={tile.label}>
                  <p className="text-muted-foreground text-xs">{tile.label}</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
                    {tile.value}
                  </p>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1.5 text-sm">
            <ConfigRow label="Engine" value={db?.engine ?? "—"} />
            <ConfigRow label="Driver" value={db?.driver ?? "—"} />
            <ConfigRow label="Features" value={db?.features?.join(", ") ?? "—"} />
            <ConfigRow label="File" value={db?.path || "—"} />
            <ConfigRow
              label="Size"
              value={db ? formatBytes(db.sizeBytes ?? 0) : "—"}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cognitive loop</CardTitle>
          <CardDescription>
            Background services that consolidate memories and keep embeddings
            fresh. Read live from the database.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-1.5 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <StatusDot ok={dbCognitive?.queueRunnerRunning ?? false} />
              Queue runner
            </span>
            <span className="font-medium">
              {dbCognitive
                ? dbCognitive.queueRunnerRunning
                  ? "running"
                  : "stopped"
                : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <StatusDot ok={dbCognitive?.daemonRunning ?? false} />
              Cron daemon
            </span>
            <span className="font-medium">
              {dbCognitive
                ? dbCognitive.daemonRunning
                  ? "running"
                  : "stopped"
                : "—"}
            </span>
          </div>
          <div className="my-2 border-t" />
          <ConfigRow
            label="Memory relations"
            value={dbCognitive ? formatCount(dbCognitive.relations ?? 0) : "—"}
          />
          <ConfigRow
            label="Embedding backlog"
            value={
              dbCognitive?.unembedded
                ? `${dbCognitive.unembedded.episodic ?? 0} episodic · ${dbCognitive.unembedded.semantic ?? 0} semantic`
                : "—"
            }
          />
          {Array.isArray(dbCognitive?.lastRuns) &&
            dbCognitive.lastRuns.map((run) => (
              <ConfigRow
                key={run.type}
                label={`Last ${COGNITIVE_JOB_LABELS[run.type] ?? run.type}`}
                value={formatIsoLocal(run.at)}
              />
            ))}
          <ConfigRow
            label="Last failure"
            value={
              dbCognitive?.lastFailure
                ? `${dbCognitive.lastFailure.type}: ${dbCognitive.lastFailure.error ?? "unknown error"} (${formatIsoLocal(dbCognitive.lastFailure.at)})`
                : "none"
            }
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Maintenance</CardTitle>
          <CardDescription>
            Manual triggers for the autonomous maintenance jobs. Queued passes
            run as soon as the job queue is free.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={maintenanceBusy !== null}
              onClick={() => void runMaintenancePass("light_sleep")}
              size="sm"
              type="button"
              variant="outline"
            >
              {maintenanceBusy === "light_sleep"
                ? "Queuing…"
                : "Run light sleep"}
            </Button>
            <Button
              disabled={maintenanceBusy !== null}
              onClick={() => void runMaintenancePass("dream_cycle")}
              size="sm"
              type="button"
              variant="outline"
            >
              {maintenanceBusy === "dream_cycle"
                ? "Queuing…"
                : "Run dream cycle"}
            </Button>
            <Button
              disabled={maintenanceBusy !== null}
              onClick={() => void runMaintenancePass("decay_sweep")}
              size="sm"
              type="button"
              variant="outline"
            >
              {maintenanceBusy === "decay_sweep"
                ? "Queuing…"
                : "Run decay sweep"}
            </Button>
            <Button
              disabled={maintenanceBusy !== null}
              onClick={() => void runEmbeddingBackfillNow()}
              size="sm"
              type="button"
              variant="outline"
            >
              {maintenanceBusy === "backfill"
                ? "Backfilling…"
                : "Backfill embeddings"}
            </Button>
          </div>
          {maintenanceNote && (
            <p className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-muted-foreground text-xs">
              {maintenanceNote}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Storage maintenance</CardTitle>
          <CardDescription>
            Refresh the query-planner statistics (fast, safe any time) or
            reclaim free disk pages with VACUUM. Planner optimization also
            runs automatically inside the daily deep sleep sweep, with a
            weekly VACUUM on Sundays.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={dbBusy !== null}
              onClick={() => void optimizeDatabase(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              {dbBusy === "optimize" ? "Optimizing…" : "Optimize planner"}
            </Button>
            <Button
              disabled={dbBusy !== null}
              onClick={() => void optimizeDatabase(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              {dbBusy === "vacuum" ? "Vacuuming…" : "Optimize + VACUUM"}
            </Button>
          </div>
          {dbNote && dbNoteKind === "storage" && (
            <p className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-muted-foreground text-xs">
              {dbNote}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Query diagnostics</CardTitle>
          <CardDescription>
            Timings recorded by storage maintenance runs, parsed from the
            system log. Slow operations took longer than 100ms.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div>
            <Button
              disabled={diagnosticsBusy}
              onClick={() => void refreshDiagnostics()}
              size="sm"
              type="button"
              variant="outline"
            >
              {diagnosticsBusy ? "Loading…" : "Refresh diagnostics"}
            </Button>
          </div>
          {diagnostics && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-muted-foreground text-xs">Operations</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {formatCount(diagnostics.metrics.totalOperations)}
                </p>
              </div>
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-muted-foreground text-xs">Slow (&gt;100ms)</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {formatCount(diagnostics.metrics.slowOperations)}
                </p>
              </div>
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-muted-foreground text-xs">Avg duration</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {diagnostics.metrics.avgDurationMs}ms
                </p>
              </div>
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-muted-foreground text-xs">Max duration</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {diagnostics.metrics.maxDurationMs}ms
                </p>
              </div>
            </div>
          )}
          {diagnostics && diagnostics.slowOperations.length > 0 && (
            <div className="flex flex-col gap-1.5 text-sm">
              {diagnostics.slowOperations.slice(0, 5).map((op, idx) => (
                <ConfigRow
                  key={`${op.at}-${idx}`}
                  label={`${op.kind} · ${formatIsoLocal(op.at)}`}
                  value={`${op.durationMs}ms`}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <Trash className="size-4" />
            Reset database
          </CardTitle>
          <CardDescription>
            Permanently erase all conversations, memories, project sessions
            and queued jobs, then reclaim the space. Settings, API keys,
            providers, plugins and cron schedules are preserved; trusted
            projects must be re-authorized. This cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div>
            <Button
              disabled={dbBusy !== null}
              onClick={() => setShowResetConfirm(true)}
              size="sm"
              type="button"
              variant="destructive"
            >
              {dbBusy === "reset" ? "Resetting…" : "Reset database"}
            </Button>
          </div>
          {dbNote && dbNoteKind === "reset" && (
            <p className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-muted-foreground text-xs">
              {dbNote}
            </p>
          )}
        </CardContent>
      </Card>
      <ConfirmDialog
        open={showResetConfirm}
        onOpenChange={(open) => !open && setShowResetConfirm(false)}
        title="Reset the database?"
        description="This permanently deletes all conversations, memories, project sessions and queued jobs. Settings, API keys and plugins are kept. This cannot be undone."
        confirmLabel="Reset everything"
        busy={dbBusy === "reset"}
        onConfirm={() => {
          setShowResetConfirm(false);
          void resetDatabaseNow();
        }}
      />
    </>
  );
}

/**
 * Fetch the resource plan for a GGUF model via the server-side API endpoint.
 * The client component cannot call planServerFlags directly because it
 * depends on node:fs and node:os (not available in the browser bundle).
 *
 * The `key` prop forces remount when the model changes, so the hook's
 * initial state is always correct for the current model.
 */
function useGgufPlan(
  provider: ProviderConfig,
  model: ModelEntry | undefined
): { planned: PlannedServer | null; error: string | null } {
  const [planned, setPlanned] = useState<PlannedServer | null>(null);
  const [error, setError] = useState<string | null>(
    model ? null : "No models attached to this provider."
  );

  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({
          providerId: provider.id,
          modelId: model.modelId,
        });
        const res = await fetch(`/api/gguf/plan?${params}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? `Plan request failed (${res.status})`);
        }
        const data: { planned: PlannedServer | null; error?: string } = await res.json();
        if (!cancelled) {
          if (data.planned) {
            setPlanned(data.planned);
          } else {
            setPlanned(null);
            setError(data.error ?? "Could not compute resource plan.");
          }
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => { cancelled = true; };
  }, [provider, model]);

  return { planned, error };
}

/**
 * Fetch the current runner status for a GGUF provider+model via the
 * server-side API endpoint. This avoids importing getGgufServerStatus
 * (which depends on node:fs, node:os, etc.) into the client bundle.
 */
function useGgufStatus(
  provider: ProviderConfig,
  model: ModelEntry | undefined,
  refreshKey?: number,
): RunnerStatus | null {
  const [status, setStatus] = useState<RunnerStatus | null>(null);

  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({
          providerId: provider.id,
          modelId: model.modelId,
        });
        const res = await fetch(`/api/gguf/server?${params}`);
        if (res.ok) {
          const data: RunnerStatus = await res.json();
          if (!cancelled) setStatus(data);
        } else {
          if (!cancelled) setStatus(null);
        }
      } catch {
        if (!cancelled) setStatus(null);
      }
    })();
    return () => { cancelled = true; };
  }, [provider, model, refreshKey]);

  return model ? status : null;
}

/**
 * Resource section for a GGUF provider card: shows computed flags (read-only),
 * editable overrides, and Start/Stop controls. The plan is computed from the
 * device's hardware profile + the selected model's file size, using the same
 * memory-budgeting logic the runner uses to spawn the server.
 */
function GgufResourceSection({ provider }: { provider: ProviderConfig }) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const bumpRefresh = () => setRefreshKey((k) => k + 1);

  // Compute the plan for the first model (single-slot server).
  const firstModel = provider.models[0];
  const planResult = useGgufPlan(provider, firstModel);
  const planned = planResult.planned;
  const planError = planResult.error;

  // Poll server status via API (avoids importing node:fs etc. into the bundle).
  const status: RunnerStatus = useGgufStatus(provider, firstModel, refreshKey) ?? {
    state: "unload", pid: null, planned: null, lastError: null,
  };

  // Refresh status on a timer so start/stop actions reflect immediately.
  useEffect(() => {
    const interval = setInterval(() => {
      bumpRefresh();
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  const handleStop = async () => {
    if (!firstModel) return;
    setIsStopping(true);
    setActionError(null);
    try {
      const res = await fetch("/api/gguf/server", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "stop",
          providerId: provider.id,
          modelId: firstModel.modelId,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Stop failed (${res.status})`);
      }
      bumpRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsStopping(false);
    }
  };

  const handleStart = async () => {
    if (!firstModel) return;
    setIsStarting(true);
    setActionError(null);
    try {
      const res = await fetch("/api/gguf/server", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          providerId: provider.id,
          modelId: firstModel.modelId,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Start failed (${res.status})`);
      }
      bumpRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsStarting(false);
    }
  };

  const ctxStr = planned?.contextShrunk
    ? `${planned.ctx} (shrunk from ${MODEL_DEFAULT_CTX})`
    : planned ? `${planned.ctx}` : null;

  return (
    <div className="border-t p-4 pt-3 space-y-3">
      <p className="font-semibold text-xs text-muted-foreground">LLM Resources</p>

      {planError && (
        <Alert variant="destructive">
          <Warning className="size-4" />
          <AlertDescription className="text-xs">
            {planError}
          </AlertDescription>
        </Alert>
      )}

      {planned && (
        <>
          {/* Computed flags (read-only display of what the runner chose) */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <ConfigRow label="Context" value={ctxStr ?? "—"} />
            <ConfigRow label="KV dtype" value={planned.kvDtype === "q8_0" ? "q8_0 (near-lossless)" : planned.kvDtype} />
            <ConfigRow label="Threads" value={String(planned.threads)} />
            <ConfigRow label="Batch" value={`${planned.batchSize} / ${planned.ubatchSize}`} />
            <ConfigRow label="Idle timeout" value={`${planned.idleMinutes} min`} />
            <ConfigRow label="ngl" value={String(planned.args.find((_, i) => planned.args[i - 1] === "-ngl") ?? 0)} />
          </div>

          {planned.shrinkReason && (
            <p className="text-xs text-warning">{planned.shrinkReason}</p>
          )}
          {planned.unparsedParams && (
            <p className="text-xs text-warning">
              Could not determine parameter count for {firstModel?.modelId};
              using a conservative estimate.
            </p>
          )}

          {/* Server status + start/stop */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs">
              <span className={`w-2 h-2 rounded-full ${
                status.state === "running" ? "bg-success"
                : status.state === "standby" ? "bg-muted"
                : "bg-destructive"
              }`} />
              <span>
                {status.state === "running"
                  ? "Running"
                  : status.state === "standby"
                    ? "Standby (idle)"
                    : "Stopped"}
              </span>
              {status.pid && <span className="text-muted-foreground">PID {status.pid}</span>}
            </div>
            <div className="flex gap-2">
              {status.state === "running" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleStop}
                  disabled={isStopping}
                >
                  Stop
                </Button>
              )}
              {status.state !== "running" && (
                <Button size="sm" variant="outline" onClick={handleStart} disabled={isStarting}>
                  Start now
                </Button>
              )}
            </div>
          </div>
        </>
      )}

      {actionError && (
        <p className="text-xs text-destructive">{actionError}</p>
      )}
    </div>
  );
}

export type AboutTabProps = {
  about: { name: string; version: string; stack: string } | null;
};

export function AboutTab({ about }: AboutTabProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {about?.name ?? "Yggdrasil"}
          {about?.version && (
            <Badge variant="secondary">v{about.version}</Badge>
          )}
        </CardTitle>
        <CardDescription>
          Self-hosted AI workspace with chat, memory, tools, providers, and
          local operations.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {/* <UpdateCheck /> Disabled: updates now surface in notification center instead */}
        <div className="flex flex-col gap-1.5 pt-1">
          <ConfigRow label="Stack" value={about?.stack ?? "—"} />
          <ConfigRow label="Model catalog" value="models.dev with provider metadata" />
          <ConfigRow label="Runtime" value="Local SQLite, MCP, skills, cron, and cognitive memory" />
        </div>
        <p className="pt-2 text-muted-foreground text-xs">
          Conversations, settings, memories, and tool configuration stay in
          the local SQLite database. Model requests go only to the providers
          you configure.
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Projects Harness settings tab.
 *
 * Lets the user select which model provider and model the Projects coding
 * harness (Cline via @ai-sdk/harness-cline) uses, plus an optional custom
 * base URL and API key. These values are passed to HarnessAgent when
 * PROJECT_HARNESS_AGENT=true is set.
 */
export function ProjectsTab() {
  const [providers, setProviders] = useState<ProviderConfig[]>(() =>
    getProviders()
  );
  const [harnessCfg, setHarnessCfg] = useState<HarnessSettings>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Keep the Projects provider select in sync with the provider registry
    // when providers are added/edited/deleted elsewhere in the app (e.g.
    // ProviderTab). The initial value comes from the useState initializer
    // above; this effect only handles changes while the dialog is open.
    const handler = () => setProviders(getProviders());
    window.addEventListener(PROVIDERS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(PROVIDERS_CHANGED_EVENT, handler);
  }, []);

  useEffect(() => {
    getHarnessSettings().then(setHarnessCfg);
  }, []);

  const selectedProvider = providers.find((p) => p.id === harnessCfg.providerId);
  const selectedModel =
    selectedProvider?.models.find((m) => m.modelId === harnessCfg.modelId);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveHarnessSettings({
        providerId: selectedProvider?.id ?? undefined,
        modelId: selectedModel?.modelId ?? undefined,
        baseUrl: harnessCfg.baseUrl?.trim() || undefined,
        apiKey: harnessCfg.apiKey?.trim() || undefined,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save harness settings");
    } finally {
      setSaving(false);
    }
  };

  const handleProviderChange = (value: string) => {
    const p = providers.find((x) => x.id === value);
    setHarnessCfg((prev) => ({
      ...prev,
      providerId: p?.id ?? undefined,
      modelId: p?.models?.[0]?.modelId ?? undefined,
    }));
  };

  const handleModelChange = (value: string) => {
    setHarnessCfg((prev) => ({ ...prev, modelId: value }));
  };

  const handleBaseUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setHarnessCfg((prev) => ({ ...prev, baseUrl: e.target.value }));
  };

  const handleApiKeyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setHarnessCfg((prev) => ({ ...prev, apiKey: e.target.value }));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Cpu className="size-4 text-primary" />
          Project Harness
        </CardTitle>
        <CardDescription>
          Configure which model provider and model the Projects coding
          harness (Cline) uses. The API key is stored server-side and never
          sent back to the browser.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field>
          <FieldLabel>Provider</FieldLabel>
          <FieldContent>
            <Select
              value={selectedProvider?.id ?? ""}
              onValueChange={handleProviderChange}
              disabled={saving}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select a provider…" />
              </SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldContent>
        </Field>

        {selectedProvider && (
          <Field>
            <FieldLabel>Model</FieldLabel>
            <FieldContent>
              <Select
                value={selectedModel?.modelId ?? ""}
                onValueChange={handleModelChange}
                disabled={saving}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a model…" />
                </SelectTrigger>
                <SelectContent>
                  {selectedProvider.models.map((m) => (
                    <SelectItem key={m.modelId} value={m.modelId}>
                      {m.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldContent>
          </Field>
        )}

        <Field>
          <FieldLabel>Base URL (optional)</FieldLabel>
          <FieldContent>
            <Input
              placeholder="https://api.example.com/v1"
              value={harnessCfg.baseUrl ?? ""}
              onChange={handleBaseUrlChange}
              disabled={saving}
            />
            <FieldDescription>
              Leave empty to use the provider&apos;s default endpoint. Used for
              self-hosted or proxy endpoints.
            </FieldDescription>
          </FieldContent>
        </Field>

        <Field>
          <FieldLabel>API key</FieldLabel>
          <FieldContent>
            <Input
              placeholder="sk-…"
              type="password"
              value={harnessCfg.apiKey ?? ""}
              onChange={handleApiKeyChange}
              disabled={saving}
            />
            <FieldDescription>
              API key for the selected provider. Stored server-side and never
              returned to the browser. Leave empty to keep the current key.
            </FieldDescription>
          </FieldContent>
        </Field>

        <div className="flex items-center gap-2">
          <Button
            disabled={saving || !selectedProvider || !selectedModel}
            onClick={handleSave}
            type="button"
            variant="outline"
          >
            {saving ? "Saving…" : "Save harness settings"}
          </Button>
          {error && (
            <p className="text-destructive text-xs">{error}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export { RerankerTab, type RerankerTabProps, type RerankerInfo } from "@/components/settings/reranker-tab";

