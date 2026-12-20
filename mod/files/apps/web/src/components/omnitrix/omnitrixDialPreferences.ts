import type { DesktopOmnitrixDialVisibility, DesktopOmnitrixMotionStyle } from "@t3tools/contracts";

import { createLocalStore } from "./createLocalStore";

export interface OmnitrixDialPreferences {
  readonly motionStyle: DesktopOmnitrixMotionStyle;
  readonly reduceMotion: boolean;
  readonly dialPinned: boolean;
  readonly dialVisibility: DesktopOmnitrixDialVisibility;
  readonly dialHotkey: string;
  readonly dialSize: number;
  readonly dialOpacity: number;
  readonly notchAutoPeekOnWaiting: boolean;
  readonly notchAutoPeekOnFinished: boolean;
  readonly notchUrgentPeekInFullscreen: boolean;
  readonly notchClipboard: boolean;
  readonly dialClipboard: boolean;
  readonly dialFileDrop: boolean;
  /**
   * Master switch for every system-wide shortcut (Quick Chat, watch summon, notch drawer).
   * Off for new installs: `⌥Space` collides with Raycast, Alfred and ChatGPT. Stored prefs written
   * before this field existed keep their hotkeys (see `normalizeDialPreferences`).
   */
  readonly globalHotkeysEnabled: boolean;
}

export const DEFAULT_OMNITRIX_DIAL_PREFS: OmnitrixDialPreferences = {
  motionStyle: "fluid",
  reduceMotion: false,
  dialPinned: false,
  dialVisibility: "t3-only",
  // Off until the user picks one: global hotkeys collide with other apps (Raycast, Alfred, "Ø").
  dialHotkey: "",
  dialSize: 1,
  dialOpacity: 1,
  notchAutoPeekOnWaiting: true,
  notchAutoPeekOnFinished: true,
  notchUrgentPeekInFullscreen: true,
  notchClipboard: false,
  dialClipboard: false,
  dialFileDrop: true,
  globalHotkeysEnabled: false,
};

const VALID_MOTION = new Set<DesktopOmnitrixMotionStyle>(["fluid", "snappy", "minimal"]);
const VALID_VISIBILITY = new Set<DesktopOmnitrixDialVisibility>([
  "t3-only",
  "always",
  "when-needed",
  "hotkey-only",
]);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value * 100) / 100));
}

function normalizeDialPreferences(raw: unknown): OmnitrixDialPreferences {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<OmnitrixDialPreferences>;
  const motionStyle =
    input.motionStyle && VALID_MOTION.has(input.motionStyle)
      ? input.motionStyle
      : DEFAULT_OMNITRIX_DIAL_PREFS.motionStyle;
  const dialVisibility =
    input.dialVisibility && VALID_VISIBILITY.has(input.dialVisibility)
      ? input.dialVisibility
      : DEFAULT_OMNITRIX_DIAL_PREFS.dialVisibility;
  // An empty string is a deliberate "no watch hotkey" choice, so keep it.
  const dialHotkey =
    typeof input.dialHotkey === "string"
      ? input.dialHotkey.trim()
      : DEFAULT_OMNITRIX_DIAL_PREFS.dialHotkey;

  return {
    motionStyle,
    reduceMotion:
      typeof input.reduceMotion === "boolean"
        ? input.reduceMotion
        : DEFAULT_OMNITRIX_DIAL_PREFS.reduceMotion,
    dialPinned:
      typeof input.dialPinned === "boolean"
        ? input.dialPinned
        : DEFAULT_OMNITRIX_DIAL_PREFS.dialPinned,
    dialVisibility,
    dialHotkey,
    dialSize: clampNumber(input.dialSize, 0.85, 1.15, DEFAULT_OMNITRIX_DIAL_PREFS.dialSize),
    dialOpacity: clampNumber(input.dialOpacity, 0.6, 1, DEFAULT_OMNITRIX_DIAL_PREFS.dialOpacity),
    notchAutoPeekOnWaiting:
      typeof input.notchAutoPeekOnWaiting === "boolean"
        ? input.notchAutoPeekOnWaiting
        : DEFAULT_OMNITRIX_DIAL_PREFS.notchAutoPeekOnWaiting,
    notchAutoPeekOnFinished:
      typeof input.notchAutoPeekOnFinished === "boolean"
        ? input.notchAutoPeekOnFinished
        : DEFAULT_OMNITRIX_DIAL_PREFS.notchAutoPeekOnFinished,
    notchUrgentPeekInFullscreen:
      typeof input.notchUrgentPeekInFullscreen === "boolean"
        ? input.notchUrgentPeekInFullscreen
        : DEFAULT_OMNITRIX_DIAL_PREFS.notchUrgentPeekInFullscreen,
    notchClipboard: input.notchClipboard === true,
    dialClipboard: input.dialClipboard === true,
    dialFileDrop: input.dialFileDrop !== false,
    // Missing in prefs saved before the switch existed: those users already had hotkeys, keep them.
    globalHotkeysEnabled:
      typeof input.globalHotkeysEnabled === "boolean" ? input.globalHotkeysEnabled : true,
  };
}

export const OMNITRIX_DIAL_PREFS_STORAGE_KEY = "t3:omnitrix:dial-prefs:v1";

const dialPrefsStore = createLocalStore<OmnitrixDialPreferences>({
  storageKey: OMNITRIX_DIAL_PREFS_STORAGE_KEY,
  fallback: DEFAULT_OMNITRIX_DIAL_PREFS,
  normalize: normalizeDialPreferences,
});

export const readOmnitrixDialPrefs = dialPrefsStore.read;
export const useOmnitrixDialPrefs = dialPrefsStore.useStore;

export function setOmnitrixDialPrefsSnapshot(
  next: Partial<OmnitrixDialPreferences>,
): OmnitrixDialPreferences {
  return dialPrefsStore.commit(normalizeDialPreferences(next));
}

export function patchOmnitrixDialPrefs(
  patch: Partial<OmnitrixDialPreferences>,
): OmnitrixDialPreferences {
  const current = dialPrefsStore.read();
  return dialPrefsStore.commit(normalizeDialPreferences({ ...current, ...patch }));
}

export function resetOmnitrixDialPrefsSection(
  section: "dial" | "notch" | "all",
): OmnitrixDialPreferences {
  if (section === "all") {
    return dialPrefsStore.commit(DEFAULT_OMNITRIX_DIAL_PREFS);
  }
  if (section === "dial") {
    return patchOmnitrixDialPrefs({
      dialPinned: DEFAULT_OMNITRIX_DIAL_PREFS.dialPinned,
      dialVisibility: DEFAULT_OMNITRIX_DIAL_PREFS.dialVisibility,
      dialHotkey: DEFAULT_OMNITRIX_DIAL_PREFS.dialHotkey,
      dialSize: DEFAULT_OMNITRIX_DIAL_PREFS.dialSize,
      dialOpacity: DEFAULT_OMNITRIX_DIAL_PREFS.dialOpacity,
      motionStyle: DEFAULT_OMNITRIX_DIAL_PREFS.motionStyle,
      reduceMotion: DEFAULT_OMNITRIX_DIAL_PREFS.reduceMotion,
    });
  }
  return patchOmnitrixDialPrefs({
    notchAutoPeekOnWaiting: DEFAULT_OMNITRIX_DIAL_PREFS.notchAutoPeekOnWaiting,
    notchAutoPeekOnFinished: DEFAULT_OMNITRIX_DIAL_PREFS.notchAutoPeekOnFinished,
    notchUrgentPeekInFullscreen: DEFAULT_OMNITRIX_DIAL_PREFS.notchUrgentPeekInFullscreen,
  });
}

export function getEffectiveMotionStyle(
  prefs: Pick<OmnitrixDialPreferences, "motionStyle" | "reduceMotion">,
  systemReducedMotion = false,
): DesktopOmnitrixMotionStyle {
  if (prefs.reduceMotion || systemReducedMotion) return "minimal";
  return prefs.motionStyle;
}

/**
 * When true (in Electron desktop), the external always-on-top system Dial window owns the dial
 * so the in-app React floating watch yields and there are never two simultaneous dials.
 */
export function shouldUseSystemDial(
  prefs: Pick<OmnitrixDialPreferences, "dialPinned" | "dialVisibility">,
  hasDesktopBridge: boolean,
): boolean {
  if (!hasDesktopBridge) return false;
  return prefs.dialPinned || prefs.dialVisibility !== "t3-only";
}

export function shouldShowSystemDialWindow(input: {
  readonly dialEnabled: boolean;
  readonly dialPinned: boolean;
  readonly dialVisibility: DesktopOmnitrixDialVisibility;
  readonly activeCount: number;
  readonly waitingCount: number;
  readonly summoned: boolean;
  readonly hiddenByUser: boolean;
}): boolean {
  if (!input.dialEnabled || input.hiddenByUser) return false;
  if (input.summoned || input.dialPinned) return true;
  if (input.dialVisibility === "always") return true;
  if (input.dialVisibility === "when-needed") {
    return input.activeCount > 0 || input.waitingCount > 0;
  }
  return false;
}

export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function snapDialToScreenEdge(
  rect: ScreenRect,
  workArea: ScreenRect,
  margin = 8,
): { readonly x: number; readonly y: number; readonly edge: "left" | "right" } {
  const centerX = rect.x + rect.width / 2;
  const waCenterX = workArea.x + workArea.width / 2;
  const edge: "left" | "right" = centerX < waCenterX ? "left" : "right";
  const rawX =
    edge === "left" ? workArea.x + margin : workArea.x + workArea.width - rect.width - margin;
  const minY = workArea.y + margin;
  const maxY = Math.max(minY, workArea.y + workArea.height - rect.height - margin);
  const clampedY = Math.round(Math.max(minY, Math.min(maxY, rect.y)));
  return { x: Math.round(rawX), y: clampedY, edge };
}
