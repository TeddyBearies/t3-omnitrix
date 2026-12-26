import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type {
  BrainstormComment,
  DesktopOmnitrixClip,
  ModelSelection,
  ThreadId,
} from "@t3tools/contracts";
import { EMPTY_BRIEF, magicPathProjectUrl } from "@t3tools/shared/brainstormBoard";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  LayoutGridIcon,
  LinkIcon,
  MapIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  PlugIcon,
  PlusIcon,
  Settings2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { brainstormRuntimeTabId, useBrainstormStore } from "~/brainstormStore";
import type { ArtifactItem } from "~/components/projectArtifacts";
import { previewBridge } from "~/components/preview/previewBridge";
import { isElectron } from "~/env";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { assetEnvironment } from "~/state/assets";
import { usePreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import type { Project } from "~/types";
import { cn, newThreadId } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useProject, useProjects, useThreadShell, useThreadShells } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentShellHasSnapshot } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";
import { BoardPromptBar, type BoardPromptHandle } from "./BoardPromptBar";
import { BuildPanel, type BuildKind } from "./BuildPanel";
import { prepareImage } from "./boardImages";
import { APP_LOOK_PROMPT, DRAFT_BRIEF_PROMPT, type BoardMove } from "./boardPrompts";
import {
  BRAINSTORM_BOARD_PRESETS,
  hasDesign,
  isMagicPathUrl,
  resolveActiveBoard,
} from "./brainstormBoards";
import { BrainstormBriefPanel } from "./BrainstormBriefPanel";
import { BrainstormChatDock } from "./BrainstormChatDock";
import { BrainstormConnectPanel } from "./BrainstormConnectPanel";
import { BrainstormGuide } from "./BrainstormGuide";
import {
  answerCommentPrompt,
  connectionFor,
  connectionSummary,
  openCommentCount,
} from "./brainstormMap";
import { BrainstormMapPanel } from "./BrainstormMapPanel";
import { useMagicPathMap } from "./useMagicPathMap";
import {
  buildPrompt,
  buildSources,
  handoffBuildPrompt,
  handoffContext,
  handoffFolder,
  handoffPrompt,
  type SavedScreens,
} from "./handoff";
import { HandoffBar } from "./HandoffBar";
import {
  openBrainstorm,
  useBrainstormPopupStore,
  type BrainstormTarget,
} from "./brainstormPopupStore";
import { chatScopeKey, parseScopeKey, readScope } from "./brainstormScopes";
import { useBrainstormChat } from "./useBrainstormChat";
import { useBrainstormData } from "./useBrainstormData";
import { useBrainstormScope } from "./useBrainstormScope";
import { useMagicPath } from "./useMagicPath";
import { useOpenBrainstormChat } from "./useOpenBrainstormChat";

const BrainstormPanel = lazy(() =>
  import("./BrainstormPanel").then(({ BrainstormPanel }) => ({ default: BrainstormPanel })),
);

/** Above the pop-up (40), below its menus (50). */
const DESIGN_LAYER = 45;

/** Mounted once for the whole app. Shows the pop-up board wherever it was opened from. */
export function BrainstormPopupHost() {
  const target = useBrainstormPopupStore((state) => state.target);
  const enabled = useOmnitrixConfig().modules.brainstorm.enabled;
  if (target === null || !enabled) return null;
  return <PopupBody key={`${target.environmentId}:${target.projectId}`} target={target} />;
}

type SidePanel = "guide" | "chat" | "brief" | "connect" | "map" | "build";

/** A press of Build it or Hand off, waiting for its screens to be picked and saved. */
interface BuildRequest {
  readonly kind: BuildKind;
  readonly note: string;
  readonly model: ModelSelection | null;
  readonly folder: string;
  /** The board it was pressed on; the panel only shows there. */
  readonly scope: string;
  /** The chat that will build, which may not have started yet. */
  readonly threadId: ThreadId;
}

function PopupBody({ target }: { readonly target: BrainstormTarget }) {
  const { environmentId, projectId } = target;
  const gt = useGT();
  const close = useBrainstormPopupStore((state) => state.close);
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const projects = useProjects();
  const data = useBrainstormData(environmentId, projectId);
  const shells = useThreadShells();
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  const designBoards = useBrainstormStore((state) => state.boardsByProjectKey);
  const designsLoaded = useBrainstormStore((state) => state.loadedProjects);
  const stepsDone = useBrainstormStore((state) => state.stepsDone);
  const magic = useMagicPath(environmentId, true);
  const chat = useBrainstormChat(environmentId, projectId);
  const { openChat, draftChat } = useOpenBrainstormChat(environmentId, projectId);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: true });
  const saveProjectThread = useAtomCommand(serverEnvironment.brainstormSetProjectThread, {
    reportFailure: true,
  });
  const saveAsset = useAtomCommand(serverEnvironment.brainstormSaveAsset, { reportFailure: true });
  const saveBrief = useAtomCommand(serverEnvironment.brainstormSaveBrief, { reportFailure: true });
  const prompt = useRef<BoardPromptHandle>(null);
  // The first time, the board opens with the guide beside it.
  const [panel, setPanel] = useState<SidePanel | null>(() =>
    useBrainstormStore.getState().guideSeen ? null : "guide",
  );
  const [sending, setSending] = useState(false);
  const [request, setRequest] = useState<BuildRequest | null>(null);
  const toggle = (next: SidePanel) => setPanel((current) => (current === next ? null : next));

  // Also starts syncing this project's design boards.
  const { projectKey } = useBrainstormScope({ environmentId, projectId, threadRef: null });

  const level = target.threadId === data.projectThreadId ? null : target.threadId;
  const scopeKey = level === null ? projectKey : chatScopeKey(projectKey, level);
  const work = level === null ? null : data.workOf(level);
  const brief = level === null ? data.design.brief : (work?.brief ?? EMPTY_BRIEF);
  const connection = data.design.magicpath;
  const quota = data.design.quota;
  const chatThreadId = level ?? data.projectThreadId;
  const chatRef = chatThreadId === null ? null : scopeThreadRef(environmentId, chatThreadId);
  const preparedConnection = usePreparedConnection(environmentId);
  const httpBaseUrl =
    preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null;
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });
  const shell = useThreadShell(chatRef);
  const shellsLoaded = useEnvironmentShellHasSnapshot(environmentId);
  const draftIds = new Set<string>(Object.values(drafts).map((draft) => draft.threadId));
  const shellOf = (threadId: string) =>
    shells.find((entry) => entry.environmentId === environmentId && entry.id === threadId);
  const chatReady = chatThreadId !== null && (shell !== null || draftIds.has(chatThreadId));
  const thinking = threadRuntimeIsActive(shell?.runtime ?? null);
  const busy = sending || thinking;
  const map = useMagicPathMap({
    environmentId,
    projectId,
    data,
    busy,
    titleOf: (threadId) => shellOf(threadId)?.title || null,
  });

  // Every chat with something here: a brief of its own, or a design board.
  const levels = new Set<ThreadId>();
  for (const entry of data.design.canvases) for (const id of entry.chats) levels.add(id);
  for (const [key, designs] of Object.entries(designBoards)) {
    const parsed = parseScopeKey(key);
    if (parsed.projectKey === projectKey && parsed.threadId !== null && designs.boards.length > 0) {
      levels.add(parsed.threadId as ThreadId);
    }
  }
  if (data.projectThreadId !== null) levels.delete(data.projectThreadId);
  const untitled = gt("Untitled chat");
  const nameOf = (threadId: ThreadId) =>
    shellOf(threadId)?.title || data.workOf(threadId)?.title || untitled;
  const used = new Map<string, number>();
  const list = [...levels]
    .map((threadId) => ({
      threadId,
      title: nameOf(threadId),
      updatedAt: String(shellOf(threadId)?.updatedAt ?? ""),
    }))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    // Chats that end up with the same name are numbered, so they can be told apart.
    .map((entry) => {
      const count = (used.get(entry.title) ?? 0) + 1;
      used.set(entry.title, count);
      return count === 1 ? entry : { ...entry, title: `${entry.title} ${count}` };
    });
  const heading =
    level === null
      ? gt("Project board")
      : (list.find((entry) => entry.threadId === level)?.title ??
        shellOf(level)?.title ??
        work?.title ??
        gt("New chat"));

  const show = (threadId: ThreadId | null) =>
    openBrainstorm({ environmentId, projectId, threadId });

  const boardsAt = (key: string) => {
    const store = useBrainstormStore.getState();
    return readScope(store.boardsByProjectKey, store.urlByProjectKey, key);
  };
  const designsReady = designsLoaded[projectKey] === true;
  const attached = level === null || designBoards[scopeKey]?.attached !== false;
  // A chat that has no MagicPath board of its own is using the project's.
  const borrowing = level !== null && (designBoards[scopeKey]?.boards.length ?? 0) === 0;
  // The MagicPath tab on screen: the chat's own, else the project's.
  const shownKey = borrowing ? projectKey : scopeKey;
  const shownBoards = designBoards[shownKey];
  const shownBoard =
    shownBoards?.boards.find((board) => board.id === shownBoards.activeBoardId) ??
    shownBoards?.boards[0];
  // Before anything is saved, the board is MagicPath's front page.
  const designable =
    shownBoard === undefined || (shownBoard.kind === "magicpath" && isMagicPathUrl(shownBoard.url));
  const pageOpen = shownBoard !== undefined && hasDesign(shownBoard);

  /** Takes the MagicPath tab on screen to a page. */
  const showOnPage = useStableCallback((url: string) => {
    const board = resolveActiveBoard(boardsAt(shownKey));
    useBrainstormStore.getState().updateBoardUrl(shownKey, board.id, url);
    if (!isElectron || !previewBridge) return;
    void previewBridge
      .navigate(brainstormRuntimeTabId(shownKey, board.id), url)
      .catch(() => undefined);
  });

  // A connected project opens on its own page rather than MagicPath's front page. Only as the
  // board opens: after that, going to the front page is the user's own choice.
  const openedOn = useRef(new Set<string>());
  const atFrontPage = designable && !pageOpen;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes the embedded page to the connected project
  useEffect(() => {
    if (connection === null || !designsReady) return;
    const key = `${shownKey}:${connection.projectId}`;
    if (openedOn.current.has(key)) return;
    openedOn.current.add(key);
    if (atFrontPage) showOnPage(magicPathProjectUrl(connection.projectId));
  }, [atFrontPage, connection, designsReady, showOnPage, shownKey]);

  /** Sends to the board's chat, starting it first if it has none yet. */
  const ask = async (
    text: string,
    mode: { plan?: boolean; model?: ModelSelection | null; newId?: ThreadId } = {},
  ) => {
    if (sending) return false;
    setSending(true);
    try {
      if (chatThreadId !== null && chat.exists(chatThreadId)) {
        if (level !== null) {
          useBrainstormStore.getState().setAttached(scopeKey, true, shell?.title ?? heading);
        }
        const result = await chat.send(chatThreadId, text, mode.plan ? "plan" : "default");
        if (result === "gone") {
          toastManager.add({ type: "error", title: gt("That chat was deleted") });
        } else if (result === "drafted") {
          toastManager.add({
            type: "info",
            title: gt("Added to the message box"),
            description: gt("Press send in the chat when you are ready."),
          });
          setPanel("chat");
        }
        return result === "sent" || result === "drafted";
      }
      const modelSelection = mode.model ?? chat.defaultModel();
      if (!modelSelection) {
        toastManager.add({ type: "error", title: gt("Connect an AI model first") });
        return false;
      }
      const threadId = chatThreadId ?? mode.newId ?? newThreadId();
      if (level === null) {
        await saveProjectThread({ environmentId, input: { projectId, threadId } });
        useBrainstormStore.getState().setProjectThread(projectKey, threadId);
      } else {
        useBrainstormStore.getState().setAttached(scopeKey, true, heading);
      }
      return await chat.create({
        threadId,
        title: level === null ? gt("Project brainstorm") : (work?.title ?? gt("Brainstorm")),
        text,
        modelSelection,
        interactionMode: mode.plan ? "plan" : "default",
      });
    } finally {
      setSending(false);
    }
  };

  const onMove = (move: BoardMove, model: ModelSelection | null) => {
    if (move.plan !== true) useBrainstormStore.getState().markStep("draw");
    return ask(move.prompt, { plan: move.plan === true, model });
  };

  const onSend = async (text: string, model: ModelSelection | null) => {
    const sent = await ask(text.trim(), { model });
    if (sent) useBrainstormStore.getState().markStep("draw");
    return sent;
  };

  // Where the board's chat works, which is where its hand-off is written and built.
  const workRoot = shell?.worktreePath ?? project?.workspaceRoot ?? null;
  const handoff = handoffFolder(work?.title, level);
  const handoffPath = `${workRoot?.replace(/\/+$/, "") ?? ""}/${handoff}`;

  /** Writes what Omnitrix knows into the hand-off, then asks the chat for the rest. */
  const sendHandoff = async (
    prompt: typeof handoffPrompt,
    note: string,
    model: ModelSelection | null,
    saved: SavedScreens | null = null,
    newId?: ThreadId,
  ) => {
    if (workRoot === null || project === null) return false;
    const own = boardsAt(scopeKey).boards;
    // A board that was unconnected on the map is built from its own screens and brief.
    const link = level === null ? null : connectionFor(data.design, level);
    const written = await writeFile({
      environmentId,
      input: {
        cwd: workRoot,
        relativePath: `${handoff}/context.md`,
        contents: handoffContext({
          title: heading,
          projectRoot: project.workspaceRoot,
          // A chat without a MagicPath board of its own is designing on the project's.
          designs: own.length > 0 ? own : boardsAt(projectKey).boards,
          magicpath: connection === null ? null : magicPathProjectUrl(connection.projectId),
          brief,
          projectBrief: link === null || !link.connected ? null : data.design.brief,
          connection: link === null ? "" : connectionSummary(link),
        }),
      },
    });
    if (written._tag !== "Success") return false;
    const sent = await ask(prompt(handoff, `${handoffPath}/context.md`, note, saved), {
      model,
      ...(newId === undefined ? {} : { newId }),
    });
    if (sent) useBrainstormStore.getState().markStep("build");
    return sent;
  };

  const ownDesigns = designBoards[scopeKey]?.boards ?? [];
  const sources = buildSources(
    brief,
    ownDesigns.length > 0 ? ownDesigns : (designBoards[projectKey]?.boards ?? []),
  );
  const canBuild = sources.brief || sources.design || shell !== null;

  /** Builds with no screens to save, so it says what it will work from and asks first. */
  const buildFromWords = async (note: string, model: ModelSelection | null) => {
    const from = [
      sources.brief ? gt("the brief") : null,
      shell !== null ? gt("what was said in this chat") : null,
      note.trim() !== "" ? gt("your note: {note}", { note: note.trim().slice(0, 200) }) : null,
    ].filter((line) => line !== null);
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt("Build now? The agent will change files in {project}. It works from:\n\n{list}", {
        project: project?.title ?? "",
        list: from.map((line) => `- ${line}`).join("\n"),
      }),
    );
    if (confirmed !== true) return false;
    return sendHandoff(buildPrompt, note, model);
  };

  /**
   * Build it and Hand off. With designs to take, the side panel picks and saves them first and
   * the request goes from there, so this says nothing was sent yet.
   */
  const startHandoff = async (kind: BuildKind, note: string, model: ModelSelection | null) => {
    if (connection === null && !sources.design) {
      return kind === "build"
        ? buildFromWords(note, model)
        : sendHandoff(handoffPrompt, note, model);
    }
    setRequest({
      kind,
      note,
      model,
      folder: handoff,
      scope: scopeKey,
      threadId: chatThreadId ?? newThreadId(),
    });
    setPanel("build");
    return false;
  };

  const sendRequest = async (
    { kind, note, model, threadId }: BuildRequest,
    saved: SavedScreens | null,
  ) => {
    // A map that could not be updated says so, and the build goes ahead.
    if (kind === "build" && map.pending !== null) await map.update();
    const sent = await sendHandoff(
      kind === "build" ? buildPrompt : handoffPrompt,
      note,
      model,
      saved,
      threadId,
    );
    if (sent && note.trim() !== "") prompt.current?.fill("");
    return sent;
  };

  const buildInNewChat = async () => {
    if (await draftChat(handoffBuildPrompt(handoffPath, handoff))) close();
  };

  /** Adds to the brief on screen from anywhere, including while MagicPath is in front. */
  const addToBrief = async (patch: {
    readonly addFiles?: ReadonlyArray<string>;
    readonly addNote?: string;
  }) => {
    const result = await saveBrief({
      environmentId,
      input: { projectId, threadId: level, title: shell?.title || gt("Chat"), patch },
    });
    if (result._tag !== "Success") return;
    toastManager.add({
      type: "success",
      title: gt("Added to the brief"),
      actionProps: { children: gt("Open brief"), onClick: () => setPanel("brief") },
    });
  };

  const keepPicture = async (file: Blob) => {
    try {
      const prepared = await prepareImage(file);
      const result = await saveAsset({
        environmentId,
        input: { projectId, mimeType: prepared.mimeType, data: prepared.data },
      });
      return result._tag === "Success" ? result.value.path : null;
    } catch {
      toastManager.add({ type: "error", title: gt("Could not add that picture") });
      return null;
    }
  };

  const addClipToBrief = (clip: DesktopOmnitrixClip) => {
    if ((clip.kind === "text" || clip.kind === "link") && clip.text) {
      void addToBrief({ addNote: clip.text.trim().slice(0, 1_000) });
    } else if (clip.kind === "image") {
      void window.desktopBridge?.omnitrix?.readClips?.([clip.id]).then(async (contents) => {
        const file = contents.files.find((entry) => entry.mimeType.startsWith("image/"));
        if (!file) return;
        const saved = await keepPicture(
          new Blob([new Uint8Array(file.data)], { type: file.mimeType }),
        );
        if (saved !== null) await addToBrief({ addFiles: [saved] });
      });
    }
  };

  /** Lists a project or worktree file in the brief. */
  const addArtifactToBrief = async (from: Project, item: ArtifactItem) => {
    if (from.workspaceRoot === project?.workspaceRoot) {
      await addToBrief({ addFiles: [item.path] });
      return;
    }
    const full = `${from.workspaceRoot.replace(/\/+$/, "")}/${item.path}`;
    // Outside the project folder: keep a copy of a picture, since the worktree may go away.
    if (!item.isImage) {
      await addToBrief({ addFiles: [full] });
      return;
    }
    try {
      const created = await createAssetUrl({
        environmentId,
        input: {
          resource: { _tag: "draft-workspace-file", cwd: from.workspaceRoot, path: item.path },
        },
      });
      if (created._tag !== "Success" || httpBaseUrl === null) throw new Error("no url");
      const url = resolveAssetUrl(httpBaseUrl, created.value.relativeUrl);
      if (!url) throw new Error("no url");
      const saved = await keepPicture(await (await fetch(url)).blob());
      if (saved !== null) await addToBrief({ addFiles: [saved] });
    } catch {
      toastManager.add({ type: "error", title: gt("Could not add that picture") });
    }
  };

  // Escape puts things away one layer at a time: the files, the side panel, then the pop-up.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for Escape while the pop-up is open
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const from = event.target;
      if (
        from instanceof HTMLElement &&
        (from.closest('[data-side-chat-pane], [role="menu"], [role="listbox"]') ||
          ["INPUT", "TEXTAREA"].includes(from.tagName) ||
          from.isContentEditable)
      ) {
        return;
      }
      const store = useBrainstormStore.getState();
      if (store.trayOpen) store.setTrayOpen(false);
      else if (panel !== null) setPanel(null);
      else close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers that the guide has been on screen
  useEffect(() => useBrainstormStore.getState().markGuideSeen(), []);

  /** Sends one comment to the chat whose board it is about. */
  const askAboutComment = (threadId: ThreadId, title: string, comment: BrainstormComment) => {
    const text = answerCommentPrompt(comment);
    if (threadId === level) {
      void ask(text).then((sent) => {
        if (sent) setPanel("map");
      });
      return;
    }
    if (!chat.exists(threadId)) {
      toastManager.add({ type: "error", title: gt("That chat was deleted") });
      return;
    }
    void chat.send(threadId, text, "default").then((result) => {
      if (result === "gone") {
        toastManager.add({ type: "error", title: gt("That chat was deleted") });
        return;
      }
      toastManager.add({
        type: "success",
        title:
          result === "sent"
            ? gt("Asked {name}", { name: title })
            : gt("Added to the message box of {name}", { name: title }),
      });
    });
  };

  const openComments = openCommentCount(data.design);
  // The board on screen is on the map even before it has anything of its own.
  const mapped =
    level === null || list.some((entry) => entry.threadId === level)
      ? list
      : [{ threadId: level, title: heading, updatedAt: "" }, ...list];

  const askProject = () => {
    show(null);
    setPanel("chat");
  };

  const otherProjects = projects.filter(
    (candidate) => candidate.environmentId !== environmentId || candidate.id !== projectId,
  );
  const dockThread = chatReady && shell !== null ? chatThreadId : null;
  const asideClass = cn(
    "flex flex-col border-l border-border bg-background",
    // MagicPath is a native view and paints over anything laid on it, so in the desktop app
    // the side panel always sits beside the board.
    isElectron
      ? "w-80 shrink-0 @4xl:w-96"
      : "absolute inset-y-0 right-0 z-30 w-full max-w-md shadow-xl @4xl:static @4xl:w-96 @4xl:shrink-0 @4xl:shadow-none",
  );
  const deleted =
    chatThreadId !== null &&
    shellsLoaded &&
    shell === null &&
    !draftIds.has(chatThreadId) &&
    work !== null;

  return (
    <div
      className="app-no-drag fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-2 pt-11 sm:p-5 sm:pt-11"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        role="dialog"
        aria-label={gt("Brainstorm board")}
        className="@container relative flex size-full max-w-[1900px] animate-brainstorm-open flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
      >
        <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border px-3">
          <ZapIcon aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="hidden max-w-40 truncate text-xs text-muted-foreground @4xl:inline">
            {project?.title}
          </span>
          <ChevronRightIcon
            aria-hidden
            className="hidden size-3 shrink-0 text-muted-foreground @4xl:block"
          />
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-w-0 shrink"
                  aria-label={gt("Switch board")}
                />
              }
            >
              {level === null ? <LayoutGridIcon /> : <ZapIcon />}
              <span className="max-w-72 min-w-0 truncate font-semibold">{heading}</span>
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="start" className="max-w-80">
              <MenuGroup>
                <MenuGroupLabel>
                  <T>Project</T>
                </MenuGroupLabel>
                <MenuItem onClick={() => show(null)}>
                  <LayoutGridIcon />
                  <T>Project board</T>
                  {level === null ? <CheckIcon className="ml-auto" /> : null}
                </MenuItem>
              </MenuGroup>
              {list.length > 0 ? (
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Chats</T>
                  </MenuGroupLabel>
                  {list.map((entry) => (
                    <MenuItem key={entry.threadId} onClick={() => show(entry.threadId)}>
                      <ZapIcon />
                      <span className="truncate">{entry.title}</span>
                      {entry.threadId === level ? <CheckIcon className="ml-auto" /> : null}
                    </MenuItem>
                  ))}
                </MenuGroup>
              ) : null}
              <MenuSeparator />
              <MenuItem onClick={() => show(newThreadId())}>
                <PlusIcon />
                <T>New chat</T>
              </MenuItem>
              {otherProjects.length > 0 ? (
                <MenuGroup>
                  <MenuSeparator />
                  <MenuGroupLabel>
                    <T>Other projects</T>
                  </MenuGroupLabel>
                  {otherProjects.slice(0, 12).map((candidate) => (
                    <MenuItem
                      key={`${candidate.environmentId}:${candidate.id}`}
                      onClick={() =>
                        openBrainstorm({
                          environmentId: candidate.environmentId,
                          projectId: candidate.id,
                          threadId: null,
                        })
                      }
                    >
                      <FolderIcon />
                      <span className="truncate">{candidate.title}</span>
                    </MenuItem>
                  ))}
                </MenuGroup>
              ) : null}
            </MenuPopup>
          </Menu>
          <Button
            size="xs"
            variant={panel === "connect" ? "secondary" : connection ? "ghost" : "outline"}
            aria-pressed={panel === "connect"}
            aria-label={
              connection
                ? gt("Connected to MagicPath project {name}", {
                    name: connection.name || connection.projectId,
                  })
                : gt("Connect this project to MagicPath")
            }
            onClick={() => toggle("connect")}
          >
            {connection ? (
              <>
                <span aria-hidden className="size-1.5 rounded-full bg-success" />
                <span className="hidden @2xl:inline">
                  <T>Connected</T>
                </span>
              </>
            ) : (
              <>
                <PlugIcon />
                <span className="hidden @2xl:inline">
                  <T>Connect project</T>
                </span>
              </>
            )}
          </Button>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {quota !== null && !quota.unlimited ? (
              <span
                className={cn(
                  "hidden text-2xs text-muted-foreground @4xl:inline",
                  quota.remaining < 10 && "text-warning-foreground",
                )}
              >
                {gt("{count} calls left", { count: quota.remaining })}
              </span>
            ) : null}
            {designable && magic.state !== "unknown" ? (
              magic.state === "connected" ? (
                <span
                  role="status"
                  className={cn(
                    "hidden shrink-0 items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-2xs whitespace-nowrap text-muted-foreground @2xl:flex",
                    magic.drawing && "border-warning/60 text-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 rounded-full bg-success",
                      magic.drawing && "animate-brainstorm-spark bg-warning",
                    )}
                  />
                  {magic.drawing ? <T>AI is drawing</T> : <T>AI can draw</T>}
                </span>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  className="hidden @2xl:inline-flex"
                  disabled={magic.busy}
                  onClick={() => void magic.signIn()}
                >
                  {magic.state === "pending" ? (
                    <T>Re-open sign-in</T>
                  ) : (
                    <T>Sign in so the AI can draw</T>
                  )}
                </Button>
              )
            ) : null}
            <Button
              size="xs"
              variant={panel === "map" ? "secondary" : "outline"}
              aria-pressed={panel === "map"}
              onClick={() => toggle("map")}
            >
              <MapIcon />
              <T>Map</T>
              {openComments > 0 ? (
                <span
                  aria-label={gt("{count} open comments", { count: openComments })}
                  className="rounded-full bg-warning/20 px-1.5 text-2xs text-warning-foreground"
                >
                  {openComments}
                </span>
              ) : null}
            </Button>
            <Button
              size="xs"
              variant={panel === "brief" ? "secondary" : "outline"}
              aria-pressed={panel === "brief"}
              onClick={() => toggle("brief")}
            >
              <FileTextIcon />
              <T>Brief</T>
            </Button>
            <Button
              size="xs"
              variant={panel === "chat" ? "secondary" : "outline"}
              aria-pressed={panel === "chat"}
              onClick={() => toggle("chat")}
            >
              <MessageSquareIcon />
              <T>Chat</T>
              {thinking ? <Spinner className="size-3" /> : null}
              {level !== null && attached ? (
                <LinkIcon
                  aria-label={gt("Connected to this board")}
                  className="size-3 text-warning"
                />
              ) : null}
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant={panel === "guide" ? "secondary" : "ghost"}
                    aria-label={gt("How Brainstorm works")}
                    aria-pressed={panel === "guide"}
                    onClick={() => toggle("guide")}
                  />
                }
              >
                <CircleHelpIcon />
              </TooltipTrigger>
              <TooltipPopup side="bottom">{gt("How Brainstorm works")}</TooltipPopup>
            </Tooltip>
            <Menu>
              <MenuTrigger
                render={<Button size="icon-xs" variant="ghost" aria-label={gt("Board options")} />}
              >
                <MoreHorizontalIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {level !== null ? (
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>Project and chats</T>
                    </MenuGroupLabel>
                    <MenuCheckboxItem
                      checked={attached}
                      onCheckedChange={(next) =>
                        useBrainstormStore
                          .getState()
                          .setAttached(scopeKey, next, shell?.title ?? heading)
                      }
                    >
                      <T>Tell this chat's agent about the board</T>
                    </MenuCheckboxItem>
                    <MenuItem onClick={askProject}>
                      <MessagesSquareIcon />
                      <T>Ask the project chat about this project</T>
                    </MenuItem>
                    <MenuSeparator />
                  </MenuGroup>
                ) : null}
                <MenuItem
                  onClick={() =>
                    void readLocalApi()?.shell.openExternal(
                      resolveActiveBoard(boardsAt(shownKey)).url,
                    )
                  }
                >
                  <ExternalLinkIcon />
                  <T>Open this page in your browser</T>
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    const preset = BRAINSTORM_BOARD_PRESETS[0]!;
                    useBrainstormStore.getState().addBoard(shownKey, {
                      kind: preset.kind,
                      title: preset.title,
                      url: preset.url,
                    });
                  }}
                >
                  <PlusIcon />
                  <T>Add another MagicPath board</T>
                </MenuItem>
                <MenuItem
                  render={<Link to="/settings/omnitrix" hash="omnitrix-brainstorm" />}
                  onClick={close}
                >
                  <Settings2Icon />
                  <T>Brainstorm settings</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Close the board")}
              onClick={close}
            >
              <XIcon />
            </Button>
          </span>
        </header>

        <div className="relative flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            {/* A connected project is one MagicPath for every chat, so there is nothing to start. */}
            {!isElectron || (borrowing && connection === null) ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
                {!isElectron ? (
                  <span>
                    <T>
                      MagicPath opens in a browser tab in this version. The desktop app shows it
                      right here.
                    </T>
                  </span>
                ) : (
                  <>
                    <span>
                      <T>This chat is using the project's MagicPath board.</T>
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        useBrainstormStore.getState().startChatCanvas(scopeKey, heading)
                      }
                    >
                      <T>Start a board for this chat</T>
                    </Button>
                  </>
                )}
              </div>
            ) : null}

            <div className="relative flex min-h-0 flex-1 flex-col">
              <Suspense
                fallback={
                  <div className="flex size-full items-center justify-center">
                    <Spinner />
                  </div>
                }
              >
                <BrainstormPanel
                  key={level ?? "project"}
                  threadRef={level === null ? null : scopeThreadRef(environmentId, level)}
                  chatRef={chatRef}
                  environmentId={environmentId}
                  projectId={projectId}
                  visible
                  zIndex={DESIGN_LAYER}
                  markupRef={dockThread !== null ? chatRef : null}
                  onMarkedUp={() => setPanel("chat")}
                  onAddArtifactToBrief={(from, item) => void addArtifactToBrief(from, item)}
                  onAddClipToBrief={addClipToBrief}
                  onSnapshotToBrief={async (base64) => {
                    const result = await saveAsset({
                      environmentId,
                      input: { projectId, mimeType: "image/png", data: base64 },
                    });
                    if (result._tag === "Success") {
                      await addToBrief({ addFiles: [result.value.path] });
                    }
                  }}
                />
              </Suspense>
            </div>

            {data.loaded && workRoot !== null ? (
              <HandoffBar
                key={handoff}
                environmentId={environmentId}
                projectId={projectId}
                threadId={chatThreadId}
                cwd={workRoot}
                folder={handoff}
                busy={busy}
                expectsDesign={sources.design}
                onBuildNew={() => void buildInNewChat()}
                onFix={(text) => void ask(text)}
              />
            ) : null}

            {data.loaded ? (
              <BoardPromptBar
                environmentId={environmentId}
                projectId={projectId}
                busy={busy}
                needsModel={!chatReady}
                canBuild={canBuild}
                hideInput={panel === "chat" && dockThread !== null}
                handleRef={prompt}
                designable={designable}
                onSend={onSend}
                onMove={onMove}
                picksScreens={connection !== null || sources.design}
                onBuild={(note, model) => startHandoff("build", note, model)}
                onHandoff={(note, model) => startHandoff("handoff", note, model)}
              />
            ) : (
              <div className="flex h-12 shrink-0 items-center justify-center border-t border-border text-xs text-muted-foreground">
                {data.error ?? <Spinner />}
              </div>
            )}
          </div>

          {request !== null ? (
            <aside
              aria-label={gt("Build it")}
              className={cn(
                asideClass,
                (panel !== "build" || request.scope !== scopeKey) && "hidden",
              )}
            >
              <BuildPanel
                key={`${request.scope}:${request.kind}`}
                environmentId={environmentId}
                projectId={projectId}
                projectTitle={project?.title ?? ""}
                projectRoot={project?.workspaceRoot ?? ""}
                threadId={chatThreadId}
                buildThreadId={request.threadId}
                folder={request.folder}
                kind={request.kind}
                connected={connection !== null}
                callsLeft={
                  data.design.quota === null || data.design.quota.unlimited
                    ? null
                    : data.design.quota.remaining
                }
                mapCalls={
                  request.kind === "build" && map.pending !== null && !map.paid
                    ? map.pending.calls
                    : null
                }
                onConnect={() => {
                  setRequest(null);
                  setPanel("connect");
                }}
                onSend={(saved) => sendRequest(request, saved)}
                onAsk={() => setPanel("build")}
                onSent={() => {
                  setRequest(null);
                  setPanel((current) => (current === "build" ? null : current));
                }}
                onClose={() => {
                  setRequest(null);
                  setPanel(null);
                }}
              />
            </aside>
          ) : null}

          {panel === "guide" ? (
            <aside aria-label={gt("Brainstorm guide")} className={asideClass}>
              <BrainstormGuide
                magic={magic}
                desktop={isElectron}
                pageOpen={pageOpen}
                connected={connection !== null}
                designed={stepsDone.includes("draw")}
                built={stepsDone.includes("build")}
                onConnectProject={() => setPanel("connect")}
                onOpenBrief={() => setPanel("brief")}
                onTry={(text) => prompt.current?.fill(text)}
                onBringIn={() => useBrainstormStore.getState().setTrayOpen(true)}
                onClose={() => setPanel(null)}
              />
            </aside>
          ) : panel === "map" ? (
            <aside aria-label={gt("Brainstorm map")} className={asideClass}>
              <BrainstormMapPanel
                environmentId={environmentId}
                projectId={projectId}
                projectTitle={project?.title ?? ""}
                design={data.design}
                boards={mapped}
                current={level}
                magicpath={{
                  connected: connection !== null,
                  pending: map.pending,
                  paid: map.paid,
                  updating: map.updating,
                  onUpdate: () => void map.update(),
                }}
                onOpen={show}
                onAsk={askAboutComment}
                onClose={() => setPanel(null)}
              />
            </aside>
          ) : panel === "brief" ? (
            <aside aria-label={gt("Brainstorm brief")} className={asideClass}>
              <BrainstormBriefPanel
                key={level ?? "project"}
                environmentId={environmentId}
                projectId={projectId}
                threadId={level}
                title={heading}
                brief={brief}
                projectBrief={level === null ? null : data.design.brief}
                busy={busy}
                onDraft={() => void ask(DRAFT_BRIEF_PROMPT)}
                onAddFiles={() => useBrainstormStore.getState().setTrayOpen(true)}
                onOpenProjectBrief={() => show(null)}
                onClose={() => setPanel(null)}
              />
            </aside>
          ) : panel === "connect" ? (
            <aside aria-label={gt("MagicPath connection")} className={asideClass}>
              <BrainstormConnectPanel
                environmentId={environmentId}
                projectId={projectId}
                projectTitle={project?.title ?? ""}
                design={data.design}
                pageUrl={shownBoard?.url ?? ""}
                magic={magic}
                busy={busy}
                onShowOnPage={showOnPage}
                onAppLook={() => {
                  void ask(APP_LOOK_PROMPT).then((sent) => {
                    if (sent) setPanel("chat");
                  });
                }}
                onClose={() => setPanel(null)}
              />
            </aside>
          ) : panel === "chat" ? (
            <aside aria-label={gt("Brainstorm chat")} className={asideClass}>
              {dockThread !== null ? (
                <BrainstormChatDock
                  environmentId={environmentId}
                  threadId={dockThread}
                  onOpenChat={() => {
                    close();
                    void openChat(dockThread);
                  }}
                  onClose={() => setPanel(null)}
                />
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                  <MessageSquareIcon aria-hidden className="size-6 text-warning" />
                  <p className="text-xs text-muted-foreground">
                    {deleted ? (
                      <T>That chat was deleted. Its brief is kept here.</T>
                    ) : (
                      <T>The chat starts with your first question to the AI.</T>
                    )}
                  </p>
                  <Button size="xs" variant="ghost" onClick={() => setPanel(null)}>
                    <T>Hide chat</T>
                  </Button>
                </div>
              )}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
