import { describe, expect, it } from "vite-plus/test";

import type { Project } from "../types";
import { resolveArtifactsScope } from "./artifactScope";

const project = { environmentId: "env", id: "p", workspaceRoot: "/scratch" } as unknown as Project;
const chat = { environmentId: "env", projectId: "p", worktreePath: "/scratch/chat-a" };

describe("resolveArtifactsScope", () => {
  it("shows only the chat's own folder", () => {
    expect(resolveArtifactsScope(project, chat, "/scratch")?.workspaceRoot).toBe("/scratch/chat-a");
  });

  it("never shows the shared No project folder", () => {
    expect(resolveArtifactsScope(project, null, "/scratch")).toBeNull();
    expect(resolveArtifactsScope(project, { ...chat, projectId: "other" }, "/scratch")).toBeNull();
  });

  it("ignores a chat from another project", () => {
    const other = { ...chat, projectId: "other" };
    expect(resolveArtifactsScope(project, other, "/elsewhere")?.workspaceRoot).toBe("/scratch");
  });
});
