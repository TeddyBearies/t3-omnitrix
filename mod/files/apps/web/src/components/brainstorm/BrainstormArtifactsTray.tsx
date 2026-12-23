import type { DesktopOmnitrixClip, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import {
  ClipboardIcon,
  FileCode2Icon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  GripVerticalIcon,
  ImageIcon,
  Loader2Icon,
  PresentationIcon,
  SearchIcon,
  SendIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useGT, useMessages, msg } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useBrainstormStore, type BrainstormTrayTab } from "~/brainstormStore";
import { useOmnitrixClipStore } from "~/components/omnitrix/clipboardStore";
import {
  classifyArtifact,
  filterAndSortArtifacts,
  isProjectArtifactPath,
  type ArtifactCategoryId,
  type ArtifactItem,
} from "~/components/projectArtifacts";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import {
  useQuietThreadVisibleTurnItems,
  useServerConfigs,
  useThreadCheckpointSummaries,
  useThreadShell,
} from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { useProjectPathSearch } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import type { Project } from "~/types";
import { useNativeFileDrag } from "~/useNativeFileDrag";

import { collectChatFiles } from "./chatFiles";

const TRAY_ARTIFACT_LIMIT = 120;
const TRAY_CATEGORIES: ReadonlyArray<{
  readonly id: ArtifactCategoryId;
  readonly label: string;
}> = [
  { id: "all", label: msg("All") },
  { id: "images", label: msg("Images") },
  { id: "notes", label: msg("Notes") },
  { id: "pdfs", label: msg("PDFs") },
  { id: "presentations", label: msg("Decks") },
];

function fullWorkspacePath(project: Project, relativePath: string): string {
  return `${project.workspaceRoot.replace(/\/+$/, "")}/${relativePath}`;
}

function CategoryIcon({
  category,
  className,
}: {
  readonly category: ArtifactItem["category"];
  readonly className: string;
}) {
  switch (category) {
    case "images":
      return <ImageIcon className={className} />;
    case "pdfs":
    case "documents":
      return <FileTextIcon className={className} />;
    case "presentations":
      return <PresentationIcon className={className} />;
    case "notes":
      return <FileCode2Icon className={className} />;
    default:
      return <FileIcon className={className} />;
  }
}

interface BrainstormArtifactsTrayProps {
  readonly environmentId: EnvironmentId;
  readonly project: Project | null;
  readonly busyKey: string | null;
  readonly refreshNonce?: number;
  readonly onClose: () => void;
  readonly onDropArtifact: (project: Project, item: ArtifactItem) => void;
  readonly onIdeateArtifact?: ((project: Project, item: ArtifactItem) => void) | undefined;
  readonly onDropClip: (clip: DesktopOmnitrixClip) => void;
  readonly onClipToChat?: ((clip: DesktopOmnitrixClip) => void) | undefined;
  /** Puts an artifact or clip on the free-form notes board. */
  readonly onAddArtifactToNotes?: ((project: Project, item: ArtifactItem) => void) | undefined;
  readonly onAddClipToNotes?: ((clip: DesktopOmnitrixClip) => void) | undefined;
  /** Where this board's snapshots are saved; they count as this board's files. */
  readonly boardFolder?: string | undefined;
  /** The connected chat: what it made or changed counts too. */
  readonly chatRef?: ScopedThreadRef | null | undefined;
  /** What to call that narrower view, "This chat" or "This board". */
  readonly scopeLabel?: string | undefined;
  /** Wording and availability of the drop action. Defaults to dropping on the live canvas. */
  readonly dropLabel?: string;
  readonly dropEnabled?: boolean;
}

export function BrainstormArtifactsTray({
  environmentId,
  project,
  busyKey,
  refreshNonce = 0,
  onClose,
  onDropArtifact,
  onIdeateArtifact,
  onDropClip,
  onClipToChat,
  onAddArtifactToNotes,
  onAddClipToNotes,
  boardFolder,
  chatRef = null,
  scopeLabel,
  dropLabel,
  dropEnabled = isElectron,
}: BrainstormArtifactsTrayProps) {
  const gt = useGT();
  const m = useMessages();
  const mineLabel = scopeLabel ?? gt("This board");
  const drop = dropLabel ?? gt("Drop on page");
  const activeTab = useBrainstormStore((state) => state.trayTab);
  const setTrayTab = useBrainstormStore((state) => state.setTrayTab);
  const clips = useOmnitrixClipStore((state) => state.clips);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ArtifactCategoryId>("all");
  // null until picked: the narrow view whenever it has something to show.
  const [onlyMine, setOnlyMine] = useState<boolean | null>(null);

  const capabilities = useServerConfigs().get(environmentId)?.environment.capabilities;
  const hasLibrary = project !== null && capabilities?.artifactLibrary === true;
  const listed = useEnvironmentQuery(
    hasLibrary && project
      ? projectEnvironment.listArtifacts({
          environmentId: project.environmentId,
          input: { cwd: project.workspaceRoot },
        })
      : null,
  );
  const baseTarget = {
    environmentId,
    cwd: !hasLibrary && project ? project.workspaceRoot : null,
    query: "",
    kind: "file" as const,
  };
  const searchOptions = { allowEmptyQuery: true };
  const images = useProjectPathSearch(
    { ...baseTarget, imageOnly: true },
    TRAY_ARTIFACT_LIMIT,
    searchOptions,
  );
  const files = useProjectPathSearch(baseTarget, TRAY_ARTIFACT_LIMIT, searchOptions);

  const relist = useStableCallback(() => {
    listed.refresh();
    images.refresh();
    files.refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes workspace artifact list when Brainstorm saves a new snapshot
  useEffect(() => {
    if (refreshNonce !== 0) relist();
  }, [refreshNonce, relist]);

  const allArtifacts: ArtifactItem[] =
    project === null
      ? []
      : hasLibrary
        ? (listed.data?.files ?? []).map((file) => ({
            ...classifyArtifact(file.path),
            sizeBytes: file.byteLength,
            modifiedAt: file.modifiedAt,
          }))
        : [
            ...new Set(
              [...images.entries, ...files.entries]
                .map((entry) => entry.path)
                .filter(isProjectArtifactPath),
            ),
          ].map(classifyArtifact);

  // A chat in a worktree writes there, not in the project folder.
  const shell = useThreadShell(chatRef);
  const chatThread = shell === null ? null : chatRef;
  const checkpoints = useThreadCheckpointSummaries(chatThread);
  const turnItems = useQuietThreadVisibleTurnItems(chatThread);
  const worktree = shell?.worktreePath ?? null;
  const chatProject =
    project === null || worktree === null ? project : { ...project, workspaceRoot: worktree };
  const worktreeListed = useEnvironmentQuery(
    hasLibrary && project && worktree !== null
      ? projectEnvironment.listArtifacts({
          environmentId: project.environmentId,
          input: { cwd: worktree },
        })
      : null,
  );
  const chatPaths =
    chatProject === null || chatThread === null
      ? new Set<string>()
      : collectChatFiles(chatProject.workspaceRoot, checkpoints, turnItems);
  const seen = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relists the workspace when the chat writes another file
  useEffect(() => {
    if (chatPaths.size === seen.current) return;
    seen.current = chatPaths.size;
    listed.refresh();
    worktreeListed.refresh();
    images.refresh();
    files.refresh();
  });

  const chatCandidates: ArtifactItem[] =
    worktree === null
      ? allArtifacts
      : hasLibrary
        ? (worktreeListed.data?.files ?? []).map((file) => ({
            ...classifyArtifact(file.path),
            sizeBytes: file.byteLength,
            modifiedAt: file.modifiedAt,
          }))
        : [...chatPaths].filter(isProjectArtifactPath).map(classifyArtifact);
  const fromChat = chatCandidates.filter((item) => chatPaths.has(item.path));
  const taken = new Set(fromChat.map((item) => item.path));
  const mine = [
    ...fromChat,
    ...(boardFolder === undefined
      ? []
      : allArtifacts.filter(
          (item) => item.path.startsWith(`${boardFolder}/`) && !taken.has(item.path),
        )),
  ];
  const hasScope = boardFolder !== undefined || chatRef !== null;
  const showMine = hasScope && (onlyMine ?? mine.length > 0);
  const fromChatItems = new Set(fromChat);

  const filteredArtifacts = filterAndSortArtifacts(showMine ? mine : allArtifacts, {
    query,
    category,
    folder: null,
    extension: null,
    sort: "newest",
  });

  const isLoading = listed.isPending || images.isPending || files.isPending;

  const setTab = (tab: BrainstormTrayTab) => setTrayTab(tab);

  return (
    <aside
      aria-label={gt("Files and clips")}
      className="flex w-64 shrink-0 flex-col border-l border-border/70 bg-card/85 text-xs"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border/70 px-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("artifacts")}
            className={cn(
              "inline-flex items-center gap-1 rounded px-2 py-1 text-2xs font-medium transition-colors",
              activeTab === "artifacts"
                ? "bg-warning/15 text-warning-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <FolderIcon className="size-3" />
            <span>{gt("Artifacts")}</span>
            <span className="font-mono text-3xs opacity-70">{allArtifacts.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("clips")}
            className={cn(
              "inline-flex items-center gap-1 rounded px-2 py-1 text-2xs font-medium transition-colors",
              activeTab === "clips"
                ? "bg-warning/15 text-warning-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <ClipboardIcon className="size-3" />
            <span>{gt("Clips")}</span>
            <span className="font-mono text-3xs opacity-70">{clips.length}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={gt("Close files")}
          className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>

      {activeTab === "artifacts" ? (
        <>
          <div className="space-y-1.5 border-b border-border/60 p-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder={gt("Filter files…")}
                aria-label={gt("Filter files")}
                className="h-7 w-full rounded-md border border-border/70 bg-background/80 pr-2 pl-6.5 text-2xs text-foreground outline-none focus:border-warning/60"
              />
            </div>
            {hasScope ? (
              <div role="group" aria-label={gt("Which files")} className="flex gap-1">
                {[
                  { mine: true, label: mineLabel, count: mine.length },
                  { mine: false, label: gt("Whole project"), count: allArtifacts.length },
                ].map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={showMine === option.mine}
                    onClick={() => setOnlyMine(option.mine)}
                    className={cn(
                      "flex-1 rounded-md border px-1.5 py-1 text-2xs transition-colors",
                      showMine === option.mine
                        ? "border-warning/50 bg-warning/15 font-medium text-warning-foreground"
                        : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label} <span className="font-mono opacity-70">{option.count}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-1">
              {TRAY_CATEGORIES.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCategory(pill.id)}
                  className={cn(
                    "rounded border px-1.5 py-0.5 text-3xs transition-colors",
                    category === pill.id
                      ? "border-warning/50 bg-warning/15 font-medium text-warning-foreground"
                      : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m(pill.label)}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {project === null ? (
              <p className="p-3 text-center text-2xs text-muted-foreground">
                {gt("Open a project to browse its files.")}
              </p>
            ) : isLoading && filteredArtifacts.length === 0 ? (
              <div className="flex items-center justify-center gap-1.5 p-4 text-2xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" />
                <span>{gt("Looking for files…")}</span>
              </div>
            ) : filteredArtifacts.length === 0 ? (
              <p className="p-3 text-center text-2xs text-muted-foreground">
                {showMine && mine.length === 0
                  ? gt(
                      "Nothing here yet. Files the chat writes and board snapshots show up in this list.",
                    )
                  : gt("No files match.")}
              </p>
            ) : (
              <ul className="space-y-1">
                {filteredArtifacts.slice(0, 60).map((item) => (
                  <TrayArtifactRow
                    key={item.path}
                    project={fromChatItems.has(item) ? (chatProject ?? project) : project}
                    item={item}
                    busy={busyKey === `artifact:${item.path}`}
                    onDrop={() =>
                      onDropArtifact(
                        fromChatItems.has(item) ? (chatProject ?? project) : project,
                        item,
                      )
                    }
                    dropLabel={drop}
                    dropEnabled={dropEnabled}
                    onIdeate={
                      onIdeateArtifact &&
                      (() =>
                        onIdeateArtifact(
                          fromChatItems.has(item) ? (chatProject ?? project) : project,
                          item,
                        ))
                    }
                    onAddToNotes={
                      onAddArtifactToNotes &&
                      (() =>
                        onAddArtifactToNotes(
                          fromChatItems.has(item) ? (chatProject ?? project) : project,
                          item,
                        ))
                    }
                  />
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-border/60 bg-muted/20 px-2.5 py-1.5 text-3xs text-muted-foreground">
            {gt("Nothing is sent on its own. Your clipboard is never synced to MagicPath.")}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {clips.length === 0 ? (
              <p className="p-3 text-center text-2xs text-muted-foreground">
                {gt(
                  "No clips yet. Drop a screenshot or file on the Watch or Notch to collect them here.",
                )}
              </p>
            ) : (
              <ul className="space-y-1">
                {clips.map((clip) => (
                  <TrayClipRow
                    key={clip.id}
                    clip={clip}
                    busy={busyKey === `clip:${clip.id}`}
                    onDrop={() => onDropClip(clip)}
                    dropLabel={drop}
                    dropEnabled={dropEnabled}
                    onToChat={onClipToChat && (() => onClipToChat(clip))}
                    onAddToNotes={onAddClipToNotes && (() => onAddClipToNotes(clip))}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}

function TrayArtifactRow({
  project,
  item,
  busy,
  onDrop,
  dropLabel,
  dropEnabled,
  onIdeate,
  onAddToNotes,
}: {
  readonly project: Project;
  readonly item: ArtifactItem;
  readonly busy: boolean;
  readonly onDrop: () => void;
  readonly dropLabel: string;
  readonly dropEnabled: boolean;
  readonly onIdeate?: (() => void) | undefined;
  readonly onAddToNotes?: (() => void) | undefined;
}) {
  const gt = useGT();
  const asset = useAssetUrlState(
    item.isImage ? project.environmentId : null,
    item.isImage
      ? { _tag: "draft-workspace-file", cwd: project.workspaceRoot, path: item.path }
      : null,
  );
  const drag = useNativeFileDrag(project.environmentId, () =>
    fullWorkspacePath(project, item.path),
  );
  const canDrag = drag.draggable === true;

  return (
    <li
      {...(canDrag ? { draggable: true, onDragStart: drag.onDragStart } : {})}
      className="group rounded-md border border-border/60 bg-background/70 p-1.5 transition-colors hover:border-warning/40"
    >
      <div className="flex items-center gap-1.5">
        {canDrag ? (
          <GripVerticalIcon
            className="size-3 shrink-0 cursor-grab text-muted-foreground/60 group-hover:text-muted-foreground"
            aria-hidden="true"
          />
        ) : null}
        <div className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded border border-border/60 bg-muted/40">
          {item.isImage && asset._tag === "Success" ? (
            <img
              src={asset.url}
              alt={item.name}
              loading="lazy"
              className="size-full object-cover"
            />
          ) : (
            <CategoryIcon category={item.category} className="size-3.5 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-2xs font-medium text-foreground">{item.name}</div>
          <div className="truncate text-3xs text-muted-foreground">
            {item.folder || gt("Project folder")}
          </div>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-1">
        {item.isImage && dropEnabled ? (
          <button
            type="button"
            disabled={busy}
            onClick={onDrop}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground hover:bg-warning/20 disabled:opacity-50"
          >
            {busy ? (
              <Loader2Icon className="size-2.5 animate-spin" />
            ) : (
              <ImageIcon className="size-2.5" />
            )}
            <span>{dropLabel}</span>
          </button>
        ) : null}
        {onAddToNotes ? (
          <button
            type="button"
            onClick={onAddToNotes}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border/70 bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground hover:bg-accent"
          >
            <FileTextIcon className="size-2.5" />
            <span>{gt("To notes")}</span>
          </button>
        ) : null}
        {onIdeate ? (
          <button
            type="button"
            onClick={onIdeate}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border/70 bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground hover:bg-accent"
          >
            <ZapIcon className="size-2.5" />
            <span>{gt("Ask about it")}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}

function TrayClipRow({
  clip,
  busy,
  onDrop,
  dropLabel,
  dropEnabled,
  onToChat,
  onAddToNotes,
}: {
  readonly clip: DesktopOmnitrixClip;
  readonly busy: boolean;
  readonly onDrop: () => void;
  readonly dropLabel: string;
  readonly dropEnabled: boolean;
  readonly onToChat?: (() => void) | undefined;
  readonly onAddToNotes?: (() => void) | undefined;
}) {
  const gt = useGT();
  const isImageClip =
    clip.kind === "image" ||
    Boolean(clip.thumb) ||
    Boolean(clip.name && /\.(?:png|jpe?g|webp|gif|svg)$/i.test(clip.name));

  return (
    <li className="rounded-md border border-border/60 bg-background/70 p-1.5 transition-colors hover:border-warning/40">
      <div className="flex items-center gap-1.5">
        <div className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded border border-border/60 bg-muted/40">
          {clip.thumb ? (
            <img
              src={clip.thumb}
              alt={clip.name || clip.preview}
              className="size-full object-cover"
            />
          ) : isImageClip ? (
            <ImageIcon className="size-3.5 text-muted-foreground" />
          ) : (
            <ClipboardIcon className="size-3.5 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-2xs font-medium text-foreground">
            {clip.name || clip.preview}
          </div>
          <div className="truncate text-3xs text-muted-foreground">
            {clip.source ?? clip.kind}
            {clip.pinned ? ` · ${gt("Pinned")}` : ""}
          </div>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-1">
        {isImageClip && dropEnabled ? (
          <button
            type="button"
            disabled={busy}
            onClick={onDrop}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground hover:bg-warning/20 disabled:opacity-50"
          >
            {busy ? (
              <Loader2Icon className="size-2.5 animate-spin" />
            ) : (
              <ImageIcon className="size-2.5" />
            )}
            <span>{dropLabel}</span>
          </button>
        ) : null}
        {onAddToNotes ? (
          <button
            type="button"
            onClick={onAddToNotes}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border/70 bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground hover:bg-accent"
          >
            <FileTextIcon className="size-2.5" />
            <span>{gt("To notes")}</span>
          </button>
        ) : null}
        {onToChat ? (
          <button
            type="button"
            onClick={onToChat}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border/70 bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground hover:bg-accent"
          >
            <SendIcon className="size-2.5" />
            <span>{gt("To chat")}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}
