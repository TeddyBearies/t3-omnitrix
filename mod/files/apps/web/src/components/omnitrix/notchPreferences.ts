import type { DesktopOmnitrixOverlayConfig } from "@t3tools/contracts";

import { createLocalStore } from "./createLocalStore";

/** Notch-only switches. Each one fully removes its feature from the notch when off. */
export interface OmnitrixNotchPreferences {
  /** Macs without a camera notch get a slim top-centre pill only when this is on. */
  readonly pillOnNonNotch: boolean;
  readonly fileDrop: boolean;
  /** Keep file drags over the notch below the menu bar so macOS Mission Control doesn't open. */
  readonly preventMissionControl: boolean;
  readonly showPrs: boolean;
  readonly showUsage: boolean;
  readonly showClips: boolean;
  readonly autoPeekOnLowUsage: boolean;
  /** Electron accelerator for the drawer (only registered while global hotkeys are on); empty turns it off. */
  readonly drawerHotkey: string;
  readonly defaultView: NonNullable<DesktopOmnitrixOverlayConfig["notchDefaultView"]>;
  readonly defaultProject: string;
  readonly pinnedThreads: ReadonlyArray<string>;
  readonly overviewRunning: boolean;
  readonly overviewResults: boolean;
  readonly overviewRecent: boolean;
  /** Notch chat reading-area height in px, set by dragging its resize grip. */
  readonly chatHeight: number;
  /** Clips tab layout: big previews, small previews, or icons only. */
  readonly clipView: "grid" | "comfy" | "compact";
}

export const DEFAULT_OMNITRIX_NOTCH_PREFS: OmnitrixNotchPreferences = {
  pillOnNonNotch: false,
  fileDrop: true,
  preventMissionControl: true,
  showPrs: true,
  showUsage: true,
  showClips: true,
  autoPeekOnLowUsage: true,
  drawerHotkey: "Alt+Shift+Space",
  defaultView: "overview",
  defaultProject: "",
  pinnedThreads: [],
  overviewRunning: true,
  overviewResults: true,
  overviewRecent: true,
  chatHeight: 372,
  clipView: "comfy",
};

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizeNotchPreferences(raw: unknown): OmnitrixNotchPreferences {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<
    Record<keyof OmnitrixNotchPreferences, unknown>
  >;
  const d = DEFAULT_OMNITRIX_NOTCH_PREFS;
  const defaultView = input.defaultView;
  return {
    overviewRunning: bool(input.overviewRunning, d.overviewRunning),
    overviewResults: bool(input.overviewResults, d.overviewResults),
    overviewRecent: bool(input.overviewRecent, d.overviewRecent),
    chatHeight:
      typeof input.chatHeight === "number" && Number.isFinite(input.chatHeight)
        ? Math.max(160, Math.min(560, Math.round(input.chatHeight)))
        : d.chatHeight,
    clipView:
      input.clipView === "grid" || input.clipView === "compact" || input.clipView === "comfy"
        ? input.clipView
        : d.clipView,
    pillOnNonNotch: bool(input.pillOnNonNotch, d.pillOnNonNotch),
    fileDrop: bool(input.fileDrop, d.fileDrop),
    preventMissionControl: bool(input.preventMissionControl, d.preventMissionControl),
    showPrs: bool(input.showPrs, d.showPrs),
    showUsage: bool(input.showUsage, d.showUsage),
    showClips: bool(input.showClips, d.showClips),
    autoPeekOnLowUsage: bool(input.autoPeekOnLowUsage, d.autoPeekOnLowUsage),
    drawerHotkey:
      typeof input.drawerHotkey === "string" ? input.drawerHotkey.trim() : d.drawerHotkey,
    defaultView:
      defaultView === "waiting" ||
      defaultView === "running" ||
      defaultView === "results" ||
      defaultView === "recent"
        ? defaultView
        : d.defaultView,
    defaultProject: typeof input.defaultProject === "string" ? input.defaultProject : "",
    pinnedThreads: Array.isArray(input.pinnedThreads)
      ? [
          ...new Set(
            input.pinnedThreads.filter(
              (key): key is string => typeof key === "string" && key.length <= 300,
            ),
          ),
        ].slice(-50)
      : [],
  };
}

const notchPrefsStore = createLocalStore<OmnitrixNotchPreferences>({
  storageKey: "t3:omnitrix:notch-prefs:v1",
  fallback: DEFAULT_OMNITRIX_NOTCH_PREFS,
  normalize: normalizeNotchPreferences,
});

export const readOmnitrixNotchPrefs = notchPrefsStore.read;
export const useOmnitrixNotchPrefs = notchPrefsStore.useStore;

export function setOmnitrixNotchPrefsSnapshot(
  next: Partial<OmnitrixNotchPreferences>,
): OmnitrixNotchPreferences {
  return notchPrefsStore.commit(normalizeNotchPreferences(next));
}

export function patchOmnitrixNotchPrefs(
  patch: Partial<OmnitrixNotchPreferences>,
): OmnitrixNotchPreferences {
  return notchPrefsStore.commit(normalizeNotchPreferences({ ...notchPrefsStore.read(), ...patch }));
}

/** The overlay config fields these preferences drive. */
export function notchPrefsToOverlayConfig(
  prefs: OmnitrixNotchPreferences,
): Pick<
  DesktopOmnitrixOverlayConfig,
  | "notchPillOnNonNotch"
  | "notchFileDrop"
  | "notchPreventMissionControl"
  | "notchShowPrs"
  | "notchShowUsage"
  | "notchShowClips"
  | "notchAutoPeekOnLowUsage"
  | "notchDrawerHotkey"
  | "notchDefaultView"
  | "notchDefaultProject"
  | "notchPinnedThreads"
  | "notchOverviewRunning"
  | "notchOverviewResults"
  | "notchOverviewRecent"
  | "notchChatHeight"
  | "notchClipView"
> {
  return {
    notchPillOnNonNotch: prefs.pillOnNonNotch,
    notchFileDrop: prefs.fileDrop,
    notchPreventMissionControl: prefs.preventMissionControl,
    notchShowPrs: prefs.showPrs,
    notchShowUsage: prefs.showUsage,
    notchShowClips: prefs.showClips,
    notchAutoPeekOnLowUsage: prefs.autoPeekOnLowUsage,
    notchDrawerHotkey: prefs.drawerHotkey,
    notchDefaultView: prefs.defaultView,
    notchDefaultProject: prefs.defaultProject,
    notchPinnedThreads: prefs.pinnedThreads,
    notchOverviewRunning: prefs.overviewRunning,
    notchOverviewResults: prefs.overviewResults,
    notchOverviewRecent: prefs.overviewRecent,
    notchChatHeight: prefs.chatHeight,
    notchClipView: prefs.clipView,
  };
}
