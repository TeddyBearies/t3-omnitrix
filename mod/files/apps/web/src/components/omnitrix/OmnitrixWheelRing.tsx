import type { DesktopOmnitrixMotionStyle, DesktopOmnitrixProjectIcon } from "@t3tools/contracts";
import {
  ChevronLeftIcon,
  MoreHorizontalIcon,
  PinIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { OmnitrixSlotGlyph } from "./OmnitrixGlyphs";
import type {
  OmnitrixDropTarget,
  OmnitrixRingFrame,
  OmnitrixRingPod,
  OmnitrixStatusTone,
} from "./omnitrixWheelTypes";

function OmnitrixPodProjectIcon({
  projectRef,
  projectIcon,
  className,
}: {
  readonly projectRef?: ProjectFaviconProject | undefined;
  readonly projectIcon?: DesktopOmnitrixProjectIcon | null | undefined;
  readonly className: string;
}) {
  if (projectRef) {
    return <ProjectFavicon project={projectRef} className={className} />;
  }
  if (!projectIcon) return null;
  if (projectIcon.kind === "image") {
    if (!projectIcon.dataUrl) return null;
    return (
      <img src={projectIcon.dataUrl} alt="" className={`${className} shrink-0 object-contain`} />
    );
  }
  if (projectIcon.kind === "emoji") {
    return (
      <span
        aria-hidden="true"
        className={`${className} inline-flex shrink-0 items-center justify-center text-[13px] leading-none`}
      >
        {projectIcon.emoji}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ color: projectIcon.color || "#34D399" }}
      className={`${className} inline-flex shrink-0 items-center justify-center text-[10px] font-bold tracking-tight uppercase`}
    >
      {projectIcon.text}
    </span>
  );
}

export const WHEEL_SIZE = 296;
export const WHEEL_CENTER = WHEEL_SIZE / 2;
export const SLOT_ORBIT_R = 104;
const TICK_ANGLES = Array.from({ length: 60 }, (_, i) => i * 6);

const SPRING_FLUID =
  "linear(0, 0.012 1.2%, 0.05 2.6%, 0.197 5.8%, 0.625 13.4%, 0.84 18.2%, 0.968 22.8%, 1.032 27.4%, 1.045 31.8%, 1.028 38.8%, 1.003 48.2%, 0.996 58%, 1 100%)";

function getMotionTiming(style: DesktopOmnitrixMotionStyle): {
  readonly curve: string;
  readonly spinMs: number;
  readonly bloomMs: number;
} {
  if (style === "minimal") {
    return { curve: "ease-out", spinMs: 120, bloomMs: 110 };
  }
  if (style === "snappy") {
    return { curve: "cubic-bezier(0.22, 1, 0.36, 1)", spinMs: 220, bloomMs: 190 };
  }
  return { curve: SPRING_FLUID, spinMs: 420, bloomMs: 360 };
}

export interface OmnitrixDropRingMode {
  readonly targets: ReadonlyArray<OmnitrixDropTarget>;
  readonly hoveredTargetId: string | null;
  readonly armed: boolean;
  readonly onTargetHover: (target: OmnitrixDropTarget | null) => void;
  readonly onTargetDrop: (dataTransfer: DataTransfer, target: OmnitrixDropTarget) => void;
}

interface OmnitrixWheelRingProps {
  readonly frame: OmnitrixRingFrame;
  readonly depth: number;
  readonly pods: ReadonlyArray<OmnitrixRingPod>;
  readonly activeIndex: number;
  readonly activePod: OmnitrixRingPod | undefined;
  readonly wheelAngle: number;
  readonly stepDeg: number;
  readonly spinning: boolean;
  readonly swapAnim: "none" | "enter" | "back";
  readonly motionStyle: DesktopOmnitrixMotionStyle;
  readonly pinned: boolean;
  readonly canPinSystemWide: boolean;
  readonly statusFeedback: { readonly text: string; readonly tone: OmnitrixStatusTone } | null;
  readonly dropMode?: OmnitrixDropRingMode | null | undefined;
  readonly onWheel: (event: React.WheelEvent<HTMLDivElement>) => void;
  readonly onSpinBy: (delta: number) => void;
  readonly onRotateToIndex: (index: number) => void;
  readonly onEngagePod: (pod: OmnitrixRingPod) => void;
  readonly onHoverPodChange?: (pod: OmnitrixRingPod | null) => void;
  readonly onPushRing: (frame: OmnitrixRingFrame) => void;
  readonly onPopRing: () => void;
  readonly onTogglePin: () => void;
  readonly onDockToEdge: () => void;
  readonly onHideUntilRelaunch: () => void;
  readonly onOpenSettings: () => void;
  readonly onClose: () => void;
  readonly onHideWatch: () => void;
}

export function OmnitrixWheelRing({
  frame,
  depth,
  pods,
  activeIndex,
  activePod,
  wheelAngle,
  stepDeg,
  spinning,
  swapAnim,
  motionStyle,
  pinned,
  canPinSystemWide,
  statusFeedback,
  dropMode,
  onWheel,
  onSpinBy,
  onRotateToIndex,
  onEngagePod,
  onHoverPodChange,
  onPushRing,
  onPopRing,
  onTogglePin,
  onDockToEdge,
  onHideUntilRelaunch,
  onOpenSettings,
  onClose,
  onHideWatch,
}: OmnitrixWheelRingProps) {
  const [peekPodId, setPeekPodId] = useState<string | null>(null);
  const [hoveredPodId, setHoveredPodId] = useState<string | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const peekTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const motion = getMotionTiming(motionStyle);

  useEffect(() => {
    setOverflowOpen(false);
    setHoveredPodId(null);
    onHoverPodChange?.(null);
  }, [frame.id, onHoverPodChange]);

  useEffect(() => {
    return () => {
      if (peekTimerRef.current !== null) window.clearTimeout(peekTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    };
  }, []);

  const handlePodHoverStart = (pod: OmnitrixRingPod) => {
    setHoveredPodId(pod.id);
    onHoverPodChange?.(pod);
    if (peekTimerRef.current !== null) window.clearTimeout(peekTimerRef.current);
    if (pod.kind !== "branch" || !pod.childCountHint) return;
    peekTimerRef.current = window.setTimeout(() => {
      setPeekPodId(pod.id);
    }, 340);
  };

  const handlePodHoverEnd = () => {
    setHoveredPodId(null);
    onHoverPodChange?.(null);
    if (peekTimerRef.current !== null) {
      window.clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
    setPeekPodId(null);
  };

  const handlePodPointerDown = (pod: OmnitrixRingPod) => {
    longPressFiredRef.current = false;
    if (!pod.getLongPressRing) return;
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      const subRing = pod.getLongPressRing?.();
      if (subRing) {
        longPressFiredRef.current = true;
        onPushRing(subRing);
      }
    }, 440);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const hoveredPod = hoveredPodId ? pods.find((p) => p.id === hoveredPodId) : undefined;
  const shownPod = hoveredPod ?? activePod;

  const feedbackToneClass =
    statusFeedback?.tone === "ok"
      ? "text-emerald-300"
      : statusFeedback?.tone === "warn"
        ? "text-amber-300"
        : "text-white/75";

  const bloomAnim = `omniDialBloom ${motion.bloomMs}ms ${motion.curve} both`;
  const podsSwapAnim =
    swapAnim === "enter"
      ? `omniPodsSwapIn ${Math.max(120, Math.round(motion.bloomMs * 0.78))}ms ${motion.curve} both`
      : swapAnim === "back"
        ? `omniPodsSwapBack ${Math.max(110, Math.round(motion.bloomMs * 0.72))}ms ${motion.curve} both`
        : undefined;

  if (dropMode && dropMode.targets.length > 0) {
    const targets = dropMode.targets;
    const dropStepDeg = 360 / targets.length;
    const activeDropTarget =
      (dropMode.armed && dropMode.hoveredTargetId
        ? targets.find((t) => t.id === dropMode.hoveredTargetId)
        : undefined) ?? targets[0]!;

    return (
      <div
        style={{
          width: WHEEL_SIZE,
          height: WHEEL_SIZE,
          transform: "translate(-50%, -50%)",
        }}
        className="omni-motion-guard absolute top-0 left-0 z-20"
      >
        <div
          data-testid="omnitrix-wheel-ring"
          data-drop-ring="true"
          style={{
            width: WHEEL_SIZE,
            height: WHEEL_SIZE,
            animation: `omniDialBloom ${motion.bloomMs}ms ${motion.curve}`,
          }}
          className="relative flex items-center justify-center rounded-full border-2 border-dashed border-emerald-400/55 bg-[radial-gradient(circle_at_50%_50%,rgba(8,22,16,0.95)_0%,rgba(7,16,12,0.97)_54%,rgba(11,30,21,0.98)_82%,rgba(6,12,9,0.99)_100%)] shadow-[0_14px_32px_rgba(0,0,0,0.54),0_0_28px_rgba(16,185,129,0.28),inset_0_0_32px_rgba(16,185,129,0.16)]"
        >
          <svg
            className="pointer-events-none absolute inset-0 size-full"
            viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
            aria-hidden="true"
          >
            <circle
              cx={WHEEL_CENTER}
              cy={WHEEL_CENTER}
              r="138"
              fill="none"
              stroke="rgba(52,211,153,0.32)"
              strokeWidth="1.2"
              strokeDasharray="6 6"
            />
            <circle
              cx={WHEEL_CENTER}
              cy={WHEEL_CENTER}
              r="72"
              fill="none"
              stroke="rgba(52,211,153,0.28)"
              strokeWidth="1"
            />
          </svg>

          {targets.map((target, idx) => {
            const rad = ((idx * dropStepDeg - 90) * Math.PI) / 180;
            const x = WHEEL_CENTER + SLOT_ORBIT_R * Math.cos(rad);
            const y = WHEEL_CENTER + SLOT_ORBIT_R * Math.sin(rad);
            const isHighlighted = activeDropTarget.id === target.id;
            const isDirectlyHovered = dropMode.armed && dropMode.hoveredTargetId === target.id;
            const shortLabel =
              target.kind === "new-thread"
                ? "New"
                : target.kind === "clips"
                  ? "Clips"
                  : target.isCurrent
                    ? "Current"
                    : target.label.slice(0, 10);

            return (
              <div
                key={target.id}
                data-testid="omnitrix-drop-pod"
                data-drop-target-id={target.id}
                data-drop-highlighted={isHighlighted ? "true" : undefined}
                onDragEnter={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  if (dropMode.armed) dropMode.onTargetHover(target);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  if (dropMode.armed && dropMode.hoveredTargetId !== target.id) {
                    dropMode.onTargetHover(target);
                  }
                }}
                onDragLeave={(event) => {
                  if (
                    !(event.relatedTarget instanceof Node) ||
                    !event.currentTarget.contains(event.relatedTarget)
                  ) {
                    if (dropMode.hoveredTargetId === target.id) {
                      dropMode.onTargetHover(null);
                    }
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  dropMode.onTargetDrop(
                    event.dataTransfer,
                    dropMode.armed ? target : (targets[0] ?? target),
                  );
                }}
                style={{
                  left: x,
                  top: y,
                  transform: `translate(-50%, -50%) scale(${isDirectlyHovered ? 1.14 : isHighlighted ? 1.05 : 1})`,
                  transition: `transform 180ms ${motion.curve}, border-color 150ms ease, box-shadow 150ms ease, background-color 150ms ease`,
                }}
                className={
                  isHighlighted
                    ? "absolute z-20 flex size-[52px] cursor-copy flex-col items-center justify-center rounded-full border-2 border-emerald-400 bg-[#0d241a] shadow-[0_0_24px_rgba(16,185,129,0.58)]"
                    : "absolute z-10 flex size-[46px] cursor-copy flex-col items-center justify-center rounded-full border border-emerald-400/28 bg-[#0b1510]/94 hover:border-emerald-400/65"
                }
              >
                {target.kind === "thread" && (target.projectRef || target.projectIcon) ? (
                  <span className="pointer-events-none flex size-6 items-center justify-center overflow-hidden rounded-md bg-white/[0.06] ring-1 ring-white/12">
                    <OmnitrixPodProjectIcon
                      projectRef={target.projectRef}
                      projectIcon={target.projectIcon}
                      className="size-[19px] rounded-[4px]"
                    />
                  </span>
                ) : (
                  <span className="pointer-events-none">
                    <OmnitrixSlotGlyph
                      id={
                        target.kind === "new-thread"
                          ? "new-thread"
                          : target.kind === "clips"
                            ? "artifactsExplorer"
                            : "threads"
                      }
                      size={20}
                      selected={isHighlighted}
                      spinning={false}
                    />
                  </span>
                )}
                <span
                  className={
                    isHighlighted
                      ? "pointer-events-none absolute top-[calc(100%+3px)] max-w-[74px] truncate rounded-full bg-[#07130e]/95 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-emerald-300 ring-1 ring-emerald-400/40"
                      : "pointer-events-none absolute top-[calc(100%+3px)] max-w-[74px] truncate rounded-full bg-[#070b09]/92 px-1.5 py-0.5 text-[9px] font-medium leading-none text-white/75 ring-1 ring-white/10"
                  }
                >
                  {shortLabel}
                </span>
              </div>
            );
          })}

          <div
            data-testid="omnitrix-dock"
            style={{ top: WHEEL_SIZE + 14 }}
            className="pointer-events-none absolute left-1/2 z-30 flex h-[36px] max-w-[364px] -translate-x-1/2 items-center gap-2 rounded-full border border-emerald-400/40 bg-[#07110d]/96 px-3.5 text-[#f2f5f3] shadow-[0_10px_22px_rgba(0,0,0,0.44)]"
          >
            <span className="size-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            <div className="min-w-0 truncate text-[11.5px] leading-none">
              <span className="font-semibold text-emerald-300">Drop → {activeDropTarget.label}</span>
              <span className="text-white/62"> · {activeDropTarget.subtitle}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

    return (
      <div
        onContextMenu={(event) => {
          event.preventDefault();
          if (depth > 0) onPopRing();
          else onClose();
        }}
        style={{
          width: WHEEL_SIZE,
          height: WHEEL_SIZE,
          transform: "translate(-50%, -50%)",
        }}
        className="omni-motion-guard absolute top-0 left-0 z-20"
      >
        <div
          data-testid="omnitrix-wheel-ring"
          onWheel={onWheel}
          style={{
            width: WHEEL_SIZE,
            height: WHEEL_SIZE,
            animation: bloomAnim,
          }}
          className="group/wheel relative flex items-center justify-center rounded-full border border-white/15 bg-[radial-gradient(circle_at_50%_50%,rgba(7,11,9,0.95)_0%,rgba(8,13,10,0.97)_48%,rgba(13,22,17,0.98)_76%,rgba(7,10,8,0.99)_100%)] shadow-[0_14px_30px_rgba(0,0,0,0.52),0_2px_8px_rgba(0,0,0,0.38),inset_0_1px_1px_rgba(255,255,255,0.16),inset_0_0_32px_rgba(16,185,129,0.1)]"
        >
        <svg
          className="pointer-events-none absolute inset-0 size-full"
          viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
          aria-hidden="true"
        >
          <circle
            cx={WHEEL_CENTER}
            cy={WHEEL_CENTER}
            r="142"
            fill="none"
            stroke={depth > 0 ? "rgba(52,211,153,0.24)" : "rgba(255,255,255,0.09)"}
            strokeWidth="1"
          />
          <circle
            cx={WHEEL_CENTER}
            cy={WHEEL_CENTER}
            r="74"
            fill="none"
            stroke="rgba(16,185,129,0.22)"
            strokeWidth="1"
          />
          <circle
            cx={WHEEL_CENTER}
            cy={WHEEL_CENTER}
            r="62"
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />

          {/* 12-o'clock Selector Notch Cradle */}
          <path
            d={`M ${WHEEL_CENTER - 26} 18 L ${WHEEL_CENTER - 18} 9 L ${WHEEL_CENTER + 18} 9 L ${WHEEL_CENTER + 26} 18`}
            fill="none"
            stroke={
              activePod?.accent === "amber"
                ? "#FBBF24"
                : activePod?.accent === "rose"
                  ? "#FB7185"
                  : activePod?.accent === "violet"
                    ? "#A78BFA"
                    : "#34D399"
            }
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx={WHEEL_CENTER}
            cy={WHEEL_CENTER - SLOT_ORBIT_R}
            r="26"
            fill="rgba(16,185,129,0.08)"
            stroke="rgba(52,211,153,0.42)"
            strokeWidth="1.2"
          />

          {/* 60 micro hardware degree ticks */}
          {TICK_ANGLES.map((deg) => {
            const rad = ((deg - 90) * Math.PI) / 180;
            return (
              <line
                key={deg}
                x1={WHEEL_CENTER + 137 * Math.cos(rad)}
                y1={WHEEL_CENTER + 137 * Math.sin(rad)}
                x2={WHEEL_CENTER + 142 * Math.cos(rad)}
                y2={WHEEL_CENTER + 142 * Math.sin(rad)}
                stroke="rgba(255,255,255,0.14)"
                strokeWidth={1}
              />
            );
          })}

          {/* Major ticks locked to live pod count */}
          {pods.map((pod, idx) => {
            const rad = ((idx * stepDeg - 90) * Math.PI) / 180;
            return (
              <line
                key={`major:${pod.id}`}
                x1={WHEEL_CENTER + 132 * Math.cos(rad)}
                y1={WHEEL_CENTER + 132 * Math.sin(rad)}
                x2={WHEEL_CENTER + 142 * Math.cos(rad)}
                y2={WHEEL_CENTER + 142 * Math.sin(rad)}
                stroke="rgba(52,211,153,0.52)"
                strokeWidth={1.5}
              />
            );
          })}
        </svg>

        {/* Rotating 360° Orbital Ring — only the inner pod layer cross-swaps between nested rings, never the outer dial housing */}
        <div
          key={frame.id}
          style={{ animation: podsSwapAnim }}
          className="absolute inset-0"
        >
        <div
          style={{
            transform: `rotate(${wheelAngle}deg)`,
            transition: `transform ${motion.spinMs}ms ${motion.curve}`,
          }}
          className="absolute inset-0"
        >
          {pods.map((pod, idx) => {
            const slotAngle = idx * stepDeg;
            const rad = ((slotAngle - 90) * Math.PI) / 180;
            const x = WHEEL_CENTER + SLOT_ORBIT_R * Math.cos(rad);
            const y = WHEEL_CENTER + SLOT_ORBIT_R * Math.sin(rad);
            const isLocked = idx === activeIndex;
            const isHovered = hoveredPodId === pod.id;
            const isPeeking = peekPodId === pod.id && (pod.childCountHint ?? 0) > 0;
            const peekCount = Math.min(6, pod.childCountHint ?? 0);
            const hoverScale = isLocked ? 1.04 : isHovered ? 1.1 : 1;

            const podClass = isLocked
              ? pod.accent === "amber"
                ? "absolute z-20 flex size-[44px] items-center justify-center rounded-full border-2 border-amber-400 bg-[#1a1508] shadow-[0_0_24px_rgba(245,158,11,0.55)]"
                : pod.accent === "rose"
                  ? "absolute z-20 flex size-[44px] items-center justify-center rounded-full border-2 border-rose-400 bg-[#1c0c0f] shadow-[0_0_24px_rgba(244,63,94,0.52)]"
                  : pod.accent === "violet"
                    ? "absolute z-20 flex size-[44px] items-center justify-center rounded-full border-2 border-violet-400 bg-[#140f24] shadow-[0_0_24px_rgba(139,92,246,0.55)]"
                    : "absolute z-20 flex size-[44px] items-center justify-center rounded-full border-2 border-emerald-400 bg-[#0b1913] shadow-[0_0_24px_rgba(16,185,129,0.55)]"
              : "absolute z-10 flex size-[38px] items-center justify-center rounded-full border border-white/15 bg-[#0e1411]/92 hover:border-emerald-400/55";

            return (
              <button
                key={pod.id}
                type="button"
                data-testid="omnitrix-wheel-pod"
                data-pod-id={pod.id}
                data-locked={isLocked ? "true" : undefined}
                title={pod.label}
                onMouseEnter={() => handlePodHoverStart(pod)}
                onMouseLeave={() => {
                  handlePodHoverEnd();
                  clearLongPress();
                }}
                onPointerDown={() => handlePodPointerDown(pod)}
                onPointerUp={clearLongPress}
                onPointerCancel={clearLongPress}
                onClick={() => {
                  if (longPressFiredRef.current) {
                    longPressFiredRef.current = false;
                    return;
                  }
                  if (!isLocked) {
                    onRotateToIndex(idx);
                  }
                  onEngagePod(pod);
                }}
                style={{
                  left: x,
                  top: y,
                  transform: `translate(-50%, -50%) rotate(${-wheelAngle}deg) scale(${hoverScale})`,
                  transition: `transform ${motion.spinMs}ms ${motion.curve}, background-color 180ms ease, border-color 180ms ease, box-shadow 180ms ease`,
                }}
                aria-label={pod.label}
                className={podClass}
              >
                {/* Live spinner arc on active threads pod */}
                {pod.spinnerArc ? (
                  <svg
                    className="pointer-events-none absolute -inset-1 size-[calc(100%+8px)]"
                    viewBox="0 0 52 52"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle
                      cx="26"
                      cy="26"
                      r="24"
                      stroke="#34D399"
                      strokeWidth="1.6"
                      strokeDasharray="24 128"
                      strokeLinecap="round"
                      style={{
                        transformOrigin: "26px 26px",
                        animation: "omniGlyphOrbit 1.8s linear infinite",
                      }}
                    />
                  </svg>
                ) : null}

                {pod.thumbUrl ? (
                  <img
                    src={pod.thumbUrl}
                    alt=""
                    className={
                      isLocked
                        ? "size-[34px] rounded-full object-cover"
                        : "size-[28px] rounded-full object-cover"
                    }
                  />
                ) : pod.providerLogo ? (
                  <img
                    src={pod.providerLogo}
                    alt=""
                    className={isLocked ? "size-[22px] object-contain" : "size-[19px] object-contain"}
                  />
                ) : pod.projectRef || pod.projectIcon ? (
                  <span className="flex size-6 items-center justify-center overflow-hidden rounded-md bg-white/[0.06] ring-1 ring-white/12">
                    <OmnitrixPodProjectIcon
                      projectRef={pod.projectRef}
                      projectIcon={pod.projectIcon}
                      className={
                        isLocked ? "size-[20px] rounded-[5px]" : "size-[18px] rounded-[4px]"
                      }
                    />
                  </span>
                ) : (
                  <OmnitrixSlotGlyph
                    id={pod.glyphId}
                    size={isLocked ? 21 : 18}
                    selected={isLocked}
                    spinning={spinning}
                  />
                )}

                {/* Branch indicator micro-bar at bottom */}
                {pod.kind === "branch" ? (
                  <span
                    className="pointer-events-none absolute -bottom-0.5 left-1/2 h-1 w-2.5 -translate-x-1/2 rounded-full bg-emerald-400/80"
                    aria-hidden="true"
                  />
                ) : null}

                {/* Hover-peek child count dots orbiting the branch pod */}
                {isPeeking
                  ? Array.from({ length: peekCount }).map((_, dotIdx) => {
                      const dotDeg = (dotIdx / peekCount) * 360 - 90;
                      const dotRad = (dotDeg * Math.PI) / 180;
                      const dx = 26 * Math.cos(dotRad);
                      const dy = 26 * Math.sin(dotRad);
                      return (
                        <span
                          key={dotIdx}
                          style={{
                            transform: `translate(${dx}px, ${dy}px)`,
                          }}
                          className="pointer-events-none absolute size-1.5 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                        />
                      );
                    })
                  : null}

                {/* Numeric / status badge */}
                {pod.badge ? (
                  <span
                    className={
                      pod.accent === "amber"
                        ? "absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full border border-[#070b09] bg-amber-400 px-1 py-0.5 text-[8.5px] font-bold tabular-nums text-black shadow-[0_0_8px_rgba(245,158,11,0.75)]"
                        : pod.accent === "violet"
                          ? "absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full border border-[#070b09] bg-violet-400 px-1 py-0.5 text-[8.5px] font-bold tabular-nums text-black shadow-[0_0_8px_rgba(139,92,246,0.75)]"
                          : "absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full border border-[#070b09] bg-emerald-400 px-1 py-0.5 text-[8.5px] font-bold tabular-nums text-black shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                    }
                  >
                    {pod.badge}
                  </span>
                ) : pod.pulsingDot ? (
                  <span
                    className="absolute -top-1 -right-1 size-2.5 rounded-full border border-[#070b09] bg-emerald-400 shadow-[0_0_9px_rgba(16,185,129,0.9)]"
                    style={{ animation: "omniCoreBreathe 1.4s ease-in-out infinite" }}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
        </div>

        {/* Option A: Curved Bezel Satellites (Pin + Close) hugging upper-right arc */}
        <div
          data-testid="omnitrix-bezel-satellites"
          style={{ right: -26, top: canPinSystemWide ? 44 : 74 }}
          className="absolute z-30 flex flex-col items-end gap-2.5"
        >
          {canPinSystemWide ? (
            <button
              type="button"
              title={pinned ? "Unpin dial from desktop" : "Pin dial over all apps"}
              onClick={onTogglePin}
              style={{
                transition: `transform 200ms ${motion.curve}, border-color 150ms ease, background-color 150ms ease, color 150ms ease, opacity 180ms ease`,
              }}
              className={
                pinned
                  ? "mr-2.5 flex size-[30px] items-center justify-center rounded-full border border-emerald-400/65 bg-[#0b1f16]/96 text-emerald-300 shadow-[0_6px_14px_rgba(0,0,0,0.42)] hover:scale-110 hover:border-emerald-300"
                  : "mr-2.5 flex size-[30px] items-center justify-center rounded-full border border-white/16 bg-[#090e0b]/94 text-white/75 opacity-80 shadow-[0_6px_14px_rgba(0,0,0,0.42)] hover:scale-110 hover:border-emerald-400/55 hover:text-white group-hover/wheel:opacity-100"
              }
              aria-label={pinned ? "Unpin dial from desktop" : "Pin dial over all apps"}
              aria-pressed={pinned}
            >
              <PinIcon className="size-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            title="Close dial (Esc)"
            onClick={onClose}
            style={{
              transition: `transform 200ms ${motion.curve}, border-color 150ms ease, background-color 150ms ease, color 150ms ease, opacity 180ms ease`,
            }}
            className="flex size-[30px] items-center justify-center rounded-full border border-white/16 bg-[#090e0b]/94 text-white/75 opacity-75 shadow-[0_6px_14px_rgba(0,0,0,0.42)] hover:scale-110 hover:border-emerald-400/55 hover:text-white group-hover/wheel:opacity-100"
            aria-label="Close dial"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>

        {/* Option C: Slim Morphing Dynamic Capsule (1-line hint + unified Back + inline controls) */}
        <div
          data-testid="omnitrix-dock"
          style={{
            top: WHEEL_SIZE + 14,
            transition: `border-color 180ms ease, padding 220ms ${motion.curve}, box-shadow 200ms ease`,
          }}
          className={
            overflowOpen
              ? "absolute left-1/2 z-30 flex h-[36px] max-w-[364px] -translate-x-1/2 items-center gap-1.5 rounded-full border border-emerald-400/35 bg-[#070b09]/96 pr-1.5 pl-2 text-[#f2f5f3] shadow-[0_10px_22px_rgba(0,0,0,0.44)]"
              : depth > 0
                ? "absolute left-1/2 z-30 flex h-[36px] max-w-[364px] -translate-x-1/2 items-center gap-2 rounded-full border border-white/14 bg-[#070b09]/96 pr-1.5 pl-1.5 text-[#f2f5f3] shadow-[0_10px_22px_rgba(0,0,0,0.44)]"
                : "absolute left-1/2 z-30 flex h-[36px] max-w-[364px] -translate-x-1/2 items-center gap-2 rounded-full border border-white/14 bg-[#070b09]/96 pr-1.5 pl-3.5 text-[#f2f5f3] shadow-[0_10px_22px_rgba(0,0,0,0.44)]"
          }
        >
          {overflowOpen ? (
            <div
              role="menu"
              data-testid="omnitrix-overflow-menu"
              className="flex items-center gap-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOverflowOpen(false);
                  onDockToEdge();
                }}
                className="h-[24px] rounded-full bg-white/[0.07] px-2.5 text-[11px] font-medium whitespace-nowrap text-white/88 transition hover:bg-white/[0.15] hover:text-white"
              >
                Dock
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOverflowOpen(false);
                  onOpenSettings();
                }}
                className="flex h-[24px] items-center gap-1 rounded-full bg-emerald-500/16 px-2.5 text-[11px] font-medium whitespace-nowrap text-emerald-300 transition hover:bg-emerald-500/26 hover:text-emerald-200"
              >
                <SlidersHorizontalIcon className="size-3" />
                Settings
              </button>
              <button
                type="button"
                role="menuitem"
                title="Hide until relaunch"
                onClick={() => {
                  setOverflowOpen(false);
                  onHideUntilRelaunch();
                }}
                className="h-[24px] rounded-full bg-white/[0.07] px-2.5 text-[11px] font-medium whitespace-nowrap text-white/88 transition hover:bg-white/[0.15] hover:text-white"
              >
                Hide
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOverflowOpen(false);
                  onHideWatch();
                }}
                className="h-[24px] rounded-full bg-rose-500/12 px-2.5 text-[11px] font-medium whitespace-nowrap text-rose-300 transition hover:bg-rose-500/22 hover:text-rose-200"
              >
                Turn off
              </button>
            </div>
          ) : (
            <>
              {depth > 0 ? (
                <button
                  type="button"
                  data-testid="omnitrix-breadcrumb"
                  onClick={onPopRing}
                  title="Return to previous ring (Esc or Backspace)"
                  className="inline-flex h-[24px] shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/16 pr-2.5 pl-1.5 text-[11px] font-semibold whitespace-nowrap text-emerald-300 transition hover:bg-emerald-500/26"
                >
                  <ChevronLeftIcon className="size-3" />
                  <span className="max-w-[78px] truncate">{frame.title}</span>
                </button>
              ) : null}

              {shownPod?.projectRef || shownPod?.projectIcon ? (
                <span className="flex size-[18px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] bg-white/[0.06] ring-1 ring-white/12">
                  <OmnitrixPodProjectIcon
                    projectRef={shownPod.projectRef}
                    projectIcon={shownPod.projectIcon}
                    className="size-3.5 rounded-[3px]"
                  />
                </span>
              ) : shownPod?.providerLogo ? (
                <img
                  src={shownPod.providerLogo}
                  alt=""
                  className="size-4 shrink-0 object-contain"
                />
              ) : null}

              <div
                role="status"
                aria-live="polite"
                className={`min-w-0 truncate text-[11.5px] leading-none ${statusFeedback ? feedbackToneClass : "text-white/74"}`}
              >
                {statusFeedback ? (
                  statusFeedback.text
                ) : depth > 0 && shownPod ? (
                  <>
                    <span className="font-semibold text-white/95">{shownPod.label}</span>
                    {shownPod.description ? (
                      <span className="text-white/58"> · {shownPod.description}</span>
                    ) : null}
                  </>
                ) : shownPod?.getLongPressRing ? (
                  `${shownPod.description} · Hold for more`
                ) : (
                  (shownPod?.description ?? "Hover to preview · click any pod or press 1–9.")
                )}
              </div>
            </>
          )}

          <button
            type="button"
            title={overflowOpen ? "Close dial options" : "More dial options"}
            onClick={(e) => {
              e.stopPropagation();
              setOverflowOpen((prev) => !prev);
            }}
            className={
              overflowOpen
                ? "flex size-[24px] shrink-0 items-center justify-center rounded-full border border-emerald-400/50 bg-emerald-500/20 text-emerald-300 transition hover:bg-emerald-500/30"
                : "flex size-[24px] shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.06] text-white/75 transition hover:bg-white/[0.14] hover:text-white"
            }
            aria-label={overflowOpen ? "Close dial options" : "More dial options"}
            aria-expanded={overflowOpen}
          >
            {overflowOpen ? (
              <XIcon className="size-3" />
            ) : (
              <MoreHorizontalIcon className="size-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
