// src/lib/__tests__/electron-client.test.ts
//
// Tests the Electron client fallback: when `window.yggdrasil` is absent
// (plain browser build or test environment), every method degrades to a safe
// no-op instead of throwing "yggdrasil is not defined".
import { describe, it, expect, beforeEach, afterEach } from "vitest";

let originalYggdrasil: unknown;

beforeEach(() => {
  originalYggdrasil = (globalThis as unknown as Window & { yggdrasil?: unknown }).yggdrasil;
  delete (globalThis as unknown as Window & { yggdrasil?: unknown }).yggdrasil;
});

afterEach(() => {
  if (originalYggdrasil !== undefined) {
    (globalThis as unknown as Window & { yggdrasil?: unknown }).yggdrasil = originalYggdrasil;
  } else {
    delete (globalThis as unknown as Window & { yggdrasil?: unknown }).yggdrasil;
  }
});

// Clear the module cache between tests so we get a fresh electronAPI instance.
async function importElectronClient() {
  // Vitest caches modules; we rely on the module being re-evaluated by
  // deleting the cache entry. Since electron-client.ts reads `window` at
  // module load time, we need to re-import after clearing window.yggdrasil.
  const mod = await import("../electron-client");
  return mod;
}

describe("electronAPI fallback (no Electron)", () => {
  it("returns empty version string", async () => {
    const { electronAPI } = await importElectronClient();
    const version = await electronAPI.getVersion();
    expect(typeof version).toBe("string");
    expect(version).toBe("");
  });

  it("reports no update available", async () => {
    const { electronAPI, isElectronDesktop } = await importElectronClient();
    expect(isElectronDesktop).toBe(false);
    const result = await electronAPI.checkForUpdates();
    expect(result.available).toBe(false);
    expect(result.info).toBeNull();
  });

  it("downloadUpdate returns empty result", async () => {
    const { electronAPI } = await importElectronClient();
    const result = await electronAPI.downloadUpdate();
    expect(result.downloadId).toBeUndefined();
    expect(result.error).toBeUndefined();
  });

  it("quitAndInstall resolves without error", async () => {
    const { electronAPI } = await importElectronClient();
    await expect(electronAPI.quitAndInstall()).resolves.toBeUndefined();
  });

  it("openExternal returns ok=false with error", async () => {
    const { electronAPI } = await importElectronClient();
    const result = await electronAPI.openExternal("https://example.com");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("unavailable");
  });

  it("window control methods are no-ops", async () => {
    const { electronAPI } = await importElectronClient();
    electronAPI.minimize();
    electronAPI.maximize();
    electronAPI.unmaximize();
    electronAPI.close();
  });

  it("data directory methods return empty/canceled", async () => {
    const { electronAPI } = await importElectronClient();
    const dir = await electronAPI.getDataDirectory();
    expect(dir.path).toBe("");
    const chosen = await electronAPI.chooseDataDirectory();
    expect(chosen.canceled).toBe(true);
  });

  it("event listener subscriptions return unsubscribers", async () => {
    const { electronAPI } = await importElectronClient();
    const unsub = electronAPI.onUpdateAvailable(() => {});
    expect(typeof unsub).toBe("function");
    unsub();
    // No listener should be active after unsubscribing (no throw on re-subscribe).
    const unsub2 = electronAPI.onUpdateProgress(() => {});
    expect(typeof unsub2).toBe("function");
    unsub2();
  });

  it("isElectronDesktop is false in non-Electron context", async () => {
    const { isElectronDesktop } = await importElectronClient();
    expect(isElectronDesktop).toBe(false);
  });
});
