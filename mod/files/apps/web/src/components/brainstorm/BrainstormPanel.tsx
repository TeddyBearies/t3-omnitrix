import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  DesktopOmnitrixClip,
  EnvironmentId,
  ExternalMcpStatusSnapshot,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, Var } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BrainCircuitIcon,
  CameraIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  GlobeIcon,
  LayersIcon,
  Link2Icon,
  Loader2Icon,
  Maximize2Icon,
  MessageSquarePlusIcon,
  MoreHorizontalIcon,
  Minimize2Icon,
  MonitorIcon,
  PlusIcon,
  RotateCwIcon,
  Settings2Icon,
  StickyNoteIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { useBrainstormRuntimeStore } from "~/browser/BrainstormBrowserHost";
import {
  BRAINSTORM_BOARD_PROVIDERS,
  brainstormRuntimeTabId,
  normalizeBrainstormUrlForKind,
  resolveActiveBoard,
  useBrainstormStore,
  type BrainstormBoardKind,
} from "~/brainstormStore";
import { readMediaPng } from "~/components/media/mediaContent";
import { requestOpenOmnitrixArtifacts } from "~/components/omnitrix/omnitrixArtifactsBus";
import { previewBridge } from "~/components/preview/previewBridge";
import type { ArtifactItem } from "~/components/projectArtifacts";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useSidebarPendingFileDropStore } from "~/sidebarPendingFileDropStore";
import { assetEnvironment } from "~/state/assets";
import { useProject, useThreadShell } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import type { Project } from "~/types";
import { toastManager } from "../ui/toast";
import { BrainstormArtifactsTray } from "./BrainstormArtifactsTray";
import { BRAINSTORM_BOARD_PRESETS, type BrainstormBoardPreset } from "./brainstormBoards";
import { parseScopeKey, readScope } from "./brainstormScopes";
import { BrainstormScopeBar } from "./BrainstormScopeBar";
import { useBrainstormScope } from "./useBrainstormScope";
import {
  appendBrainstormPrompt,
  base64ToUint8Array,
  BRAINSTORM_QUICK_PROMPTS,
  buildArtifactIdeationPrompt,
  brainstormSnapshotFolder,
  buildBrainstormSnapshotFilename,
  bytesToDataUrl,
} from "./brainstormPrompts";

function BoardKindIcon({
  kind,
  className,
}: {
  readonly kind: BrainstormBoardKind;
  readonly className?: string;
}) {
  switch (kind) {
    case "magicpath":
      return <BrainCircuitIcon className={className} />;
    case "local":
      return <MonitorIcon className={className} />;
    case "web":
      return <GlobeIcon className={className} />;
  }
}

interface BrainstormPanelProps {
  readonly threadRef?: ScopedThreadRef | null;
  /**
   * The chat this board talks to: drafts, snapshots and "send to Brainstorm" go there. It is
   * `threadRef` unless given, so the pop-up can name its own chat without moving the scope.
   */
  readonly chatRef?: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly visible: boolean;
  /** Inside the pop-up board, which picks the chat itself. */
  readonly standalone?: boolean;
  /** Where the page sits above the rest of the app. */
  readonly zIndex?: number;
  /** Lets the tray put an artifact or clip on the notes board too. */
  readonly onAddArtifactToNotes?: ((project: Project, item: ArtifactItem) => void) | undefined;
  readonly onAddClipToNotes?: ((clip: DesktopOmnitrixClip) => void) | undefined;
  /** Lets a snapshot of the page go straight onto the notes board. */
  readonly onSnapshotToNotes?: ((base64: string) => Promise<void> | void) | undefined;
}

export function BrainstormPanel({
  threadRef = null,
  chatRef: chatRefProp,
  environmentId,
  projectId,
  visible,
  standalone = false,
  zIndex,
  onAddArtifactToNotes,
  onAddClipToNotes,
  onSnapshotToNotes,
}: BrainstormPanelProps) {
  const projectRef = scopeProjectRef(environmentId, projectId);
  const chatRef = chatRefProp === undefined ? threadRef : chatRefProp;
  const scope = useBrainstormScope({ environmentId, projectId, threadRef });
  // The board store is keyed by whichever level is on screen.
  const projectKey = scope.scopeKey;
  const boardsByProjectKey = useBrainstormStore((state) => state.boardsByProjectKey);
  const urlByProjectKey = useBrainstormStore((state) => state.urlByProjectKey);
  const markBoardSlotActive = useBrainstormStore((state) => state.markBoardSlotActive);
  const addBoard = useBrainstormStore((state) => state.addBoard);
  const selectBoard = useBrainstormStore((state) => state.selectBoard);
  const updateBoardUrl = useBrainstormStore((state) => state.updateBoardUrl);
  const renameBoard = useBrainstormStore((state) => state.renameBoard);
  const removeBoard = useBrainstormStore((state) => state.removeBoard);
  const trayOpen = useBrainstormStore((state) => state.trayOpen);
  const setTrayOpen = useBrainstormStore((state) => state.setTrayOpen);
  const pendingAction = useBrainstormStore((state) => state.pendingAction);
  const consumePendingAction = useBrainstormStore((state) => state.consumePendingAction);

  const projectBoards = useMemo(
    () => readScope(boardsByProjectKey, urlByProjectKey, projectKey),
    [boardsByProjectKey, projectKey, urlByProjectKey],
  );
  const activeBoard = resolveActiveBoard(projectBoards);
  const shownChatId = parseScopeKey(projectKey).threadId;
  // In the pop-up the board you are on decides, even while it borrows the project's page.
  const filesChatId = standalone ? (threadRef?.threadId ?? null) : shownChatId;
  const snapshotScope = filesChatId === null ? "project" : `chat-${filesChatId.slice(0, 8)}`;
  const activeProvider = BRAINSTORM_BOARD_PROVIDERS[activeBoard.kind];
  const runtimeTabId = brainstormRuntimeTabId(projectKey, activeBoard.id);

  const runtimeState = useBrainstormRuntimeStore((state) => state.byTabId[runtimeTabId]);
  const maximized = useRightPanelStore(
    (state) =>
      threadRef !== null &&
      selectThreadRightPanelState(state.byThreadKey, threadRef).maximized === true,
  );
  const project = useProject(projectRef);
  const threadShell = useThreadShell(chatRef);
  const threadIsRunning = threadRuntimeIsActive(threadShell?.runtime ?? null);
  const preparedConnection = usePreparedConnection(environmentId);
  const httpBaseUrl =
    preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null;

  const listExternalMcp = useAtomCommand(serverEnvironment.externalMcpList, {
    reportFailure: false,
  });
  const startAuthCmd = useAtomCommand(serverEnvironment.externalMcpStartAuth, {
    reportFailure: false,
  });
  const writeFileCmd = useAtomCommand(projectEnvironment.writeFile, {
    reportFailure: false,
  });
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
  });

  const [mcpSnapshot, setMcpSnapshot] = useState<ExternalMcpStatusSnapshot | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [captureBusy, setCaptureBusy] = useState<"artifacts" | "chat" | "notes" | null>(null);
  const [trayBusyKey, setTrayBusyKey] = useState<string | null>(null);
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState(activeBoard.url);
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [trayRefreshNonce, setTrayRefreshNonce] = useState(0);
  const prevInFlightRef = useRef(0);

  const activeUrl = runtimeState?.url ?? activeBoard.url;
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- activates this board's persistent webview slot in the LRU host
  useEffect(() => {
    if (!visible) return;
    markBoardSlotActive({
      runtimeTabId,
      projectKey,
      boardId: activeBoard.id,
      kind: activeBoard.kind,
    });
  }, [activeBoard.id, activeBoard.kind, markBoardSlotActive, projectKey, runtimeTabId, visible]);

  // Opening Brainstorm in a chat connects it, unless the user has disconnected it before.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the connection once the saved canvases are known
  useEffect(() => {
    if (!visible || !scope.loaded || !scope.attachedUndecided || !scope.chatKey) return;
    useBrainstormStore.getState().setAttached(scope.chatKey, true, scope.title);
  }, [scope.attachedUndecided, scope.chatKey, scope.loaded, scope.title, visible]);

  // The saved title names the chat to the project's brainstorm chat, and after it is deleted.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the chat being renamed
  useEffect(() => {
    if (!visible || !scope.loaded || !scope.chatKey || !scope.title) return;
    const saved = useBrainstormStore.getState().boardsByProjectKey[scope.chatKey];
    if (!saved || saved.title === scope.title.slice(0, 200)) return;
    useBrainstormStore.getState().setAttached(scope.chatKey, saved.attached === true, scope.title);
  }, [scope.chatKey, scope.loaded, scope.title, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches MagicPath MCP connection state for the header status badge
  useEffect(() => {
    if (!visible) return;
    void refreshMcpStatus();
  }, [refreshMcpStatus, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls MagicPath MCP state while browser OAuth is pending or an agent turn is actively running
  useEffect(() => {
    if (!visible) return;
    const shouldPoll =
      mcpSnapshot?.state === "pending_auth" ||
      (mcpSnapshot?.state === "connected" && threadIsRunning);
    if (!shouldPoll) return;
    const intervalMs = mcpSnapshot?.state === "pending_auth" ? 2_000 : 2_500;
    const timer = window.setInterval(() => {
      void refreshMcpStatus();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [mcpSnapshot?.state, refreshMcpStatus, threadIsRunning, visible]);

  const activeThreadActivity =
    mcpSnapshot?.activeThreads.find((entry) => entry.threadId === chatRef?.threadId) ?? null;
  const inFlightCount = activeThreadActivity?.inFlightCount ?? 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers a single finite 350ms flash when a new MagicPath MCP tool call starts
  useEffect(() => {
    const prev = prevInFlightRef.current;
    prevInFlightRef.current = inFlightCount;
    if (inFlightCount <= prev) return;
    setFlashActive(true);
    const timer = window.setTimeout(() => setFlashActive(false), 350);
    return () => window.clearTimeout(timer);
  }, [inFlightCount]);

  const insertPromptIntoChat = useCallback(
    (addition: string, toastTitle?: string) => {
      if (!chatRef) return;
      const existing = readComposerDraftPrompt(chatRef) ?? "";
      const next = appendBrainstormPrompt(existing, addition);
      useComposerDraftStore.getState().setPrompt(chatRef, next);
      useBrainstormStore.getState().markStep("bring");
      if (toastTitle) {
        toastManager.add({ type: "success", title: toastTitle });
      }
    },
    [chatRef],
  );

  const dropWorkspaceImageToCanvas = useCallback(
    async (
      targetEnvId: EnvironmentId,
      workspaceRoot: string,
      relativePath: string,
      name: string,
    ) => {
      if (!isElectron || !previewBridge) {
        toastManager.add({
          type: "info",
          title: "Canvas drop needs the desktop app",
          description: "Use Ideate to reference this artifact in chat instead.",
        });
        return;
      }
      if (!httpBaseUrl) {
        toastManager.add({ type: "error", title: "Environment is still connecting" });
        return;
      }
      setTrayBusyKey(`artifact:${relativePath}`);
      try {
        const created = await createAssetUrl({
          environmentId: targetEnvId,
          input: {
            resource: {
              _tag: "draft-workspace-file",
              cwd: workspaceRoot,
              path: relativePath,
            },
          },
        });
        if (created._tag !== "Success") {
          const failure = squashAtomCommandFailure(created);
          throw failure instanceof Error ? failure : new Error("Could not load artifact image.");
        }
        const url = resolveAssetUrl(httpBaseUrl, created.value.relativeUrl);
        if (!url) throw new Error("Could not resolve artifact image URL.");
        const pngBlob = await readMediaPng(url);
        const dataUrl = bytesToDataUrl(new Uint8Array(await pngBlob.arrayBuffer()), "image/png");
        await previewBridge.pasteImageToTab({ tabId: runtimeTabId, dataUrl });
        useBrainstormStore.getState().markStep("bring");
        toastManager.add({
          type: "success",
          title: `Dropped ${name} onto ${activeBoard.title}`,
        });
      } catch (err) {
        toastManager.add({
          type: "error",
          title: "Could not drop image onto canvas",
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setTrayBusyKey(null);
      }
    },
    [activeBoard.title, createAssetUrl, httpBaseUrl, runtimeTabId],
  );

  const dropClipToCanvas = useCallback(
    async (clipId: string, label?: string) => {
      if (!isElectron || !previewBridge) {
        toastManager.add({ type: "info", title: "Canvas drop needs the desktop app" });
        return;
      }
      const readClips = window.desktopBridge?.omnitrix?.readClips;
      if (!readClips) {
        toastManager.add({ type: "error", title: "Clips bridge unavailable" });
        return;
      }
      setTrayBusyKey(`clip:${clipId}`);
      try {
        const contents = await readClips([clipId]);
        const imageFile = contents.files.find((file) => file.mimeType.startsWith("image/"));
        if (imageFile) {
          const dataUrl = bytesToDataUrl(new Uint8Array(imageFile.data), imageFile.mimeType);
          await previewBridge.pasteImageToTab({ tabId: runtimeTabId, dataUrl });
          useBrainstormStore.getState().markStep("bring");
          toastManager.add({
            type: "success",
            title: `Dropped ${label ?? imageFile.name} onto ${activeBoard.title}`,
          });
          return;
        }
        const text = contents.texts.filter(Boolean).join("\n\n").trim();
        if (text && chatRef) {
          insertPromptIntoChat(text, "Added clip text to chat draft");
          return;
        }
        toastManager.add({
          type: "error",
          title: text ? "Open a chat to use this text clip" : "Clip is no longer available",
        });
      } catch (err) {
        toastManager.add({
          type: "error",
          title: "Could not drop clip onto canvas",
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setTrayBusyKey(null);
      }
    },
    [activeBoard.title, insertPromptIntoChat, runtimeTabId, chatRef],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- executes pending Send-to-Brainstorm actions once the target board webview is attached and ready
  useEffect(() => {
    if (!visible || !chatRef || !pendingAction) return;
    const needsLiveWebview =
      isElectron &&
      ((pendingAction.kind === "drop-artifact" && pendingAction.isImage) ||
        pendingAction.kind === "drop-clip");
    if (needsLiveWebview && runtimeState?.ready !== true) return;
    const action = consumePendingAction(chatRef);
    if (!action) return;
    if (action.kind === "drop-artifact") {
      if (action.isImage && isElectron) {
        void dropWorkspaceImageToCanvas(
          action.environmentId as EnvironmentId,
          action.workspaceRoot,
          action.relativePath,
          action.name,
        );
      } else {
        const fullPath = `${action.workspaceRoot.replace(/\/+$/, "")}/${action.relativePath}`;
        insertPromptIntoChat(
          buildArtifactIdeationPrompt(fullPath, action.name),
          `Added @${action.name} to chat draft`,
        );
        setTrayOpen(true);
      }
      return;
    }
    if (action.kind === "drop-clip") {
      void dropClipToCanvas(action.clipId);
    }
  }, [
    consumePendingAction,
    dropClipToCanvas,
    dropWorkspaceImageToCanvas,
    insertPromptIntoChat,
    pendingAction,
    runtimeState?.ready,
    setTrayOpen,
    chatRef,
    visible,
  ]);

  const navigateTo = async (raw: string) => {
    const normalized = normalizeBrainstormUrlForKind(raw, activeBoard.kind);
    if (!normalized) {
      toastManager.add({
        type: "error",
        title: "Enter a valid http or https URL",
      });
      return;
    }
    updateBoardUrl(projectKey, activeBoard.id, normalized);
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

  const handleAddBoardPreset = (preset: BrainstormBoardPreset) => {
    const created = addBoard(projectKey, {
      kind: preset.kind,
      title: preset.title,
      url: preset.url,
    });
    setEditingUrl(false);
    setUrlDraft(created.url);
  };

  const handleCommitRename = () => {
    if (renamingBoardId) {
      renameBoard(projectKey, renamingBoardId, renameDraft);
    }
    setRenamingBoardId(null);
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

  const handleSnapshotToArtifacts = async () => {
    if (!isElectron || !previewBridge) return;
    if (!project) {
      toastManager.add({
        type: "error",
        title: "Open a project to save snapshots to Artifacts",
      });
      return;
    }
    setCaptureBusy("artifacts");
    try {
      const artifact = await previewBridge.captureScreenshot(runtimeTabId);
      const base64 = await previewBridge.readArtifactBase64(artifact.path);
      const relativePath = buildBrainstormSnapshotFilename(activeUrl, new Date(), snapshotScope);
      const saved = await writeFileCmd({
        environmentId: project.environmentId,
        input: {
          cwd: project.workspaceRoot,
          relativePath,
          contents: base64,
          encoding: "base64",
          keepExisting: true,
        },
      });
      if (saved._tag !== "Success") {
        const failure = squashAtomCommandFailure(saved);
        throw failure instanceof Error ? failure : new Error("Could not write snapshot artifact.");
      }
      setTrayRefreshNonce((n) => n + 1);
      useBrainstormStore.getState().markStep("keep");
      toastManager.add({
        type: "success",
        title: "Saved Brainstorm snapshot",
        description: relativePath,
        actionProps: {
          children: "Open Artifacts",
          onClick: () => requestOpenOmnitrixArtifacts(),
        },
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Could not save Brainstorm snapshot",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCaptureBusy(null);
    }
  };

  const handleSnapshotToNotes = async () => {
    if (!isElectron || !previewBridge || !onSnapshotToNotes) return;
    setCaptureBusy("notes");
    try {
      const artifact = await previewBridge.captureScreenshot(runtimeTabId);
      await onSnapshotToNotes(await previewBridge.readArtifactBase64(artifact.path));
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Could not add the snapshot to the notes",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCaptureBusy(null);
    }
  };

  const handleSnapToChat = async () => {
    if (!chatRef || !isElectron || !previewBridge) return;
    setCaptureBusy("chat");
    try {
      const artifact = await previewBridge.captureScreenshot(runtimeTabId);
      const base64 = await previewBridge.readArtifactBase64(artifact.path);
      const bytes = base64ToUint8Array(base64);
      const filename = buildBrainstormSnapshotFilename(activeUrl).replace(/^artifacts\//, "");
      const file = new File([Uint8Array.from(bytes)], filename, { type: "image/png" });
      useSidebarPendingFileDropStore.getState().queuePendingFileDrop({
        threadRef: chatRef,
        files: [file],
      });
      useBrainstormStore.getState().markStep("keep");
      toastManager.add({
        type: "success",
        title: "Attached Brainstorm snapshot to chat",
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Could not capture canvas snapshot",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCaptureBusy(null);
    }
  };

  const handleDropArtifact = (targetProject: Project, item: ArtifactItem) => {
    void dropWorkspaceImageToCanvas(
      targetProject.environmentId,
      targetProject.workspaceRoot,
      item.path,
      item.name,
    );
  };

  const handleIdeateArtifact = (targetProject: Project, item: ArtifactItem) => {
    const fullPath = `${targetProject.workspaceRoot.replace(/\/+$/, "")}/${item.path}`;
    insertPromptIntoChat(
      buildArtifactIdeationPrompt(fullPath, item.name),
      `Added @${item.name} to chat draft`,
    );
  };

  const handleDropClip = (clip: DesktopOmnitrixClip) => {
    void dropClipToCanvas(clip.id, clip.name || clip.preview);
  };

  const handleClipToChat = (clip: DesktopOmnitrixClip) => {
    if (!chatRef) return;
    if (clip.text && clip.text.trim().length > 0) {
      insertPromptIntoChat(clip.text, "Added clip text to chat draft");
      return;
    }
    const readClips = window.desktopBridge?.omnitrix?.readClips;
    if (!readClips) return;
    void readClips([clip.id]).then((contents) => {
      const files = contents.files.map(
        (file) => new File([new Uint8Array(file.data)], file.name, { type: file.mimeType }),
      );
      if (files.length > 0) {
        useSidebarPendingFileDropStore.getState().queuePendingFileDrop({
          threadRef: chatRef,
          files,
        });
        toastManager.add({ type: "success", title: "Attached clip to chat" });
        return;
      }
      const text = contents.texts.filter(Boolean).join("\n\n").trim();
      if (text) insertPromptIntoChat(text, "Added clip text to chat draft");
    });
  };

  const connected = mcpSnapshot?.state === "connected";
  const pendingAuth = mcpSnapshot?.state === "pending_auth";
  const activeOnThread = activeThreadActivity !== null;
  const isMagicPathBoard = activeProvider.supportsMcp;
  // A chat's only board keeps its tab, so it can be closed to return to the project canvas.
  const hasMultipleBoards = projectBoards.boards.length > 1 || projectKey !== scope.projectKey;

  const addBoardMenu = (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            title="Add Brainstorm board (MagicPath, Local Canvas, FigJam, Excalidraw)"
            aria-label="Add Brainstorm board"
          />
        }
      >
        <PlusIcon className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="start">
        {BRAINSTORM_BOARD_PRESETS.map((preset) => (
          <MenuItem key={preset.id} onClick={() => handleAddBoardPreset(preset)}>
            <div className="flex items-start gap-2">
              <BoardKindIcon kind={preset.kind} className="mt-0.5 size-3.5 shrink-0 opacity-80" />
              <div className="flex flex-col">
                <span className="text-xs font-medium">{preset.title}</span>
                <span className="text-[11px] text-muted-foreground">{preset.description}</span>
              </div>
            </div>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-brainstorm-panel>
      {project && !standalone ? (
        <BrainstormScopeBar
          environmentId={environmentId}
          projectId={projectId}
          projectTitle={project.title}
          threadRef={threadRef}
          scope={scope}
          activeBoardId={activeBoard.id}
        />
      ) : null}
      <div className="@container flex min-h-9 shrink-0 flex-wrap items-center gap-1.5 border-b border-border/70 bg-card/80 px-2 py-1">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md border transition-[transform,opacity,background-color,border-color] duration-300",
            flashActive && isMagicPathBoard && "scale-110 opacity-100",
            isMagicPathBoard
              ? activeOnThread
                ? "border-amber-400/70 bg-amber-500/20 text-amber-500"
                : "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400"
              : activeBoard.kind === "local"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-border bg-muted/60 text-foreground",
          )}
          title={`Brainstorm (${activeProvider.label})`}
        >
          <BoardKindIcon kind={activeBoard.kind} className="size-3.5" />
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

        {/* A narrow panel gives the address its own row rather than squeezing it away. */}
        <form
          onSubmit={handleSubmitUrl}
          className="min-w-0 flex-1 @max-xl:order-last @max-xl:basis-full"
        >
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
            placeholder={activeProvider.placeholder}
            className="h-6 w-full truncate rounded-md border border-border/70 bg-background/80 px-2 text-xs text-foreground outline-none focus:border-amber-500/60"
          />
        </form>

        {isMagicPathBoard && !standalone ? (
          connected ? (
            <Link
              to="/settings/omnitrix"
              hash="omnitrix-brainstorm"
              className={cn(
                "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-semibold transition-[transform,opacity,background-color,border-color] duration-300",
                flashActive && "scale-105",
                activeOnThread
                  ? "border-amber-400/70 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400",
              )}
              title="Your AI can draw on MagicPath — manage access in Settings → Omnitrix → Connections"
            >
              <CheckCircle2Icon className="size-3" />
              <span>
                {activeOnThread
                  ? inFlightCount > 1
                    ? `Drawing · ${inFlightCount}`
                    : "Drawing"
                  : "AI ready"}
              </span>
            </Link>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleStartAuth()}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/12 px-2 text-[10px] font-semibold text-amber-700 hover:bg-amber-500/20 disabled:opacity-60 dark:text-amber-300"
              title="Sign in to MagicPath so your AI can draw here"
            >
              {pendingAuth || authBusy ? (
                <Loader2Icon className="size-3 animate-spin" />
              ) : (
                <Link2Icon className="size-3" />
              )}
              <span>{pendingAuth ? "Signing in..." : "Let AI draw"}</span>
            </button>
          )
        ) : (
          <span
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-semibold",
              activeBoard.kind === "local"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-border bg-muted/50 text-muted-foreground",
            )}
            title={`${activeProvider.label} isolated session partition`}
          >
            {activeProvider.shortLabel}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          {chatRef && !standalone ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    title="Quick Brainstorm prompts"
                    aria-label="Quick Brainstorm prompts"
                  />
                }
              >
                <ZapIcon className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end">
                {BRAINSTORM_QUICK_PROMPTS.map((item) => (
                  <MenuItem
                    key={item.id}
                    onClick={() => insertPromptIntoChat(item.prompt, `Inserted "${item.label}"`)}
                  >
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">{item.label}</span>
                      <span className="text-[11px] text-muted-foreground">{item.description}</span>
                    </div>
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          ) : null}

          {isElectron ? (
            <Menu>
              <MenuTrigger
                render={<Button size="xs" variant="ghost" disabled={captureBusy !== null} />}
              >
                {captureBusy === null ? (
                  <CameraIcon className="size-3.5" />
                ) : (
                  <Loader2Icon className="size-3.5 animate-spin" />
                )}
                <T>Snapshot</T>
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  disabled={project === null}
                  onClick={() => void handleSnapshotToArtifacts()}
                >
                  <CameraIcon />
                  <T>Save to the project's artifacts</T>
                </MenuItem>
                {onSnapshotToNotes ? (
                  <MenuItem onClick={() => void handleSnapshotToNotes()}>
                    <StickyNoteIcon />
                    <T>Add to the notes</T>
                  </MenuItem>
                ) : null}
                {chatRef ? (
                  <MenuItem onClick={() => void handleSnapToChat()}>
                    <MessageSquarePlusIcon />
                    <T>Attach to the chat</T>
                  </MenuItem>
                ) : null}
              </MenuPopup>
            </Menu>
          ) : null}

          <Button
            size="xs"
            variant={trayOpen ? "secondary" : "ghost"}
            onClick={() => setTrayOpen(!trayOpen)}
            aria-pressed={trayOpen}
          >
            <LayersIcon className="size-3.5" />
            <T>Files</T>
          </Button>

          {threadRef && !standalone ? (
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
          ) : null}
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="ghost" />}>
              <MoreHorizontalIcon className="size-3.5" />
              <T>More</T>
            </MenuTrigger>
            <MenuPopup align="end">
              {!hasMultipleBoards
                ? BRAINSTORM_BOARD_PRESETS.map((preset) => (
                    <MenuItem key={preset.id} onClick={() => handleAddBoardPreset(preset)}>
                      <BoardKindIcon kind={preset.kind} />
                      <T>
                        Add a <Var>{preset.title}</Var> board
                      </T>
                    </MenuItem>
                  ))
                : null}
              <MenuItem onClick={() => void ensureLocalApi().shell.openExternal(activeUrl)}>
                <ExternalLinkIcon />
                <T>Open in your browser</T>
              </MenuItem>
              <MenuItem render={<Link to="/settings/omnitrix" hash="omnitrix-brainstorm" />}>
                <Settings2Icon />
                <T>Brainstorm settings</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {hasMultipleBoards ? (
        <div
          role="tablist"
          aria-label="Brainstorm boards"
          className="flex h-7 shrink-0 items-center gap-1 overflow-x-auto border-b border-border/60 bg-muted/25 px-2"
        >
          {projectBoards.boards.map((board) => {
            const selected = board.id === activeBoard.id;
            const isRenaming = renamingBoardId === board.id;
            return (
              <div
                key={board.id}
                role="tab"
                aria-selected={selected}
                className={cn(
                  "group inline-flex h-5.5 max-w-[160px] shrink-0 items-center gap-1 rounded border px-1.5 text-[11px] transition-colors",
                  selected
                    ? "border-amber-500/45 bg-background font-medium text-foreground shadow-2xs"
                    : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <BoardKindIcon kind={board.kind} className="size-3 shrink-0 opacity-80" />
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    value={renameDraft}
                    onChange={(event) => setRenameDraft(event.currentTarget.value)}
                    onBlur={handleCommitRename}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") handleCommitRename();
                      if (event.key === "Escape") setRenamingBoardId(null);
                    }}
                    aria-label="Rename Brainstorm board"
                    className="w-24 bg-transparent text-[11px] text-foreground outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingUrl(false);
                      selectBoard(projectKey, board.id);
                    }}
                    onDoubleClick={() => {
                      setRenamingBoardId(board.id);
                      setRenameDraft(board.title);
                    }}
                    title={`${board.title} — ${board.url} (double-click to rename)`}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {board.title}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeBoard(projectKey, board.id)}
                  aria-label={`Close ${board.title}`}
                  className="flex size-3.5 shrink-0 items-center justify-center rounded opacity-60 hover:bg-accent hover:opacity-100"
                >
                  <XIcon className="size-2.5" />
                </button>
              </div>
            );
          })}
          {addBoardMenu}
        </div>
      ) : null}

      {isMagicPathBoard && !connected && !bannerDismissed && !standalone ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/8 px-3 py-1.5 text-[11px]">
          <span className="min-w-48 flex-1 text-foreground">
            Sign in to MagicPath once and your AI can draw designs here while you watch.
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="xs" disabled={authBusy} onClick={() => void handleStartAuth()}>
              {pendingAuth ? "Re-open sign-in" : "Sign in to MagicPath"}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setBannerDismissed(true)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {isElectron ? (
          <BrowserSurfaceSlot
            tabId={runtimeTabId}
            visible={visible}
            {...(zIndex === undefined ? {} : { zIndex })}
            className="relative min-h-0 flex-1 bg-background"
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/10 text-amber-500">
              <BoardKindIcon kind={activeBoard.kind} className="size-6" />
            </span>
            <div className="max-w-sm space-y-1">
              <h3 className="text-sm font-semibold text-foreground">
                Brainstorm · {activeBoard.title}
              </h3>
              <p className="text-xs text-muted-foreground">
                {isMagicPathBoard
                  ? "Designs open in a browser tab here. Your AI can still draw on MagicPath once you sign in."
                  : "Open this board in a new tab, or use the desktop app to see it inside T3."}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" onClick={() => void ensureLocalApi().shell.openExternal(activeUrl)}>
                <ExternalLinkIcon className="size-3.5" />
                Open {activeBoard.title}
              </Button>
              {isMagicPathBoard && !connected ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={authBusy}
                  onClick={() => void handleStartAuth()}
                >
                  <Link2Icon className="size-3.5" />
                  Let AI draw on MagicPath
                </Button>
              ) : null}
            </div>
          </div>
        )}

        {trayOpen ? (
          <BrainstormArtifactsTray
            environmentId={environmentId}
            project={project}
            busyKey={trayBusyKey}
            refreshNonce={trayRefreshNonce}
            onClose={() => setTrayOpen(false)}
            onDropArtifact={handleDropArtifact}
            onIdeateArtifact={chatRef ? handleIdeateArtifact : undefined}
            onDropClip={handleDropClip}
            onClipToChat={chatRef ? handleClipToChat : undefined}
            onAddArtifactToNotes={onAddArtifactToNotes}
            onAddClipToNotes={onAddClipToNotes}
            boardFolder={brainstormSnapshotFolder(snapshotScope)}
            chatRef={chatRef}
            scopeLabel={snapshotScope === "project" ? "This board" : "This chat"}
          />
        ) : null}
      </div>
    </div>
  );
}
