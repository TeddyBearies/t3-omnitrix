export type OmnitrixPresetId = "full" | "essentials" | "vanilla" | "custom";

export type ServerModuleId =
  | "flyingWatch"
  | "notchHud"
  | "quickChat"
  | "openDesignStudio"
  | "brainstorm"
  | "appTester"
  | "promptEnhancer"
  | "previewStudio"
  | "inlineMediaAndReasoning"
  | "projectsRail"
  | "artifactsExplorer"
  | "pooledUsage"
  | "enhancedModelPicker"
  | "omnitrixControlCenter";

export type DeviceModuleId =
  | "notchHud"
  | "floatingChat"
  | "trayCommandDeck"
  | "jetrayRaycast";

export type OmnitrixModuleId = ServerModuleId | DeviceModuleId;

export interface OmnitrixServerModules {
  flyingWatch: {
    enabled: boolean;
  };
  notchHud: {
    enabled: boolean;
    hideInFullscreen: boolean;
    screenShareStealth: boolean;
  };
  quickChat: {
    enabled: boolean;
    hotkey: string;
    screenShareStealth: boolean;
  };
  openDesignStudio: {
    enabled: boolean;
    autoStartHeadlessDaemon: boolean;
  };
  brainstorm: {
    enabled: boolean;
  },
  appTester: {
    enabled: boolean;
    desktopLiveView: boolean;
  };
  promptEnhancer: {
    enabled: boolean;
  };
  previewStudio: {
    enabled: boolean;
    autoApplyLiveCode: boolean;
  };
  inlineMediaAndReasoning: {
    enabled: boolean;
  };
  projectsRail: {
    enabled: boolean;
    collapsibleIconRail: boolean;
    smartIconGenerator: boolean;
  };
  artifactsExplorer: {
    enabled: boolean;
  };
  pooledUsage: {
    enabled: boolean;
  };
  enhancedModelPicker: {
    enabled: boolean;
    showCreditTiers: boolean;
  };
  omnitrixControlCenter: {
    enabled: boolean;
  };
}

export type OmnitrixDialMotionStyle = "fluid" | "snappy" | "minimal";
export type OmnitrixDialVisibility = "t3-only" | "always" | "when-needed" | "hotkey-only";
export type OmnitrixNotchDefaultView = "overview" | "waiting" | "running" | "results" | "recent";

export interface OmnitrixServerDialPrefs {
  motionStyle: OmnitrixDialMotionStyle;
  reduceMotion: boolean;
  dialPinned: boolean;
  dialVisibility: OmnitrixDialVisibility;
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
}

export interface OmnitrixServerNotchPrefs {
  pillOnNonNotch: boolean;
  fileDrop: boolean;
  preventMissionControl: boolean;
  showPrs: boolean;
  showUsage: boolean;
  showClips: boolean;
  autoPeekOnLowUsage: boolean;
  drawerHotkey: string;
  defaultView: OmnitrixNotchDefaultView;
  defaultProject: string;
  pinnedThreads: string[];
  overviewRunning: boolean;
  overviewResults: boolean;
  overviewRecent: boolean;
  chatHeight: number;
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
  schemaVersion: 1;
  preset: OmnitrixPresetId;
  modules: OmnitrixServerModules;
  dial?: OmnitrixServerDialPrefs;
  notch?: OmnitrixServerNotchPrefs;
  updatedAt: string;
}

export type NotchDisplayTarget = "notch-or-primary" | "cursor-display" | "primary";

export interface RemoteServerEntry {
  id: string;
  label: string;
  origin: string;
  /** Stored securely in OS Keychain / Credential Manager under this key. */
  credentialKey: string;
}

export interface OmnitrixDeviceConfig {
  schemaVersion: 1;
  modules: {
    notchHud: {
      enabled: boolean;
      displayTarget: NotchDisplayTarget;
      hoverDwellMs: number;
      hideInScreenShare: boolean;
      hideInFullscreenGames: boolean;
      soundCues: boolean;
      showIdleWhisperBarOnWindows: boolean;
    };
    floatingChat: {
      enabled: boolean;
      hotkey: string;
      pinOnTop: boolean;
      autoAttachClipboardScreenshot: boolean;
      compactSidebar: boolean;
    };
    trayCommandDeck: {
      enabled: boolean;
      showMenuBarCount: boolean;
      launchAtLogin: boolean;
    };
    jetrayRaycast: {
      enabled: boolean;
      protocolScheme: "t3omnitrix";
    };
  };
  repackager: {
    mode: "fast-mod-pack" | "dev-source";
    customSourceRepoPath: string | null;
    autoCheckUpstream: boolean;
    githubReleaseRepo: string;
  };
  servers: {
    localOriginOverride: string | null;
    extraServers: RemoteServerEntry[];
  };
  updatedAt: string;
}

export interface OmnitrixRuntimeInfo {
  version: string;
  pid: number;
  platform: "darwin" | "win32" | "linux";
  notchSupported: boolean;
  ipcPort: number;
  ipcNonce: string;
  raycastInstalled: boolean;
  startedAt: string;
}

export interface OmnitrixModuleDescriptor {
  id: OmnitrixModuleId;
  scope: "server" | "device";
  category: "workspace" | "ai-studio" | "overlay" | "integrations";
  name: string;
  tagline: string;
  description: string;
  canDisable: boolean;
  accent: "emerald" | "indigo" | "amber" | "coral";
}

export const OMNITRIX_MODULE_CATALOG: readonly OmnitrixModuleDescriptor[] = [
  {
    id: "flyingWatch",
    scope: "server",
    category: "overlay",
    name: "Flying Omnitrix Watch",
    tagline: "Draggable radial watch dial hovering inside T3 Code",
    description:
      "Interactive Omnitrix dial with live agent status glow, thread switching, clips, file drops, and instant toggles.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "notchHud",
    scope: "device",
    category: "overlay",
    name: "Dynamic Notch & Top-Bezel Pill",
    tagline: "Live agent telemetry hugging your MacBook notch or Windows 11 top edge",
    description:
      "Concave liquid-obsidian notch HUD on MacBook Pro and focus-free Mica pill on Windows 11 with live 3-bar waveform, event peeks, inline 1/2/3 decisions, quick reply, and file drop zone.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "quickChat",
    scope: "server",
    category: "overlay",
    name: "Floating Quick-Chat",
    tagline: "Summon a translucent T3 live chat popout from anywhere via global hotkey",
    description:
      "Global Alt+Space translucent chat popout to reply to running threads, launch new sessions, or jump straight into T3.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "floatingChat",
    scope: "device",
    category: "overlay",
    name: "Floating Live-Chat & Quick Launcher",
    tagline: "Continue chatting or spin up threads from anywhere via global hotkey",
    description:
      "Resizable glass window with live streaming Markdown, Shiki code blocks, Linear tool timeline, queue/steer/interrupt, and single-ribbon preset + worktree launcher.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "trayCommandDeck",
    scope: "device",
    category: "overlay",
    name: "Menu Bar & System Tray Deck",
    tagline: "Grouped triage inbox across local and Tailscale T3 Code servers",
    description:
      "Always-accessible Needs You & Running Now triage, Projects, Scheduled Tasks (1-click Run Now), and offline Launch T3 Code.",
    canDisable: true,
    accent: "indigo",
  },
  {
    id: "jetrayRaycast",
    scope: "device",
    category: "integrations",
    name: "Jetray — Raycast Extension",
    tagline: "Optional supersonic Raycast extension & @jetray AI tools (macOS & Windows)",
    description:
      "Search & triage threads, prompt T3, control Omnitrix & T3 Settings from Raycast, and pop out directly into the Floating Chat Window.",
    canDisable: true,
    accent: "coral",
  },
  {
    id: "openDesignStudio",
    scope: "server",
    category: "ai-studio",
    name: "Open Design Studio & Headless Engine",
    tagline: "Native design workbench, design systems, live previews & GUI-free daemon",
    description:
      "Master-detail Studio Workbench, side-by-side compare, pin annotations, deck mode, Design System Browser + Remix, and embedded headless engine. Disabling keeps historical threads readable.",
    canDisable: true,
    accent: "indigo",
  },
  {
    id: "brainstorm",
    scope: "server",
    category: "integrations",
    name: "Brainstorm (MagicPath)",
    tagline: "Live visual ideation canvas beside chat with unified MagicPath OAuth across all agents",
    description:
      "Side-by-side MagicPath canvas with persistent isolated session and one OAuth connection shared across Antigravity, Codex, Claude Code, OpenCode, Cursor, and more.",
    canDisable: true,
    accent: "amber",
  },
  {
    id: "appTester",
    scope: "server",
    category: "ai-studio",
    name: "App Tester",
    tagline: "Watch AI & Playwright test your app beside chat",
    description:
      "Run AI vision sweeps, Playwright suites, and multi-loop bug-to-fix workflows with live viewing, takeover, and safe undo.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "promptEnhancer",
    scope: "server",
    category: "ai-studio",
    name: "Prompt Enhancer (Flash / Custom Model)",
    tagline: "Chat-context-aware prompt upgrading in desktop & mobile composers",
    description:
      "One-click prompt enhancement with configurable model, creativity, style, and custom instructions across Web and Mobile chatboxes.",
    canDisable: true,
    accent: "amber",
  },
  {
    id: "previewStudio",
    scope: "server",
    category: "ai-studio",
    name: "Interactive Chat Preview Studio",
    tagline: "Code, Split, Inspect, Element Picker & SVG/PNG Export inside chat",
    description:
      "Full interactive preview workbench with draggable viewport width, orientation toggle, live code auto-apply, and Quick Iterate.",
    canDisable: true,
    accent: "indigo",
  },
  {
    id: "inlineMediaAndReasoning",
    scope: "server",
    category: "workspace",
    name: "Inline Media Previews & Live Reasoning",
    tagline: "Rich inline media rendering and live collapsible reasoning traces",
    description:
      "Enhances chat Markdown with inline media previews and surfaces real-time reasoning progress inside work-group rows.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "projectsRail",
    scope: "server",
    category: "workspace",
    name: "Projects Sidebar Rail & Smart Icons",
    tagline: "Draggable resizable sidebar, icon-only rail mode & smart icon generator",
    description:
      "Upgrades T3 Code's sidebar with pixel-synced drag resize, compact icon-only rail collapse, clean expanded project tree, and automatic smart project icons.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "artifactsExplorer",
    scope: "server",
    category: "workspace",
    name: "Finder-Style Project Artifacts Browser",
    tagline: "Hierarchical folder tree, sorting, grid/list views & split Quick Look",
    description:
      "Browse project artifacts with Finder-grade filtering, Markdown/text/media split previews, and instant keyboard navigation.",
    canDisable: true,
    accent: "emerald",
  },
  {
    id: "pooledUsage",
    scope: "server",
    category: "workspace",
    name: "Multi-Account Pooled Usage Dashboard",
    tagline: "Unified quota & limit visibility across pooled provider accounts",
    description:
      "Aggregates multi-account usage limits with hover breakdowns and clear remaining-capacity indicators.",
    canDisable: true,
    accent: "amber",
  },
  {
    id: "enhancedModelPicker",
    scope: "server",
    category: "workspace",
    name: "Upgraded Model Picker",
    tagline: "Credit tier badges, engine icons & 1-click live model refresh",
    description:
      "Cleaner model rows with credit tier badges, provider icons, collapsed effort variants, and live catalog refresh.",
    canDisable: true,
    accent: "indigo",
  },
  {
    id: "omnitrixControlCenter",
    scope: "server",
    category: "workspace",
    name: "In-T3 Omnitrix Control Center",
    tagline: "Manage every Omnitrix module, helper & T3 upstream sync inside Settings",
    description:
      "Always available under T3 Code → Settings → Omnitrix so you can toggle any feature or restore vanilla T3 Code at any time.",
    canDisable: false,
    accent: "emerald",
  },
];

export function createDefaultServerConfig(
  preset: OmnitrixPresetId = "full",
): OmnitrixServerConfig {
  const modEnabled = preset !== "vanilla";
  const powerEnabled = preset === "full";
  return {
    schemaVersion: 1,
    preset,
    modules: {
      flyingWatch: { enabled: modEnabled },
      notchHud: {
        enabled: modEnabled,
        hideInFullscreen: true,
        screenShareStealth: false,
      },
      quickChat: {
        enabled: modEnabled,
        hotkey: "Alt+Space",
        screenShareStealth: false,
      },
      openDesignStudio: {
        enabled: powerEnabled,
        autoStartHeadlessDaemon: powerEnabled,
      },
      brainstorm: { enabled: powerEnabled },
      appTester: { enabled: powerEnabled, desktopLiveView: powerEnabled },
      promptEnhancer: { enabled: modEnabled },
      previewStudio: { enabled: modEnabled, autoApplyLiveCode: false },
      inlineMediaAndReasoning: { enabled: modEnabled },
      projectsRail: {
        enabled: modEnabled,
        collapsibleIconRail: modEnabled,
        smartIconGenerator: modEnabled,
      },
      artifactsExplorer: { enabled: modEnabled },
      pooledUsage: { enabled: powerEnabled },
      enhancedModelPicker: { enabled: modEnabled, showCreditTiers: modEnabled },
      omnitrixControlCenter: { enabled: true },
    },
    updatedAt: new Date().toISOString(),
  };
}

export function createDefaultDeviceConfig(
  platform: "darwin" | "win32" | "linux" = "darwin",
): OmnitrixDeviceConfig {
  return {
    schemaVersion: 1,
    modules: {
      notchHud: {
        enabled: true,
        displayTarget: "notch-or-primary",
        hoverDwellMs: 180,
        hideInScreenShare: true,
        hideInFullscreenGames: true,
        soundCues: true,
        showIdleWhisperBarOnWindows: true,
      },
      floatingChat: {
        enabled: true,
        hotkey: platform === "darwin" ? "Alt+Space" : "Alt+Space",
        pinOnTop: false,
        autoAttachClipboardScreenshot: true,
        compactSidebar: false,
      },
      trayCommandDeck: {
        enabled: true,
        showMenuBarCount: true,
        launchAtLogin: false,
      },
      jetrayRaycast: {
        enabled: false,
        protocolScheme: "t3omnitrix",
      },
    },
    repackager: {
      mode: "fast-mod-pack",
      customSourceRepoPath: null,
      autoCheckUpstream: true,
      githubReleaseRepo: "TeddyBearies/t3-omnitrix",
    },
    servers: {
      localOriginOverride: null,
      extraServers: [],
    },
    updatedAt: new Date().toISOString(),
  };
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asString(v: unknown, fallback: string): string {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : fallback;
}

function asNum(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : fallback;
}

function clampRounded(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v * 100) / 100));
}

function normalizeDialPrefs(
  raw: unknown,
  base: OmnitrixServerDialPrefs = DEFAULT_OMNITRIX_SERVER_DIAL_PREFS,
): OmnitrixServerDialPrefs {
  const input = asObj(raw);
  const motion = input.motionStyle;
  const visibility = input.dialVisibility;
  return {
    motionStyle:
      motion === "fluid" || motion === "snappy" || motion === "minimal"
        ? motion
        : base.motionStyle,
    reduceMotion: asBool(input.reduceMotion, base.reduceMotion),
    dialPinned: asBool(input.dialPinned, base.dialPinned),
    dialVisibility:
      visibility === "t3-only" ||
      visibility === "always" ||
      visibility === "when-needed" ||
      visibility === "hotkey-only"
        ? visibility
        : base.dialVisibility,
    dialHotkey:
      typeof input.dialHotkey === "string" ? input.dialHotkey.trim() : base.dialHotkey,
    dialSize: clampRounded(input.dialSize, 0.85, 1.15, base.dialSize),
    dialOpacity: clampRounded(input.dialOpacity, 0.6, 1, base.dialOpacity),
    notchAutoPeekOnWaiting: asBool(input.notchAutoPeekOnWaiting, base.notchAutoPeekOnWaiting),
    notchAutoPeekOnFinished: asBool(input.notchAutoPeekOnFinished, base.notchAutoPeekOnFinished),
    notchUrgentPeekInFullscreen: asBool(
      input.notchUrgentPeekInFullscreen,
      base.notchUrgentPeekInFullscreen,
    ),
    notchClipboard: asBool(input.notchClipboard, base.notchClipboard),
    dialClipboard: asBool(input.dialClipboard, base.dialClipboard),
    dialFileDrop: asBool(input.dialFileDrop, base.dialFileDrop),
    globalHotkeysEnabled: asBool(input.globalHotkeysEnabled, base.globalHotkeysEnabled),
  };
}

function normalizeNotchPrefs(
  raw: unknown,
  base: OmnitrixServerNotchPrefs = DEFAULT_OMNITRIX_SERVER_NOTCH_PREFS,
): OmnitrixServerNotchPrefs {
  const input = asObj(raw);
  const defaultView = input.defaultView;
  return {
    pillOnNonNotch: asBool(input.pillOnNonNotch, base.pillOnNonNotch),
    fileDrop: asBool(input.fileDrop, base.fileDrop),
    preventMissionControl: asBool(input.preventMissionControl, base.preventMissionControl),
    showPrs: asBool(input.showPrs, base.showPrs),
    showUsage: asBool(input.showUsage, base.showUsage),
    showClips: asBool(input.showClips, base.showClips),
    autoPeekOnLowUsage: asBool(input.autoPeekOnLowUsage, base.autoPeekOnLowUsage),
    drawerHotkey:
      typeof input.drawerHotkey === "string" ? input.drawerHotkey.trim() : base.drawerHotkey,
    defaultView:
      defaultView === "overview" ||
      defaultView === "waiting" ||
      defaultView === "running" ||
      defaultView === "results" ||
      defaultView === "recent"
        ? defaultView
        : base.defaultView,
    defaultProject:
      typeof input.defaultProject === "string" ? input.defaultProject : base.defaultProject,
    pinnedThreads: Array.isArray(input.pinnedThreads)
      ? [
          ...new Set(
            input.pinnedThreads.filter(
              (key): key is string => typeof key === "string" && key.length <= 300,
            ),
          ),
        ].slice(-50)
      : [...base.pinnedThreads],
    overviewRunning: asBool(input.overviewRunning, base.overviewRunning),
    overviewResults: asBool(input.overviewResults, base.overviewResults),
    overviewRecent: asBool(input.overviewRecent, base.overviewRecent),
    chatHeight:
      typeof input.chatHeight === "number" && Number.isFinite(input.chatHeight)
        ? Math.max(160, Math.min(560, Math.round(input.chatHeight)))
        : base.chatHeight,
  };
}

export function normalizeServerConfig(raw: unknown): OmnitrixServerConfig {
  const def = createDefaultServerConfig("full");
  const obj = asObj(raw);
  const m = asObj(obj.modules);

  const fw = asObj(m.flyingWatch);
  const nh = asObj(m.notchHud);
  const qc = asObj(m.quickChat);
  const od = asObj(m.openDesignStudio);
  const bs = asObj(m.brainstorm);
  const pe = asObj(m.promptEnhancer);
  const ps = asObj(m.previewStudio);
  const im = asObj(m.inlineMediaAndReasoning);
  const pr = asObj(m.projectsRail);
  const ae = asObj(m.artifactsExplorer);
  const pu = asObj(m.pooledUsage);
  const mp = asObj(m.enhancedModelPicker);

  const presetRaw = obj.preset;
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
      flyingWatch: {
        enabled: asBool(fw.enabled, def.modules.flyingWatch.enabled),
      },
      notchHud: {
        enabled: asBool(nh.enabled, def.modules.notchHud.enabled),
        hideInFullscreen: asBool(nh.hideInFullscreen, def.modules.notchHud.hideInFullscreen),
        screenShareStealth: asBool(
          nh.screenShareStealth,
          def.modules.notchHud.screenShareStealth,
        ),
      },
      quickChat: {
        enabled: asBool(qc.enabled, def.modules.quickChat.enabled),
        hotkey: asString(qc.hotkey, def.modules.quickChat.hotkey),
        screenShareStealth: asBool(
          qc.screenShareStealth,
          def.modules.quickChat.screenShareStealth,
        ),
      },
      openDesignStudio: {
        enabled: asBool(od.enabled, def.modules.openDesignStudio.enabled),
        autoStartHeadlessDaemon: asBool(
          od.autoStartHeadlessDaemon,
          def.modules.openDesignStudio.autoStartHeadlessDaemon,
        ),
      },
      brainstorm: {
        enabled: asBool(bs.enabled, def.modules.brainstorm.enabled),
      },
      appTester: {
        enabled: asBool(asObj(m.appTester).enabled, def.modules.appTester.enabled),
        desktopLiveView: asBool(
          asObj(m.appTester).desktopLiveView,
          def.modules.appTester.desktopLiveView,
        ),
      },
      promptEnhancer: {
        enabled: asBool(pe.enabled, def.modules.promptEnhancer.enabled),
      },
      previewStudio: {
        enabled: asBool(ps.enabled, def.modules.previewStudio.enabled),
        autoApplyLiveCode: asBool(
          ps.autoApplyLiveCode,
          def.modules.previewStudio.autoApplyLiveCode,
        ),
      },
      inlineMediaAndReasoning: {
        enabled: asBool(im.enabled, def.modules.inlineMediaAndReasoning.enabled),
      },
      projectsRail: {
        enabled: asBool(pr.enabled, def.modules.projectsRail.enabled),
        collapsibleIconRail: asBool(
          pr.collapsibleIconRail,
          def.modules.projectsRail.collapsibleIconRail,
        ),
        smartIconGenerator: asBool(
          pr.smartIconGenerator,
          def.modules.projectsRail.smartIconGenerator,
        ),
      },
      artifactsExplorer: {
        enabled: asBool(ae.enabled, def.modules.artifactsExplorer.enabled),
      },
      pooledUsage: {
        enabled: asBool(pu.enabled, def.modules.pooledUsage.enabled),
      },
      enhancedModelPicker: {
        enabled: asBool(mp.enabled, def.modules.enhancedModelPicker.enabled),
        showCreditTiers: asBool(
          mp.showCreditTiers,
          def.modules.enhancedModelPicker.showCreditTiers,
        ),
      },
      omnitrixControlCenter: {
        // Control center is always enabled so users can always recover/manage toggles
        enabled: true,
      },
    },
    ...(obj.dial && typeof obj.dial === "object"
      ? { dial: normalizeDialPrefs(obj.dial) }
      : {}),
    ...(obj.notch && typeof obj.notch === "object"
      ? { notch: normalizeNotchPrefs(obj.notch) }
      : {}),
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt.length > 0
        ? obj.updatedAt
        : def.updatedAt,
  };
}

export function normalizeDeviceConfig(
  raw: unknown,
  platform: "darwin" | "win32" | "linux" = "darwin",
): OmnitrixDeviceConfig {
  const def = createDefaultDeviceConfig(platform);
  const obj = asObj(raw);
  const m = asObj(obj.modules);
  const nh = asObj(m.notchHud);
  const fc = asObj(m.floatingChat);
  const tc = asObj(m.trayCommandDeck);
  const jr = asObj(m.jetrayRaycast);
  const rp = asObj(obj.repackager);
  const sv = asObj(obj.servers);

  const displayTarget: NotchDisplayTarget =
    nh.displayTarget === "notch-or-primary" ||
    nh.displayTarget === "cursor-display" ||
    nh.displayTarget === "primary"
      ? nh.displayTarget
      : def.modules.notchHud.displayTarget;

  const extraServers: RemoteServerEntry[] = Array.isArray(sv.extraServers)
    ? sv.extraServers
        .map((entry) => asObj(entry))
        .filter(
          (e) =>
            typeof e.id === "string" &&
            typeof e.origin === "string" &&
            typeof e.credentialKey === "string",
        )
        .map((e) => ({
          id: String(e.id),
          label: typeof e.label === "string" ? e.label : String(e.origin),
          origin: String(e.origin).replace(/\/$/, ""),
          credentialKey: String(e.credentialKey),
        }))
    : [];

  return {
    schemaVersion: 1,
    modules: {
      notchHud: {
        enabled: asBool(nh.enabled, def.modules.notchHud.enabled),
        displayTarget,
        hoverDwellMs: asNum(nh.hoverDwellMs, def.modules.notchHud.hoverDwellMs, 0, 1000),
        hideInScreenShare: asBool(
          nh.hideInScreenShare,
          def.modules.notchHud.hideInScreenShare,
        ),
        hideInFullscreenGames: asBool(
          nh.hideInFullscreenGames,
          def.modules.notchHud.hideInFullscreenGames,
        ),
        soundCues: asBool(nh.soundCues, def.modules.notchHud.soundCues),
        showIdleWhisperBarOnWindows: asBool(
          nh.showIdleWhisperBarOnWindows,
          def.modules.notchHud.showIdleWhisperBarOnWindows,
        ),
      },
      floatingChat: {
        enabled: asBool(fc.enabled, def.modules.floatingChat.enabled),
        hotkey:
          typeof fc.hotkey === "string" && fc.hotkey.trim().length > 0
            ? fc.hotkey.trim()
            : def.modules.floatingChat.hotkey,
        pinOnTop: asBool(fc.pinOnTop, def.modules.floatingChat.pinOnTop),
        autoAttachClipboardScreenshot: asBool(
          fc.autoAttachClipboardScreenshot,
          def.modules.floatingChat.autoAttachClipboardScreenshot,
        ),
        compactSidebar: asBool(
          fc.compactSidebar,
          def.modules.floatingChat.compactSidebar,
        ),
      },
      trayCommandDeck: {
        enabled: asBool(tc.enabled, def.modules.trayCommandDeck.enabled),
        showMenuBarCount: asBool(
          tc.showMenuBarCount,
          def.modules.trayCommandDeck.showMenuBarCount,
        ),
        launchAtLogin: asBool(
          tc.launchAtLogin,
          def.modules.trayCommandDeck.launchAtLogin,
        ),
      },
      jetrayRaycast: {
        enabled: asBool(jr.enabled, def.modules.jetrayRaycast.enabled),
        protocolScheme: "t3omnitrix",
      },
    },
    repackager: {
      mode: rp.mode === "dev-source" ? "dev-source" : "fast-mod-pack",
      customSourceRepoPath:
        typeof rp.customSourceRepoPath === "string" && rp.customSourceRepoPath.trim()
          ? rp.customSourceRepoPath.trim()
          : null,
      autoCheckUpstream: asBool(rp.autoCheckUpstream, true),
      githubReleaseRepo:
        typeof rp.githubReleaseRepo === "string" && rp.githubReleaseRepo.trim()
          ? rp.githubReleaseRepo.trim()
          : def.repackager.githubReleaseRepo,
    },
    servers: {
      localOriginOverride:
        typeof sv.localOriginOverride === "string" && sv.localOriginOverride.trim()
          ? sv.localOriginOverride.trim().replace(/\/$/, "")
          : null,
      extraServers,
    },
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt.length > 0
        ? obj.updatedAt
        : def.updatedAt,
  };
}

export type PartialServerConfigPatch = {
  preset?: OmnitrixPresetId;
  modules?: {
    [K in keyof OmnitrixServerModules]?: Partial<OmnitrixServerModules[K]>;
  };
  dial?: Partial<OmnitrixServerDialPrefs>;
  notch?: Partial<OmnitrixServerNotchPrefs>;
};

export function applyServerConfigPatch(
  current: OmnitrixServerConfig,
  patch: PartialServerConfigPatch,
): OmnitrixServerConfig {
  const nextDial = patch.dial
    ? normalizeDialPrefs(patch.dial, current.dial ?? DEFAULT_OMNITRIX_SERVER_DIAL_PREFS)
    : current.dial;
  const nextNotch = patch.notch
    ? normalizeNotchPrefs(patch.notch, current.notch ?? DEFAULT_OMNITRIX_SERVER_NOTCH_PREFS)
    : current.notch;

  if (patch.preset && patch.preset !== "custom" && !patch.modules && !patch.dial && !patch.notch) {
    return {
      ...createDefaultServerConfig(patch.preset),
      ...(current.dial ? { dial: current.dial } : {}),
      ...(current.notch ? { notch: current.notch } : {}),
    };
  }
  const mergedModules: OmnitrixServerModules = {
    flyingWatch: {
      ...current.modules.flyingWatch,
      ...(patch.modules?.flyingWatch ?? {}),
    },
    notchHud: {
      ...current.modules.notchHud,
      ...(patch.modules?.notchHud ?? {}),
    },
    quickChat: {
      ...current.modules.quickChat,
      ...(patch.modules?.quickChat ?? {}),
      hotkey: asString(patch.modules?.quickChat?.hotkey, current.modules.quickChat.hotkey),
    },
    openDesignStudio: {
      ...current.modules.openDesignStudio,
      ...(patch.modules?.openDesignStudio ?? {}),
    },
    brainstorm: {
      ...current.modules.brainstorm,
      ...(patch.modules?.brainstorm ?? {}),
    },
    appTester: {
      ...current.modules.appTester,
      ...(patch.modules?.appTester ?? {}),
    },
    promptEnhancer: {
      ...current.modules.promptEnhancer,
      ...(patch.modules?.promptEnhancer ?? {}),
    },
    previewStudio: {
      ...current.modules.previewStudio,
      ...(patch.modules?.previewStudio ?? {}),
    },
    inlineMediaAndReasoning: {
      ...current.modules.inlineMediaAndReasoning,
      ...(patch.modules?.inlineMediaAndReasoning ?? {}),
    },
    projectsRail: {
      ...current.modules.projectsRail,
      ...(patch.modules?.projectsRail ?? {}),
    },
    artifactsExplorer: {
      ...current.modules.artifactsExplorer,
      ...(patch.modules?.artifactsExplorer ?? {}),
    },
    pooledUsage: {
      ...current.modules.pooledUsage,
      ...(patch.modules?.pooledUsage ?? {}),
    },
    enhancedModelPicker: {
      ...current.modules.enhancedModelPicker,
      ...(patch.modules?.enhancedModelPicker ?? {}),
    },
    omnitrixControlCenter: { enabled: true },
  };
  return {
    schemaVersion: 1,
    preset: patch.preset ?? (patch.modules ? "custom" : current.preset),
    modules: mergedModules,
    ...(nextDial ? { dial: nextDial } : {}),
    ...(nextNotch ? { notch: nextNotch } : {}),
    updatedAt: new Date().toISOString(),
  };
}
