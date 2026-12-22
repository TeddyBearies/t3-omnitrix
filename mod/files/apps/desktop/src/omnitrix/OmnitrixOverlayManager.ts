// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { statSync as statOriginalFile } from "node:original-fs";
import * as path from "node:path";
import * as Electron from "electron";

import type {
  DesktopOmnitrixAction,
  DesktopOmnitrixCaptureItem,
  DesktopOmnitrixOverlayConfig,
  DesktopOmnitrixOverlayState,
  DesktopOmnitrixOverlayStatus,
} from "@t3tools/contracts";

import {
  OMNITRIX_ACTION_CHANNEL,
  OMNITRIX_GET_STATUS_CHANNEL,
  OMNITRIX_LINK_JETRAY_CHANNEL,
  OMNITRIX_PREVIEW_NOTCH_PEEK_CHANNEL,
  OMNITRIX_RESET_DIAL_POSITION_CHANNEL,
  OMNITRIX_SET_DIAL_PINNED_CHANNEL,
  OMNITRIX_SUMMON_DIAL_CHANNEL,
  OMNITRIX_SYNC_CONFIG_CHANNEL,
  OMNITRIX_SYNC_STATE_CHANNEL,
  OMNITRIX_TOGGLE_NOTCH_DRAWER_CHANNEL,
  OMNITRIX_TOGGLE_QUICK_CHAT_CHANNEL,
  OMNITRIX_UNLINK_JETRAY_CHANNEL,
} from "../ipc/channels.ts";
import { buildNotchOverlayHtml } from "./overlayHtml.ts";
import { createClipboardHistory } from "./clipboardHistory.ts";
import { createNotchDragWatcher } from "./notchDragWatcher.ts";
import { startScreenshotWatcher, type ScreenshotAccess } from "./screenshotWatcher.ts";
import { registerChromastoneIpc } from "./chromastoneIpc.ts";
import { omnitrixPaths } from "@t3tools/shared/omnitrixPaths";
import {
  chooseNotchDisplay,
  displayTopologyKey,
  NO_NOTCH,
  notchWindowBounds,
  probeNotchHardwareAsync,
  type NotchHardwareMetrics,
} from "./notchHardware.ts";
import {
  clampCompactCenter,
  compactBounds,
  defaultDialCenter,
  dockToNearestEdge,
  magnetizeToEdge,
  openCanvasFor,
  parseSavedDialCenters,
  recoverDialCenter,
  rectContainsPoint,
  resolveDragCenter,
  serializeSavedDialCenters,
  type DialDisplay,
  type DialPoint,
  type SavedDialCenters,
} from "./dialGeometry.ts";

const resolveJetrayLinkPath = () =>
  omnitrixPaths({
    homeDir: os.homedir(),
    t3Home: process.env.T3CODE_HOME,
    joinPath: path.join,
  }).jetrayLinkPath;
const resolveUpdatePaths = () =>
  omnitrixPaths({
    homeDir: os.homedir(),
    t3Home: process.env.T3CODE_HOME,
    joinPath: path.join,
  });
const NOTCH_DRAWER_HOTKEY = "Alt+Shift+Space";
/** No global dial hotkey unless the user picks one (Alt+Shift+O typed "Ø" and collided with other apps). */
const DEFAULT_DIAL_HOTKEY = "";
/** Clicking outside the open desktop watch closes it after this grace period so opening never self-closes. */
const DIAL_BLUR_CLOSE_GRACE_MS = 300;
const NOTCH_CANVAS_W = 640;
const NOTCH_CANVAS_H = 720;
/** Compact notch window: just the pill (plus a hair of padding) so it can receive file drags without blocking the menu bar. */
const NOTCH_COMPACT_DEFAULT_W = 420;
const NOTCH_COMPACT_PAD_W = 16;
const NOTCH_COMPACT_PAD_H = 4;

function readLocalServerOrigin(stateDir: string): string {
  try {
    const rtPath = path.join(stateDir, "server-runtime.json");
    if (fs.existsSync(rtPath)) {
      const parsed = JSON.parse(fs.readFileSync(rtPath, "utf8")) as {
        origin?: string;
        host?: string;
        port?: number;
      };
      if (parsed.origin) return parsed.origin.replace(/\/$/, "");
      if (parsed.host && parsed.port) return `http://${parsed.host}:${parsed.port}`;
    }
  } catch {
    // fallback below
  }
  return "http://127.0.0.1:3773";
}

function isJetrayLinkedOnDisk(): boolean {
  try {
    const linkPath = resolveJetrayLinkPath();
    if (!fs.existsSync(linkPath)) return false;
    const parsed = JSON.parse(fs.readFileSync(linkPath, "utf8")) as { token?: string };
    return typeof parsed.token === "string" && parsed.token.trim().length > 0;
  } catch {
    return false;
  }
}

function readSavedDialPositions(file: string): SavedDialCenters {
  try {
    if (!fs.existsSync(file)) return {};
    return parseSavedDialCenters(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return {};
  }
}

function writeSavedDialPositions(file: string, positions: SavedDialCenters): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, serializeSavedDialCenters(positions), "utf8");
  } catch {
    // ignore disk errors
  }
}

const DEFAULT_OVERLAY_CONFIG: DesktopOmnitrixOverlayConfig = {
  notchEnabled: true,
  hideNotchInFullscreen: true,
  notchUrgentPeekInFullscreen: true,
  notchAutoPeekOnWaiting: true,
  notchAutoPeekOnFinished: true,
  notchScreenShareStealth: false,
  quickChatEnabled: true,
  quickChatHotkey: "Alt+Space",
  quickChatScreenShareStealth: false,
  motionStyle: "fluid",
  dialEnabled: true,
  dialPinned: false,
  dialVisibility: "t3-only",
  dialHotkey: DEFAULT_DIAL_HOTKEY,
  dialSize: 1,
  dialOpacity: 1,
  // No global shortcuts until the renderer syncs the user's choice (hotkeys are opt-in).
  globalHotkeysEnabled: false,
};

const EMPTY_STATE: DesktopOmnitrixOverlayState = {
  activeCount: 0,
  waitingCount: 0,
  threads: [],
  projects: [],
  selectedThread: null,
};

function readInitialOverlayConfig(stateDir: string): DesktopOmnitrixOverlayConfig {
  try {
    const file = path.join(stateDir, "omnitrix-server-config.json");
    if (!fs.existsSync(file)) return DEFAULT_OVERLAY_CONFIG;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      modules?: {
        notchHud?: Partial<{
          enabled: boolean;
          hideInFullscreen: boolean;
          screenShareStealth: boolean;
        }>;
        quickChat?: Partial<{
          enabled: boolean;
          hotkey: string;
          screenShareStealth: boolean;
        }>;
        flyingWatch?: Partial<{ enabled: boolean }>;
      };
      dial?: Partial<{
        motionStyle: DesktopOmnitrixOverlayConfig["motionStyle"];
        reduceMotion: boolean;
        dialPinned: boolean;
        dialVisibility: DesktopOmnitrixOverlayConfig["dialVisibility"];
        dialHotkey: string;
        dialSize: number;
        dialOpacity: number;
        notchAutoPeekOnWaiting: boolean;
        notchAutoPeekOnFinished: boolean;
        notchUrgentPeekInFullscreen: boolean;
        notchClipboard: boolean;
        dialClipboard: boolean;
        dialFileDrop: boolean;
        globalHotkeysEnabled: boolean;
      }>;
      notch?: Partial<{
        pillOnNonNotch: boolean;
        fileDrop: boolean;
        preventMissionControl: boolean;
        showPrs: boolean;
        showUsage: boolean;
        showClips: boolean;
        autoPeekOnLowUsage: boolean;
        drawerHotkey: string;
        defaultView: DesktopOmnitrixOverlayConfig["notchDefaultView"];
        defaultProject: string;
        pinnedThreads: ReadonlyArray<string>;
        overviewRunning: boolean;
        overviewResults: boolean;
        overviewRecent: boolean;
        chatHeight: number;
        clipView: unknown;
      }>;
    };
    // Watch switched off: no dial window and no dial hotkey from the first frame, before the UI syncs.
    const dialEnabledAtBoot = parsed?.modules?.flyingWatch?.enabled !== false;
    const nh = parsed?.modules?.notchHud;
    const qc = parsed?.modules?.quickChat;
    const d = parsed?.dial;
    const n = parsed?.notch;
    const motionStyle: NonNullable<DesktopOmnitrixOverlayConfig["motionStyle"]> =
      d?.reduceMotion === true
        ? "minimal"
        : d?.motionStyle === "fluid" || d?.motionStyle === "snappy" || d?.motionStyle === "minimal"
          ? d.motionStyle
          : "fluid";
    const dialVisibility: NonNullable<DesktopOmnitrixOverlayConfig["dialVisibility"]> =
      d?.dialVisibility === "t3-only" ||
      d?.dialVisibility === "always" ||
      d?.dialVisibility === "when-needed" ||
      d?.dialVisibility === "hotkey-only"
        ? d.dialVisibility
        : "t3-only";
    return {
      ...DEFAULT_OVERLAY_CONFIG,
      dialEnabled: dialEnabledAtBoot,
      notchEnabled: typeof nh?.enabled === "boolean" ? nh.enabled : true,
      hideNotchInFullscreen: typeof nh?.hideInFullscreen === "boolean" ? nh.hideInFullscreen : true,
      notchScreenShareStealth:
        typeof nh?.screenShareStealth === "boolean" ? nh.screenShareStealth : false,
      quickChatEnabled: typeof qc?.enabled === "boolean" ? qc.enabled : true,
      quickChatHotkey:
        typeof qc?.hotkey === "string" && qc.hotkey.trim().length > 0
          ? qc.hotkey.trim()
          : "Alt+Space",
      quickChatScreenShareStealth:
        typeof qc?.screenShareStealth === "boolean" ? qc.screenShareStealth : false,
      motionStyle,
      ...(typeof d?.dialPinned === "boolean" ? { dialPinned: d.dialPinned } : {}),
      dialVisibility,
      ...(typeof d?.dialHotkey === "string" ? { dialHotkey: d.dialHotkey.trim() } : {}),
      ...(typeof d?.dialSize === "number" && Number.isFinite(d.dialSize)
        ? { dialSize: Math.max(0.85, Math.min(1.15, d.dialSize)) }
        : {}),
      ...(typeof d?.dialOpacity === "number" && Number.isFinite(d.dialOpacity)
        ? { dialOpacity: Math.max(0.6, Math.min(1, d.dialOpacity)) }
        : {}),
      ...(typeof d?.notchAutoPeekOnWaiting === "boolean"
        ? { notchAutoPeekOnWaiting: d.notchAutoPeekOnWaiting }
        : {}),
      ...(typeof d?.notchAutoPeekOnFinished === "boolean"
        ? { notchAutoPeekOnFinished: d.notchAutoPeekOnFinished }
        : {}),
      ...(typeof d?.notchUrgentPeekInFullscreen === "boolean"
        ? { notchUrgentPeekInFullscreen: d.notchUrgentPeekInFullscreen }
        : {}),
      ...(typeof d?.notchClipboard === "boolean" ? { notchClipboard: d.notchClipboard } : {}),
      ...(typeof d?.dialClipboard === "boolean" ? { dialClipboard: d.dialClipboard } : {}),
      ...(typeof d?.dialFileDrop === "boolean" ? { dialFileDrop: d.dialFileDrop } : {}),
      ...(typeof d?.globalHotkeysEnabled === "boolean"
        ? { globalHotkeysEnabled: d.globalHotkeysEnabled }
        : {}),
      ...(typeof n?.pillOnNonNotch === "boolean" ? { notchPillOnNonNotch: n.pillOnNonNotch } : {}),
      ...(typeof n?.fileDrop === "boolean" ? { notchFileDrop: n.fileDrop } : {}),
      ...(typeof n?.preventMissionControl === "boolean"
        ? { notchPreventMissionControl: n.preventMissionControl }
        : {}),
      ...(typeof n?.showPrs === "boolean" ? { notchShowPrs: n.showPrs } : {}),
      ...(typeof n?.showUsage === "boolean" ? { notchShowUsage: n.showUsage } : {}),
      ...(typeof n?.showClips === "boolean" ? { notchShowClips: n.showClips } : {}),
      ...(typeof n?.autoPeekOnLowUsage === "boolean"
        ? { notchAutoPeekOnLowUsage: n.autoPeekOnLowUsage }
        : {}),
      ...(typeof n?.drawerHotkey === "string" ? { notchDrawerHotkey: n.drawerHotkey.trim() } : {}),
      ...(n?.defaultView === "overview" ||
      n?.defaultView === "waiting" ||
      n?.defaultView === "running" ||
      n?.defaultView === "results" ||
      n?.defaultView === "recent"
        ? { notchDefaultView: n.defaultView }
        : {}),
      ...(typeof n?.defaultProject === "string" ? { notchDefaultProject: n.defaultProject } : {}),
      ...(Array.isArray(n?.pinnedThreads) ? { notchPinnedThreads: n.pinnedThreads } : {}),
      ...(typeof n?.overviewRunning === "boolean"
        ? { notchOverviewRunning: n.overviewRunning }
        : {}),
      ...(typeof n?.overviewResults === "boolean"
        ? { notchOverviewResults: n.overviewResults }
        : {}),
      ...(typeof n?.overviewRecent === "boolean" ? { notchOverviewRecent: n.overviewRecent } : {}),
      ...(typeof n?.chatHeight === "number" && Number.isFinite(n.chatHeight)
        ? { notchChatHeight: n.chatHeight }
        : {}),
      ...(n?.clipView === "grid" || n?.clipView === "comfy" || n?.clipView === "compact"
        ? { notchClipView: n.clipView }
        : {}),
    };
  } catch {
    return DEFAULT_OVERLAY_CONFIG;
  }
}

export type { NotchHardwareMetrics } from "./notchHardware.ts";

function formatHotkeyLabel(accelerator: string): string {
  if (process.platform === "darwin") {
    return accelerator
      .replace(/Alt\+/i, "⌥")
      .replace(/Shift\+/i, "⇧")
      .replace(/CommandOrControl\+/i, "⌘");
  }
  return accelerator.replace(/CommandOrControl\+/i, "Ctrl+");
}

export interface OmnitrixOverlayController {
  readonly dispose: () => void;
  readonly getStatus: () => DesktopOmnitrixOverlayStatus;
}

export function startOmnitrixOverlayManager(input: {
  readonly preloadDir: string;
  readonly stateDir: string;
  readonly desktopAppUrl: string;
  readonly getLocalBearerToken?: () => Promise<string>;
}): OmnitrixOverlayController {
  const overlayPreloadPath = path.join(input.preloadDir, "omnitrix-overlay-preload.cjs");
  const dialPositionPath = path.join(input.stateDir, "omnitrix-dial-pos.json");
  const dialUrl = new URL(input.desktopAppUrl);
  dialUrl.searchParams.set("omnitrix-overlay", "dial");
  const dialPageUrl = dialUrl.toString();
  const appPath = Electron.app.getAppPath();
  const installedBuildAt = appPath.endsWith(".asar")
    ? statOriginalFile(appPath, { throwIfNoEntry: false })?.mtime.toISOString()
    : undefined;
  let config: DesktopOmnitrixOverlayConfig = readInitialOverlayConfig(input.stateDir);
  let latestState: DesktopOmnitrixOverlayState = EMPTY_STATE;
  let notchWindow: Electron.BrowserWindow | null = null;
  let dialWindow: Electron.BrowserWindow | null = null;
  let registeredHotkey: string | null = null;
  let registeredNotchHotkey: string | null = null;
  let registeredDialHotkey: string | null = null;
  let protocolRegistered = false;
  let dialTemporarilySummoned = false;
  let dialHiddenByUser = false;
  let disposed = false;

  // Unknown until the non-blocking hardware probe resolves on macOS (show nothing until known).
  let metrics: NotchHardwareMetrics | null = process.platform === "darwin" ? null : NO_NOTCH;
  const notchMetricsCache = new Map<string, NotchHardwareMetrics>();
  let notchProbeGeneration = 0;
  let savedDialPositions: SavedDialCenters = readSavedDialPositions(dialPositionPath);

  const isOverlayWindow = (win: Electron.BrowserWindow | null): boolean =>
    Boolean(win && (win === notchWindow || win === dialWindow));

  const findMainWindow = (): Electron.BrowserWindow | null => {
    const all = Electron.BrowserWindow.getAllWindows();
    for (const win of all) {
      if (!win.isDestroyed() && !isOverlayWindow(win)) {
        return win;
      }
    }
    return null;
  };

  // Open (peek/drawer) uses the full transparent canvas so animations never resize the OS window.
  // Compact shrinks to the pill itself and stays interactive, because macOS does not deliver file
  // drags to a click-through window; that is what lets you drop a file on the notch.
  let notchOpen = false;
  let notchChatBounds: { width: number; height: number } | null = null;
  const dropWindows = new Set<Electron.BrowserWindow>();
  let notchCompactW = NOTCH_COMPACT_DEFAULT_W;
  let notchCompactH = 40;

  const notchBoundsFor = (): Electron.Rectangle => {
    const activeMetrics = metrics ?? NO_NOTCH;
    const primary = Electron.screen.getPrimaryDisplay();
    const display = chooseNotchDisplay(Electron.screen.getAllDisplays(), primary, activeMetrics);
    return notchWindowBounds(
      display,
      activeMetrics,
      notchOpen
        ? (notchChatBounds ?? { width: NOTCH_CANVAS_W, height: NOTCH_CANVAS_H })
        : { width: notchCompactW, height: notchCompactH },
    );
  };
  // Macs without a camera notch get the pill only when the user asks for it; show nothing until probed.
  const notchSurfaceAllowed = (): boolean =>
    Boolean(
      metrics !== null &&
      config.notchEnabled &&
      (metrics.isMacNotch || config.notchPillOnNonNotch === true),
    );

  const applyNotchWindowMode = (win: Electron.BrowserWindow) => {
    if (dropWindows.has(win)) return;
    const bounds = notchBoundsFor();
    const current = win.getBounds();
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      win.setBounds(bounds, false);
    }
    // Compact and chat windows fit their content and accept native Finder drags.
    win.setIgnoreMouseEvents(notchOpen && !notchChatBounds, { forward: true });
  };

  const positionNotchCanvas = () => {
    if (!notchWindow || notchWindow.isDestroyed()) return;
    applyNotchWindowMode(notchWindow);
  };

  const shouldShowSystemDial = (): boolean => {
    if (disposed || config.dialEnabled === false) return false;
    if (dialHiddenByUser) return false;
    if (dialTemporarilySummoned) return true;
    if (config.dialPinned) return true;
    const vis = config.dialVisibility ?? "t3-only";
    if (vis === "always") return true;
    if (vis === "when-needed") {
      return latestState.activeCount > 0 || latestState.waitingCount > 0;
    }
    return false;
  };

  /** The closed core's center on `display`: its saved spot when that is still on screen, else bottom-right. */
  const computeDefaultDialCenter = (display: Electron.Display): DialPoint => {
    const saved = savedDialPositions[String(display.id)];
    if (saved && rectContainsPoint(display.workArea, saved)) {
      return clampCompactCenter(saved, display.workArea);
    }
    return defaultDialCenter(display.workArea);
  };
  const dialDisplays = (): DialDisplay[] =>
    Electron.screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea }));
  const saveDialCenter = () => {
    const display = Electron.screen.getDisplayNearestPoint(dialCenter);
    savedDialPositions = { ...savedDialPositions, [String(display.id)]: dialCenter };
    writeSavedDialPositions(dialPositionPath, savedDialPositions);
  };

  // On macOS, changing workspace visibility can transform the app's process type, which blinks every
  // window. State syncs run constantly, so only call through when the value changes, and skip the transform.
  const workspaceVisibility = new WeakMap<Electron.BrowserWindow, boolean>();
  const showOnAllSpaces = (win: Electron.BrowserWindow, visibleOnFullScreen: boolean) => {
    if (workspaceVisibility.get(win) === visibleOnFullScreen) return;
    workspaceVisibility.set(win, visibleOnFullScreen);
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen, skipTransformProcessType: true });
  };

  let dialOpen = false;
  let dialOpenedAt = 0;
  /** Home of the closed core (screen DIP). The open canvas may shift inward near edges; closing comes back here. */
  let dialCenter: DialPoint = { x: 0, y: 0 };
  /** Unclamped core center while dragging, so a drag can cross onto another monitor. */
  let dialDragRaw: DialPoint | null = null;
  const closeDialOnOutsideFocus = () => {
    if (!dialOpen || !dialWindow || dialWindow.isDestroyed()) return;
    if (dropWindows.has(dialWindow)) return;
    if (Date.now() - dialOpenedAt < DIAL_BLUR_CLOSE_GRACE_MS) return;
    dialWindow.webContents.send("omnitrix-overlay:close-dial");
  };
  const applyDialWindowMode = (win: Electron.BrowserWindow) => {
    if (dialOpen) {
      const { workArea } = Electron.screen.getDisplayNearestPoint(dialCenter);
      const { bounds, core } = openCanvasFor(dialCenter, workArea);
      win.setBounds(bounds, false);
      // The pointer is usually still on the core that was just clicked: keep that spot clickable
      // until the page re-syncs interactivity on its next pointer move.
      const cursor = Electron.screen.getCursorScreenPoint();
      const overCore = Math.hypot(cursor.x - core.x, cursor.y - core.y) <= 60;
      win.setIgnoreMouseEvents(!overCore && !dropWindows.has(win), { forward: true });
      return;
    }
    win.setBounds(compactBounds(dialCenter), false);
    win.setIgnoreMouseEvents(false, { forward: true });
  };

  const ensureNotchWindow = () => {
    if (disposed || !notchSurfaceAllowed()) {
      if (notchWindow && !notchWindow.isDestroyed()) {
        notchWindow.close();
      }
      notchWindow = null;
      return;
    }

    const allowFullscreen =
      !config.hideNotchInFullscreen ||
      (config.notchUrgentPeekInFullscreen !== false && latestState.waitingCount > 0);

    if (notchWindow && !notchWindow.isDestroyed()) {
      notchWindow.setContentProtection(config.notchScreenShareStealth);
      showOnAllSpaces(notchWindow, allowFullscreen);
      notchWindow.webContents.send("omnitrix-overlay:config", config);
      if (!notchWindow.isVisible()) notchWindow.showInactive();
      return;
    }

    const activeMetrics = metrics;
    if (!activeMetrics) return;
    notchOpen = false;
    notchChatBounds = null;
    notchCompactH =
      activeMetrics.notchHeight + NOTCH_COMPACT_PAD_H + (activeMetrics.isMacNotch ? 0 : 6);
    const initialBounds = notchBoundsFor();

    const win = new Electron.BrowserWindow({
      x: initialBounds.x,
      y: initialBounds.y,
      width: initialBounds.width,
      height: initialBounds.height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      skipTaskbar: true,
      focusable: false,
      show: false,
      ...(process.platform === "darwin"
        ? { type: "panel" as const, hiddenInMissionControl: true }
        : {}),
      webPreferences: {
        preload: overlayPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    win.setAlwaysOnTop(true, "screen-saver", 1);
    showOnAllSpaces(win, allowFullscreen);
    win.setContentProtection(config.notchScreenShareStealth);
    // Re-apply bounds after elevating level so macOS AppKit does not clamp below the menu bar.
    applyNotchWindowMode(win);

    const html = buildNotchOverlayHtml({
      isMacNotch: activeMetrics.isMacNotch,
      notchHeight: activeMetrics.notchHeight,
      cameraWidth: activeMetrics.cameraWidth,
      hotkeyLabel: formatHotkeyLabel(config.quickChatHotkey),
    });
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.once("ready-to-show", () => {
      if (!win.isDestroyed() && notchSurfaceAllowed()) {
        win.setAlwaysOnTop(true, "screen-saver", 1);
        applyNotchWindowMode(win);
        win.showInactive();
        win.webContents.send("omnitrix-overlay:config", config);
        win.webContents.send("omnitrix-overlay:state", latestState);
      }
    });
    win.on("closed", () => {
      dropWindows.delete(win);
      if (notchWindow === win) notchWindow = null;
    });
    notchWindow = win;
  };

  const ensureDialWindow = () => {
    const visible = shouldShowSystemDial();
    if (!visible) {
      if (dialWindow && !dialWindow.isDestroyed()) {
        dialWindow.hide();
      }
      return null;
    }

    if (dialWindow && !dialWindow.isDestroyed()) {
      dialWindow.setContentProtection(config.notchScreenShareStealth);
      dialWindow.setOpacity(Math.max(0.45, Math.min(1, config.dialOpacity ?? 1)));
      showOnAllSpaces(dialWindow, true);
      dialWindow.webContents.send("omnitrix-overlay:config", config);
      dialWindow.webContents.send("omnitrix-overlay:state", latestState);
      if (!dialWindow.isVisible()) {
        dialWindow.showInactive();
      }
      return dialWindow;
    }

    const display = Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint());
    dialCenter = computeDefaultDialCenter(display);
    dialOpen = false;
    dialDragRaw = null;

    const win = new Electron.BrowserWindow({
      ...compactBounds(dialCenter),
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      ...(process.platform === "darwin"
        ? { type: "panel" as const, hiddenInMissionControl: true }
        : {}),
      webPreferences: {
        preload: overlayPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    win.setAlwaysOnTop(true, "floating", 1);
    showOnAllSpaces(win, true);
    win.setContentProtection(config.notchScreenShareStealth);
    win.setOpacity(Math.max(0.45, Math.min(1, config.dialOpacity ?? 1)));
    applyDialWindowMode(win);

    // Load the shared React watch directly from the app protocol so in-app and outside-T3 watches
    // run the exact same code and update together 1:1.
    void win.loadURL(dialPageUrl);
    win.once("ready-to-show", () => {
      if (!win.isDestroyed() && shouldShowSystemDial()) {
        win.setAlwaysOnTop(true, "floating", 1);
        applyDialWindowMode(win);
        win.showInactive();
        win.webContents.send("omnitrix-overlay:config", config);
        win.webContents.send("omnitrix-overlay:state", latestState);
        win.webContents.send("omnitrix-overlay:clipboard", clipboardHistory.list());
        if (dialTemporarilySummoned) {
          win.webContents.send("omnitrix-overlay:summon-dial");
        }
      }
    });
    win.on("blur", closeDialOnOutsideFocus);
    win.on("closed", () => {
      dropWindows.delete(win);
      if (dialWindow === win) dialWindow = null;
    });
    dialWindow = win;
    return win;
  };

  const summonDial = (atCursor = true): boolean => {
    if (disposed || config.dialEnabled === false) return false;
    dialHiddenByUser = false;
    dialTemporarilySummoned = true;
    dialOpenedAt = Date.now();
    const win = ensureDialWindow();
    if (!win || win.isDestroyed()) return false;
    if (atCursor) {
      // Summoned by hotkey or link: the core comes to the pointer (not saved as its home).
      const cursor = Electron.screen.getCursorScreenPoint();
      const display = Electron.screen.getDisplayNearestPoint(cursor);
      dialCenter = clampCompactCenter(cursor, display.workArea);
      applyDialWindowMode(win);
    }
    win.showInactive();
    if (atCursor) {
      // Take keyboard focus so arrows, Enter and Esc work right away.
      win.setFocusable(true);
      win.focus();
    }
    win.webContents.send("omnitrix-overlay:config", config);
    win.webContents.send("omnitrix-overlay:state", latestState);
    win.webContents.send("omnitrix-overlay:summon-dial");
    return true;
  };

  const resetDialPosition = () => {
    savedDialPositions = {};
    writeSavedDialPositions(dialPositionPath, savedDialPositions);
    dialCenter = defaultDialCenter(Electron.screen.getPrimaryDisplay().workArea);
    if (dialWindow && !dialWindow.isDestroyed()) {
      applyDialWindowMode(dialWindow);
    }
  };
  /** After displays change: keep the core on a screen that still exists. */
  const recoverDialPlacement = () => {
    if (!dialWindow || dialWindow.isDestroyed()) return;
    const next = recoverDialCenter({
      current: dialCenter,
      displays: dialDisplays(),
      saved: savedDialPositions,
      fallbackDisplayId: Electron.screen.getPrimaryDisplay().id,
    });
    if (next) dialCenter = next;
    dialDragRaw = null;
    applyDialWindowMode(dialWindow);
  };

  // Quick Chat lives inside the notch; there is no separate window.
  const toggleQuickChat = (
    open?: boolean,
    meta?: { threadId?: string; environmentId?: string },
  ) => {
    if (open === false || (!config.quickChatEnabled && open !== true) || !notchSurfaceAllowed()) {
      return false;
    }
    ensureNotchWindow();
    const win = notchWindow;
    if (!win || win.isDestroyed()) return false;
    win.setFocusable(true);
    win.focus();
    win.webContents.send("omnitrix-overlay:meta", { ...meta, toggle: open === undefined });
    return true;
  };

  const toggleNotchDrawer = () => {
    if (!notchSurfaceAllowed()) return;
    ensureNotchWindow();
    if (notchWindow && !notchWindow.isDestroyed()) {
      notchWindow.webContents.send("omnitrix-overlay:toggle-drawer");
    }
  };

  const syncGlobalHotkey = () => {
    for (const key of [registeredHotkey, registeredNotchHotkey, registeredDialHotkey]) {
      if (key) {
        try {
          Electron.globalShortcut.unregister(key);
        } catch {}
      }
    }
    registeredHotkey = null;
    registeredNotchHotkey = null;
    registeredDialHotkey = null;

    // Settings → Omnitrix → Hotkeys master switch. Off means no system-wide shortcuts at all.
    if (config.globalHotkeysEnabled === false) return;

    // Quick Chat lives in the notch: without a notch window its hotkey would just eat the key.
    if (config.quickChatEnabled && notchSurfaceAllowed()) {
      const candidate = config.quickChatHotkey || "Alt+Space";
      try {
        const ok = Electron.globalShortcut.register(candidate, () => {
          toggleQuickChat();
        });
        if (ok) registeredHotkey = candidate;
      } catch {
        registeredHotkey = null;
      }
    }
    const drawerHotkey = (config.notchDrawerHotkey ?? NOTCH_DRAWER_HOTKEY).trim();
    if (notchSurfaceAllowed() && drawerHotkey) {
      try {
        const ok = Electron.globalShortcut.register(drawerHotkey, () => {
          toggleNotchDrawer();
        });
        if (ok) registeredNotchHotkey = drawerHotkey;
      } catch {
        registeredNotchHotkey = null;
      }
    }
    if (config.dialEnabled !== false) {
      const candidate = (config.dialHotkey || DEFAULT_DIAL_HOTKEY).trim();
      if (candidate) {
        try {
          const ok = Electron.globalShortcut.register(candidate, () => {
            summonDial(true);
          });
          if (ok) registeredDialHotkey = candidate;
        } catch {
          registeredDialHotkey = null;
        }
      }
    }
  };

  const getStatus = (): DesktopOmnitrixOverlayStatus => ({
    platform: process.platform,
    ...(installedBuildAt ? { installedBuildAt } : {}),
    notchSupported: metrics?.isMacNotch ?? false,
    notchVisible: Boolean(notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()),
    quickChatVisible: false,
    dialVisible: Boolean(dialWindow && !dialWindow.isDestroyed() && dialWindow.isVisible()),
    dialPinned: Boolean(config.dialPinned),
    hotkeyRegistered: registeredHotkey,
    notchDrawerHotkey: registeredNotchHotkey,
    dialHotkeyRegistered: registeredDialHotkey,
    protocolRegistered,
    jetrayLinked: isJetrayLinkedOnDisk(),
    jetrayLinkPath: resolveJetrayLinkPath(),
  });

  const clipboardHistory = createClipboardHistory(
    (clips) => {
      for (const win of [notchWindow, dialWindow]) {
        if (win && !win.isDestroyed()) win.webContents.send("omnitrix-overlay:clipboard", clips);
      }
      // The in-app floating watch shows the same list.
      forwardActionToMain({ type: "clipboard-history", clips });
    },
    // Saved next to the screenshots folder, so Clips survive quitting and updates.
    { storeDir: path.join(path.dirname(input.stateDir), "clips") },
  );

  // Whether macOS lets us read the folder screenshots are saved to; Clips explains it when not.
  let screenshotAccess: ScreenshotAccess = { blocked: false, folder: "", toClipboard: false };
  const screenshotsDir = path.join(path.dirname(input.stateDir), "screenshots");
  const screenshotWatcher = startScreenshotWatcher({
    screenshotsDir,
    onScreenshot: (filePath) => {
      clipboardHistory.captureScreenshot(filePath);
    },
    onAccess: (access) => {
      screenshotAccess = access;
      for (const win of [notchWindow, dialWindow]) {
        if (win && !win.isDestroyed()) {
          win.webContents.send("omnitrix-overlay:screenshot-access", access);
        }
      }
    },
  });

  const notchDragWatcher = createNotchDragWatcher({
    preloadDir: input.preloadDir,
    onDragStart: () => {
      if (disposed) return;
      if (
        notchWindow &&
        !notchWindow.isDestroyed() &&
        notchSurfaceAllowed() &&
        config.notchFileDrop !== false
      ) {
        notchWindow.webContents.send("omnitrix-overlay:external-drag", { active: true });
      }
      if (
        dialWindow &&
        !dialWindow.isDestroyed() &&
        dialWindow.isVisible() &&
        config.dialFileDrop !== false
      ) {
        dialWindow.webContents.send("omnitrix-overlay:external-drag", { active: true });
      }
    },
    onDragEnd: () => {
      if (notchWindow && !notchWindow.isDestroyed()) {
        notchWindow.webContents.send("omnitrix-overlay:external-drag", { active: false });
      }
      if (dialWindow && !dialWindow.isDestroyed()) {
        dialWindow.webContents.send("omnitrix-overlay:external-drag", { active: false });
      }
    },
  });

  const syncDragWatcher = () => {
    const notchDropActive = !disposed && notchSurfaceAllowed() && config.notchFileDrop !== false;
    const dialDropActive = !disposed && shouldShowSystemDial() && config.dialFileDrop !== false;
    notchDragWatcher.sync({
      enabled: notchDropActive || dialDropActive,
      clamp: notchDropActive && config.notchPreventMissionControl !== false,
    });
  };

  const forwardActionToMain = (action: DesktopOmnitrixAction) => {
    const main = findMainWindow();
    if (!main || main.isDestroyed()) return;
    if (
      action.type === "focus-thread" ||
      action.type === "open-settings" ||
      action.type === "open-model-settings" ||
      action.type === "open-new-thread-page" ||
      action.type === "open-artifacts" ||
      action.type === "new-thread-in-project" ||
      action.type === "add-project" ||
      action.type === "open-pull-requests" ||
      action.type === "open-usage" ||
      action.type === "deep-link" ||
      action.type === "drop-files" ||
      action.type === "attach-clips" ||
      // Dial pods that open something in T3 (palette, a page, an empty draft) need T3 in front.
      action.type === "fire-wheel-action" ||
      (action.type === "create-thread" &&
        action.text.trim().length === 0 &&
        !action.clipIds?.length)
    ) {
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    }
    main.webContents.send(OMNITRIX_ACTION_CHANNEL, action);
  };

  // Handle `t3omnitrix://` deep links from Jetray (Raycast) and external callers.
  const handleOmnitrixUrl = (rawUrl: string): boolean => {
    if (!rawUrl || !rawUrl.toLowerCase().startsWith("t3omnitrix://")) return false;
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      const segs = parsed.pathname.split("/").filter(Boolean);
      const queryMode = parsed.searchParams.get("mode")?.toLowerCase();
      const prompt = parsed.searchParams.get("prompt") ?? undefined;

      if (host === "quickchat") {
        const threadId = segs[0]
          ? decodeURIComponent(segs[0])
          : (parsed.searchParams.get("threadId") ?? undefined);
        const match = threadId ? latestState.threads.find((t) => t.id === threadId) : undefined;
        const meta = threadId
          ? {
              threadId,
              ...(match?.environmentId ? { environmentId: match.environmentId } : {}),
            }
          : undefined;
        toggleQuickChat(true, meta);
        return true;
      }
      if (host === "notch") {
        toggleNotchDrawer();
        return true;
      }
      if (host === "dial") {
        summonDial(true);
        return true;
      }
      if (host === "thread" && segs[0]) {
        const threadId = decodeURIComponent(segs[0]);
        const match = latestState.threads.find((t) => t.id === threadId);
        if (queryMode === "quickchat") {
          toggleQuickChat(true, {
            threadId,
            ...(match?.environmentId ? { environmentId: match.environmentId } : {}),
          });
        } else {
          forwardActionToMain({ type: "deep-link", route: "thread", threadId });
        }
        return true;
      }
      if (host === "capture") {
        const threadId = segs[0] ? decodeURIComponent(segs[0]) : undefined;
        forwardActionToMain({
          type: "deep-link",
          route: "capture",
          ...(threadId ? { threadId } : {}),
        });
        return true;
      }
      if (host === "new") {
        forwardActionToMain({ type: "deep-link", route: "new", ...(prompt ? { prompt } : {}) });
        return true;
      }
      if (host === "hub" || host === "settings") {
        forwardActionToMain({ type: "deep-link", route: "hub" });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  try {
    protocolRegistered = Electron.app.setAsDefaultProtocolClient("t3omnitrix");
  } catch {
    protocolRegistered = false;
  }

  const onOpenUrl = (event: Electron.Event, url: string) => {
    if (handleOmnitrixUrl(url)) {
      event.preventDefault();
    }
  };
  const onSecondInstance = (_event: Electron.Event, argv: string[]) => {
    for (const arg of argv) {
      if (arg.toLowerCase().startsWith("t3omnitrix://")) {
        handleOmnitrixUrl(arg);
        break;
      }
    }
  };
  Electron.app.on("open-url", onOpenUrl);
  Electron.app.on("second-instance", onSecondInstance);
  for (const arg of process.argv) {
    if (arg.toLowerCase().startsWith("t3omnitrix://")) {
      setTimeout(() => handleOmnitrixUrl(arg), 800);
      break;
    }
  }

  const onSetMouseInteractive = (
    event: Electron.IpcMainEvent,
    payload: { interactive?: boolean; focusable?: boolean },
  ) => {
    const win = Electron.BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || (win !== notchWindow && win !== dialWindow)) return;
    const interactive = Boolean(payload?.interactive);
    const focusable = Boolean(payload?.focusable);
    if (dropWindows.has(win)) return;
    if (win === notchWindow && (!notchOpen || notchChatBounds)) {
      win.setIgnoreMouseEvents(false, { forward: true });
      if (!notchOpen) return;
      if (interactive && focusable) {
        win.setFocusable(true);
        win.focus();
      }
      return;
    }
    if (win === dialWindow && !dialOpen) {
      win.setIgnoreMouseEvents(false, { forward: true });
      return;
    }
    win.setIgnoreMouseEvents(!interactive, { forward: true });
    win.setFocusable(interactive && focusable);
    if (interactive && focusable) {
      win.focus();
    }
  };

  const onSetDropActive = (event: Electron.IpcMainEvent, active: boolean) => {
    const win = Electron.BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || !isOverlayWindow(win)) return;
    if (active === true) {
      dropWindows.add(win);
      win.setIgnoreMouseEvents(false, { forward: true });
    } else if (dropWindows.delete(win)) {
      if (win === notchWindow) applyNotchWindowMode(win);
      else applyDialWindowMode(win);
    }
  };

  const onMoveDial = (_event: Electron.IpcMainEvent, payload: { dx?: number; dy?: number }) => {
    if (!dialWindow || dialWindow.isDestroyed()) return;
    const dx = Number(payload?.dx ?? 0);
    const dy = Number(payload?.dy ?? 0);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
    // Only the closed core is draggable.
    if (dialOpen) return;
    const raw = dialDragRaw ?? dialCenter;
    dialDragRaw = { x: raw.x + dx, y: raw.y + dy };
    dialCenter = resolveDragCenter(dialDragRaw, dialDisplays()).center;
    dialWindow.setBounds(compactBounds(dialCenter), false);
  };

  /** Drag released: stick to a nearby left or right edge, then remember the spot for this display. */
  const onEndDialDrag = () => {
    dialDragRaw = null;
    if (!dialWindow || dialWindow.isDestroyed()) return;
    const { workArea } = Electron.screen.getDisplayNearestPoint(dialCenter);
    dialCenter = magnetizeToEdge(dialCenter, workArea);
    applyDialWindowMode(dialWindow);
    saveDialCenter();
  };

  const onSetDialOpen = (event: Electron.IpcMainEvent, payload: { open?: boolean }) => {
    const win = Electron.BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win !== dialWindow) return;
    const next = Boolean(payload?.open);
    if (next === dialOpen) return;
    dialOpen = next;
    dialDragRaw = null;
    if (next) {
      dialOpenedAt = Date.now();
    }
    applyDialWindowMode(win);
    if (next) {
      // Never steal OS focus mid-drag (e.g. Finder file drag dwelling on the orb to open Drop Ring).
      if (!dropWindows.has(win)) {
        win.setFocusable(true);
        win.focus();
      }
    } else {
      win.setFocusable(false);
    }
  };

  /** "Dock to nearest edge" (also the drag-release fallback for older dial pages). */
  const onSnapDialEdge = () => {
    dialDragRaw = null;
    if (!dialWindow || dialWindow.isDestroyed()) return;
    const { workArea } = Electron.screen.getDisplayNearestPoint(dialCenter);
    dialCenter = dockToNearestEdge(dialCenter, workArea);
    applyDialWindowMode(dialWindow);
    saveDialCenter();
  };

  const onHideDial = () => {
    dialTemporarilySummoned = false;
    dialHiddenByUser = true;
    if (dialWindow && !dialWindow.isDestroyed()) {
      dialWindow.hide();
    }
  };

  const onSetNotchOpen = (
    event: Electron.IpcMainEvent,
    payload: { open?: boolean; width?: number; height?: number },
  ) => {
    const win = Electron.BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win !== notchWindow || dropWindows.has(win)) return;
    notchOpen = Boolean(payload?.open);
    const w = Number(payload?.width);
    const h = Number(payload?.height);
    const hasSize = Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0;
    notchChatBounds =
      notchOpen && hasSize
        ? {
            width: Math.max(120, Math.min(NOTCH_CANVAS_W, Math.round(w))),
            height: Math.max(24, Math.min(NOTCH_CANVAS_H, Math.round(h))),
          }
        : null;
    if (!notchOpen) {
      if (Number.isFinite(w) && w > 0) {
        notchCompactW = Math.max(120, Math.min(NOTCH_CANVAS_W, Math.round(w)));
      }
      if (Number.isFinite(h) && h > 0) {
        notchCompactH = Math.max(24, Math.min(120, Math.round(h)));
      }
    }
    applyNotchWindowMode(win);
  };

  // Kept as a no-op compatibility handler in case any legacy caller invokes setNotchBounds.
  const onSetNotchBounds = () => {
    // Fixed click-through canvas never resizes OS bounds on hover/expand.
  };

  const onOpenQuickChat = (
    _event: Electron.IpcMainEvent,
    payload: { threadId?: string; environmentId?: string },
  ) => {
    toggleQuickChat(true, payload);
  };
  const onOverlayAction = (_event: Electron.IpcMainEvent, action: DesktopOmnitrixAction) => {
    if (!action || typeof action !== "object" || !("type" in action)) return;
    if (action.type === "copy-clip") {
      void clipboardHistory.copy(action.id).catch(() => false);
      return;
    }
    if (action.type === "clear-clips") {
      clipboardHistory.clear();
      return;
    }
    if (action.type === "pin-clip") {
      clipboardHistory.pin(action.id, Boolean(action.pinned));
      return;
    }
    if (action.type === "fix-screenshot-access") {
      // Both fixes are macOS settings.
      if (process.platform !== "darwin") return;
      if (action.fix === "allow") {
        // Reading the folder again lets macOS ask; the pane is where a refusal is undone.
        screenshotWatcher.recheck();
        void Electron.shell.openExternal(
          "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
        );
        return;
      }
      // Save new screenshots straight into Omnitrix's own folder, which needs no permission.
      childProcess.execFile(
        "/usr/bin/defaults",
        ["write", "com.apple.screencapture", "location", screenshotWatcher.screenshotsDir],
        () => {
          childProcess.execFile("/usr/bin/killall", ["SystemUIServer"], () => undefined);
          screenshotWatcher.recheck();
        },
      );
      return;
    }
    if (action.type === "open-screenshots-folder") {
      try {
        fs.mkdirSync(screenshotWatcher.screenshotsDir, { recursive: true });
      } catch {}
      void Electron.shell.openPath(screenshotWatcher.screenshotsDir);
      return;
    }
    if (action.type === "open-external-url") {
      try {
        const parsed = new URL(action.url);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          void Electron.shell.openExternal(parsed.toString());
        }
      } catch {
        // ignore invalid URL
      }
      return;
    }
    if (action.type === "reveal-file") {
      // Chat replies can link local files; show them in Finder rather than opening (and so running) them.
      if (typeof action.path === "string" && action.path.length < 4096) {
        let target = action.path.replace(/^file:\/\//i, "");
        try {
          target = decodeURIComponent(target);
        } catch {
          // keep the raw path
        }
        if (target.startsWith("~/")) target = path.join(os.homedir(), target.slice(2));
        target = target.replace(/[#?].*$/, "");
        if (path.isAbsolute(target) && fs.existsSync(target)) Electron.shell.showItemInFolder(target);
      }
      return;
    }
    if (action.type === "disable-watch") {
      config = { ...config, dialEnabled: false };
      dialTemporarilySummoned = false;
      ensureDialWindow();
      syncDragWatcher();
      syncGlobalHotkey();
      forwardActionToMain(action);
      return;
    }
    if (action.type === "toggle-dial-pin") {
      config = { ...config, dialPinned: action.pinned };
      if (!action.pinned && config.dialVisibility === "t3-only") {
        dialTemporarilySummoned = false;
      } else if (action.pinned) {
        dialHiddenByUser = false;
      }
      ensureDialWindow();
      syncDragWatcher();
    }
    forwardActionToMain(action);
  };
  const onRequestState = (event: Electron.IpcMainEvent) => {
    event.sender.send("omnitrix-overlay:config", config);
    event.sender.send("omnitrix-overlay:state", latestState);
    event.sender.send("omnitrix-overlay:clipboard", clipboardHistory.list());
    event.sender.send("omnitrix-overlay:screenshot-access", screenshotAccess);
    if (
      dialWindow &&
      event.sender === dialWindow.webContents &&
      dialTemporarilySummoned &&
      !dialOpen
    ) {
      event.sender.send("omnitrix-overlay:summon-dial");
    }
  };

  Electron.ipcMain.on("omnitrix-overlay:set-mouse-interactive", onSetMouseInteractive);
  Electron.ipcMain.on("omnitrix-overlay:set-drop-active", onSetDropActive);
  Electron.ipcMain.on("omnitrix-overlay:move-dial", onMoveDial);
  Electron.ipcMain.on("omnitrix-overlay:set-dial-open", onSetDialOpen);
  Electron.ipcMain.on("omnitrix-overlay:snap-dial-edge", onSnapDialEdge);
  Electron.ipcMain.on("omnitrix-overlay:end-dial-drag", onEndDialDrag);
  Electron.ipcMain.on("omnitrix-overlay:hide-dial", onHideDial);
  Electron.ipcMain.on("omnitrix-overlay:set-notch-bounds", onSetNotchBounds);
  Electron.ipcMain.on("omnitrix-overlay:set-notch-open", onSetNotchOpen);
  Electron.ipcMain.on("omnitrix-overlay:open-quick-chat", onOpenQuickChat);
  Electron.ipcMain.on("omnitrix-overlay:action", onOverlayAction);
  Electron.ipcMain.on("omnitrix-overlay:request-state", onRequestState);

  const isTrustedMainSender = (event: Electron.IpcMainInvokeEvent): boolean => {
    const owner = Electron.BrowserWindow.fromWebContents(event.sender);
    return Boolean(owner && !owner.isDestroyed() && !isOverlayWindow(owner));
  };
  registerChromastoneIpc(isTrustedMainSender);
  Electron.ipcMain.removeHandler("omnitrix:test-jetray-link");
  Electron.ipcMain.removeHandler("omnitrix:choose-open-design-app");
  Electron.ipcMain.handle("omnitrix:choose-open-design-app", async (event) => {
    if (!isTrustedMainSender(event) || process.platform !== "darwin") return null;
    const owner = Electron.BrowserWindow.fromWebContents(event.sender);
    if (!owner) return null;
    const result = await Electron.dialog.showOpenDialog(owner, {
      title: "Choose the Open Design app",
      defaultPath: "/Applications",
      properties: ["openFile"],
      filters: [{ name: "macOS Applications", extensions: ["app"] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  Electron.ipcMain.removeHandler("omnitrix:open-update-log");
  // The renderer never names a path: main resolves the updater's own log, or the folder holding it.
  Electron.ipcMain.handle("omnitrix:open-update-log", async (event) => {
    if (!isTrustedMainSender(event)) return false;
    const { updateLogPath, repackerDir } = resolveUpdatePaths();
    if (fs.existsSync(updateLogPath)) {
      return (await Electron.shell.openPath(updateLogPath)) === "";
    }
    if (fs.existsSync(repackerDir)) {
      return (await Electron.shell.openPath(repackerDir)) === "";
    }
    return false;
  });
  Electron.ipcMain.handle("omnitrix:test-jetray-link", async (event) => {
    if (!isTrustedMainSender(event) || !protocolRegistered) return false;
    await Electron.shell.openExternal("t3omnitrix://hub");
    return true;
  });

  Electron.ipcMain.removeHandler("omnitrix:clips");
  const clipAttachments = new Map<string, (ok: boolean) => void>();
  const promptEnhancements = new Map<
    string,
    (result: { ok: boolean; text?: string; model?: string; error?: string }) => void
  >();
  let nextClipAttachmentId = 0;
  const onClipAttached = (event: Electron.IpcMainEvent, requestId: string, ok: boolean) => {
    if (
      findMainWindow()?.webContents !== event.sender ||
      event.senderFrame !== event.sender.mainFrame
    )
      return;
    clipAttachments.get(requestId)?.(ok === true);
  };
  const onPromptEnhanced = (
    event: Electron.IpcMainEvent,
    requestId: string,
    result: { ok: boolean; text?: string; model?: string; error?: string },
  ) => {
    if (
      findMainWindow()?.webContents !== event.sender ||
      event.senderFrame !== event.sender.mainFrame
    )
      return;
    promptEnhancements.get(requestId)?.(
      result && typeof result === "object"
        ? result
        : { ok: false, error: "Could not enhance prompt." },
    );
  };
  Electron.ipcMain.on("omnitrix:clip-attached", onClipAttached);
  Electron.ipcMain.on("omnitrix:prompt-enhanced", onPromptEnhanced);
  Electron.ipcMain.handle("omnitrix:clips", async (event, action: string, value?: unknown) => {
    const win = Electron.BrowserWindow.fromWebContents(event.sender);
    if (
      !win ||
      win.isDestroyed() ||
      event.senderFrame !== event.sender.mainFrame ||
      (!isOverlayWindow(win) && win !== findMainWindow())
    )
      throw new Error("Clips unavailable");
    if (action === "list") return clipboardHistory.list();
    if (action === "capture" && Array.isArray(value)) {
      const allowed =
        win === notchWindow
          ? config.notchEnabled && config.notchFileDrop !== false
          : config.dialEnabled !== false && config.dialFileDrop !== false;
      return allowed
        ? clipboardHistory.capture(value as DesktopOmnitrixCaptureItem[])
        : { ids: [], addedIds: [], skipped: value.length };
    }
    if (action === "read" && Array.isArray(value)) {
      return clipboardHistory.readClips(value.filter((id): id is string => typeof id === "string"));
    }
    if (
      action === "attach" &&
      value &&
      typeof value === "object" &&
      "type" in value &&
      value.type === "attach-clips" &&
      findMainWindow()
    ) {
      const request = value as Extract<DesktopOmnitrixAction, { type: "attach-clips" }>;
      if (
        !Array.isArray(request.ids) ||
        request.ids.length > 20 ||
        request.ids.some((id) => typeof id !== "string") ||
        typeof request.targetEnvironmentId !== "string" ||
        typeof request.targetThreadId !== "string" ||
        (request.targetProjectId !== undefined && typeof request.targetProjectId !== "string") ||
        (request.draftText !== undefined &&
          (typeof request.draftText !== "string" || request.draftText.length > 100_000))
      )
        return false;
      const requestId = String(++nextClipAttachmentId);
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => clipAttachments.get(requestId)?.(false), 30_000);
        clipAttachments.set(requestId, (ok) => {
          clearTimeout(timer);
          clipAttachments.delete(requestId);
          resolve(ok);
        });
        forwardActionToMain({ ...request, requestId });
      });
    }
    // The notch sends a message (with clips) and waits for T3 to confirm the turn started.
    if (action === "send" && value && typeof value === "object" && findMainWindow()) {
      const request = value as Extract<
        DesktopOmnitrixAction,
        { type: "send-message" } | { type: "create-thread" }
      >;
      const strings = (...values: unknown[]) => values.every((item) => typeof item === "string");
      const clipIds = request.clipIds ?? [];
      if (
        win !== notchWindow ||
        !Array.isArray(clipIds) ||
        clipIds.length > 20 ||
        clipIds.some((id) => typeof id !== "string") ||
        typeof request.text !== "string" ||
        request.text.length > 100_000 ||
        !(
          (request.type === "send-message" &&
            strings(request.environmentId, request.threadId, request.replyId)) ||
          (request.type === "create-thread" && strings(request.environmentId, request.projectId))
        )
      )
        return false;
      const requestId = String(++nextClipAttachmentId);
      return new Promise<boolean>((resolve) => {
        // Files upload before the turn starts, so allow for a slow upload.
        const timer = setTimeout(() => clipAttachments.get(requestId)?.(false), 120_000);
        clipAttachments.set(requestId, (ok) => {
          clearTimeout(timer);
          clipAttachments.delete(requestId);
          resolve(ok);
        });
        forwardActionToMain({ ...request, clipIds, requestId });
      });
    }
    if (action === "enhance" && value && typeof value === "object" && findMainWindow()) {
      const request = value as Extract<DesktopOmnitrixAction, { type: "enhance-prompt" }>;
      if (
        win !== notchWindow ||
        typeof request.environmentId !== "string" ||
        typeof request.prompt !== "string" ||
        request.prompt.length === 0 ||
        request.prompt.length > 32_000
      ) {
        return { ok: false, error: "Invalid prompt enhancement request." };
      }
      const requestId = String(++nextClipAttachmentId);
      return new Promise<{ ok: boolean; text?: string; model?: string; error?: string }>(
        (resolve) => {
          const timer = setTimeout(
            () =>
              promptEnhancements.get(requestId)?.({
                ok: false,
                error: "Enhancement timed out.",
              }),
            45_000,
          );
          promptEnhancements.set(requestId, (result) => {
            clearTimeout(timer);
            promptEnhancements.delete(requestId);
            resolve(result);
          });
          forwardActionToMain({ ...request, type: "enhance-prompt", requestId });
        },
      );
    }
    // Brings back what the last remove or "Clear history" took, for the Undo toast.
    if (action === "restore") return clipboardHistory.restore();
    if (typeof value !== "string") return false;
    if (action === "remove") return clipboardHistory.remove(value);
    if (action === "copy") return clipboardHistory.copy(value);
    if (action === "pin" || action === "unpin") {
      clipboardHistory.pin(value, action === "pin");
      return true;
    }
    return false;
  });

  Electron.ipcMain.removeHandler(OMNITRIX_SYNC_CONFIG_CHANNEL);
  Electron.ipcMain.handle(
    OMNITRIX_SYNC_CONFIG_CHANNEL,
    (event, nextConfig: DesktopOmnitrixOverlayConfig) => {
      if (!isTrustedMainSender(event)) return getStatus();
      if (nextConfig && typeof nextConfig === "object") {
        const wasPinned = Boolean(config.dialPinned);
        config = { ...config, ...nextConfig };
        if (config.dialPinned && !wasPinned) {
          dialHiddenByUser = false;
        }
        if (config.dialVisibility === "always" || config.dialVisibility === "when-needed") {
          dialHiddenByUser = false;
        }
        if (!config.dialPinned && config.dialVisibility === "t3-only") {
          dialTemporarilySummoned = false;
        }
        ensureNotchWindow();
        ensureDialWindow();
        syncDragWatcher();
        clipboardHistory.setEnabled(
          Boolean(
            (config.notchEnabled && config.notchClipboard && config.notchShowClips !== false) ||
            (config.dialEnabled !== false && config.dialClipboard),
          ),
        );
        syncGlobalHotkey();
      }
      return getStatus();
    },
  );

  Electron.ipcMain.removeHandler(OMNITRIX_SYNC_STATE_CHANNEL);
  Electron.ipcMain.handle(
    OMNITRIX_SYNC_STATE_CHANNEL,
    (event, nextState: DesktopOmnitrixOverlayState) => {
      if (!isTrustedMainSender(event)) return;
      if (nextState && typeof nextState === "object") {
        const prevWaiting = latestState.waitingCount;
        const prevRunningIds = new Set(
          latestState.threads.filter((t) => t.status === "running").map((t) => t.id),
        );
        latestState = nextState;

        if (notchWindow && !notchWindow.isDestroyed()) {
          const allowFullscreen =
            !config.hideNotchInFullscreen ||
            (config.notchUrgentPeekInFullscreen !== false && latestState.waitingCount > 0);
          showOnAllSpaces(notchWindow, allowFullscreen);
          notchWindow.webContents.send("omnitrix-overlay:state", latestState);

          if (config.notchEnabled) {
            if (latestState.waitingCount > prevWaiting && config.notchAutoPeekOnWaiting !== false) {
              notchWindow.webContents.send("omnitrix-overlay:preview-peek");
            } else if (config.notchAutoPeekOnFinished !== false && prevRunningIds.size > 0) {
              const justFinished = latestState.threads.find(
                (t) => prevRunningIds.has(t.id) && t.status === "idle",
              );
              if (justFinished) {
                notchWindow.webContents.send("omnitrix-overlay:preview-peek", {
                  kind: "finished",
                  title: justFinished.title,
                  projectName: justFinished.projectName,
                  projectIcon: justFinished.projectIcon ?? null,
                  environmentId: justFinished.environmentId,
                  threadId: justFinished.id,
                });
              }
            }
          }
        }
        if (dialWindow && !dialWindow.isDestroyed()) {
          dialWindow.webContents.send("omnitrix-overlay:state", latestState);
        }
        ensureDialWindow();
      }
    },
  );

  Electron.ipcMain.removeHandler(OMNITRIX_TOGGLE_QUICK_CHAT_CHANNEL);
  Electron.ipcMain.handle(
    OMNITRIX_TOGGLE_QUICK_CHAT_CHANNEL,
    (event, open?: boolean, meta?: { threadId?: string; environmentId?: string }) => {
      if (!isTrustedMainSender(event)) return false;
      return toggleQuickChat(open, meta);
    },
  );

  Electron.ipcMain.removeHandler(OMNITRIX_PREVIEW_NOTCH_PEEK_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_PREVIEW_NOTCH_PEEK_CHANNEL, (event) => {
    if (!isTrustedMainSender(event)) return;
    if (!config.notchEnabled) return;
    ensureNotchWindow();
    if (notchWindow && !notchWindow.isDestroyed()) {
      notchWindow.webContents.send("omnitrix-overlay:preview-peek");
    }
  });

  Electron.ipcMain.removeHandler(OMNITRIX_TOGGLE_NOTCH_DRAWER_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_TOGGLE_NOTCH_DRAWER_CHANNEL, (event) => {
    if (!isTrustedMainSender(event)) return;
    toggleNotchDrawer();
  });

  Electron.ipcMain.removeHandler(OMNITRIX_SET_DIAL_PINNED_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_SET_DIAL_PINNED_CHANNEL, (event, pinned: boolean) => {
    if (!isTrustedMainSender(event)) return getStatus();
    config = { ...config, dialPinned: Boolean(pinned) };
    if (pinned) {
      dialHiddenByUser = false;
    } else if (config.dialVisibility === "t3-only") {
      dialTemporarilySummoned = false;
    }
    ensureDialWindow();
    syncDragWatcher();
    return getStatus();
  });

  Electron.ipcMain.removeHandler(OMNITRIX_SUMMON_DIAL_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_SUMMON_DIAL_CHANNEL, (event, atCursor?: boolean) => {
    if (!isTrustedMainSender(event)) return false;
    return summonDial(atCursor !== false);
  });

  Electron.ipcMain.removeHandler(OMNITRIX_RESET_DIAL_POSITION_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_RESET_DIAL_POSITION_CHANNEL, (event) => {
    if (!isTrustedMainSender(event)) return;
    resetDialPosition();
  });

  Electron.ipcMain.removeHandler(OMNITRIX_LINK_JETRAY_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_LINK_JETRAY_CHANNEL, async (event) => {
    const jetrayLinkPath = resolveJetrayLinkPath();
    if (!isTrustedMainSender(event)) {
      return { ok: false, path: jetrayLinkPath, error: "Untrusted caller" };
    }
    if (!input.getLocalBearerToken) {
      return { ok: false, path: jetrayLinkPath, error: "Local token provider unavailable" };
    }
    try {
      const token = (await input.getLocalBearerToken()).trim();
      if (!token) {
        return { ok: false, path: jetrayLinkPath, error: "No local bearer token active" };
      }
      const dir = path.dirname(jetrayLinkPath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmpPath = `${jetrayLinkPath}.tmp`;
      const payload = JSON.stringify(
        {
          schemaVersion: 1,
          origin: readLocalServerOrigin(input.stateDir),
          token,
          protocol: "t3omnitrix",
          linkedAt: new Date().toISOString(),
        },
        null,
        2,
      );
      fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmpPath, jetrayLinkPath);
      try {
        fs.chmodSync(jetrayLinkPath, 0o600);
      } catch {
        // Windows does not support POSIX chmod
      }
      return { ok: true, path: jetrayLinkPath };
    } catch (err) {
      return {
        ok: false,
        path: jetrayLinkPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  Electron.ipcMain.removeHandler(OMNITRIX_UNLINK_JETRAY_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_UNLINK_JETRAY_CHANNEL, (event) => {
    if (!isTrustedMainSender(event)) return false;
    try {
      const jetrayLinkPath = resolveJetrayLinkPath();
      if (fs.existsSync(jetrayLinkPath)) fs.unlinkSync(jetrayLinkPath);
      return true;
    } catch {
      return false;
    }
  });

  Electron.ipcMain.removeHandler(OMNITRIX_GET_STATUS_CHANNEL);
  Electron.ipcMain.handle(OMNITRIX_GET_STATUS_CHANNEL, (event) => {
    if (!isTrustedMainSender(event)) return getStatus();
    return getStatus();
  });

  const onAppWindowBlur = () => {
    if (!dialOpen) return;
    setTimeout(() => {
      if (disposed || !dialOpen) return;
      const focused = Electron.BrowserWindow.getFocusedWindow();
      if (focused !== dialWindow) {
        closeDialOnOutsideFocus();
      }
    }, 0);
  };
  const onAppWindowFocus = (_event: Electron.Event, focusedWin: Electron.BrowserWindow) => {
    if (dialOpen && focusedWin !== dialWindow) {
      closeDialOnOutsideFocus();
    }
  };
  Electron.app.on("browser-window-blur", onAppWindowBlur);
  Electron.app.on("browser-window-focus", onAppWindowFocus);

  const refreshNotchMetrics = (rebuildIfNotchChanged: boolean) => {
    const generation = ++notchProbeGeneration;
    const displays = Electron.screen.getAllDisplays();
    const cacheKey = displayTopologyKey(displays);
    void probeNotchHardwareAsync(() => Electron.screen.getPrimaryDisplay(), {
      cacheKey,
      cache: notchMetricsCache,
    }).then((next) => {
      if (disposed || generation !== notchProbeGeneration) return;
      const prev = metrics;
      metrics = next;
      const notchChanged = prev !== null && prev.isMacNotch !== next.isMacNotch;
      if (rebuildIfNotchChanged && notchChanged && notchWindow && !notchWindow.isDestroyed()) {
        notchWindow.destroy();
        notchWindow = null;
      }
      ensureNotchWindow();
      positionNotchCanvas();
      syncDragWatcher();
      syncGlobalHotkey();
    });
  };

  const onDisplayMetricsChanged = () => {
    refreshNotchMetrics(false);
    recoverDialPlacement();
  };
  Electron.screen.on("display-metrics-changed", onDisplayMetricsChanged);
  // Plugging in or removing a screen can add or remove the notch: rebuild the notch for it.
  const onNotchDisplaysChanged = () => {
    refreshNotchMetrics(true);
  };
  Electron.screen.on("display-added", onNotchDisplaysChanged);
  Electron.screen.on("display-removed", onNotchDisplaysChanged);
  // A monitor unplugged (or added) must never strand the dial off screen.
  Electron.screen.on("display-removed", recoverDialPlacement);
  Electron.screen.on("display-added", recoverDialPlacement);

  if (metrics !== null) {
    ensureNotchWindow();
  } else {
    refreshNotchMetrics(false);
  }
  ensureDialWindow();
  syncDragWatcher();
  syncGlobalHotkey();

  return {
    getStatus,
    dispose: () => {
      disposed = true;
      for (const key of [registeredHotkey, registeredNotchHotkey, registeredDialHotkey]) {
        if (key) {
          try {
            Electron.globalShortcut.unregister(key);
          } catch {}
        }
      }
      registeredHotkey = null;
      registeredNotchHotkey = null;
      registeredDialHotkey = null;

      Electron.app.removeListener("open-url", onOpenUrl);
      Electron.app.removeListener("second-instance", onSecondInstance);
      Electron.app.removeListener("browser-window-blur", onAppWindowBlur);
      Electron.app.removeListener("browser-window-focus", onAppWindowFocus);
      Electron.screen.removeListener("display-metrics-changed", onDisplayMetricsChanged);
      Electron.screen.removeListener("display-added", onNotchDisplaysChanged);
      Electron.screen.removeListener("display-removed", onNotchDisplaysChanged);
      Electron.screen.removeListener("display-removed", recoverDialPlacement);
      Electron.screen.removeListener("display-added", recoverDialPlacement);
      Electron.ipcMain.removeListener("omnitrix-overlay:end-dial-drag", onEndDialDrag);
      Electron.ipcMain.removeListener(
        "omnitrix-overlay:set-mouse-interactive",
        onSetMouseInteractive,
      );
      Electron.ipcMain.removeListener("omnitrix-overlay:set-notch-open", onSetNotchOpen);
      Electron.ipcMain.removeListener("omnitrix-overlay:move-dial", onMoveDial);
      Electron.ipcMain.removeListener("omnitrix-overlay:set-dial-open", onSetDialOpen);
      // Not setEnabled(false): that drops clipboard clips, and they should be there next launch.
      void clipboardHistory.stop();
      notchDragWatcher.dispose();
      screenshotWatcher.dispose();
      Electron.ipcMain.removeListener("omnitrix-overlay:snap-dial-edge", onSnapDialEdge);
      Electron.ipcMain.removeListener("omnitrix-overlay:hide-dial", onHideDial);
      Electron.ipcMain.removeListener("omnitrix-overlay:set-notch-bounds", onSetNotchBounds);
      Electron.ipcMain.removeListener("omnitrix-overlay:open-quick-chat", onOpenQuickChat);
      Electron.ipcMain.removeListener("omnitrix-overlay:action", onOverlayAction);
      Electron.ipcMain.removeListener("omnitrix-overlay:set-drop-active", onSetDropActive);
      Electron.ipcMain.removeHandler("omnitrix:clips");
      Electron.ipcMain.removeHandler("omnitrix:test-jetray-link");
      Electron.ipcMain.removeHandler("omnitrix:choose-open-design-app");
      Electron.ipcMain.removeHandler("omnitrix:open-update-log");
      Electron.ipcMain.removeListener("omnitrix:clip-attached", onClipAttached);
      Electron.ipcMain.removeListener("omnitrix:prompt-enhanced", onPromptEnhanced);
      for (const finish of clipAttachments.values()) finish(false);
      for (const finish of promptEnhancements.values())
        finish({ ok: false, error: "Overlay closed." });
      Electron.ipcMain.removeListener("omnitrix-overlay:request-state", onRequestState);
      Electron.ipcMain.removeHandler(OMNITRIX_SYNC_CONFIG_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_SYNC_STATE_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_TOGGLE_QUICK_CHAT_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_PREVIEW_NOTCH_PEEK_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_TOGGLE_NOTCH_DRAWER_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_SET_DIAL_PINNED_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_SUMMON_DIAL_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_RESET_DIAL_POSITION_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_LINK_JETRAY_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_UNLINK_JETRAY_CHANNEL);
      Electron.ipcMain.removeHandler(OMNITRIX_GET_STATUS_CHANNEL);
      if (notchWindow && !notchWindow.isDestroyed()) notchWindow.destroy();
      if (dialWindow && !dialWindow.isDestroyed()) dialWindow.destroy();
      notchWindow = null;
      dialWindow = null;
    },
  };
}
