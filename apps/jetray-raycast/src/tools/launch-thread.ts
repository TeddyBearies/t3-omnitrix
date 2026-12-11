import { liveProjects, type RuntimeMode } from "@t3-omnitrix/t3-core";
import { readShotBytes, toCapturedShot } from "../lib/capture";
import { createJetrayClient } from "../lib/client";

type Input = {
  /** The coding prompt or task to run in T3 Code. */
  prompt: string;
  /** Optional project name or ID. Defaults to the most recently active project. */
  project?: string;
  /** Optional model slug override (e.g. claude-sonnet-4-5). */
  model?: string;
  /** Optional runtime mode: auto, full-access, auto-accept-edits, approval-required. */
  runtimeMode?: RuntimeMode;
  /** Optional absolute file paths (images or files) to attach. */
  attachmentPaths?: string[];
};

export default async function launchThreadTool(input: Input) {
  const client = createJetrayClient();
  const shell = await client.getShell();
  const projects = liveProjects(shell);
  const match = input.project
    ? projects.find(
        (p) =>
          p.id === input.project ||
          p.title.toLowerCase().includes(input.project!.toLowerCase()),
      )
    : projects[0];
  if (!match) {
    throw new Error("No matching T3 Code project found.");
  }

  const baseModel = match.defaultModelSelection ?? {
    instanceId: "claudeAgent",
    model: "claude-sonnet-4-5",
  };
  const modelSelection = input.model ? { ...baseModel, model: input.model } : baseModel;
  const title = input.prompt.trim().replace(/\s+/g, " ").slice(0, 60) || "Jetray task";

  const files = (input.attachmentPaths ?? [])
    .map((p) => toCapturedShot(p, false))
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map(readShotBytes);

  const threadId =
    files.length > 0
      ? await client.launchThreadWithFiles(
          {
            projectId: match.id,
            title,
            prompt: input.prompt,
            modelSelection,
            runtimeMode: input.runtimeMode ?? "auto",
            workspace: { type: "root" },
          },
          files,
        )
      : await client.launchThread({
          projectId: match.id,
          title,
          prompt: input.prompt,
          modelSelection,
          runtimeMode: input.runtimeMode ?? "auto",
          workspace: { type: "root" },
        });

  return {
    threadId,
    project: match.title,
    attachedCount: files.length,
    deepLink: `t3omnitrix://thread/${encodeURIComponent(threadId)}`,
  };
}
