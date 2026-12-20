import { useState } from "react";

import { cn } from "~/lib/utils";
import { OmnitrixLogoCore, type OmnitrixAlertState } from "../../omnitrix/OmnitrixGlyphs";
import { getEffectiveMotionStyle } from "../../omnitrix/omnitrixDialPreferences";
import type { OmnitrixFeatureState } from "./omnitrixFeatures";

const ALERT_STATES: ReadonlyArray<{ readonly id: OmnitrixAlertState; readonly label: string }> = [
  { id: "idle", label: "Idle" },
  { id: "running", label: "Running" },
  { id: "waiting", label: "Approval" },
  { id: "question", label: "Question" },
  { id: "results", label: "New results" },
  { id: "stale", label: "Offline" },
];

function PreviewFrame({
  label,
  controls,
  children,
}: {
  readonly label: string;
  readonly controls: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  return (
    <figure className="overflow-hidden rounded-xl border border-border/70 bg-gradient-to-b from-[#0b120e] to-[#050806]">
      <div className="flex min-h-36 items-center justify-center px-4 pt-4 pb-3">{children}</div>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 px-3 py-2">
        <span className="text-[11px] text-white/60">{label}</span>
        <div className="flex flex-wrap items-center gap-1">{controls}</div>
      </figcaption>
    </figure>
  );
}

function PreviewChip({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-md border px-2 py-0.5 text-[10px]",
        active
          ? "border-emerald-500/50 bg-emerald-500/20 font-semibold text-emerald-300"
          : "border-white/10 bg-white/5 text-white/60 hover:bg-white/10",
      )}
    >
      {children}
    </button>
  );
}

/** A live preview of the watch: size, opacity and the ring colour for each agent state. */
export function OmnitrixWatchPreview({ state }: { readonly state: OmnitrixFeatureState }) {
  const [alert, setAlert] = useState<OmnitrixAlertState>("running");
  const enabled = state.config.modules.flyingWatch.enabled;
  const size = Math.round(64 * state.dial.dialSize);
  return (
    <PreviewFrame
      label={enabled ? "Preview: ring colour shows what agents are doing" : "The watch is off"}
      controls={ALERT_STATES.map((entry) => (
        <PreviewChip key={entry.id} active={alert === entry.id} onClick={() => setAlert(entry.id)}>
          {entry.label}
        </PreviewChip>
      ))}
    >
      <div
        className={cn("transition-opacity", !enabled && "grayscale")}
        style={{ opacity: enabled ? state.dial.dialOpacity : 0.35 }}
      >
        <OmnitrixLogoCore
          logoState={alert === "idle" ? "idle" : "active"}
          alertState={alert}
          size={size}
          pipCount={alert === "waiting" || alert === "question" ? 1 : 0}
        />
      </div>
    </PreviewFrame>
  );
}

type NotchPreviewMode = "compact" | "peek" | "drawer";

/** A live preview of the notch in its three sizes, using the current motion style and tabs. */
export function OmnitrixNotchPreview({
  state,
  notchDetected,
}: {
  readonly state: OmnitrixFeatureState;
  readonly notchDetected: boolean | null;
}) {
  const [mode, setMode] = useState<NotchPreviewMode>("peek");
  const enabled = state.config.modules.notchHud.enabled;
  const motion = getEffectiveMotionStyle(state.dial);
  const transition =
    motion === "minimal"
      ? "transition-all duration-150 ease-out"
      : motion === "snappy"
        ? "transition-all duration-200 ease-out"
        : "transition-all duration-500 [transition-timing-function:cubic-bezier(0.22,1.15,0.36,1)]";
  const tabs = [
    "Threads",
    ...(state.notch.showUsage ? ["Usage"] : []),
    ...(state.notch.showPrs ? ["PRs"] : []),
    ...(state.dial.notchClipboard && state.notch.showClips ? ["Clips"] : []),
  ];
  const label = !enabled
    ? "The notch is off"
    : notchDetected === false
      ? state.notch.pillOnNonNotch
        ? "Preview: shown as a pill (no notch on this Mac)"
        : "Hidden on this Mac (no notch). Turn on the pill to use it"
      : `Preview (${motion} motion)`;

  return (
    <PreviewFrame
      label={label}
      controls={(["compact", "peek", "drawer"] as const).map((entry) => (
        <PreviewChip key={entry} active={mode === entry} onClick={() => setMode(entry)}>
          {entry === "compact" ? "Closed" : entry === "peek" ? "Peek" : "Open"}
        </PreviewChip>
      ))}
    >
      <div className={cn("w-full self-start", !enabled && "opacity-35 grayscale")}>
        <div className="-mt-4 flex justify-center">
          <div
            className={cn(
              transition,
              "rounded-b-2xl border-x border-b bg-black text-white",
              mode === "drawer"
                ? "w-full max-w-[380px] border-emerald-500/30 px-3 pb-3 shadow-2xl"
                : mode === "peek"
                  ? "w-[300px] border-emerald-500/25 px-3 pb-2.5 shadow-xl"
                  : "w-[200px] border-white/10 px-2.5 pb-1.5",
            )}
          >
            <div className="flex h-7 items-center justify-between">
              <span className="size-2 rounded-full bg-emerald-400" />
              <span className="h-3.5 w-20 rounded-full bg-[#111]" />
              <span className="size-2 rounded-full bg-amber-400" />
            </div>
            {mode === "peek" ? (
              <div className="mt-1 flex items-center gap-2 border-t border-white/10 pt-2 text-[10px]">
                <span className="size-5 shrink-0 rounded-md border border-sky-400/50 bg-sky-500/20" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-white/90">
                    Finished: Fix login flow
                  </div>
                  <div className="truncate text-[9px] text-white/50">2m ago · 4 files changed</div>
                </div>
                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[9px] font-semibold text-emerald-300">
                  Open
                </span>
              </div>
            ) : null}
            {mode === "drawer" ? (
              <div className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
                <div className="flex gap-1">
                  {tabs.map((tab, index) => (
                    <span
                      key={tab}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[9px]",
                        index === 0 ? "bg-white/15 text-white" : "text-white/50",
                      )}
                    >
                      {tab}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-2 py-1.5 text-[10px]">
                  <span className="size-5 shrink-0 rounded-md border border-violet-400/50 bg-violet-500/20" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-white/95">Run the build command?</div>
                    <div className="truncate text-[9px] text-amber-300/80">Needs approval</div>
                  </div>
                  <span className="rounded-md bg-emerald-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                    Allow
                  </span>
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2 py-1.5 text-[10px]">
                  <span className="size-5 shrink-0 rounded-md border border-sky-400/50 bg-sky-500/20" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-white/90">
                      Polish the settings page
                    </div>
                    <div className="truncate text-[9px] text-white/45">
                      Editing SettingsPanel.tsx
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </PreviewFrame>
  );
}
