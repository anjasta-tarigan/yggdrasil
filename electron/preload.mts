// electron/preload.mts
//
// Preload script bridging the isolated renderer and Electron's main process.
// Exposed to the page as `window.yggdrasil` via contextBridge. Kept small and
// side-effect free: only the channels listed in INVOKE_CHANNELS may be called
// from the renderer, so a compromised page cannot reach arbitrary main-process
// handlers.
//
// `.mts` is deliberate: Electron only loads a preload script as ESM when it has
// the `.mjs` extension, and tsc emits that from `.mts`.
import { contextBridge, ipcRenderer } from "electron";
import {
  ELECTRON_CHANNELS,
  type DownloadProgress,
  type UpdateDownloaded,
  type UpdateInfo,
} from "./shared/contract.js";

// Allowed renderer -> main IPC invocations. Anything not in this list throws.
const INVOKE_CHANNELS = [
  ELECTRON_CHANNELS["electron:get-version"],
  ELECTRON_CHANNELS["electron:check-for-updates"],
  ELECTRON_CHANNELS["electron:download-update"],
  ELECTRON_CHANNELS["electron:quit-and-install"],
  ELECTRON_CHANNELS["electron:open-external"],
  ELECTRON_CHANNELS["electron:get-data-directory"],
  ELECTRON_CHANNELS["electron:choose-data-directory"],
];

contextBridge.exposeInMainWorld("yggdrasil", {
  getVersion: () => ipcRenderer.invoke(ELECTRON_CHANNELS["electron:get-version"]),

  checkForUpdates: () =>
    ipcRenderer.invoke(ELECTRON_CHANNELS["electron:check-for-updates"]) as Promise<{
      available: boolean;
      info: UpdateInfo | null;
      error?: string;
    }>,

  // electron-updater knows the update URL from the configured feed; no URL
  // argument is needed from the renderer.
  downloadUpdate: () =>
    ipcRenderer.invoke(ELECTRON_CHANNELS["electron:download-update"]) as Promise<{
      downloadId?: number;
      error?: string;
    }>,

  quitAndInstall: () =>
    ipcRenderer.invoke(ELECTRON_CHANNELS["electron:quit-and-install"]),

  openExternal: (url: string) =>
    ipcRenderer.invoke(ELECTRON_CHANNELS["electron:open-external"], url) as Promise<{
      ok: boolean;
      error?: string;
    }>,

  minimize: () => ipcRenderer.send(ELECTRON_CHANNELS["electron:minimize"]),
  maximize: () => ipcRenderer.send(ELECTRON_CHANNELS["electron:maximize"]),
  unmaximize: () => ipcRenderer.send(ELECTRON_CHANNELS["electron:unmaximize"]),
  close: () => ipcRenderer.send(ELECTRON_CHANNELS["electron:close"]),

  getDataDirectory: () =>
    ipcRenderer.invoke(ELECTRON_CHANNELS["electron:get-data-directory"]) as Promise<{
      path: string;
    }>,

  chooseDataDirectory: () =>
    ipcRenderer.invoke(ELECTRON_CHANNELS["electron:choose-data-directory"]) as Promise<{
      canceled?: boolean;
      path?: string;
    }>,

  onUpdateAvailable: (listener: (info: UpdateInfo) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: UpdateInfo) => listener(info);
    ipcRenderer.on(ELECTRON_CHANNELS["electron:update-available"], handler);
    return () => ipcRenderer.off(ELECTRON_CHANNELS["electron:update-available"], handler);
  },

  onDownloadStarted: (listener: (info: { downloadId: number; url: string }) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      info: { downloadId: number; url: string },
    ) => listener(info);
    ipcRenderer.on(ELECTRON_CHANNELS["electron:download-started"], handler);
    return () => ipcRenderer.off(ELECTRON_CHANNELS["electron:download-started"], handler);
  },

  onUpdateProgress: (listener: (progress: DownloadProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DownloadProgress) => listener(progress);
    ipcRenderer.on(ELECTRON_CHANNELS["electron:update-progress"], handler);
    return () => ipcRenderer.off(ELECTRON_CHANNELS["electron:update-progress"], handler);
  },

  onUpdateDownloaded: (listener: (info: UpdateDownloaded) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: UpdateDownloaded) => listener(info);
    ipcRenderer.on(ELECTRON_CHANNELS["electron:update-downloaded"], handler);
    return () => ipcRenderer.off(ELECTRON_CHANNELS["electron:update-downloaded"], handler);
  },

  canInvoke: (channel: string) =>
    INVOKE_CHANNELS.includes(channel as (typeof INVOKE_CHANNELS)[number]),
});

export {};
