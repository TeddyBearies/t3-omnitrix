import { useCallback, useEffect, useRef, useState } from "react";

import type { OmnitrixWheelActionDef, OmnitrixWheelActionId } from "./omnitrixWheelLoadout";
import { resolveSmartDefaultSlotIndex } from "./omnitrixWheelLoadout";
import type {
  OmnitrixCoreToast,
  OmnitrixInlinePrompt,
  OmnitrixRingFrame,
  OmnitrixRingPod,
  OmnitrixStatusTone,
} from "./omnitrixWheelTypes";
import { isOpeningClick } from "./omnitrixWatchGeometry";
import { useTransientState } from "./useTransientState";

export const MAX_BRANCH_DEPTH = 2;

export function useOmnitrixDialState(input: {
  readonly rootSlotDefs: ReadonlyArray<OmnitrixWheelActionDef>;
  readonly rootPods: ReadonlyArray<OmnitrixRingPod>;
  readonly waitingCount: number;
  readonly activeThreadRunning: boolean;
  readonly hasPendingApproval: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [branchStack, setBranchStack] = useState<ReadonlyArray<OmnitrixRingFrame>>([]);
  const [rotationSteps, setRotationSteps] = useState(0);
  const [inlinePrompt, setInlinePrompt] = useState<OmnitrixInlinePrompt | null>(null);
  const [swapAnim, setSwapAnim] = useState<"none" | "enter" | "back">("none");

  const spinningState = useTransientState(false);
  const slammingState = useTransientState(false);
  const statusState = useTransientState<{
    readonly text: string;
    readonly tone: OmnitrixStatusTone;
  } | null>(null);
  const coreToastState = useTransientState<OmnitrixCoreToast | null>(null);

  const lastEngagedIdRef = useRef<OmnitrixWheelActionId | null>(null);
  /** When the dial last opened (or a flick engaged): the click that follows must be ignored. */
  const suppressClickFromRef = useRef(0);

  const rootFrame: OmnitrixRingFrame = {
    id: "root",
    title: "Omnitrix",
    pods: input.rootPods,
  };

  const currentFrame = branchStack.at(-1) ?? rootFrame;
  const depth = branchStack.length;
  const pods = currentFrame.pods;
  const slotCount = Math.max(1, pods.length);
  const stepDeg = 360 / slotCount;
  const activeIndex = ((rotationSteps % slotCount) + slotCount) % slotCount;
  const activePod = pods[activeIndex] ?? pods[0];
  const wheelAngle = -rotationSteps * stepDeg;

  const markSpinning = useCallback(() => {
    spinningState.trigger(true, 340);
    statusState.clear();
  }, [spinningState, statusState]);

  const spinBy = useCallback(
    (delta: number) => {
      markSpinning();
      setRotationSteps((prev) => prev + delta);
    },
    [markSpinning],
  );

  const rotateToIndex = useCallback(
    (targetIdx: number) => {
      setRotationSteps((prev) => {
        const currentIdx = ((prev % slotCount) + slotCount) % slotCount;
        let diff = targetIdx - currentIdx;
        if (diff > slotCount / 2) diff -= slotCount;
        if (diff < -slotCount / 2) diff += slotCount;
        if (diff === 0) return prev;
        markSpinning();
        return prev + diff;
      });
    },
    [markSpinning, slotCount],
  );

  const triggerSlam = useCallback(() => {
    slammingState.trigger(true, 140);
  }, [slammingState]);

  const showStatus = useCallback(
    (text: string, tone: OmnitrixStatusTone = "info") => {
      statusState.trigger({ text, tone }, 1650);
    },
    [statusState],
  );

  const flashCoreToast = useCallback(
    (kind: "ok" | "warn", label: string) => {
      coreToastState.trigger({ kind, label }, 820);
    },
    [coreToastState],
  );

  const pushRing = useCallback((frame: OmnitrixRingFrame) => {
    setInlinePrompt(null);
    setBranchStack((prev) => {
      const next =
        prev.length >= MAX_BRANCH_DEPTH
          ? [...prev.slice(0, MAX_BRANCH_DEPTH - 1), frame]
          : [...prev, frame];
      return next;
    });
    setRotationSteps(frame.defaultIndex ?? 0);
    setSwapAnim("enter");
  }, []);

  const popRing = useCallback(() => {
    setInlinePrompt(null);
    setBranchStack((prev) => {
      if (prev.length === 0) return prev;
      return prev.slice(0, -1);
    });
    setRotationSteps(0);
    setSwapAnim("back");
  }, []);

  const openDial = useCallback(() => {
    const smartIdx = resolveSmartDefaultSlotIndex(input.rootSlotDefs, {
      waitingCount: input.waitingCount,
      activeThreadRunning: input.activeThreadRunning,
      hasPendingApproval: input.hasPendingApproval,
      lastSelectedId: lastEngagedIdRef.current,
    });
    setBranchStack([]);
    setInlinePrompt(null);
    setRotationSteps(smartIdx);
    setSwapAnim("none");
    suppressClickFromRef.current = performance.now();
    setOpen(true);
  }, [input.rootSlotDefs, input.waitingCount, input.activeThreadRunning, input.hasPendingApproval]);

  const closeDial = useCallback(() => {
    setOpen(false);
    setBranchStack([]);
    setInlinePrompt(null);
    setSwapAnim("none");
  }, []);

  /** Arms the guard so the click event that follows the current pointerup is ignored. */
  const suppressNextClick = useCallback(() => {
    suppressClickFromRef.current = performance.now();
  }, []);

  /** True (once) when this click is the tail of the press that opened the dial or flicked a pod. */
  const consumeOpeningClick = useCallback((): boolean => {
    const guarded = isOpeningClick(suppressClickFromRef.current, performance.now());
    suppressClickFromRef.current = 0;
    return guarded;
  }, []);

  const engagePod = useCallback(
    async (pod: OmnitrixRingPod | undefined) => {
      if (!pod) return;
      triggerSlam();
      await pod.onEngage();
    },
    [triggerSlam],
  );

  // Keep `swapAnim` stable for the lifetime of the current frame so CSS never swaps animation
  // names mid-flight (which previously restarted `omniDialBloom` from opacity 0 as a double-flash).

  return {
    open,
    depth,
    currentFrame,
    pods,
    slotCount,
    stepDeg,
    activeIndex,
    activePod,
    wheelAngle,
    spinning: spinningState.value,
    slamming: slammingState.value,
    statusFeedback: statusState.value,
    coreToast: coreToastState.value,
    inlinePrompt,
    swapAnim,
    suppressNextClick,
    consumeOpeningClick,
    lastEngagedIdRef,
    setInlinePrompt,
    openDial,
    closeDial,
    pushRing,
    popRing,
    spinBy,
    rotateToIndex,
    engagePod,
    showStatus,
    flashCoreToast,
  };
}
