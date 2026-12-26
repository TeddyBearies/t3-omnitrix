import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  DesktopOmnitrixClip,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BrainCircuitIcon,
  CameraIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  LayersIcon,
  Loader2Icon,
  MessageSquarePlusIcon,
  MonitorIcon,
  PencilIcon,
  PlusIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";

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
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { readComposerImageBytes } from "~/components/chat/composerAttachmentFiles";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { dataUrlToFile, readFileAsDataUrl } from "~/lib/imageCompression";
import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { useSidebarPendingFileDropStore } from "~/sidebarPendingFileDropStore";
import { assetEnvironment } from "~/state/assets";
import { useProject } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import type { Project } from "~/types";
import { toastManager } from "../ui/toast";
import { numberedPicture } from "./boardMarks";
import { BrainstormArtifactsTray } from "./BrainstormArtifactsTray";
import { BRAINSTORM_BOARD_PRESETS } from "./brainstormBoards";
import { readScope } from "./brainstormScopes";
import { useBrainstormScope } from "./useBrainstormScope";
import {
  appendBrainstormPrompt,
  base64ToUint8Array,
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

function Hint({ text, children }: { readonly text: ReactNode; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipPopup side="bottom">{text}</TooltipPopup>
    </Tooltip>
  );
}

interface BrainstormPanelProps {
  /** The chat whose board is on screen, or `null` for the project's. */
  readonly threadRef: ScopedThreadRef | null;
  /** The chat this board talks to: drafts, snapshots and files sent to the board go there. */
  readonly chatRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly visible: boolean;
  /** Where the page sits above the rest of the app. */
  readonly zIndex?: number;
  /** Lets the tray list an artifact or clip in the brief too. */
  readonly onAddArtifactToBrief?: ((project: Project, item: ArtifactItem) => void) | undefined;
  readonly onAddClipToBrief?: ((clip: DesktopOmnitrixClip) => void) | undefined;
  /** Lets a snapshot of the page go straight into the brief. */
  readonly onSnapshotToBrief?: ((base64: string) => Promise<void> | void) | undefined;
  /** The started chat that marks drawn on the page are sent to, if there is one. */
  readonly markupRef?: ScopedThreadRef | null | undefined;
  /** The marks are now in that chat's message box. */
  readonly onMarkedUp?: (() => void) | undefined;
}

/** The design surface of the pop-up: the MagicPath page, its address and its files. */
export function BrainstormPanel({
  threadRef,
  chatRef,
  environmentId,
  projectId,
  visible,
  zIndex,
  onAddArtifactToBrief,
  onAddClipToBrief,
  onSnapshotToBrief,
  markupRef = null,
  onMarkedUp,
}: BrainstormPanelProps) {
  const gt = useGT();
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

  const projectBoards = readScope(boardsByProjectKey, urlByProjectKey, projectKey);
  const activeBoard = resolveActiveBoard(projectBoards);
  // The board you are on decides which files are its own, even while it borrows the project's page.
  const filesChatId = threadRef?.threadId ?? null;
  const snapshotScope = filesChatId === null ? "project" : `chat-${filesChatId.slice(0, 8)}`;
  const activeProvider = BRAINSTORM_BOARD_PROVIDERS[activeBoard.kind];
  const runtimeTabId = brainstormRuntimeTabId(projectKey, activeBoard.id);

  const runtimeState = useBrainstormRuntimeStore((state) => state.byTabId[runtimeTabId]);
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const preparedConnection = usePreparedConnection(environmentId);
  const httpBaseUrl =
    preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null;

  const writeFileCmd = useAtomCommand(projectEnvironment.writeFile, {
    reportFailure: false,
  });
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
  });

  const [captureBusy, setCaptureBusy] = useState<"artifacts" | "chat" | "brief" | null>(null);
  const [trayBusyKey, setTrayBusyKey] = useState<string | null>(null);
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState(activeBoard.url);
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [trayRefreshNonce, setTrayRefreshNonce] = useState(0);

  const activeUrl = runtimeState?.url ?? activeBoard.url;
  const displayUrl = editingUrl ? urlDraft : activeUrl;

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

  const insertPromptIntoChat = useStableCallback((addition: string, toastTitle?: string) => {
    if (!chatRef) return;
    const existing = readComposerDraftPrompt(chatRef) ?? "";
    const next = appendBrainstormPrompt(existing, addition);
    useComposerDraftStore.getState().setPrompt(chatRef, next);
    if (toastTitle) {
      toastManager.add({ type: "success", title: toastTitle });
    }
  });

  const dropWorkspaceImageToCanvas = useStableCallback(
    async (
      targetEnvId: EnvironmentId,
      workspaceRoot: string,
      relativePath: string,
      name: string,
    ) => {
      if (!isElectron || !previewBridge) {
        toastManager.add({
          type: "info",
          title: gt("Dropping onto the page needs the desktop app"),
          description: gt("Use Ask about it to mention the file in the chat instead."),
        });
        return;
      }
      if (!httpBaseUrl) {
        toastManager.add({ type: "error", title: gt("Still connecting") });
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
          throw failure instanceof Error ? failure : new Error(gt("Could not load that picture."));
        }
        const url = resolveAssetUrl(httpBaseUrl, created.value.relativeUrl);
        if (!url) throw new Error(gt("Could not load that picture."));
        const pngBlob = await readMediaPng(url);
        const dataUrl = bytesToDataUrl(new Uint8Array(await pngBlob.arrayBuffer()), "image/png");
        await previewBridge.pasteImageToTab({ tabId: runtimeTabId, dataUrl });
        toastManager.add({
          type: "success",
          title: gt("Dropped {name} onto {board}", { name, board: activeBoard.title }),
        });
      } catch (err) {
        toastManager.add({
          type: "error",
          title: gt("Could not drop that picture"),
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setTrayBusyKey(null);
      }
    },
  );

  const dropClipToCanvas = useStableCallback(async (clipId: string, label?: string) => {
    if (!isElectron || !previewBridge) {
      toastManager.add({ type: "info", title: gt("Dropping onto the page needs the desktop app") });
      return;
    }
    const readClips = window.desktopBridge?.omnitrix?.readClips;
    if (!readClips) {
      toastManager.add({ type: "error", title: gt("Clips are not available here") });
      return;
    }
    setTrayBusyKey(`clip:${clipId}`);
    try {
      const contents = await readClips([clipId]);
      const imageFile = contents.files.find((file) => file.mimeType.startsWith("image/"));
      if (imageFile) {
        const dataUrl = bytesToDataUrl(new Uint8Array(imageFile.data), imageFile.mimeType);
        await previewBridge.pasteImageToTab({ tabId: runtimeTabId, dataUrl });
        toastManager.add({
          type: "success",
          title: gt("Dropped {name} onto {board}", {
            name: label ?? imageFile.name,
            board: activeBoard.title,
          }),
        });
        return;
      }
      const text = contents.texts.filter(Boolean).join("\n\n").trim();
      if (text && chatRef) {
        insertPromptIntoChat(text, gt("Added the clip to the chat box"));
        return;
      }
      toastManager.add({
        type: "error",
        title: text ? gt("Open a chat to use this clip") : gt("That clip is gone"),
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not drop that clip"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTrayBusyKey(null);
    }
  });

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
          gt("Added {name} to the chat box", { name: action.name }),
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
    gt,
  ]);

  const navigateTo = async (raw: string) => {
    const normalized = normalizeBrainstormUrlForKind(raw, activeBoard.kind);
    if (!normalized) {
      toastManager.add({ type: "error", title: gt("Enter a web address (http or https)") });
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

  const addAnotherBoard = () => {
    const preset = BRAINSTORM_BOARD_PRESETS[0]!;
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

  const handleSnapshotToArtifacts = async () => {
    if (!isElectron || !previewBridge) return;
    if (!project) {
      toastManager.add({
        type: "error",
        title: gt("Open a project to save snapshots"),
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
        throw failure instanceof Error ? failure : new Error(gt("Could not write the snapshot."));
      }
      setTrayRefreshNonce((n) => n + 1);
      toastManager.add({
        type: "success",
        title: gt("Saved the snapshot"),
        description: relativePath,
        actionProps: {
          children: gt("Open Artifacts"),
          onClick: () => requestOpenOmnitrixArtifacts(),
        },
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not save the snapshot"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCaptureBusy(null);
    }
  };

  const handleSnapshotToBrief = async () => {
    if (!isElectron || !previewBridge || !onSnapshotToBrief) return;
    setCaptureBusy("brief");
    try {
      const artifact = await previewBridge.captureScreenshot(runtimeTabId);
      await onSnapshotToBrief(await previewBridge.readArtifactBase64(artifact.path));
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not add the snapshot to the brief"),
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
      toastManager.add({
        type: "success",
        title: gt("Attached the snapshot to the chat"),
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not take the snapshot"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCaptureBusy(null);
    }
  };

  const [marking, setMarking] = useState(false);
  /** The annotation tool open on a page, so it can be closed again. */
  const marks = useRef<{ cancelled: boolean; readonly tabId: string } | null>(null);
  const addPreviewAnnotation = useComposerDraftStore((state) => state.addPreviewAnnotation);
  const addImage = useComposerDraftStore((state) => state.addImage);

  const stopMarking = useStableCallback(() => {
    const open = marks.current;
    if (open === null) return;
    open.cancelled = true;
    marks.current = null;
    setMarking(false);
    void previewBridge?.cancelPickElement(open.tabId).catch(() => undefined);
  });

  // Leaving this page, or the board, puts the tool away.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the tool in the page when the page changes or goes away
  useEffect(
    () => () => {
      if (marks.current?.tabId === runtimeTabId) stopMarking();
    },
    [runtimeTabId, stopMarking],
  );

  // Escape puts the tool away before it closes anything else on the board.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for Escape while marking
  useEffect(() => {
    if (!marking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      stopMarking();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [marking, stopMarking]);

  const handleMarkUp = async () => {
    if (!previewBridge || !markupRef) return;
    if (marks.current !== null) {
      stopMarking();
      return;
    }
    const tool = { cancelled: false, tabId: runtimeTabId };
    marks.current = tool;
    setMarking(true);
    const close = () => {
      if (marks.current !== tool) return;
      marks.current = null;
      setMarking(false);
    };
    try {
      // The marks are looked over in the message box first, so the tool only offers Attach.
      await previewBridge.setAnnotationSendEnabled(tool.tabId, false);
      if (tool.cancelled) return;
      const page = document.querySelector<
        HTMLElement & { executeJavaScript: (code: string) => Promise<unknown> }
      >(`[data-brainstorm-viewport="${CSS.escape(tool.tabId)}"] webview`);
      // Key presses only reach the tool once the page itself has the focus.
      page?.focus();
      const result = await previewBridge.pickElement(tool.tabId);
      if (!result || tool.cancelled) return;
      close();
      const { annotation } = result;

      // The whole page with numbered marks; the tool's own crop if that cannot be made.
      let picture = annotation.screenshot?.dataUrl ?? "";
      let size = annotation.screenshot;
      try {
        const pageWidth = Number(await page?.executeJavaScript("window.innerWidth"));
        if (!(pageWidth > 0)) throw new Error("No page width");
        const shot = await previewBridge.captureScreenshot(tool.tabId);
        const bytes = base64ToUint8Array(await previewBridge.readArtifactBase64(shot.path));
        const numbered = await numberedPicture(
          new Blob([Uint8Array.from(bytes)], { type: "image/png" }),
          pageWidth,
          annotation,
        );
        picture = await readFileAsDataUrl(numbered.picture);
        size = {
          dataUrl: picture,
          width: numbered.width,
          height: numbered.height,
          cropRect: { x: 0, y: 0, width: numbered.width, height: numbered.height },
        };
      } catch {
        // The tool's crop, if it took one, still goes with the note.
      }

      addPreviewAnnotation(markupRef, { ...annotation, screenshot: size });
      if (picture !== "") {
        const file = dataUrlToFile(picture, `board-marks-${annotation.id}.png`, "image/png");
        await readComposerImageBytes(file);
        addImage(markupRef, {
          type: "image",
          id: annotation.id,
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          previewUrl: picture,
          file,
        });
      }
      onMarkedUp?.();
      toastManager.add({
        type: "success",
        title: gt("Your marks are in the message box"),
        description: gt("Press send when you are ready."),
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Could not mark up the page"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      close();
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
      gt("Added {name} to the chat box", { name: item.name }),
    );
  };

  const handleDropClip = (clip: DesktopOmnitrixClip) => {
    void dropClipToCanvas(clip.id, clip.name || clip.preview);
  };

  const handleClipToChat = (clip: DesktopOmnitrixClip) => {
    if (!chatRef) return;
    if (clip.text && clip.text.trim().length > 0) {
      insertPromptIntoChat(clip.text, gt("Added the clip to the chat box"));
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
        toastManager.add({ type: "success", title: gt("Attached the clip to the chat") });
        return;
      }
      const text = contents.texts.filter(Boolean).join("\n\n").trim();
      if (text) insertPromptIntoChat(text, gt("Added the clip to the chat box"));
    });
  };

  // A chat's only board keeps its tab, so it can be closed to return to the project canvas.
  const hasMultipleBoards = projectBoards.boards.length > 1 || projectKey !== scope.projectKey;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-brainstorm-panel>
      <div className="@container flex min-h-9 shrink-0 flex-wrap items-center gap-1.5 border-b border-border/70 bg-card/80 px-2 py-1">
        {isElectron ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Hint text={gt("Back")}>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!runtimeState?.canGoBack}
                onClick={() => void previewBridge?.goBack(runtimeTabId)}
                aria-label={gt("Back")}
              >
                <ArrowLeftIcon className="size-3.5" />
              </Button>
            </Hint>
            <Hint text={gt("Forward")}>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!runtimeState?.canGoForward}
                onClick={() => void previewBridge?.goForward(runtimeTabId)}
                aria-label={gt("Forward")}
              >
                <ArrowRightIcon className="size-3.5" />
              </Button>
            </Hint>
            <Hint text={gt("Reload")}>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => void previewBridge?.refresh(runtimeTabId)}
                aria-label={gt("Reload")}
              >
                <RotateCwIcon className={cn("size-3.5", runtimeState?.loading && "animate-spin")} />
              </Button>
            </Hint>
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
            aria-label={gt("Page address")}
            placeholder={activeProvider.placeholder}
            className="h-6 w-full truncate rounded-md border border-border/70 bg-background/80 px-2 text-xs text-foreground outline-none focus:border-warning/60"
          />
        </form>

        {/* Says so when the tab is some other page, which the AI cannot read. */}
        {activeBoard.kind === "magicpath" ? null : (
          <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border bg-muted/50 px-2 text-3xs font-semibold text-muted-foreground">
            <BoardKindIcon kind={activeBoard.kind} className="size-3" />
            {activeProvider.shortLabel}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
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
                {onSnapshotToBrief ? (
                  <MenuItem onClick={() => void handleSnapshotToBrief()}>
                    <FileTextIcon />
                    <T>Add to the brief</T>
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

          {isElectron && markupRef ? (
            <Hint text={gt("Draw on the page and send it to the AI. Uses no MagicPath calls.")}>
              <Button
                size="xs"
                variant={marking ? "secondary" : "ghost"}
                aria-pressed={marking}
                onClick={() => void handleMarkUp()}
              >
                <PencilIcon className="size-3.5" />
                {marking ? <T>Stop marking</T> : <T>Mark up</T>}
              </Button>
            </Hint>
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
        </div>
      </div>

      {hasMultipleBoards ? (
        <div
          role="tablist"
          aria-label={gt("MagicPath tabs")}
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
                  "group inline-flex h-5.5 max-w-40 shrink-0 items-center gap-1 rounded border px-1.5 text-2xs transition-colors",
                  selected
                    ? "border-warning/45 bg-background font-medium text-foreground shadow-2xs"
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
                      event.stopPropagation();
                      if (event.key === "Enter") handleCommitRename();
                      if (event.key === "Escape") setRenamingBoardId(null);
                    }}
                    aria-label={gt("Rename tab")}
                    className="w-24 bg-transparent text-2xs text-foreground outline-none"
                  />
                ) : (
                  <Hint text={gt("Double-click to rename")}>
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
                      className="min-w-0 flex-1 truncate text-left"
                    >
                      {board.title}
                    </button>
                  </Hint>
                )}
                <button
                  type="button"
                  onClick={() => removeBoard(projectKey, board.id)}
                  aria-label={gt("Close {title}", { title: board.title })}
                  className="flex size-3.5 shrink-0 items-center justify-center rounded opacity-60 hover:bg-accent hover:opacity-100"
                >
                  <XIcon className="size-2.5" />
                </button>
              </div>
            );
          })}
          <Hint text={gt("Add another MagicPath board")}>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Add another MagicPath board")}
              onClick={addAnotherBoard}
            >
              <PlusIcon className="size-3.5" />
            </Button>
          </Hint>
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
            <span className="flex size-12 items-center justify-center rounded-2xl border border-warning/35 bg-warning/10 text-warning">
              <BoardKindIcon kind={activeBoard.kind} className="size-6" />
            </span>
            <div className="max-w-sm space-y-1">
              <h3 className="text-sm font-semibold text-foreground">{activeBoard.title}</h3>
              <p className="text-xs text-muted-foreground">
                <T>This opens in a browser tab here. The desktop app shows it inside the board.</T>
              </p>
            </div>
            <Button size="sm" onClick={() => void ensureLocalApi().shell.openExternal(activeUrl)}>
              <ExternalLinkIcon className="size-3.5" />
              <T>Open it</T>
            </Button>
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
            onAddArtifactToBrief={onAddArtifactToBrief}
            onAddClipToBrief={onAddClipToBrief}
            boardFolder={brainstormSnapshotFolder(snapshotScope)}
            chatRef={chatRef}
            scopeLabel={snapshotScope === "project" ? gt("This board") : gt("This chat")}
          />
        ) : null}
      </div>
    </div>
  );
}
