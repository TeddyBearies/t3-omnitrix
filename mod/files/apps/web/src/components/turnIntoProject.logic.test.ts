import { describe, expect, it } from "vite-plus/test";

import {
  chatsMovingWithPromotion,
  DEFAULT_PROJECT_NAME,
  defaultProjectName,
  type PromotionShell,
} from "./turnIntoProject.logic";

const shell = (id: string, overrides: Partial<PromotionShell> = {}): PromotionShell => ({
  environmentId: "env",
  id,
  projectId: "scratch",
  title: `Chat ${id}`,
  worktreePath: "/home/.t3/scratch/2026-12-10-fix",
  ...overrides,
});

describe("chatsMovingWithPromotion", () => {
  const isScratchProjectId = (projectId: string) => projectId === "scratch";

  it("lists the other No project chats that work in the same folder", () => {
    const thread = shell("a");
    const moving = chatsMovingWithPromotion({
      thread,
      shells: [
        thread,
        shell("b"),
        shell("elsewhere", { worktreePath: "/home/.t3/scratch/other" }),
        shell("already-a-project", { projectId: "real" }),
        shell("other-machine", { environmentId: "env-2" }),
      ],
      isScratchProjectId,
    });
    expect(moving.map((chat) => chat.id)).toEqual(["b"]);
  });

  it("finds nothing for a chat without its own folder", () => {
    const thread = shell("a", { worktreePath: null });
    expect(
      chatsMovingWithPromotion({
        thread,
        shells: [thread, shell("b", { worktreePath: null })],
        isScratchProjectId,
      }),
    ).toEqual([]);
  });
});

describe("defaultProjectName", () => {
  it("uses the chat title without stray spaces or a trailing ellipsis", () => {
    expect(defaultProjectName("  Fix   my cast…  ")).toBe("Fix my cast");
    expect(defaultProjectName("Plan the launch...")).toBe("Plan the launch");
  });

  it("falls back to a plain name when the title is empty", () => {
    expect(defaultProjectName("   ")).toBe(DEFAULT_PROJECT_NAME);
    expect(defaultProjectName("…")).toBe(DEFAULT_PROJECT_NAME);
  });
});
