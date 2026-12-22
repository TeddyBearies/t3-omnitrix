import { createDefaultTesterSetup, type TesterSetup } from "@t3tools/contracts";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface TesterProjectPreferences {
  readonly setup: TesterSetup;
  readonly showOverlays: boolean;
  readonly diagnosticsOpen: boolean;
  readonly stageRatio: number;
  readonly activeRailTab: "steps" | "tickets";
}

interface TesterPreferencesState {
  readonly byProject: Readonly<Record<string, TesterProjectPreferences>>;
  readonly getForProject: (projectKey: string, defaultUrl?: string) => TesterProjectPreferences;
  readonly patchSetup: (projectKey: string, patch: Partial<TesterSetup>, defaultUrl?: string) => void;
  readonly replaceSetup: (projectKey: string, setup: TesterSetup) => void;
  readonly setShowOverlays: (projectKey: string, value: boolean) => void;
  readonly setDiagnosticsOpen: (projectKey: string, value: boolean) => void;
  readonly setStageRatio: (projectKey: string, ratio: number) => void;
  readonly setActiveRailTab: (projectKey: string, tab: "steps" | "tickets") => void;
}

function defaultPrefs(defaultUrl?: string): TesterProjectPreferences {
  return {
    setup: createDefaultTesterSetup(defaultUrl ?? "http://localhost:3000"),
    showOverlays: true,
    diagnosticsOpen: false,
    stageRatio: 0.6,
    activeRailTab: "steps",
  };
}

export function resolveTesterPreferences(
  stored: TesterProjectPreferences | undefined,
  defaultUrl?: string,
): TesterProjectPreferences {
  if (!stored) return defaultPrefs(defaultUrl);
  return {
    ...defaultPrefs(defaultUrl),
    ...stored,
    setup: {
      ...createDefaultTesterSetup(defaultUrl),
      ...stored.setup,
    },
  };
}

export const useTesterPreferencesStore = create<TesterPreferencesState>()(
  persist(
    (set, get) => ({
      byProject: {},

      getForProject(projectKey, defaultUrl) {
        return resolveTesterPreferences(get().byProject[projectKey], defaultUrl);
      },

      patchSetup(projectKey, patch, defaultUrl) {
        set((state) => {
          const current = state.byProject[projectKey] ?? defaultPrefs(defaultUrl);
          return {
            byProject: {
              ...state.byProject,
              [projectKey]: {
                ...current,
                setup: {
                  ...createDefaultTesterSetup(defaultUrl),
                  ...current.setup,
                  ...patch,
                },
              },
            },
          };
        });
      },

      replaceSetup(projectKey, setup) {
        set((state) => {
          const current = state.byProject[projectKey] ?? defaultPrefs(setup.url);
          return {
            byProject: {
              ...state.byProject,
              [projectKey]: {
                ...current,
                setup,
              },
            },
          };
        });
      },

      setShowOverlays(projectKey, value) {
        set((state) => {
          const current = state.byProject[projectKey] ?? defaultPrefs();
          return {
            byProject: {
              ...state.byProject,
              [projectKey]: { ...current, showOverlays: value },
            },
          };
        });
      },

      setDiagnosticsOpen(projectKey, value) {
        set((state) => {
          const current = state.byProject[projectKey] ?? defaultPrefs();
          return {
            byProject: {
              ...state.byProject,
              [projectKey]: { ...current, diagnosticsOpen: value },
            },
          };
        });
      },

      setStageRatio(projectKey, ratio) {
        const clamped = Math.min(0.76, Math.max(0.38, ratio));
        set((state) => {
          const current = state.byProject[projectKey] ?? defaultPrefs();
          return {
            byProject: {
              ...state.byProject,
              [projectKey]: { ...current, stageRatio: clamped },
            },
          };
        });
      },

      setActiveRailTab(projectKey, tab) {
        set((state) => {
          const current = state.byProject[projectKey] ?? defaultPrefs();
          return {
            byProject: {
              ...state.byProject,
              [projectKey]: { ...current, activeRailTab: tab },
            },
          };
        });
      },
    }),
    {
      name: "t3.omnitrix.testerPreferences.v2",
      version: 2,
    },
  ),
);
