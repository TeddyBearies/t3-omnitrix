import { describe, expect, it } from "vite-plus/test";

import {
  ALL_BRAINSTORM_DEDICATED_PROFILE_IDS,
  BRAINSTORM_BOARD_PRESETS,
  BRAINSTORM_BOARD_PROVIDERS,
  DEFAULT_BRAINSTORM_URL,
  DEFAULT_MAGICPATH_BOARD_ID,
  deriveBoardTitleFromUrl,
  hasDesign,
  isMagicPathUrl,
  normalizeBrainstormUrlForKind,
  resolveActiveBoard,
  resolveProjectBoards,
} from "./brainstormBoards";

describe("brainstormBoards", () => {
  it("normalizes URLs per board kind and blocks unsafe schemes", () => {
    expect(normalizeBrainstormUrlForKind("", "magicpath")).toBe(DEFAULT_BRAINSTORM_URL);
    expect(normalizeBrainstormUrlForKind("magicpath.ai/projects/abc", "magicpath")).toBe(
      "https://magicpath.ai/projects/abc",
    );
    expect(normalizeBrainstormUrlForKind("5173", "local")).toBe("http://localhost:5173/");
    expect(normalizeBrainstormUrlForKind("5173/board", "local")).toBe(
      "http://localhost:5173/board",
    );
    expect(normalizeBrainstormUrlForKind("localhost:4173/canvas", "local")).toBe(
      "http://localhost:4173/canvas",
    );
    expect(normalizeBrainstormUrlForKind("127.0.0.1:8080", "local")).toBe("http://127.0.0.1:8080/");
    expect(normalizeBrainstormUrlForKind("excalidraw.com", "web")).toBe("https://excalidraw.com/");

    for (const bad of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,hi",
      "chrome://gpu",
    ]) {
      expect(normalizeBrainstormUrlForKind(bad, "magicpath")).toBeNull();
      expect(normalizeBrainstormUrlForKind(bad, "local")).toBeNull();
      expect(normalizeBrainstormUrlForKind(bad, "web")).toBeNull();
    }
  });

  it("isolates dedicated session partitions across board kinds", () => {
    const partitions = Object.values(BRAINSTORM_BOARD_PROVIDERS).map((p) => p.partitionProfileId);
    expect(new Set(partitions).size).toBe(3);
    expect(ALL_BRAINSTORM_DEDICATED_PROFILE_IDS).toEqual(partitions);
    expect(BRAINSTORM_BOARD_PROVIDERS.magicpath.supportsMcp).toBe(true);
    expect(BRAINSTORM_BOARD_PROVIDERS.local.supportsMcp).toBe(false);
    expect(BRAINSTORM_BOARD_PROVIDERS.web.supportsMcp).toBe(false);
  });

  it("hydrates default MagicPath board from legacy urlByProjectKey", () => {
    const boards = resolveProjectBoards(
      {},
      { "local:proj-1": "https://www.magicpath.ai/projects/legacy" },
      "local:proj-1",
    );
    expect(boards.boards).toHaveLength(1);
    expect(boards.activeBoardId).toBe(DEFAULT_MAGICPATH_BOARD_ID);
    expect(resolveActiveBoard(boards)).toEqual({
      id: DEFAULT_MAGICPATH_BOARD_ID,
      kind: "magicpath",
      title: "MagicPath",
      url: "https://www.magicpath.ai/projects/legacy",
    });
  });

  it("derives readable default titles and exposes presets", () => {
    expect(deriveBoardTitleFromUrl("http://localhost:5173/sprites", "local")).toBe(
      "localhost:5173",
    );
    expect(deriveBoardTitleFromUrl("https://excalidraw.com/#room=1", "web")).toBe("Excalidraw");
    expect(deriveBoardTitleFromUrl("https://www.figma.com/board/abc", "web")).toBe("FigJam");
    expect(BRAINSTORM_BOARD_PRESETS.map((p) => p.id)).toEqual(["magicpath"]);
  });

  it("counts a MagicPath page past the front one as a design", () => {
    expect(hasDesign({ kind: "magicpath", url: "https://www.magicpath.ai/files/1" })).toBe(true);
    expect(hasDesign({ kind: "magicpath", url: "https://www.magicpath.ai/" })).toBe(false);
    expect(hasDesign({ kind: "magicpath", url: "https://excalidraw.com/#room=1" })).toBe(false);
    expect(hasDesign({ kind: "web", url: "https://www.magicpath.ai/files/1" })).toBe(false);
    expect(isMagicPathUrl("https://notmagicpath.ai/")).toBe(false);
  });
});
