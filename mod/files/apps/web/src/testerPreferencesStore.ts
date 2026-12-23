import {
  createDefaultTesterSetup,
  type ModelSelection,
  type TesterSetup,
} from "@t3tools/contracts";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/** The answers a person can give. One they haven't given follows what Tester finds. */
export type TesterAnswer = "app" | "screen" | "goal" | "checks" | "tester" | "model";

export type TesterSetupPatch = { [K in keyof TesterSetup]?: TesterSetup[K] | undefined };

export interface TesterProjectPreferences {
  readonly setup: TesterSetup;
  readonly chosen: ReadonlyArray<TesterAnswer>;
  /** The setup questions the person has been through so far, in any order. */
  readonly settled: ReadonlyArray<string>;
  /** Whether every question was answered once, so a visit can open on the summary. */
  readonly setupDone: boolean;
  readonly showOverlays: boolean;
  readonly diagnosticsOpen: boolean;
  readonly stageRatio: number;
}

interface TesterPreferencesState {
  readonly byProject: Readonly<Record<string, TesterProjectPreferences>>;
  /** The model to start with in a project that has none yet, by environment. */
  readonly defaultModels: Readonly<Record<string, ModelSelection>>;
  /** Other answers a project with none yet starts with, by environment. Set in Settings. */
  readonly newProjectSetups: Readonly<Record<string, TesterSetupPatch>>;
  /** Saves answers. `chosen` names the ones the person gave, as opposed to ones filled in. */
  readonly answer: (
    projectKey: string,
    patch: TesterSetupPatch,
    chosen?: ReadonlyArray<TesterAnswer>,
  ) => void;
  readonly replaceSetup: (
    projectKey: string,
    setup: TesterSetup,
    options: { readonly chosen?: ReadonlyArray<TesterAnswer>; readonly setupDone: boolean },
  ) => void;
  readonly update: (
    projectKey: string,
    patch: Partial<Omit<TesterProjectPreferences, "setup" | "chosen">>,
  ) => void;
  readonly reset: (projectKey: string) => void;
  readonly setDefaultModel: (environmentId: string, selection: ModelSelection | null) => void;
  /** An `undefined` value in the patch goes back to the built-in start. */
  readonly setNewProjectSetup: (environmentId: string, patch: TesterSetupPatch) => void;
}

export const ALL_TESTER_ANSWERS: ReadonlyArray<TesterAnswer> = [
  "app",
  "screen",
  "goal",
  "checks",
  "tester",
  "model",
];

const DEFAULT_PREFERENCES: TesterProjectPreferences = {
  setup: createDefaultTesterSetup(""),
  chosen: [],
  settled: [],
  setupDone: false,
  showOverlays: true,
  diagnosticsOpen: false,
  stageRatio: 0.62,
};

export function testerProjectKey(environmentId: string, projectId: string): string {
  return `${environmentId}:${projectId}`;
}

/** Applies a patch; an `undefined` value removes that answer. */
export function patchTesterSetup(setup: TesterSetup, patch: TesterSetupPatch): TesterSetup {
  const next: Record<string, unknown> = { ...setup, ...patch };
  for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
  return next as unknown as TesterSetup;
}

/**
 * A project's answers. Older versions kept one set per environment, so a project without its own
 * starts from that one, then from what Settings says new projects start with.
 */
export function resolveTesterPreferences(
  byProject: Readonly<Record<string, TesterProjectPreferences>>,
  projectKey: string,
  newProjectSetups: Readonly<Record<string, TesterSetupPatch>> = {},
): TesterProjectPreferences {
  const environmentId = projectKey.split(":")[0] ?? "";
  const stored = byProject[projectKey] ?? byProject[environmentId];
  if (!stored) {
    const start = newProjectSetups[environmentId];
    return start
      ? { ...DEFAULT_PREFERENCES, setup: patchTesterSetup(DEFAULT_PREFERENCES.setup, start) }
      : DEFAULT_PREFERENCES;
  }
  return {
    ...DEFAULT_PREFERENCES,
    ...stored,
    setup: { ...DEFAULT_PREFERENCES.setup, ...stored.setup },
  };
}

/** Version 2 counted fixing toward a fixed three-minute limit nobody could change. */
export function migrateTesterPreferences(persisted: unknown): Partial<TesterPreferencesState> {
  const old = (persisted as { byProject?: Record<string, { setup?: TesterSetup }> } | null)
    ?.byProject;
  if (!old) return { byProject: {}, defaultModels: {} };
  return {
    defaultModels: {},
    byProject: Object.fromEntries(
      Object.entries(old).map(([key, value]) => {
        const {
          promoteFixedToTests: _,
          timeoutMs,
          ...setup
        } = {
          ...DEFAULT_PREFERENCES.setup,
          ...value.setup,
        };
        return [
          key,
          {
            ...DEFAULT_PREFERENCES,
            setup: {
              ...setup,
              promoteFixedToTests: DEFAULT_PREFERENCES.setup.promoteFixedToTests,
              timeoutMs: timeoutMs === 180_000 ? DEFAULT_PREFERENCES.setup.timeoutMs : timeoutMs,
            },
          },
        ];
      }),
    ),
  };
}

export const useTesterPreferencesStore = create<TesterPreferencesState>()(
  persist(
    (set, get) => {
      const change = (
        projectKey: string,
        update: (current: TesterProjectPreferences) => TesterProjectPreferences,
      ) =>
        set((state) => ({
          byProject: {
            ...state.byProject,
            [projectKey]: update(
              resolveTesterPreferences(state.byProject, projectKey, state.newProjectSetups),
            ),
          },
        }));
      return {
        byProject: {},
        defaultModels: {},
        newProjectSetups: {},
        answer(projectKey, patch, chosen = []) {
          change(projectKey, (current) => ({
            ...current,
            setup: patchTesterSetup(current.setup, patch),
            chosen: [...new Set([...current.chosen, ...chosen])],
          }));
        },
        replaceSetup(projectKey, setup, options) {
          change(projectKey, (current) => ({
            ...current,
            setup,
            chosen: options.chosen ?? current.chosen,
            setupDone: options.setupDone,
          }));
        },
        update(projectKey, patch) {
          change(projectKey, (current) => ({
            ...current,
            ...patch,
            stageRatio: Math.min(0.76, Math.max(0.38, patch.stageRatio ?? current.stageRatio)),
          }));
        },
        reset(projectKey) {
          const start = get().newProjectSetups[projectKey.split(":")[0] ?? ""] ?? {};
          change(projectKey, (current) => ({
            ...current,
            setup: patchTesterSetup(DEFAULT_PREFERENCES.setup, start),
            chosen: [],
            settled: [],
            setupDone: false,
          }));
        },
        setDefaultModel(environmentId, selection) {
          set((state) => {
            const { [environmentId]: _, ...rest } = state.defaultModels;
            return { defaultModels: selection ? { ...rest, [environmentId]: selection } : rest };
          });
        },
        setNewProjectSetup(environmentId, patch) {
          set((state) => {
            const next: Record<string, unknown> = {
              ...state.newProjectSetups[environmentId],
              ...patch,
            };
            for (const [key, value] of Object.entries(patch)) {
              if (value === undefined) delete next[key];
            }
            return {
              newProjectSetups: {
                ...state.newProjectSetups,
                [environmentId]: next as TesterSetupPatch,
              },
            };
          });
        },
      };
    },
    {
      name: "t3.omnitrix.testerPreferences.v2",
      version: 3,
      migrate: (persisted) => migrateTesterPreferences(persisted) as TesterPreferencesState,
    },
  ),
);
