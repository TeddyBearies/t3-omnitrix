import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { ComposerHandleContext } from "~/composerHandleContext";
import { useThreadShell } from "~/state/entities";

import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";

/** The real T3 chat beside a board: same composer, models, approvals and plans. */
export function BrainstormChatDock({
  environmentId,
  threadId,
  onOpenChat,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpenChat: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const shell = useThreadShell(scopeThreadRef(environmentId, threadId));
  // Mounted in its own, unsliced render: inside a page transition the composer's editor can be
  // destroyed before it mounts, which crashes the view.
  const [mounted, setMounted] = useState<ThreadId | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync, react/set-state-in-effect -- the chat must render after the transition commits
  useEffect(() => setMounted(threadId), [threadId]);
  return (
    <div data-side-chat-pane={threadId} className="relative flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate text-xs font-medium">
          {shell?.title ?? gt("Chat")}
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt("Open as a full chat")}
                disabled={!shell}
                onClick={onOpenChat}
              />
            }
          >
            <ExternalLinkIcon />
          </TooltipTrigger>
          <TooltipPopup>{gt("Open as a full chat")}</TooltipPopup>
        </Tooltip>
        <Button variant="ghost" size="icon-xs" aria-label={gt("Hide chat")} onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {shell && mounted === threadId ? (
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              key={threadId}
              environmentId={environmentId}
              threadId={threadId}
              routeKind="server"
              // Diffs and terminals need the chat's own screen.
              embedded={{ openToolDiff: onOpenChat, runShellCommand: onOpenChat }}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      ) : (
        <p className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
          <Spinner className="size-3" />
          <T>Opening the chat…</T>
        </p>
      )}
      {/* The message box sits along the bottom; the watch waits above it. */}
      <span
        ref={keepClearOfWatch}
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-32"
      />
    </div>
  );
}
