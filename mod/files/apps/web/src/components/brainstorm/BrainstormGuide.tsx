import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  FileTextIcon,
  HammerIcon,
  LayoutDashboardIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { MagicPathState } from "./useMagicPath";

export type GuideStep = "connect" | "design" | "build";

/** Something to try when you have no idea where to start. */
function useStarters() {
  const gt = useGT();
  return [
    {
      id: "page",
      label: gt("A landing page"),
      prompt: gt("Design a landing page for this project, using its own visual style."),
    },
    {
      id: "screen",
      label: gt("The main screen"),
      prompt: gt("Design the main screen of this app, using its own visual style."),
    },
    {
      id: "motion",
      label: gt("Something that moves"),
      prompt: gt("Design a small character that bounces when you click it, and show the states."),
    },
  ];
}

function Tick({ done, number }: { readonly done: boolean; readonly number?: number }) {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={done ? gt("Done") : gt("Not done yet")}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full border text-2xs",
        done
          ? "border-success/60 bg-success/15 text-success"
          : "border-border text-muted-foreground",
      )}
    >
      {done ? <CheckIcon aria-hidden className="size-3" /> : (number ?? null)}
    </span>
  );
}

function Step({
  number,
  icon: Icon,
  title,
  summary,
  done,
  open,
  onToggle,
  children,
}: {
  readonly number: number;
  readonly icon: LucideIcon;
  readonly title: string;
  readonly summary: string;
  readonly done: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li className={cn("rounded-xl border bg-card", open ? "border-warning/50" : "border-border")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 rounded-xl p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Tick done={done} number={number} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <Icon aria-hidden className="size-3.5 text-warning" />
            {title}
          </span>
          <span className="block text-2xs text-muted-foreground">{summary}</span>
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? <div className="space-y-2.5 px-3 pb-3 text-xs">{children}</div> : null}
    </li>
  );
}

/** The pulse that marks the one thing worth doing next. */
function Next({ on, children }: { readonly on: boolean; readonly children: ReactNode }) {
  return <span className={cn("inline-flex rounded-lg", on && "tester-next-glow")}>{children}</span>;
}

/**
 * A first look at Brainstorm: how to connect it and what it is for. Every step can be opened in
 * any order and none of them unlocks anything, so closing it costs nothing.
 */
export function BrainstormGuide({
  magic,
  desktop,
  pageOpen,
  connected: projectConnected,
  designed,
  built,
  onConnectProject,
  onOpenBrief,
  onTry,
  onBringIn,
  onClose,
}: {
  readonly magic: {
    readonly state: MagicPathState;
    readonly busy: boolean;
    readonly signIn: () => Promise<void>;
  };
  /** MagicPath shows inside the pop-up, rather than in a browser tab. */
  readonly desktop: boolean;
  /** The MagicPath board on screen has a project open. */
  readonly pageOpen: boolean;
  /** This project is connected to a MagicPath project. */
  readonly connected: boolean;
  readonly designed: boolean;
  readonly built: boolean;
  readonly onConnectProject: () => void;
  readonly onOpenBrief: () => void;
  /** Puts words in the message box for the person to change and send. */
  readonly onTry: (text: string) => void;
  readonly onBringIn: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const starters = useStarters();
  const signedIn = magic.state === "connected";
  const done: Record<GuideStep, boolean> = {
    connect: signedIn && projectConnected,
    design: designed,
    build: built,
  };
  const next = (["connect", "design", "build"] as const).find((step) => !done[step]) ?? null;
  // `undefined` follows the next step; `null` is everything folded away.
  const [chosen, setChosen] = useState<GuideStep | null | undefined>(undefined);
  const open = chosen === undefined ? next : chosen;
  const toggle = (step: GuideStep) => setChosen(open === step ? null : step);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-brainstorm-guide>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          <T>How Brainstorm works</T>
        </h2>
        <Button size="icon-xs" variant="ghost" aria-label={gt("Close the guide")} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto scrollbar-gutter-both p-3 pb-16">
        <p className="text-xs text-muted-foreground">
          <T>
            Think it through, see it, then have it built. Start wherever you like: nothing here is
            locked behind anything else.
          </T>
        </p>
        <ol
          aria-label={gt("From idea to app")}
          className="grid grid-cols-3 gap-1.5 text-center text-2xs text-muted-foreground"
        >
          {[
            { icon: FileTextIcon, name: gt("Brief"), what: gt("what and why") },
            { icon: LayoutDashboardIcon, name: gt("Design"), what: gt("look and motion") },
            { icon: HammerIcon, name: gt("Build it"), what: gt("real code") },
          ].map(({ icon: Icon, name, what }) => (
            <li key={name} className="rounded-lg border border-border bg-muted/30 px-1 py-2">
              <Icon aria-hidden className="mx-auto mb-1 size-4 text-warning" />
              <span className="block font-medium text-foreground">{name}</span>
              {what}
            </li>
          ))}
        </ol>

        <ol className="space-y-2">
          <Step
            number={1}
            icon={LayoutDashboardIcon}
            title={gt("Connect MagicPath")}
            summary={gt("MagicPath is the design canvas inside the board.")}
            done={done.connect}
            open={open === "connect"}
            onToggle={() => toggle("connect")}
          >
            <div className="flex items-start gap-2">
              <Tick done={pageOpen || projectConnected} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <T>Sign in on the page</T>
                </p>
                <p className="text-muted-foreground">
                  {desktop ? (
                    <T>Sign in on the MagicPath page beside this. A free account works.</T>
                  ) : (
                    <T>Sign in to MagicPath in the browser tab. A free account works.</T>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Tick done={signedIn} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <T>Let your AI draw on it</T>
                </p>
                <p className="text-muted-foreground">
                  <T>
                    A second sign-in, so your AI can read and draw on your boards. No API key
                    needed.
                  </T>
                </p>
              </div>
              {signedIn ? null : (
                <Next on={next === "connect"}>
                  <Button
                    size="xs"
                    variant="default"
                    disabled={magic.busy}
                    onClick={() => void magic.signIn()}
                  >
                    {magic.state === "pending" ? <T>Re-open</T> : <T>Connect</T>}
                  </Button>
                </Next>
              )}
            </div>
            {magic.state === "pending" ? (
              <p role="status" className="text-muted-foreground">
                <T>Finish signing in in your browser. This ticks itself when you are done.</T>
              </p>
            ) : null}
            <div className="flex items-start gap-2">
              <Tick done={projectConnected} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <T>Connect this project</T>
                </p>
                <p className="text-muted-foreground">
                  <T>Pick the MagicPath project that holds this app's designs.</T>
                </p>
              </div>
              {projectConnected ? null : (
                <Next on={next === "connect" && signedIn}>
                  <Button size="xs" variant="outline" onClick={onConnectProject}>
                    <T>Choose</T>
                  </Button>
                </Next>
              )}
            </div>
          </Step>

          <Step
            number={2}
            icon={LayoutDashboardIcon}
            title={gt("Try a first design")}
            summary={gt("Ask in your own words, or start from one of these.")}
            done={done.design}
            open={open === "design"}
            onToggle={() => toggle("design")}
          >
            <Next on={next === "design"}>
              <span className="flex flex-wrap gap-1.5 p-0.5">
                {starters.map((starter) => (
                  <Button
                    key={starter.id}
                    size="xs"
                    variant="outline"
                    onClick={() => onTry(starter.prompt)}
                  >
                    {starter.label}
                  </Button>
                ))}
              </span>
            </Next>
            <p className="text-muted-foreground">
              <T>It goes into the box below the board. Change anything, then press Return.</T>
            </p>
            {desktop ? (
              <p className="text-muted-foreground">
                <T>
                  To change something you see, press Mark up, circle it and say what to do. It uses
                  no MagicPath calls.
                </T>
              </p>
            ) : null}
          </Step>

          <Step
            number={3}
            icon={HammerIcon}
            title={gt("Build it")}
            summary={gt("Turns the design and your brief into code in this project.")}
            done={done.build}
            open={open === "build"}
            onToggle={() => toggle("build")}
          >
            <p>
              <T>
                Write what it is for in the brief. When the design looks right, press Build it and
                tick the screens. Omnitrix saves their exact files, then your AI builds them and the
                result is checked against what was saved.
              </T>
            </p>
            <p className="text-muted-foreground">
              <T>
                Hand off does the same without building: it packs everything into a folder another
                chat or model can build from.
              </T>
            </p>
            <Next on={next === "build"}>
              <Button size="xs" variant="outline" onClick={onOpenBrief}>
                <FileTextIcon />
                <T>Open the brief</T>
              </Button>
            </Next>
          </Step>
        </ol>

        <div className="space-y-1.5 text-xs">
          <h3 className="font-medium">
            <T>Good to know</T>
          </h3>
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            <li>
              <T>Select something on MagicPath and ask to change “this”.</T>
            </li>
            <li>
              <T>Snapshot keeps a picture of the page in the brief, the chat or Artifacts.</T>
            </li>
            <li>
              <T>A chat can share the project board or have its own. Switch at the top left.</T>
            </li>
            <li>
              <T>Some MagicPath plans limit how much an outside AI can do each week.</T>
            </li>
          </ul>
          <span className="flex flex-wrap gap-1.5 pt-1">
            <Button size="xs" variant="ghost" onClick={onBringIn}>
              <T>Bring in a file or clip</T>
            </Button>
          </span>
        </div>
      </div>

      <div
        ref={keepClearOfWatch}
        className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2"
      >
        <span className="text-2xs text-muted-foreground">
          <T>The ? at the top brings this back.</T>
        </span>
        <Button size="xs" variant={next === null ? "default" : "outline"} onClick={onClose}>
          <T>Got it</T>
        </Button>
      </div>
    </div>
  );
}
