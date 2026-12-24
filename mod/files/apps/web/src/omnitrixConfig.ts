import { DEFAULT_STAY_AWAKE_PREFS, type StayAwakePrefs } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import {
  readOmnitrixDialPrefs,
  setOmnitrixDialPrefsSnapshot,
  type OmnitrixDialPreferences,
} from "./components/omnitrix/omnitrixDialPreferences";
import {
  readOmnitrixNotchPrefs,
  setOmnitrixNotchPrefsSnapshot,
  type OmnitrixNotchPreferences,
} from "./components/omnitrix/notchPreferences";
import {
  readEnhancePromptSettings,
  setEnhancePromptSettingsSnapshot,
  type EnhancePromptSettings,
} from "./enhancePromptSettings";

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
  readonly brainstorm: { readonly enabled: boolean };
  readonly desktopControl: {
    readonly enabled: boolean;
    readonly ownScreen: boolean;
    readonly replaceProviderTools: boolean;
  };
  readonly stayAwake: StayAwakePrefs;
  readonly appTester: {
    readonly enabled: boolean;
    readonly desktopLiveView: boolean;
    /** Whether a thread's agent may start a test. */
    readonly agentTests: boolean;
    /** How long the pictures a test saves are kept. */
    readonly keepRecordings: "all" | "month" | "week";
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

export interface OmnitrixServerConfig {
  readonly schemaVersion: 1;
  readonly preset: OmnitrixPresetId;
  readonly modules: OmnitrixServerModules;
  readonly dial?: OmnitrixDialPreferences | undefined;
  readonly notch?: OmnitrixNotchPreferences | undefined;
  readonly promptEnhancer?: EnhancePromptSettings | undefined;
  readonly updatedAt: string;
}

export type OmnitrixServerConfigPatch = {
  readonly preset?: OmnitrixPresetId;
  readonly modules?: {
    readonly [K in keyof OmnitrixServerModules]?: Partial<OmnitrixServerModules[K]>;
  };
  readonly dial?: Partial<OmnitrixDialPreferences>;
  readonly notch?: Partial<OmnitrixNotchPreferences>;
  readonly promptEnhancer?: Partial<EnhancePromptSettings>;
};

const STORAGE_KEY = "t3.omnitrixServerConfig.v1";

export function createDefaultOmnitrixConfig(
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
      brainstorm: { enabled: power },
      desktopControl: { enabled: false, ownScreen: true, replaceProviderTools: true },
      appTester: {
        enabled: power,
        desktopLiveView: power,
        agentTests: true,
        keepRecordings: "all",
      },
      stayAwake: DEFAULT_STAY_AWAKE_PREFS,
      promptEnhancer: { enabled: mod },
      previewStudio: { enabled: mod, autoApplyLiveCode: false },
      inlineMediaAndReasoning: { enabled: mod },
      projectsRail: { enabled: mod, collapsibleIconRail: mod, smartIconGenerator: mod },
      artifactsExplorer: { enabled: mod },
      pooledUsage: { enabled: power },
      enhancedModelPicker: { enabled: mod, showCreditTiers: mod },
      omnitrixControlCenter: { enabled: true },
    },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const DEFAULT_SNAPSHOT = createDefaultOmnitrixConfig("full");
const listeners = new Set<() => void>();
let cachedSnapshot: OmnitrixServerConfig | null = null;

/** A saved or older config may lack any of these: control stays off, the rest default on. */
const readDesktopControl = (
  saved: Partial<OmnitrixServerModules["desktopControl"]> | undefined,
): OmnitrixServerModules["desktopControl"] => ({
  enabled: saved?.enabled === true,
  ownScreen: saved?.ownScreen !== false,
  replaceProviderTools: saved?.replaceProviderTools !== false,
});

function readFromStorage(): OmnitrixServerConfig {
  if (typeof window === "undefined") return DEFAULT_SNAPSHOT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SNAPSHOT;
    const parsed = JSON.parse(raw) as Partial<OmnitrixServerConfig>;
    if (!parsed || typeof parsed !== "object" || !parsed.modules) return DEFAULT_SNAPSHOT;
    return {
      schemaVersion: 1,
      preset: parsed.preset ?? "custom",
      modules: {
        flyingWatch: {
          ...DEFAULT_SNAPSHOT.modules.flyingWatch,
          ...(parsed.modules.flyingWatch ?? {}),
        },
        notchHud: {
          ...DEFAULT_SNAPSHOT.modules.notchHud,
          ...(parsed.modules.notchHud ?? {}),
        },
        quickChat: {
          ...DEFAULT_SNAPSHOT.modules.quickChat,
          ...(parsed.modules.quickChat ?? {}),
        },
        openDesignStudio: {
          ...DEFAULT_SNAPSHOT.modules.openDesignStudio,
          ...(parsed.modules.openDesignStudio ?? {}),
        },
        brainstorm: {
          ...DEFAULT_SNAPSHOT.modules.brainstorm,
          ...(parsed.modules.brainstorm ?? {}),
        },
        desktopControl: readDesktopControl(parsed.modules.desktopControl),
        stayAwake: {
          ...DEFAULT_SNAPSHOT.modules.stayAwake,
          ...parsed.modules.stayAwake,
        },
        appTester: {
          ...DEFAULT_SNAPSHOT.modules.appTester,
          enabled: parsed.modules.appTester?.enabled ?? parsed.preset === "full",
          desktopLiveView: parsed.modules.appTester?.desktopLiveView ?? parsed.preset === "full",
        },
        promptEnhancer: {
          ...DEFAULT_SNAPSHOT.modules.promptEnhancer,
          ...(parsed.modules.promptEnhancer ?? {}),
        },
        previewStudio: {
          ...DEFAULT_SNAPSHOT.modules.previewStudio,
          ...(parsed.modules.previewStudio ?? {}),
        },
        inlineMediaAndReasoning: {
          ...DEFAULT_SNAPSHOT.modules.inlineMediaAndReasoning,
          ...(parsed.modules.inlineMediaAndReasoning ?? {}),
        },
        projectsRail: {
          ...DEFAULT_SNAPSHOT.modules.projectsRail,
          ...(parsed.modules.projectsRail ?? {}),
        },
        artifactsExplorer: {
          ...DEFAULT_SNAPSHOT.modules.artifactsExplorer,
          ...(parsed.modules.artifactsExplorer ?? {}),
        },
        pooledUsage: {
          ...DEFAULT_SNAPSHOT.modules.pooledUsage,
          ...(parsed.modules.pooledUsage ?? {}),
        },
        enhancedModelPicker: {
          ...DEFAULT_SNAPSHOT.modules.enhancedModelPicker,
          ...(parsed.modules.enhancedModelPicker ?? {}),
        },
        omnitrixControlCenter: { enabled: true },
      },
      updatedAt: parsed.updatedAt ?? DEFAULT_SNAPSHOT.updatedAt,
    };
  } catch {
    return DEFAULT_SNAPSHOT;
  }
}

export function readOmnitrixConfig(): OmnitrixServerConfig {
  cachedSnapshot ??= readFromStorage();
  return cachedSnapshot;
}

export function setOmnitrixConfigSnapshot(next: OmnitrixServerConfig): void {
  const normalized: OmnitrixServerConfig = {
    ...next,
    modules: {
      ...DEFAULT_SNAPSHOT.modules,
      ...next.modules,
      brainstorm: {
        ...DEFAULT_SNAPSHOT.modules.brainstorm,
        ...(next.modules.brainstorm ?? {}),
      },
      desktopControl: readDesktopControl(next.modules.desktopControl),
      stayAwake: {
        ...DEFAULT_SNAPSHOT.modules.stayAwake,
        ...next.modules.stayAwake,
      },
      omnitrixControlCenter: { enabled: true },
    },
  };
  cachedSnapshot = normalized;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage quota errors
    }
  }
  for (const listener of listeners) listener();
}

const migratedEnvironments = new Set<string>();

/**
 * Hydrates the unified Omnitrix config (modules + dial + notch) from the server file.
 * If an older server config file has no `dial` or `notch` block yet, promotes localStorage
 * preferences into the server config once so every client and desktop boot shares one source.
 */
export function hydrateOmnitrixFromServerConfig(
  environmentId: string,
  serverConfig: OmnitrixServerConfig,
  migrateToServer?: (patch: OmnitrixServerConfigPatch) => void,
): void {
  setOmnitrixConfigSnapshot(serverConfig);
  const missingDial = !serverConfig.dial;
  const missingNotch = !serverConfig.notch;
  const missingPromptEnhancer = !serverConfig.promptEnhancer;
  if (serverConfig.dial) setOmnitrixDialPrefsSnapshot(serverConfig.dial);
  if (serverConfig.notch) setOmnitrixNotchPrefsSnapshot(serverConfig.notch);
  if (serverConfig.promptEnhancer) setEnhancePromptSettingsSnapshot(serverConfig.promptEnhancer);
  if (
    (missingDial || missingNotch || missingPromptEnhancer) &&
    migrateToServer &&
    !migratedEnvironments.has(environmentId)
  ) {
    migratedEnvironments.add(environmentId);
    const localEnhancer = readEnhancePromptSettings();
    migrateToServer({
      ...(missingDial ? { dial: readOmnitrixDialPrefs() } : {}),
      ...(missingNotch ? { notch: readOmnitrixNotchPrefs() } : {}),
      ...(missingPromptEnhancer
        ? {
            promptEnhancer: {
              ...localEnhancer,
              presets: localEnhancer.presets.map((p) => ({
                id: p.id,
                name: p.name,
                creativity: p.creativity,
                style: p.style,
                instructions: p.instructions,
              })),
            },
          }
        : {}),
    });
  }
}

export function applyLocalOmnitrixPatch(patch: OmnitrixServerConfigPatch): OmnitrixServerConfig {
  const current = readOmnitrixConfig();
  const next: OmnitrixServerConfig =
    patch.preset && patch.preset !== "custom" && !patch.modules
      ? {
          ...createDefaultOmnitrixConfig(patch.preset),
          // Presets never change how the Mac sleeps.
          modules: {
            ...createDefaultOmnitrixConfig(patch.preset).modules,
            stayAwake: current.modules.stayAwake,
          },
        }
      : {
          schemaVersion: 1,
          preset: patch.preset ?? "custom",
          modules: {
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
            },
            openDesignStudio: {
              ...current.modules.openDesignStudio,
              ...(patch.modules?.openDesignStudio ?? {}),
            },
            brainstorm: {
              ...current.modules.brainstorm,
              ...(patch.modules?.brainstorm ?? {}),
            },
            desktopControl: {
              ...current.modules.desktopControl,
              ...patch.modules?.desktopControl,
            },
            stayAwake: { ...current.modules.stayAwake, ...patch.modules?.stayAwake },
            appTester: { ...current.modules.appTester, ...(patch.modules?.appTester ?? {}) },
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
          },
          updatedAt: new Date().toISOString(),
        };
  setOmnitrixConfigSnapshot(next);
  return next;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOmnitrixConfig(): OmnitrixServerConfig {
  return useSyncExternalStore(subscribe, readOmnitrixConfig, () => DEFAULT_SNAPSHOT);
}
