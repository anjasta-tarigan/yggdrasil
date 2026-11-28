// src/lib/electron-client.ts
//
// Typed, safe-to-import-anywhere wrapper around `window.yggdrasil`, the
// Electron desktop API exposed by electron/preload.ts via contextBridge.
//
// The same Next.js source builds for the browser and for Electron. In a plain
// browser build (or in tests) `window.yggdrasil` is absent, so every method
// falls back to a safe no-op and the app degrades gracefully instead of
// throwing "yggdrasil is not defined".
//
// Types mirror electron/shared/contract.ts (the single source of truth for the
// IPC contract). Only types are imported, so nothing from electron/ is bundled
// into the client.

import type { DownloadProgress, UpdateDownloaded, UpdateInfo } from "../../electron/shared/contract";

export interface ElectronAPI {
  getVersion: () => Promise<string>;
  checkForUpdates: () => Promise<{ available: boolean; info: UpdateInfo | null; error?: string }>;
  downloadUpdate: () => Promise<{ downloadId?: number; error?: string }>;
  quitAndInstall: () => Promise<void>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  minimize: () => void;
  maximize: () => void;
  unmaximize: () => void;
  close: () => void;
  getDataDirectory: () => Promise<{ path: string }>;
  chooseDataDirectory: () => Promise<{ canceled?: boolean; path?: string }>;
  onUpdateAvailable: (listener: (info: UpdateInfo) => void) => () => void;
  onDownloadStarted: (listener: (info: { downloadId: number; url: string }) => void) => () => void;
  onUpdateProgress: (listener: (progress: DownloadProgress) => void) => () => void;
  onUpdateDownloaded: (listener: (info: UpdateDownloaded) => void) => () => void;
}

const EMPTY_API: ElectronAPI = {
  getVersion: async () => "",
  checkForUpdates: async () => ({ available: false, info: null }),
  downloadUpdate: async () => ({}),
  quitAndInstall: async () => {},
  openExternal: async () => ({
    ok: false,
    error: "electron API unavailable in this build",
  }),
  minimize: () => {},
  maximize: () => {},
  unmaximize: () => {},
  close: () => {},
  getDataDirectory: async () => ({ path: "" }),
  chooseDataDirectory: async () => ({ canceled: true }),
  onUpdateAvailable: () => () => {},
  onDownloadStarted: () => () => {},
  onUpdateProgress: () => () => {},
  onUpdateDownloaded: () => () => {},
};

const raw =
  typeof window !== "undefined" && (window as unknown as Record<string, unknown>).yggdrasil;

export const electronAPI: ElectronAPI = raw ? (raw as ElectronAPI) : EMPTY_API;

export const isElectronDesktop: boolean = raw !== undefined;
