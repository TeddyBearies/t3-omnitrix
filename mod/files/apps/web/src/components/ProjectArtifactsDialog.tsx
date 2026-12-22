import { T, useGT } from "gt-react";
import {
  ArrowUpDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileCode2Icon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  FolderIcon,
  FolderOpenIcon,
  ImageIcon,
  LayoutGridIcon,
  ListIcon,
  Loader2Icon,
  Maximize2Icon,
  PanelRightIcon,
  PlusIcon,
  PresentationIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { formatRelativeTimeLabel } from "../timestampFormat";

import { useAssetUrlState } from "../assets/assetUrls";
import { useBrainstormStore } from "../brainstormStore";
import { useComposerHandleContext } from "../composerHandleContext";
import { useFileContextMenu } from "../fileContextMenu";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { useOmnitrixConfig } from "../omnitrixConfig";
import { useRightPanelStore } from "../rightPanelStore";
import { useServerConfigs, useThreadShell } from "../state/entities";
import { projectEnvironment } from "../state/projects";
import { useProjectPathSearch } from "../state/queries";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { useNativeFileDrag } from "../useNativeFileDrag";
import type { Project } from "../types";
import { AttachmentFilePreview } from "./files/AttachmentFilePreview";
import {
  ARTIFACT_CATEGORY_IDS,
  artifactCategoryLabel,
  artifactMimeType,
  buildArtifactFolderTree,
  classifyArtifact,
  filterAndSortArtifacts,
  isProjectArtifactPath,
  isTextReadArtifact,
  summarizeArtifactCategories,
  summarizeArtifactExtensions,
  type ArtifactCategoryId,
  type ArtifactFolderNode,
  type ArtifactItem,
  type ArtifactSortMode,
} from "./projectArtifacts";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { toastManager } from "./ui/toast";
import { openBrainstormForThread } from "~/components/brainstorm/brainstormPopupStore";

const PROJECT_ARTIFACT_LIMIT = 200;
const INITIAL_VISIBLE_COUNT = 60;
/** Larger files travel badly in one message; they can be copied in Finder instead. */
const IMPORT_MAX_BYTES = 20 * 1024 * 1024;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function itemDetails(item: ArtifactItem): string {
  return [
    item.modifiedAt === undefined
      ? null
      : formatRelativeTimeLabel(new Date(item.modifiedAt).toISOString()),
    item.sizeBytes === undefined ? null : formatSize(item.sizeBytes),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () =>
      resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1)),
    );
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

/** A card or row that can be dragged into Finder, another app or the message box. */
function Draggable({
  project,
  path,
  onStart,
  render,
}: {
  project: Project;
  path: string;
  onStart: () => void;
  render: (drag: ReturnType<typeof useNativeFileDrag>) => ReactNode;
}) {
  const drag = useNativeFileDrag(project.environmentId, () => fullWorkspacePath(project, path));
  return render({
    draggable: drag.draggable,
    onDragStart: (event) => {
      onStart();
      drag.onDragStart(event);
    },
  });
}

function ActionButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border bg-background px-2.5 py-1 text-xs text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
    >
      {label}
    </button>
  );
}

type ViewMode = "grid" | "list";

function artifactResource(project: Project, path: string) {
  return { _tag: "draft-workspace-file" as const, cwd: project.workspaceRoot, path };
}

function fullWorkspacePath(project: Project, relativePath: string): string {
  const root = project.workspaceRoot.replace(/\/+$/, "");
  return `${root}/${relativePath}`;
}

function categoryVisual(category: Exclude<ArtifactCategoryId, "all">) {
  switch (category) {
    case "images":
      return {
        icon: ImageIcon,
        badgeClass: "bg-info/15 text-info border-info/30",
        tileClass: "bg-info/5",
      };
    case "pdfs":
      return {
        icon: FileTextIcon,
        badgeClass: "bg-destructive/15 text-destructive border-destructive/30",
        tileClass: "bg-destructive/5",
      };
    case "presentations":
      return {
        icon: PresentationIcon,
        badgeClass: "bg-warning/15 text-warning border-warning/30",
        tileClass: "bg-warning/5",
      };
    case "documents":
      return {
        icon: FileTextIcon,
        badgeClass: "bg-primary/15 text-primary border-primary/30",
        tileClass: "bg-primary/5",
      };
    case "spreadsheets":
      return {
        icon: FileSpreadsheetIcon,
        badgeClass: "bg-success/15 text-success border-success/30",
        tileClass: "bg-success/5",
      };
    case "notes":
      return {
        icon: FileCode2Icon,
        badgeClass: "bg-accent text-accent-foreground border-border",
        tileClass: "bg-accent/35",
      };
    case "media":
      return {
        icon: FilmIcon,
        badgeClass: "bg-info/15 text-info border-info/30",
        tileClass: "bg-info/5",
      };
    case "other":
    default:
      return {
        icon: FileIcon,
        badgeClass: "bg-muted text-muted-foreground border-border",
        tileClass: "bg-muted/45",
      };
  }
}

function ArtifactThumbnail({ project, item }: { project: Project; item: ArtifactItem }) {
  const asset = useAssetUrlState(project.environmentId, artifactResource(project, item.path));
  const [failed, setFailed] = useState(false);

  if (item.isImage && asset._tag === "Success" && !failed) {
    return (
      <img
        className="h-full w-full object-contain p-1.5 transition-transform duration-150 group-hover:scale-[1.02]"
        src={asset.url}
        alt={item.name}
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }

  const visual = categoryVisual(item.category);
  const Icon = visual.icon;

  return (
    <div
      className={cn(
        "flex h-full w-full flex-col items-center justify-center gap-1.5",
        visual.tileClass,
      )}
    >
      <Icon className="size-6 opacity-80" />
      {item.extension ? (
        <span
          className={cn(
            "rounded border px-1.5 py-0.5 font-mono text-3xs font-semibold uppercase tracking-wide",
            visual.badgeClass,
          )}
        >
          {item.extension}
        </span>
      ) : null}
    </div>
  );
}

function ArtifactPreviewSurface({
  project,
  item,
  rootLabel,
  onClose,
}: {
  project: Project;
  item: ArtifactItem;
  rootLabel: string;
  onClose?: () => void;
}) {
  const gt = useGT();
  const isText = isTextReadArtifact(item);
  const mimeType = artifactMimeType(item);

  const textQuery = useEnvironmentQuery(
    isText
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: { cwd: project.workspaceRoot, relativePath: item.path },
        })
      : null,
  );

  if (isText) {
    if (textQuery.isPending && !textQuery.data) {
      return (
        <div className="flex flex-1 items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          <span>{gt("Loading preview…")}</span>
        </div>
      );
    }

    if (textQuery.error && !textQuery.data) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-6 text-center text-xs text-destructive">
          <p>{gt("Unable to load file preview.")}</p>
        </div>
      );
    }

    const fileData = textQuery.data;
    if (fileData && fileData.exists !== false) {
      const blob = new Blob([fileData.contents], { type: mimeType || "text/plain" });
      return (
        <AttachmentFilePreview
          key={`text:${item.path}`}
          name={item.name}
          origin={item.folder || rootLabel}
          mimeType={mimeType}
          sizeBytes={fileData.byteLength}
          file={blob}
          {...(onClose ? { onClose } : {})}
        />
      );
    }
  }

  return (
    <AttachmentFilePreview
      key={`asset:${item.path}`}
      name={item.name}
      origin={item.folder || rootLabel}
      mimeType={mimeType}
      sizeBytes={item.sizeBytes ?? 0}
      asset={{
        environmentId: project.environmentId,
        resource: artifactResource(project, item.path),
      }}
      {...(onClose ? { onClose } : {})}
    />
  );
}

function ArtifactSidebar({
  totalCount,
  category,
  folder,
  categoryCounts,
  folderTree,
  onSelectCategory,
  onSelectFolder,
}: {
  totalCount: number;
  category: ArtifactCategoryId;
  folder: string | null;
  categoryCounts: Record<ArtifactCategoryId, number>;
  folderTree: readonly ArtifactFolderNode[];
  onSelectCategory: (id: ArtifactCategoryId) => void;
  onSelectFolder: (folderPath: string | null) => void;
}) {
  const gt = useGT();

  return (
    <aside className="hidden w-52 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-muted/15 p-3 md:flex">
      <div>
        <p className="mb-1.5 px-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          {gt("Kind")}
        </p>
        <ul className="space-y-0.5">
          {ARTIFACT_CATEGORY_IDS.filter((id) => id === "all" || categoryCounts[id] > 0).map(
            (id) => {
              const count = categoryCounts[id];
              const active = category === id;
              const Icon = id === "all" ? FolderOpenIcon : categoryVisual(id).icon;
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => onSelectCategory(id)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                      active
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0 opacity-80" />
                    <span className="min-w-0 flex-1 truncate">{artifactCategoryLabel(id)}</span>
                    <span className="font-mono text-3xs opacity-65">{count}</span>
                  </button>
                </li>
              );
            },
          )}
        </ul>
      </div>

      {folderTree.length > 1 ? (
        <div>
          <p className="mb-1.5 px-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
            {gt("Folders")}
          </p>
          <ul className="space-y-0.5">
            <li>
              <button
                type="button"
                onClick={() => onSelectFolder(null)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                  folder === null
                    ? "bg-accent font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <FolderOpenIcon className="size-3.5 shrink-0 opacity-80" />
                <span className="min-w-0 flex-1 truncate">{gt("All folders")}</span>
                <span className="font-mono text-3xs opacity-65">{totalCount}</span>
              </button>
            </li>
            {folderTree.map((node) => {
              const active = folder === node.path;
              const indentPx = Math.min(node.depth, 3) * 12;
              return (
                <li key={node.path || "__root__"}>
                  <button
                    type="button"
                    onClick={() => onSelectFolder(active ? null : node.path)}
                    style={{ paddingLeft: `${8 + indentPx}px` }}
                    className={cn(
                      "flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-xs transition-colors",
                      active
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    <FolderIcon className="size-3.5 shrink-0 opacity-70" />
                    <span className="min-w-0 flex-1 truncate">{node.label}</span>
                    <span className="font-mono text-3xs opacity-65">{node.count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}

export function ProjectArtifacts({
  project,
  onClose,
}: {
  /** `workspaceRoot` is the only folder listed; see `resolveArtifactsScope`. */
  project: Project;
  /** Closes the surrounding dialog after a file is added to the message. */
  onClose?: () => void;
}) {
  const gt = useGT();
  const rootLabel = gt("Project Root");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ArtifactCategoryId>("all");
  const [folder, setFolder] = useState<string | null>(null);
  const [extension, setExtension] = useState<string | null>(null);
  const [sort, setSort] = useState<ArtifactSortMode>("newest");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [showPreviewPane, setShowPreviewPane] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [expandedPreview, setExpandedPreview] = useState(false);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [copiedPath, setCopiedPath] = useState(false);

  const capabilities = useServerConfigs().get(project.environmentId)?.environment.capabilities;
  const hasLibrary = capabilities?.artifactLibrary === true;
  const listed = useEnvironmentQuery(
    hasLibrary
      ? projectEnvironment.listArtifacts({
          environmentId: project.environmentId,
          input: { cwd: project.workspaceRoot },
        })
      : null,
  );
  // Older environment servers only have capped file search.
  const baseTarget = {
    environmentId: project.environmentId,
    cwd: hasLibrary ? null : project.workspaceRoot,
    query: "",
    kind: "file" as const,
  };
  const searchOptions = { allowEmptyQuery: true };
  const images = useProjectPathSearch(
    { ...baseTarget, imageOnly: true },
    PROJECT_ARTIFACT_LIMIT,
    searchOptions,
  );
  const files = useProjectPathSearch(baseTarget, PROJECT_ARTIFACT_LIMIT, searchOptions);
  const ignored = useEnvironmentQuery(
    !hasLibrary && capabilities?.ignoredFileListing
      ? projectEnvironment.listIgnoredFiles({
          environmentId: project.environmentId,
          input: { cwd: project.workspaceRoot },
        })
      : null,
  );

  const allItems: ArtifactItem[] = hasLibrary
    ? (listed.data?.files ?? []).map((file) => ({
        ...classifyArtifact(file.path),
        sizeBytes: file.byteLength,
        modifiedAt: file.modifiedAt,
      }))
    : [
        ...new Set(
          [...(ignored.data?.files ?? []), ...images.entries, ...files.entries]
            .map((entry) => entry.path)
            .filter(isProjectArtifactPath),
        ),
      ].map(classifyArtifact);
  const loadError = listed.error ?? images.error ?? files.error;

  const categoryCounts = summarizeArtifactCategories(allItems);
  const folderTree = buildArtifactFolderTree(allItems, rootLabel);

  // Scope extension pills to the active Kind + Folder so impossible extensions never appear
  const scopeItems = filterAndSortArtifacts(allItems, {
    query: "",
    category,
    folder,
    extension: null,
    sort: "recommended",
  });
  const scopedExtensions = summarizeArtifactExtensions(scopeItems);

  const activeExtension =
    extension && scopedExtensions.some((entry) => entry.extension === extension) ? extension : null;

  const filteredItems = filterAndSortArtifacts(allItems, {
    query,
    category,
    folder,
    extension: activeExtension,
    sort,
  });

  const explicitIndex = selectedPath
    ? filteredItems.findIndex((item) => item.path === selectedPath)
    : -1;
  const selectedIndex =
    explicitIndex >= 0 ? explicitIndex : showPreviewPane && filteredItems.length > 0 ? 0 : -1;
  const selectedItem = selectedIndex >= 0 ? (filteredItems[selectedIndex] ?? null) : null;

  const hasActiveFilters =
    category !== "all" || folder !== null || activeExtension !== null || query.trim().length > 0;

  const clearAllFilters = () => {
    setQuery("");
    setCategory("all");
    setFolder(null);
    setExtension(null);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const handleSelectCategory = (nextCategory: ArtifactCategoryId) => {
    setCategory(nextCategory);
    setExtension(null);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const handleSelectFolder = (nextFolder: string | null) => {
    setFolder(nextFolder);
    setExtension(null);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const stepSelection = (delta: number) => {
    if (filteredItems.length === 0) return;
    const nextIdx =
      selectedIndex === -1
        ? 0
        : Math.max(0, Math.min(filteredItems.length - 1, selectedIndex + delta));
    setSelectedPath(filteredItems[nextIdx]!.path);
  };

  const handleListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown" || (event.key === "ArrowRight" && viewMode === "grid")) {
      event.preventDefault();
      stepSelection(1);
    } else if (event.key === "ArrowUp" || (event.key === "ArrowLeft" && viewMode === "grid")) {
      event.preventDefault();
      stepSelection(-1);
    } else if (event.key === "Enter" && selectedItem) {
      event.preventDefault();
      setExpandedPreview(true);
    }
  };

  const fileMenu = useFileContextMenu(project.environmentId);
  const composerRef = useComposerHandleContext();
  const omnitrixConfig = useOmnitrixConfig();
  const { shownTarget } = useShownThreadRouteTarget();
  const shownThreadRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const shownThread = useThreadShell(shownThreadRef);
  const brainstormTargetRef =
    omnitrixConfig.modules.brainstorm.enabled &&
    shownThread?.environmentId === project.environmentId &&
    shownThread.projectId === project.id
      ? shownThreadRef
      : null;
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const filePicker = useRef<HTMLInputElement>(null);
  /** Set while one of our own files is being dragged, so it is not imported back. */
  const draggingOwnFile = useRef(false);
  const [dropActive, setDropActive] = useState(false);
  const [importing, setImporting] = useState(false);

  const menuTarget = (path: string) => ({
    environmentId: project.environmentId,
    filePath: path,
    workspaceRoot: project.workspaceRoot,
  });

  const copySelectedPath = (item: ArtifactItem) => {
    const full = fullWorkspacePath(project, item.path);
    void navigator.clipboard?.writeText(full).then(() => {
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1500);
    });
  };

  const addToChat = (item: ArtifactItem) => {
    const mention = serializeComposerFileLink(fullWorkspacePath(project, item.path));
    const added = composerRef?.current?.insertTextAtEnd(`${mention} `, {
      ensureLeadingBoundary: true,
    });
    if (added) {
      onClose?.();
      return;
    }
    toastManager.add({
      type: "error",
      title: gt("Unable to add to chat"),
      description: gt("Open a chat first, then try again."),
    });
  };

  const sendToBrainstorm = (item: ArtifactItem) => {
    if (!brainstormTargetRef) return;
    useBrainstormStore.getState().setPendingAction({
      kind: "drop-artifact",
      threadRef: brainstormTargetRef,
      environmentId: project.environmentId,
      workspaceRoot: project.workspaceRoot,
      relativePath: item.path,
      name: item.name,
      isImage: item.isImage,
    });
    openBrainstormForThread(brainstormTargetRef);
    onClose?.();
  };

  const showItemMenu = async (item: ArtifactItem, event: ReactMouseEvent) => {
    event.preventDefault();
    setSelectedPath(item.path);
    const target = menuTarget(item.path);
    const clicked = await readLocalApi()?.contextMenu.show<string>(
      [
        ...fileMenu.buildItems(target),
        { id: "add-to-chat", label: gt("Add to chat") },
        ...(brainstormTargetRef
          ? [{ id: "send-to-brainstorm", label: gt("Send to Brainstorm") }]
          : []),
        { id: "copy-path", label: gt("Copy full path") },
      ],
      { x: event.clientX, y: event.clientY },
    );
    if (!clicked) return;
    if (clicked === "add-to-chat") addToChat(item);
    else if (clicked === "send-to-brainstorm") sendToBrainstorm(item);
    else if (clicked === "copy-path") copySelectedPath(item);
    else await fileMenu.activate(clicked as "open", target);
  };

  const refresh = () => {
    listed.refresh();
    images.refresh();
    files.refresh();
    ignored.refresh();
  };

  const importFiles = async (incoming: readonly File[]) => {
    setImporting(true);
    const failed: string[] = [];
    for (const file of incoming) {
      if (file.size > IMPORT_MAX_BYTES) {
        failed.push(file.name);
        continue;
      }
      const contents = await readAsBase64(file).catch(() => null);
      const result =
        contents === null
          ? null
          : await writeFile({
              environmentId: project.environmentId,
              input: {
                cwd: project.workspaceRoot,
                relativePath: `artifacts/${file.name}`,
                contents,
                encoding: "base64",
                keepExisting: true,
              },
            });
      if (result === null || result._tag === "Failure") failed.push(file.name);
    }
    setImporting(false);
    refresh();
    if (failed.length > 0) {
      toastManager.add({
        type: "error",
        title: gt("Some files were not added"),
        description: failed.join(", "),
      });
    }
  };

  const acceptsDrop = (event: ReactDragEvent) =>
    hasLibrary && !draggingOwnFile.current && event.dataTransfer.types.includes("Files");

  const startOwnDrag = () => {
    draggingOwnFile.current = true;
    // A native drag sends no dragend; the first move without a button means it is over.
    const clear = (event: PointerEvent) => {
      if (event.buttons !== 0) return;
      draggingOwnFile.current = false;
      window.removeEventListener("pointermove", clear);
    };
    window.addEventListener("pointermove", clear);
  };

  const isLoading = listed.isPending || images.isPending || files.isPending || ignored.isPending;

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      onDragOver={(event) => {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false);
      }}
      onDrop={(event) => {
        setDropActive(false);
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        void importFiles([...event.dataTransfer.files]);
      }}
    >
      {dropActive ? (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-popover/95 text-sm">
          {gt("Drop to copy into artifacts/")}
        </div>
      ) : null}
      {/* Top Finder Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <div className="relative min-w-[180px] flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label={gt("Search files")}
            placeholder={gt("Search artifacts by name or folder…")}
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setVisibleCount(INITIAL_VISIBLE_COUNT);
            }}
            className="h-8 w-full rounded-md border bg-background pr-7 pl-8 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
          />
          {query ? (
            <button
              type="button"
              aria-label={gt("Clear search")}
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>

        <label className="flex items-center gap-1.5 rounded-md border bg-background px-2 text-xs text-muted-foreground">
          <ArrowUpDownIcon className="size-3.5 shrink-0" />
          <select
            aria-label={gt("Sort artifacts")}
            value={sort}
            onChange={(event) => setSort(event.currentTarget.value as ArtifactSortMode)}
            className="h-8 bg-transparent pr-1 text-xs text-foreground outline-none"
          >
            <option value="newest">{gt("Newest")}</option>
            <option value="largest">{gt("Largest")}</option>
            <option value="name-asc">{gt("Name (A–Z)")}</option>
            <option value="name-desc">{gt("Name (Z–A)")}</option>
            <option value="kind">{gt("Kind")}</option>
            <option value="folder">{gt("Folder")}</option>
          </select>
        </label>

        <div
          role="group"
          aria-label={gt("View mode")}
          className="flex items-center overflow-hidden rounded-md border bg-background"
        >
          <button
            type="button"
            aria-label={gt("Grid view")}
            aria-pressed={viewMode === "grid"}
            onClick={() => setViewMode("grid")}
            className={cn(
              "flex h-8 w-8 items-center justify-center transition-colors",
              viewMode === "grid"
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <LayoutGridIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={gt("List view")}
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
            className={cn(
              "flex h-8 w-8 items-center justify-center border-l transition-colors",
              viewMode === "list"
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ListIcon className="size-3.5" />
          </button>
        </div>

        <button
          type="button"
          aria-label={showPreviewPane ? gt("Hide preview pane") : gt("Show preview pane")}
          aria-pressed={showPreviewPane}
          onClick={() => setShowPreviewPane((prev) => !prev)}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
            showPreviewPane
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "bg-background text-muted-foreground hover:text-foreground",
          )}
        >
          <PanelRightIcon className="size-3.5" />
          <span className="hidden sm:inline">{gt("Preview")}</span>
        </button>

        <button
          type="button"
          aria-label={gt("Refresh")}
          onClick={refresh}
          className="flex size-8 items-center justify-center rounded-md border bg-background text-muted-foreground hover:text-foreground"
        >
          <RefreshCwIcon className={cn("size-3.5", isLoading && "animate-spin")} />
        </button>
        {hasLibrary ? (
          <button
            type="button"
            disabled={importing}
            onClick={() => filePicker.current?.click()}
            className="flex h-8 items-center gap-1.5 rounded-md border bg-background px-2.5 text-xs hover:bg-accent disabled:opacity-60"
          >
            {importing ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <PlusIcon className="size-3.5" />
            )}
            {gt("Add files")}
          </button>
        ) : null}
        <input
          ref={filePicker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void importFiles([...(event.currentTarget.files ?? [])]);
            event.currentTarget.value = "";
          }}
        />
      </div>

      {/* Active filter bar + scoped extension pills */}
      <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/20 px-4 py-1.5 text-2xs">
        <span className="mr-1 font-mono text-muted-foreground">
          {filteredItems.length} / {allItems.length}
        </span>
        {/* Says which folder this is, so it is clear nothing else is mixed in. */}
        <span className="mr-1 max-w-[320px] truncate text-muted-foreground">
          {project.workspaceRoot.replace(/^\/(?:Users|home)\/[^/]+/, "~")}
        </span>

        {category !== "all" ? (
          <button
            type="button"
            onClick={() => handleSelectCategory("all")}
            className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-foreground"
          >
            <span>{artifactCategoryLabel(category)}</span>
            <XIcon className="size-2.5" />
          </button>
        ) : null}

        {folder !== null ? (
          <button
            type="button"
            onClick={() => handleSelectFolder(null)}
            className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-foreground"
          >
            <FolderIcon className="size-2.5 opacity-80" />
            <span className="max-w-[180px] truncate">{folder || rootLabel}</span>
            <XIcon className="size-2.5" />
          </button>
        ) : null}

        {scopedExtensions.length > 1
          ? scopedExtensions.slice(0, 8).map((entry) => {
              const active = activeExtension === entry.extension;
              return (
                <button
                  key={entry.extension}
                  type="button"
                  onClick={() => setExtension(active ? null : entry.extension)}
                  className={cn(
                    "rounded-full border px-2 py-0.5 font-mono uppercase transition-colors",
                    active
                      ? "border-primary/50 bg-primary/15 text-foreground"
                      : "border-border/70 bg-background/70 text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  .{entry.extension} <span className="opacity-65">{entry.count}</span>
                </button>
              );
            })
          : null}

        {hasActiveFilters ? (
          <button
            type="button"
            onClick={clearAllFilters}
            className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-3" />
            {gt("Reset")}
          </button>
        ) : null}
      </div>

      {/* Main Finder 3-pane workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ArtifactSidebar
          totalCount={allItems.length}
          category={category}
          folder={folder}
          categoryCounts={categoryCounts}
          folderTree={folderTree}
          onSelectCategory={handleSelectCategory}
          onSelectFolder={handleSelectFolder}
        />

        {/* Center File Grid / List */}
        <div
          tabIndex={0}
          onKeyDown={handleListKeyDown}
          className="flex min-w-0 flex-1 flex-col overflow-y-auto p-3 outline-none"
        >
          {loadError ? (
            <p role="status" className="p-2 text-xs text-destructive">
              {loadError}
            </p>
          ) : null}

          {filteredItems.length === 0 && !loadError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center">
              <FolderOpenIcon className="size-8 text-muted-foreground/50" />
              <p role="status" className="text-xs text-muted-foreground">
                {isLoading ? (
                  <T>Searching workspace files…</T>
                ) : hasActiveFilters ? (
                  <T>No files match the current filters.</T>
                ) : (
                  <T>No files yet. Drop some here to add them.</T>
                )}
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="rounded-md border px-2.5 py-1 text-xs hover:bg-accent"
                >
                  {gt("Reset filters")}
                </button>
              ) : null}
            </div>
          ) : viewMode === "grid" ? (
            <ul
              className={cn(
                "grid gap-2.5",
                showPreviewPane
                  ? "grid-cols-[repeat(auto-fill,minmax(148px,1fr))]"
                  : "grid-cols-[repeat(auto-fill,minmax(168px,1fr))]",
              )}
            >
              {filteredItems.slice(0, visibleCount).map((item) => {
                const isSelected = selectedItem?.path === item.path;
                return (
                  <li key={item.path} className="min-w-0">
                    <Draggable
                      project={project}
                      path={item.path}
                      onStart={startOwnDrag}
                      render={(drag) => (
                        <button
                          {...drag}
                          type="button"
                          onContextMenu={(event) => void showItemMenu(item, event)}
                          onClick={() => {
                            setSelectedPath(item.path);
                            if (!showPreviewPane) setExpandedPreview(true);
                          }}
                          onDoubleClick={() => {
                            setSelectedPath(item.path);
                            setExpandedPreview(true);
                          }}
                          className={cn(
                            "group flex w-full flex-col overflow-hidden rounded-lg border text-left transition-colors focus-visible:ring-2 focus-visible:ring-inset",
                            isSelected
                              ? "border-primary bg-accent/70 ring-1 ring-primary/40"
                              : "border-border/80 bg-background/60 hover:bg-accent/40",
                          )}
                        >
                          <span className="grid aspect-[16/10] w-full place-items-center overflow-hidden bg-muted/35">
                            <ArtifactThumbnail project={project} item={item} />
                          </span>
                          <span className="flex flex-col gap-0.5 px-2.5 py-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {item.name}
                            </span>
                            <span className="truncate text-3xs text-muted-foreground">
                              {[
                                item.folder ? item.folder.split("/").at(-1) : rootLabel,
                                itemDetails(item),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                        </button>
                      )}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/35 text-2xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">
                      <button
                        type="button"
                        onClick={() => setSort(sort === "name-asc" ? "name-desc" : "name-asc")}
                        className="hover:text-foreground"
                      >
                        {gt("Name")}
                      </button>
                    </th>
                    <th className={cn("px-3 py-2 font-medium", showPreviewPane && "hidden")}>
                      <button
                        type="button"
                        onClick={() => setSort("kind")}
                        className="hover:text-foreground"
                      >
                        {gt("Kind")}
                      </button>
                    </th>
                    <th className={cn("px-3 py-2 font-medium", showPreviewPane && "hidden")}>
                      <button
                        type="button"
                        onClick={() => setSort("folder")}
                        className="hover:text-foreground"
                      >
                        {gt("Folder")}
                      </button>
                    </th>
                    <th className="px-3 py-2 font-medium">
                      <button
                        type="button"
                        onClick={() => setSort("newest")}
                        className="hover:text-foreground"
                      >
                        {gt("Modified")}
                      </button>
                    </th>
                    <th
                      className={cn(
                        "px-3 py-2 text-right font-medium",
                        showPreviewPane && "hidden",
                      )}
                    >
                      {gt("Type")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredItems.slice(0, visibleCount).map((item) => {
                    const isSelected = selectedItem?.path === item.path;
                    const visual = categoryVisual(item.category);
                    const Icon = visual.icon;
                    return (
                      <Draggable
                        key={item.path}
                        project={project}
                        path={item.path}
                        onStart={startOwnDrag}
                        render={(drag) => (
                          <tr
                            {...drag}
                            onContextMenu={(event) => void showItemMenu(item, event)}
                            onClick={() => {
                              setSelectedPath(item.path);
                              if (!showPreviewPane) setExpandedPreview(true);
                            }}
                            onDoubleClick={() => {
                              setSelectedPath(item.path);
                              setExpandedPreview(true);
                            }}
                            className={cn(
                              "cursor-pointer transition-colors",
                              isSelected ? "bg-accent/80" : "hover:bg-accent/40",
                            )}
                          >
                            <td className="w-full max-w-0 px-3 py-2">
                              <div className="flex items-center gap-2">
                                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className="truncate font-medium text-foreground">
                                  {item.name}
                                </span>
                              </div>
                            </td>
                            <td
                              className={cn(
                                "whitespace-nowrap px-3 py-2 text-muted-foreground",
                                showPreviewPane && "hidden",
                              )}
                            >
                              {artifactCategoryLabel(item.category)}
                            </td>
                            <td
                              className={cn(
                                "max-w-[180px] truncate px-3 py-2 text-muted-foreground",
                                showPreviewPane && "hidden",
                              )}
                            >
                              {item.folder || rootLabel}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                              {itemDetails(item)}
                            </td>
                            <td
                              className={cn(
                                "whitespace-nowrap px-3 py-2 text-right",
                                showPreviewPane && "hidden",
                              )}
                            >
                              {item.extension ? (
                                <span
                                  className={cn(
                                    "inline-block rounded border px-1.5 py-0.5 font-mono text-3xs uppercase",
                                    visual.badgeClass,
                                  )}
                                >
                                  {item.extension}
                                </span>
                              ) : (
                                "-"
                              )}
                            </td>
                          </tr>
                        )}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {filteredItems.length > visibleCount ? (
            <button
              type="button"
              className="mt-3 self-start rounded-md border px-3 py-1.5 text-xs hover:bg-accent"
              onClick={() => setVisibleCount(visibleCount + INITIAL_VISIBLE_COUNT)}
            >
              <T>Show more</T> ({filteredItems.length - visibleCount})
            </button>
          ) : null}
        </div>

        {/* Right Quick Look Preview Pane */}
        {showPreviewPane ? (
          <section className="hidden w-[45%] min-w-[330px] max-w-[540px] shrink-0 flex-col border-l bg-background/60 lg:flex">
            {selectedItem ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b bg-muted/15 px-3 py-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={gt("Previous file")}
                      disabled={selectedIndex <= 0}
                      onClick={() => stepSelection(-1)}
                      className="flex size-6 items-center justify-center rounded border bg-background text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
                    >
                      <ChevronLeftIcon className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={gt("Next file")}
                      disabled={selectedIndex < 0 || selectedIndex >= filteredItems.length - 1}
                      onClick={() => stepSelection(1)}
                      className="flex size-6 items-center justify-center rounded border bg-background text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
                    >
                      <ChevronRightIcon className="size-3.5" />
                    </button>
                    <span className="ml-1 font-mono text-3xs text-muted-foreground">
                      {selectedIndex + 1} / {filteredItems.length}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={gt("Expand preview")}
                      onClick={() => setExpandedPreview(true)}
                      className="flex size-6 items-center justify-center rounded border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <Maximize2Icon className="size-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
                  {fileMenu.capabilities.canOpenDefault ? (
                    <ActionButton
                      label={gt("Open", { $context: "verb, opens a file" })}
                      onClick={() => void fileMenu.activate("open", menuTarget(selectedItem.path))}
                    />
                  ) : null}
                  {fileMenu.capabilities.revealLabel !== undefined ? (
                    <ActionButton
                      label={fileMenu.capabilities.revealLabel}
                      onClick={() =>
                        void fileMenu.activate("reveal-in-folder", menuTarget(selectedItem.path))
                      }
                    />
                  ) : null}
                  <ActionButton label={gt("Add to chat")} onClick={() => addToChat(selectedItem)} />
                  {brainstormTargetRef ? (
                    <ActionButton
                      label={gt("Send to Brainstorm")}
                      onClick={() => sendToBrainstorm(selectedItem)}
                    />
                  ) : null}
                  <ActionButton
                    label={copiedPath ? gt("Copied path") : gt("Copy full path")}
                    onClick={() => copySelectedPath(selectedItem)}
                  />
                </div>
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <ArtifactPreviewSurface
                    project={project}
                    item={selectedItem}
                    rootLabel={rootLabel}
                  />
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
                <FileIcon className="size-8 opacity-40" />
                <p>{gt("Select a file to preview")}</p>
              </div>
            )}
          </section>
        ) : null}
      </div>

      {/* Full-Screen Quick Look Modal */}
      {expandedPreview && selectedItem ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setExpandedPreview(false);
          }}
        >
          <DialogPopup
            className="flex h-[min(90vh,60rem)] max-w-5xl flex-col overflow-hidden"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">{selectedItem.name}</DialogTitle>
            <ArtifactPreviewSurface
              project={project}
              item={selectedItem}
              rootLabel={rootLabel}
              onClose={() => setExpandedPreview(false)}
            />
          </DialogPopup>
        </Dialog>
      ) : null}
    </div>
  );
}
