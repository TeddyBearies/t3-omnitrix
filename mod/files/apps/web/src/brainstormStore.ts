import { DEFAULT_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const DEFAULT_BRAINSTORM_URL = "https://www.magicpath.ai";
export const BRAINSTORM_DEDICATED_PROFILE_ID = "brainstorm:magicpath";
export const MAX_LIVE_BRAINSTORM_WEBVIEWS = 3;

export type BrainstormSessionMode = "dedicated" | "shared";
export type BrainstormTrayTab = "artifacts" | "clips";

export type BrainstormPendingAction =
  | {
      readonly kind: "drop-artifact";
      readonly environmentId: string;
      readonly workspaceRoot: string;
      readonly relativePath: string;
      readonly name: string;
      readonly isImage: boolean;
    }
  | {
      readonly kind: "drop-clip";
      readonly clipId: string;
    };

export interface BrainstormBoardEntry {
  readonly projectKey: string;
  readonly url: string;
  readonly lastVisitedAt: number;
}

export function normalizeBrainstormUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_BRAINSTORM_URL;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function resolveBrainstormProfileId(mode: BrainstormSessionMode): string {
  return mode === "shared" ? DEFAULT_BROWSER_PROFILE_ID : BRAINSTORM_DEDICATED_PROFILE_ID;
}

export function brainstormRuntimeTabId(projectKey: string): string {
  return `brainstorm:${projectKey}`;
}

/**
 * Evicts the least-recently-used non-protected board when live mounted webviews exceed the cap.
 * Saved URLs stay in `urlByProjectKey` so evicted boards reload cleanly on revisit.
 */
export function touchLiveBoardIds(
  current: ReadonlyArray<string>,
  projectKey: string,
  protectedKeys: ReadonlySet<string> = new Set(),
  cap: number = MAX_LIVE_BRAINSTORM_WEBVIEWS,
): string[] {
  const next = [...current.filter((id) => id !== projectKey), projectKey];
  while (next.length > cap) {
    const evictIndex = next.findIndex((id) => id !== projectKey && !protectedKeys.has(id));
    if (evictIndex === -1) break;
    next.splice(evictIndex, 1);
  }
  return next;
}

interface BrainstormStoreState {
  readonly sessionMode: BrainstormSessionMode;
  readonly urlByProjectKey: Readonly<Record<string, string>>;
  readonly liveProjectKeys: ReadonlyArray<string>;
  readonly trayOpen: boolean;
  readonly trayTab: BrainstormTrayTab;
  readonly pendingAction: BrainstormPendingAction | null;
  readonly setSessionMode: (mode: BrainstormSessionMode) => void;
  readonly setProjectUrl: (projectKey: string, url: string) => void;
  readonly markBoardActive: (
    projectKey: string,
    protectedKeys?: ReadonlySet<string>,
  ) => void;
  readonly closeBoard: (projectKey: string) => void;
  readonly clearAllLiveBoards: () => void;
  readonly setTrayOpen: (open: boolean) => void;
  readonly setTrayTab: (tab: BrainstormTrayTab) => void;
  readonly setPendingAction: (action: BrainstormPendingAction | null) => void;
  readonly consumePendingAction: () => BrainstormPendingAction | null;
}

const BRAINSTORM_STORAGE_KEY = "t3code:omnitrix-brainstorm:v1";

export const useBrainstormStore = create<BrainstormStoreState>()(
  persist(
    (set, get) => ({
      sessionMode: "dedicated",
      urlByProjectKey: {},
      liveProjectKeys: [],
      trayOpen: false,
      trayTab: "artifacts",
      pendingAction: null,
      setSessionMode: (sessionMode) => set({ sessionMode, liveProjectKeys: [] }),
      setProjectUrl: (projectKey, url) => {
        const normalized = normalizeBrainstormUrl(url);
        if (!normalized) return;
        set((state) => ({
          urlByProjectKey: { ...state.urlByProjectKey, [projectKey]: normalized },
        }));
      },
      markBoardActive: (projectKey, protectedKeys) =>
        set((state) => ({
          liveProjectKeys: touchLiveBoardIds(state.liveProjectKeys, projectKey, protectedKeys),
        })),
      closeBoard: (projectKey) =>
        set((state) => ({
          liveProjectKeys: state.liveProjectKeys.filter((id) => id !== projectKey),
        })),
      clearAllLiveBoards: () => set({ liveProjectKeys: [] }),
      setTrayOpen: (trayOpen) => set({ trayOpen }),
      setTrayTab: (trayTab) => set({ trayTab }),
      setPendingAction: (pendingAction) => set({ pendingAction }),
      consumePendingAction: () => {
        const current = get().pendingAction;
        if (current) set({ pendingAction: null });
        return current;
      },
    }),
    {
      name: BRAINSTORM_STORAGE_KEY,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        sessionMode: state.sessionMode,
        urlByProjectKey: state.urlByProjectKey,
      }),
    },
  ),
);
