import type { TesterActivity } from "@t3tools/contracts";
import {
  BugIcon,
  CheckIcon,
  HandIcon,
  MousePointer2Icon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { JuryriggIcon } from "./Juryrigg";

/**
 * A box shaped like the app's own screen, laid over a picture of it that is scaled to fit. What's
 * inside can then be placed in percent and stays on the same spot at any panel size.
 */
export function ScreenOverlay(props: {
  readonly size: { readonly width: number; readonly height: number };
  readonly children: ReactNode;
}) {
  const ratio = props.size.width / props.size.height;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center [container-type:size]">
      <div
        className="relative"
        style={{
          width: `min(100cqw, ${100 * ratio}cqh)`,
          height: `min(100cqh, ${100 / ratio}cqw)`,
        }}
      >
        {props.children}
      </div>
    </div>
  );
}

const DEFAULT_SIZE = { width: 1280, height: 800 } as const;

/**
 * Blue while it works, then green, red or amber for how that turned out. Fixed shades, because
 * the pointer sits on the tested app, whatever T3's own theme is.
 */
const TONES = {
  working: {
    fill: "fill-blue-600",
    pill: "bg-blue-600 text-white",
    ping: "bg-blue-500/50",
  },
  passed: {
    fill: "fill-emerald-700",
    pill: "bg-emerald-700 text-white",
    ping: "bg-emerald-500/50",
  },
  bug: { fill: "fill-juryrigg", pill: "bg-juryrigg text-white", ping: "bg-juryrigg/50" },
  attention: { fill: "fill-amber-400", pill: "bg-amber-400 text-black", ping: "bg-amber-400/60" },
} as const;

/** How a kind of activity is coloured. Working kinds are absent: they show the Juryrigg mark. */
const RESULTS: Partial<
  Record<TesterActivity["kind"], { readonly tone: keyof typeof TONES; readonly icon: LucideIcon }>
> = {
  passed: { tone: "passed", icon: CheckIcon },
  bug: { tone: "bug", icon: BugIcon },
  unsure: { tone: "attention", icon: TriangleAlertIcon },
  help: { tone: "attention", icon: HandIcon },
};

/** How long a result stays up while the agent has already moved on to the next thing. */
const RESULT_HOLD_MS = 1_800;

/**
 * The agent looks and thinks again straight after a result, too fast to read it. The result stays
 * until it has had its time, or until the agent acts.
 */
function useHeldResult(activity: TesterActivity): TesterActivity {
  const [held, setHeld] = useState<TesterActivity | null>(null);
  const isResult = RESULTS[activity.kind] !== undefined;
  // Set while rendering, so the next activity can't replace a result before it was stored.
  if (isResult && held?.at !== activity.at) setHeld(activity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Runs the hold's timer.
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setHeld(null), RESULT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [held]);
  const quiet = activity.kind === "looking" || activity.kind === "thinking";
  return held && quiet ? held : activity;
}

/** Juryrigg's pointer on the live app, with a tag that says what it's doing or how it went. */
export function AgentPointer(props: { readonly activity: TesterActivity }) {
  const activity = useHeldResult(props.activity);
  const { kind, label, at } = activity;
  // A held result is drawn where the pointer is now.
  const { point } = props.activity;
  const size = props.activity.size ?? DEFAULT_SIZE;
  const x = point ? point.x / size.width : 0.5;
  const y = point ? point.y / size.height : 0.5;
  const result = RESULTS[kind];
  const tone = TONES[result?.tone ?? "working"];
  const Icon = result?.icon;
  const acting = kind === "clicking" || kind === "typing" || kind === "pressing";
  const waiting = kind === "looking" || kind === "thinking" || kind === "checking";
  // The tag takes the roomier side of the pointer, and shortens to fit what's there.
  const toLeft = x > 0.5;
  const room = toLeft ? x : 1 - x;
  const pictureWidth = `min(100cqw, ${(100 * size.width) / size.height}cqh)`;
  return (
    <ScreenOverlay size={size}>
      <div
        data-testid="agent-pointer"
        data-kind={kind}
        data-tone={result?.tone ?? "working"}
        className="absolute z-30 transition-[left,top] duration-300 ease-out motion-reduce:transition-none"
        style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      >
        {acting || result ? (
          <span
            key={at}
            className={cn(
              "-top-3 -left-3 absolute size-6 animate-status-ping rounded-full motion-reduce:animate-none",
              tone.ping,
            )}
            // A result rings twice to catch the eye, then rests.
            style={result ? { animationIterationCount: 2 } : undefined}
          />
        ) : null}
        <MousePointer2Icon
          aria-hidden
          className={cn(
            "-top-0.5 -left-0.5 relative size-5 stroke-white drop-shadow-md transition-colors",
            tone.fill,
          )}
          strokeWidth={1.5}
        />
        <span
          style={{ maxWidth: `min(16rem, calc(${pictureWidth} * ${room} - 1rem))` }}
          className={cn(
            "absolute flex w-max items-center gap-1.5 rounded-full py-0.5 ps-1.5 pe-2.5 font-medium text-xs shadow-md ring-1 ring-white/70 transition-colors",
            tone.pill,
            toLeft ? "right-1" : "left-4",
            y > 0.85 ? "bottom-1" : "top-4",
          )}
        >
          {Icon ? (
            <Icon className="size-3.5 shrink-0" strokeWidth={2.5} aria-hidden />
          ) : (
            <JuryriggIcon
              className={cn(
                "size-3.5 shrink-0",
                waiting && "animate-pulse motion-reduce:animate-none",
              )}
              aria-hidden
            />
          )}
          <span className="truncate">{label}</span>
        </span>
      </div>
    </ScreenOverlay>
  );
}
