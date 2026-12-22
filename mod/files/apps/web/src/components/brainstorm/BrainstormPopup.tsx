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
import { boardText } from "@t3tools/shared/brainstormBoard";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  CopyIcon,
  FolderIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { useBrainstormStore } from "~/brainstormStore";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { newThreadId } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useProject, useProjects, useThreadShell, useThreadShells } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentShellHasSnapshot } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";
import { BoardCanvas, type BoardCanvasHandle } from "./BoardCanvas";
import { BoardPromptBar } from "./BoardPromptBar";
import { prepareImage } from "./boardImages";
import { askPrompt, BUILD_PROMPT, expandPrompt, type BoardMove } from "./boardPrompts";
import { BOARD_STEPS } from "./boardSteps";
import { BrainstormArtifactsTray } from "./BrainstormArtifactsTray";
import { BrainstormChatDock } from "./BrainstormChatDock";
import { openBrainstorm, useBrainstormPopupStore, type BrainstormTarget } from "./brainstormPopupStore";
import { chatScopeKey, parseScopeKey } from "./brainstormScopes";
import { useBoards } from "./useBoards";
import { useBrainstormChat } from "./useBrainstormChat";
import { useBrainstormScope } from "./useBrainstormScope";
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
  const m = useMessages();
  const close = useBrainstormPopupStore((state) => state.close);
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const projects = useProjects();
  const boards = useBoards(environmentId, projectId);
  const shells = useThreadShells();
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  const designBoards = useBrainstormStore((state) => state.boardsByProjectKey);
  const designsLoaded = useBrainstormStore((state) => state.loadedProjects);
  const stepsHidden = useBrainstormStore((state) => state.stepsHidden);
  const chat = useBrainstormChat(environmentId, projectId);
  const { openChat } = useOpenBrainstormChat(environmentId, projectId);
  const saveProjectThread = useAtomCommand(serverEnvironment.brainstormSetProjectThread, {
    reportFailure: true,
  });
  const saveAsset = useAtomCommand(serverEnvironment.brainstormSaveAsset, { reportFailure: true });
  const canvas = useRef<BoardCanvasHandle>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);

  // Also starts syncing this project's design boards.
  const { projectKey } = useBrainstormScope({ environmentId, projectId, threadRef: null });

  const level = target.threadId === boards.projectThreadId ? null : target.threadId;
  const scopeKey = level === null ? projectKey : chatScopeKey(projectKey, level);
  const doc = boards.docFor(level) ?? EMPTY_DOC;
  const chatThreadId = level ?? boards.projectThreadId;
  const chatRef = chatThreadId === null ? null : scopeThreadRef(environmentId, chatThreadId);
  const shell = useThreadShell(chatRef);
  const shellsLoaded = useEnvironmentShellHasSnapshot(environmentId);
  const draftIds = new Set<string>(Object.values(drafts).map((draft) => draft.threadId));
  const shellOf = (threadId: string) =>
    shells.find((entry) => entry.environmentId === environmentId && entry.id === threadId);
  const chatReady = chatThreadId !== null && (shell !== null || draftIds.has(chatThreadId));
  const thinking = threadRuntimeIsActive(shell?.runtime ?? null);
  const busy = sending || thinking;
  const planned = chatReady && shell?.interactionMode === "plan" && !busy;
  const selected = doc.items.filter((item) => selectedIds.includes(item.id));

  const heading =
    doc.name || (level === null ? gt("Project board") : (shellOf(level)?.title ?? gt("Untitled board")));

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
  const list = [...levels]
    .map((threadId) => ({
      threadId,
      title:
        boards.docFor(threadId)?.name || shellOf(threadId)?.title || gt("Untitled board"),
      updatedAt: String(shellOf(threadId)?.updatedAt ?? ""),
    }))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const show = (threadId: ThreadId | null) => {
    setSelectedIds([]);
    setDesignOpen(false);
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
    const have = new Set(doc.items.filter((item) => item.type === "design").map((item) => item.ref));
    const ops: BrainstormOp[] = [];
    let row = 0;
    const right = doc.items.reduce((edge, item) => Math.max(edge, item.x + item.w), -60);
    const top = doc.items.reduce((edge, item) => Math.min(edge, item.y), 0);
    for (const design of savedDesigns ?? []) {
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
    const gone = doc.items.filter(
      (item) => item.type === "design" && item.ref !== undefined && !known.has(item.ref),
    );
    if (gone.length > 0) ops.push({ type: "remove", ids: gone.map((item) => item.id) });
    // Titles follow the design board's tab.
    for (const item of doc.items) {
      const design = savedDesigns?.find((entry) => entry.id === item.ref);
      if (item.type === "design" && design && (design.title !== item.text || design.url !== item.url)) {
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
    setDesignOpen(true);
  };

  /** Sends to the board's chat, starting it first if it has none yet. */
  const ask = async (text: string, mode: { plan?: boolean; model?: ModelSelection | null } = {}) => {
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
          setChatOpen(true);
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

  const onMove = (move: BoardMove, model: ModelSelection | null) =>
    void ask(askPrompt(move.prompt, selected), { plan: move.plan === true, model });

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
      gt("Delete everything on this board? The chat and its messages are kept."),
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

  const dropClip = (clip: DesktopOmnitrixClip) => {
    if (clip.kind === "text" && clip.text) {
      canvas.current?.addItem("note", { text: clip.text.slice(0, 1_000) });
    } else if (clip.kind === "link" && clip.text) {
      canvas.current?.addItem("link", { url: clip.text.trim() });
    } else if (clip.kind === "image") {
      void window.desktopBridge?.omnitrix?.readClips?.([clip.id]).then((contents) => {
        const file = contents.files.find((entry) => entry.mimeType.startsWith("image/"));
        if (file) {
          canvas.current?.addPicture(new Blob([new Uint8Array(file.data)], { type: file.mimeType }));
        }
      });
    }
  };

  // Escape puts things away one layer at a time: a design page, the picker, then the board.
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
      if (designOpen) setDesignOpen(false);
      else if (trayOpen) setTrayOpen(false);
      else close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const runStep = (id: (typeof BOARD_STEPS)[number]["id"]) => {
    if (id === "note") canvas.current?.addNote();
    else if (id === "drop") canvas.current?.pickImage();
    else if (id === "ask") prompt.current?.focus();
    else if (id === "connect") canvas.current?.groupSelection();
  };

  const otherProjects = projects.filter(
    (candidate) => candidate.environmentId !== environmentId || candidate.id !== projectId,
  );
  const dockThread = chatReady && shell !== null ? chatThreadId : null;
  const deleted =
    chatThreadId !== null && shellsLoaded && shell === null && !draftIds.has(chatThreadId) && level !== null && doc.items.length > 0;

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
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="ghost" aria-label={gt("Switch board")} />}>
                <span className="max-w-72 truncate font-semibold">{heading}</span>
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="start" className="max-w-80">
                <MenuItem onClick={() => void newBoard()}>
                  <PlusIcon />
                  <T>New board</T>
                </MenuItem>
                <MenuSeparator />
                <MenuItem onClick={() => show(null)}>
                  <LayoutGridIcon />
                  <T>Project board</T>
                  {level === null ? <CheckIcon className="ml-auto" /> : null}
                </MenuItem>
                {list.map((entry) => (
                  <MenuItem key={entry.threadId} onClick={() => show(entry.threadId)}>
                    <ZapIcon />
                    <span className="truncate">{entry.title}</span>
                    {entry.threadId === level ? <CheckIcon className="ml-auto" /> : null}
                  </MenuItem>
                ))}
                {otherProjects.length > 0 ? <MenuSeparator /> : null}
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
              </MenuPopup>
            </Menu>
          )}
          <span className="hidden truncate text-xs text-muted-foreground @2xl:inline">
            {project?.title}
          </span>
          <span className="ml-auto flex items-center gap-1">
            <Button
              size="xs"
              variant={chatOpen ? "secondary" : "outline"}
              aria-pressed={chatOpen}
              onClick={() => setChatOpen(!chatOpen)}
            >
              <MessageSquareIcon />
              <T>Chat</T>
              {thinking ? <Spinner className="size-3" /> : null}
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={stepsHidden ? gt("Show the tips") : gt("Hide the tips")}
              aria-pressed={!stepsHidden}
              onClick={() => useBrainstormStore.getState().setStepsHidden(!stepsHidden)}
            >
              <CircleHelpIcon />
            </Button>
            <Menu>
              <MenuTrigger render={<Button size="icon-xs" variant="ghost" aria-label={gt("Board options")} />}>
                <MoreHorizontalIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => setRenaming(true)}>
                  <T>Rename board</T>
                </MenuItem>
                <MenuItem onClick={() => void copyBoard()}>
                  <CopyIcon />
                  <T>Copy as text</T>
                </MenuItem>
                <MenuItem onClick={() => void deleteBoard()}>
                  <Trash2Icon />
                  <T>Clear this board</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
            <Button size="icon-xs" variant="ghost" aria-label={gt("Close the board")} onClick={close}>
              <XIcon />
            </Button>
          </span>
        </header>

        <div className="relative flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1">
            {boards.loaded ? (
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
                onAddDesign={() => openDesign()}
              />
            ) : (
              <div className="flex size-full items-center justify-center text-xs text-muted-foreground">
                {boards.error ?? <Spinner />}
              </div>
            )}

            {!stepsHidden && boards.loaded ? (
              <aside
                aria-label={gt("Tips")}
                className="absolute top-3 right-3 z-10 w-60 rounded-xl max-md:hidden border border-border bg-card/95 p-2.5 shadow-sm"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <h2 className="text-xs font-semibold">
                    <T>Ways to use this board</T>
                  </h2>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Hide the tips")}
                    onClick={() => useBrainstormStore.getState().setStepsHidden(true)}
                  >
                    <XIcon />
                  </Button>
                </div>
                <ol className="space-y-1.5">
                  {BOARD_STEPS.map((step, index) => {
                    const done = step.done(doc);
                    return (
                      <li key={step.id} className="flex items-start gap-2 text-xs">
                        <span
                          aria-hidden
                          className={
                            done
                              ? "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-warning text-foreground"
                              : "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-border text-2xs text-muted-foreground"
                          }
                        >
                          {done ? <CheckIcon className="size-3" /> : index + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{m(step.title)}</span>
                          <span className="block text-2xs text-muted-foreground">{m(step.hint)}</span>
                        </span>
                        {step.id !== "keep" ? (
                          <Button size="xs" variant="ghost" onClick={() => runStep(step.id)}>
                            <T>Try</T>
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              </aside>
            ) : null}

            {boards.loaded ? (
              <BoardPromptBar
                environmentId={environmentId}
                projectId={projectId}
                busy={busy}
                needsModel={!chatReady}
                selected={selected}
                planned={planned}
                inputRef={prompt}
                onSend={(text, model) => ask(askPrompt(text, selected), { model })}
                onMove={onMove}
                onBuild={() => void ask(BUILD_PROMPT)}
              />
            ) : null}

            {trayOpen ? (
              <div className="absolute top-3 bottom-3 left-16 z-20 flex w-80 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg">
                <BrainstormArtifactsTray
                  environmentId={environmentId}
                  project={project}
                  busyKey={null}
                  onClose={() => setTrayOpen(false)}
                  onDropArtifact={(_project, item) =>
                    canvas.current?.addItem(item.isImage ? "image" : "file", {
                      path: item.path,
                      text: item.name,
                    })
                  }
                  onDropClip={dropClip}
                />
              </div>
            ) : null}

            {designOpen ? (
              <div className="absolute inset-0 z-30 flex flex-col bg-background">
                <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-2">
                  <Button size="xs" variant="ghost" onClick={() => setDesignOpen(false)}>
                    <T>Back to the board</T>
                  </Button>
                </div>
                <Suspense fallback={null}>
                  <BrainstormPanel
                    key={level ?? "project"}
                    threadRef={level === null ? null : scopeThreadRef(environmentId, level)}
                    environmentId={environmentId}
                    projectId={projectId}
                    standalone
                    visible
                    zIndex={DESIGN_LAYER}
                  />
                </Suspense>
              </div>
            ) : null}
          </div>

          {chatOpen ? (
            <aside
              aria-label={gt("Brainstorm chat")}
              className="absolute inset-y-0 right-0 z-[46] flex w-full max-w-md flex-col border-l border-border bg-background shadow-xl @4xl:static @4xl:w-96 @4xl:shrink-0 @4xl:shadow-none"
            >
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
