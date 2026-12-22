import type {
  ModelSelection,
  ScopedThreadRef,
  TesterCommand,
  TesterCommandResult,
  TesterEvidenceResult,
  TesterModelCheck,
  TesterRun,
  TesterStep,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { HandIcon, PauseIcon, PlayIcon, SquareIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { JuryriggDial } from "../Juryrigg";
import { Screen } from "../parts";
import { ModelChoice } from "../setup/AiStep";
import type { TesterModels } from "../setup/useTesterModels";
import { TesterDiagnosticsDrawer } from "../TesterDiagnosticsDrawer";
import { TesterLiveStage } from "../TesterLiveStage";
import { TesterStepRail } from "../TesterStepRail";
import {
  checkProgress,
  formatDuration,
  isRunActive,
  liveTabId,
  openBugs,
  runHeadline,
} from "../testerRun.logic";

export interface TesterWatchProps {
  readonly threadRef: ScopedThreadRef;
  readonly run: TesterRun;
  readonly visible: boolean;
  readonly narrow: boolean;
  readonly busy: boolean;
  readonly models: TesterModels;
  readonly modelChecks: ReadonlyArray<TesterModelCheck>;
  readonly selectedStep: TesterStep | null;
  readonly evidence: TesterEvidenceResult | null;
  readonly showOverlays: boolean;
  readonly diagnosticsOpen: boolean;
  readonly stageRatio: number;
  readonly notice: ReactNode;
  readonly onCommand: (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;
  /** A shortcut asked for control of the app. */
  readonly wantsControl: boolean;
  readonly onControlAnswered: () => void;
  readonly onSelectStep: (seq: number | null) => void;
  readonly onToggleOverlays: () => void;
  readonly onToggleDiagnostics: () => void;
  readonly onResize: (ratio: number) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onSeeResults: () => void;
  /** What they've typed for the tester while they have control. */
  readonly tip: string;
  readonly onTip: (tip: string) => void;
}

export function TesterWatch(props: TesterWatchProps) {
  const gt = useGT();
  const resolve = useMessages();
  const { run, narrow, busy, onCommand, tip, onTip } = props;
  const browserRef = useRef<ServerBrowserHandle | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const active = isRunActive(run);
  const paused = run.phase === "paused_human";
  const inControl = paused && run.takeover?.owner === "human";
  const canPause = run.capabilities.controls.includes("pause");
  const progress = checkProgress(run);
  const bugs = openBugs(run).length;

  const control = (mode: "pause" | "stop") =>
    void onCommand({ _tag: "control", runId: run.id, mode });
  const takeControl = () => {
    if (run.takeover) return;
    void onCommand({ _tag: "takeover", runId: run.id, mode: "take" });
  };
  const carryOn = (modelSelection?: ModelSelection) => {
    const hint = tip.trim();
    onTip("");
    if (inControl && !modelSelection) {
      browserRef.current?.releaseControl();
      void onCommand({ _tag: "takeover", runId: run.id, mode: "handback", hint });
      return;
    }
    void onCommand({
      _tag: "control",
      runId: run.id,
      mode: "resume",
      ...(hint ? { hint } : {}),
      ...(modelSelection ? { modelSelection } : {}),
    });
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = splitRef.current?.getBoundingClientRect();
    if (!bounds) return;
    event.preventDefault();
    const move = (next: PointerEvent) =>
      props.onResize((next.clientX - bounds.left) / Math.max(1, bounds.width));
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const headline = runHeadline(run, resolve);
  const title =
    progress.current?.title ??
    (!active
      ? headline.title
      : run.phase === "preflight"
        ? gt("Getting ready")
        : gt("Testing your app"));

  return (
    <Screen
      fill
      notice={props.notice}
      footer={
        <>
          <span className="text-foreground text-sm" role="status">
            {bugs === 0
              ? gt("No bugs so far")
              : gt("{count, plural, one {# bug} other {# bugs}} so far", { count: bugs })}
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {!active ? (
              <Button onClick={props.onSeeResults}>{gt("See results")}</Button>
            ) : (
              <>
                {canPause && !paused && run.phase === "running" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => control("pause")}
                  >
                    <PauseIcon />
                    {gt("Pause")}
                  </Button>
                ) : null}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => control("stop")}>
                  <SquareIcon />
                  {gt("Stop")}
                </Button>
              </>
            )}
          </span>
        </>
      }
    >
      <div className="flex shrink-0 items-center gap-3 border-border border-b px-4 py-2.5">
        {/* The empty stage shows its own dial, so the bar has one only when the app is on it. */}
        {!active || liveTabId(run) !== null ? (
          <JuryriggDial
            state={!active ? headline.tone : paused ? "attention" : "running"}
            className="size-7"
          />
        ) : null}
        <span className="line-clamp-2 min-w-0 flex-1 font-medium text-foreground text-sm">
          {title}
        </span>
        {progress.total > 1 && progress.position > 0 ? (
          <span className="shrink-0 text-muted-foreground text-sm">
            {gt("{position} of {total}", { position: progress.position, total: progress.total })}
          </span>
        ) : null}
        <RunClock run={run} />
      </div>

      {run.takeover ? (
        <div className="shrink-0 border-border border-b px-4 py-3">
          {run.takeover.reason === "model_unavailable" ? (
            <ModelStopped
              {...props}
              message={run.takeover.message}
              onResume={(selection) => carryOn(selection)}
            />
          ) : (
            <Alert variant="warning">
              <HandIcon />
              <AlertTitle>
                {inControl
                  ? gt("You're in control")
                  : run.takeover.reason === "user_requested"
                    ? gt("Paused")
                    : gt("Juryrigg needs you")}
              </AlertTitle>
              <AlertDescription>
                {run.takeover.reason === "user_requested" ? null : <p>{run.takeover.message}</p>}
                {run.takeover.capturePaused ? (
                  <p>{gt("Screenshots are paused while a password is visible.")}</p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    size="sm"
                    className="min-w-40 flex-1"
                    aria-label={gt("Tip for Juryrigg")}
                    placeholder={gt("Add a tip (optional)")}
                    value={tip}
                    maxLength={500}
                    onChange={(event) => onTip(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") carryOn();
                    }}
                  />
                  <Button size="sm" disabled={busy} onClick={() => carryOn()}>
                    <PlayIcon />
                    {inControl ? gt("Give it back") : gt("Resume")}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}
        </div>
      ) : null}

      <div ref={splitRef} className={cn("flex min-h-0 flex-1", narrow ? "flex-col" : "flex-row")}>
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col",
            inControl && "ring-2 ring-warning ring-inset",
          )}
          style={narrow ? { flex: "1 1 58%" } : { width: `${Math.round(props.stageRatio * 100)}%` }}
        >
          <TesterLiveStage
            threadRef={props.threadRef}
            browserRef={browserRef}
            run={run}
            selectedStep={props.selectedStep}
            evidence={props.evidence}
            visible={props.visible}
            showOverlays={props.showOverlays}
            onToggleOverlays={props.onToggleOverlays}
            onBackToLive={() => props.onSelectStep(null)}
            wantsControl={props.wantsControl}
            onControlAnswered={props.onControlAnswered}
            onTakeControl={takeControl}
            onReleaseControl={() => {
              if (inControl && run.takeover?.reason === "user_requested") carryOn();
            }}
            onSelectTab={(tabId) =>
              void onCommand({ _tag: "takeover", runId: run.id, mode: "select-tab", tabId })
            }
          />
        </div>
        {narrow ? null : (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={gt("Resize the app view")}
            aria-valuenow={Math.round(props.stageRatio * 100)}
            aria-valuemin={38}
            aria-valuemax={76}
            onPointerDown={startResize}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") props.onResize(props.stageRatio - 0.03);
              if (event.key === "ArrowRight") props.onResize(props.stageRatio + 0.03);
            }}
            className="w-1 shrink-0 cursor-col-resize bg-border outline-none transition-colors hover:bg-primary focus-visible:bg-primary"
          />
        )}
        <aside
          aria-label={gt("Activity")}
          className={cn("flex min-h-0 min-w-0 flex-1 flex-col", narrow && "border-border border-t")}
        >
          <TesterStepRail
            run={run}
            selectedStepSeq={props.selectedStep?.seq ?? null}
            onSelectStep={props.onSelectStep}
          />
        </aside>
      </div>
      <TesterDiagnosticsDrawer
        run={run}
        selectedStep={props.selectedStep}
        evidence={props.evidence}
        open={props.diagnosticsOpen}
        onToggleOpen={props.onToggleDiagnostics}
        onOpenWorkspaceFile={props.onOpenFile}
      />
    </Screen>
  );
}

function RunClock({ run }: { readonly run: TesterRun }) {
  const active = isRunActive(run);
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Ticks the clock once a second while the test runs; the timer is cleared when it ends.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const elapsed = (run.finishedAt ?? now) - run.startedAt;
  return (
    <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
      {formatDuration(elapsed)}
    </span>
  );
}

/** The model stopped answering. Nothing is replaced until the person says so. */
function ModelStopped(
  props: TesterWatchProps & {
    readonly message: string;
    readonly onResume: (selection?: ModelSelection) => void;
  },
) {
  const gt = useGT();
  const { run, models } = props;
  const [choice, setChoice] = useState<ModelSelection | null>(null);
  const [checking, setChecking] = useState(false);
  const selection = choice ?? run.setup.testerModel ?? models.recommendedModel?.selection ?? null;
  const switchModel = async () => {
    if (!choice) return;
    if (!run.setup.textOnly) {
      setChecking(true);
      const result = await props.onCommand({ _tag: "checkModel", modelSelection: choice });
      setChecking(false);
      if (result?.modelCheck?.result !== "sees") return;
    }
    props.onResume(choice);
  };
  return (
    <Alert variant="warning">
      <PauseIcon />
      <AlertTitle>{props.message}</AlertTitle>
      <AlertDescription>
        <p>{gt("Everything so far is kept. Choose another model, or try this one again.")}</p>
        <div className="flex flex-wrap items-center gap-2 text-foreground">
          {selection ? (
            <ModelChoice
              environmentId={props.threadRef.environmentId}
              models={models}
              selection={selection}
              needsSight={!run.setup.textOnly}
              modelChecks={props.modelChecks}
              label={gt("Another model")}
              onChange={setChoice}
            />
          ) : null}
          {choice ? (
            <Button size="sm" disabled={props.busy || checking} onClick={() => void switchModel()}>
              {checking ? <Spinner /> : null}
              {gt("Use this model")}
            </Button>
          ) : (
            <Button size="sm" disabled={props.busy} onClick={() => props.onResume()}>
              {gt("Try again")}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
