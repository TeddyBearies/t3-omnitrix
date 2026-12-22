import { useGT } from "gt-react";
import {
  CheckIcon,
  createLucideIcon,
  type LucideIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

const SOLID = { fill: "currentColor", stroke: "none" } as const;

/** Juryrigg's mask, in one colour, drawn on T3's icon grid so it fits anywhere its icons do. */
export const JuryriggIcon: LucideIcon = createLucideIcon("juryrigg", [
  [
    "path",
    {
      // The eyes are cut out of the mask.
      d: "M0 3.55 5.7 9.27 5.01 10.69 12.01 7.61 18.95 10.66 18.3 9.29 24 3.55 21.13 11.41 23.35 10.26 19.2 15.27 19.29 12.91 17 16.82 12.01 20.45 9.54 17.96 4.2 19.87 7.07 16.66 6.76 16.75 4.38 13 4.38 15.2 0.72 10.22 2.56 11.23ZM5.43 11.63 11.09 14.1 7.57 14.73ZM18.32 11.63 12.55 14.17 16.07 14.86Z",
      fillRule: "evenodd",
      ...SOLID,
      key: "mask",
    },
  ],
  [
    "path",
    {
      d: "M5.9 6.42C6.98 5.7 8.4 5.19 9.95 5.12L10.98 5.12Q11.49 5.12 11.38 5.55L10.96 7.18Q10.89 7.34 10.62 7.41L7.32 8.35Q7.03 8.44 6.85 8.17L5.88 6.65Q5.81 6.51 5.9 6.42ZM12.73 5.21C14.14 4.96 15.87 5.28 17.22 5.9Q17.74 6.13 18.07 6.4Q18.28 6.51 18.07 6.8L17.15 8.15Q16.97 8.46 16.66 8.35L13.36 7.36Q13.16 7.32 13.09 7.14L12.62 5.57Q12.53 5.3 12.73 5.21Z",
      ...SOLID,
      key: "goggles",
    },
  ],
]);

/** Juryrigg's own colours, from its logo. */
const MASK_RED = "#DF0231";
const MASK_SHADE = "#C0022B";
const LENS_GREEN = "#95F400";

function MaskArt() {
  return (
    <>
      <path
        d="M8.5 13.08 15.87 20.48 14.97 22.3 24.01 18.33 32.98 22.27 32.13 20.51 39.5 13.08 35.79 23.23 38.66 21.75 33.29 28.22 33.41 25.17 30.45 30.22 24.01 34.92 20.82 31.7 13.92 34.16 17.63 30.02 17.23 30.13 14.15 25.29 14.15 28.13 9.43 21.69 11.81 23Z"
        fill={MASK_RED}
      />
      <path d="M22.94 27.26 13.92 34.16 14.39 33.7Z" fill={MASK_SHADE} />
      <path
        d="M16.13 16.79C17.52 15.87 19.35 15.2 21.35 15.11L22.68 15.11Q23.35 15.11 23.2 15.66L22.65 17.78Q22.56 17.98 22.22 18.07L17.95 19.29Q17.58 19.4 17.34 19.06L16.1 17.08Q16.01 16.91 16.13 16.79ZM24.94 15.23C26.77 14.91 29 15.31 30.74 16.13Q31.41 16.42 31.84 16.76Q32.11 16.91 31.84 17.29L30.66 19.03Q30.42 19.43 30.02 19.29L25.75 18.01Q25.49 17.95 25.41 17.72L24.8 15.69Q24.68 15.34 24.94 15.23ZM15.52 23.52 22.83 26.71 18.27 27.52ZM32.16 23.52 24.71 26.8 29.26 27.7Z"
        fill={LENS_GREEN}
      />
    </>
  );
}

/** The mask by itself, to place inside another drawing. */
export function JuryriggMask(props: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}) {
  // Cropped to the mask, which leaves out the room its ring needs.
  return (
    <svg {...props} viewBox="8 9 32 32">
      <MaskArt />
    </svg>
  );
}

export type JuryriggState = "setup" | "running" | "attention" | "bad" | "good";

const TONES: Readonly<Record<JuryriggState, string>> = {
  setup: "text-success",
  running: "text-success",
  attention: "text-warning",
  bad: "text-destructive",
  good: "text-success",
};
const BADGES: Readonly<Partial<Record<JuryriggState, LucideIcon>>> = {
  attention: TriangleAlertIcon,
  bad: XIcon,
  good: CheckIcon,
};
/** Degrees left open between two parts of the ring. */
const GAP = 34;

/**
 * Juryrigg's mask inside the Omnitrix's open ring. The ring carries the state: one part per
 * setup question, turning while a test runs, and coloured by how it ended.
 */
export function JuryriggDial(props: {
  readonly state: JuryriggState;
  readonly progress?: { readonly done: number; readonly total: number } | undefined;
  readonly className?: string | undefined;
}) {
  const { state, progress } = props;
  const parts = progress?.total ?? 2;
  const gap = (GAP / 360) * parts;
  const Badge = BADGES[state];
  return (
    <span
      aria-hidden
      data-state={state}
      className={cn("relative inline-flex size-12 shrink-0", TONES[state], props.className)}
    >
      <svg viewBox="0 0 48 48" fill="none" className="size-full">
        <g
          style={{ animationDuration: "6s" }}
          className={cn(
            "origin-center",
            state === "running" && "animate-spin motion-reduce:animate-none",
          )}
        >
          {Array.from({ length: parts }, (_, index) => (
            <circle
              key={index}
              cx="24"
              cy="24"
              r="21.5"
              pathLength={parts}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={`${1 - gap} ${parts}`}
              strokeDashoffset={-(index + gap / 2)}
              // The badge sits in the ring's lower right gap.
              transform={`rotate(${Badge ? -45 : -90} 24 24)`}
              className={cn(
                "transition-[stroke] duration-200 motion-reduce:transition-none",
                !progress || index < progress.done ? "stroke-current" : "stroke-border",
              )}
            />
          ))}
        </g>
        <MaskArt />
      </svg>
      {Badge ? (
        <span className="absolute -right-[4%] -bottom-[4%] flex size-[40%] items-center justify-center rounded-full bg-background">
          <Badge className="size-[82%]" strokeWidth={3} />
        </span>
      ) : null}
    </span>
  );
}

/** The dial beside what it's saying: every Juryrigg screen opens with this. */
export function JuryriggHeader(props: {
  readonly state: JuryriggState;
  readonly progress?: { readonly done: number; readonly total: number } | undefined;
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <header className="flex items-center gap-3.5">
      <JuryriggDial state={props.state} progress={props.progress} />
      <div className="min-w-0 text-muted-foreground text-sm" role="status">
        <h3 className="font-semibold text-foreground text-lg leading-snug">{props.title}</h3>
        {props.children}
      </div>
    </header>
  );
}

/** Who this is, said plainly, for people who don't know the name. */
export function JuryriggIntro() {
  const gt = useGT();
  return (
    <p className="pb-1 text-center text-muted-foreground text-sm">
      <span className="font-semibold text-foreground">{gt("Juryrigg")}</span>{" "}
      {gt("is your app tester. It finds what breaks, then helps get it fixed.")}
    </p>
  );
}
