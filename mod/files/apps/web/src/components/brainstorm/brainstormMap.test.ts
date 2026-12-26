import type { BrainstormDesign } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { EMPTY_BRIEF } from "@t3tools/shared/brainstormBoard";
import { mapPending, pagePlan } from "@t3tools/shared/brainstormPages";
import { describe, expect, it } from "vite-plus/test";

import { connectionFor, connectionSummary, openCommentCount } from "./brainstormMap";
import { designChanges, designProblems, fixDesignPrompt } from "./designCheck";

const chat = ThreadId.make("thread-chat");
const projectChat = ThreadId.make("thread-project");
const EMPTY: BrainstormDesign = { magicpath: null, quota: null, brief: EMPTY_BRIEF, canvases: [] };
const comment = (id: string, done: boolean) => ({
  id,
  done,
  messages: [{ by: "you" as const, text: `question ${id}`, at: "2026-01-01T00:00:00Z" }],
});
const talked: BrainstormDesign = {
  ...EMPTY,
  magicpath: { projectId: "1", name: "App", connectedAt: "" },
  connections: [
    {
      threadId: chat,
      connected: true,
      how: "adds sign-in",
      comments: [comment("a", false), comment("b", true)],
    },
  ],
};

describe("the map", () => {
  it("counts a board nobody described as connected, and open comments only", () => {
    expect(connectionFor(EMPTY, chat)).toEqual({
      threadId: chat,
      connected: true,
      how: "",
      comments: [],
    });
    expect(openCommentCount(talked)).toBe(1);
    expect(connectionSummary(connectionFor(talked, chat))).toBe(
      "adds sign-in\n\nStill open:\n\nMe: question a",
    );
  });

  it("says MagicPath is behind only when connected and something changed", () => {
    expect(mapPending({ ...talked, magicpath: null }, projectChat)).toBeNull();
    expect(mapPending({ ...talked, connections: [] }, projectChat)).toBeNull();
    const pending = mapPending(talked, projectChat)!;
    // Read the canvas, then draw.
    expect(pending.calls).toBe(2);
    const shown = { auto: true, pages: [], drawn: ["shape:1"], shown: pending.signature };
    expect(mapPending({ ...talked, map: shown }, projectChat)).toBeNull();
    const made = {
      ...shown,
      pages: [{ threadId: chat, made: ["7"], framed: [], frameShapeId: null }],
    };
    // A new design: read, clear the old lines, frame it, draw.
    expect(mapPending({ ...talked, map: made }, projectChat)?.calls).toBe(4);
  });

  it("puts the project chat's designs on the project's page", () => {
    const map = {
      auto: true,
      pages: [{ threadId: null, made: ["1"], framed: [], frameShapeId: null }],
      drawn: [],
      shown: "",
    };
    const plan = pagePlan({ ...talked, map }, projectChat);
    expect(plan.map((page) => [page.threadId, page.made, page.notes])).toEqual([
      [null, ["1"], []],
      [chat, [], ["You: question a"]],
    ]);
  });
});

describe("the design check", () => {
  const file = (
    path: string,
    state: "same" | "formatted" | "changed" | "missing" | "unused",
    declared = false,
  ) => ({
    design: "Hero",
    path,
    state,
    appPath: null,
    declared,
    savedAt: `.omnitrix/brainstorm/source/1/files/${path}`,
  });

  it("keeps the AI's own changes apart from what is wrong, and never hides them", () => {
    const check = {
      designs: ["Hero"],
      files: [
        file("a", "same"),
        file("b", "changed", true),
        file("c", "missing"),
        file("d", "formatted"),
        file("e", "unused"),
      ],
      basis: "handoff" as const,
      colours: null,
      outdated: [],
    };
    const problems = designProblems(check);
    expect(problems.map((entry) => entry.path)).toEqual(["c", "e"]);
    expect(designChanges(check).map((entry) => entry.path)).toEqual(["b"]);
    const prompt = fixDesignPrompt(problems, "design-handoff/hero");
    expect(prompt).toContain("source/1/files/c");
    expect(prompt).toContain('handoff "design-handoff/hero"');
  });
});
