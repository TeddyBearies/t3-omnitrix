import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_RUNTIME_MODE,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ProviderInteractionMode,
  type ThreadId,
} from "@t3tools/contracts";

import { useComposerDraftStore } from "~/composerDraftStore";
import { newMessageId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { readThreadShell, readThreadShells } from "~/state/entities";
import { readEnvironmentProviders } from "~/state/environments";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { appendBrainstormPrompt } from "./brainstormPrompts";

/** Sends brainstorm moves into ordinary chats, and starts the chats they need. */
export function useBrainstormChat(environmentId: EnvironmentId, projectId: ProjectId) {
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: true });
  const setInteractionMode = useAtomCommand(threadEnvironment.setInteractionMode, {
    reportFailure: true,
  });
  const settings = useEnvironmentSettings(environmentId);

  const latestShell = () =>
    readThreadShells()
      .filter((shell) => shell.environmentId === environmentId && shell.projectId === projectId)
      .toSorted((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];

  /** The model a new brainstorm starts with: what the project last used, else its default. */
  const defaultModel = (): ModelSelection | null =>
    latestShell()?.modelSelection ??
    resolveProjectDefaultProviderModelSelection(
      readEnvironmentProviders(environmentId) ?? [],
      settings,
      projectId,
    );

  /** Starts a chat with `text` as its first message. */
  /** Whether the chat can still be written to: sent, or a draft waiting for its first message. */
  const exists = (threadId: ThreadId) => {
    const ref = scopeThreadRef(environmentId, threadId);
    return (
      readThreadShell(ref) !== null ||
      useComposerDraftStore.getState().getDraftIdByRef(ref) !== null
    );
  };

  const create = async (input: {
    readonly threadId: ThreadId;
    readonly title: string;
    readonly text: string;
    readonly modelSelection: ModelSelection;
    readonly interactionMode?: ProviderInteractionMode;
  }) => {
    const createdAt = new Date().toISOString();
    const runtimeMode = latestShell()?.runtimeMode ?? DEFAULT_RUNTIME_MODE;
    const title = input.title.slice(0, 80);
    const interactionMode = input.interactionMode ?? "default";
    const result = await startTurn({
      environmentId,
      input: {
        threadId: input.threadId,
        message: { messageId: newMessageId(), role: "user", text: input.text, attachments: [] },
        modelSelection: input.modelSelection,
        titleSeed: title,
        runtimeMode,
        interactionMode,
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection: input.modelSelection,
            runtimeMode,
            interactionMode,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    return result._tag === "Success";
  };

  /**
   * Sends into an existing chat. A chat that has not sent anything yet keeps the text in
   * its composer instead, for the user to send with the model they pick there.
   */
  const send = async (
    threadId: ThreadId,
    text: string,
    interactionMode: ProviderInteractionMode = "default",
  ): Promise<"sent" | "drafted" | "gone" | "failed"> => {
    const ref = scopeThreadRef(environmentId, threadId);
    const shell = readThreadShell(ref);
    if (!shell) {
      if (!exists(threadId)) return "gone";
      const drafts = useComposerDraftStore.getState();
      drafts.setPrompt(
        ref,
        appendBrainstormPrompt(drafts.getComposerDraft(ref)?.prompt ?? "", text),
      );
      return "drafted";
    }
    const createdAt = new Date().toISOString();
    if (shell.interactionMode !== interactionMode) {
      const changed = await setInteractionMode({
        environmentId,
        input: { threadId, interactionMode, createdAt },
      });
      if (changed._tag !== "Success") return "failed";
    }
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        interactionMode,
        createdAt,
      },
    });
    return result._tag === "Success" ? "sent" : "failed";
  };

  return { create, send, exists, defaultModel };
}
