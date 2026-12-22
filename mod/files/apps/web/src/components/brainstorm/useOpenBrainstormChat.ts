import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { useBrainstormStore } from "~/brainstormStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useRightPanelStore } from "~/rightPanelStore";
import { readThreadShell } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "~/threadRoutes";

/** Opens a chat with its Brainstorm beside it. */
export function useOpenBrainstormChat(environmentId: EnvironmentId, projectId: ProjectId) {
  const navigate = useNavigate();
  const startThread = useNewThreadHandler();
  const saveProjectThread = useAtomCommand(serverEnvironment.brainstormSetProjectThread, {
    reportFailure: true,
  });

  /** `false` when there is no such chat, sent or not. */
  const openChat = async (threadId: ThreadId) => {
    const ref = scopeThreadRef(environmentId, threadId);
    // A chat that has not sent its first message only exists as a draft.
    const draftId = readThreadShell(ref)
      ? null
      : useComposerDraftStore.getState().getDraftIdByRef(ref);
    if (!readThreadShell(ref) && !draftId) return false;
    useRightPanelStore.getState().open(ref, "brainstorm");
    await (draftId
      ? navigate({ to: "/draft/$draftId", params: buildDraftThreadRouteParams(draftId) })
      : navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }));
    return true;
  };

  /** The project's brainstorm chat: an ordinary chat, made the first time it is asked for. */
  const openProjectChat = async (projectKey: string) => {
    const known = useBrainstormStore.getState().projectThreadByProjectKey[projectKey];
    if (known && (await openChat(known))) return;
    // Starter text keeps a later "New chat" from reusing this draft.
    const started = await startThread(scopeProjectRef(environmentId, projectId), {
      prompt: "Looking at the whole project canvas, ",
    });
    if (!started) return;
    useBrainstormStore.getState().setProjectThread(projectKey, started.threadId);
    useRightPanelStore
      .getState()
      .open(scopeThreadRef(environmentId, started.threadId), "brainstorm");
    await saveProjectThread({
      environmentId,
      input: { projectId, threadId: started.threadId },
    });
  };

  /** A new chat with the message ready but not sent, so any model can be picked first. */
  const draftChat = async (prompt: string) =>
    (await startThread(scopeProjectRef(environmentId, projectId), { prompt })) !== null;

  return { openChat, openProjectChat, draftChat };
}
