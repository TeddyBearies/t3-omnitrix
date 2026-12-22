// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type OmnitrixPresetId = "full" | "essentials" | "vanilla" | "custom";

export interface OmnitrixServerModules {
  readonly flyingWatch: { readonly enabled: boolean };
  readonly notchHud: {
    readonly enabled: boolean;
    readonly hideInFullscreen: boolean;
    readonly screenShareStealth: boolean;
  };
  readonly quickChat: {
    readonly enabled: boolean;
    readonly hotkey: string;
    readonly screenShareStealth: boolean;
  };
  readonly openDesignStudio: {
    readonly enabled: boolean;
    readonly autoStartHeadlessDaemon: boolean;
  };
  readonly appTester: {
    readonly enabled: boolean;
    readonly desktopLiveView: boolean;
  };
  readonly promptEnhancer: { readonly enabled: boolean };
  readonly previewStudio: {
    readonly enabled: boolean;
    readonly autoApplyLiveCode: boolean;
  };
  readonly inlineMediaAndReasoning: { readonly enabled: boolean };
  readonly projectsRail: {
    readonly enabled: boolean;
    readonly collapsibleIconRail: boolean;
    readonly smartIconGenerator: boolean;
  };
  readonly artifactsExplorer: { readonly enabled: boolean };
  readonly pooledUsage: { readonly enabled: boolean };
  readonly enhancedModelPicker: {
    readonly enabled: boolean;
    readonly showCreditTiers: boolean;
  };
  readonly omnitrixControlCenter: { readonly enabled: boolean };
}

export type OmnitrixDialMotionStyle = "fluid" | "snappy" | "minimal";
export type OmnitrixDialVisibility = "t3-only" | "always" | "when-needed" | "hotkey-only";
export type OmnitrixNotchDefaultView = "overview" | "waiting" | "running" | "results" | "recent";

export interface OmnitrixServerDialPrefs {
  readonly motionStyle: OmnitrixDialMotionStyle;
  readonly reduceMotion: boolean;
  readonly dialPinned: boolean;
  readonly dialVisibility: OmnitrixDialVisibility;
  readonly dialHotkey: string;
  readonly dialSize: number;
  readonly dialOpacity: number;
  readonly notchAutoPeekOnWaiting: boolean;
  readonly notchAutoPeekOnFinished: boolean;
  readonly notchUrgentPeekInFullscreen: boolean;
  readonly notchClipboard: boolean;
  readonly dialClipboard: boolean;
  readonly dialFileDrop: boolean;
  readonly globalHotkeysEnabled: boolean;
}

export interface OmnitrixServerNotchPrefs {
  readonly pillOnNonNotch: boolean;
  readonly fileDrop: boolean;
  readonly preventMissionControl: boolean;
  readonly showPrs: boolean;
  readonly showUsage: boolean;
  readonly showClips: boolean;
  readonly autoPeekOnLowUsage: boolean;
  readonly drawerHotkey: string;
  readonly defaultView: OmnitrixNotchDefaultView;
  readonly defaultProject: string;
  readonly pinnedThreads: ReadonlyArray<string>;
  readonly overviewRunning: boolean;
  readonly overviewResults: boolean;
  readonly overviewRecent: boolean;
  /** Notch chat reading-area height in px. */
  readonly chatHeight: number;
}

export const DEFAULT_OMNITRIX_SERVER_DIAL_PREFS: OmnitrixServerDialPrefs = {
  motionStyle: "fluid",
  reduceMotion: false,
  dialPinned: false,
  dialVisibility: "t3-only",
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

export const DEFAULT_OMNITRIX_SERVER_NOTCH_PREFS: OmnitrixServerNotchPrefs = {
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
};

export interface OmnitrixServerConfig {
  readonly schemaVersion: 1;
  readonly preset: OmnitrixPresetId;
  readonly modules: OmnitrixServerModules;
  readonly dial?: OmnitrixServerDialPrefs | undefined;
  readonly notch?: OmnitrixServerNotchPrefs | undefined;
  readonly updatedAt: string;
}

export interface OmnitrixHelperStatus {
  readonly running: boolean;
  readonly version: string | null;
  readonly platform: string | null;
  readonly notchSupported: boolean;
  readonly raycastInstalled: boolean;
}

export type OmnitrixServerConfigPatch = {
  readonly preset?: OmnitrixPresetId | undefined;
  readonly modules?:
    | {
        readonly flyingWatch?: { readonly enabled?: boolean | undefined } | undefined;
        readonly notchHud?:
          | {
              readonly enabled?: boolean | undefined;
              readonly hideInFullscreen?: boolean | undefined;
              readonly screenShareStealth?: boolean | undefined;
            }
          | undefined;
        readonly quickChat?:
          | {
              readonly enabled?: boolean | undefined;
              readonly hotkey?: string | undefined;
              readonly screenShareStealth?: boolean | undefined;
            }
          | undefined;
        readonly openDesignStudio?:
          | {
              readonly enabled?: boolean | undefined;
              readonly autoStartHeadlessDaemon?: boolean | undefined;
            }
          | undefined;
        readonly appTester?:
          | {
              readonly enabled?: boolean | undefined;
              readonly desktopLiveView?: boolean | undefined;
            }
          | undefined;
        readonly promptEnhancer?: { readonly enabled?: boolean | undefined } | undefined;
        readonly previewStudio?:
          | {
              readonly enabled?: boolean | undefined;
              readonly autoApplyLiveCode?: boolean | undefined;
            }
          | undefined;
        readonly inlineMediaAndReasoning?: { readonly enabled?: boolean | undefined } | undefined;
        readonly projectsRail?:
          | {
              readonly enabled?: boolean | undefined;
              readonly collapsibleIconRail?: boolean | undefined;
              readonly smartIconGenerator?: boolean | undefined;
            }
          | undefined;
        readonly artifactsExplorer?: { readonly enabled?: boolean | undefined } | undefined;
        readonly pooledUsage?: { readonly enabled?: boolean | undefined } | undefined;
        readonly enhancedModelPicker?:
          | {
              readonly enabled?: boolean | undefined;
              readonly showCreditTiers?: boolean | undefined;
            }
          | undefined;
      }
    | undefined;
  readonly dial?:
    | { readonly [K in keyof OmnitrixServerDialPrefs]?: OmnitrixServerDialPrefs[K] | undefined }
    | undefined;
  readonly notch?:
    | { readonly [K in keyof OmnitrixServerNotchPrefs]?: OmnitrixServerNotchPrefs[K] | undefined }
    | undefined;
};

export function createDefaultOmnitrixServerConfig(
  preset: OmnitrixPresetId = "full",
): OmnitrixServerConfig {
  const mod = preset !== "vanilla";
  const power = preset === "full";
  return {
    schemaVersion: 1,
    preset,
    modules: {
      flyingWatch: { enabled: mod },
      notchHud: { enabled: mod, hideInFullscreen: true, screenShareStealth: false },
      quickChat: { enabled: mod, hotkey: "Alt+Space", screenShareStealth: false },
      openDesignStudio: { enabled: power, autoStartHeadlessDaemon: power },
      appTester: { enabled: power, desktopLiveView: power },
      promptEnhancer: { enabled: mod },
      previewStudio: { enabled: mod, autoApplyLiveCode: false },
      inlineMediaAndReasoning: { enabled: mod },
      projectsRail: { enabled: mod, collapsibleIconRail: mod, smartIconGenerator: mod },
      artifactsExplorer: { enabled: mod },
      pooledUsage: { enabled: power },
      enhancedModelPicker: { enabled: mod, showCreditTiers: mod },
      omnitrixControlCenter: { enabled: true },
    },
    updatedAt: new Date().toISOString(),
  };
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asString(v: unknown, fallback: string): string {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : fallback;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value * 100) / 100));
}

function normalizeDialPrefs(
  raw: unknown,
  base: OmnitrixServerDialPrefs = DEFAULT_OMNITRIX_SERVER_DIAL_PREFS,
): OmnitrixServerDialPrefs {
  const input = asObj(raw);
  const motion = input["motionStyle"];
  const visibility = input["dialVisibility"];
  return {
    motionStyle:
      motion === "fluid" || motion === "snappy" || motion === "minimal" ? motion : base.motionStyle,
    reduceMotion: asBool(input["reduceMotion"], base.reduceMotion),
    dialPinned: asBool(input["dialPinned"], base.dialPinned),
    dialVisibility:
      visibility === "t3-only" ||
      visibility === "always" ||
      visibility === "when-needed" ||
      visibility === "hotkey-only"
        ? visibility
        : base.dialVisibility,
    dialHotkey:
      typeof input["dialHotkey"] === "string" ? input["dialHotkey"].trim() : base.dialHotkey,
    dialSize: clampNumber(input["dialSize"], 0.85, 1.15, base.dialSize),
    dialOpacity: clampNumber(input["dialOpacity"], 0.6, 1, base.dialOpacity),
    notchAutoPeekOnWaiting: asBool(input["notchAutoPeekOnWaiting"], base.notchAutoPeekOnWaiting),
    notchAutoPeekOnFinished: asBool(input["notchAutoPeekOnFinished"], base.notchAutoPeekOnFinished),
    notchUrgentPeekInFullscreen: asBool(
      input["notchUrgentPeekInFullscreen"],
      base.notchUrgentPeekInFullscreen,
    ),
    notchClipboard: asBool(input["notchClipboard"], base.notchClipboard),
    dialClipboard: asBool(input["dialClipboard"], base.dialClipboard),
    dialFileDrop: asBool(input["dialFileDrop"], base.dialFileDrop),
    globalHotkeysEnabled: asBool(input["globalHotkeysEnabled"], base.globalHotkeysEnabled),
  };
}

function normalizeNotchPrefs(
  raw: unknown,
  base: OmnitrixServerNotchPrefs = DEFAULT_OMNITRIX_SERVER_NOTCH_PREFS,
): OmnitrixServerNotchPrefs {
  const input = asObj(raw);
  const defaultView = input["defaultView"];
  return {
    pillOnNonNotch: asBool(input["pillOnNonNotch"], base.pillOnNonNotch),
    fileDrop: asBool(input["fileDrop"], base.fileDrop),
    preventMissionControl: asBool(input["preventMissionControl"], base.preventMissionControl),
    showPrs: asBool(input["showPrs"], base.showPrs),
    showUsage: asBool(input["showUsage"], base.showUsage),
    showClips: asBool(input["showClips"], base.showClips),
    autoPeekOnLowUsage: asBool(input["autoPeekOnLowUsage"], base.autoPeekOnLowUsage),
    drawerHotkey:
      typeof input["drawerHotkey"] === "string" ? input["drawerHotkey"].trim() : base.drawerHotkey,
    defaultView:
      defaultView === "overview" ||
      defaultView === "waiting" ||
      defaultView === "running" ||
      defaultView === "results" ||
      defaultView === "recent"
        ? defaultView
        : base.defaultView,
    defaultProject:
      typeof input["defaultProject"] === "string" ? input["defaultProject"] : base.defaultProject,
    pinnedThreads: Array.isArray(input["pinnedThreads"])
      ? [
          ...new Set(
            input["pinnedThreads"].filter(
              (key): key is string => typeof key === "string" && key.length <= 300,
            ),
          ),
        ].slice(-50)
      : [...base.pinnedThreads],
    overviewRunning: asBool(input["overviewRunning"], base.overviewRunning),
    overviewResults: asBool(input["overviewResults"], base.overviewResults),
    overviewRecent: asBool(input["overviewRecent"], base.overviewRecent),
    chatHeight:
      typeof input["chatHeight"] === "number" && Number.isFinite(input["chatHeight"])
        ? Math.max(160, Math.min(560, Math.round(input["chatHeight"])))
        : base.chatHeight,
  };
}

function normalizeOmnitrixServerConfig(raw: unknown): OmnitrixServerConfig {
  const def = createDefaultOmnitrixServerConfig("full");
  const obj = asObj(raw);
  const m = asObj(obj["modules"]);
  const fw = asObj(m["flyingWatch"]);
  const nh = asObj(m["notchHud"]);
  const qc = asObj(m["quickChat"]);
  const od = asObj(m["openDesignStudio"]);
  const pe = asObj(m["promptEnhancer"]);
  const ps = asObj(m["previewStudio"]);
  const im = asObj(m["inlineMediaAndReasoning"]);
  const pr = asObj(m["projectsRail"]);
  const ae = asObj(m["artifactsExplorer"]);
  const pu = asObj(m["pooledUsage"]);
  const mp = asObj(m["enhancedModelPicker"]);

  const presetRaw = obj["preset"];
  const preset: OmnitrixPresetId =
    presetRaw === "full" ||
    presetRaw === "essentials" ||
    presetRaw === "vanilla" ||
    presetRaw === "custom"
      ? presetRaw
      : def.preset;

  return {
    schemaVersion: 1,
    preset,
    modules: {
      flyingWatch: { enabled: asBool(fw["enabled"], def.modules.flyingWatch.enabled) },
      notchHud: {
        enabled: asBool(nh["enabled"], def.modules.notchHud.enabled),
        hideInFullscreen: asBool(nh["hideInFullscreen"], def.modules.notchHud.hideInFullscreen),
        screenShareStealth: asBool(
          nh["screenShareStealth"],
          def.modules.notchHud.screenShareStealth,
        ),
      },
      quickChat: {
        enabled: asBool(qc["enabled"], def.modules.quickChat.enabled),
        hotkey: asString(qc["hotkey"], def.modules.quickChat.hotkey),
        screenShareStealth: asBool(
          qc["screenShareStealth"],
          def.modules.quickChat.screenShareStealth,
        ),
      },
      openDesignStudio: {
        enabled: asBool(od["enabled"], def.modules.openDesignStudio.enabled),
        autoStartHeadlessDaemon: asBool(
          od["autoStartHeadlessDaemon"],
          def.modules.openDesignStudio.autoStartHeadlessDaemon,
        ),
      },
      appTester: {
        enabled: asBool(asObj(m.appTester).enabled, def.modules.appTester.enabled),
        desktopLiveView: asBool(
          asObj(m.appTester).desktopLiveView,
          def.modules.appTester.desktopLiveView,
        ),
      },
      promptEnhancer: { enabled: asBool(pe["enabled"], def.modules.promptEnhancer.enabled) },
      previewStudio: {
        enabled: asBool(ps["enabled"], def.modules.previewStudio.enabled),
        autoApplyLiveCode: asBool(
          ps["autoApplyLiveCode"],
          def.modules.previewStudio.autoApplyLiveCode,
        ),
      },
      inlineMediaAndReasoning: {
        enabled: asBool(im["enabled"], def.modules.inlineMediaAndReasoning.enabled),
      },
      projectsRail: {
        enabled: asBool(pr["enabled"], def.modules.projectsRail.enabled),
        collapsibleIconRail: asBool(
          pr["collapsibleIconRail"],
          def.modules.projectsRail.collapsibleIconRail,
        ),
        smartIconGenerator: asBool(
          pr["smartIconGenerator"],
          def.modules.projectsRail.smartIconGenerator,
        ),
      },
      artifactsExplorer: { enabled: asBool(ae["enabled"], def.modules.artifactsExplorer.enabled) },
      pooledUsage: { enabled: asBool(pu["enabled"], def.modules.pooledUsage.enabled) },
      enhancedModelPicker: {
        enabled: asBool(mp["enabled"], def.modules.enhancedModelPicker.enabled),
        showCreditTiers: asBool(
          mp["showCreditTiers"],
          def.modules.enhancedModelPicker.showCreditTiers,
        ),
      },
      omnitrixControlCenter: { enabled: true },
    },
    ...(obj["dial"] && typeof obj["dial"] === "object"
      ? { dial: normalizeDialPrefs(obj["dial"]) }
      : {}),
    ...(obj["notch"] && typeof obj["notch"] === "object"
      ? { notch: normalizeNotchPrefs(obj["notch"]) }
      : {}),
    updatedAt:
      typeof obj["updatedAt"] === "string" && obj["updatedAt"].length > 0
        ? obj["updatedAt"]
        : def.updatedAt,
  };
}

function omnitrixServerConfigPath(stateDir: string): string {
  return path.join(stateDir, "omnitrix-server-config.json");
}

export function readOmnitrixServerConfig(stateDir: string): OmnitrixServerConfig {
  const file = omnitrixServerConfigPath(stateDir);
  if (!fs.existsSync(file)) return createDefaultOmnitrixServerConfig("full");
  try {
    return normalizeOmnitrixServerConfig(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return createDefaultOmnitrixServerConfig("full");
  }
}

export function updateOmnitrixServerConfig(
  patch: OmnitrixServerConfigPatch,
  stateDir: string,
): OmnitrixServerConfig {
  const current = readOmnitrixServerConfig(stateDir);
  const currentDial = current.dial;
  const currentNotch = current.notch;
  const nextDial = patch.dial
    ? normalizeDialPrefs(patch.dial, currentDial ?? DEFAULT_OMNITRIX_SERVER_DIAL_PREFS)
    : currentDial;
  const nextNotch = patch.notch
    ? normalizeNotchPrefs(patch.notch, currentNotch ?? DEFAULT_OMNITRIX_SERVER_NOTCH_PREFS)
    : currentNotch;
  const next: OmnitrixServerConfig =
    patch.preset && patch.preset !== "custom" && !patch.modules && !patch.dial && !patch.notch
      ? {
          ...createDefaultOmnitrixServerConfig(patch.preset),
          ...(currentDial ? { dial: currentDial } : {}),
          ...(currentNotch ? { notch: currentNotch } : {}),
        }
      : {
          schemaVersion: 1,
          preset: patch.preset ?? (patch.modules ? "custom" : current.preset),
          modules: {
            flyingWatch: {
              enabled: patch.modules?.flyingWatch?.enabled ?? current.modules.flyingWatch.enabled,
            },
            notchHud: {
              enabled: patch.modules?.notchHud?.enabled ?? current.modules.notchHud.enabled,
              hideInFullscreen:
                patch.modules?.notchHud?.hideInFullscreen ??
                current.modules.notchHud.hideInFullscreen,
              screenShareStealth:
                patch.modules?.notchHud?.screenShareStealth ??
                current.modules.notchHud.screenShareStealth,
            },
            quickChat: {
              enabled: patch.modules?.quickChat?.enabled ?? current.modules.quickChat.enabled,
              hotkey: asString(patch.modules?.quickChat?.hotkey, current.modules.quickChat.hotkey),
              screenShareStealth:
                patch.modules?.quickChat?.screenShareStealth ??
                current.modules.quickChat.screenShareStealth,
            },
            openDesignStudio: {
              enabled:
                patch.modules?.openDesignStudio?.enabled ??
                current.modules.openDesignStudio.enabled,
              autoStartHeadlessDaemon:
                patch.modules?.openDesignStudio?.autoStartHeadlessDaemon ??
                current.modules.openDesignStudio.autoStartHeadlessDaemon,
            },
            appTester: {
              enabled: patch.modules?.appTester?.enabled ?? current.modules.appTester.enabled,
              desktopLiveView:
                patch.modules?.appTester?.desktopLiveView ??
                current.modules.appTester.desktopLiveView,
            },
            promptEnhancer: {
              enabled:
                patch.modules?.promptEnhancer?.enabled ?? current.modules.promptEnhancer.enabled,
            },
            previewStudio: {
              enabled:
                patch.modules?.previewStudio?.enabled ?? current.modules.previewStudio.enabled,
              autoApplyLiveCode:
                patch.modules?.previewStudio?.autoApplyLiveCode ??
                current.modules.previewStudio.autoApplyLiveCode,
            },
            inlineMediaAndReasoning: {
              enabled:
                patch.modules?.inlineMediaAndReasoning?.enabled ??
                current.modules.inlineMediaAndReasoning.enabled,
            },
            projectsRail: {
              enabled: patch.modules?.projectsRail?.enabled ?? current.modules.projectsRail.enabled,
              collapsibleIconRail:
                patch.modules?.projectsRail?.collapsibleIconRail ??
                current.modules.projectsRail.collapsibleIconRail,
              smartIconGenerator:
                patch.modules?.projectsRail?.smartIconGenerator ??
                current.modules.projectsRail.smartIconGenerator,
            },
            artifactsExplorer: {
              enabled:
                patch.modules?.artifactsExplorer?.enabled ??
                current.modules.artifactsExplorer.enabled,
            },
            pooledUsage: {
              enabled: patch.modules?.pooledUsage?.enabled ?? current.modules.pooledUsage.enabled,
            },
            enhancedModelPicker: {
              enabled:
                patch.modules?.enhancedModelPicker?.enabled ??
                current.modules.enhancedModelPicker.enabled,
              showCreditTiers:
                patch.modules?.enhancedModelPicker?.showCreditTiers ??
                current.modules.enhancedModelPicker.showCreditTiers,
            },
            omnitrixControlCenter: { enabled: true },
          },
          ...(nextDial ? { dial: nextDial } : {}),
          ...(nextNotch ? { notch: nextNotch } : {}),
          updatedAt: new Date().toISOString(),
        };

  const file = omnitrixServerConfigPath(stateDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
  return next;
}

export function readOmnitrixHelperStatus(homeDir: string = os.homedir()): OmnitrixHelperStatus {
  const raycastInstalled =
    process.platform === "darwin"
      ? fs.existsSync("/Applications/Raycast.app") ||
        fs.existsSync(path.join(homeDir, "Applications", "Raycast.app"))
      : process.platform === "win32"
        ? fs.existsSync(path.join(homeDir, "AppData", "Local", "Programs", "Raycast"))
        : false;
  return {
    running: true,
    version: "0.2.0",
    platform: process.platform,
    notchSupported: process.platform === "darwin",
    raycastInstalled,
  };
}
