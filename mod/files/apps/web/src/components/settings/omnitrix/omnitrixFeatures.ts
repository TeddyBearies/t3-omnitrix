/**
 * The Omnitrix feature registry: one list that drives Settings → Omnitrix, the presets and the
 * first-run walkthrough.
 *
 * Each feature declares its switch, its options and the surfaces it can appear on. A binding reads its
 * value from the combined Omnitrix state and writes a patch, so a feature never needs to know which of
 * the three stores holds it:
 * - `server`: module switches in the server config file (`apps/web/src/omnitrixConfig.ts`);
 * - `dial`:   watch and notch preferences kept on this device (`omnitrixDialPreferences.ts`);
 * - `notch`:  notch-only preferences kept on this device (`notchPreferences.ts`).
 *
 * Adding a feature is one entry here. Everything in this file is pure so it can be unit-tested.
 */
import {
  createDefaultOmnitrixConfig,
  type OmnitrixPresetId,
  type OmnitrixServerConfig,
  type OmnitrixServerConfigPatch,
  type OmnitrixServerModules,
} from "../../../omnitrixConfig";
import {
  DEFAULT_OMNITRIX_DIAL_PREFS,
  type OmnitrixDialPreferences,
} from "../../omnitrix/omnitrixDialPreferences";
import {
  DEFAULT_OMNITRIX_NOTCH_PREFS,
  type OmnitrixNotchPreferences,
} from "../../omnitrix/notchPreferences";

// ── State and patches ────────────────────────────────────────────────────────────────────────────

export interface OmnitrixFeatureState {
  readonly config: OmnitrixServerConfig;
  readonly dial: OmnitrixDialPreferences;
  readonly notch: OmnitrixNotchPreferences;
}

type ServerModulesPatch = NonNullable<OmnitrixServerConfigPatch["modules"]>;

export interface OmnitrixFeaturePatch {
  readonly server?: OmnitrixServerConfigPatch;
  readonly dial?: Partial<OmnitrixDialPreferences>;
  readonly notch?: Partial<OmnitrixNotchPreferences>;
}

export function createDefaultOmnitrixFeatureState(): OmnitrixFeatureState {
  return {
    config: createDefaultOmnitrixConfig("full"),
    dial: DEFAULT_OMNITRIX_DIAL_PREFS,
    notch: DEFAULT_OMNITRIX_NOTCH_PREFS,
  };
}

/** Deep-merges patches; later patches win. Module patches merge per module. */
export function mergeFeaturePatches(
  ...patches: ReadonlyArray<OmnitrixFeaturePatch>
): OmnitrixFeaturePatch {
  let preset: OmnitrixPresetId | undefined;
  const modules: Record<string, Record<string, unknown>> = {};
  let dial: Partial<OmnitrixDialPreferences> | undefined;
  let notch: Partial<OmnitrixNotchPreferences> | undefined;
  let hasServer = false;
  for (const patch of patches) {
    if (patch.server) {
      hasServer = true;
      if (patch.server.preset) preset = patch.server.preset;
      for (const [key, value] of Object.entries(patch.server.modules ?? {})) {
        if (value) modules[key] = { ...modules[key], ...value };
      }
    }
    if (patch.dial) dial = { ...dial, ...patch.dial };
    if (patch.notch) notch = { ...notch, ...patch.notch };
  }
  const server: OmnitrixServerConfigPatch | undefined = hasServer
    ? {
        ...(preset ? { preset } : {}),
        ...(Object.keys(modules).length > 0 ? { modules: modules as ServerModulesPatch } : {}),
      }
    : undefined;
  return {
    ...(server ? { server } : {}),
    ...(dial ? { dial } : {}),
    ...(notch ? { notch } : {}),
  };
}

/** Applies a patch to a state snapshot (what the stores will hold once the patch is saved). */
export function applyFeaturePatchToState(
  state: OmnitrixFeatureState,
  patch: OmnitrixFeaturePatch,
): OmnitrixFeatureState {
  let config = state.config;
  if (patch.server?.modules) {
    const nextModules = { ...config.modules } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch.server.modules)) {
      if (!value) continue;
      nextModules[key] = { ...(nextModules[key] as object), ...value };
    }
    config = { ...config, modules: nextModules as unknown as OmnitrixServerModules };
  }
  if (patch.server?.preset) config = { ...config, preset: patch.server.preset };
  return {
    config,
    dial: patch.dial ? { ...state.dial, ...patch.dial } : state.dial,
    notch: patch.notch ? { ...state.notch, ...patch.notch } : state.notch,
  };
}

// ── Bindings ─────────────────────────────────────────────────────────────────────────────────────

export interface FeatureBinding<T> {
  readonly read: (state: OmnitrixFeatureState) => T;
  readonly write: (value: T) => OmnitrixFeaturePatch;
}

type ModuleKey = Exclude<keyof OmnitrixServerModules, "omnitrixControlCenter">;

function moduleBinding<K extends ModuleKey, F extends keyof OmnitrixServerModules[K] & string>(
  module: K,
  field: F,
): FeatureBinding<OmnitrixServerModules[K][F]> {
  return {
    read: (state) => state.config.modules[module][field],
    write: (value) => ({
      server: { modules: { [module]: { [field]: value } } as ServerModulesPatch },
    }),
  };
}

function dialBinding<K extends keyof OmnitrixDialPreferences>(
  key: K,
): FeatureBinding<OmnitrixDialPreferences[K]> {
  return {
    read: (state) => state.dial[key],
    write: (value) => ({ dial: { [key]: value } as Partial<OmnitrixDialPreferences> }),
  };
}

function notchBinding<K extends keyof OmnitrixNotchPreferences>(
  key: K,
): FeatureBinding<OmnitrixNotchPreferences[K]> {
  return {
    read: (state) => state.notch[key],
    write: (value) => ({ notch: { [key]: value } as Partial<OmnitrixNotchPreferences> }),
  };
}

// ── Registry types ───────────────────────────────────────────────────────────────────────────────

export type OmnitrixSurface = "notch" | "watch";

export const OMNITRIX_SURFACE_LABELS: Readonly<Record<OmnitrixSurface, string>> = {
  notch: "Notch",
  watch: "Watch",
};

export type OmnitrixSettingsPage =
  | "overview"
  | "watch"
  | "notch"
  | "features"
  | "hotkeys"
  | "connections"
  | "updates";

export type OmnitrixFeatureGroup =
  | "surfaces"
  | "everywhere"
  | "workspace"
  | "previews"
  | "ai"
  | "input"
  | "connections";

export const OMNITRIX_FEATURE_GROUP_LABELS: Readonly<Record<OmnitrixFeatureGroup, string>> = {
  surfaces: "Surfaces",
  everywhere: "Notch and watch",
  workspace: "Workspace",
  previews: "Chat and previews",
  ai: "AI and models",
  input: "Keyboard",
  connections: "Connections",
};

/** Icon keys; the UI maps them to icons so this file stays free of React. */
export type OmnitrixFeatureIcon =
  | "watch"
  | "notch"
  | "chat"
  | "clipboard"
  | "keyboard"
  | "sidebar"
  | "folder"
  | "preview"
  | "media"
  | "sparkles"
  | "models"
  | "gauge"
  | "palette"
  | "brain"
  | "zap"
  | "coffee"
  /** The Chromastone extension's own logo, not a line icon. */
  | "chromastone";

export type OmnitrixHotkeyStatusKey = "quickChat" | "dial" | "drawer";

interface OptionBase {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly keywords?: ReadonlyArray<string>;
  /** Sub-heading the option is grouped under in its card. */
  readonly section?: string;
  /** Only shown when this returns true (for example, the pill on Macs without a notch). */
  readonly visible?: (context: OmnitrixFeatureContext) => boolean;
  /** Disabled (with this reason) when it returns a string. */
  readonly disabledReason?: (
    state: OmnitrixFeatureState,
    context: OmnitrixFeatureContext,
  ) => string | null;
}

export interface OmnitrixChoice {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
}

export type OmnitrixFeatureOption =
  | (OptionBase & { readonly kind: "switch"; readonly binding: FeatureBinding<boolean> })
  | (OptionBase & {
      readonly kind: "choice";
      readonly choices: ReadonlyArray<OmnitrixChoice>;
      readonly binding: FeatureBinding<string>;
    })
  | (OptionBase & {
      readonly kind: "hotkey";
      readonly choices: ReadonlyArray<OmnitrixChoice>;
      readonly binding: FeatureBinding<string>;
      readonly statusKey: OmnitrixHotkeyStatusKey;
    })
  | (OptionBase & {
      readonly kind: "slider";
      readonly min: number;
      readonly max: number;
      readonly step: number;
      readonly unit: "percent" | "scale";
      readonly binding: FeatureBinding<number>;
    });

/** Facts about this machine that change what is shown or recommended. */
export interface OmnitrixFeatureContext {
  readonly desktop: boolean;
  /** `null` when unknown (no desktop bridge yet). */
  readonly notchDetected: boolean | null;
  readonly raycastInstalled: boolean;
}

export const UNKNOWN_FEATURE_CONTEXT: OmnitrixFeatureContext = {
  desktop: false,
  notchDetected: null,
  raycastInstalled: false,
};

export type OmnitrixFeatureId =
  | "watch"
  | "notch"
  | "quickChat"
  | "clipboard"
  | "hotkeys"
  | "projectsRail"
  | "artifactsExplorer"
  | "previewStudio"
  | "inlineMedia"
  | "testerCore"
  | "testerLiveView"
  | "promptEnhancer"
  | "modelPicker"
  | "pooledUsage"
  | "openDesign"
  | "brainstorm"
  | "desktopControl"
  | "stayAwake"
  | "jetray"
  | "chromastone";

export interface OmnitrixFeature {
  readonly id: OmnitrixFeatureId;
  readonly name: string;
  readonly description: string;
  readonly page: OmnitrixSettingsPage;
  readonly group: OmnitrixFeatureGroup;
  readonly icon: OmnitrixFeatureIcon;
  readonly keywords: ReadonlyArray<string>;
  readonly privacy?: string;
  /** Features that must be on for this one to work. */
  readonly needs?: ReadonlyArray<OmnitrixFeatureId>;
  /** Master switch. `null` for connections that are turned on by an action (Jetray link). */
  readonly enabled: FeatureBinding<boolean> | null;
  /** Per-surface switches, for features that can show on the notch, the watch, or both. */
  readonly surfaces?: Partial<Record<OmnitrixSurface, FeatureBinding<boolean>>>;
  readonly options: ReadonlyArray<OmnitrixFeatureOption>;
  /** Needs the desktop app (overlay windows, global shortcuts). */
  readonly desktopOnly?: boolean;
  /** Offered on the walkthrough's "Pick features" screen. */
  readonly walkthrough?: boolean;
}

// ── Choices ──────────────────────────────────────────────────────────────────────────────────────

export const HOTKEY_OFF = "";

export const QUICK_CHAT_HOTKEY_CHOICES: ReadonlyArray<OmnitrixChoice> = [
  { value: "Alt+Space", label: "⌥ Space", hint: "Raycast and Alfred use this too" },
  { value: "CommandOrControl+Shift+Space", label: "⌘⇧ Space" },
  { value: "CommandOrControl+Alt+T", label: "⌘⌥ T" },
];

export const DIAL_HOTKEY_CHOICES: ReadonlyArray<OmnitrixChoice> = [
  { value: HOTKEY_OFF, label: "Off" },
  { value: "Alt+Shift+O", label: "⌥⇧ O", hint: "Types Ø in some layouts" },
  { value: "CommandOrControl+Shift+O", label: "⌘⇧ O" },
  { value: "Alt+Shift+D", label: "⌥⇧ D" },
];

export const DRAWER_HOTKEY_CHOICES: ReadonlyArray<OmnitrixChoice> = [
  { value: HOTKEY_OFF, label: "Off" },
  { value: "Alt+Shift+Space", label: "⌥⇧ Space" },
  { value: "CommandOrControl+Shift+N", label: "⌘⇧ N" },
  { value: "CommandOrControl+Alt+N", label: "⌘⌥ N" },
];

/** "Alt+Shift+O" → "⌥⇧ O". Unknown accelerators are returned with `+` separators. */
export function formatAccelerator(accelerator: string): string {
  if (!accelerator) return "Off";
  const symbols: Record<string, string> = {
    CommandOrControl: "⌘",
    CmdOrCtrl: "⌘",
    Command: "⌘",
    Cmd: "⌘",
    Control: "⌃",
    Ctrl: "⌃",
    Alt: "⌥",
    Option: "⌥",
    Shift: "⇧",
  };
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const mods = parts.map((part) => symbols[part] ?? `${part}+`).join("");
  return mods ? `${mods} ${key}` : key;
}

// ── The registry ─────────────────────────────────────────────────────────────────────────────────

/** Why notch-hosted things can't work right now, or `null` when they can. */
export function notchUnavailableReason(
  state: OmnitrixFeatureState,
  context: OmnitrixFeatureContext,
): string | null {
  if (!state.config.modules.notchHud.enabled) return "Needs the notch";
  if (context.notchDetected === false && !state.notch.pillOnNonNotch) {
    return "This Mac has no notch. Turn on the pill in Notch settings";
  }
  return null;
}

const hotkeysAreOff = (state: OmnitrixFeatureState) =>
  state.dial.globalHotkeysEnabled ? null : "Turn on system-wide shortcuts first";

const clipboardNotch: FeatureBinding<boolean> = {
  read: (state) => state.dial.notchClipboard && state.notch.showClips,
  write: (value) => ({ dial: { notchClipboard: value }, notch: { showClips: value } }),
};
const clipboardWatch = dialBinding("dialClipboard");

export const OMNITRIX_FEATURES: ReadonlyArray<OmnitrixFeature> = [
  {
    id: "watch",
    name: "Omnitrix watch",
    description:
      "A floating watch with a wheel of quick actions. Its ring turns green while agents run, amber when one needs approval and violet when one asks a question.",
    page: "watch",
    group: "surfaces",
    icon: "watch",
    keywords: ["dial", "wheel", "floating", "flying", "pods", "ring", "pin", "desktop"],
    enabled: moduleBinding("flyingWatch", "enabled"),
    walkthrough: true,
    options: [
      {
        kind: "switch",
        id: "dialFileDrop",
        section: "Capture",
        label: "Save drops to Clips",
        description:
          "Keep files, links, and selected text dropped on either watch. Clips stay after quitting.",
        keywords: ["drop", "capture", "files", "clipboard"],
        binding: dialBinding("dialFileDrop"),
        visible: (context) => context.desktop,
      },
      {
        kind: "choice",
        id: "dialVisibility",
        section: "Placement",
        label: "Where it shows",
        description: "Outside T3 the watch floats above other apps as its own window.",
        keywords: ["visibility", "always on top", "every app"],
        choices: [
          { value: "t3-only", label: "Only in T3", hint: "Inside the T3 window" },
          { value: "always", label: "Always", hint: "Above every app" },
          { value: "when-needed", label: "When agents run", hint: "Shows itself" },
          { value: "hotkey-only", label: "On hotkey", hint: "Hidden until summoned" },
        ],
        binding: dialBinding("dialVisibility") as FeatureBinding<string>,
        visible: (context) => context.desktop,
      },
      {
        kind: "switch",
        id: "dialPinned",
        section: "Placement",
        label: "Pin above all apps",
        description: "Keep the watch on screen even when T3 is in the background.",
        keywords: ["pin", "sticky", "on top"],
        binding: dialBinding("dialPinned"),
        visible: (context) => context.desktop,
      },
      {
        kind: "slider",
        id: "dialSize",
        section: "Look",
        label: "Size",
        min: 0.85,
        max: 1.15,
        step: 0.05,
        unit: "scale",
        keywords: ["scale", "bigger", "smaller"],
        binding: dialBinding("dialSize"),
      },
      {
        kind: "slider",
        id: "dialOpacity",
        section: "Look",
        label: "Opacity",
        min: 0.6,
        max: 1,
        step: 0.05,
        unit: "percent",
        keywords: ["transparency", "see through"],
        binding: dialBinding("dialOpacity"),
      },
      {
        kind: "choice",
        id: "motionStyle",
        section: "Look",
        label: "Motion",
        description: "How the watch and the notch animate.",
        keywords: ["animation", "spring"],
        choices: [
          { value: "fluid", label: "Fluid", hint: "Springy" },
          { value: "snappy", label: "Snappy", hint: "Quick" },
          { value: "minimal", label: "Minimal", hint: "Calm" },
        ],
        binding: dialBinding("motionStyle") as FeatureBinding<string>,
      },
      {
        kind: "switch",
        id: "reduceMotion",
        section: "Look",
        label: "Reduce motion",
        description: "Use minimal animation everywhere, whatever the motion style says.",
        keywords: ["accessibility", "animation"],
        binding: dialBinding("reduceMotion"),
      },
    ],
  },
  {
    id: "notch",
    name: "Notch",
    description:
      "A drawer that drops out of the MacBook notch with your threads, approvals, usage and pull requests. Hover to peek, click to open.",
    page: "notch",
    group: "surfaces",
    icon: "notch",
    keywords: ["notch", "hud", "dynamic island", "drawer", "menu bar", "pill", "peek", "top"],
    enabled: moduleBinding("notchHud", "enabled"),
    desktopOnly: true,
    walkthrough: true,
    options: [
      {
        kind: "choice",
        id: "defaultView",
        section: "Threads",
        label: "Default thread view",
        description: "Choose which threads the drawer shows when it first opens.",
        keywords: ["filter", "running", "results", "requests", "threads"],
        choices: [
          { value: "overview", label: "Overview" },
          { value: "waiting", label: "Needs you" },
          { value: "running", label: "Running" },
          { value: "results", label: "New results" },
          { value: "recent", label: "Recent" },
        ],
        binding: notchBinding("defaultView") as FeatureBinding<string>,
      },
      {
        kind: "switch",
        id: "overviewRunning",
        section: "Threads",
        label: "Show running work in Overview",
        keywords: ["running", "activity", "thread list"],
        binding: notchBinding("overviewRunning"),
      },
      {
        kind: "switch",
        id: "overviewResults",
        section: "Threads",
        label: "Show new results in Overview",
        keywords: ["unseen", "finished", "thread list"],
        binding: notchBinding("overviewResults"),
      },
      {
        kind: "switch",
        id: "overviewRecent",
        section: "Threads",
        label: "Show recent threads in Overview",
        keywords: ["history", "recent", "thread list"],
        binding: notchBinding("overviewRecent"),
      },
      {
        kind: "switch",
        id: "pillOnNonNotch",
        section: "Display",
        label: "Show a pill on screens without a notch",
        description:
          "This Mac has no camera notch. Turn this on to get a slim pill at the top centre of the screen instead.",
        keywords: ["pill", "no notch", "external display"],
        binding: notchBinding("pillOnNonNotch"),
        visible: (context) => context.notchDetected === false,
      },
      {
        kind: "switch",
        id: "notchAutoPeekOnWaiting",
        section: "Peeks",
        label: "Peek when an agent needs you",
        description: "Slide down for approvals and questions.",
        keywords: ["approval", "question", "auto peek", "waiting"],
        binding: dialBinding("notchAutoPeekOnWaiting"),
      },
      {
        kind: "switch",
        id: "notchAutoPeekOnFinished",
        section: "Peeks",
        label: "Peek when an agent finishes",
        keywords: ["done", "finished", "auto peek"],
        binding: dialBinding("notchAutoPeekOnFinished"),
      },
      {
        kind: "switch",
        id: "notchAutoPeekOnLowUsage",
        section: "Peeks",
        label: "Peek when usage runs low",
        description: "When a provider has less than 10% left in a usage window.",
        keywords: ["usage", "quota", "limit", "low"],
        binding: notchBinding("autoPeekOnLowUsage"),
      },
      {
        kind: "switch",
        id: "hideInFullscreen",
        section: "Full screen and privacy",
        label: "Hide in full screen",
        keywords: ["fullscreen", "video", "presentation"],
        binding: moduleBinding("notchHud", "hideInFullscreen"),
      },
      {
        kind: "switch",
        id: "notchUrgentPeekInFullscreen",
        section: "Full screen and privacy",
        label: "Still peek for approvals in full screen",
        keywords: ["fullscreen", "urgent"],
        binding: dialBinding("notchUrgentPeekInFullscreen"),
        disabledReason: (state) =>
          state.config.modules.notchHud.hideInFullscreen
            ? null
            : "Only applies when hidden in full screen",
      },
      {
        kind: "switch",
        id: "screenShareStealth",
        section: "Full screen and privacy",
        label: "Hide from screen sharing",
        description: "Keeps the notch and the floating watch out of screen shares and recordings.",
        keywords: ["stealth", "screen share", "recording", "zoom", "privacy"],
        binding: moduleBinding("notchHud", "screenShareStealth"),
      },
      {
        kind: "switch",
        id: "showPrs",
        section: "Tabs and extras",
        label: "Pull requests tab",
        keywords: ["prs", "github", "tab"],
        binding: notchBinding("showPrs"),
      },
      {
        kind: "switch",
        id: "showUsage",
        section: "Tabs and extras",
        label: "Usage tab",
        keywords: ["usage", "quota", "limits", "tab"],
        binding: notchBinding("showUsage"),
      },
      {
        kind: "switch",
        id: "fileDrop",
        section: "Tabs and extras",
        label: "Save drops to Clips",
        description:
          "Drop on the notch to save. Drop on a named thread to open its draft with the item.",
        keywords: ["drag", "drop", "attach", "upload"],
        binding: notchBinding("fileDrop"),
      },
      {
        kind: "switch",
        id: "preventMissionControl",
        section: "Tabs and extras",
        label: "Block Mission Control on notch drag",
        description:
          "Drops a landing shelf below the menu bar and holds dragged files out of macOS's top-edge Mission Control zone.",
        keywords: ["mission control", "drag", "drop", "menu bar", "spaces"],
        binding: notchBinding("preventMissionControl"),
      },
    ],
  },
  {
    id: "quickChat",
    name: "Quick Chat in the notch",
    description:
      "Read and reply to a thread, or start a new one, without leaving the app you're in.",
    page: "notch",
    group: "surfaces",
    icon: "chat",
    keywords: ["quick chat", "reply", "message", "compose", "new thread"],
    needs: ["notch"],
    enabled: moduleBinding("quickChat", "enabled"),
    desktopOnly: true,
    walkthrough: true,
    options: [],
  },
  {
    id: "stayAwake",
    name: "Stay Awake",
    description:
      "Keeps your Mac or Windows PC awake while agents work, during calls, or for as long as you ask, and lets it sleep when the battery is low.",
    page: "features",
    group: "workspace",
    icon: "coffee",
    keywords: [
      "sleep",
      "caffeinate",
      "keepresso",
      "amphetamine",
      "lid",
      "closed",
      "battery",
      "timer",
    ],
    enabled: moduleBinding("stayAwake", "enabled"),
    options: [],
  },
  {
    id: "clipboard",
    name: "Clipboard history",
    description: "Also collect items you copy. Drops are saved separately to shared Clips.",
    page: "features",
    group: "everywhere",
    icon: "clipboard",
    keywords: ["clipboard", "copy", "paste", "clips", "history"],
    privacy:
      "Off by default. Copies stay in memory only: never written to disk and gone when the app quits.",
    enabled: {
      read: (state) => clipboardNotch.read(state) || clipboardWatch.read(state),
      write: (value) =>
        mergeFeaturePatches(clipboardNotch.write(value), clipboardWatch.write(value)),
    },
    surfaces: { notch: clipboardNotch, watch: clipboardWatch },
    desktopOnly: true,
    walkthrough: true,
    options: [],
  },
  {
    id: "hotkeys",
    name: "System-wide shortcuts",
    description:
      "Keyboard shortcuts that work from any app. Off by default because common combos like ⌥ Space belong to Raycast, Alfred and ChatGPT.",
    page: "hotkeys",
    group: "input",
    icon: "keyboard",
    keywords: ["hotkey", "shortcut", "keyboard", "global", "accelerator", "raycast", "alfred"],
    enabled: dialBinding("globalHotkeysEnabled"),
    desktopOnly: true,
    walkthrough: true,
    options: [
      {
        kind: "hotkey",
        id: "quickChatHotkey",
        label: "Open Quick Chat",
        keywords: ["quick chat"],
        choices: QUICK_CHAT_HOTKEY_CHOICES,
        binding: moduleBinding("quickChat", "hotkey"),
        statusKey: "quickChat",
        disabledReason: (state, context) =>
          hotkeysAreOff(state) ??
          notchUnavailableReason(state, context) ??
          (state.config.modules.quickChat.enabled ? null : "Needs Quick Chat"),
      },
      {
        kind: "hotkey",
        id: "dialHotkey",
        label: "Summon the watch",
        keywords: ["watch", "dial"],
        choices: DIAL_HOTKEY_CHOICES,
        binding: dialBinding("dialHotkey"),
        statusKey: "dial",
        disabledReason: (state) =>
          hotkeysAreOff(state) ??
          (state.config.modules.flyingWatch.enabled ? null : "Needs the watch"),
      },
      {
        kind: "hotkey",
        id: "drawerHotkey",
        label: "Open the notch drawer",
        keywords: ["notch", "drawer"],
        choices: DRAWER_HOTKEY_CHOICES,
        binding: notchBinding("drawerHotkey"),
        statusKey: "drawer",
        disabledReason: (state, context) =>
          hotkeysAreOff(state) ?? notchUnavailableReason(state, context),
      },
    ],
  },
  {
    id: "projectsRail",
    name: "Projects rail",
    description: "A collapsible icon rail of your projects with generated project icons.",
    page: "features",
    group: "workspace",
    icon: "sidebar",
    keywords: ["sidebar", "projects", "icons", "rail"],
    enabled: moduleBinding("projectsRail", "enabled"),
    options: [],
  },
  {
    id: "artifactsExplorer",
    name: "Artifacts browser",
    description: "Browse a project's files as a folder tree or grid, with Quick Look.",
    page: "features",
    group: "workspace",
    icon: "folder",
    keywords: ["artifacts", "files", "finder", "quick look"],
    enabled: moduleBinding("artifactsExplorer", "enabled"),
    options: [],
  },
  {
    id: "previewStudio",
    name: "Preview studio",
    description:
      "Code, split and inspect views, an element picker and SVG/PNG export in HTML previews.",
    page: "features",
    group: "previews",
    icon: "preview",
    keywords: ["html", "preview", "inspect", "export", "svg", "png"],
    enabled: moduleBinding("previewStudio", "enabled"),
    options: [],
  },
  {
    id: "inlineMedia",
    name: "Inline media and reasoning",
    description: "Images and video inline in chat, and the model's reasoning as it streams.",
    page: "features",
    group: "previews",
    icon: "media",
    keywords: ["images", "video", "reasoning", "thinking", "chat"],
    enabled: moduleBinding("inlineMediaAndReasoning", "enabled"),
    options: [],
  },
  {
    id: "testerCore",
    name: "Juryrigg Tester",
    description:
      "Have an AI, Playwright or your own command test the app you're building. Watch it beside chat, review the bugs, and let your coding agent fix and re-test them.",
    page: "features",
    group: "previews",
    icon: "preview",
    keywords: [
      "juryrigg",
      "jury rigg",
      "app tester",
      "test",
      "tester",
      "playwright",
      "vision",
      "qa",
      "bugs",
      "browser",
      "loop",
    ],
    enabled: moduleBinding("appTester", "enabled"),
    options: [
      {
        kind: "switch",
        id: "testerAgentTests",
        section: "Agents",
        label: "Agents can start tests",
        description:
          "A thread's agent can test the app it's building. Subscription models start right away and use your plan's limits. Models billed to an API account always ask you first.",
        keywords: ["agent", "automatic", "cost", "subscription", "api"],
        binding: moduleBinding("appTester", "agentTests"),
      },
      {
        kind: "choice",
        id: "testerKeepRecordings",
        section: "Storage",
        label: "Keep pictures from tests",
        description: "Results and bugs stay either way. Older pictures go when a test starts.",
        keywords: ["recordings", "screenshots", "storage", "delete", "retention"],
        choices: [
          { value: "all", label: "Last 20 runs", hint: "Per thread" },
          { value: "month", label: "30 days" },
          { value: "week", label: "7 days" },
        ],
        binding: moduleBinding("appTester", "keepRecordings") as FeatureBinding<string>,
      },
    ],
  },
  {
    id: "testerLiveView",
    name: "Desktop App Attachment (Electron & Tauri)",
    description:
      "Attach Juryrigg directly to local Electron CDP and owned Tauri desktop app windows.",
    page: "features",
    group: "previews",
    icon: "preview",
    desktopOnly: true,
    needs: ["testerCore"],
    enabled: moduleBinding("appTester", "desktopLiveView"),
    keywords: ["electron", "tauri", "desktop", "tester", "live"],
    options: [],
  },
  {
    id: "desktopControl",
    name: "Desktop control",
    description:
      "Let every agent use apps on this computer in the background. Ask for the previewer to watch and stop them.",
    page: "features",
    group: "previews",
    icon: "preview",
    privacy:
      "Agents in Full access can read and control app windows and see your screen. Omnitrix, password managers and System Settings are refused.",
    keywords: ["desktop", "computer", "screen", "cua", "mac", "windows", "apps", "agent"],
    enabled: moduleBinding("desktopControl", "enabled"),
    options: [
      {
        kind: "switch",
        id: "desktopOwnScreen",
        section: "Agents",
        label: "Give agents their own screen",
        description:
          "Mac only. Windows an agent works in move to a virtual screen and come back afterwards, so your screen stays as it is.",
        keywords: ["virtual", "display", "background", "space", "screen"],
        binding: moduleBinding("desktopControl", "ownScreen"),
      },
      {
        kind: "switch",
        id: "desktopReplaceProviderTools",
        section: "Agents",
        label: "Use this instead of Codex's computer use",
        description:
          "In new T3 chats, Codex gets this tool in place of its own Computer Use plugin, so every agent behaves the same. Codex outside T3 is not changed.",
        keywords: ["codex", "computer use", "plugin", "replace"],
        binding: moduleBinding("desktopControl", "replaceProviderTools"),
      },
    ],
  },
  {
    id: "promptEnhancer",
    name: "Prompt enhancer",
    description: "Rewrite a rough prompt into a clear one with one click.",
    page: "features",
    group: "ai",
    icon: "sparkles",
    keywords: [
      "prompt",
      "enhance",
      "rewrite",
      "improve",
      "provider",
      "model",
      "creativity",
      "style",
      "fallback",
    ],
    enabled: moduleBinding("promptEnhancer", "enabled"),
    options: [],
  },
  {
    id: "modelPicker",
    name: "Model picker upgrades",
    description: "Provider logos and a live catalog refresh in the model picker.",
    page: "features",
    group: "ai",
    icon: "models",
    keywords: ["model", "picker", "catalog", "logos"],
    enabled: moduleBinding("enhancedModelPicker", "enabled"),
    options: [
      {
        kind: "switch",
        id: "showCreditTiers",
        label: "Show credit tier badges",
        keywords: ["credits", "cost", "badges"],
        binding: moduleBinding("enhancedModelPicker", "showCreditTiers"),
      },
    ],
  },
  {
    id: "pooledUsage",
    name: "Pooled usage",
    description: "One view of quotas and limits across several accounts of the same provider.",
    page: "features",
    group: "ai",
    icon: "gauge",
    keywords: ["usage", "quota", "limits", "accounts", "pool"],
    enabled: moduleBinding("pooledUsage", "enabled"),
    walkthrough: true,
    options: [],
  },
  {
    id: "openDesign",
    name: "Open Design",
    description: "A design workbench with live previews and design systems in chat.",
    page: "connections",
    group: "connections",
    icon: "palette",
    keywords: ["open design", "design", "studio", "engine", "daemon", "agents"],
    enabled: moduleBinding("openDesignStudio", "enabled"),
    options: [],
  },
  {
    id: "brainstorm",
    name: "Brainstorm (MagicPath)",
    description:
      "A pop-up that embeds MagicPath as your board, with a short brief and a chat with any model beside it, and one MagicPath sign-in shared across coding agents.",
    page: "connections",
    group: "connections",
    icon: "brain",
    keywords: [
      "brainstorm",
      "magicpath",
      "canvas",
      "mood board",
      "wireframe",
      "mind map",
      "mcp",
      "design",
      "antigravity",
    ],
    privacy:
      "Connecting MagicPath lets enabled coding agents send prompts and selected repo context to magicpath.ai via OAuth. You control per-agent access and can disconnect and revoke access any time.",
    enabled: moduleBinding("brainstorm", "enabled"),
    options: [],
  },
  {
    id: "jetray",
    name: "Jetray for Raycast",
    description: "Control T3 from Raycast: start threads, check agents, capture the screen.",
    page: "connections",
    group: "connections",
    icon: "zap",
    keywords: ["jetray", "raycast", "link", "token", "extension"],
    privacy:
      "Linking writes a local access token to a file only you can read. Unlinking deletes it.",
    enabled: null,
    desktopOnly: true,
    options: [],
  },
  {
    id: "chromastone",
    name: "Chromastone for Chrome",
    description: "Groups, names and cleans up your Chrome tabs. A separate Chrome extension.",
    page: "connections",
    group: "connections",
    icon: "chromastone",
    keywords: ["chromastone", "goop", "chrome", "tabs", "extension", "install"],
    privacy: "Runs inside Chrome. Your tab titles and addresses never leave your Mac.",
    enabled: null,
    desktopOnly: true,
    options: [],
  },
];

export const OMNITRIX_FEATURES_BY_ID: ReadonlyMap<OmnitrixFeatureId, OmnitrixFeature> = new Map(
  OMNITRIX_FEATURES.map((feature) => [feature.id, feature]),
);

export function getOmnitrixFeature(id: OmnitrixFeatureId): OmnitrixFeature {
  const feature = OMNITRIX_FEATURES_BY_ID.get(id);
  if (!feature) throw new Error(`Unknown Omnitrix feature: ${id}`);
  return feature;
}

export function featuresForPage(page: OmnitrixSettingsPage): ReadonlyArray<OmnitrixFeature> {
  return OMNITRIX_FEATURES.filter((feature) => feature.page === page);
}

// ── Queries ──────────────────────────────────────────────────────────────────────────────────────

export function isFeatureEnabled(feature: OmnitrixFeature, state: OmnitrixFeatureState): boolean {
  return feature.enabled ? feature.enabled.read(state) : false;
}

/** The first missing dependency, so the UI can say "Needs the notch · Turn on". */
export function missingDependency(
  feature: OmnitrixFeature,
  state: OmnitrixFeatureState,
): OmnitrixFeature | null {
  for (const id of feature.needs ?? []) {
    const dependency = getOmnitrixFeature(id);
    if (!isFeatureEnabled(dependency, state)) return dependency;
  }
  return null;
}

export function isOptionVisible(
  option: OmnitrixFeatureOption,
  context: OmnitrixFeatureContext,
): boolean {
  return option.visible ? option.visible(context) : true;
}

export function isFeatureAvailable(
  feature: OmnitrixFeature,
  context: OmnitrixFeatureContext,
): boolean {
  if (feature.desktopOnly && !context.desktop) return false;
  return true;
}

function bindingsOf(feature: OmnitrixFeature): ReadonlyArray<FeatureBinding<unknown>> {
  const list: Array<FeatureBinding<unknown>> = [];
  if (feature.enabled) list.push(feature.enabled as FeatureBinding<unknown>);
  for (const binding of Object.values(feature.surfaces ?? {})) {
    if (binding) list.push(binding as FeatureBinding<unknown>);
  }
  for (const option of feature.options) list.push(option.binding as FeatureBinding<unknown>);
  return list;
}

export function isBindingChanged<T>(
  binding: FeatureBinding<T>,
  state: OmnitrixFeatureState,
  defaults: OmnitrixFeatureState = createDefaultOmnitrixFeatureState(),
): boolean {
  return binding.read(state) !== binding.read(defaults);
}

export function isFeatureChanged(
  feature: OmnitrixFeature,
  state: OmnitrixFeatureState,
  defaults: OmnitrixFeatureState = createDefaultOmnitrixFeatureState(),
): boolean {
  return bindingsOf(feature).some((binding) => isBindingChanged(binding, state, defaults));
}

export function changedPages(
  state: OmnitrixFeatureState,
  defaults: OmnitrixFeatureState = createDefaultOmnitrixFeatureState(),
): ReadonlySet<OmnitrixSettingsPage> {
  const pages = new Set<OmnitrixSettingsPage>();
  for (const feature of OMNITRIX_FEATURES) {
    if (isFeatureChanged(feature, state, defaults)) pages.add(feature.page);
  }
  return pages;
}

/** A patch that puts every switch and option of these features back to its default. */
export function resetFeaturesPatch(
  features: ReadonlyArray<OmnitrixFeature>,
  defaults: OmnitrixFeatureState = createDefaultOmnitrixFeatureState(),
): OmnitrixFeaturePatch {
  return mergeFeaturePatches(
    ...features.flatMap((feature) =>
      bindingsOf(feature).map((binding) => binding.write(binding.read(defaults))),
    ),
  );
}

// ── Search ───────────────────────────────────────────────────────────────────────────────────────

export interface OmnitrixSearchResult {
  readonly feature: OmnitrixFeature;
  /** Options that matched. Empty when the feature itself matched (show all its options). */
  readonly optionIds: ReadonlyArray<string>;
}

function matches(query: string, ...fields: ReadonlyArray<string | undefined>): boolean {
  return fields.some((field) => field?.toLowerCase().includes(query));
}

export function searchOmnitrixFeatures(
  rawQuery: string,
  features: ReadonlyArray<OmnitrixFeature> = OMNITRIX_FEATURES,
): ReadonlyArray<OmnitrixSearchResult> {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const results: OmnitrixSearchResult[] = [];
  for (const feature of features) {
    const featureHit = matches(
      query,
      feature.name,
      feature.description,
      OMNITRIX_FEATURE_GROUP_LABELS[feature.group],
      ...feature.keywords,
    );
    const optionIds = feature.options
      .filter((option) =>
        matches(query, option.label, option.description, ...(option.keywords ?? [])),
      )
      .map((option) => option.id);
    if (featureHit || optionIds.length > 0) {
      results.push({ feature, optionIds: featureHit ? [] : optionIds });
    }
  }
  return results;
}

// ── Presets ──────────────────────────────────────────────────────────────────────────────────────

export type OmnitrixPresetChoice = "essentials" | "everything" | "vanilla";

export interface OmnitrixPreset {
  readonly id: OmnitrixPresetChoice;
  readonly name: string;
  readonly description: string;
  /** The server preset label it saves as. */
  readonly serverPreset: OmnitrixPresetId;
}

export const OMNITRIX_PRESETS: ReadonlyArray<OmnitrixPreset> = [
  {
    id: "essentials",
    name: "Essentials",
    description: "The watch, chat and workspace extras. No overlays at the top of the screen.",
    serverPreset: "essentials",
  },
  {
    id: "everything",
    name: "Everything",
    description: "Every feature on, including the notch and Quick Chat.",
    serverPreset: "full",
  },
  {
    id: "vanilla",
    name: "Plain T3",
    description: "Every Omnitrix feature off. Your settings stay saved.",
    serverPreset: "vanilla",
  },
];

/**
 * Feature switches a preset sets. Presets never touch clipboard history (privacy), system-wide
 * shortcuts (they can collide with other apps) or Stay Awake (it changes how the Mac sleeps); those
 * stay a personal choice.
 */
const PRESET_FEATURES: ReadonlyArray<OmnitrixFeatureId> = [
  "watch",
  "notch",
  "quickChat",
  "projectsRail",
  "artifactsExplorer",
  "previewStudio",
  "inlineMedia",
  "testerCore",
  "promptEnhancer",
  "modelPicker",
  "pooledUsage",
  "openDesign",
  "brainstorm",
];

/** No preset turns these on, so that stays the user's own choice; Plain T3 turns them off. */
const OPT_IN_FEATURES: ReadonlyArray<OmnitrixFeatureId> = ["desktopControl"];

const presetFeatures = (preset: OmnitrixPresetChoice) =>
  preset === "vanilla" ? [...PRESET_FEATURES, ...OPT_IN_FEATURES] : PRESET_FEATURES;

function presetValue(
  preset: OmnitrixPresetChoice,
  id: OmnitrixFeatureId,
  context: OmnitrixFeatureContext,
): boolean {
  if (preset === "vanilla") return false;
  if (preset === "everything") {
    // The notch on a Mac without one is just a pill over the menu bar; leave it to the user.
    if ((id === "notch" || id === "quickChat") && context.notchDetected === false) return false;
    return true;
  }
  switch (id) {
    case "notch":
    case "quickChat":
    case "pooledUsage":
    case "testerCore":
    case "openDesign":
    case "brainstorm":
      return false;
    default:
      return true;
  }
}

export function presetPatch(
  preset: OmnitrixPresetChoice,
  context: OmnitrixFeatureContext = UNKNOWN_FEATURE_CONTEXT,
): OmnitrixFeaturePatch {
  const definition = OMNITRIX_PRESETS.find((entry) => entry.id === preset);
  const writes = presetFeatures(preset).map((id) => {
    const binding = getOmnitrixFeature(id).enabled;
    return binding ? binding.write(presetValue(preset, id, context)) : {};
  });
  return mergeFeaturePatches(...writes, {
    server: { preset: definition?.serverPreset ?? "custom" },
  });
}

/** The preset the current switches match, or `null` for a custom setup. */
export function matchingPreset(
  state: OmnitrixFeatureState,
  context: OmnitrixFeatureContext = UNKNOWN_FEATURE_CONTEXT,
): OmnitrixPresetChoice | null {
  for (const preset of OMNITRIX_PRESETS) {
    const all = presetFeatures(preset.id).every((id) => {
      const feature = getOmnitrixFeature(id);
      return isFeatureEnabled(feature, state) === presetValue(preset.id, id, context);
    });
    if (all) return preset.id;
  }
  return null;
}

// ── First-run walkthrough ────────────────────────────────────────────────────────────────────────

export interface OmnitrixWalkthroughPicks {
  readonly watch: boolean;
  readonly notch: boolean;
  readonly quickChat: boolean;
  readonly clipboard: boolean;
  readonly pooledUsage: boolean;
  readonly hotkeys: boolean;
  readonly quickChatHotkey: string;
  readonly dialHotkey: string;
  readonly drawerHotkey: string;
}

export function initialWalkthroughPicks(
  state: OmnitrixFeatureState,
  context: OmnitrixFeatureContext,
): OmnitrixWalkthroughPicks {
  const notchOk = context.notchDetected !== false || state.notch.pillOnNonNotch;
  return {
    watch: state.config.modules.flyingWatch.enabled,
    notch: notchOk && state.config.modules.notchHud.enabled,
    quickChat: notchOk && state.config.modules.quickChat.enabled,
    clipboard: getOmnitrixFeature("clipboard").enabled?.read(state) ?? false,
    pooledUsage: state.config.modules.pooledUsage.enabled,
    hotkeys: state.dial.globalHotkeysEnabled,
    quickChatHotkey: state.config.modules.quickChat.hotkey || "Alt+Space",
    dialHotkey: state.dial.dialHotkey || (state.dial.globalHotkeysEnabled ? "" : "Alt+Shift+O"),
    drawerHotkey: state.notch.drawerHotkey,
  };
}

export function walkthroughPatch(picks: OmnitrixWalkthroughPicks): OmnitrixFeaturePatch {
  const write = (id: OmnitrixFeatureId, value: boolean) =>
    getOmnitrixFeature(id).enabled?.write(value) ?? {};
  return mergeFeaturePatches(
    write("watch", picks.watch),
    write("notch", picks.notch),
    write("quickChat", picks.notch && picks.quickChat),
    write("clipboard", false),
    picks.clipboard
      ? mergeFeaturePatches(
          picks.notch ? clipboardNotch.write(true) : {},
          picks.watch ? clipboardWatch.write(true) : {},
        )
      : {},
    write("pooledUsage", picks.pooledUsage),
    write("hotkeys", picks.hotkeys),
    picks.hotkeys
      ? {
          server: { modules: { quickChat: { hotkey: picks.quickChatHotkey } } },
          dial: { dialHotkey: picks.dialHotkey },
          notch: { drawerHotkey: picks.drawerHotkey },
        }
      : {},
  );
}
