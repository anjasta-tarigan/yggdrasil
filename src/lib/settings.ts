/**
 * Server-only settings functions.
 *
 * Reads harness settings directly from the SQLite settings DB via
 * `getSettingDb`. Imports "server-only" so it is never included in the
 * client bundle (avoids pulling sqlite-vec and other Node-only deps into
 * client components).
 */

import "server-only";

import { getSettingDb } from "@/lib/settings-service";

/** Harness-specific settings stored in the settings DB. */
export type HarnessSettings = {
  providerId?: string;
  modelId?: string;
  baseUrl?: string;
  /** Write-only: non-empty stores it server-side; never read back. */
  apiKey?: string;
};

/** Read harness settings from the settings DB. Server-only. */
export function getHarnessSettings(): HarnessSettings {
  const stored = getSettingDb("harness") as
    | HarnessSettings
    | undefined;
  return {
    providerId: stored?.providerId ?? undefined,
    modelId: stored?.modelId ?? undefined,
    baseUrl: stored?.baseUrl ?? undefined,
    apiKey: stored?.apiKey ?? undefined,
  };
}
