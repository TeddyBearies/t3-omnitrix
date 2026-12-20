import type { DesktopOmnitrixMotionStyle } from "@t3tools/contracts";
import { formatOmnitrixDropTargetLabel, isOmnitrixDrop } from "@t3tools/shared/omnitrixDrop";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { OmnitrixCore } from "./OmnitrixCore";
import {
  OMNITRIX_ANIMATION_CSS,
  type OmnitrixAlertState,
  type OmnitrixLogoState,
} from "./OmnitrixGlyphs";
import { WATCH_DRAG_SLOP, watchHoverHint } from "./omnitrixWatchGeometry";
import { OmnitrixWheelRing, type OmnitrixDropRingMode } from "./OmnitrixWheelRing";
import type { OmnitrixDropTarget, OmnitrixRingPod } from "./omnitrixWheelTypes";
import type { useOmnitrixDialState } from "./useOmnitrixDialState";

const DROP_DWELL_EXPAND_MS = 200;
const DROP_LEAVE_GRACE_MS = 350;
const DROP_BLOOM_GUARD_PX = 18;

type DialStateHandle = ReturnType<typeof useOmnitrixDialState>;

interface WatchDragState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  readonly flickMode: boolean;
  moved: boolean;
}

export interface OmnitrixWatchSurfaceProps {
  readonly containerRef?: RefObject<HTMLDivElement | null>;
  readonly testId?: string;
  readonly style?: CSSProperties;
  readonly className?: string;
  readonly dial: DialStateHandle;
  readonly alertState: OmnitrixAlertState;
  readonly motionStyle: DesktopOmnitrixMotionStyle;
  readonly pinned: boolean;
  readonly canPinSystemWide: boolean;
  readonly showClosedHoverHint?: boolean;
  readonly showClosedHintOnRight?: boolean;
  /**
   * "client" for in-app DOM positioning; "screen" for moving an Electron BrowserWindow
   * (where clientX stays constant while screenX moves).
   */
  readonly dragCoordinateSpace: "client" | "screen";
  readonly onDraggingChange?: (dragging: boolean) => void;
  readonly onClosedDragStart?: () => void;
  readonly onClosedDragMove: (delta: {
    readonly totalDx: number;
    readonly totalDy: number;
    readonly stepDx: number;
    readonly stepDy: number;
  }) => void;
  readonly onClosedDragEnd: (moved: boolean) => void;
  readonly onOpenDial: () => void;
  readonly onCloseDial: () => void;
  readonly onTogglePin: () => void;
  readonly onDockToEdge: () => void;
  readonly onHideUntilRelaunch: () => void;
  readonly onOpenSettings: () => void;
  readonly onHideWatch: () => void;
  readonly dropEnabled: boolean;
  readonly dropTargetTitle: string | null | undefined;
  /** Soft magnetic beacon on closed orb while macOS detects an external file drag anywhere. */
  readonly dropBeacon?: boolean;
  /** Targets shown when a file drag dwells on the closed orb (>=200ms) or enters the open Watch. */
  readonly dropTargets?: ReadonlyArray<OmnitrixDropTarget>;
  readonly onDropDataTransfer: (
    dataTransfer: DataTransfer,
    target?: OmnitrixDropTarget,
  ) => Promise<ReadonlyArray<string> | void> | ReadonlyArray<string> | void;
  readonly onUndoCapture?: (ids: ReadonlyArray<string>) => Promise<void> | void;
  readonly onDropActiveChange?: (active: boolean) => void;
  readonly children?: ReactNode;
}

/**
 * Single shared Omnitrix watch presentation & interaction component rendered by both
 * the in-app floating watch (`OmnitrixFlyingWatch`) and the outside-T3 desktop watch
 * (`OmnitrixDesktopDialRoot`). Any visual, animation, glyph, or interaction update here
 * updates both surfaces 1:1.
 */
export function OmnitrixWatchSurface({
  containerRef,
  testId = "omnitrix-flying-watch",
  style,
  className,
  dial,
  alertState,
  motionStyle,
  pinned,
  canPinSystemWide,
  showClosedHoverHint = true,
  showClosedHintOnRight = false,
  dragCoordinateSpace,
  onDraggingChange,
  onClosedDragStart,
  onClosedDragMove,
  onClosedDragEnd,
  onOpenDial,
  onCloseDial,
  onTogglePin,
  onDockToEdge,
  onHideUntilRelaunch,
  onOpenSettings,
  onHideWatch,
  dropEnabled,
  dropTargetTitle,
  dropBeacon = false,
  dropTargets = [],
  onDropDataTransfer,
  onUndoCapture,
  onDropActiveChange,
  children,
}: OmnitrixWatchSurfaceProps) {
  const [hoveredCore, setHoveredCore] = useState(false);
  const [hoveredPod, setHoveredPod] = useState<OmnitrixRingPod | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const [dropRingOpen, setDropRingOpen] = useState(false);
  const [dropPodsArmed, setDropPodsArmed] = useState(false);
  const [hoveredDropTargetId, setHoveredDropTargetId] = useState<string | null>(null);

  useEffect(() => {
    if (!dial.open) {
      setHoveredPod(null);
      setDropRingOpen(false);
      setDropPodsArmed(false);
      setHoveredDropTargetId(null);
    }
  }, [dial.open]);
  const [undoCapture, setUndoCapture] = useState<ReadonlyArray<string>>([]);
  const undoTimerRef = useRef<number | null>(null);
  const dropResetTimerRef = useRef<number | null>(null);
  const dropDwellTimerRef = useRef<number | null>(null);
  const dropLeaveTimerRef = useRef<number | null>(null);
  const autoOpenedByDropRef = useRef(false);
  const dropBloomOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastDragPointRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dropPodsArmedRef = useRef(false);
  const wheelAccumRef = useRef(0);
  const dragRef = useRef<WatchDragState | null>(null);

  useEffect(() => {
    return () => {
      window.clearTimeout(undoTimerRef.current ?? undefined);
      window.clearTimeout(dropResetTimerRef.current ?? undefined);
      window.clearTimeout(dropDwellTimerRef.current ?? undefined);
      window.clearTimeout(dropLeaveTimerRef.current ?? undefined);
    };
  }, []);

  // Keyboard navigation: open when focused closed core gets Enter/Space; navigate & engage when open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (!dial.open) {
        if (
          (event.key === "Enter" || event.key === " ") &&
          document.activeElement?.getAttribute("data-testid") === "omnitrix-watch-core"
        ) {
          event.preventDefault();
          onOpenDial();
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (dial.depth > 0) dial.popRing();
        else onCloseDial();
      } else if (event.key === "Backspace") {
        if (dial.depth > 0) {
          event.preventDefault();
          dial.popRing();
        }
      } else if (
        event.key === "ArrowRight" ||
        event.key === "ArrowDown" ||
        (event.key === "Tab" && !event.shiftKey)
      ) {
        event.preventDefault();
        dial.spinBy(1);
      } else if (
        event.key === "ArrowLeft" ||
        event.key === "ArrowUp" ||
        (event.key === "Tab" && event.shiftKey)
      ) {
        event.preventDefault();
        dial.spinBy(-1);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void dial.engagePod(dial.activePod);
      } else if (/^[1-9]$/.test(event.key)) {
        const idx = Number(event.key) - 1;
        const target = dial.pods[idx];
        if (target) {
          event.preventDefault();
          dial.rotateToIndex(idx);
          void dial.engagePod(target);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dial, onOpenDial, onCloseDial]);

  const logoState: OmnitrixLogoState = dial.slamming
    ? "active"
    : dial.spinning
      ? "spinning"
      : dial.open
        ? "selected"
        : hoveredCore
          ? "hovering"
          : alertState !== "idle"
            ? "active"
            : "idle";

  // Inertial wheel handler: gentle scroll steps 1 slot; fast flick steps smoothly up to 2.
  const onDialWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const dominant = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    wheelAccumRef.current += dominant;
    if (Math.abs(wheelAccumRef.current) >= 28) {
      const magnitude = Math.abs(wheelAccumRef.current) >= 110 ? 2 : 1;
      const step = wheelAccumRef.current > 0 ? magnitude : -magnitude;
      wheelAccumRef.current = 0;
      dial.spinBy(step);
    }
  };

  const coord = (event: React.PointerEvent<HTMLButtonElement>, flickMode: boolean) => {
    if (!flickMode && dragCoordinateSpace === "screen") {
      return { x: event.screenX, y: event.screenY };
    }
    return { x: event.clientX, y: event.clientY };
  };

  const onCorePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture is best effort (synthetic events have no active pointer).
    }
    const flickMode = dial.open;
    const pt = coord(event, flickMode);
    if (!flickMode) onClosedDragStart?.();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: pt.x,
      startY: pt.y,
      lastX: pt.x,
      lastY: pt.y,
      moved: false,
      flickMode,
    };
  };

  const onCorePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const pt = coord(event, drag.flickMode);
    const totalDx = pt.x - drag.startX;
    const totalDy = pt.y - drag.startY;
    if (!drag.moved && Math.hypot(totalDx, totalDy) > WATCH_DRAG_SLOP) {
      drag.moved = true;
      setHoveredCore(false);
      if (!drag.flickMode) {
        setDragging(true);
        onDraggingChange?.(true);
      }
    }
    if (!drag.moved) return;

    if (drag.flickMode) {
      const pointerDeg = ((Math.atan2(totalDy, totalDx) * 180) / Math.PI + 90 + 360) % 360;
      const adjustedDeg = (pointerDeg - dial.wheelAngle + 3600) % 360;
      const nearestIdx = Math.round(adjustedDeg / dial.stepDeg) % dial.slotCount;
      if (nearestIdx !== dial.activeIndex) {
        dial.rotateToIndex(nearestIdx);
      }
      return;
    }

    const stepDx = pt.x - drag.lastX;
    const stepDy = pt.y - drag.lastY;
    drag.lastX = pt.x;
    drag.lastY = pt.y;
    onClosedDragMove({ totalDx, totalDy, stepDx, stepDy });
  };

  const finishPress = (event: React.PointerEvent<HTMLButtonElement>, released: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (dragging) {
      setDragging(false);
      onDraggingChange?.(false);
    }
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Already released.
    }

    if (drag.flickMode) {
      const pt = coord(event, true);
      if (released && drag.moved && Math.hypot(pt.x - drag.startX, pt.y - drag.startY) > 42) {
        dial.suppressNextClick();
        void dial.engagePod(dial.activePod);
      }
      return;
    }

    if (drag.moved) {
      onClosedDragEnd(true);
    } else if (released) {
      onClosedDragEnd(false);
      onOpenDial();
    } else {
      onClosedDragEnd(false);
    }
  };

  const dragPoint = (event: React.DragEvent) => {
    if (
      dragCoordinateSpace === "screen" &&
      (event.screenX !== 0 || event.screenY !== 0)
    ) {
      return { x: event.screenX, y: event.screenY };
    }
    return { x: event.clientX, y: event.clientY };
  };

  const clearDropState = (collapseIfAutoOpened = true) => {
    window.clearTimeout(dropResetTimerRef.current ?? undefined);
    window.clearTimeout(dropDwellTimerRef.current ?? undefined);
    window.clearTimeout(dropLeaveTimerRef.current ?? undefined);
    dropResetTimerRef.current = null;
    dropDwellTimerRef.current = null;
    dropLeaveTimerRef.current = null;
    const wasAutoOpened = autoOpenedByDropRef.current;
    autoOpenedByDropRef.current = false;
    dropBloomOriginRef.current = null;
    dropPodsArmedRef.current = false;
    setDropOver(false);
    setDropRingOpen(false);
    setDropPodsArmed(false);
    setHoveredDropTargetId(null);
    onDropActiveChange?.(false);
    if (collapseIfAutoOpened && wasAutoOpened) {
      onCloseDial();
    }
  };

  const executeDropOnTarget = (dataTransfer: DataTransfer, target?: OmnitrixDropTarget) => {
    const resolvedTarget = target ?? dropTargets[0];
    const wasOpen = dial.open || dropRingOpen;
    clearDropState(false);
    if (wasOpen) onCloseDial();
    void Promise.resolve(onDropDataTransfer(dataTransfer, resolvedTarget)).then((addedIds) => {
      if (addedIds && addedIds.length > 0 && onUndoCapture) {
        window.clearTimeout(undoTimerRef.current ?? undefined);
        setUndoCapture(addedIds);
        undoTimerRef.current = window.setTimeout(() => setUndoCapture([]), 4200);
      }
    });
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isOmnitrixDrop(event.dataTransfer) || !dropEnabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";

    const pt = dragPoint(event);
    lastDragPointRef.current = pt;

    if (dropLeaveTimerRef.current !== null) {
      window.clearTimeout(dropLeaveTimerRef.current);
      dropLeaveTimerRef.current = null;
    }

    if (!dropOver) {
      setDropOver(true);
      onDropActiveChange?.(true);
    }

    // Check 18px post-bloom movement guard so edge-clamping never arms a corner pod by accident.
    if (dropRingOpen && !dropPodsArmedRef.current && dropBloomOriginRef.current) {
      const dist = Math.hypot(
        pt.x - dropBloomOriginRef.current.x,
        pt.y - dropBloomOriginRef.current.y,
      );
      if (dist >= DROP_BLOOM_GUARD_PX) {
        dropPodsArmedRef.current = true;
        setDropPodsArmed(true);
      }
    }

    // If the Watch is already open and has multiple targets, switch directly into Drop Ring.
    if (dial.open && !dropRingOpen && dropTargets.length > 1) {
      autoOpenedByDropRef.current = false;
      dropBloomOriginRef.current = pt;
      dropPodsArmedRef.current = true;
      setDropPodsArmed(true);
      setDropRingOpen(true);
    } else if (
      !dial.open &&
      !dropRingOpen &&
      dropTargets.length > 1 &&
      dropDwellTimerRef.current === null
    ) {
      // Two-speed drop on closed orb: hold >= 200ms to auto-expand the Drop Ring.
      dropDwellTimerRef.current = window.setTimeout(() => {
        dropDwellTimerRef.current = null;
        autoOpenedByDropRef.current = true;
        dropBloomOriginRef.current = lastDragPointRef.current;
        dropPodsArmedRef.current = false;
        setDropPodsArmed(false);
        setHoveredDropTargetId(null);
        setDropRingOpen(true);
        onOpenDial();
      }, DROP_DWELL_EXPAND_MS);
    }

    window.clearTimeout(dropResetTimerRef.current ?? undefined);
    dropResetTimerRef.current = window.setTimeout(() => clearDropState(true), 2000);
  };

  const activeDropTarget =
    dropRingOpen && dropTargets.length > 0
      ? ((dropPodsArmed && hoveredDropTargetId
          ? dropTargets.find((t) => t.id === hoveredDropTargetId)
          : undefined) ?? dropTargets[0])
      : undefined;

  const dropPreviewPod: OmnitrixRingPod | undefined = activeDropTarget
    ? {
        id: activeDropTarget.id,
        label: activeDropTarget.label,
        category: "Action",
        description: activeDropTarget.subtitle,
        glyphId:
          activeDropTarget.kind === "new-thread"
            ? "new-thread"
            : activeDropTarget.kind === "clips"
              ? "artifactsExplorer"
              : "threads",
        ...(activeDropTarget.kind === "thread"
          ? {
              projectRef: activeDropTarget.projectRef,
              projectIcon: activeDropTarget.projectIcon,
            }
          : {}),
        kind: "leaf",
        accent: "emerald",
        engageCue: "DROP",
        onEngage: () => {},
      }
    : undefined;

  const dropMode: OmnitrixDropRingMode | null =
    dropRingOpen && dropTargets.length > 0
      ? {
          targets: dropTargets,
          hoveredTargetId: hoveredDropTargetId,
          armed: dropPodsArmed,
          onTargetHover: (target) => setHoveredDropTargetId(target?.id ?? null),
          onTargetDrop: (dataTransfer, target) =>
            executeDropOnTarget(
              dataTransfer,
              dropPodsArmedRef.current ? target : (dropTargets[0] ?? target),
            ),
        }
      : null;

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      data-motion={motionStyle}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          if (dropRingOpen || dropDwellTimerRef.current !== null) {
            window.clearTimeout(dropDwellTimerRef.current ?? undefined);
            dropDwellTimerRef.current = null;
            if (dropRingOpen) {
              // 350ms grace prevents accidental collapse when pointer crosses ring gaps or screen edge.
              window.clearTimeout(dropLeaveTimerRef.current ?? undefined);
              dropLeaveTimerRef.current = window.setTimeout(
                () => clearDropState(true),
                DROP_LEAVE_GRACE_MS,
              );
            } else {
              clearDropState(false);
            }
          } else {
            clearDropState(false);
          }
        }
      }}
      onDrop={(event) => {
        if (!isOmnitrixDrop(event.dataTransfer) || !dropEnabled) {
          clearDropState(true);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        executeDropOnTarget(event.dataTransfer, activeDropTarget ?? dropTargets[0]);
      }}
      style={style}
      className={className}
    >
      <style>{OMNITRIX_ANIMATION_CSS}</style>
      <style>
        {`[data-testid="${testId}"][data-motion="minimal"] svg * { animation: none !important; }`}
      </style>

      {children}

      {(!dropRingOpen && dropOver) || undoCapture.length > 0 ? (
        <div
          data-testid="omnitrix-drop-banner"
          style={dial.open ? { bottom: "auto", top: -178 } : undefined}
          className="absolute bottom-full left-1/2 z-50 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm"
        >
          {dropOver && !dropRingOpen ? (
            dropTargets.length > 1
              ? `${formatOmnitrixDropTargetLabel(dropTargetTitle)} · hold for targets`
              : formatOmnitrixDropTargetLabel(dropTargetTitle)
          ) : (
            <button
              type="button"
              onClick={() => {
                const ids = undoCapture;
                setUndoCapture([]);
                void onUndoCapture?.(ids);
              }}
            >
              Undo capture
            </button>
          )}
        </div>
      ) : null}

      <div className="relative flex items-center justify-center">
        {dial.open || dropRingOpen ? (
          <OmnitrixWheelRing
            frame={dial.currentFrame}
            depth={dial.depth}
            pods={dial.pods}
            activeIndex={dial.activeIndex}
            activePod={dial.activePod}
            wheelAngle={dial.wheelAngle}
            stepDeg={dial.stepDeg}
            spinning={dial.spinning}
            swapAnim={dial.swapAnim}
            motionStyle={motionStyle}
            pinned={pinned}
            canPinSystemWide={canPinSystemWide}
            statusFeedback={dial.statusFeedback}
            dropMode={dropMode}
            onWheel={onDialWheel}
            onSpinBy={dial.spinBy}
            onRotateToIndex={dial.rotateToIndex}
            onEngagePod={(pod) => void dial.engagePod(pod)}
            onHoverPodChange={setHoveredPod}
            onPushRing={dial.pushRing}
            onPopRing={dial.popRing}
            onTogglePin={onTogglePin}
            onDockToEdge={onDockToEdge}
            onHideUntilRelaunch={onHideUntilRelaunch}
            onOpenSettings={onOpenSettings}
            onClose={onCloseDial}
            onHideWatch={onHideWatch}
          />
        ) : null}

        <OmnitrixCore
          open={dial.open || dropRingOpen}
          depth={dial.depth}
          branchTitle={dial.currentFrame.title}
          activePod={dial.activePod}
          previewPod={dropPreviewPod ?? hoveredPod ?? undefined}
          dropBeacon={dropBeacon}
          dropOver={dropOver}
          logoState={logoState}
          alertState={alertState}
          minimalMotion={motionStyle === "minimal"}
          wheelAngle={dial.wheelAngle}
          spinning={dial.spinning}
          slamming={dial.slamming}
          hoveredCore={hoveredCore && !dragging}
          badgeCount={0}
          coreToast={dial.coreToast}
          inlinePrompt={dial.inlinePrompt}
          closedHoverHint={watchHoverHint(alertState)}
          showClosedHintOnRight={showClosedHintOnRight}
          showClosedHoverHint={showClosedHoverHint}
          onHoverChange={setHoveredCore}
          onPointerDown={onCorePointerDown}
          onPointerMove={onCorePointerMove}
          onPointerUp={(event) => finishPress(event, true)}
          onPointerCancel={(event) => finishPress(event, false)}
          onClick={(event) => {
            if (dropRingOpen) return;
            if (!dial.open) {
              // Keyboard (Enter / Space on the focused core) clicks without pointer events.
              if (event.detail === 0) onOpenDial();
              return;
            }
            if (dial.consumeOpeningClick()) return;
            void dial.engagePod(dial.activePod);
          }}
          onPopRing={dial.popRing}
          onDismissPrompt={() => dial.setInlinePrompt(null)}
        />
      </div>
    </div>
  );
}
