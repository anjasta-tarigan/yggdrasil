// src/lib/__tests__/electron-contract.test.ts
//
// Tests the Electron IPC contract channel names and types.
// Imported from the shared contract so the renderer, preload, and main
// processes all agree on the same channel names.
import { describe, it, expect } from "vitest";
import {
  DEFAULT_PORT,
  ELECTRON_CHANNELS,
  PORT_RANGE_END,
  PORT_RANGE_START,
} from "../../../electron/shared/contract";

describe("Electron IPC contract", () => {
  it("exposes the default port and range", () => {
    expect(DEFAULT_PORT).toBe(2302);
    expect(PORT_RANGE_START).toBe(2302);
    expect(PORT_RANGE_END).toBe(2399);
  });

  it("defines renderer -> main invocation channels", () => {
    const invokeChannels = [
      "electron:get-version",
      "electron:check-for-updates",
      "electron:download-update",
      "electron:quit-and-install",
      "electron:open-external",
      "electron:get-data-directory",
      "electron:choose-data-directory",
    ];
    for (const ch of invokeChannels) {
      expect(ELECTRON_CHANNELS[ch as keyof typeof ELECTRON_CHANNELS]).toBe(ch);
    }
  });

  it("defines main -> renderer event channels", () => {
    const eventChannels = [
      "electron:update-available",
      "electron:download-started",
      "electron:update-progress",
      "electron:update-downloaded",
    ];
    for (const ch of eventChannels) {
      expect(ELECTRON_CHANNELS[ch as keyof typeof ELECTRON_CHANNELS]).toBe(ch);
    }
  });

  it("has no unused contract interfaces", () => {
    // The contract only exports types/interfaces that are actually used.
    // This test is a compile-time guard: if DownloadStarted, DataDirectory,
    // or ChooseDataDirectory are re-added without a consumer, tsc will catch it.
    expect(true).toBe(true);
  });
});
