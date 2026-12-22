import { DEFAULT_BROWSER_PROFILE_ID, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BRAINSTORM_BOARD_PROVIDERS,
  BRAINSTORM_DEDICATED_PROFILE_ID,
  brainstormRuntimeTabId,
  DEFAULT_BRAINSTORM_URL,
  DEFAULT_MAGICPATH_BOARD_ID,
  normalizeBrainstormUrl,
  resolveActiveBoard,
  resolveBrainstormProfileId,
  resolveProjectBoards,
  touchLiveBoardIds,
  touchLiveBoardSlots,
  useBrainstormStore,
} from "./brainstormStore";

describe("brainstormStore", () => {
  it("normalizes user URLs and blocks non-http(s) schemes", () => {
    expect(normalizeBrainstormUrl("")).toBe(DEFAULT_BRAINSTORM_URL);
    expect(normalizeBrainstormUrl("magicpath.ai/projects/abc")).toBe(
      "https://magicpath.ai/projects/abc",
    );
    expect(normalizeBrainstormUrl("http://localhost:4173/canvas")).toBe(
      "http://localhost:4173/canvas",
    );
    expect(normalizeBrainstormUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeBrainstormUrl("file:///etc/passwd")).toBeNull();
  });

  it("evicts least-recently-used non-protected boards past the live webview cap", () => {
    let live: string[] = [];
    live = touchLiveBoardIds(live, "proj-a");
    live = touchLiveBoardIds(live, "proj-b");
    live = touchLiveBoardIds(live, "proj-c");
    expect(live).toEqual(["proj-a", "proj-b", "proj-c"]);

    // Adding a 4th evicts oldest ("proj-a")
    live = touchLiveBoardIds(live, "proj-d");
    expect(live).toEqual(["proj-b", "proj-c", "proj-d"]);

    // Protected board ("proj-b") is skipped in favor of next oldest ("proj-c")
    live = touchLiveBoardIds(live, "proj-e", new Set(["proj-b"]));
    expect(live).toEqual(["proj-b", "proj-d", "proj-e"]);
  });

  it("caps live multi-board slots globally across projects and board tabs", () => {
    const mk = (projectKey: string, boardId: string, kind: "magicpath" | "local" | "web") => ({
      runtimeTabId: brainstormRuntimeTabId(projectKey, boardId),
      projectKey,
      boardId,
      kind,
    });
    let slots = touchLiveBoardSlots([], mk("p1", DEFAULT_MAGICPATH_BOARD_ID, "magicpath"));
    slots = touchLiveBoardSlots(slots, mk("p1", "local-1", "local"));
    slots = touchLiveBoardSlots(slots, mk("p2", "web-1", "web"));
    slots = touchLiveBoardSlots(slots, mk("p2", "local-2", "local"));
    expect(slots.map((s) => s.runtimeTabId)).toEqual([
      "brainstorm:p1:local-1",
      "brainstorm:p2:web-1",
      "brainstorm:p2:local-2",
    ]);
  });

  it("maps session mode and board kind to dedicated per-kind or default profile partitions", () => {
    expect(resolveBrainstormProfileId("dedicated")).toBe(BRAINSTORM_DEDICATED_PROFILE_ID);
    expect(resolveBrainstormProfileId("dedicated", "magicpath")).toBe(
      BRAINSTORM_BOARD_PROVIDERS.magicpath.partitionProfileId,
    );
    expect(resolveBrainstormProfileId("dedicated", "local")).toBe(
      BRAINSTORM_BOARD_PROVIDERS.local.partitionProfileId,
    );
    expect(resolveBrainstormProfileId("dedicated", "web")).toBe(
      BRAINSTORM_BOARD_PROVIDERS.web.partitionProfileId,
    );
    expect(resolveBrainstormProfileId("shared", "magicpath")).toBe(DEFAULT_BROWSER_PROFILE_ID);
    expect(resolveBrainstormProfileId("shared", "local")).toBe(DEFAULT_BROWSER_PROFILE_ID);
    expect(resolveBrainstormProfileId("shared", "web")).toBe(DEFAULT_BROWSER_PROFILE_ID);
  });

  it("adds, switches, renames, updates URLs, and removes project boards safely", () => {
    const projectKey = "local:multi-board-test";
    const store = useBrainstormStore.getState();

    const localBoard = store.addBoard(projectKey, {
      kind: "local",
      title: "Sprite Canvas",
      url: "5173",
    });
    expect(localBoard.url).toBe("http://localhost:5173/");
    expect(localBoard.title).toBe("Sprite Canvas");

    const figjamBoard = store.addBoard(projectKey, {
      kind: "web",
      title: "FigJam",
      url: "https://www.figma.com/figjam/",
    });

    let projectState = resolveProjectBoards(
      useBrainstormStore.getState().boardsByProjectKey,
      useBrainstormStore.getState().urlByProjectKey,
      projectKey,
    );
    expect(projectState.boards).toHaveLength(3);
    expect(resolveActiveBoard(projectState).id).toBe(figjamBoard.id);

    store.renameBoard(projectKey, localBoard.id, "Unity Review");
    store.updateBoardUrl(projectKey, localBoard.id, "localhost:4173/level-1");
    store.selectBoard(projectKey, localBoard.id);

    projectState = resolveProjectBoards(
      useBrainstormStore.getState().boardsByProjectKey,
      useBrainstormStore.getState().urlByProjectKey,
      projectKey,
    );
    expect(resolveActiveBoard(projectState)).toMatchObject({
      id: localBoard.id,
      title: "Unity Review",
      url: "http://localhost:4173/level-1",
    });

    // Closing boards works down to 1 remaining board, which cannot be removed
    store.removeBoard(projectKey, localBoard.id);
    store.removeBoard(projectKey, figjamBoard.id);
    store.removeBoard(projectKey, DEFAULT_MAGICPATH_BOARD_ID);

    projectState = resolveProjectBoards(
      useBrainstormStore.getState().boardsByProjectKey,
      useBrainstormStore.getState().urlByProjectKey,
      projectKey,
    );
    expect(projectState.boards).toHaveLength(1);
    expect(projectState.boards[0]!.id).toBe(DEFAULT_MAGICPATH_BOARD_ID);
  });

  it("consumes pending Send-to-Brainstorm actions exactly once and toggles tray state", () => {
    const store = useBrainstormStore.getState();
    store.setTrayOpen(true);
    store.setTrayTab("clips");
    expect(useBrainstormStore.getState().trayOpen).toBe(true);
    expect(useBrainstormStore.getState().trayTab).toBe("clips");

    const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("a") };
    const otherChat = { ...threadRef, threadId: ThreadId.make("b") };
    const otherProjectEnvironment = { ...threadRef, environmentId: EnvironmentId.make("remote") };
    const action = { kind: "drop-clip", threadRef, clipId: "clip-123" } as const;
    store.setPendingAction(action);
    expect(store.consumePendingAction(otherChat)).toBeNull();
    expect(store.consumePendingAction(otherProjectEnvironment)).toBeNull();
    expect(store.consumePendingAction(threadRef)).toEqual(action);
    expect(store.consumePendingAction(threadRef)).toBeNull();

    store.setTrayOpen(false);
    store.setTrayTab("artifacts");
  });

  it("ticks tips once, in any order, and remembers the surface", () => {
    const store = useBrainstormStore.getState();
    const before = store.stepsDone.length;
    store.markStep("note");
    store.markStep("signin");
    store.markStep("note");
    const done = useBrainstormStore.getState().stepsDone;
    expect(done.filter((id) => id === "note")).toHaveLength(1);
    expect(done).toContain("signin");
    expect(done.length).toBeLessThanOrEqual(before + 2);
    expect(useBrainstormStore.getState().surface).toBe("board");
    useBrainstormStore.getState().setSurface("notes");
    expect(useBrainstormStore.getState().surface).toBe("notes");
    useBrainstormStore.getState().setSurface("board");
  });
});
