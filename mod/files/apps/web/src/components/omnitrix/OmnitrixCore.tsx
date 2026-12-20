import { CheckIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  OmnitrixLogoCore,
  OmnitrixSlotGlyph,
  type OmnitrixAlertState,
  type OmnitrixLogoState,
} from "./OmnitrixGlyphs";
import type {
  OmnitrixCoreToast,
  OmnitrixInlinePrompt,
  OmnitrixRingPod,
} from "./omnitrixWheelTypes";

interface OmnitrixCoreProps {
  readonly open: boolean;
  readonly depth: number;
  readonly branchTitle: string;
  readonly activePod: OmnitrixRingPod | undefined;
  /** Pod currently hovered around the ring — previews live in the center core without spinning. */
  readonly previewPod?: OmnitrixRingPod | undefined;
  /** True when macOS detects an external file drag anywhere (soft magnetic beacon on closed orb). */
  readonly dropBeacon?: boolean | undefined;
  /** True while a file drag is actively hovering over the watch. */
  readonly dropOver?: boolean | undefined;
  readonly logoState: OmnitrixLogoState;
  readonly alertState: OmnitrixAlertState;
  readonly minimalMotion?: boolean;
  readonly wheelAngle: number;
  readonly spinning: boolean;
  readonly slamming: boolean;
  readonly hoveredCore: boolean;
  readonly badgeCount: number;
  readonly coreToast: OmnitrixCoreToast | null;
  readonly inlinePrompt: OmnitrixInlinePrompt | null;
  readonly closedHoverHint: string;
  readonly showClosedHintOnRight: boolean;
  readonly showClosedHoverHint?: boolean;
  readonly onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  readonly onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => void;
  readonly onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => void;
  /** pointercancel or lost capture: a system gesture took the pointer; end any drag. */
  readonly onPointerCancel?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  readonly onPopRing: () => void;
  readonly onHoverChange: (hovered: boolean) => void;
  readonly onDismissPrompt: () => void;
}

export function OmnitrixCore({
  open,
  depth,
  branchTitle,
  activePod,
  previewPod,
  dropBeacon = false,
  dropOver = false,
  logoState,
  alertState,
  minimalMotion = false,
  wheelAngle,
  spinning,
  slamming,
  hoveredCore,
  badgeCount,
  coreToast,
  inlinePrompt,
  closedHoverHint,
  showClosedHintOnRight,
  showClosedHoverHint = true,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onClick,
  onPopRing,
  onHoverChange,
  onDismissPrompt,
}: OmnitrixCoreProps) {
  const [argValue, setArgValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inlinePrompt) {
      setArgValue("");
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [inlinePrompt]);

  if (open && inlinePrompt) {
    return (
      <form
        data-testid="omnitrix-inline-prompt"
        onSubmit={(event) => {
          event.preventDefault();
          const submitted = argValue;
          onDismissPrompt();
          void inlinePrompt.onSubmit(submitted);
        }}
        style={{
          width: 132,
          height: 132,
          transform: "translate(-50%, -50%)",
        }}
        className="absolute top-0 left-0 z-30 flex flex-col items-center justify-center gap-1.5 rounded-full border-2 border-emerald-400 bg-[#07110d]/98 px-3 text-center shadow-[0_0_38px_rgba(16,185,129,0.45)]"
      >
        <span className="font-mono text-[10px] font-bold text-emerald-300">
          {inlinePrompt.title}
        </span>
        <input
          ref={inputRef}
          value={argValue}
          onChange={(e) => setArgValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onDismissPrompt();
            }
          }}
          placeholder={inlinePrompt.placeholder}
          aria-label={inlinePrompt.title}
          className="w-full rounded-md border border-emerald-500/45 bg-black/60 px-2 py-1 text-center text-[10px] text-white placeholder:text-white/40 focus:border-emerald-300 focus:outline-none"
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onDismissPrompt}
            className="rounded-md bg-white/10 px-2 py-0.5 text-[9px] text-white/70 hover:bg-white/20"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-md bg-emerald-500 px-2 py-0.5 text-[9px] font-bold text-black hover:bg-emerald-400"
          >
            {inlinePrompt.submitLabel ?? "Run"}
          </button>
        </div>
      </form>
    );
  }

  const displayPod = previewPod ?? activePod;

  return (
    <>
      <button
        type="button"
        data-testid="omnitrix-watch-core"
        data-open={open ? "true" : "false"}
        data-alert-state={alertState}
        title={!open ? closedHoverHint : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onClick={onClick}
        onContextMenu={(event) => {
          if (!open) return;
          event.preventDefault();
          if (depth > 0) onPopRing();
        }}
        onMouseEnter={() => onHoverChange(true)}
        onMouseLeave={() => onHoverChange(false)}
        style={{
          touchAction: "none",
          width: open ? 112 : 56,
          height: open ? 112 : 56,
          transform: slamming
            ? "translate(-50%, -50%) scale(0.955)"
            : !open && dropOver
              ? "translate(-50%, -50%) scale(1.12)"
              : !open && hoveredCore
                ? "translate(-50%, -50%) scale(1.06)"
                : "translate(-50%, -50%) scale(1)",
          transition: minimalMotion
            ? "opacity 120ms ease"
            : "width 280ms cubic-bezier(0.22, 1, 0.36, 1), height 280ms cubic-bezier(0.22, 1, 0.36, 1), transform 170ms cubic-bezier(0.22, 1, 0.36, 1), border-color 220ms ease, box-shadow 220ms ease",
        }}
        aria-label={
          open
            ? `Engage ${displayPod?.label ?? branchTitle ?? "action"}`
            : alertState === "idle"
              ? "Open T3 Omnitrix Command Dial"
              : "Open T3 Omnitrix Command Dial · " + closedHoverHint.split(" · ")[0]
        }
        className={
          open
            ? "absolute top-0 left-0 z-30 flex cursor-pointer items-center justify-center rounded-full border-2 border-emerald-400/75 bg-[radial-gradient(circle_at_38%_30%,#12251c,#070c09_74%)] shadow-[0_0_28px_rgba(16,185,129,0.34),inset_0_1px_2px_rgba(167,243,208,0.35)] hover:border-emerald-300 hover:shadow-[0_0_36px_rgba(16,185,129,0.5)]"
            : dropOver || dropBeacon
              ? "absolute top-0 left-0 z-30 flex cursor-copy items-center justify-center rounded-full border-2 border-emerald-400 bg-[radial-gradient(circle_at_35%_25%,#132b20,#070a08)] shadow-[0_5px_14px_rgba(0,0,0,0.58),0_0_16px_rgba(16,185,129,0.62)]"
              : alertState === "question"
                ? "absolute top-0 left-0 z-30 flex cursor-grab items-center justify-center rounded-full border-2 border-violet-400/85 bg-[radial-gradient(circle_at_35%_25%,#1c1830,#07060d)] shadow-[0_5px_14px_rgba(0,0,0,0.58),0_0_12px_rgba(139,92,246,0.45)] active:cursor-grabbing"
                : alertState === "waiting"
                  ? "absolute top-0 left-0 z-30 flex cursor-grab items-center justify-center rounded-full border-2 border-amber-400/85 bg-[radial-gradient(circle_at_35%_25%,#1d1f18,#070a08)] shadow-[0_5px_14px_rgba(0,0,0,0.58),0_0_12px_rgba(245,158,11,0.42)] active:cursor-grabbing"
                  : alertState === "running"
                    ? "absolute top-0 left-0 z-30 flex cursor-grab items-center justify-center rounded-full border-2 border-emerald-400/85 bg-[radial-gradient(circle_at_35%_25%,#12231b,#070a08)] shadow-[0_5px_14px_rgba(0,0,0,0.58),0_0_12px_rgba(16,185,129,0.44)] active:cursor-grabbing"
                    : "absolute top-0 left-0 z-30 flex cursor-grab items-center justify-center rounded-full border border-white/18 bg-[radial-gradient(circle_at_35%_25%,#171d1a,#060907)] shadow-[0_5px_14px_rgba(0,0,0,0.54),inset_0_1px_1px_rgba(255,255,255,0.2)] hover:border-emerald-400/75 active:cursor-grabbing"
        }
      >
        {/* Clean circular micro-dot on closed orb (replaces the boxy square top icon) */}
        {!open && alertState !== "idle" ? (
          <span
            aria-hidden="true"
            style={
              !minimalMotion &&
              (alertState === "running" || alertState === "waiting" || alertState === "question")
                ? { animation: "omniCoreBreathe 1.5s ease-in-out infinite" }
                : undefined
            }
            className={
              alertState === "waiting"
                ? "pointer-events-none absolute top-0.5 right-0.5 z-10 size-2.5 rounded-full border-2 border-[#070b09] bg-amber-400 shadow-[0_0_7px_rgba(245,158,11,0.85)]"
                : alertState === "question"
                  ? "pointer-events-none absolute top-0.5 right-0.5 z-10 size-2.5 rounded-full border-2 border-[#070b09] bg-violet-400 shadow-[0_0_7px_rgba(167,139,250,0.85)]"
                  : alertState === "running"
                    ? "pointer-events-none absolute top-0.5 right-0.5 z-10 size-2.5 rounded-full border-2 border-[#070b09] bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.9)]"
                    : alertState === "results"
                      ? "pointer-events-none absolute top-0.5 right-0.5 z-10 size-2.5 rounded-full border-2 border-[#070b09] bg-sky-400"
                      : "pointer-events-none absolute top-0.5 right-0.5 z-10 size-2.5 rounded-full border-2 border-[#070b09] bg-white/45"
            }
          />
        ) : null}

        <OmnitrixLogoCore
          logoState={logoState}
          alertState={alertState}
          size={open ? 98 : 46}
          spinAngle={wheelAngle}
          showCorePrism={!open && !coreToast}
          pipCount={open ? 0 : badgeCount}
        />

        {/* Core result toast flash (checkmark or warning X right inside the core) */}
        {coreToast ? (
          <div
            style={{ animation: "omniCoreToast 820ms ease forwards" }}
            className={
              coreToast.kind === "ok"
                ? "pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-full bg-emerald-950/90 text-emerald-300"
                : "pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-full bg-amber-950/90 text-amber-300"
            }
          >
            {coreToast.kind === "ok" ? (
              <CheckIcon className="size-6 stroke-[2.5]" />
            ) : (
              <XIcon className="size-6 stroke-[2.5]" />
            )}
            <span className="max-w-[82px] truncate text-[9.5px] font-bold tracking-wide uppercase">
              {coreToast.label}
            </span>
          </div>
        ) : (
          /* Open core overlay: always shows active or hovered pod to engage cleanly at every depth */
          <div
            style={{
              opacity: open ? 1 : 0,
              transform: open ? "scale(1)" : "scale(0.65)",
              transition: "opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center"
          >
            {displayPod ? (
              <>
                {displayPod.thumbUrl ? (
                  <img
                    src={displayPod.thumbUrl}
                    alt=""
                    className="size-7 rounded-lg border border-white/20 object-cover shadow-sm"
                  />
                ) : displayPod.providerLogo ? (
                  <img
                    src={displayPod.providerLogo}
                    alt=""
                    className="size-6 object-contain"
                  />
                ) : (
                  <OmnitrixSlotGlyph
                    id={displayPod.glyphId}
                    size={24}
                    selected
                    spinning={spinning}
                  />
                )}
                <span className="max-w-[82px] truncate text-[10px] font-semibold tracking-tight text-white">
                  {displayPod.label}
                </span>
                <span className="text-[8.5px] font-bold tracking-wider text-emerald-300/90 uppercase">
                  {displayPod.engageCue ?? (displayPod.kind === "branch" ? "OPEN ›" : "ENGAGE")}
                </span>
              </>
            ) : null}
          </div>
        )}
      </button>

      {/* Collapsed hover hint */}
      {!open && hoveredCore && showClosedHoverHint ? (
        <div
          style={showClosedHintOnRight ? { left: 38 } : { right: 38 }}
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full border border-white/14 bg-[#070b09]/95 px-3 py-1 text-[11px] font-medium whitespace-nowrap text-white/90 shadow-2xl backdrop-blur-xl"
        >
          {closedHoverHint}
        </div>
      ) : null}
    </>
  );
}
