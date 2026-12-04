/**
 * Next.js instrumentation hook — runs once when the server instance starts,
 * before any request is handled. This is the canonical startup point for
 * the autonomous cognitive system; the chat route still calls bootstrap as
 * an idempotent fallback (e.g. for serverless-style cold paths).
 *
 * Three responsibilities:
 *   1. Install the global observability layer (console capture + crash
 *      hooks) BEFORE anything else logs, so every subsystem's console
 *      output lands in the structured log store.
 *   2. Bootstrap the autonomous cognitive system.
 *   3. Best-effort provider-config migration (env + SQLite → JSON +
 *      secrets), guarded so a failure never crashes boot.
 *
 * IMPORTANT: this file is bundled for the Edge runtime as well as Node.
 * Server-only modules (node:sqlite, node:fs, …) must only be imported
 * DYNAMICALLY inside the runtime guards — never statically at the top.
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { installGlobalCapture } = await import("./lib/observability/capture");
      installGlobalCapture();
    } catch (err) {
      // Capture must never block startup; fall back to raw console.
      console.error("[instrumentation] Log capture install failed:", err);
    }

    try {
      // Register OpenTelemetry integration for AI SDK telemetry
      const { registerTelemetry } = await import("ai");
      const { OpenTelemetry } = await import("@ai-sdk/otel");
      // DevToolsTelemetry is for development only — it throws in production.
      // Only register it when explicitly enabled via env var.
      const isDev = process.env.NODE_ENV === "development";
      const devToolsEnabled = process.env.AI_SDK_DEVTOOLS_ENABLED === "true";
      if (isDev && devToolsEnabled) {
        const { DevToolsTelemetry } = await import("@ai-sdk/devtools");
        registerTelemetry(
          new OpenTelemetry() as unknown as Parameters<typeof registerTelemetry>[0],
          DevToolsTelemetry() as unknown as Parameters<typeof registerTelemetry>[0]
        );
      } else {
        registerTelemetry(
          new OpenTelemetry() as unknown as Parameters<typeof registerTelemetry>[0]
        );
      }
    } catch (err) {
      // Telemetry registration must never crash boot
      console.error("[instrumentation] Telemetry registration failed:", err);
    }

    try {
      const { bootstrapAutonomousCognitiveSystem } = await import("./lib/bootstrap");
      bootstrapAutonomousCognitiveSystem();
    } catch (err) {
      // A bootstrap failure must not take down the web server — the chat
      // route's fallback will retry on the next request.
      console.error("[instrumentation] Cognitive bootstrap failed:", err);
    }

    try {
      // Best-effort provider-config migration (env + SQLite → JSON + secrets).
      const { ensureMigrated } = await import("./lib/ai/provider-config/migrate");
      await ensureMigrated();
    } catch (err) {
      // Migration must never crash boot; it retries on the next attempt.
      console.error("[instrumentation] Provider config migration failed:", err);
    }

    try {
      // Ensure user-managed model directories exist on first run.
      const { ensureLlamaDirs } = await import("./lib/llama/detect");
      await ensureLlamaDirs();
    } catch (err) {
      // Non-fatal: the GGUF/ONNX flows will report missing dirs naturally.
      console.error("[instrumentation] Model dir creation failed:", err);
    }
  }
}

/**
 * Forward unhandled route errors to the log store. Fires for exceptions
 * escaping App Router handlers. Dynamic import for the same Edge-safety
 * reason as register().
 */
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string }
) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { syslog } = await import("./lib/observability/log-store");
      const message = error instanceof Error ? error.message : String(error);
      syslog("error", "http", `${request.method} ${request.path} → ${message}`);
    } catch (err) {
      console.debug(`[instrumentation] syslog fallback failed: ${err instanceof Error ? err.message : String(err)}`);
      // Never let the error hook itself throw.
    }
    console.error(`[http] ${request.method} ${request.path}:`, error);
  }
}
