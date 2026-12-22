import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { useBrainstormStore } from "~/brainstormStore";
import { useThreadShell, useThreadShells } from "~/state/entities";

import { resolveShownScope } from "./brainstormScopes";

/**
 * Which canvas this chat shows. A subagent's chat works on its parent's canvas, so the
 * tree stays two levels deep.
 */
export function useBrainstormScope(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const { environmentId, projectId, threadRef } = input;
  const projectKey = scopedProjectKey(scopeProjectRef(environmentId, projectId));
  const shells = useThreadShells(threadRef !== null);
  const ownShell = useThreadShell(threadRef);
  let shell = ownShell;
  const seen = new Set<string>();
  while (shell && shell.lineage.relationshipToParent === "subagent" && !seen.has(shell.id)) {
    seen.add(shell.id);
    const parentId = shell.lineage.parentThreadId;
    const parent = shells.find(
      (entry) => entry.id === parentId && entry.environmentId === environmentId,
    );
    if (!parent) break;
    shell = parent;
  }
  const threadId = shell?.id ?? threadRef?.threadId ?? null;
  const threadKey =
    threadId === null ? null : scopedThreadKey(scopeThreadRef(environmentId, threadId));

  const boardsByScopeKey = useBrainstormStore((state) => state.boardsByProjectKey);
  const projectThreadId = useBrainstormStore(
    (state) => state.projectThreadByProjectKey[projectKey] ?? null,
  );
  const viewingProject = useBrainstormStore(
    (state) => threadKey !== null && state.viewingProjectByThreadKey[threadKey] === true,
  );
  const loaded = useBrainstormStore((state) => state.loadedProjects[projectKey] === true);
  const watchProject = useBrainstormStore((state) => state.watchProject);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts syncing this project's canvases with its server
  useEffect(() => {
    watchProject(projectKey, { environmentId, projectId });
  }, [environmentId, projectId, projectKey, watchProject]);

  const shown = resolveShownScope({
    projectKey,
    threadId,
    projectThreadId,
    viewingProject,
    boardsByScopeKey,
  });
  return {
    ...shown,
    projectKey,
    threadId,
    threadKey,
    projectThreadId,
    loaded,
    title: shell?.title ?? "",
    attached: shown.chatKey !== null && boardsByScopeKey[shown.chatKey]?.attached === true,
    attachedUndecided:
      shown.chatKey !== null && boardsByScopeKey[shown.chatKey]?.attached === undefined,
  };
}

export type BrainstormScope = ReturnType<typeof useBrainstormScope>;
