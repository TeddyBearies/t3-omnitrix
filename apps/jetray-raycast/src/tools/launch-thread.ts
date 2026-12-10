import { liveProjects } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "../client";

type Input = {
  prompt: string;
  projectTitle?: string;
  useWorktree?: boolean;
};

/** @jetray Raycast AI Tool: starts a new T3 Code session. */
export default async function launchThreadTool(input: Input) {
  const client = createJetrayClient();
  const shell = await client.getShell();
  const projects = liveProjects(shell);
  const project =
    (input.projectTitle
      ? projects.find((p) => p.title.toLowerCase().includes(input.projectTitle!.toLowerCase()))
      : projects[0]) ?? projects[0];
  if (!project) {
    throw new Error("No active projects found in T3 Code.");
  }
  const threadId = await client.launchThread({
    projectId: project.id,
    title: input.prompt.slice(0, 60),
    prompt: input.prompt,
    modelSelection: project.defaultModelSelection ?? {
      instanceId: "claudeAgent",
      model: "claude-sonnet-4-5",
    },
    runtimeMode: "full-access",
    workspace: input.useWorktree
      ? {
          type: "worktree",
          baseRef: "origin/main",
          branch: `jetray/${Date.now().toString(36)}`,
          startFromOrigin: true,
        }
      : { type: "root" },
  });
  return { threadId, project: project.title, deepLink: `t3omnitrix://thread/${threadId}` };
}
