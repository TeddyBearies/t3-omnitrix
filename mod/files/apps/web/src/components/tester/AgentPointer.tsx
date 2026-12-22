import type { TesterActivity } from "@t3tools/contracts";
import { MousePointer2Icon } from "lucide-react";
import type { ReactNode } from "react";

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

/** Juryrigg's pointer on the live app, with a tag that says what it's doing or thinking about. */
export function AgentPointer(props: { readonly activity: TesterActivity }) {
  const { kind, label, point, at } = props.activity;
  const size = props.activity.size ?? DEFAULT_SIZE;
  const x = point ? point.x / size.width : 0.5;
  const y = point ? point.y / size.height : 0.5;
  const acting = kind === "clicking" || kind === "typing" || kind === "pressing";
  const waiting = kind === "looking" || kind === "thinking" || kind === "checking";
  return (
    <ScreenOverlay size={size}>
      <div
        data-testid="agent-pointer"
        data-kind={kind}
        className="absolute z-30 transition-[left,top] duration-300 ease-out motion-reduce:transition-none"
        style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      >
        {acting ? (
          <span
            key={at}
            className="-top-3 -left-3 absolute size-6 animate-status-ping rounded-full bg-juryrigg/50 motion-reduce:animate-none"
          />
        ) : null}
        <MousePointer2Icon
          aria-hidden
          className="-top-0.5 -left-0.5 relative size-5 fill-juryrigg stroke-white drop-shadow-md"
          strokeWidth={1.5}
        />
        {/* Near an edge the tag moves to the pointer's other side, so it never leaves the picture. */}
        <span
          className={cn(
            "absolute flex w-max max-w-56 items-center gap-1.5 rounded-full bg-juryrigg py-0.5 ps-1.5 pe-2.5 font-medium text-white text-xs shadow-md",
            x > 0.6 ? "right-1" : "left-4",
            y > 0.85 ? "bottom-1" : "top-4",
          )}
        >
          <JuryriggIcon
            className={cn(
              "size-3.5 shrink-0",
              waiting && "animate-pulse motion-reduce:animate-none",
            )}
            aria-hidden
          />
          <span className="truncate">{label}</span>
        </span>
      </div>
    </ScreenOverlay>
  );
}
