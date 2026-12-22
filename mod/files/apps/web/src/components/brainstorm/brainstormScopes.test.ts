import { ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { BrainstormProjectBoardsState } from "./brainstormBoards";
import {
  chatScopeKey,
  createCanvasSync,
  resolveShownScope,
  type CanvasSyncStore,
} from "./brainstormScopes";

const project = "env:app";
const chat = chatScopeKey(project, "t1");
const canvas = (id: string, url = `https://magicpath.ai/${id}`): BrainstormProjectBoardsState => ({
  boards: [{ id, kind: "magicpath", title: id, url }],
  activeBoardId: id,
});

describe("resolveShownScope", () => {
  const base = { projectKey: project, projectThreadId: null, viewingProject: false };

  it("shows a chat its own boards, and the project's until it has any", () => {
    expect(
      resolveShownScope({ ...base, threadId: "t1", boardsByScopeKey: { [chat]: canvas("a") } })
        .scopeKey,
    ).toBe(chat);
    expect(resolveShownScope({ ...base, threadId: "t1", boardsByScopeKey: {} })).toMatchObject({
      scopeKey: project,
      chatKey: chat,
      borrowsProject: true,
    });
  });

  it("shows the project canvas without a chat, on request, and to the project chat", () => {
    const boardsByScopeKey = { [chat]: canvas("a") };
    expect(resolveShownScope({ ...base, threadId: null, boardsByScopeKey }).scopeKey).toBe(project);
    expect(
      resolveShownScope({ ...base, threadId: "t1", viewingProject: true, boardsByScopeKey })
        .scopeKey,
    ).toBe(project);
    expect(
      resolveShownScope({ ...base, threadId: "t1", projectThreadId: "t1", boardsByScopeKey }),
    ).toMatchObject({ scopeKey: project, chatKey: null, isProjectThread: true });
  });
});

describe("createCanvasSync", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const setup = (initial: Partial<CanvasSyncStore> = {}) => {
    let store: CanvasSyncStore = { boardsByProjectKey: {}, urlByProjectKey: {}, ...initial };
    const save = vi.fn(async () => true);
    const sync = createCanvasSync({
      projectKey: project,
      read: () => store,
      apply: (canvases) => {
        const boards = { ...store.boardsByProjectKey };
        for (const [key, value] of Object.entries(canvases)) {
          if (value) boards[key] = value;
          else delete boards[key];
        }
        store = { ...store, boardsByProjectKey: boards };
      },
      save,
      delayMs: 10,
    });
    const edit = (key: string, value: BrainstormProjectBoardsState) => {
      store = { ...store, boardsByProjectKey: { ...store.boardsByProjectKey, [key]: value } };
      sync.localChanged();
    };
    return { sync, save, edit, boards: () => store.boardsByProjectKey };
  };
  const empty = { project: null, chats: [], projectThreadId: null };
  const settle = () => vi.advanceTimersByTimeAsync(20);

  it("sends up boards saved before canvases lived in the project", async () => {
    const { sync, save } = setup({ boardsByProjectKey: { [project]: canvas("old") } });
    sync.receive(empty);
    await settle();
    expect(save.mock.calls).toEqual([[null, canvas("old")]]);
  });

  it("takes the server's canvas over an unedited local one", async () => {
    const { sync, save, boards } = setup({ boardsByProjectKey: { [project]: canvas("stale") } });
    sync.receive({ ...empty, project: canvas("saved") });
    await settle();
    expect(boards()[project]).toEqual(canvas("saved"));
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps an edit that is not saved yet when the server answers", async () => {
    const { sync, save, edit, boards } = setup();
    sync.receive(empty);
    edit(chat, canvas("mine"));
    sync.receive({ ...empty, project: canvas("theirs") });
    expect(boards()).toEqual({ [project]: canvas("theirs"), [chat]: canvas("mine") });
    await settle();
    expect(save.mock.calls).toEqual([[ThreadId.make("t1"), canvas("mine")]]);
  });

  it("saves nothing before the first answer from the server", async () => {
    const { save, edit } = setup();
    edit(project, canvas("early"));
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it("removes a chat canvas removed elsewhere, and tells the server about a local removal", async () => {
    const { sync, save, edit, boards } = setup();
    sync.receive({ ...empty, chats: [{ threadId: ThreadId.make("t1"), canvas: canvas("a") }] });
    sync.receive(empty);
    expect(boards()[chat]).toBeUndefined();
    expect(save).not.toHaveBeenCalled();

    sync.receive({ ...empty, chats: [{ threadId: ThreadId.make("t1"), canvas: canvas("a") }] });
    edit(chat, { boards: [], activeBoardId: "" });
    await settle();
    expect(save.mock.calls).toEqual([["t1", { boards: [], activeBoardId: "" }]]);
  });
});
