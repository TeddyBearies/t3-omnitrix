import {
  OMNITRIX_MAX_CLIP_BYTES,
  OMNITRIX_MAX_DROP_FILE_BYTES,
  OMNITRIX_MAX_DROP_FILES,
  type DesktopOmnitrixAction,
  type DesktopOmnitrixBridge,
  type DesktopOmnitrixClip,
  type DesktopOmnitrixMotionStyle,
  type DesktopOmnitrixOverlayConfig,
  type DesktopOmnitrixOverlayState,
} from "@t3tools/contracts";
import { collectOmnitrixDrop, describeOmnitrixCapture } from "@t3tools/shared/omnitrixDrop";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  buildOmnitrixWatchPods,
  type OmnitrixWatchCommandDriver,
  type OmnitrixWatchPrItem,
  type OmnitrixWatchProjectItem,
  type OmnitrixWatchThreadItem,
} from "./buildOmnitrixWatchPods";
import type { OmnitrixSlotGlyphId } from "./OmnitrixGlyphs";
import { resolveWatchAlertState } from "./omnitrixWatchGeometry";
import { OmnitrixWatchSurface } from "./OmnitrixWatchSurface";
import {
  DEFAULT_OMNITRIX_WHEEL_IDS,
  OMNITRIX_BUILT_IN_ACTIONS,
  readOmnitrixWheelLoadout,
  type OmnitrixBuiltInActionId,
  type OmnitrixCustomBranch,
  type OmnitrixCustomSlashAction,
  type OmnitrixWheelActionId,
  type OmnitrixWheelLoadout,
} from "./omnitrixWheelLoadout";
import { useOmnitrixDialState } from "./useOmnitrixDialState";
import type { OmnitrixDropTarget } from "./omnitrixWheelTypes";

/** Must match `DIAL_CORE_X` / `DIAL_CORE_Y` in `apps/desktop/src/omnitrix/dialGeometry.ts`. */
const DESKTOP_DIAL_CORE_X = 240;
const DESKTOP_DIAL_CORE_Y = 205;
const CLOSE_SHRINK_DELAY_MS = 220;

export interface OmnitrixOverlayApi {
  readonly onState: (listener: (state: DesktopOmnitrixOverlayState) => void) => () => void;
  readonly onConfig: (listener: (config: DesktopOmnitrixOverlayConfig) => void) => () => void;
  readonly onSummonDial: (listener: () => void) => () => void;
  readonly onCloseDial?: (listener: () => void) => () => void;
  readonly onClipboard?: (
    listener: (clips: ReadonlyArray<DesktopOmnitrixClip>) => void,
  ) => () => void;
  readonly onExternalDrag?: (
    listener: (payload: { readonly active: boolean }) => void,
  ) => () => void;
  readonly setDialOpen: (open: boolean) => void;
  readonly setMouseInteractive: (interactive: boolean, focusable?: boolean) => void;
  readonly moveDialWindow: (dx: number, dy: number) => void;
  readonly snapDialToEdge: () => void;
  readonly endDialDrag?: () => void;
  readonly hideDialWindow: () => void;
  readonly openQuickChat: (threadId?: string, environmentId?: string) => void;
  readonly dispatchAction: (action: DesktopOmnitrixAction) => void;
  readonly requestState: () => void;
  readonly setDropActive?: (active: boolean) => void;
  readonly captureClips?: NonNullable<DesktopOmnitrixBridge["captureClips"]>;
  readonly readClips?: NonNullable<DesktopOmnitrixBridge["readClips"]>;
  readonly updateClip?: NonNullable<DesktopOmnitrixBridge["updateClip"]>;
  readonly attachClips?: NonNullable<DesktopOmnitrixBridge["attachClips"]>;
}

declare global {
  interface Window {
    omnitrixOverlay?: OmnitrixOverlayApi;
  }
}

const EMPTY_STATE: DesktopOmnitrixOverlayState = {
  activeCount: 0,
  waitingCount: 0,
  threads: [],
  projects: [],
  selectedThread: null,
};

const DEFAULT_CONFIG: DesktopOmnitrixOverlayConfig = {
  notchEnabled: true,
  hideNotchInFullscreen: true,
  notchScreenShareStealth: false,
  quickChatEnabled: true,
  quickChatHotkey: "Alt+Space",
  quickChatScreenShareStealth: false,
  motionStyle: "fluid",
  dialEnabled: true,
  dialPinned: false,
  dialVisibility: "t3-only",
  dialSize: 1,
  dialOpacity: 1,
  dialClipboard: false,
  dialFileDrop: true,
};

const BUILT_IN_ID_SET = new Set<string>(OMNITRIX_BUILT_IN_ACTIONS.map((a) => a.id));

function resolveOverlayLoadout(state: DesktopOmnitrixOverlayState): OmnitrixWheelLoadout {
  if (state.wheelLoadout) {
    const wl = state.wheelLoadout;
    const customSlashActions: OmnitrixCustomSlashAction[] = wl.customSlashActions
      .filter((a) => a.id.startsWith("custom-slash:"))
      .map((a) => ({
        id: a.id as `custom-slash:${string}`,
        label: a.label,
        command: a.command,
        description: a.description,
        ...(a.acceptsArgs ? { acceptsArgs: true } : {}),
      }));
    const customBranches: OmnitrixCustomBranch[] = wl.customBranches
      .filter((b) => b.id.startsWith("custom-branch:"))
      .map((b) => ({
        id: b.id as `custom-branch:${string}`,
        label: b.label,
        description: b.description,
        glyphId: b.glyphId as OmnitrixSlotGlyphId,
        childIds: b.childIds as ReadonlyArray<OmnitrixWheelActionId>,
      }));
    const validIds = wl.activeIds.filter(
      (id) =>
        BUILT_IN_ID_SET.has(id) ||
        customSlashActions.some((s) => s.id === id) ||
        customBranches.some((b) => b.id === id),
    ) as OmnitrixWheelActionId[];
    const contextOverrides: Partial<
      Record<"idle" | "running" | "waiting", ReadonlyArray<OmnitrixWheelActionId>>
    > = {};
    for (const key of ["idle", "running", "waiting"] as const) {
      const list = wl.contextOverrides[key];
      if (Array.isArray(list) && list.length > 0) {
        contextOverrides[key] = list as ReadonlyArray<OmnitrixWheelActionId>;
      }
    }
    return {
      schemaVersion: 2,
      activeIds: validIds.length > 0 ? validIds : DEFAULT_OMNITRIX_WHEEL_IDS,
      customSlashActions,
      customBranches,
      contextOverrides,
    };
  }

  // Backward-compatible fallback if a caller or test supplies `wheelActions` without `wheelLoadout`.
  if (state.wheelActions && state.wheelActions.length > 0) {
    const customSlashActions: OmnitrixCustomSlashAction[] = [];
    const customBranches: OmnitrixCustomBranch[] = [];
    const activeIds: OmnitrixWheelActionId[] = [];
    for (const action of state.wheelActions) {
      if (BUILT_IN_ID_SET.has(action.id)) {
        activeIds.push(action.id as OmnitrixBuiltInActionId);
      } else if (action.id.startsWith("custom-slash:") && action.slashCommand) {
        customSlashActions.push({
          id: action.id as `custom-slash:${string}`,
          label: action.label,
          command: action.slashCommand,
          description: action.description ?? "Run this slash command from the Omnitrix wheel.",
        });
        activeIds.push(action.id as `custom-slash:${string}`);
      } else if (action.id.startsWith("custom-branch:") && action.children?.length) {
        const childIds: OmnitrixWheelActionId[] = [];
        for (const child of action.children) {
          if (BUILT_IN_ID_SET.has(child.id)) {
            childIds.push(child.id as OmnitrixBuiltInActionId);
          } else if (child.id.startsWith("custom-slash:") && child.slashCommand) {
            if (!customSlashActions.some((s) => s.id === child.id)) {
              customSlashActions.push({
                id: child.id as `custom-slash:${string}`,
                label: child.label,
                command: child.slashCommand,
                description: child.description ?? "Run this slash command from the Omnitrix wheel.",
              });
            }
            childIds.push(child.id as `custom-slash:${string}`);
          }
        }
        if (childIds.length > 0) {
          customBranches.push({
            id: action.id as `custom-branch:${string}`,
            label: action.label,
            description: action.description ?? "Custom sub-wheel with pinned actions.",
            glyphId: (action.glyphId as OmnitrixSlotGlyphId | undefined) ?? "tools",
            childIds,
          });
          activeIds.push(action.id as `custom-branch:${string}`);
        }
      }
    }
    if (activeIds.length > 0) {
      return {
        schemaVersion: 2,
        activeIds,
        customSlashActions,
        customBranches,
        contextOverrides: {},
      };
    }
  }

  return readOmnitrixWheelLoadout();
}

function pointHitsRect(x: number, y: number, rect: DOMRect, pad = 6): boolean {
  return (
    x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad
  );
}

function isPointOverInteractiveWatch(x: number, y: number): boolean {
  const wheel = document.querySelector<HTMLElement>('[data-testid="omnitrix-wheel-ring"]');
  if (wheel) {
    const r = wheel.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const radius = Math.max(r.width, r.height) / 2 + 12;
    if (Math.hypot(x - cx, y - cy) <= radius) return true;
  }
  const selectors = [
    '[data-testid="omnitrix-watch-core"]',
    '[data-testid="omnitrix-inline-prompt"]',
    '[data-testid="omnitrix-dock"]',
    '[data-testid="omnitrix-breadcrumb"]',
    '[data-testid="omnitrix-overflow-menu"]',
    '[data-testid="omnitrix-bezel-satellites"]',
    '[data-testid="omnitrix-drop-banner"]',
  ];
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector);
    if (el && pointHitsRect(x, y, el.getBoundingClientRect())) {
      return true;
    }
  }
  return false;
}

export function OmnitrixDesktopDialRoot(props: { readonly overlay?: OmnitrixOverlayApi }) {
  const overlay =
    props.overlay ?? (typeof window !== "undefined" ? window.omnitrixOverlay : undefined);

  const [state, setState] = useState<DesktopOmnitrixOverlayState>(EMPTY_STATE);
  const [config, setConfig] = useState<DesktopOmnitrixOverlayConfig>(DEFAULT_CONFIG);
  const [clips, setClips] = useState<ReadonlyArray<DesktopOmnitrixClip>>([]);
  const [windowExpanded, setWindowExpanded] = useState(false);
  const [externalDragging, setExternalDragging] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const closeShrinkTimerRef = useRef<number | null>(null);
  const lastInteractiveRef = useRef<boolean | null>(null);
  const replySeqRef = useRef(0);

  const dialApiRef = useRef<{
    pushRing: ReturnType<typeof useOmnitrixDialState>["pushRing"];
    openDial: ReturnType<typeof useOmnitrixDialState>["openDial"];
    closeDial: ReturnType<typeof useOmnitrixDialState>["closeDial"];
    showStatus: ReturnType<typeof useOmnitrixDialState>["showStatus"];
    flashCoreToast: ReturnType<typeof useOmnitrixDialState>["flashCoreToast"];
    setInlinePrompt: ReturnType<typeof useOmnitrixDialState>["setInlinePrompt"];
    lastEngagedIdRef: ReturnType<typeof useOmnitrixDialState>["lastEngagedIdRef"];
  } | null>(null);

  const handleOpenDial = useCallback(() => {
    window.clearTimeout(closeShrinkTimerRef.current ?? undefined);
    closeShrinkTimerRef.current = null;
    lastInteractiveRef.current = null;
    setWindowExpanded(true);
    overlay?.setDialOpen(true);
    dialApiRef.current?.openDial();
  }, [overlay]);

  const handleCloseDial = useCallback(() => {
    dialApiRef.current?.closeDial();
    lastInteractiveRef.current = null;
    window.clearTimeout(closeShrinkTimerRef.current ?? undefined);
    closeShrinkTimerRef.current = window.setTimeout(() => {
      closeShrinkTimerRef.current = null;
      setWindowExpanded(false);
      overlay?.setDialOpen(false);
    }, CLOSE_SHRINK_DELAY_MS);
  }, [overlay]);

  useEffect(() => {
    return () => {
      window.clearTimeout(closeShrinkTimerRef.current ?? undefined);
    };
  }, []);

  // Subscribe to Electron overlay IPC events.
  useEffect(() => {
    if (!overlay) return;
    const unsubs: Array<() => void> = [
      overlay.onState((next) => {
        if (next && typeof next === "object") setState(next);
      }),
      overlay.onConfig((next) => {
        if (next && typeof next === "object") {
          setConfig((prev) => ({ ...prev, ...next }));
        }
      }),
      overlay.onSummonDial(() => {
        handleOpenDial();
      }),
    ];
    if (overlay.onCloseDial) {
      unsubs.push(
        overlay.onCloseDial(() => {
          handleCloseDial();
        }),
      );
    }
    if (overlay.onClipboard) {
      unsubs.push(
        overlay.onClipboard((nextClips) => {
          if (Array.isArray(nextClips)) setClips(nextClips);
        }),
      );
    }
    if (overlay.onExternalDrag) {
      unsubs.push(
        overlay.onExternalDrag((payload) => {
          setExternalDragging(Boolean(payload?.active));
        }),
      );
    }
    overlay.requestState();
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [overlay, handleOpenDial, handleCloseDial]);

  const loadout = useMemo(() => resolveOverlayLoadout(state), [state]);

  const questionCount = useMemo(() => {
    if (typeof state.questionCount === "number") return state.questionCount;
    return state.threads.filter(
      (t) => t.status === "waiting" && t.pendingRequestKind === "user_input",
    ).length;
  }, [state.questionCount, state.threads]);

  const dropTarget = useMemo(() => {
    if (state.dropTarget) return state.dropTarget;
    if (state.selectedThread) {
      return {
        environmentId: state.selectedThread.environmentId,
        threadId: state.selectedThread.threadId,
        title: state.selectedThread.title || "Current thread",
      };
    }
    const first = state.threads[0];
    if (first) {
      return {
        environmentId: first.environmentId,
        threadId: first.id,
        title: first.title || "Untitled thread",
      };
    }
    return null;
  }, [state.dropTarget, state.selectedThread, state.threads]);

  const dropTargets = useMemo<ReadonlyArray<OmnitrixDropTarget>>(() => {
    const targets: OmnitrixDropTarget[] = [];
    const currentThreadSummary = dropTarget
      ? state.threads.find(
          (t) => t.environmentId === dropTarget.environmentId && t.id === dropTarget.threadId,
        )
      : undefined;
    if (dropTarget) {
      targets.push({
        kind: "thread",
        id: `drop:thread:${dropTarget.environmentId}:${dropTarget.threadId}`,
        environmentId: dropTarget.environmentId,
        threadId: dropTarget.threadId,
        label: dropTarget.title.slice(0, 22),
        subtitle: "Attach to current thread",
        projectIcon: currentThreadSummary?.projectIcon ?? null,
        isCurrent: true,
        isWaiting: currentThreadSummary?.status === "waiting",
      });
    }
    const otherThread = state.threads.find(
      (t) =>
        !dropTarget ||
        t.id !== dropTarget.threadId ||
        t.environmentId !== dropTarget.environmentId,
    );
    if (otherThread) {
      targets.push({
        kind: "thread",
        id: `drop:thread:${otherThread.environmentId}:${otherThread.id}`,
        environmentId: otherThread.environmentId,
        threadId: otherThread.id,
        label: (otherThread.title || "Untitled thread").slice(0, 22),
        subtitle: otherThread.status === "waiting" ? "Attach to waiting thread" : "Attach to recent thread",
        projectIcon: otherThread.projectIcon ?? null,
        isWaiting: otherThread.status === "waiting",
      });
    }
    const defaultProject =
      (currentThreadSummary
        ? state.projects.find(
            (p) =>
              p.environmentId === currentThreadSummary.environmentId &&
              p.id === currentThreadSummary.projectId,
          )
        : undefined) ?? state.projects[0];
    targets.push({
      kind: "new-thread",
      id: "drop:new-thread",
      label: "New thread",
      subtitle: defaultProject ? `New draft in ${defaultProject.name}` : "Start a fresh draft",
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
  }, [dropTarget, state.threads, state.projects]);

  const built = useMemo(() => {
    const threadItems: OmnitrixWatchThreadItem[] = state.threads.slice(0, 8).map((t) => ({
      id: t.id,
      environmentId: t.environmentId,
      projectId: t.projectId,
      projectName: t.projectName || "Workspace",
      projectIcon: t.projectIcon ?? null,
      title: t.title || "Untitled",
      isWaiting: t.status === "waiting",
      isRunning: t.status === "running",
    }));
    const waitingItems = threadItems.filter((t) => t.isWaiting);
    const projectItems: OmnitrixWatchProjectItem[] = state.projects.map((p) => ({
      id: p.id,
      environmentId: p.environmentId,
      title: p.name,
      projectIcon: p.icon ?? null,
    }));
    const prItems: OmnitrixWatchPrItem[] = (state.pullRequests ?? []).slice(0, 8).map((pr) => ({
      number: pr.number,
      repository: pr.repository,
      url: pr.url,
      threadTitle: pr.title,
      threadEnvironmentId: pr.threadEnvironmentId,
      threadId: pr.threadId,
    }));

    const fallbackActiveThread = state.selectedThread
      ? {
          environmentId: state.selectedThread.environmentId,
          threadId: state.selectedThread.threadId,
          title: state.selectedThread.title,
          isRunning: state.selectedThread.status === "running",
          modelSelection: null,
          runtimeMode: null,
          interactionMode: "default" as const,
        }
      : null;

    const lowestQuota = (state.usageQuotas ?? []).reduce<number | null>((min, q) => {
      if (typeof q.remainingPercent !== "number") return min;
      return min === null ? q.remainingPercent : Math.min(min, q.remainingPercent);
    }, null);
    const derivedQuotaBadge =
      state.quotaBadge !== undefined
        ? state.quotaBadge
        : lowestQuota !== null
          ? `${Math.round(lowestQuota)}%`
          : null;

    const dispatch = (action: DesktopOmnitrixAction) => {
      overlay?.dispatchAction(action);
    };

    const commands: OmnitrixWatchCommandDriver = {
      focusThread: (environmentId, threadId) => {
        dispatch({ type: "focus-thread", environmentId, threadId });
      },
      stopThread: async (environmentId, threadId) => {
        dispatch({ type: "stop-thread", environmentId, threadId });
        return true;
      },
      archiveThread: async (environmentId, threadId) => {
        dispatch({ type: "archive-thread", environmentId, threadId });
        return true;
      },
      startNewThread: async (environmentId, projectId, modelSelection) => {
        dispatch({
          type: "new-thread-in-project",
          environmentId,
          projectId,
          ...(modelSelection ? { modelSelection } : {}),
        });
      },
      openNewThreadPage: () => {
        dispatch({ type: "open-new-thread-page" });
      },
      openNewThreadPalette: () => {
        dispatch({ type: "fire-wheel-action", actionId: "new-thread" });
      },
      openAddProjectPalette: () => {
        dispatch({ type: "add-project" });
      },
      openCommandPalette: () => {
        dispatch({ type: "fire-wheel-action", actionId: "command-palette" });
      },
      openQuickChat: (threadId, environmentId) => {
        overlay?.openQuickChat(threadId, environmentId);
      },
      openArtifacts: () => {
        dispatch({ type: "open-artifacts" });
      },
      openBrainstorm: () => {
        dispatch({ type: "open-brainstorm" });
      },
      openUsage: (manage) => {
        dispatch({ type: "open-usage", ...(manage ? { manage: true } : {}) });
      },
      openPullRequests: () => {
        dispatch({ type: "open-pull-requests" });
      },
      openSettings: () => {
        dispatch({ type: "open-settings" });
      },
      openModelSettings: () => {
        dispatch({ type: "open-model-settings" });
      },
      openExternalUrl: (url) => {
        dispatch({ type: "open-external-url", url });
      },
      copyText: (text) => {
        void navigator.clipboard?.writeText(text);
      },
      sendSlashCommand: async (environmentId, threadId, command) => {
        const replyId = `dial-${Date.now()}-${++replySeqRef.current}`;
        dispatch({ type: "send-message", environmentId, threadId, replyId, text: command });
        return true;
      },
      setModelSelection: async (environmentId, threadId, selection) => {
        dispatch({
          type: "set-model-selection",
          environmentId,
          threadId,
          modelSelection: selection,
        });
        return true;
      },
      setRuntimeMode: async (environmentId, threadId, runtimeMode) => {
        dispatch({ type: "set-runtime-mode", environmentId, threadId, runtimeMode });
        return true;
      },
      setInteractionMode: async (environmentId, threadId, interactionMode) => {
        dispatch({ type: "set-interaction-mode", environmentId, threadId, interactionMode });
        return true;
      },
      respondApproval: async (environmentId, threadId, requestId, decision) => {
        dispatch({ type: "approve-request", environmentId, threadId, requestId, decision });
        return true;
      },
      respondUserInput: async (environmentId, threadId, requestId, answers) => {
        dispatch({ type: "respond-user-input", environmentId, threadId, requestId, answers });
        return true;
      },
      copyClip: async (clipId) => Boolean(await overlay?.updateClip?.("copy", clipId)),
      pinClip: async (clipId, pinned) =>
        Boolean(await overlay?.updateClip?.(pinned ? "pin" : "unpin", clipId)),
      removeClip: async (clipId) => Boolean(await overlay?.updateClip?.("remove", clipId)),
      attachClip: async (clipId, environmentId, threadId, projectId) =>
        Boolean(
          await overlay?.attachClips?.({
            type: "attach-clips",
            ids: [clipId],
            targetEnvironmentId: environmentId,
            targetThreadId: threadId,
            ...(projectId ? { targetProjectId: projectId } : {}),
          }),
        ),
      sendClipToBrainstorm: (clipId) => {
        dispatch({ type: "fire-wheel-action", actionId: `brainstorm-clip:${clipId}` });
      },
    };

    const quickChatAvailable = config.notchEnabled !== false && config.quickChatEnabled !== false;
    const clipsEnabled = Boolean(config.dialClipboard || config.dialFileDrop !== false);

    return buildOmnitrixWatchPods({
      snapshot: {
        loadout,
        activeCount: state.activeCount,
        waitingCount: state.waitingCount,
        questionCount,
        rankedThreads: threadItems,
        waitingThreads: waitingItems,
        projects: projectItems,
        openPrs: prItems,
        favoriteModels: state.favoriteModels ?? [],
        activeThread: state.activeThread ?? fallbackActiveThread,
        topPendingApproval: state.topPendingApproval ?? null,
        topPendingQuestion: state.topPendingQuestion ?? null,
        quotaBadge: derivedQuotaBadge,
        manageReserves: Boolean(state.manageReserves ?? (state.usageReserves?.length ?? 0) > 0),
        hasArtifactsProject:
          state.hasArtifactsProject !== undefined
            ? state.hasArtifactsProject
            : state.projects.length > 0,
        clips,
        clipsEnabled,
        quickChatAvailable,
      },
      ui: {
        pushRing: (frame) => dialApiRef.current?.pushRing(frame),
        closeDial: handleCloseDial,
        showStatus: (text, tone) => dialApiRef.current?.showStatus(text, tone),
        flashCoreToast: (kind, label) => dialApiRef.current?.flashCoreToast(kind, label),
        openInlinePrompt: (prompt) => dialApiRef.current?.setInlinePrompt(prompt),
        onLastEngaged: (id) => {
          if (dialApiRef.current) dialApiRef.current.lastEngagedIdRef.current = id;
        },
      },
      commands,
    });
  }, [state, config, clips, loadout, questionCount, overlay, handleCloseDial]);

  const dial = useOmnitrixDialState({
    rootSlotDefs: built.rootSlotDefs,
    rootPods: built.rootPods,
    waitingCount: state.waitingCount,
    activeThreadRunning: built.activeThreadRunning || state.activeCount > 0,
    hasPendingApproval: built.hasPendingApproval,
  });

  dialApiRef.current = {
    pushRing: dial.pushRing,
    openDial: dial.openDial,
    closeDial: dial.closeDial,
    showStatus: dial.showStatus,
    flashCoreToast: dial.flashCoreToast,
    setInlinePrompt: dial.setInlinePrompt,
    lastEngagedIdRef: dial.lastEngagedIdRef,
  };

  // Sync Electron click-through interactivity whenever the pointer moves over the transparent canvas.
  useEffect(() => {
    if (!overlay) return;
    if (dial.open && dial.inlinePrompt) {
      if (lastInteractiveRef.current !== true) {
        lastInteractiveRef.current = true;
        overlay.setMouseInteractive(true, true);
      }
      return;
    }
    const onPointerMove = (event: PointerEvent) => {
      const hit = dial.open ? isPointOverInteractiveWatch(event.clientX, event.clientY) : true;
      if (hit !== lastInteractiveRef.current) {
        lastInteractiveRef.current = hit;
        overlay.setMouseInteractive(hit, dial.open);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!dial.open) return;
      if (!isPointOverInteractiveWatch(event.clientX, event.clientY)) {
        handleCloseDial();
      }
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [overlay, dial.open, dial.inlinePrompt, handleCloseDial]);

  const systemReduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const effectiveMotionStyle: DesktopOmnitrixMotionStyle = systemReduced
    ? "minimal"
    : (config.motionStyle ?? "fluid");

  const alertState = resolveWatchAlertState({
    waitingCount: state.waitingCount,
    questionCount,
    activeCount: state.activeCount,
    ...(state.activityStale !== undefined ? { activityStale: state.activityStale } : {}),
    ...(state.unseenResultCount !== undefined
      ? { unseenResultCount: state.unseenResultCount }
      : {}),
  });

  const pinned = Boolean(config.dialPinned);
  const dialScale = Math.max(0.85, Math.min(1.15, config.dialSize ?? 1));

  return (
    <div className="fixed inset-0 overflow-hidden bg-transparent select-none">
      <OmnitrixWatchSurface
        containerRef={containerRef}
        testId="omnitrix-system-dial"
        dial={dial}
        alertState={alertState}
        motionStyle={effectiveMotionStyle}
        pinned={pinned}
        canPinSystemWide
        showClosedHoverHint={false}
        dragCoordinateSpace="screen"
        onClosedDragMove={({ stepDx, stepDy }) => {
          if (stepDx !== 0 || stepDy !== 0) {
            overlay?.moveDialWindow(stepDx, stepDy);
          }
        }}
        onClosedDragEnd={(moved) => {
          if (moved) {
            if (overlay?.endDialDrag) overlay.endDialDrag();
            else overlay?.snapDialToEdge();
          }
        }}
        onOpenDial={handleOpenDial}
        onCloseDial={handleCloseDial}
        onTogglePin={() => {
          const nextPinned = !pinned;
          setConfig((prev) => ({ ...prev, dialPinned: nextPinned }));
          overlay?.dispatchAction({ type: "toggle-dial-pin", pinned: nextPinned });
        }}
        onDockToEdge={() => {
          overlay?.snapDialToEdge();
        }}
        onHideUntilRelaunch={() => {
          handleCloseDial();
          overlay?.hideDialWindow();
        }}
        onOpenSettings={() => {
          handleCloseDial();
          overlay?.dispatchAction({ type: "open-settings" });
        }}
        onHideWatch={() => {
          handleCloseDial();
          overlay?.dispatchAction({ type: "disable-watch" });
        }}
        dropEnabled={config.dialFileDrop !== false}
        dropTargetTitle={dropTarget?.title}
        dropBeacon={externalDragging && !dial.open && config.dialFileDrop !== false}
        dropTargets={dropTargets}
        onDropActiveChange={(active) => {
          overlay?.setDropActive?.(active);
        }}
        onDropDataTransfer={async (dataTransfer, target) => {
          if (!overlay?.captureClips) return [];
          try {
            const { items, skipped } = await collectOmnitrixDrop(
              dataTransfer,
              OMNITRIX_MAX_DROP_FILES,
              OMNITRIX_MAX_DROP_FILE_BYTES,
              OMNITRIX_MAX_CLIP_BYTES,
            );
            const result = await overlay.captureClips(items);
            const resolved = target ?? dropTargets[0];
            if (result.ids.length > 0 && resolved?.kind === "clips") {
              dial.flashCoreToast("ok", "Saved to Clips");
            } else if (result.ids.length > 0 && resolved?.kind === "new-thread" && overlay.attachClips) {
              const attached = await overlay.attachClips({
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
            } else if (result.ids.length > 0 && resolved?.kind === "thread" && overlay.attachClips) {
              const attached = await overlay.attachClips({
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
        }}
        onUndoCapture={async (ids) => {
          try {
            await Promise.all(ids.map((id) => overlay?.updateClip?.("remove", id)));
            dial.flashCoreToast("ok", "Capture removed");
          } catch {
            dial.flashCoreToast("warn", "Couldn’t remove capture");
          }
        }}
        style={{
          left: windowExpanded ? DESKTOP_DIAL_CORE_X : "50%",
          top: windowExpanded ? DESKTOP_DIAL_CORE_Y : "50%",
          transform: `scale(${dialScale})`,
        }}
        className="fixed z-50 select-none"
      />
    </div>
  );
}
