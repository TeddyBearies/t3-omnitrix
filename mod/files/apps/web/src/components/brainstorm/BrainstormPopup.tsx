import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type {
  BrainstormDoc,
  BrainstormItem,
  BrainstormOp,
  DesktopOmnitrixClip,
  ModelSelection,
  ThreadId,
} from "@t3tools/contracts";
import {
  boardText,
  boardBounds,
  DEFAULT_SIZE,
  inverseBoardOps,
} from "@t3tools/shared/brainstormBoard";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BrainCircuitIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  CopyIcon,
  ExternalLinkIcon,
  LinkIcon,
  MessagesSquareIcon,
  FolderIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SendIcon,
  Settings2Icon,
  StickyNoteIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { useBrainstormStore } from "~/brainstormStore";
import type { ArtifactItem } from "~/components/projectArtifacts";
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
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { assetEnvironment } from "~/state/assets";
import { usePreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import type { Project } from "~/types";
import { cn, newThreadId, randomUUID } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useProject, useProjects, useThreadShell, useThreadShells } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentShellHasSnapshot } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";
import { BoardCanvas, type BoardCanvasHandle } from "./BoardCanvas";
import { BoardPromptBar, type BoardPromptHandle } from "./BoardPromptBar";
import { prepareImage } from "./boardImages";
import { askDesignPrompt, askPrompt, expandPrompt, type BoardMove } from "./boardPrompts";
import { BrainstormGuide } from "./BrainstormGuide";
import {
  BRAINSTORM_BOARD_PRESETS,
  hasDesign,
  isMagicPathUrl,
  resolveActiveBoard,
} from "./brainstormBoards";
import {
  buildPrompt,
  buildSources,
  handoffBuildPrompt,
  handoffContext,
  handoffFolder,
  handoffPrompt,
} from "./handoff";
import { HandoffBar } from "./HandoffBar";
import { BrainstormArtifactsTray } from "./BrainstormArtifactsTray";
import { BrainstormChatDock } from "./BrainstormChatDock";
import {
  openBrainstorm,
  useBrainstormPopupStore,
  type BrainstormTarget,
} from "./brainstormPopupStore";
import { chatScopeKey, parseScopeKey, readScope } from "./brainstormScopes";
import { planNotesTransfer } from "./boardTransfer";
import { brainstormSnapshotFolder } from "./brainstormPrompts";
import { SendToMenu, type SendTarget } from "./SendToMenu";
import { useBoards } from "./useBoards";
import { useBrainstormChat } from "./useBrainstormChat";
import { useBrainstormScope } from "./useBrainstormScope";
import { useMagicPath } from "./useMagicPath";
import { useOpenBrainstormChat } from "./useOpenBrainstormChat";

const BrainstormPanel = lazy(() =>
  import("./BrainstormPanel").then(({ BrainstormPanel }) => ({ default: BrainstormPanel })),
);

const EMPTY_DOC: BrainstormDoc = { items: [], links: [] };
/** Above the pop-up (40), below its menus (50). */
const DESIGN_LAYER = 45;

/** Mounted once for the whole app. Shows the pop-up board wherever it was opened from. */
export function BrainstormPopupHost() {
  const target = useBrainstormPopupStore((state) => state.target);
  const enabled = useOmnitrixConfig().modules.brainstorm.enabled;
  if (target === null || !enabled) return null;
  return <PopupBody key={`${target.environmentId}:${target.projectId}`} target={target} />;
}

function PopupBody({ target }: { readonly target: BrainstormTarget }) {
  const { environmentId, projectId } = target;
  const gt = useGT();
  const close = useBrainstormPopupStore((state) => state.close);
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const projects = useProjects();
  const boards = useBoards(environmentId, projectId);
  const shells = useThreadShells();
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  const designBoards = useBrainstormStore((state) => state.boardsByProjectKey);
  const designsLoaded = useBrainstormStore((state) => state.loadedProjects);
  const stepsDone = useBrainstormStore((state) => state.stepsDone);
  const surface = useBrainstormStore((state) => state.surface);
  const setSurface = useBrainstormStore((state) => state.setSurface);
  const magic = useMagicPath(environmentId, true);
  const chat = useBrainstormChat(environmentId, projectId);
  const { openChat, draftChat } = useOpenBrainstormChat(environmentId, projectId);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: true });
  const saveProjectThread = useAtomCommand(serverEnvironment.brainstormSetProjectThread, {
    reportFailure: true,
  });
  const saveAsset = useAtomCommand(serverEnvironment.brainstormSaveAsset, { reportFailure: true });
  const canvas = useRef<BoardCanvasHandle>(null);
  const prompt = useRef<BoardPromptHandle>(null);
  const [chatOpen, setChatOpen] = useState(false);
  // The first time, the board opens with the guide beside it.
  const [guideOpen, setGuideOpen] = useState(() => !useBrainstormStore.getState().guideSeen);
  const guideShown = guideOpen && !chatOpen;
  const showChat = () => {
    setGuideOpen(false);
    setChatOpen(true);
  };
  const [trayOpen, setTrayOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);
  // The chat you were last on, so the project board can hand things to it.
  const [homeChat, setHomeChat] = useState<ThreadId | null>(null);

  // Also starts syncing this project's design boards.
  const { projectKey } = useBrainstormScope({ environmentId, projectId, threadRef: null });

  const level = target.threadId === boards.projectThreadId ? null : target.threadId;
  const scopeKey = level === null ? projectKey : chatScopeKey(projectKey, level);
  const doc = boards.docFor(level) ?? EMPTY_DOC;
  if (level !== null && level !== homeChat) setHomeChat(level);
  const chatThreadId = level ?? boards.projectThreadId;
  const chatRef = chatThreadId === null ? null : scopeThreadRef(environmentId, chatThreadId);
  const snapshotScope = level === null ? "project" : `chat-${level.slice(0, 8)}`;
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
  const selected = doc.items.filter((item) => selectedIds.includes(item.id));

  // Every board there is: those with a free-form board, and those with only design boards.
  const levels = new Set<ThreadId>();
  for (const entry of boards.entries) if (entry.threadId !== null) levels.add(entry.threadId);
  for (const [key, designs] of Object.entries(designBoards)) {
    const parsed = parseScopeKey(key);
    if (parsed.projectKey === projectKey && parsed.threadId !== null && designs.boards.length > 0) {
      levels.add(parsed.threadId as ThreadId);
    }
  }
  if (boards.projectThreadId !== null) levels.delete(boards.projectThreadId);
  const untitled = gt("Untitled board");
  // A board still on its starting name goes by its chat's title.
  const nameOf = (threadId: ThreadId) => {
    const name = boards.docFor(threadId)?.name;
    return (name === untitled ? "" : name) || shellOf(threadId)?.title || untitled;
  };
  const used = new Map<string, number>();
  const list = [...levels]
    .map((threadId) => ({
      threadId,
      title: nameOf(threadId),
      updatedAt: String(shellOf(threadId)?.updatedAt ?? ""),
    }))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    // Boards that end up with the same name are numbered, so they can be told apart.
    .map((entry) => {
      const count = (used.get(entry.title) ?? 0) + 1;
      used.set(entry.title, count);
      return count === 1 ? entry : { ...entry, title: `${entry.title} ${count}` };
    });
  const titleOf = (threadId: ThreadId) =>
    list.find((entry) => entry.threadId === threadId)?.title ?? nameOf(threadId);
  // A chat that has not sent anything yet has no title to go by.
  const unsent = level !== null && shell === null && draftIds.has(level);
  const heading =
    level === null
      ? doc.name || gt("Project board")
      : unsent && (!doc.name || doc.name === untitled)
        ? gt("This chat")
        : titleOf(level);

  const show = (threadId: ThreadId | null) => {
    setSelectedIds([]);
    setTrayOpen(false);
    openBrainstorm({ environmentId, projectId, threadId });
  };

  // Design boards (MagicPath, local and web) live on the board as cards that open full size.
  const savedDesigns = designBoards[scopeKey]?.boards;
  const designsReady = designsLoaded[projectKey] === true;
  const sent = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a card on the board for each saved design board
  useEffect(() => {
    if (!boards.loaded || !designsReady) return;
    const have = new Set(
      doc.items.filter((item) => item.type === "design").map((item) => item.ref),
    );
    const ops: BrainstormOp[] = [];
    let row = 0;
    const right = doc.items.reduce((edge, item) => Math.max(edge, item.x + item.w), -60);
    const top = doc.items.reduce((edge, item) => Math.min(edge, item.y), 0);
    // A MagicPath tab still on the front page has nothing to put on a card yet.
    const blank = new Set(
      (savedDesigns ?? [])
        .filter((design) => design.kind === "magicpath" && !hasDesign(design))
        .map((design) => design.id),
    );
    for (const design of savedDesigns ?? []) {
      if (blank.has(design.id)) continue;
      if (have.has(design.id) || sent.current.has(`${scopeKey}:${design.id}`)) continue;
      sent.current.add(`${scopeKey}:${design.id}`);
      ops.push({
        type: "put",
        item: {
          id: `design-${design.id}`,
          type: "design",
          x: right + 60,
          y: top + row * 214,
          w: 300,
          h: 190,
          text: design.title,
          url: design.url,
          ref: design.id,
        },
      });
      row += 1;
    }
    const known = new Set((savedDesigns ?? []).map((design) => design.id));
    const linked = new Set(doc.links.flatMap((link) => [link.from, link.to]));
    // Cards of closed tabs go, and so do ones that never held a design and have nothing joined.
    const gone = doc.items.filter(
      (item) =>
        item.type === "design" &&
        item.ref !== undefined &&
        (!known.has(item.ref) ||
          (blank.has(item.ref) &&
            !hasDesign({ kind: "magicpath", url: item.url ?? "" }) &&
            !linked.has(item.id))),
    );
    for (const item of gone) sent.current.delete(`${scopeKey}:${item.ref}`);
    if (gone.length > 0) ops.push({ type: "remove", ids: gone.map((item) => item.id) });
    // Titles follow the design board's tab.
    for (const item of doc.items) {
      const design = savedDesigns?.find((entry) => entry.id === item.ref);
      if (
        item.type === "design" &&
        design &&
        !blank.has(design.id) &&
        (design.title !== item.text || design.url !== item.url)
      ) {
        ops.push({ type: "patch", id: item.id, text: design.title, url: design.url });
      }
    }
    if (ops.length > 0) void boards.edit(level, ops);
  });

  const openDesign = (ref?: string) => {
    const store = useBrainstormStore.getState();
    if (level !== null && (store.boardsByProjectKey[scopeKey]?.boards.length ?? 0) === 0) {
      store.startChatCanvas(scopeKey, heading);
    }
    if (ref !== undefined) store.selectBoard(scopeKey, ref);
    setSurface("board");
  };

  /** Sends to the board's chat, starting it first if it has none yet. */
  const ask = async (
    text: string,
    mode: { plan?: boolean; model?: ModelSelection | null } = {},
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
          showChat();
        }
        return result === "sent" || result === "drafted";
      }
      const modelSelection = mode.model ?? chat.defaultModel();
      if (!modelSelection) {
        toastManager.add({ type: "error", title: gt("Connect an AI model first") });
        return false;
      }
      const threadId = chatThreadId ?? newThreadId();
      if (level === null) {
        await saveProjectThread({ environmentId, input: { projectId, threadId } });
        useBrainstormStore.getState().setProjectThread(projectKey, threadId);
      } else {
        useBrainstormStore.getState().setAttached(scopeKey, true, heading);
      }
      return await chat.create({
        threadId,
        title: level === null ? gt("Project brainstorm") : heading,
        text,
        modelSelection,
        interactionMode: mode.plan ? "plan" : "default",
      });
    } finally {
      setSending(false);
    }
  };

  const onMove = (move: BoardMove, model: ModelSelection | null) => {
    if (surface === "board") useBrainstormStore.getState().markStep("draw");
    return ask(surface === "board" ? move.prompt : askPrompt(move.prompt, selected), {
      plan: move.plan === true,
      model,
    });
  };

  // Where the board's chat works, which is where its hand-off is written and built.
  const workRoot = shell?.worktreePath ?? project?.workspaceRoot ?? null;
  const handoff = handoffFolder(doc.name, level);
  const handoffPath = `${workRoot?.replace(/\/+$/, "") ?? ""}/${handoff}`;

  /** Writes what Omnitrix knows into the hand-off, then asks the chat for the rest. */
  const sendHandoff = async (
    prompt: typeof handoffPrompt,
    note: string,
    model: ModelSelection | null,
  ) => {
    if (workRoot === null || project === null) return false;
    const own = boardsAt(scopeKey).boards;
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
          doc,
          projectDoc: level === null ? null : (boards.docFor(null) ?? null),
        }),
      },
    });
    if (written._tag !== "Success") return false;
    // Notes picked on the Notes surface narrow what is meant.
    const picked =
      surface === "notes" && selected.length > 0
        ? `${note}\n\nOnly these from my notes:\n${boardText({ items: [...selected], links: [] })}`
        : note;
    const sent = await ask(prompt(handoff, `${handoffPath}/context.md`, picked), { model });
    if (sent) useBrainstormStore.getState().markStep("build");
    return sent;
  };

  const ownDesigns = designBoards[scopeKey]?.boards ?? [];
  const sources = buildSources(
    doc,
    ownDesigns.length > 0 ? ownDesigns : (designBoards[projectKey]?.boards ?? []),
  );
  const canBuild = sources.notes > 0 || sources.design || shell !== null;

  /** Building changes files, so it says what it will work from and asks first. */
  const build = async (note: string, model: ModelSelection | null) => {
    const from = [
      sources.notes > 0 ? gt("{count} things on your notes", { count: sources.notes }) : null,
      sources.design ? gt("the MagicPath screens you selected, or all of them") : null,
      shell !== null ? gt("what was said in this chat") : null,
      note.trim() !== "" ? gt("your note: {note}", { note: note.trim().slice(0, 200) }) : null,
    ].filter((line) => line !== null);
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt("Build now? The agent will change files in {project}. It works from:\n\n{list}", {
        project: project?.title ?? "",
        list: from.map((line) => `- ${line}`).join("\n"),
      }),
    );
    return confirmed === true && (await sendHandoff(buildPrompt, note, model));
  };

  const buildInNewChat = async () => {
    if (await draftChat(handoffBuildPrompt(handoffPath))) close();
  };

  const onSend = async (text: string, model: ModelSelection | null) => {
    const board = surface === "board";
    const sent = await ask(board ? askDesignPrompt(text) : askPrompt(text, selected), { model });
    if (sent && board) useBrainstormStore.getState().markStep("draw");
    return sent;
  };

  /** Puts something on the notes board from anywhere, including while MagicPath is on screen. */
  const addToNotes = (item: Partial<BrainstormItem> & Pick<BrainstormItem, "type">) => {
    if (canvas.current !== null) {
      canvas.current.addItem(item.type, item);
    } else {
      const size = DEFAULT_SIZE[item.type];
      const bounds = boardBounds(doc);
      void boards.edit(level, [
        {
          type: "put",
          item: {
            id: `${item.type}-${randomUUID()}`,
            x: bounds === null ? 0 : bounds.right + 40,
            y: bounds === null ? 0 : bounds.top,
            w: size.w,
            h: size.h,
            text: "",
            ...item,
          },
        },
      ]);
    }
    toastManager.add({
      type: "success",
      title: gt("Added to your notes"),
      actionProps: { children: gt("Open notes"), onClick: () => setSurface("notes") },
    });
  };

  const newBoard = async () => {
    const threadId = newThreadId();
    if (await boards.edit(threadId, [{ type: "name", name: gt("Untitled board") }])) {
      show(threadId);
      setRenaming(true);
    }
  };

  const rename = (name: string) => {
    setRenaming(false);
    const next = name.trim();
    if (next !== "" && next !== doc.name) void boards.edit(level, [{ type: "name", name: next }]);
  };

  const copyBoard = async () => {
    try {
      await navigator.clipboard.writeText(boardText(doc));
      toastManager.add({ type: "success", title: gt("Copied the board as text") });
    } catch {
      toastManager.add({ type: "error", title: gt("Could not copy the board") });
    }
  };

  const deleteBoard = async () => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt(
        "Delete everything on the notes board? The chat, its messages and the MagicPath board are kept.",
      ),
      { variant: "destructive" },
    );
    if (!confirmed) return;
    if (await boards.edit(level, [{ type: "clear" }])) show(null);
  };

  const keepPicture = async (file: Blob) => {
    try {
      const prepared = await prepareImage(file);
      const result = await saveAsset({
        environmentId,
        input: { projectId, mimeType: prepared.mimeType, data: prepared.data },
      });
      if (result._tag !== "Success") return null;
      return { path: result.value.path, width: prepared.width, height: prepared.height };
    } catch {
      toastManager.add({ type: "error", title: gt("Could not add that picture") });
      return null;
    }
  };

  const addClipToNotes = (clip: DesktopOmnitrixClip) => {
    if (clip.kind === "text" && clip.text) {
      addToNotes({ type: "note", text: clip.text.slice(0, 1_000), color: "yellow" });
    } else if (clip.kind === "link" && clip.text) {
      addToNotes({ type: "link", url: clip.text.trim() });
    } else if (clip.kind === "image") {
      void window.desktopBridge?.omnitrix?.readClips?.([clip.id]).then(async (contents) => {
        const file = contents.files.find((entry) => entry.mimeType.startsWith("image/"));
        if (!file) return;
        const saved = await keepPicture(
          new Blob([new Uint8Array(file.data)], { type: file.mimeType }),
        );
        if (saved !== null) addToNotes({ type: "image", path: saved.path, text: clip.name || "" });
      });
    }
  };

  // Escape puts things away one layer at a time: the picker, the chat, then the pop-up.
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
      if (trayOpen) setTrayOpen(false);
      else if (guideShown) setGuideOpen(false);
      else if (chatOpen) setChatOpen(false);
      else close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers that the guide has been on screen
  useEffect(() => useBrainstormStore.getState().markGuideSeen(), []);

  const attached = level === null || designBoards[scopeKey]?.attached !== false;
  // Where things on this board can go: the project from a chat, and the other chats,
  // starting with the one you were last on.
  const targets: ReadonlyArray<SendTarget> = [
    ...(level === null ? [] : [{ threadId: null, title: gt("Project board") }]),
    ...list
      .filter((entry) => entry.threadId !== level)
      .toSorted((a, b) => Number(b.threadId === homeChat) - Number(a.threadId === homeChat))
      .slice(0, 8)
      .map((entry) => ({ threadId: entry.threadId, title: entry.title })),
  ];
  const keyOf = (threadId: ThreadId | null) =>
    threadId === null ? projectKey : chatScopeKey(projectKey, threadId);
  const boardsAt = (key: string) => {
    const store = useBrainstormStore.getState();
    return readScope(store.boardsByProjectKey, store.urlByProjectKey, key);
  };

  /** Copies or moves a MagicPath board. Returns how to take a move back, if it moved. */
  const transferDesign = (boardId: string, toLevel: ThreadId | null, keep: boolean) => {
    const toKey = keyOf(toLevel);
    const had = useBrainstormStore.getState().boardsByProjectKey[toKey]?.boards.length ?? 0;
    useBrainstormStore.getState().transferBoard(scopeKey, toKey, boardId, {
      keep,
      title: toLevel === null ? heading : titleOf(toLevel),
    });
    // The project always keeps one board, so a move from it can end up as a copy.
    if (keep || boardsAt(scopeKey).boards.some((board) => board.id === boardId)) return null;
    const after = boardsAt(toKey);
    if (after.boards.length === had) return null;
    const added = after.activeBoardId;
    return () =>
      useBrainstormStore
        .getState()
        .transferBoard(toKey, scopeKey, added, { keep: false, title: heading });
  };

  /** The MagicPath board on screen, to another level. */
  const shareBoard = (target: SendTarget, keep: boolean) => {
    const undo = transferDesign(boardsAt(scopeKey).activeBoardId, target.threadId, keep);
    toastManager.add({
      type: "success",
      title:
        undo === null
          ? gt("Added the board to {name}", { name: target.title })
          : gt("Moved the board to {name}", { name: target.title }),
      actionProps:
        undo === null
          ? { children: gt("Open it"), onClick: () => show(target.threadId) }
          : { children: gt("Undo"), onClick: undo },
    });
  };

  /** Notes to another board: the chosen ones, or all of them when `ids` is null. */
  const shareNotes = async (
    ids: ReadonlyArray<string> | null,
    target: SendTarget,
    keep: boolean,
  ) => {
    const plan = planNotesTransfer(
      doc,
      boards.docFor(target.threadId) ?? EMPTY_DOC,
      ids,
      (kind) => `${kind}-${randomUUID()}`,
    );
    // A MagicPath card carries its board along, but only when it was picked by hand.
    const designs =
      ids === null
        ? []
        : doc.items.filter((item) => item.type === "design" && ids.includes(item.id));
    if (plan === null && designs.length === 0) {
      toastManager.add({ type: "info", title: gt("There are no notes to send yet") });
      return;
    }
    if (plan !== null && !(await boards.edit(target.threadId, [...plan.put]))) return;
    const undoSteps: Array<() => void> = [];
    for (const design of designs) {
      if (design.ref === undefined) continue;
      const undo = transferDesign(design.ref, target.threadId, keep);
      if (undo !== null) undoSteps.push(undo);
    }
    if (plan !== null && !keep) {
      const removal: BrainstormOp[] = [{ type: "remove", ids: [...plan.sourceIds] }];
      const restore = inverseBoardOps(doc, removal);
      const added = plan.put.flatMap((op) => (op.type === "put" ? [op.item.id] : []));
      if (await boards.edit(level, removal)) {
        undoSteps.push(() => {
          void boards.edit(level, restore);
          void boards.edit(target.threadId, [{ type: "remove", ids: added }]);
        });
      }
    }
    // The project keeps its only MagicPath board, so moving just that card copies it.
    const stayed = keep || (plan === null && undoSteps.length === 0);
    toastManager.add({
      type: "success",
      title: stayed
        ? gt("Copied to {name}", { name: target.title })
        : gt("Moved to {name}", { name: target.title }),
      actionProps:
        undoSteps.length > 0
          ? { children: gt("Undo"), onClick: () => undoSteps.forEach((step) => step()) }
          : { children: gt("Open it"), onClick: () => show(target.threadId) },
    });
  };

  /** Puts a project or worktree file on the notes board. */
  const addArtifactToNotes = async (from: Project, item: ArtifactItem) => {
    const type = item.isImage ? "image" : "file";
    const inProject = from.workspaceRoot === project?.workspaceRoot;
    const full = `${from.workspaceRoot.replace(/\/+$/, "")}/${item.path}`;
    const path = inProject ? item.path : full;
    if (doc.items.some((entry) => entry.type === type && entry.path === path)) {
      toastManager.add({
        type: "info",
        title: gt("Already on your notes"),
        actionProps: { children: gt("Open notes"), onClick: () => setSurface("notes") },
      });
      return;
    }
    if (inProject) {
      addToNotes({ type, path, text: item.name });
      return;
    }
    // Outside the project folder: keep a copy of a picture, since the worktree may go away.
    if (!item.isImage) {
      addToNotes({ type: "file", path: full, text: item.name });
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
      if (saved !== null) addToNotes({ type: "image", path: saved.path, text: item.name });
    } catch {
      toastManager.add({ type: "error", title: gt("Could not add that picture") });
    }
  };

  const askProject = () => {
    show(null);
    setSurface("board");
    showChat();
  };

  const otherProjects = projects.filter(
    (candidate) => candidate.environmentId !== environmentId || candidate.id !== projectId,
  );
  // A chat that has no MagicPath board of its own is using the project's.
  const borrowing = level !== null && (designBoards[scopeKey]?.boards.length ?? 0) === 0;
  const dockThread = chatReady && shell !== null ? chatThreadId : null;
  // The MagicPath tab on screen: the chat's own, else the project's.
  const shownKey = borrowing ? projectKey : scopeKey;
  const shownBoards = designBoards[shownKey];
  const shownBoard =
    shownBoards?.boards.find((board) => board.id === shownBoards.activeBoardId) ??
    shownBoards?.boards[0];
  // Before anything is saved, the board is MagicPath's front page.
  const designable =
    shownBoard === undefined || (shownBoard.kind === "magicpath" && isMagicPathUrl(shownBoard.url));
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
    level !== null &&
    doc.items.length > 0;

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
          {renaming ? (
            <input
              autoFocus
              defaultValue={doc.name ?? ""}
              placeholder={gt("Name this board")}
              className="h-7 w-56 rounded-md border border-input bg-background px-2 text-sm font-medium outline-none focus-visible:border-ring"
              onBlur={(event) => rename(event.currentTarget.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") setRenaming(false);
              }}
            />
          ) : (
            <>
              <span className="hidden max-w-40 truncate text-xs text-muted-foreground @3xl:inline">
                {project?.title}
              </span>
              <ChevronRightIcon
                aria-hidden
                className="hidden size-3 shrink-0 text-muted-foreground @3xl:block"
              />
              <Menu>
                <MenuTrigger
                  render={<Button size="sm" variant="ghost" aria-label={gt("Switch board")} />}
                >
                  {level === null ? <LayoutGridIcon /> : <ZapIcon />}
                  <span className="max-w-72 truncate font-semibold">{heading}</span>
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
                  <MenuItem onClick={() => void newBoard()}>
                    <PlusIcon />
                    <T>New board</T>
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
            </>
          )}
          <div
            role="group"
            aria-label={gt("Surface")}
            className="ml-2 flex items-center rounded-lg border border-border p-0.5"
          >
            <Button
              size="xs"
              variant={surface === "board" ? "secondary" : "ghost"}
              aria-pressed={surface === "board"}
              onClick={() => setSurface("board")}
            >
              <BrainCircuitIcon />
              <T>Design</T>
            </Button>
            <Button
              size="xs"
              variant={surface === "notes" ? "secondary" : "ghost"}
              aria-pressed={surface === "notes"}
              onClick={() => setSurface("notes")}
            >
              <StickyNoteIcon />
              <T>Notes</T>
            </Button>
          </div>
          {targets.length > 0 &&
          !(surface === "board" && borrowing) &&
          !(surface === "notes" && doc.items.length === 0) ? (
            <SendToMenu
              targets={targets}
              copyLabel={
                surface === "board"
                  ? gt("Add this MagicPath board")
                  : selected.length > 0
                    ? gt("Copy the selected notes")
                    : gt("Copy all notes")
              }
              moveLabel={
                surface === "board"
                  ? level === null && (savedDesigns?.length ?? 0) <= 1
                    ? undefined
                    : gt("Move this MagicPath board")
                  : selected.length > 0
                    ? gt("Move the selected notes")
                    : gt("Move all notes")
              }
              onSend={(target, keep) => {
                if (surface === "board") shareBoard(target, keep);
                else {
                  void shareNotes(
                    selected.length > 0 ? selected.map((item) => item.id) : null,
                    target,
                    keep,
                  );
                }
              }}
              trigger={<Button size="xs" variant="ghost" aria-label={gt("Send to")} />}
            >
              <SendIcon />
              <span className="hidden @3xl:inline">
                <T>Send to</T>
              </span>
            </SendToMenu>
          ) : null}
          <span className="ml-auto flex items-center gap-1">
            {surface === "board" && designable && magic.state !== "unknown" ? (
              magic.state === "connected" ? (
                <span
                  role="status"
                  className={cn(
                    "hidden items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground @2xl:flex",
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
              variant={chatOpen ? "secondary" : "outline"}
              aria-pressed={chatOpen}
              onClick={() => {
                setGuideOpen(false);
                setChatOpen(!chatOpen);
              }}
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
                    variant={guideShown ? "secondary" : "ghost"}
                    aria-label={gt("How Brainstorm works")}
                    aria-pressed={guideShown}
                    onClick={() => {
                      setChatOpen(false);
                      setGuideOpen(!guideShown);
                    }}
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
                <MenuItem onClick={() => setRenaming(true)}>
                  <T>Rename board</T>
                </MenuItem>
                <MenuItem disabled={doc.items.length === 0} onClick={() => void copyBoard()}>
                  <CopyIcon />
                  <T>Copy notes as text</T>
                </MenuItem>
                {level !== null ? (
                  <MenuGroup>
                    <MenuSeparator />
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
                  </MenuGroup>
                ) : null}
                <MenuSeparator />
                {surface === "board" ? (
                  <>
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
                  </>
                ) : null}
                <MenuItem
                  render={<Link to="/settings/omnitrix" hash="omnitrix-brainstorm" />}
                  onClick={close}
                >
                  <Settings2Icon />
                  <T>Brainstorm settings</T>
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  disabled={doc.items.length === 0}
                  onClick={() => void deleteBoard()}
                >
                  <Trash2Icon />
                  <T>Clear the notes</T>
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
            {surface === "board" && (!isElectron || borrowing) ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
                {!isElectron ? (
                  <>
                    <span>
                      <T>
                        MagicPath opens in a browser tab in this version. The desktop app shows it
                        right here.
                      </T>
                    </span>
                    <Button size="xs" variant="outline" onClick={() => setSurface("notes")}>
                      <T>Use Notes</T>
                    </Button>
                  </>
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

            <div className="relative min-h-0 flex-1">
              {surface === "board" ? (
                <div className="flex size-full flex-col">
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
                      chatRef={
                        chatThreadId === null ? null : scopeThreadRef(environmentId, chatThreadId)
                      }
                      environmentId={environmentId}
                      projectId={projectId}
                      visible
                      zIndex={DESIGN_LAYER}
                      onAddArtifactToNotes={(from, item) => void addArtifactToNotes(from, item)}
                      onAddClipToNotes={addClipToNotes}
                      onSnapshotToNotes={async (base64) => {
                        const result = await saveAsset({
                          environmentId,
                          input: { projectId, mimeType: "image/png", data: base64 },
                        });
                        if (result._tag === "Success") {
                          addToNotes({
                            type: "image",
                            path: result.value.path,
                            text: gt("MagicPath snapshot"),
                          });
                        }
                      }}
                    />
                  </Suspense>
                </div>
              ) : boards.loaded ? (
                <BoardCanvas
                  key={level ?? "project"}
                  handleRef={canvas}
                  environmentId={environmentId}
                  cwd={project?.workspaceRoot ?? null}
                  doc={doc}
                  onEdit={(ops) => void boards.edit(level, ops)}
                  onSelection={setSelectedIds}
                  onExpand={(item: BrainstormItem) => void ask(expandPrompt(item))}
                  onOpenDesign={(item) => openDesign(item.ref)}
                  onPicture={keepPicture}
                  onFromProject={() => setTrayOpen(true)}
                  targets={targets}
                  onSend={(ids, target, keep) => void shareNotes(ids, target, keep)}
                />
              ) : (
                <div className="flex size-full items-center justify-center text-xs text-muted-foreground">
                  {boards.error ?? <Spinner />}
                </div>
              )}

              {surface === "notes" && trayOpen ? (
                <div className="absolute top-3 bottom-3 left-16 z-20 flex w-80 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg">
                  <BrainstormArtifactsTray
                    environmentId={environmentId}
                    project={project}
                    busyKey={null}
                    dropLabel={gt("Add to notes")}
                    dropEnabled
                    onClose={() => setTrayOpen(false)}
                    boardFolder={brainstormSnapshotFolder(snapshotScope)}
                    chatRef={chatRef}
                    scopeLabel={level === null ? gt("This board") : gt("This chat")}
                    onDropArtifact={(from, item) => void addArtifactToNotes(from, item)}
                    onDropClip={addClipToNotes}
                  />
                </div>
              ) : null}
            </div>

            {boards.loaded && workRoot !== null ? (
              <HandoffBar
                environmentId={environmentId}
                cwd={workRoot}
                folder={handoff}
                busy={busy}
                onBuildNew={() => void buildInNewChat()}
              />
            ) : null}

            {boards.loaded ? (
              <BoardPromptBar
                environmentId={environmentId}
                projectId={projectId}
                busy={busy}
                needsModel={!chatReady}
                selected={surface === "notes" ? selected : []}
                canBuild={canBuild}
                hideInput={chatOpen && dockThread !== null}
                handleRef={prompt}
                surface={surface}
                designable={designable}
                hasNotes={doc.items.length > 0}
                onSend={onSend}
                onMove={onMove}
                onBuild={build}
                onHandoff={(note, model) => sendHandoff(handoffPrompt, note, model)}
              />
            ) : null}
          </div>

          {guideShown ? (
            <aside aria-label={gt("Brainstorm guide")} className={asideClass}>
              <BrainstormGuide
                magic={magic}
                desktop={isElectron}
                projectOpen={shownBoard !== undefined && hasDesign(shownBoard)}
                designed={stepsDone.includes("draw")}
                built={stepsDone.includes("build")}
                onShowDesign={() => setSurface("board")}
                onTry={(text) => {
                  setSurface("board");
                  prompt.current?.fill(text);
                }}
                onShowNotes={() => setSurface("notes")}
                onBringIn={() => {
                  if (surface === "board") useBrainstormStore.getState().setTrayOpen(true);
                  else setTrayOpen(true);
                }}
                onJot={() => {
                  setSurface("notes");
                  window.setTimeout(() => canvas.current?.addNote(), 150);
                }}
                onClose={() => setGuideOpen(false)}
              />
            </aside>
          ) : chatOpen ? (
            <aside aria-label={gt("Brainstorm chat")} className={asideClass}>
              {dockThread !== null ? (
                <BrainstormChatDock
                  environmentId={environmentId}
                  threadId={dockThread}
                  onOpenChat={() => {
                    close();
                    void openChat(dockThread);
                  }}
                  onClose={() => setChatOpen(false)}
                />
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                  <MessageSquareIcon aria-hidden className="size-6 text-warning" />
                  <p className="text-xs text-muted-foreground">
                    {deleted ? (
                      <T>That chat was deleted. Its board is kept here.</T>
                    ) : (
                      <T>The chat starts with your first question to the AI.</T>
                    )}
                  </p>
                  <Button size="xs" variant="ghost" onClick={() => setChatOpen(false)}>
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
