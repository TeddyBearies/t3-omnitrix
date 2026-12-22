import { useGT } from "gt-react";
import {
  AppWindowIcon,
  BrainIcon,
  CheckIcon,
  type LucideIcon,
  ScaleIcon,
  TargetIcon,
  UserSearchIcon,
} from "lucide-react";

import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { JuryriggMask } from "../Juryrigg";
import type { SetupStepId } from "./setupFlow.logic";

/** `needs` waits for the person, `suggested` holds an answer they haven't looked at. */
export type DialStatus = "done" | "suggested" | "needs" | "looking" | "unused";

export interface DialChoice {
  readonly id: SetupStepId;
  readonly name: string;
  readonly answer: string;
  readonly status: DialStatus;
}

const ICONS: Readonly<Record<SetupStepId, LucideIcon>> = {
  app: AppWindowIcon,
  goal: TargetIcon,
  tester: UserSearchIcon,
  ai: BrainIcon,
  rules: ScaleIcon,
};

/**
 * Where each question sits, in degrees clockwise from the right, and how much of the ring is its
 * own. Three share the left half and two the right.
 */
const PLACES: Readonly<Record<SetupStepId, { readonly angle: number; readonly share: number }>> = {
  app: { angle: 240, share: 60 },
  goal: { angle: 180, share: 60 },
  tester: { angle: 120, share: 60 },
  ai: { angle: -45, share: 90 },
  rules: { angle: 45, share: 90 },
};
/** Degrees left open between two parts of the ring. */
const GAP = 10;
const RADIUS = 68;
const NODE = 32;
const BOX = 156;

const RING: Readonly<Record<DialStatus, string>> = {
  done: "stroke-success",
  suggested: "stroke-border",
  needs: "stroke-primary",
  looking: "stroke-border",
  unused: "stroke-border opacity-50",
};

function place(angle: number) {
  const radians = (angle * Math.PI) / 180;
  return { x: Math.round(Math.cos(radians) * RADIUS), y: Math.round(Math.sin(radians) * RADIUS) };
}

/**
 * The setup as the Omnitrix's dial: every question sits on the ring with its answer beside it,
 * and any of them can be opened in any order. The ring lights up as answers are settled.
 */
export function SetupDial(props: {
  readonly choices: ReadonlyArray<DialChoice>;
  readonly open: SetupStepId | null;
  /** Something is being checked, which turns the inner ring. */
  readonly working: boolean;
  readonly disabled: boolean;
  readonly onOpen: (step: SetupStepId) => void;
}) {
  const gt = useGT();
  const { choices, open, working } = props;
  const armed = choices.every(({ status }) => status === "done" || status === "unused");
  const statusText = (status: DialStatus) => {
    switch (status) {
      case "done":
        return gt("ready");
      case "suggested":
        return gt("suggested");
      case "needs":
        return gt("needs your answer");
      case "looking":
        return gt("looking");
      case "unused":
        return gt("not needed");
    }
  };

  return (
    <nav aria-label={gt("Test setup")} className="relative h-44">
      <svg
        aria-hidden
        data-armed={armed || undefined}
        viewBox={`${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}`}
        fill="none"
        className="-translate-1/2 absolute top-1/2 left-1/2"
        style={{ width: BOX, height: BOX }}
      >
        {choices.map(({ id, status }) => {
          const { angle, share } = PLACES[id];
          return (
            <circle
              key={id}
              r={RADIUS}
              pathLength={360}
              strokeWidth={3}
              strokeLinecap="round"
              strokeDasharray={`${share - GAP} ${360 - share + GAP}`}
              transform={`rotate(${angle - (share - GAP) / 2})`}
              className={cn(
                "transition-[stroke] duration-300 motion-reduce:transition-none",
                open === id && status !== "done" ? "stroke-primary" : RING[status],
              )}
            />
          );
        })}
        <g
          style={{ animationDuration: "2.4s" }}
          className={cn(working && "animate-spin motion-reduce:animate-none")}
        >
          <circle
            r={47}
            pathLength={360}
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray={working ? "80 40" : "112 8"}
            className={cn(
              "transition-[stroke] duration-300 motion-reduce:transition-none",
              working || armed ? "stroke-success" : "stroke-border",
            )}
          />
        </g>
        <JuryriggMask x={-34} y={-34} width={68} height={68} />
      </svg>
      <ul>
        {choices.map(({ id, name, answer, status }) => {
          const Icon = ICONS[id];
          const { x, y } = place(PLACES[id].angle);
          const onLeft = x < 0;
          const inner = Math.abs(x) - NODE / 2;
          const isOpen = open === id;
          const isAnswered = status === "done" || status === "suggested";
          return (
            <li key={id}>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-current={isOpen ? "step" : undefined}
                      aria-label={
                        isAnswered
                          ? gt("{name}: {answer}, {status}", {
                              name,
                              answer,
                              status: statusText(status),
                            })
                          : gt("{name}: {status}", { name, status: statusText(status) })
                      }
                      disabled={props.disabled || status === "unused"}
                      onClick={() => props.onOpen(id)}
                      className={cn(
                        "group -translate-y-1/2 absolute flex min-h-9 items-center gap-2.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default",
                        onLeft ? "flex-row-reverse ps-2 text-right" : "pe-2 text-left",
                      )}
                      style={{
                        [onLeft ? "right" : "left"]: `calc(50% + ${inner}px)`,
                        top: `calc(50% + ${y}px)`,
                        maxWidth: `calc(50% - ${inner}px)`,
                      }}
                    />
                  }
                >
                  <span
                    className={cn(
                      "relative flex shrink-0 items-center justify-center rounded-full border-2 bg-background transition-colors",
                      status === "done" && "border-success text-success-foreground",
                      status === "suggested" && "border-border text-muted-foreground",
                      status === "looking" && "border-border text-muted-foreground",
                      status === "unused" && "border-border border-dashed text-muted-foreground/64",
                      status === "needs" && "border-primary text-foreground",
                      isOpen && "border-primary bg-primary text-primary-foreground",
                      !isOpen && status !== "unused" && "group-hover:border-foreground/40",
                    )}
                    style={{ width: NODE, height: NODE }}
                  >
                    {status === "needs" && !isOpen ? (
                      <span className="absolute inset-0 animate-status-ping rounded-full bg-primary/40 motion-reduce:hidden" />
                    ) : null}
                    {status === "looking" ? <Spinner size="md" /> : <Icon className="size-4" />}
                    {status === "done" ? (
                      <span className="-right-1 -bottom-1 absolute flex size-3.5 items-center justify-center rounded-full bg-background">
                        <CheckIcon className="size-3 text-success" strokeWidth={3.5} />
                      </span>
                    ) : null}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block truncate font-medium text-sm leading-tight",
                        status === "unused" ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {name}
                    </span>
                    <span
                      className={cn(
                        "line-clamp-2 text-balance text-xs leading-tight",
                        status === "needs" ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {status === "needs"
                        ? gt("Needs you")
                        : status === "looking"
                          ? gt("Looking…")
                          : status === "unused"
                            ? gt("Not needed")
                            : answer}
                    </span>
                  </span>
                </TooltipTrigger>
                {isAnswered ? <TooltipPopup side="bottom">{answer}</TooltipPopup> : null}
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
