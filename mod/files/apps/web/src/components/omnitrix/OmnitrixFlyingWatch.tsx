import {
  OMNITRIX_MAX_CLIP_BYTES,
  OMNITRIX_MAX_DROP_FILE_BYTES,
  OMNITRIX_MAX_DROP_FILES,
} from "@t3tools/contracts";
import { collectOmnitrixDrop, describeOmnitrixCapture } from "@t3tools/shared/omnitrixDrop";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import {
  applyLocalOmnitrixPatch,
  setOmnitrixConfigSnapshot,
  useOmnitrixConfig,
  type OmnitrixServerConfigPatch,
} from "../../omnitrixConfig";
import { useSidebarPendingFileDropStore } from "../../sidebarPendingFileDropStore";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ProjectArtifacts } from "../ProjectArtifactsDialog";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { readWatchAnchor, writeWatchAnchor, type WatchAnchorCenter } from "./createLocalStore";
import { subscribeOpenOmnitrixArtifacts } from "./omnitrixArtifactsBus";
import {
  getEffectiveMotionStyle,
  patchOmnitrixDialPrefs,
  shouldUseSystemDial,
  useOmnitrixDialPrefs,
} from "./omnitrixDialPreferences";
import {
  clampWatchAnchor,
  dockWatchAnchor,
  dragWatchAnchor,
  liftWatchAnchor,
  resolveWatchAlertState,
  yieldedWatchChip,
} from "./omnitrixWatchGeometry";
import { useWatchKeepClear } from "./omnitrixKeepClear";
import { OmnitrixWatchSurface } from "./OmnitrixWatchSurface";
import { useOmnitrixWheelLoadout } from "./omnitrixWheelLoadout";
import { useOmnitrixActions } from "./useOmnitrixActions";
import { useOmnitrixDialState } from "./useOmnitrixDialState";
import type { OmnitrixDropTarget } from "./omnitrixWheelTypes";

const POS_STORAGE_KEY = "t3.omnitrixFlyingWatch.center.v3";

export function OmnitrixFlyingWatch() {
  const omnitrixConfig = useOmnitrixConfig();
  const dialPrefs = useOmnitrixDialPrefs();
  const navigate = useNavigate();
  const gt = useGT();
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const { handleNewThread } = useHandleNewThread();
  const { shownTarget: routeTarget } = useShownThreadRouteTarget();
  const visibleThreads = useVisibleThreadShells();
  const projects = useProjects();
  const recentThreads = useMemo(
    () =>
      visibleThreads
        .filter((thread) => !thread.archivedAt && !thread.delegatedFrom)
        .toSorted((a, b) => {
          const aWait = a.hasPendingApprovals || a.hasPendingUserInput ? 0 : 1;
          const bWait = b.hasPendingApprovals || b.hasPendingUserInput ? 0 : 1;
          if (aWait !== bWait) return aWait - bWait;
          return b.updatedAt.localeCompare(a.updatedAt);
        }),
    [visibleThreads],
  );
  const recentThread = recentThreads[0];
  const dropTarget = useMemo(() => {
    if (routeTarget?.kind === "server") {
      const matched = visibleThreads.find(
        (thread) =>
          thread.environmentId === routeTarget.threadRef.environmentId &&
          thread.id === routeTarget.threadRef.threadId,
      );
      return {
        ref: routeTarget.threadRef,
        title: matched?.title || "Current thread",
        projectId: matched?.projectId,
      };
    }
    if (recentThread) {
      return {
        ref: scopeThreadRef(recentThread.environmentId, recentThread.id),
        title: recentThread.title || "Untitled thread",
        projectId: recentThread.projectId,
      };
    }
    return null;
  }, [routeTarget, visibleThreads, recentThread]);

  const dropTargets = useMemo<ReadonlyArray<OmnitrixDropTarget>>(() => {
    const projectByKey = new Map(projects.map((p) => [`${p.environmentId}::${p.id}`, p]));
    const targets: OmnitrixDropTarget[] = [];
    if (dropTarget) {
      const proj = dropTarget.projectId
        ? projectByKey.get(`${dropTarget.ref.environmentId}::${dropTarget.projectId}`)
        : undefined;
      targets.push({
        kind: "thread",
        id: `drop:thread:${dropTarget.ref.environmentId}:${dropTarget.ref.threadId}`,
        environmentId: dropTarget.ref.environmentId,
        threadId: dropTarget.ref.threadId,
        label: dropTarget.title.slice(0, 22),
        subtitle: "Attach to current thread",
        projectRef: proj,
        isCurrent: true,
      });
    }
    const otherThread = recentThreads.find(
      (t) =>
        !dropTarget ||
        t.id !== dropTarget.ref.threadId ||
        t.environmentId !== dropTarget.ref.environmentId,
    );
    if (otherThread) {
      const proj = projectByKey.get(`${otherThread.environmentId}::${otherThread.projectId}`);
      const isWaiting = Boolean(otherThread.hasPendingApprovals || otherThread.hasPendingUserInput);
      targets.push({
        kind: "thread",
        id: `drop:thread:${otherThread.environmentId}:${otherThread.id}`,
        environmentId: otherThread.environmentId,
        threadId: otherThread.id,
        label: (otherThread.title || "Untitled thread").slice(0, 22),
        subtitle: isWaiting ? "Attach to waiting thread" : "Attach to recent thread",
        projectRef: proj,
        isWaiting,
      });
    }
    const defaultProject =
      (dropTarget?.projectId
        ? projectByKey.get(`${dropTarget.ref.environmentId}::${dropTarget.projectId}`)
        : undefined) ?? projects[0];
    targets.push({
      kind: "new-thread",
      id: "drop:new-thread",
      label: "New thread",
      subtitle: defaultProject ? `New draft in ${defaultProject.title}` : "Start a fresh draft",
      ...(defaultProject
        ? { environmentId: defaultProject.environmentId, projectId: defaultProject.id }
        : {}),
    });
    targets.push({
      kind: "clips",
      id: "drop:clips",
      label: "Clips",
      subtitle: "Save to Clips only",
    });
    return targets;
  }, [dropTarget, recentThreads, projects]);
  const loadout = useOmnitrixWheelLoadout();
  const updateOmnitrix = useAtomCommand(serverEnvironment.omnitrixConfigUpdate, {
    reportFailure: false,
  });

  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [hiddenForSession, setHiddenForSession] = useState(false);
  const [chipDismissed, setChipDismissed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [anchor, setAnchorState] = useState<WatchAnchorCenter>(() =>
    readWatchAnchor(POS_STORAGE_KEY),
  );
  const anchorRef = useRef(anchor);
  const dragStartAnchorRef = useRef(anchor);
  const setAnchor = useCallback((next: WatchAnchorCenter) => {
    anchorRef.current = next;
    setAnchorState(next);
  }, []);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window === "undefined" ? 1440 : window.innerWidth,
    h: typeof window === "undefined" ? 900 : window.innerHeight,
  }));

  const containerRef = useRef<HTMLDivElement>(null);
  const keepClear = useWatchKeepClear();

  useEffect(() => subscribeOpenOmnitrixArtifacts(() => setArtifactsOpen(true)), []);

  // Forward-declared refs so actions & dialState stay cleanly decoupled without circular hooks
  const dialApiRef = useRef<{
    pushRing: ReturnType<typeof useOmnitrixDialState>["pushRing"];
    closeDial: ReturnType<typeof useOmnitrixDialState>["closeDial"];
    showStatus: ReturnType<typeof useOmnitrixDialState>["showStatus"];
    flashCoreToast: ReturnType<typeof useOmnitrixDialState>["flashCoreToast"];
    setInlinePrompt: ReturnType<typeof useOmnitrixDialState>["setInlinePrompt"];
    lastEngagedIdRef: ReturnType<typeof useOmnitrixDialState>["lastEngagedIdRef"];
  } | null>(null);

  const actions = useOmnitrixActions({
    loadout,
    pushRing: useCallback((frame) => dialApiRef.current?.pushRing(frame), []),
    closeDial: useCallback(() => dialApiRef.current?.closeDial(), []),
    showStatus: useCallback((text, tone) => dialApiRef.current?.showStatus(text, tone), []),
    flashCoreToast: useCallback(
      (kind, label) => dialApiRef.current?.flashCoreToast(kind, label),
      [],
    ),
    openInlinePrompt: useCallback((prompt) => dialApiRef.current?.setInlinePrompt(prompt), []),
    openArtifactsModal: useCallback(() => setArtifactsOpen(true), []),
    onLastEngaged: useCallback((id) => {
      if (dialApiRef.current) dialApiRef.current.lastEngagedIdRef.current = id;
    }, []),
  });

  const dial = useOmnitrixDialState({
    rootSlotDefs: actions.rootSlotDefs,
    rootPods: actions.rootPods,
    waitingCount: actions.waitingCount,
    activeThreadRunning: actions.activeThreadRunning || actions.activeCount > 0,
    hasPendingApproval: actions.hasPendingApproval,
  });

  dialApiRef.current = {
    pushRing: dial.pushRing,
    closeDial: dial.closeDial,
    showStatus: dial.showStatus,
    flashCoreToast: dial.flashCoreToast,
    setInlinePrompt: dial.setInlinePrompt,
    lastEngagedIdRef: dial.lastEngagedIdRef,
  };

  const applyPatch = useCallback(
    async (patch: OmnitrixServerConfigPatch) => {
      applyLocalOmnitrixPatch(patch);
      if (!localEnvironmentId) return;
      const res = await updateOmnitrix({ environmentId: localEnvironmentId, input: { patch } });
      if (res._tag === "Success") {
        setOmnitrixConfigSnapshot(res.value.config);
      }
    },
    [localEnvironmentId, updateOmnitrix],
  );

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Close when clicking anywhere outside the in-app watch while open.
  useEffect(() => {
    if (!dial.open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        dial.closeDial();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [dial]);

  const hasDesktopBridge = typeof window !== "undefined" && Boolean(window.desktopBridge?.omnitrix);
  const yieldedToSystemDial = shouldUseSystemDial(dialPrefs, hasDesktopBridge);

  const systemReduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const effectiveMotionStyle = getEffectiveMotionStyle(dialPrefs, systemReduced);

  const setPinned = useCallback(
    (nextPinned: boolean) => {
      patchOmnitrixDialPrefs({ dialPinned: nextPinned });
      if (nextPinned) dial.closeDial();
      void window.desktopBridge?.omnitrix?.setDialPinned?.(nextPinned);
    },
    [dial],
  );
  const handleTogglePin = useCallback(
    () => setPinned(!dialPrefs.dialPinned),
    [dialPrefs.dialPinned, setPinned],
  );

  const handleDockToEdge = useCallback(() => {
    const snapped = dockWatchAnchor(anchorRef.current, viewport);
    setAnchor(snapped);
    writeWatchAnchor(POS_STORAGE_KEY, snapped);
  }, [viewport, setAnchor]);

  const artifactsDialog = actions.artifactsProject ? (
    <Dialog
      open={artifactsOpen}
      onOpenChange={(next) => {
        if (!next) setArtifactsOpen(false);
      }}
    >
      <DialogPopup
        showCloseButton={false}
        className="flex h-[min(82vh,54rem)] w-[min(94vw,72rem)] max-w-6xl flex-col overflow-hidden"
      >
        <DialogTitle className="sr-only">
          <T>Project artifacts</T>
        </DialogTitle>
        <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
          <span className="truncate text-2xs font-semibold text-muted-foreground">
            {actions.artifactsProject.title}
          </span>
          <button
            type="button"
            aria-label={gt("Close artifacts")}
            onClick={() => setArtifactsOpen(false)}
            className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </div>
        <ProjectArtifacts
          key={`${actions.artifactsProject.environmentId}:${actions.artifactsProject.workspaceRoot}`}
          project={actions.artifactsProject}
          onClose={() => setArtifactsOpen(false)}
        />
      </DialogPopup>
    </Dialog>
  ) : null;

  const watchEnabled = omnitrixConfig.modules.flyingWatch.enabled;
  if (!watchEnabled || hiddenForSession || yieldedToSystemDial) {
    // The desktop watch owns the dial: say so instead of silently vanishing.
    const chip =
      watchEnabled && !hiddenForSession && yieldedToSystemDial && !chipDismissed
        ? yieldedWatchChip(dialPrefs)
        : "none";
    return (
      <>
        {artifactsOpen ? artifactsDialog : null}
        {chip !== "none" ? (
          <div
            role="status"
            data-testid="omnitrix-watch-yield-chip"
            className="fixed right-3 bottom-3 z-50 flex items-center gap-1.5 rounded-full border border-white/12 bg-[#070b09]/92 py-1 pr-1 pl-3 text-[11px] text-white/75 shadow-xl backdrop-blur-xl select-none"
          >
            <span>
              {chip === "pinned"
                ? gt("Watch is pinned to the desktop")
                : gt("Watch lives on the desktop")}
            </span>
            <button
              type="button"
              onClick={() => {
                if (chip === "pinned") setPinned(false);
                else void window.desktopBridge?.omnitrix?.summonDial?.(false);
              }}
              className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
            >
              {chip === "pinned" ? gt("Unpin") : gt("Show")}
            </button>
            <button
              type="button"
              aria-label={gt("Dismiss")}
              onClick={() => setChipDismissed(true)}
              className="flex size-5 items-center justify-center rounded-full text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              <XIcon className="size-3" />
            </button>
          </div>
        ) : null}
      </>
    );
  }

  const alertState = resolveWatchAlertState(actions);
  const placed = clampWatchAnchor(anchor, viewport, dial.open);
  const effective = dial.open || dragging ? placed : liftWatchAnchor(placed, viewport, keepClear);
  const showClosedHintOnRight = viewport.w - effective.right < 220;

  const moveTransition =
    effectiveMotionStyle === "minimal"
      ? "right 120ms ease-out, bottom 120ms ease-out"
      : "right 340ms cubic-bezier(0.22, 1, 0.36, 1), bottom 340ms cubic-bezier(0.22, 1, 0.36, 1)";

  return (
    <OmnitrixWatchSurface
      containerRef={containerRef}
      testId="omnitrix-flying-watch"
      dial={dial}
      alertState={alertState}
      motionStyle={effectiveMotionStyle}
      pinned={dialPrefs.dialPinned}
      canPinSystemWide={hasDesktopBridge}
      showClosedHoverHint
      showClosedHintOnRight={showClosedHintOnRight}
      dragCoordinateSpace="client"
      onDraggingChange={setDragging}
      onClosedDragStart={() => {
        dragStartAnchorRef.current = anchorRef.current;
      }}
      onClosedDragMove={({ totalDx, totalDy }) => {
        setAnchor(dragWatchAnchor(dragStartAnchorRef.current, totalDx, totalDy, viewport));
      }}
      onClosedDragEnd={(moved) => {
        if (moved) writeWatchAnchor(POS_STORAGE_KEY, anchorRef.current);
      }}
      onOpenDial={dial.openDial}
      onCloseDial={dial.closeDial}
      onTogglePin={handleTogglePin}
      onDockToEdge={handleDockToEdge}
      onHideUntilRelaunch={() => {
        dial.closeDial();
        setHiddenForSession(true);
      }}
      onOpenSettings={() => {
        dial.closeDial();
        void navigate({ to: "/settings/omnitrix" });
      }}
      onHideWatch={() => {
        dial.closeDial();
        void applyPatch({ modules: { flyingWatch: { enabled: false } } });
      }}
      dropEnabled={dialPrefs.dialFileDrop}
      dropTargetTitle={dropTarget?.title}
      dropTargets={dropTargets}
      onDropDataTransfer={async (dataTransfer, target) => {
        const resolved = target ?? dropTargets[0];
        const bridge = window.desktopBridge?.omnitrix;
        if (bridge?.captureClips) {
          try {
            const { items, skipped } = await collectOmnitrixDrop(
              dataTransfer,
              OMNITRIX_MAX_DROP_FILES,
              OMNITRIX_MAX_DROP_FILE_BYTES,
              OMNITRIX_MAX_CLIP_BYTES,
            );
            const result = await bridge.captureClips(items);
            if (result.ids.length > 0 && resolved?.kind === "clips") {
              dial.flashCoreToast("ok", "Saved to Clips");
            } else if (
              result.ids.length > 0 &&
              resolved?.kind === "new-thread" &&
              bridge.attachClips
            ) {
              const attached = await bridge.attachClips({
                type: "attach-clips",
                ids: result.ids,
                targetEnvironmentId: resolved.environmentId ?? "",
                targetThreadId: "",
                ...(resolved.projectId ? { targetProjectId: resolved.projectId } : {}),
              });
              dial.flashCoreToast(
                attached ? "ok" : "warn",
                attached ? "New thread" : "Saved to Clips",
              );
            } else if (result.ids.length > 0 && resolved?.kind === "thread" && bridge.attachClips) {
              const attached = await bridge.attachClips({
                type: "attach-clips",
                ids: result.ids,
                targetEnvironmentId: resolved.environmentId,
                targetThreadId: resolved.threadId,
              });
              if (attached) {
                dial.flashCoreToast("ok", `Attached to ${resolved.label}`);
              } else {
                dial.flashCoreToast(
                  "ok",
                  describeOmnitrixCapture(
                    result,
                    skipped,
                    OMNITRIX_MAX_DROP_FILES,
                    OMNITRIX_MAX_DROP_FILE_BYTES,
                  ),
                );
              }
            } else {
              dial.flashCoreToast(
                result.ids.length ? "ok" : "warn",
                describeOmnitrixCapture(
                  result,
                  skipped,
                  OMNITRIX_MAX_DROP_FILES,
                  OMNITRIX_MAX_DROP_FILE_BYTES,
                ),
              );
            }
            return result.addedIds;
          } catch {
            dial.flashCoreToast("warn", "Couldn’t capture drop");
            return [];
          }
        }
        const files = Array.from(dataTransfer.files);
        if (!files.length) return [];
        if (resolved?.kind === "clips") {
          dial.flashCoreToast("ok", "Saved to Clips");
          return [];
        }
        if (resolved?.kind === "new-thread") {
          if (resolved.environmentId && resolved.projectId) {
            const created = await handleNewThread({
              environmentId: resolved.environmentId as Parameters<
                typeof handleNewThread
              >[0]["environmentId"],
              projectId: resolved.projectId as Parameters<typeof handleNewThread>[0]["projectId"],
            });
            if (created) {
              useSidebarPendingFileDropStore.getState().queuePendingFileDrop({
                threadRef: scopeThreadRef(
                  resolved.environmentId as Parameters<typeof scopeThreadRef>[0],
                  created.threadId,
                ),
                files,
              });
              dial.flashCoreToast("ok", "New thread");
              return [];
            }
          }
          void navigate({ to: "/new" });
          return [];
        }
        const threadRef =
          resolved?.kind === "thread"
            ? scopeThreadRef(
                resolved.environmentId as Parameters<typeof scopeThreadRef>[0],
                resolved.threadId as Parameters<typeof scopeThreadRef>[1],
              )
            : dropTarget?.ref;
        if (!threadRef) {
          dial.flashCoreToast("warn", "No chat");
          return [];
        }
        useSidebarPendingFileDropStore.getState().queuePendingFileDrop({ threadRef, files });
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        });
        return [];
      }}
      onUndoCapture={async (ids) => {
        try {
          await Promise.all(
            ids.map((id) => window.desktopBridge?.omnitrix?.updateClip?.("remove", id)),
          );
          dial.flashCoreToast("ok", "Capture removed");
        } catch {
          dial.flashCoreToast("warn", "Couldn’t remove capture");
        }
      }}
      style={{
        right: effective.right,
        bottom: effective.bottom,
        opacity: dialPrefs.dialOpacity,
        transform: `translate(50%, 50%) scale(${dialPrefs.dialSize})`,
        transition: dragging ? "none" : moveTransition,
      }}
      className="fixed z-50 select-none"
    >
      {artifactsDialog}
    </OmnitrixWatchSurface>
  );
}
