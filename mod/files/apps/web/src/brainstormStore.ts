import {
  DEFAULT_BROWSER_PROFILE_ID,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  ALL_BRAINSTORM_DEDICATED_PROFILE_IDS,
  BRAINSTORM_BOARD_PROVIDERS,
  BRAINSTORM_DEDICATED_PROFILE_ID,
  DEFAULT_BRAINSTORM_URL,
  DEFAULT_MAGICPATH_BOARD_ID,
  deriveBoardTitleFromUrl,
  normalizeBrainstormUrlForKind,
  resolveActiveBoard,
  resolveProjectBoards,
  type BrainstormBoardKind,
  type BrainstormBoardTab,
  type BrainstormProjectBoardsState,
} from "./components/brainstorm/brainstormBoards";
import { parseScopeKey, readScope } from "./components/brainstorm/brainstormScopes";
import { resolveStorage } from "./lib/storage";

export {
  ALL_BRAINSTORM_DEDICATED_PROFILE_IDS,
  BRAINSTORM_BOARD_PROVIDERS,
  BRAINSTORM_DEDICATED_PROFILE_ID,
  DEFAULT_BRAINSTORM_URL,
  DEFAULT_MAGICPATH_BOARD_ID,
  normalizeBrainstormUrlForKind,
  resolveActiveBoard,
  resolveProjectBoards,
  type BrainstormBoardKind,
  type BrainstormBoardTab,
  type BrainstormProjectBoardsState,
};

export const MAX_LIVE_BRAINSTORM_WEBVIEWS = 3;

export type BrainstormSessionMode = "dedicated" | "shared";
export type BrainstormTrayTab = "artifacts" | "clips";

export type BrainstormPendingAction = { readonly threadRef: ScopedThreadRef } & (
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
    }
);

export interface LiveBrainstormBoardSlot {
  readonly runtimeTabId: string;
  readonly projectKey: string;
  readonly boardId: string;
  readonly kind: BrainstormBoardKind;
}

export function normalizeBrainstormUrl(raw: string): string | null {
  return normalizeBrainstormUrlForKind(raw, "magicpath");
}

export function resolveBrainstormProfileId(
  mode: BrainstormSessionMode,
  kind: BrainstormBoardKind = "magicpath",
): string {
  return mode === "shared"
    ? DEFAULT_BROWSER_PROFILE_ID
    : BRAINSTORM_BOARD_PROVIDERS[kind].partitionProfileId;
}

export function brainstormRuntimeTabId(
  projectKey: string,
  boardId: string = DEFAULT_MAGICPATH_BOARD_ID,
): string {
  return boardId === DEFAULT_MAGICPATH_BOARD_ID
    ? `brainstorm:${projectKey}`
    : `brainstorm:${projectKey}:${boardId}`;
}

/**
 * Evicts the least-recently-used non-protected board when live mounted webviews exceed the cap.
 * Saved URLs stay persisted so evicted boards reload cleanly on revisit.
 */
export function touchLiveBoardIds(
  current: ReadonlyArray<string>,
  key: string,
  protectedKeys: ReadonlySet<string> = new Set(),
  cap: number = MAX_LIVE_BRAINSTORM_WEBVIEWS,
): string[] {
  const next = [...current.filter((id) => id !== key), key];
  while (next.length > cap) {
    const evictIndex = next.findIndex((id) => id !== key && !protectedKeys.has(id));
    if (evictIndex === -1) break;
    next.splice(evictIndex, 1);
  }
  return next;
}

export function touchLiveBoardSlots(
  current: ReadonlyArray<LiveBrainstormBoardSlot>,
  slot: LiveBrainstormBoardSlot,
  protectedRuntimeIds: ReadonlySet<string> = new Set(),
  cap: number = MAX_LIVE_BRAINSTORM_WEBVIEWS,
): LiveBrainstormBoardSlot[] {
  const next = [...current.filter((entry) => entry.runtimeTabId !== slot.runtimeTabId), slot];
  while (next.length > cap) {
    const evictIndex = next.findIndex(
      (entry) =>
        entry.runtimeTabId !== slot.runtimeTabId && !protectedRuntimeIds.has(entry.runtimeTabId),
    );
    if (evictIndex === -1) break;
    next.splice(evictIndex, 1);
  }
  return next;
}

let boardSequence = 0;
function makeBoardId(kind: BrainstormBoardKind): string {
  boardSequence += 1;
  return `${kind}-${Date.now().toString(36)}-${boardSequence}`;
}

export interface BrainstormProjectTarget {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

interface BrainstormStoreState {
  /** Projects whose canvases are kept in step with their server this session. */
  readonly watchedProjects: Readonly<Record<string, BrainstormProjectTarget>>;
  readonly loadedProjects: Readonly<Record<string, boolean>>;
  readonly projectThreadByProjectKey: Readonly<Record<string, ThreadId>>;
  /** Chats that are looking at the project canvas instead of their own. */
  readonly viewingProjectByThreadKey: Readonly<Record<string, boolean>>;
  readonly watchProject: (projectKey: string, target: BrainstormProjectTarget) => void;
  readonly applySavedCanvases: (
    projectKey: string,
    canvases: Readonly<Record<string, BrainstormProjectBoardsState | null>>,
    projectThreadId: ThreadId | null,
  ) => void;
  readonly setProjectThread: (projectKey: string, threadId: ThreadId) => void;
  readonly setViewingProject: (threadKey: string, viewing: boolean) => void;
  readonly setAttached: (chatKey: string, attached: boolean, title: string) => void;
  /** Gives a chat its first board of its own. */
  readonly startChatCanvas: (chatKey: string, title: string) => void;
  /** Puts a board on another level, optionally leaving it where it was too. */
  readonly transferBoard: (
    fromKey: string,
    toKey: string,
    boardId: string,
    options: { readonly keep: boolean; readonly title?: string },
  ) => void;
  /** The first-time guide has been on screen, so it now only opens when asked for. */
  readonly guideSeen: boolean;
  readonly markGuideSeen: () => void;
  /** Hand-off notices that were put away. A rewritten hand-off shows again. */
  readonly hiddenHandoffs: ReadonlyArray<string>;
  readonly hideHandoff: (key: string) => void;
  /** Guide steps the user has already done, anywhere. They tick themselves and never lock anything. */
  readonly stepsDone: ReadonlyArray<string>;
  readonly markStep: (id: string) => void;
  /** Which surface of the pop-up opens: MagicPath or the notes board. */
  readonly surface: "board" | "notes";
  readonly setSurface: (surface: "board" | "notes") => void;
  readonly sessionMode: BrainstormSessionMode;
  readonly urlByProjectKey: Readonly<Record<string, string>>;
  readonly boardsByProjectKey: Readonly<Record<string, BrainstormProjectBoardsState>>;
  readonly liveProjectKeys: ReadonlyArray<string>;
  readonly liveBoardSlots: ReadonlyArray<LiveBrainstormBoardSlot>;
  readonly trayOpen: boolean;
  readonly trayTab: BrainstormTrayTab;
  readonly pendingAction: BrainstormPendingAction | null;
  readonly setSessionMode: (mode: BrainstormSessionMode) => void;
  readonly setProjectUrl: (projectKey: string, url: string) => void;
  readonly markBoardActive: (projectKey: string, protectedKeys?: ReadonlySet<string>) => void;
  readonly markBoardSlotActive: (
    slot: LiveBrainstormBoardSlot,
    protectedRuntimeIds?: ReadonlySet<string>,
  ) => void;
  readonly addBoard: (
    projectKey: string,
    input: {
      readonly kind: BrainstormBoardKind;
      readonly title?: string;
      readonly url?: string;
    },
  ) => BrainstormBoardTab;
  readonly selectBoard: (projectKey: string, boardId: string) => void;
  readonly updateBoardUrl: (projectKey: string, boardId: string, url: string) => void;
  readonly renameBoard: (projectKey: string, boardId: string, title: string) => void;
  readonly removeBoard: (projectKey: string, boardId: string) => void;
  readonly closeBoard: (projectKey: string) => void;
  readonly clearAllLiveBoards: () => void;
  readonly setTrayOpen: (open: boolean) => void;
  readonly setTrayTab: (tab: BrainstormTrayTab) => void;
  readonly setPendingAction: (action: BrainstormPendingAction | null) => void;
  readonly consumePendingAction: (threadRef: ScopedThreadRef) => BrainstormPendingAction | null;
}

const BRAINSTORM_STORAGE_KEY = "t3code:omnitrix-brainstorm:v1";

export const useBrainstormStore = create<BrainstormStoreState>()(
  persist(
    (set, get) => ({
      watchedProjects: {},
      loadedProjects: {},
      projectThreadByProjectKey: {},
      viewingProjectByThreadKey: {},
      guideSeen: false,
      markGuideSeen: () => set({ guideSeen: true }),
      hiddenHandoffs: [],
      hideHandoff: (key) =>
        set((state) => ({ hiddenHandoffs: [...state.hiddenHandoffs, key].slice(-50) })),
      stepsDone: [],
      markStep: (id) =>
        set((state) =>
          state.stepsDone.includes(id) ? state : { stepsDone: [...state.stepsDone, id] },
        ),
      surface: "board",
      setSurface: (surface) => set({ surface }),
      watchProject: (projectKey, target) =>
        set((state) =>
          state.watchedProjects[projectKey]
            ? state
            : { watchedProjects: { ...state.watchedProjects, [projectKey]: target } },
        ),
      applySavedCanvases: (projectKey, canvases, projectThreadId) =>
        set((state) => {
          const boards = { ...state.boardsByProjectKey };
          for (const [scopeKey, canvas] of Object.entries(canvases)) {
            if (canvas) boards[scopeKey] = canvas;
            else delete boards[scopeKey];
          }
          const threads = { ...state.projectThreadByProjectKey };
          if (projectThreadId) threads[projectKey] = projectThreadId;
          return {
            boardsByProjectKey: boards,
            projectThreadByProjectKey: threads,
            loadedProjects: { ...state.loadedProjects, [projectKey]: true },
          };
        }),
      setProjectThread: (projectKey, threadId) =>
        set((state) => ({
          projectThreadByProjectKey: { ...state.projectThreadByProjectKey, [projectKey]: threadId },
        })),
      setViewingProject: (threadKey, viewing) =>
        set((state) => ({
          viewingProjectByThreadKey: { ...state.viewingProjectByThreadKey, [threadKey]: viewing },
        })),
      setAttached: (chatKey, attached, title) =>
        set((state) => ({
          boardsByProjectKey: {
            ...state.boardsByProjectKey,
            [chatKey]: {
              ...readScope(state.boardsByProjectKey, state.urlByProjectKey, chatKey),
              attached,
              title: title.slice(0, 200),
            },
          },
        })),
      startChatCanvas: (chatKey, title) => {
        get().addBoard(chatKey, { kind: "magicpath", title: "MagicPath" });
        get().setAttached(chatKey, true, title);
      },
      transferBoard: (fromKey, toKey, boardId, options) =>
        set((state) => {
          const from = readScope(state.boardsByProjectKey, state.urlByProjectKey, fromKey);
          const board = from.boards.find((entry) => entry.id === boardId);
          if (!board || fromKey === toKey) return state;
          // A project canvas nobody has saved yet must not gain the blank default beside it.
          const to =
            state.boardsByProjectKey[toKey] ??
            (state.urlByProjectKey[toKey]
              ? readScope(state.boardsByProjectKey, state.urlByProjectKey, toKey)
              : { boards: [], activeBoardId: "" });
          const same = to.boards.find((entry) => entry.url === board.url);
          const titles = new Set(to.boards.map((entry) => entry.title));
          let title = board.title;
          for (let index = 2; titles.has(title); index += 1) title = `${board.title} ${index}`;
          const added = same ?? { ...board, id: makeBoardId(board.kind), title };
          const next = { ...state.boardsByProjectKey };
          next[toKey] = {
            ...to,
            boards: same ? to.boards : [...to.boards, added],
            activeBoardId: added.id,
            ...(parseScopeKey(toKey).threadId === null || options.title === undefined
              ? {}
              : { attached: to.attached ?? true, title: options.title.slice(0, 200) }),
          };
          const isChat = parseScopeKey(fromKey).threadId !== null;
          // The project always keeps one board; a chat may give up its last.
          if (!options.keep && (isChat || from.boards.length > 1)) {
            const remaining = from.boards.filter((entry) => entry.id !== boardId);
            next[fromKey] = {
              ...from,
              boards: remaining,
              activeBoardId:
                from.activeBoardId === boardId ? (remaining[0]?.id ?? "") : from.activeBoardId,
            };
          }
          return { boardsByProjectKey: next };
        }),
      sessionMode: "dedicated",
      urlByProjectKey: {},
      boardsByProjectKey: {},
      liveProjectKeys: [],
      liveBoardSlots: [],
      trayOpen: false,
      trayTab: "artifacts",
      pendingAction: null,
      setSessionMode: (sessionMode) =>
        set({ sessionMode, liveProjectKeys: [], liveBoardSlots: [] }),
      setProjectUrl: (projectKey, url) => {
        const state = get();
        const projectBoards = readScope(
          state.boardsByProjectKey,
          state.urlByProjectKey,
          projectKey,
        );
        const active = resolveActiveBoard(projectBoards);
        state.updateBoardUrl(projectKey, active.id, url);
      },
      markBoardActive: (projectKey, protectedKeys) => {
        const state = get();
        const projectBoards = readScope(
          state.boardsByProjectKey,
          state.urlByProjectKey,
          projectKey,
        );
        const active = resolveActiveBoard(projectBoards);
        const slot: LiveBrainstormBoardSlot = {
          runtimeTabId: brainstormRuntimeTabId(projectKey, active.id),
          projectKey,
          boardId: active.id,
          kind: active.kind,
        };
        set((current) => ({
          liveProjectKeys: touchLiveBoardIds(current.liveProjectKeys, projectKey, protectedKeys),
          liveBoardSlots: touchLiveBoardSlots(current.liveBoardSlots, slot),
        }));
      },
      markBoardSlotActive: (slot, protectedRuntimeIds) =>
        set((state) => ({
          liveProjectKeys: touchLiveBoardIds(state.liveProjectKeys, slot.projectKey),
          liveBoardSlots: touchLiveBoardSlots(state.liveBoardSlots, slot, protectedRuntimeIds),
        })),
      addBoard: (projectKey, input) => {
        const state = get();
        const current = readScope(state.boardsByProjectKey, state.urlByProjectKey, projectKey);
        const normalizedUrl =
          normalizeBrainstormUrlForKind(
            input.url ?? BRAINSTORM_BOARD_PROVIDERS[input.kind].defaultUrl,
            input.kind,
          ) ?? BRAINSTORM_BOARD_PROVIDERS[input.kind].defaultUrl;
        const baseTitle = input.title?.trim() || deriveBoardTitleFromUrl(normalizedUrl, input.kind);
        const existingTitles = new Set(current.boards.map((board) => board.title));
        let title = baseTitle;
        for (let index = 2; existingTitles.has(title); index += 1) {
          title = `${baseTitle} ${index}`;
        }
        const nextBoard: BrainstormBoardTab = {
          id: makeBoardId(input.kind),
          kind: input.kind,
          title,
          url: normalizedUrl,
        };
        const nextProjectState: BrainstormProjectBoardsState = {
          ...current,
          boards: [...current.boards, nextBoard],
          activeBoardId: nextBoard.id,
        };
        const nextSlot: LiveBrainstormBoardSlot = {
          runtimeTabId: brainstormRuntimeTabId(projectKey, nextBoard.id),
          projectKey,
          boardId: nextBoard.id,
          kind: nextBoard.kind,
        };
        set((prev) => ({
          boardsByProjectKey: {
            ...prev.boardsByProjectKey,
            [projectKey]: nextProjectState,
          },
          liveProjectKeys: touchLiveBoardIds(prev.liveProjectKeys, projectKey),
          liveBoardSlots: touchLiveBoardSlots(prev.liveBoardSlots, nextSlot),
        }));
        return nextBoard;
      },
      selectBoard: (projectKey, boardId) => {
        set((state) => {
          const current = readScope(state.boardsByProjectKey, state.urlByProjectKey, projectKey);
          const target = current.boards.find((board) => board.id === boardId);
          if (!target) return state;
          const nextSlot: LiveBrainstormBoardSlot = {
            runtimeTabId: brainstormRuntimeTabId(projectKey, target.id),
            projectKey,
            boardId: target.id,
            kind: target.kind,
          };
          return {
            boardsByProjectKey: {
              ...state.boardsByProjectKey,
              [projectKey]: {
                ...current,
                activeBoardId: target.id,
              },
            },
            liveProjectKeys: touchLiveBoardIds(state.liveProjectKeys, projectKey),
            liveBoardSlots: touchLiveBoardSlots(state.liveBoardSlots, nextSlot),
          };
        });
      },
      updateBoardUrl: (projectKey, boardId, rawUrl) => {
        set((state) => {
          const current = readScope(state.boardsByProjectKey, state.urlByProjectKey, projectKey);
          const target = current.boards.find((board) => board.id === boardId);
          if (!target) return state;
          const normalized = normalizeBrainstormUrlForKind(rawUrl, target.kind);
          if (!normalized) return state;
          const updatedBoards = current.boards.map((board) =>
            board.id === boardId ? { ...board, url: normalized } : board,
          );
          return {
            boardsByProjectKey: {
              ...state.boardsByProjectKey,
              [projectKey]: {
                ...current,
                boards: updatedBoards,
              },
            },
            ...(boardId === DEFAULT_MAGICPATH_BOARD_ID
              ? { urlByProjectKey: { ...state.urlByProjectKey, [projectKey]: normalized } }
              : {}),
          };
        });
      },
      renameBoard: (projectKey, boardId, title) => {
        const trimmed = title.trim();
        if (!trimmed) return;
        set((state) => {
          const current = readScope(state.boardsByProjectKey, state.urlByProjectKey, projectKey);
          if (!current.boards.some((board) => board.id === boardId)) return state;
          return {
            boardsByProjectKey: {
              ...state.boardsByProjectKey,
              [projectKey]: {
                ...current,
                boards: current.boards.map((board) =>
                  board.id === boardId ? { ...board, title: trimmed } : board,
                ),
              },
            },
          };
        });
      },
      removeBoard: (projectKey, boardId) => {
        set((state) => {
          const current = readScope(state.boardsByProjectKey, state.urlByProjectKey, projectKey);
          if (current.boards.length <= 1 && parseScopeKey(projectKey).threadId === null) {
            return state;
          }
          const index = current.boards.findIndex((board) => board.id === boardId);
          if (index === -1) return state;
          const remaining = current.boards.filter((board) => board.id !== boardId);
          const nextActiveId =
            current.activeBoardId === boardId
              ? (remaining[Math.max(0, index - 1)]?.id ?? "")
              : current.activeBoardId;
          const closedRuntimeTabId = brainstormRuntimeTabId(projectKey, boardId);
          return {
            boardsByProjectKey: {
              ...state.boardsByProjectKey,
              [projectKey]: {
                ...current,
                boards: remaining,
                activeBoardId: nextActiveId,
              },
            },
            liveBoardSlots: state.liveBoardSlots.filter(
              (slot) => slot.runtimeTabId !== closedRuntimeTabId,
            ),
          };
        });
      },
      closeBoard: (projectKey) =>
        set((state) => ({
          liveProjectKeys: state.liveProjectKeys.filter((id) => id !== projectKey),
          liveBoardSlots: state.liveBoardSlots.filter((slot) => slot.projectKey !== projectKey),
        })),
      clearAllLiveBoards: () => set({ liveProjectKeys: [], liveBoardSlots: [] }),
      setTrayOpen: (trayOpen) => set({ trayOpen }),
      setTrayTab: (trayTab) => set({ trayTab }),
      // The board has to be on screen for the action to run, so sending something shows it.
      setPendingAction: (pendingAction) =>
        set(pendingAction === null ? { pendingAction } : { pendingAction, surface: "board" }),
      consumePendingAction: (threadRef) => {
        const current = get().pendingAction;
        if (
          current?.threadRef.environmentId !== threadRef.environmentId ||
          current.threadRef.threadId !== threadRef.threadId
        )
          return null;
        set({ pendingAction: null });
        return current;
      },
    }),
    {
      name: BRAINSTORM_STORAGE_KEY,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        guideSeen: state.guideSeen,
        hiddenHandoffs: state.hiddenHandoffs,
        stepsDone: state.stepsDone,
        surface: state.surface,
        sessionMode: state.sessionMode,
        urlByProjectKey: state.urlByProjectKey,
        boardsByProjectKey: state.boardsByProjectKey,
      }),
    },
  ),
);
