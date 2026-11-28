// electron/shared/contract.ts
//
// Single source of truth for the Electron <-> renderer IPC contract.
// Imported by electron/main.ts, electron/preload.ts and (types only) by
// src/lib/electron-client.ts so the Next.js app can use the same API whether
// it runs in a browser tab or inside Electron. No Node/Electron imports.

export const DEFAULT_PORT = 2302;
export const PORT_RANGE_START = 2302;
export const PORT_RANGE_END = 2399;

export const ELECTRON_CHANNELS = {
  // Main -> renderer events
  "electron:update-available": "electron:update-available",
  "electron:download-started": "electron:download-started",
  "electron:update-progress": "electron:update-progress",
  "electron:update-downloaded": "electron:update-downloaded",
  // Renderer -> main invocations
  "electron:get-version": "electron:get-version",
  "electron:check-for-updates": "electron:check-for-updates",
  "electron:download-update": "electron:download-update",
  "electron:quit-and-install": "electron:quit-and-install",
  "electron:open-external": "electron:open-external",
  "electron:minimize": "electron:minimize",
  "electron:maximize": "electron:maximize",
  "electron:unmaximize": "electron:unmaximize",
  "electron:close": "electron:close",
  "electron:get-data-directory": "electron:get-data-directory",
  "electron:choose-data-directory": "electron:choose-data-directory",
} as const;

export type ElectronChannel = (typeof ELECTRON_CHANNELS)[keyof typeof ELECTRON_CHANNELS];

export interface UpdateInfo {
  version: string;
  releaseNotes: string | null;
  releaseUrl: string | null;
}

export interface DownloadProgress {
  downloadId: number;
  receivedBytes: number;
  totalBytes: number;
}

export interface UpdateDownloaded {
  downloadId: number;
  savePath: string | null;
  version: string | null;
}
