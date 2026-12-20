import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ExternalMcpStatusSnapshot,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BrainCircuitIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  Link2Icon,
  Loader2Icon,
  Maximize2Icon,
  Minimize2Icon,
  RotateCwIcon,
  Settings2Icon,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { useBrainstormRuntimeStore } from "~/browser/BrainstormBrowserHost";
import {
  brainstormRuntimeTabId,
  DEFAULT_BRAINSTORM_URL,
  normalizeBrainstormUrl,
  useBrainstormStore,
} from "~/brainstormStore";
import { previewBridge } from "~/components/preview/previewBridge";
import { Button } from "~/components/ui/button";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../ui/toast";

interface BrainstormPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly visible: boolean;
}

export function BrainstormPanel({
  threadRef,
  environmentId,
  projectId,
  visible,
}: BrainstormPanelProps) {
  const projectKey = `${environmentId}:${projectId ?? "global"}`;
  const runtimeTabId = brainstormRuntimeTabId(projectKey);
  const savedUrl = useBrainstormStore(
    (state) => state.urlByProjectKey[projectKey] ?? DEFAULT_BRAINSTORM_URL,
  );
  const setProjectUrl = useBrainstormStore((state) => state.setProjectUrl);
  const markBoardActive = useBrainstormStore((state) => state.markBoardActive);
  const runtimeState = useBrainstormRuntimeStore((state) => state.byTabId[runtimeTabId]);
  const maximized = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).maximized === true,
  );

  const listExternalMcp = useAtomCommand(serverEnvironment.externalMcpList, {
    reportFailure: false,
  });
  const startAuthCmd = useAtomCommand(serverEnvironment.externalMcpStartAuth, {
    reportFailure: false,
  });

  const [mcpSnapshot, setMcpSnapshot] = useState<ExternalMcpStatusSnapshot | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState(savedUrl);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const activeUrl = runtimeState?.url ?? savedUrl;
  const displayUrl = editingUrl ? urlDraft : activeUrl;

  const refreshMcpStatus = useCallback(async () => {
    try {
      const res = await listExternalMcp({ environmentId, input: {} });
      if (res._tag === "Success") {
        setMcpSnapshot(res.value.providers.find((entry) => entry.id === "magicpath") ?? null);
      }
    } catch {
      // Ignore transient status failures while panel is open.
    }
  }, [environmentId, listExternalMcp]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- activates this project's persistent webview slot in the LRU host
  useEffect(() => {
    if (!visible) return;
    markBoardActive(projectKey);
  }, [markBoardActive, projectKey, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches MagicPath MCP connection state for the header status badge
  useEffect(() => {
    if (!visible) return;
    void refreshMcpStatus();
  }, [refreshMcpStatus, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls MagicPath MCP state only while browser OAuth sign-in is pending
  useEffect(() => {
    if (!visible || mcpSnapshot?.state !== "pending_auth") return;
    const timer = window.setInterval(() => {
      void refreshMcpStatus();
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [mcpSnapshot?.state, refreshMcpStatus, visible]);

  const navigateTo = async (raw: string) => {
    const normalized = normalizeBrainstormUrl(raw);
    if (!normalized) {
      toastManager.add({
        type: "error",
        title: "Enter a valid http or https URL",
      });
      return;
    }
    setProjectUrl(projectKey, normalized);
    setUrlDraft(normalized);
    setEditingUrl(false);
    if (isElectron && previewBridge) {
      await previewBridge.navigate(runtimeTabId, normalized).catch(() => undefined);
    }
  };

  const handleSubmitUrl = (event: FormEvent) => {
    event.preventDefault();
    void navigateTo(urlDraft);
  };

  const handleStartAuth = async () => {
    setAuthBusy(true);
    try {
      const callbackOrigin =
        !isElectron && typeof window !== "undefined" ? window.location.origin : undefined;
      const started = await startAuthCmd({
        environmentId,
        input: {
          id: "magicpath",
          ...(callbackOrigin ? { callbackOrigin } : {}),
        },
      });
      if (started._tag !== "Success") {
        const failure = squashAtomCommandFailure(started);
        toastManager.add({
          type: "error",
          title: "Could not start MagicPath sign-in",
          description: failure instanceof Error ? failure.message : undefined,
        });
        return;
      }
      await ensureLocalApi().shell.openExternal(started.value.authorizationUrl);
      await refreshMcpStatus();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Could not start MagicPath sign-in",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const connected = mcpSnapshot?.state === "connected";
  const pendingAuth = mcpSnapshot?.state === "pending_auth";
  const activeOnThread = Boolean(
    mcpSnapshot?.activeThreads.some((entry) => entry.threadId === threadRef.threadId),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-brainstorm-panel>
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/70 bg-card/80 px-2">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md border",
            activeOnThread
              ? "border-amber-400/70 bg-amber-500/20 text-amber-500"
              : "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400",
          )}
          title="Brainstorm (MagicPath)"
        >
          <BrainCircuitIcon className="size-3.5" />
        </span>

        {isElectron ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={!runtimeState?.canGoBack}
              onClick={() => void previewBridge?.goBack(runtimeTabId)}
              title="Back"
              aria-label="Back"
            >
              <ArrowLeftIcon className="size-3.5" />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={!runtimeState?.canGoForward}
              onClick={() => void previewBridge?.goForward(runtimeTabId)}
              title="Forward"
              aria-label="Forward"
            >
              <ArrowRightIcon className="size-3.5" />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => void previewBridge?.refresh(runtimeTabId)}
              title="Reload canvas"
              aria-label="Reload canvas"
            >
              <RotateCwIcon className={cn("size-3.5", runtimeState?.loading && "animate-spin")} />
            </Button>
          </div>
        ) : null}

        <form onSubmit={handleSubmitUrl} className="min-w-0 flex-1">
          <input
            type="text"
            value={displayUrl}
            onFocus={() => {
              setUrlDraft(activeUrl);
              setEditingUrl(true);
            }}
            onBlur={() => setEditingUrl(false)}
            onChange={(event) => setUrlDraft(event.target.value)}
            aria-label="Brainstorm board URL"
            placeholder={DEFAULT_BRAINSTORM_URL}
            className="h-6 w-full truncate rounded-md border border-border/70 bg-background/80 px-2 text-xs text-foreground outline-none focus:border-amber-500/60"
          />
        </form>

        {connected ? (
          <Link
            to="/settings/omnitrix"
            hash="omnitrix-brainstorm"
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-semibold transition-colors",
              activeOnThread
                ? "border-amber-400/70 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400",
            )}
            title="MagicPath MCP connected — manage agent access in Settings → Omnitrix → Connections"
          >
            <CheckCircle2Icon className="size-3" />
            <span>{activeOnThread ? "Drawing" : "MCP"}</span>
          </Link>
        ) : (
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void handleStartAuth()}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/12 px-2 text-[10px] font-semibold text-amber-700 hover:bg-amber-500/20 disabled:opacity-60 dark:text-amber-300"
            title="Sign in to MagicPath to link all coding agents"
          >
            {pendingAuth || authBusy ? (
              <Loader2Icon className="size-3 animate-spin" />
            ) : (
              <Link2Icon className="size-3" />
            )}
            <span>{pendingAuth ? "Authorizing..." : "Connect MCP"}</span>
          </button>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => void ensureLocalApi().shell.openExternal(activeUrl)}
            title="Open in external browser"
            aria-label="Open in external browser"
          >
            <ExternalLinkIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => useRightPanelStore.getState().setMaximized(threadRef, !maximized)}
            title={maximized ? "Exit full-canvas focus" : "Full-canvas focus"}
            aria-label={maximized ? "Exit full-canvas focus" : "Full-canvas focus"}
          >
            {maximized ? (
              <Minimize2Icon className="size-3.5" />
            ) : (
              <Maximize2Icon className="size-3.5" />
            )}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            render={<Link to="/settings/omnitrix" hash="omnitrix-brainstorm" />}
            title="Brainstorm settings"
            aria-label="Brainstorm settings"
          >
            <Settings2Icon className="size-3.5" />
          </Button>
        </div>
      </div>

      {!connected && !bannerDismissed ? (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/8 px-3 py-1.5 text-[11px]">
          <span className="min-w-0 truncate text-foreground">
            Sign in once to let Antigravity, Codex, Claude, OpenCode &amp; Cursor draw live on this
            canvas.
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="xs"
              disabled={authBusy}
              onClick={() => void handleStartAuth()}
            >
              {pendingAuth ? "Re-open sign-in" : "Sign in to MagicPath"}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setBannerDismissed(true)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      {isElectron ? (
        <BrowserSurfaceSlot
          tabId={runtimeTabId}
          visible={visible}
          className="relative min-h-0 flex-1 bg-background"
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/10 text-amber-500">
            <BrainCircuitIcon className="size-6" />
          </span>
          <div className="max-w-sm space-y-1">
            <h3 className="text-sm font-semibold text-foreground">Brainstorm Canvas</h3>
            <p className="text-xs text-muted-foreground">
              Open MagicPath in your browser alongside this thread. Your connected coding agents
              still draw and read designs live through MagicPath MCP.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              size="sm"
              onClick={() => void ensureLocalApi().shell.openExternal(activeUrl)}
            >
              <ExternalLinkIcon className="size-3.5" />
              Open MagicPath Board
            </Button>
            {!connected ? (
              <Button
                size="sm"
                variant="outline"
                disabled={authBusy}
                onClick={() => void handleStartAuth()}
              >
                <Link2Icon className="size-3.5" />
                Sign in to MagicPath MCP
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
