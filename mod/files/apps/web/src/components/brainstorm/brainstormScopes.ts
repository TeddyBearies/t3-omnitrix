/**
 * The two levels of Brainstorm. A project has one canvas and each chat may have its own
 * underneath it. Both are kept under a "scope key": the project key, or the project key
 * plus the chat.
 */
import type { BrainstormCanvas, BrainstormSnapshot, ThreadId } from "@t3tools/contracts";

import {
  createDefaultProjectBoards,
  resolveProjectBoards,
  type BrainstormProjectBoardsState,
} from "./brainstormBoards";

const CHAT_SEPARATOR = "#";

export function chatScopeKey(projectKey: string, threadId: string): string {
  return `${projectKey}${CHAT_SEPARATOR}${threadId}`;
}

export function parseScopeKey(scopeKey: string): {
  readonly projectKey: string;
  readonly threadId: string | null;
} {
  const at = scopeKey.indexOf(CHAT_SEPARATOR);
  return at === -1
    ? { projectKey: scopeKey, threadId: null }
    : { projectKey: scopeKey.slice(0, at), threadId: scopeKey.slice(at + 1) };
}

const NO_BOARDS: BrainstormProjectBoardsState = { boards: [], activeBoardId: "" };

/** A project always shows at least one board. A chat has only the boards it was given. */
export function readScope(
  boardsByScopeKey: Readonly<Record<string, BrainstormProjectBoardsState>>,
  urlByProjectKey: Readonly<Record<string, string>>,
  scopeKey: string,
): BrainstormProjectBoardsState {
  if (parseScopeKey(scopeKey).threadId === null) {
    return resolveProjectBoards(boardsByScopeKey, urlByProjectKey, scopeKey);
  }
  const saved = boardsByScopeKey[scopeKey];
  if (!saved) return NO_BOARDS;
  if (saved.boards.some((board) => board.id === saved.activeBoardId)) return saved;
  return { ...saved, activeBoardId: saved.boards[0]?.id ?? "" };
}

export interface BrainstormShownScope {
  /** Where the boards on screen are kept. */
  readonly scopeKey: string;
  /** The chat's own level, or `null` without a chat and for the project's brainstorm chat. */
  readonly chatKey: string | null;
  readonly isProjectThread: boolean;
  /** A chat without boards of its own shows the project's. */
  readonly borrowsProject: boolean;
}

export function resolveShownScope(input: {
  readonly projectKey: string;
  readonly threadId: string | null;
  readonly projectThreadId: string | null;
  readonly viewingProject: boolean;
  readonly boardsByScopeKey: Readonly<Record<string, BrainstormProjectBoardsState>>;
}): BrainstormShownScope {
  const { projectKey, threadId } = input;
  const isProjectThread = threadId !== null && threadId === input.projectThreadId;
  const chatKey = threadId === null || isProjectThread ? null : chatScopeKey(projectKey, threadId);
  const hasOwn = chatKey !== null && (input.boardsByScopeKey[chatKey]?.boards.length ?? 0) > 0;
  return {
    scopeKey: chatKey !== null && hasOwn && !input.viewingProject ? chatKey : projectKey,
    chatKey,
    isProjectThread,
    borrowsProject: chatKey !== null && !hasOwn,
  };
}

/** Equal for canvases that save the same, whatever order their fields are in. */
export function canvasSignature(canvas: BrainstormProjectBoardsState | null | undefined): string {
  if (!canvas) return "none";
  return JSON.stringify([
    canvas.boards.map((board) => [board.id, board.kind, board.title, board.url]),
    canvas.activeBoardId,
    canvas.attached ?? null,
    canvas.title ?? null,
  ]);
}

export interface CanvasSyncStore {
  readonly boardsByProjectKey: Readonly<Record<string, BrainstormProjectBoardsState>>;
  readonly urlByProjectKey: Readonly<Record<string, string>>;
}

/**
 * Keeps one project's canvases in step with the server. The server wins for anything not
 * edited here since it was last seen; a local edit wins until it has been saved. Boards from
 * before canvases were saved in the project are sent up the first time.
 */
export function createCanvasSync(options: {
  readonly projectKey: string;
  readonly read: () => CanvasSyncStore;
  /** Puts server canvases into the store; `null` removes a level. */
  readonly apply: (
    canvases: Record<string, BrainstormCanvas | null>,
    projectThreadId: ThreadId | null,
  ) => void;
  /** Resolves `false` when the save failed. */
  readonly save: (threadId: ThreadId | null, canvas: BrainstormCanvas | null) => Promise<boolean>;
  readonly delayMs?: number;
}) {
  const { projectKey } = options;
  /** What each level looks like on the server, as far as this client knows. */
  const remote = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let hydrated = false;
  let closed = false;

  const belongs = (scopeKey: string) => parseScopeKey(scopeKey).projectKey === projectKey;

  const localOf = (scopeKey: string): BrainstormProjectBoardsState | null => {
    const store = options.read();
    const saved = store.boardsByProjectKey[scopeKey];
    if (saved) return saved;
    const legacyUrl = scopeKey === projectKey ? store.urlByProjectKey[projectKey] : undefined;
    return legacyUrl ? createDefaultProjectBoards(legacyUrl) : null;
  };

  const scopes = () =>
    new Set([
      projectKey,
      ...Object.keys(options.read().boardsByProjectKey).filter(belongs),
      ...remote.keys(),
    ]);

  const push = async (scopeKey: string) => {
    timers.delete(scopeKey);
    const local = localOf(scopeKey);
    const signature = canvasSignature(local);
    if (closed || signature === (remote.get(scopeKey) ?? "none")) return;
    const threadId = parseScopeKey(scopeKey).threadId as ThreadId | null;
    // The project canvas is never deleted, only emptied of local state.
    if (threadId === null && local === null) return;
    if (await options.save(threadId, local)) remote.set(scopeKey, signature);
  };

  const scheduleChanged = () => {
    if (!hydrated || closed) return;
    for (const scopeKey of scopes()) {
      if (canvasSignature(localOf(scopeKey)) === (remote.get(scopeKey) ?? "none")) continue;
      clearTimeout(timers.get(scopeKey));
      timers.set(
        scopeKey,
        setTimeout(() => void push(scopeKey), options.delayMs ?? 400),
      );
    }
  };

  return {
    receive(snapshot: BrainstormSnapshot) {
      if (closed) return;
      const incoming = new Map<string, BrainstormCanvas>();
      if (snapshot.project) incoming.set(projectKey, snapshot.project);
      for (const chat of snapshot.chats) {
        incoming.set(chatScopeKey(projectKey, chat.threadId), chat.canvas);
      }
      const applied: Record<string, BrainstormCanvas | null> = {};
      for (const scopeKey of new Set([...scopes(), ...incoming.keys()])) {
        const next = incoming.get(scopeKey) ?? null;
        const unedited = hydrated
          ? canvasSignature(localOf(scopeKey)) === (remote.get(scopeKey) ?? "none")
          : next !== null;
        if (unedited) applied[scopeKey] = next;
        remote.set(scopeKey, canvasSignature(next));
      }
      hydrated = true;
      options.apply(applied, snapshot.projectThreadId);
      scheduleChanged();
    },
    localChanged: scheduleChanged,
    close() {
      closed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
