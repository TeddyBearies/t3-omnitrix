import { Link, useMatchRoute, useNavigate, useParams } from "@tanstack/react-router";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { ProjectIconOverride } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  BrainCircuitIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  ImageIcon,
  LayersIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PinIcon,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";

import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useProjectGroupUpdate } from "../hooks/useProjectGroupUpdate";
import { readLocalApi } from "../localApi";
import { PROJECT_ICON_COLORS } from "../projectIconOptions";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { cn } from "../lib/utils";
import {
  useDelegatedUnderParent,
  useQuietThreadShells,
  useServerConfigs,
  useThreadShell,
} from "../state/entities";
import { resolveThreadRouteRef } from "../threadRoutes";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useUiStateStore } from "../uiStateStore";
import { ProjectArtifacts } from "./ProjectArtifactsDialog";
import { resolveArtifactsScope } from "./artifactScope";
import { useOmnitrixConfig } from "../omnitrixConfig";
import { filterSidebarV2VisibleThreads } from "./Sidebar.logic";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { ProjectFavicon } from "./ProjectFavicon";
import { ProjectIconPickerDialog } from "./settings/ProjectIconPickerDialog";
import { openBrainstorm } from "~/components/brainstorm/brainstormPopupStore";

export type ProjectsSidebarMode = "expanded" | "rail" | "hidden";

export const PROJECTS_SIDEBAR_RAIL_WIDTH = 52;
export const PROJECTS_SIDEBAR_DEFAULT_WIDTH = 224;
export const PROJECTS_SIDEBAR_MIN_WIDTH = 168;
export const PROJECTS_SIDEBAR_MAX_WIDTH = 360;
const PROJECTS_SIDEBAR_COLLAPSE_TO_RAIL_THRESHOLD = 112;
const PROJECTS_SIDEBAR_HIDE_THRESHOLD = 24;

export function generateSmartProjectIcon(projectName: string, variation = 0): ProjectIconOverride {
  const themes: [RegExp, string[]][] = [
    [/athlet|sport|fitness/i, ["trophy", "activity", "medal"]],
    [/data|predict|machine|learn/i, ["database", "brain", "chart-column"]],
    [/auth|face|secur/i, ["shield-check", "fingerprint", "lock"]],
    [/design|portfolio|studio/i, ["palette", "pen-tool", "image"]],
    [/game|play/i, ["gamepad-2", "dice-5", "joystick"]],
    [/vote|voting/i, ["vote", "check-check", "clipboard-check"]],
    [/crop|yield|plant|farm/i, ["sprout", "wheat", "leaf"]],
    [/candle|market|trade|finance/i, ["candlestick-chart", "flame", "trending-up"]],
    [/api|server|net/i, ["network", "server", "globe"]],
    [/convert|transform/i, ["arrow-left-right", "shuffle", "binary"]],
    [/note|book|journal/i, ["notebook", "book-open", "file-text"]],
    [/regression|math|stat/i, ["line-chart", "sigma", "calculator"]],
    [/test|demo|playwright/i, ["test-tube", "play", "wand-2"]],
    [/super|app/i, ["layout-grid", "layers", "wand-2"]],
  ];
  const choices = themes.find(([pattern]) => pattern.test(projectName))?.[1] ?? [
    "rocket",
    "orbit",
    "layers",
    "wand-2",
    "box",
  ];
  const seed = Array.from(projectName).reduce(
    (hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0,
    0,
  );
  const index = seed + variation;
  const iconName = choices[index % choices.length]!;
  const color = PROJECT_ICON_COLORS[index % PROJECT_ICON_COLORS.length]!.value;
  return { kind: "lucide", name: iconName, color };
}

export function ProjectsSidebar({
  mode,
  width,
  renderedWidth,
  animationDurationMs,
  isResizing,
  onModeChange,
  onWidthChange,
  onResizingChange,
}: {
  readonly mode: ProjectsSidebarMode;
  readonly width: number;
  readonly renderedWidth: number;
  readonly animationDurationMs: number;
  readonly isResizing: boolean;
  readonly onModeChange: (mode: ProjectsSidebarMode) => void;
  readonly onWidthChange: (width: number) => void;
  readonly onResizingChange: (resizing: boolean) => void;
}) {
  const gt = useGT();
  const omnitrixConfig = useOmnitrixConfig();
  const brainstormEnabled = omnitrixConfig.modules.brainstorm.enabled;
  const artifactsExplorerEnabled = omnitrixConfig.modules.artifactsExplorer.enabled;
  const navigate = useNavigate();
  const dragPointerIdRef = useRef<number | null>(null);
  const expanded = mode === "expanded";
  const isRail = mode === "rail";
  const isHidden = mode === "hidden";
  const allGroups = useSidebarProjectGroups().filter((project) => !project.isScratch);
  const groups = pickableProjectGroups(allGroups).toSorted(
    (a, b) => Number(b.pinned) - Number(a.pinned),
  );
  const archivedGroups = allGroups.filter((project) => project.archived);
  const scope = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const setScope = useUiStateStore((store) => store.setSidebarProjectScopeKeys);
  const clearSelection = useThreadSelectionStore((store) => store.clearSelection);
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const matchRoute = useMatchRoute();
  const [artifactKey, setArtifactKey] = useState<string | null>(null);
  const [artifactMember, setArtifactMember] = useState(0);
  const [archivesOpen, setArchivesOpen] = useState(false);
  const [expandedArchivedKey, setExpandedArchivedKey] = useState<string | null>(null);
  const [showArchivedThreads, setShowArchivedThreads] = useState(false);

  const { updateProjectGroup } = useProjectGroupUpdate();
  const [iconPickerGroup, setIconPickerGroup] = useState<SidebarProjectSnapshot | null>(null);

  const generateIconForGroup = async (group: SidebarProjectSnapshot, variation = 0) => {
    const icon = generateSmartProjectIcon(group.displayName, variation);
    await updateProjectGroup(
      group.memberProjects,
      { projectIcon: icon, faviconPath: null },
      gt("Failed to generate project icon"),
    );
  };

  const resetIconForGroup = async (group: SidebarProjectSnapshot) => {
    await updateProjectGroup(
      group.memberProjects,
      { projectIcon: null, faviconPath: null },
      gt("Failed to reset project icon"),
    );
  };

  const togglePinGroup = async (group: SidebarProjectSnapshot, pinned: boolean) => {
    await updateProjectGroup(
      group.memberProjects,
      { pinned },
      pinned ? gt("Failed to pin project") : gt("Failed to unpin project"),
    );
  };

  const toggleArchiveGroup = async (group: SidebarProjectSnapshot, archived: boolean) => {
    await updateProjectGroup(
      group.memberProjects,
      { archived },
      archived ? gt("Failed to archive project") : gt("Failed to restore project"),
    );
    if (archived && scope.length === 1 && scope[0] === group.projectKey) {
      select();
    }
    if (!archived && expandedArchivedKey === group.projectKey) {
      setExpandedArchivedKey(null);
    }
  };

  const generateIconsForAll = async () => {
    let variation = 0;
    for (const group of groups) {
      const hasCustom = group.memberProjects.some(
        (m) => m.projectIcon != null || m.faviconPath != null,
      );
      if (!hasCustom) {
        const icon = generateSmartProjectIcon(group.displayName, variation++);
        await updateProjectGroup(
          group.memberProjects,
          { projectIcon: icon, faviconPath: null },
          gt("Failed to generate project icon"),
        );
      }
    }
  };

  const openProjectContextMenu = (
    event: ReactMouseEvent<HTMLElement>,
    group: SidebarProjectSnapshot,
    isArchived: boolean,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const position = { x: event.clientX, y: event.clientY };
    const hasCustomIcon = group.memberProjects.some(
      (m) => m.projectIcon != null || m.faviconPath != null,
    );
    void (async () => {
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "customize-icon", label: gt("Customize icon…") },
            { id: "generate-icon", label: gt("Auto-generate icon") },
            ...(hasCustomIcon
              ? [{ id: "reset-icon" as const, label: gt("Reset icon to default") }]
              : []),
            ...(!isArchived
              ? [
                  group.pinned
                    ? { id: "unpin" as const, label: gt("Unpin project"), icon: "pin-off" }
                    : { id: "pin" as const, label: gt("Pin project"), icon: "pin" },
                ]
              : []),
            ...(brainstormEnabled ? [{ id: "brainstorm", label: gt("Brainstorm") }] : []),
            { id: "artifacts", label: gt("Artifacts") },
            { id: "reveal-finder", label: gt("Reveal in Finder") },
            { id: "settings", label: gt("Project settings"), icon: "settings" },
            isArchived
              ? { id: "restore", label: gt("Restore project") }
              : { id: "archive", label: gt("Archive project") },
          ],
          position,
          "mouse",
        ),
      );
      if (clicked._tag === "Failure" || !clicked.value) return;
      switch (clicked.value) {
        case "customize-icon":
          setIconPickerGroup(group);
          return;
        case "generate-icon":
          void generateIconForGroup(group, Math.floor(Math.random() * 10) + 1);
          return;
        case "reset-icon":
          void resetIconForGroup(group);
          return;
        case "pin":
          void togglePinGroup(group, true);
          return;
        case "unpin":
          void togglePinGroup(group, false);
          return;
        case "brainstorm":
          openBrainstorm({ ...brainstormProjectParams(group), threadId: null });
          return;
        case "artifacts":
          setArtifactMember(0);
          setArtifactKey(group.projectKey);
          return;
        case "reveal-finder":
          if (group.workspaceRoot) {
            void api.shell.openExternal(`file://${encodeURI(group.workspaceRoot)}`);
          }
          return;
        case "settings":
          void navigate({
            to: "/projects/$projectKey",
            params: { projectKey: group.projectKey },
          });
          return;
        case "archive":
          void toggleArchiveGroup(group, true);
          return;
        case "restore":
          void toggleArchiveGroup(group, false);
          return;
      }
    })();
  };

  const openHeaderContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const position = { x: event.clientX, y: event.clientY };
    void (async () => {
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "generate-all", label: gt("Auto-generate missing icons") },
            {
              id: "toggle-archives",
              label: archivesOpen ? gt("Hide Archives") : gt("Show Archives"),
            },
          ],
          position,
          "mouse",
        ),
      );
      if (clicked._tag === "Failure" || !clicked.value) return;
      if (clicked.value === "generate-all") {
        void generateIconsForAll();
      } else if (clicked.value === "toggle-archives") {
        setArchivesOpen((open) => !open);
      }
    })();
  };

  const activeGroup = groups.find((group) => scope.length === 1 && scope[0] === group.projectKey);
  const artifactGroup = allGroups.find((group) => group.projectKey === artifactKey);
  const artifactProject = artifactGroup?.memberProjects[artifactMember] ?? artifactGroup;
  const artifactThread = useThreadShell(
    useParams({ strict: false, select: (params) => resolveThreadRouteRef(params) }),
  );
  const brainstormProjectParams = (group: SidebarProjectSnapshot) => {
    const member =
      group.memberProjects.find(
        (project) =>
          project.environmentId === artifactThread?.environmentId &&
          project.id === artifactThread.projectId,
      ) ?? group;
    return { environmentId: member.environmentId, projectId: member.id };
  };
  const artifactServerConfigs = useServerConfigs();
  const artifactScope = artifactProject
    ? resolveArtifactsScope(
        artifactProject,
        artifactThread,
        artifactServerConfigs.get(artifactProject.environmentId)?.scratchWorkspaceRoot,
      )
    : null;
  const projectMemberRefSet = (group: SidebarProjectSnapshot) =>
    new Set(
      group.memberProjectRefs.map(
        ({ environmentId, projectId }) => `${environmentId}:${projectId}`,
      ),
    );
  const chats = activeGroup
    ? filterSidebarV2VisibleThreads(
        threads,
        projectMemberRefSet(activeGroup),
        delegatedUnderParent,
      ).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : [];
  const archivedChats = activeGroup
    ? threads
        .filter((thread) => {
          if (thread.archivedAt === null || thread.deletedAt !== null) return false;
          return projectMemberRefSet(activeGroup).has(
            `${thread.environmentId}:${thread.projectId}`,
          );
        })
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : [];
  const select = (key?: string) => {
    clearSelection();
    setShowArchivedThreads(false);
    setScope(key ? [key] : []);
  };
  const row =
    "flex h-7.5 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset";

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragPointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    onResizingChange(true);
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragPointerIdRef.current !== event.pointerId) return;
    const nextWidth = Math.round(event.clientX);
    if (nextWidth < PROJECTS_SIDEBAR_HIDE_THRESHOLD) {
      onModeChange("hidden");
      return;
    }
    if (nextWidth < PROJECTS_SIDEBAR_COLLAPSE_TO_RAIL_THRESHOLD) {
      onModeChange("rail");
      return;
    }
    if (mode !== "expanded") {
      onModeChange("expanded");
    }
    onWidthChange(
      Math.max(PROJECTS_SIDEBAR_MIN_WIDTH, Math.min(PROJECTS_SIDEBAR_MAX_WIDTH, nextWidth)),
    );
  };

  const handleResizePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragPointerIdRef.current !== event.pointerId) return;
    dragPointerIdRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onResizingChange(false);
  };

  const handleResizeDoubleClick = () => {
    if (isRail) {
      onModeChange("expanded");
      return;
    }
    if (Math.abs(width - PROJECTS_SIDEBAR_DEFAULT_WIDTH) < 4) {
      onModeChange("rail");
      return;
    }
    onWidthChange(PROJECTS_SIDEBAR_DEFAULT_WIDTH);
  };

  const motionEasing = "cubic-bezier(0.22, 1, 0.36, 1)";
  const asideTransitionStyle =
    !isResizing && animationDurationMs > 0
      ? {
          transitionProperty: "width",
          transitionDuration: `${animationDurationMs}ms`,
          transitionTimingFunction: motionEasing,
        }
      : { transitionProperty: "none" };
  const layerTransitionStyle =
    !isResizing && animationDurationMs > 0
      ? {
          transitionProperty: "opacity, transform",
          transitionDuration: `${animationDurationMs}ms`,
          transitionTimingFunction: motionEasing,
        }
      : { transitionProperty: "none" };

  return (
    <aside
      aria-label={gt("Projects")}
      inert={isHidden}
      data-projects-sidebar-mode={mode}
      style={{
        width: `${renderedWidth}px`,
        paddingTop: "var(--projects-sidebar-top)",
        ...asideTransitionStyle,
      }}
      className={cn(
        "relative z-20 hidden h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground will-change-[width] lg:flex",
        isHidden && "border-r-0",
      )}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Compact icon-only rail layer */}
        <nav
          id={isRail ? "projects-sidebar-list" : undefined}
          aria-label={gt("Projects")}
          aria-hidden={!isRail}
          inert={!isRail}
          style={{ width: `${PROJECTS_SIDEBAR_RAIL_WIDTH}px`, ...layerTransitionStyle }}
          className={cn(
            "scrollbar-gutter-both absolute inset-y-0 left-0 flex flex-col items-center gap-1 overflow-x-hidden overflow-y-auto px-1.5 pt-1.5 pb-3",
            isRail
              ? "pointer-events-auto translate-x-0 opacity-100"
              : "pointer-events-none -translate-x-2 opacity-0",
          )}
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Expand projects")}
                  onClick={() => onModeChange("expanded")}
                  className="mb-1 flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                />
              }
            >
              <PanelLeftOpenIcon className="size-4" />
            </TooltipTrigger>
            <TooltipPopup side="right">{gt("Expand projects")}</TooltipPopup>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("All projects")}
                  aria-pressed={scope.length === 0}
                  onClick={() => select()}
                  className={cn(
                    "relative flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset",
                    scope.length === 0 &&
                      "bg-sidebar-row-active text-foreground ring-1 ring-border/70",
                  )}
                />
              }
            >
              <LayersIcon className="size-4" />
            </TooltipTrigger>
            <TooltipPopup side="right">{gt("All projects")}</TooltipPopup>
          </Tooltip>

          <div className="my-1 h-px w-6 shrink-0 bg-sidebar-border/70" />

          <ul className="flex w-full flex-col items-center gap-1">
            {groups.map((group) => {
              const active = group === activeGroup;
              return (
                <li key={group.projectKey} className="relative flex w-full justify-center">
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-2.5 bottom-2.5 left-0.5 w-0.5 rounded-full bg-foreground/65"
                    />
                  ) : null}
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          aria-label={group.displayName}
                          aria-pressed={active}
                          onClick={() => select(active ? undefined : group.projectKey)}
                          onContextMenu={(event) => openProjectContextMenu(event, group, false)}
                          className={cn(
                            "relative flex size-9 shrink-0 items-center justify-center rounded-lg outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset",
                            active && "bg-sidebar-row-active ring-1 ring-border/70",
                          )}
                        />
                      }
                    >
                      <ProjectFavicon project={group} className="size-4 shrink-0" />
                      {group.pinned ? (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-muted-foreground/70"
                        />
                      ) : null}
                    </TooltipTrigger>
                    <TooltipPopup side="right">{group.displayName}</TooltipPopup>
                  </Tooltip>
                </li>
              );
            })}
          </ul>

          <div className="mt-auto pt-2">
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Archives")}
                    onClick={() => {
                      setArchivesOpen(true);
                      onModeChange("expanded");
                    }}
                    className="relative flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                  />
                }
              >
                <ArchiveIcon className="size-4" />
                {archivedGroups.length > 0 ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-muted-foreground/70"
                  />
                ) : null}
              </TooltipTrigger>
              <TooltipPopup side="right">
                {archivedGroups.length > 0
                  ? gt("Archives ({count})", { count: archivedGroups.length })
                  : gt("Archives")}
              </TooltipPopup>
            </Tooltip>
          </div>
        </nav>

        {/* Full expanded sidebar layer (fixed inner width prevents text squish during collapse/expand) */}
        <div
          aria-hidden={!expanded}
          inert={!expanded}
          style={{ width: `${width}px`, ...layerTransitionStyle }}
          className={cn(
            "absolute inset-y-0 left-0 flex flex-col",
            expanded
              ? "pointer-events-auto translate-x-0 opacity-100"
              : "pointer-events-none translate-x-1 opacity-0",
          )}
        >
          <header
            onContextMenu={openHeaderContextMenu}
            className="flex h-10 shrink-0 items-center justify-between gap-2 px-3"
          >
            <h2 className="truncate pl-1 text-sm font-semibold">
              <T>Projects</T>
            </h2>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Collapse to icons")}
                    onClick={() => onModeChange("rail")}
                    className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                  />
                }
              >
                <PanelLeftCloseIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="right">{gt("Collapse to icons")}</TooltipPopup>
            </Tooltip>
          </header>
          <nav
            id={expanded ? "projects-sidebar-list" : undefined}
            aria-label={gt("Projects")}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-3"
          >
            <button
              type="button"
              onClick={() => select()}
              aria-pressed={scope.length === 0}
              className={cn(row, "h-8 aria-pressed:bg-sidebar-row-active aria-pressed:font-medium")}
            >
              <LayersIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">
                <T>All projects</T>
              </span>
            </button>
            <ul className="mt-1.5 space-y-0.5">
              {groups.map((group) => {
                const active = group === activeGroup;
                return (
                  <li key={group.projectKey}>
                    <div
                      onContextMenu={(event) => openProjectContextMenu(event, group, false)}
                      className={cn(
                        "group/project flex h-8 w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-sm transition-colors outline-none hover:bg-sidebar-row-hover focus-within:bg-sidebar-row-hover",
                        active && "bg-sidebar-row-active font-medium text-foreground",
                      )}
                    >
                      <button
                        type="button"
                        aria-label={gt("Change icon for {name}", { name: group.displayName })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setIconPickerGroup(group);
                        }}
                        className="flex size-6 shrink-0 items-center justify-center rounded transition-colors hover:bg-muted/70 hover:ring-1 hover:ring-border/60"
                      >
                        <ProjectFavicon project={group} className="size-4 shrink-0" />
                      </button>
                      <button
                        type="button"
                        aria-expanded={active}
                        className="flex min-w-0 flex-1 items-center gap-1.5 truncate py-1 text-left"
                        onClick={() => select(active ? undefined : group.projectKey)}
                      >
                        <span className="min-w-0 flex-1 truncate">{group.displayName}</span>
                        {group.pinned ? (
                          <PinIcon className="size-3 shrink-0 text-muted-foreground/70" />
                        ) : null}
                        <ChevronRightIcon
                          className={cn(
                            "size-3 shrink-0 text-muted-foreground/65 transition-colors group-hover/project:text-foreground motion-safe:[[data-panel-animations=true]_&]:transition-transform",
                            active && "rotate-90 text-muted-foreground",
                          )}
                        />
                      </button>
                    </div>
                    {active ? (
                      <div className="mt-1 mb-2 ml-3.5 space-y-1 border-l border-sidebar-border/55 pl-2.5">
                        {brainstormEnabled ? (
                          <button
                            type="button"
                            onClick={() =>
                              openBrainstorm({ ...brainstormProjectParams(group), threadId: null })
                            }
                            aria-label={gt("Open Brainstorm for {project}", {
                              project: group.displayName,
                            })}
                            className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                          >
                            <BrainCircuitIcon aria-hidden className="size-3.5 shrink-0" />
                            <span className="truncate">{gt("Brainstorm")}</span>
                          </button>
                        ) : null}
                        {artifactsExplorerEnabled ? (
                          <button
                            type="button"
                            className="group/artifacts flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                            onClick={() => {
                              setArtifactMember(0);
                              setArtifactKey(group.projectKey);
                            }}
                          >
                            <ImageIcon className="size-3.5 shrink-0 text-muted-foreground/80 transition-colors group-hover/artifacts:text-foreground" />
                            <span className="min-w-0 flex-1 truncate whitespace-nowrap">
                              {gt("Artifacts")}
                            </span>
                            <ChevronRightIcon
                              aria-hidden="true"
                              className="size-3 shrink-0 opacity-0 transition-opacity group-hover/artifacts:opacity-60"
                            />
                          </button>
                        ) : null}

                        <div className="pt-1">
                          <div className="flex items-center justify-between px-2 pb-1">
                            <span className="text-3xs font-medium uppercase tracking-wider text-muted-foreground/65">
                              <T>Threads</T>
                            </span>
                            {chats.length > 0 ? (
                              <span className="text-3xs tabular-nums text-muted-foreground/55">
                                {chats.length}
                              </span>
                            ) : null}
                          </div>
                          {chats.length ? (
                            <ul className="max-h-64 space-y-0.5 overflow-y-auto">
                              {chats.map((thread) => {
                                const params = {
                                  environmentId: thread.environmentId,
                                  threadId: thread.id,
                                };
                                const isCurrent = matchRoute({
                                  to: "/$environmentId/$threadId",
                                  params,
                                });
                                return (
                                  <li key={`${thread.environmentId}:${thread.id}`}>
                                    <Link
                                      to="/$environmentId/$threadId"
                                      params={params}
                                      title={thread.title}
                                      aria-current={isCurrent ? "page" : undefined}
                                      className={cn(
                                        "group/thread flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs transition-colors outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset",
                                        isCurrent
                                          ? "bg-sidebar-row-active font-medium text-foreground"
                                          : "text-foreground/80 hover:text-foreground",
                                      )}
                                    >
                                      <span className="min-w-0 flex-1 truncate">
                                        {thread.title}
                                      </span>
                                      {isCurrent ? (
                                        <span
                                          aria-hidden="true"
                                          className="size-1.5 shrink-0 rounded-full bg-foreground/75"
                                        />
                                      ) : null}
                                    </Link>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <p className="px-2 py-1 text-xs text-muted-foreground/75">
                              <T>No active threads</T>
                            </p>
                          )}
                          {archivedChats.length > 0 ? (
                            <div className="mt-1.5">
                              <button
                                type="button"
                                onClick={() => setShowArchivedThreads((v) => !v)}
                                className="flex h-6 w-full items-center gap-1.5 rounded-md px-2 text-2xs font-medium text-muted-foreground/80 transition-colors hover:bg-sidebar-row-hover hover:text-foreground"
                              >
                                <ChevronRightIcon
                                  className={cn(
                                    "size-3 shrink-0 transition-transform",
                                    showArchivedThreads && "rotate-90",
                                  )}
                                />
                                <ArchiveIcon className="size-3 shrink-0" />
                                <span className="truncate">
                                  {gt("Archived ({count})", {
                                    count: archivedChats.length,
                                  })}
                                </span>
                              </button>
                              {showArchivedThreads ? (
                                <ul className="mt-0.5 max-h-44 space-y-0.5 overflow-y-auto pl-2">
                                  {archivedChats.map((thread) => {
                                    const params = {
                                      environmentId: thread.environmentId,
                                      threadId: thread.id,
                                    };
                                    return (
                                      <li key={`${thread.environmentId}:${thread.id}`}>
                                        <Link
                                          to="/$environmentId/$threadId"
                                          params={params}
                                          title={thread.title}
                                          className="flex h-6.5 w-full min-w-0 items-center rounded-md px-2 text-left text-xs text-muted-foreground/80 transition-colors outline-none hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                                        >
                                          <span className="min-w-0 flex-1 truncate">
                                            {thread.title}
                                          </span>
                                        </Link>
                                      </li>
                                    );
                                  })}
                                </ul>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {groups.length === 0 ? (
              <p className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
                <FolderOpenIcon className="size-4" />
                <T>No active projects</T>
              </p>
            ) : null}

            {/* Archives section */}
            <div className="mt-4 border-t border-sidebar-border/70 pt-2">
              <button
                type="button"
                aria-expanded={archivesOpen}
                onClick={() => setArchivesOpen((open) => !open)}
                className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
              >
                <ChevronRightIcon
                  className={cn(
                    "size-3 shrink-0 transition-transform",
                    archivesOpen && "rotate-90",
                  )}
                />
                <ArchiveIcon className="size-3.5 shrink-0" />
                <span className="flex-1 truncate text-left">
                  <T>Archives</T>
                </span>
                {archivedGroups.length > 0 ? (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-2xs tabular-nums text-muted-foreground">
                    {archivedGroups.length}
                  </span>
                ) : null}
              </button>
              {archivesOpen ? (
                archivedGroups.length > 0 ? (
                  <ul className="mt-1 space-y-0.5">
                    {archivedGroups.map((group) => {
                      const isExpanded = expandedArchivedKey === group.projectKey;
                      return (
                        <li key={group.projectKey}>
                          <div
                            onContextMenu={(event) => openProjectContextMenu(event, group, true)}
                            className="flex h-8 w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-sm text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
                          >
                            <ProjectFavicon
                              project={group}
                              className="ml-1 size-4 shrink-0 opacity-70"
                            />
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedArchivedKey(isExpanded ? null : group.projectKey)
                              }
                              className="flex min-w-0 flex-1 items-center gap-1.5 truncate py-1 pl-1 text-left"
                            >
                              <span className="min-w-0 flex-1 truncate">{group.displayName}</span>
                              <ChevronRightIcon
                                className={cn(
                                  "size-3 shrink-0 transition-transform",
                                  isExpanded && "rotate-90",
                                )}
                              />
                            </button>
                          </div>
                          {isExpanded ? (
                            <div className="my-1 ml-3.5 space-y-0.5 border-l border-sidebar-border/70 pl-2">
                              <button
                                type="button"
                                className={cn(
                                  row,
                                  "text-xs text-muted-foreground hover:text-foreground",
                                )}
                                onClick={() => {
                                  setArtifactMember(0);
                                  setArtifactKey(group.projectKey);
                                }}
                              >
                                <ImageIcon className="size-3.5 shrink-0" />
                                <span className="truncate whitespace-nowrap">
                                  {gt("Artifacts")}
                                </span>
                              </button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    <T>No archived projects yet. Right-click any project to archive it.</T>
                  </p>
                )
              ) : null}
            </div>
          </nav>
        </div>
      </div>
      {!isHidden || isResizing ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={gt("Resize projects sidebar")}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerEnd}
          onPointerCancel={handleResizePointerEnd}
          onLostPointerCapture={handleResizePointerEnd}
          onDoubleClick={handleResizeDoubleClick}
          className={cn(
            "group/projects-resize absolute inset-y-0 right-0 z-30 flex w-2 cursor-col-resize items-stretch justify-end select-none",
            isHidden && "pointer-events-none opacity-0",
          )}
        >
          <span
            className={cn(
              "h-full w-0.5 transition-colors",
              isResizing
                ? "bg-foreground/35"
                : "bg-transparent group-hover/projects-resize:bg-foreground/20",
            )}
          />
        </div>
      ) : null}
      {artifactGroup && artifactProject ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setArtifactKey(null);
          }}
        >
          <DialogPopup className="flex h-[min(86vh,58rem)] max-w-6xl flex-col overflow-hidden">
            <header className="border-b px-5 py-3.5 pr-12">
              <div className="flex items-baseline gap-2.5">
                <DialogTitle>{gt("Artifacts")}</DialogTitle>
                <p className="truncate text-xs text-muted-foreground">
                  {artifactGroup.displayName}
                </p>
              </div>
              {artifactGroup.memberProjects.length > 1 ? (
                <select
                  className="mt-2 max-w-full rounded border bg-background px-2 py-1 text-sm"
                  aria-label={gt("Project folder")}
                  value={artifactMember}
                  onChange={(event) => setArtifactMember(Number(event.currentTarget.value))}
                >
                  {artifactGroup.memberProjects.map((member, index) => (
                    <option key={member.physicalProjectKey} value={index}>
                      {member.environmentLabel ? `${member.environmentLabel} · ` : ""}
                      {member.workspaceRoot}
                    </option>
                  ))}
                </select>
              ) : null}
            </header>
            {artifactScope ? (
              <ProjectArtifacts
                key={`${artifactScope.environmentId}:${artifactScope.workspaceRoot}`}
                project={artifactScope}
                onClose={() => setArtifactKey(null)}
              />
            ) : (
              <p className="m-auto p-6 text-center text-sm text-muted-foreground">
                {gt("Each of these chats keeps its own files. Open a chat, then open Artifacts.")}
              </p>
            )}
          </DialogPopup>
        </Dialog>
      ) : null}
      {iconPickerGroup ? (
        <ProjectIconPickerDialog
          open
          projectName={iconPickerGroup.displayName}
          current={iconPickerGroup.projectIcon ?? null}
          onOpenChange={(open) => {
            if (!open) setIconPickerGroup(null);
          }}
          onSelect={(icon) => {
            void updateProjectGroup(
              iconPickerGroup.memberProjects,
              { projectIcon: icon, faviconPath: null },
              gt("Failed to update project icon"),
            );
          }}
        />
      ) : null}
    </aside>
  );
}
