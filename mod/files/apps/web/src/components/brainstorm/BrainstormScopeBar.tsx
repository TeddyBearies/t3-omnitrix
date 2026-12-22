import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpFromLineIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyPlusIcon,
  LinkIcon,
  MessagesSquareIcon,
  UnlinkIcon,
} from "lucide-react";
import { useState, type ReactElement } from "react";

import { useBrainstormStore } from "~/brainstormStore";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useThreadShells } from "~/state/entities";

import { toastManager } from "../ui/toast";
import { parseScopeKey } from "./brainstormScopes";
import type { BrainstormScope } from "./useBrainstormScope";
import { useOpenBrainstormChat } from "./useOpenBrainstormChat";

function Hint({ text, children }: { readonly text: string; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * Says whose canvas is on screen and switches between them: the project, this chat, and
 * the other chats that have boards of their own.
 */
export function BrainstormScopeBar({
  environmentId,
  projectId,
  projectTitle,
  threadRef,
  scope,
  activeBoardId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly threadRef: ScopedThreadRef | null;
  readonly scope: BrainstormScope;
  readonly activeBoardId: string;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const [asking, setAsking] = useState(false);
  const boards = useBrainstormStore((state) => state.boardsByProjectKey);
  const shells = useThreadShells();
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  const { openChat, openProjectChat } = useOpenBrainstormChat(environmentId, projectId);

  const onProject = scope.scopeKey === scope.projectKey;
  const chatTitle = scope.title || gt("New chat");
  const chatLabel = scope.isProjectThread || scope.threadId === null ? null : chatTitle;
  const crumbChat = scope.borrowsProject || !onProject ? chatLabel : null;
  const countOf = (scopeKey: string) => boards[scopeKey]?.boards.length ?? 0;

  const otherChats = Object.entries(boards)
    .flatMap(([scopeKey, canvas]) => {
      const { projectKey, threadId } = parseScopeKey(scopeKey);
      if (projectKey !== scope.projectKey || threadId === null) return [];
      if (threadId === scope.threadId || canvas.boards.length === 0) return [];
      const shell = shells.find(
        (entry) => entry.environmentId === environmentId && entry.id === threadId,
      );
      return [{ scopeKey, threadId: threadId as ThreadId, canvas, shell }];
    })
    .map((chat) => ({ ...chat, title: chat.shell?.title || chat.canvas.title || gt("Chat") }))
    .filter((chat) => chat.title.toLowerCase().includes(search.trim().toLowerCase()));
  const draftThreadIds = new Set(Object.values(drafts).map((draft) => draft.threadId));
  const openChats = otherChats.filter((chat) =>
    chat.shell ? chat.shell.archivedAt === null : draftThreadIds.has(chat.threadId),
  );
  const earlierChats = otherChats.filter((chat) => !openChats.includes(chat));

  const viewProject = (viewing: boolean) => {
    if (scope.threadKey) useBrainstormStore.getState().setViewingProject(scope.threadKey, viewing);
  };
  const transfer = (fromKey: string, toKey: string, boardId: string, keep: boolean) => {
    useBrainstormStore.getState().transferBoard(fromKey, toKey, boardId, {
      keep,
      title: scope.title,
    });
    toastManager.add({
      type: "success",
      title: keep
        ? gt("Added the board to this chat")
        : gt("Moved the board to the project canvas"),
    });
  };
  const askProject = async () => {
    setAsking(true);
    try {
      await openProjectChat(scope.projectKey);
    } finally {
      setAsking(false);
    }
  };

  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border/60 px-2">
        <Menu onOpenChange={(open) => !open && setSearch("")}>
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant="ghost"
                className="min-w-0 shrink justify-start"
                aria-label={gt("Switch canvas")}
              />
            }
          >
            <span className="flex min-w-0 items-center gap-1">
              <span className={crumbChat ? "truncate text-muted-foreground" : "truncate"}>
                {projectTitle}
              </span>
              {crumbChat ? (
                <>
                  <span className="text-muted-foreground">▸</span>
                  <span className="truncate">{crumbChat}</span>
                </>
              ) : null}
              <ChevronDownIcon className="size-3 shrink-0" />
            </span>
          </MenuTrigger>
          <MenuPopup align="start" className="w-72">
            <MenuSearchInput
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder={gt("Search chat canvases")}
              aria-label={gt("Search chat canvases")}
            />
            <MenuItem onClick={() => viewProject(true)}>
              <span className="min-w-0 flex-1 truncate">{gt("Project canvas")}</span>
              {onProject ? <CheckIcon className="size-3.5" /> : null}
            </MenuItem>
            {scope.chatKey ? (
              <MenuItem onClick={() => viewProject(false)}>
                <span className="min-w-0 flex-1 truncate">
                  {gt("This chat: {title}", { title: chatTitle })}
                </span>
                <span className="text-xs text-muted-foreground">
                  {countOf(scope.chatKey) || gt("no boards")}
                </span>
                {!onProject ? <CheckIcon className="size-3.5" /> : null}
              </MenuItem>
            ) : null}
            {openChats.length > 0 ? (
              <MenuGroup>
                <MenuSeparator />
                <MenuGroupLabel>
                  <T>Other chats</T>
                </MenuGroupLabel>
                {openChats.map((chat) => (
                  <MenuItem
                    key={chat.scopeKey}
                    onClick={() => {
                      const key = scopedThreadKey(scopeThreadRef(environmentId, chat.threadId));
                      useBrainstormStore.getState().setViewingProject(key, false);
                      void openChat(chat.threadId);
                    }}
                  >
                    {threadRuntimeIsActive(chat.shell?.runtime ?? null) ? (
                      <span
                        role="img"
                        className="size-1.5 shrink-0 rounded-full bg-success"
                        aria-label={gt("Running")}
                      />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {chat.canvas.boards.length}
                    </span>
                  </MenuItem>
                ))}
              </MenuGroup>
            ) : null}
            {earlierChats.length > 0 ? (
              <MenuGroup>
                <MenuSeparator />
                <MenuGroupLabel>
                  <T>Archived or deleted chats</T>
                </MenuGroupLabel>
                {earlierChats.map((chat) => (
                  <MenuItem
                    key={chat.scopeKey}
                    onClick={() => {
                      for (const board of chat.canvas.boards) {
                        useBrainstormStore
                          .getState()
                          .transferBoard(chat.scopeKey, scope.projectKey, board.id, {
                            keep: false,
                          });
                      }
                      viewProject(true);
                    }}
                  >
                    <ArrowUpFromLineIcon className="size-3.5" />
                    <span className="min-w-0 flex-1 truncate">
                      {gt("Move “{title}” to project", { title: chat.title })}
                    </span>
                  </MenuItem>
                ))}
              </MenuGroup>
            ) : null}
          </MenuPopup>
        </Menu>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!onProject && scope.chatKey ? (
            <Hint text={gt("Move this board to the project canvas")}>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => transfer(scope.scopeKey, scope.projectKey, activeBoardId, false)}
              >
                <ArrowUpFromLineIcon className="size-3" />
                <T>Move to project</T>
              </Button>
            </Hint>
          ) : null}
          {onProject && scope.chatKey && !scope.borrowsProject ? (
            <Hint text={gt("Use this board in this chat too. It is the same live design.")}>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => transfer(scope.projectKey, scope.chatKey!, activeBoardId, true)}
              >
                <CopyPlusIcon className="size-3" />
                <T>Add to this chat</T>
              </Button>
            </Hint>
          ) : null}
          {onProject && !scope.isProjectThread ? (
            <Button size="xs" variant="ghost" disabled={asking} onClick={() => void askProject()}>
              <MessagesSquareIcon className="size-3" />
              <T>Ask about this project</T>
            </Button>
          ) : null}
          {scope.chatKey && threadRef ? (
            <Hint
              text={
                scope.attached
                  ? gt("This chat’s agent is told about the canvas. Click to disconnect.")
                  : gt("Connect this canvas to the chat’s agent")
              }
            >
              <Button
                size="icon-xs"
                variant="ghost"
                aria-pressed={scope.attached}
                aria-label={gt("Canvas connected to this chat")}
                onClick={() =>
                  useBrainstormStore
                    .getState()
                    .setAttached(scope.chatKey!, !scope.attached, scope.title)
                }
              >
                {scope.attached ? (
                  <LinkIcon className="size-3.5 text-success" />
                ) : (
                  <UnlinkIcon className="size-3.5 text-muted-foreground" />
                )}
              </Button>
            </Hint>
          ) : null}
        </div>
      </div>

      {scope.borrowsProject && !scope.isProjectThread ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-3 py-1.5 text-2xs">
          <span className="min-w-0 truncate text-muted-foreground">
            <T>Showing the project canvas</T>
          </span>
          <Button
            size="xs"
            onClick={() => {
              useBrainstormStore.getState().startChatCanvas(scope.chatKey!, scope.title);
              viewProject(false);
            }}
          >
            <T>Start a board for this chat</T>
          </Button>
        </div>
      ) : null}
    </>
  );
}
