import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { type FormEvent, useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useThreadActions } from "~/hooks/useThreadActions";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject, useQuietThreadShells, useThreadShell } from "~/state/entities";
import { environmentServerConfigsAtom, serverEnvironment } from "~/state/server";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  revealInFileExplorerLabelForKind,
  revealInFileExplorerLabelForOs,
} from "~/components/preview/fileExplorerLabel";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { toastManager } from "./ui/toast";
import { chatsMovingWithPromotion, defaultProjectName } from "./turnIntoProject.logic";
import { turnIntoProjectDialogThreadAtom } from "./turnIntoProjectDialogState";

export function TurnIntoProjectDialogHost() {
  const threadRef = useAtomValue(turnIntoProjectDialogThreadAtom);
  if (threadRef === null) return null;
  return (
    <TurnIntoProjectDialog
      key={`${threadRef.environmentId}:${threadRef.threadId}`}
      threadRef={threadRef}
      onClose={() => appAtomRegistry.set(turnIntoProjectDialogThreadAtom, null)}
    />
  );
}

function TurnIntoProjectDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const thread = useThreadShell(threadRef);
  const shells = useQuietThreadShells();
  const { turnThreadIntoProject } = useThreadActions();
  const handleNewThread = useNewThreadHandler();
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  const resolveMessage = useMessages();
  const [name, setName] = useState(() => defaultProjectName(thread?.title ?? ""));
  const [state, setState] = useState<
    | { readonly status: "idle" | "creating" }
    | { readonly status: "failed"; readonly message: string }
  >({ status: "idle" });

  const movingChats = (() => {
    if (thread === null) return [];
    const scratchRoot = appAtomRegistry
      .get(environmentServerConfigsAtom)
      .get(threadRef.environmentId)?.scratchWorkspaceRoot;
    return chatsMovingWithPromotion({
      thread,
      shells,
      isScratchProjectId: (projectId) => {
        const project = readProject({ environmentId: threadRef.environmentId, projectId });
        return project !== null && isScratchProject(project, scratchRoot);
      },
    });
  })();

  const trimmedName = name.trim();
  const creating = state.status === "creating";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (trimmedName.length === 0 || creating) return;
    setState({ status: "creating" });
    const result = await turnThreadIntoProject(threadRef, trimmedName);
    if (result._tag === "Success") {
      const projectId = result.value.projectId;
      const folder = thread?.worktreePath;
      const revealLabel =
        folder &&
        serverConfig?.shellRevealInFileManager === true &&
        serverConfig.availableEditors.includes("file-manager")
          ? serverConfig.shellRevealInFileManagerKind === undefined
            ? revealInFileExplorerLabelForOs(serverConfig.environment.platform.os, resolveMessage)
            : revealInFileExplorerLabelForKind(
                serverConfig.shellRevealInFileManagerKind,
                resolveMessage,
              )
          : null;
      onClose();
      toastManager.add({
        type: "success",
        title: gt("Project created"),
        description: folder ?? trimmedName,
        ...(folder && revealLabel
          ? {
              data: {
                secondaryActionProps: {
                  children: revealLabel,
                  onClick: () =>
                    void openInEditor({
                      environmentId: threadRef.environmentId,
                      input: { cwd: folder, editor: "file-manager", reveal: true },
                    }),
                },
              },
            }
          : {}),
        actionProps: {
          children: gt("New chat in project"),
          onClick: () => void handleNewThread(scopeProjectRef(threadRef.environmentId, projectId)),
        },
      });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setState({ status: "idle" });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setState({
      status: "failed",
      message: error instanceof Error ? error.message : gt("Could not create the project."),
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !creating) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <form onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              <T>Turn into project</T>
            </DialogTitle>
            <DialogDescription>
              <T>Give it a name. This chat becomes the first chat in the new project.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <Input
                autoFocus
                aria-label={gt("Project name")}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                disabled={creating}
              />
              <p className="text-muted-foreground text-xs">
                <T>Keeps this chat&apos;s files where they are.</T>
              </p>
              {movingChats.length > 0 ? (
                <div className="text-muted-foreground text-xs">
                  <p>
                    {movingChats.length === 1
                      ? gt("1 other chat in this folder moves with it:")
                      : gt("{count} other chats in this folder move with it:", {
                          count: movingChats.length,
                        })}
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {movingChats.slice(0, 5).map((chat) => (
                      <li key={chat.id} className="truncate">
                        {chat.title}
                      </li>
                    ))}
                    {movingChats.length > 5 ? (
                      <li>{gt("and {count} more", { count: movingChats.length - 5 })}</li>
                    ) : null}
                  </ul>
                </div>
              ) : null}
              {state.status === "failed" ? (
                <p role="alert" className="text-destructive text-xs">
                  {state.message}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={creating}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" size="sm" disabled={trimmedName.length === 0 || creating}>
              {creating ? gt("Creating...") : gt("Create project")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
