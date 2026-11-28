// src/lib/ai/harness-agent-registry.ts
/**
 * Registry for `HarnessAgent` instances shared between the route handler
 * and the Workflow DevKit workflow function.
 *
 * The route handler creates the agent (which requires Node.js modules and
 * `@ai-sdk/*` packages that cannot be bundled by the Workflow DevKit's
 * esbuild pipeline) and registers it here. The workflow function retrieves
 * it by session id.
 *
 * This module intentionally imports no Node.js built-ins so it can be safely
 * imported by `"use workflow"` / `"use step"` functions without triggering
 * `workflow-node-module-error`.
 */

const agentRegistry = new Map<string, any>();

/** Store a `HarnessAgent` for a session, keyed by session id. */
export function registerAgent(sessionId: string, agent: any): void {
  agentRegistry.set(sessionId, agent);
}

/** Retrieve a previously registered `HarnessAgent` for a session. */
export function getAgent(sessionId: string): any | undefined {
  return agentRegistry.get(sessionId);
}

/** Remove a registered `HarnessAgent` for a session. */
export function unregisterAgent(sessionId: string): void {
  agentRegistry.delete(sessionId);
}
