import { contextBridge, ipcRenderer } from "electron";
import type {
  DesktopOmnitrixAction,
  DesktopOmnitrixBridge,
  DesktopOmnitrixEnhancePromptResult,
} from "@t3tools/contracts";

interface OmnitrixOverlayApi {
  onState: (listener: (state: unknown) => void) => () => void;
  onMeta: (listener: (meta: unknown) => void) => () => void;
  onPreviewPeek: (listener: (payload?: unknown) => void) => () => void;
  onToggleDrawer: (listener: () => void) => () => void;
  onConfig: (listener: (config: unknown) => void) => () => void;
  onSummonDial: (listener: () => void) => () => void;
  onCloseDial: (listener: () => void) => () => void;
  onClipboard: (listener: (clips: unknown) => void) => () => void;
  onExternalDrag: (listener: (payload: { active: boolean }) => void) => () => void;
  /** Whether macOS lets Omnitrix read the folder screenshots are saved to. */
  onScreenshotAccess: (
    listener: (access: { blocked: boolean; folder: string; toClipboard: boolean }) => void,
  ) => () => void;
  /** Closed dial is a small interactive window (so it can take file drops); open uses the full canvas. */
  setDialOpen: (open: boolean) => void;
  setMouseInteractive: (interactive: boolean, focusable?: boolean) => void;
  moveDialWindow: (dx: number, dy: number) => void;
  snapDialToEdge: () => void;
  /** Drag released: the main process sticks the dial to a nearby edge and saves the spot. */
  endDialDrag: () => void;
  hideDialWindow: () => void;
  setNotchBounds: (width: number, height: number) => void;
  /** Compact notch is a tight, always-interactive hit window (so files can be dropped on it); open uses the full canvas. */
  setNotchOpen: (open: boolean, width?: number, height?: number) => void;
  openQuickChat: (threadId?: string, environmentId?: string) => void;
  dispatchAction: (action: unknown) => void;
  requestState: () => void;
  setDropActive: (active: boolean) => void;
  captureClips: NonNullable<DesktopOmnitrixBridge["captureClips"]>;
  readClips: NonNullable<DesktopOmnitrixBridge["readClips"]>;
  updateClip: NonNullable<DesktopOmnitrixBridge["updateClip"]>;
  attachClips: NonNullable<DesktopOmnitrixBridge["attachClips"]>;
  /** Sends a notch message (and its clips); resolves once T3 started the turn, false if it failed. */
  sendMessage: (
    action: Extract<DesktopOmnitrixAction, { type: "send-message" } | { type: "create-thread" }>,
  ) => Promise<boolean>;
  /** Enhances a Notch Quick Chat prompt via the main window's connected server. */
  enhancePrompt: (
    action: Extract<DesktopOmnitrixAction, { type: "enhance-prompt" }>,
  ) => Promise<DesktopOmnitrixEnhancePromptResult>;
}

const api: OmnitrixOverlayApi = {
  onState: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
    ipcRenderer.on("omnitrix-overlay:state", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:state", wrapped);
  },
  onMeta: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, meta: unknown) => listener(meta);
    ipcRenderer.on("omnitrix-overlay:meta", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:meta", wrapped);
  },
  onPreviewPeek: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload?: unknown) => listener(payload);
    ipcRenderer.on("omnitrix-overlay:preview-peek", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:preview-peek", wrapped);
  },
  onToggleDrawer: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("omnitrix-overlay:toggle-drawer", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:toggle-drawer", wrapped);
  },
  onConfig: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, config: unknown) => listener(config);
    ipcRenderer.on("omnitrix-overlay:config", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:config", wrapped);
  },
  onSummonDial: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("omnitrix-overlay:summon-dial", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:summon-dial", wrapped);
  },
  onCloseDial: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("omnitrix-overlay:close-dial", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:close-dial", wrapped);
  },
  onClipboard: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, clips: unknown) => listener(clips);
    ipcRenderer.on("omnitrix-overlay:clipboard", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:clipboard", wrapped);
  },
  onExternalDrag: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: { active: boolean }) =>
      listener(payload);
    ipcRenderer.on("omnitrix-overlay:external-drag", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:external-drag", wrapped);
  },
  onScreenshotAccess: (listener) => {
    const wrapped = (
      _event: Electron.IpcRendererEvent,
      access: { blocked: boolean; folder: string; toClipboard: boolean },
    ) => listener(access);
    ipcRenderer.on("omnitrix-overlay:screenshot-access", wrapped);
    return () => ipcRenderer.removeListener("omnitrix-overlay:screenshot-access", wrapped);
  },
  setDialOpen: (open) => {
    ipcRenderer.send("omnitrix-overlay:set-dial-open", { open });
  },
  setMouseInteractive: (interactive, focusable) => {
    ipcRenderer.send("omnitrix-overlay:set-mouse-interactive", { interactive, focusable });
  },
  moveDialWindow: (dx, dy) => {
    ipcRenderer.send("omnitrix-overlay:move-dial", { dx, dy });
  },
  snapDialToEdge: () => {
    ipcRenderer.send("omnitrix-overlay:snap-dial-edge");
  },
  endDialDrag: () => {
    ipcRenderer.send("omnitrix-overlay:end-dial-drag");
  },
  hideDialWindow: () => {
    ipcRenderer.send("omnitrix-overlay:hide-dial");
  },
  setNotchBounds: (width, height) => {
    ipcRenderer.send("omnitrix-overlay:set-notch-bounds", { width, height });
  },
  setNotchOpen: (open, width, height) => {
    ipcRenderer.send("omnitrix-overlay:set-notch-open", { open, width, height });
  },
  openQuickChat: (threadId, environmentId) => {
    ipcRenderer.send("omnitrix-overlay:open-quick-chat", { threadId, environmentId });
  },
  dispatchAction: (action) => {
    ipcRenderer.send("omnitrix-overlay:action", action);
  },
  requestState: () => {
    ipcRenderer.send("omnitrix-overlay:request-state");
  },
  setDropActive: (active) => ipcRenderer.send("omnitrix-overlay:set-drop-active", active),
  captureClips: (items) => ipcRenderer.invoke("omnitrix:clips", "capture", items),
  readClips: (ids) => ipcRenderer.invoke("omnitrix:clips", "read", ids),
  updateClip: (action, id) => ipcRenderer.invoke("omnitrix:clips", action, id),
  attachClips: (action) => ipcRenderer.invoke("omnitrix:clips", "attach", action),
  sendMessage: (action) => ipcRenderer.invoke("omnitrix:clips", "send", action),
  enhancePrompt: (action) => ipcRenderer.invoke("omnitrix:clips", "enhance", action),
};

contextBridge.exposeInMainWorld("omnitrixOverlay", api);
