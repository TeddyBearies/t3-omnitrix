import { isScratchProject } from "@t3tools/client-runtime/state/projects";

import type { Project } from "../types";

/**
 * The one folder Artifacts may show: the open chat's own folder when the chat belongs
 * to this project, else the project folder. The "No project" folder holds every such
 * chat side by side, so without a chat it has nothing of its own to show (null).
 */
export function resolveArtifactsScope(
  project: Project,
  thread:
    | {
        readonly environmentId: string;
        readonly projectId: string;
        readonly worktreePath: string | null;
      }
    | null
    | undefined,
  scratchWorkspaceRoot: string | null | undefined,
): Project | null {
  const scratch = isScratchProject(project, scratchWorkspaceRoot);
  if (
    thread?.environmentId === project.environmentId &&
    thread.projectId === project.id &&
    thread.worktreePath
  ) {
    return { ...project, workspaceRoot: thread.worktreePath };
  }
  return scratch ? null : project;
}
