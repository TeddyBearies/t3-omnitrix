import type { OracleSignal, TesterRun, TesterStep } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CompassIcon,
  MousePointerClickIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";

export interface TesterStepRailProps {
  readonly run: TesterRun | null;
  readonly activeLoopFilter: number | null;
  readonly selectedStepSeq: number | null;
  readonly onSelectStep: (seq: number) => void;
}

const HIT_BADGE_STYLES = {
  plan: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  semantic: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  cache: "bg-violet-500/15 text-violet-400 border-violet-500/30",
  ai: "bg-amber-500/15 text-amber-400 border-amber-500/30",
} as const;

export function TesterStepRail(props: TesterStepRailProps) {
  const gt = useGT();
  const { run, activeLoopFilter, selectedStepSeq, onSelectStep } = props;
  const [expandedSeqs, setExpandedSeqs] = useState<ReadonlySet<number>>(() => new Set());

  if (!run) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-muted-foreground">
        {gt("Start a test run to stream Plan → Locate → Act → Assert steps.")}
      </div>
    );
  }

  const steps = activeLoopFilter
    ? run.steps.filter((s) => s.loopIndex === activeLoopFilter)
    : run.steps;
  const signalById = new Map<string, OracleSignal>(run.signals.map((s) => [s.id, s]));

  const toggleExpand = (seq: number) => {
    setExpandedSeqs((prev) => {
      const next = new Set(prev);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  };

  const verdictLabel =
    run.outcome === "passed"
      ? gt("Passed")
      : run.outcome === "no_findings"
        ? gt("No issues found")
        : run.outcome === "findings"
          ? gt("Findings detected")
          : run.outcome === "incomplete"
            ? gt("Incomplete")
            : run.outcome === "cancelled"
              ? gt("Cancelled")
              : gt("In progress");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {/* Firebase-style Goal / Success Criteria / Verdict Summary Header */}
      <div className="border-b border-border/70 bg-muted/20 p-2.5 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-foreground">
            {run.setup.goal.trim() || run.capabilities.executionMode}
          </span>
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
              run.outcome === "passed" || run.outcome === "no_findings"
                ? "bg-emerald-500/15 text-emerald-400"
                : run.outcome === "findings"
                  ? "bg-rose-500/15 text-rose-400"
                  : run.outcome === "incomplete"
                    ? "bg-amber-500/15 text-amber-400"
                    : "bg-muted text-muted-foreground",
            )}
          >
            {verdictLabel}
          </span>
        </div>
        {run.setup.successCriteria.trim() ? (
          <p className="mt-1 text-[10.5px] text-muted-foreground">
            <strong className="font-medium text-foreground">{gt("Criteria:")}</strong>{" "}
            {run.setup.successCriteria}
          </p>
        ) : null}
        {run.setup.hint.trim() ? (
          <p className="mt-0.5 text-[10.5px] text-muted-foreground">
            <strong className="font-medium text-foreground">{gt("Hint:")}</strong>{" "}
            {run.setup.hint}
          </p>
        ) : null}
      </div>

      {/* Midscene-inspired stateful Plan -> Locate -> Act -> Assert rows */}
      <div className="divide-y divide-border/50">
        {steps.length === 0 ? (
          <div className="p-4 text-center text-xs text-muted-foreground">
            {gt("Waiting for first step…")}
          </div>
        ) : (
          steps.map((step) => {
            const selected = selectedStepSeq === step.seq;
            const expanded = expandedSeqs.has(step.seq) || selected;
            const stepSignals = step.oracleSignalIds
              .map((id) => signalById.get(id))
              .filter((s): s is OracleSignal => Boolean(s));

            return (
              <div
                key={step.stepId}
                className={cn(
                  "px-2.5 py-2 transition-colors",
                  selected ? "bg-primary/10" : "hover:bg-muted/30",
                )}
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    aria-label={expanded ? gt("Collapse step") : gt("Expand step")}
                    onClick={() => toggleExpand(step.seq)}
                    className="mt-0.5 text-muted-foreground hover:text-foreground"
                  >
                    {expanded ? (
                      <ChevronDownIcon className="size-3.5" />
                    ) : (
                      <ChevronRightIcon className="size-3.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectStep(step.seq)}
                    className="flex min-w-0 flex-1 flex-col text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <StepPhaseIcon step={step} />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        #{step.seq}
                      </span>
                      <span className="truncate text-xs font-medium text-foreground">
                        {step.title}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[9.5px] uppercase text-muted-foreground">
                        {step.phase}
                      </span>
                      {step.hitBy ? (
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.2 font-mono text-[9.5px] uppercase",
                            HIT_BADGE_STYLES[step.hitBy],
                          )}
                        >
                          {step.hitBy}
                        </span>
                      ) : null}
                      {step.durationMs > 0 ? (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {step.durationMs}ms
                        </span>
                      ) : null}
                      {step.hasAfterFrame || step.hasBeforeFrame ? (
                        <span className="text-[10px] text-emerald-400/90">{gt("Frame")}</span>
                      ) : null}
                      {stepSignals.length > 0 ? (
                        <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.2 text-[10px] font-medium text-rose-400">
                          <AlertTriangleIcon className="size-2.5" />
                          {stepSignals.length}
                        </span>
                      ) : null}
                    </div>
                  </button>
                </div>

                {expanded ? (
                  <div className="mt-1.5 space-y-1 pl-5 text-[11px] text-muted-foreground">
                    {step.actionSummary ? <p className="text-foreground/90">{step.actionSummary}</p> : null}
                    {step.rationale ? (
                      <p className="italic text-muted-foreground">{step.rationale}</p>
                    ) : null}
                    {step.semanticLocator?.playwrightLocator ? (
                      <div className="truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                        {step.semanticLocator.playwrightLocator}
                      </div>
                    ) : null}
                    {stepSignals.map((sig) => (
                      <div
                        key={sig.id}
                        className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10.5px] text-rose-300"
                      >
                        <span className="font-mono uppercase">[{sig.kind}]</span> {sig.message}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function StepPhaseIcon({ step }: { readonly step: TesterStep }) {
  if (step.status === "failed") {
    return <XCircleIcon className="size-3.5 shrink-0 text-rose-500" />;
  }
  if (step.status === "passed" && step.phase === "assert") {
    return <ShieldCheckIcon className="size-3.5 shrink-0 text-emerald-500" />;
  }
  if (step.status === "passed") {
    return <CheckCircle2Icon className="size-3.5 shrink-0 text-emerald-500" />;
  }
  if (step.phase === "act") {
    return <MousePointerClickIcon className="size-3.5 shrink-0 text-amber-500" />;
  }
  if (step.phase === "locate") {
    return <CompassIcon className="size-3.5 shrink-0 text-sky-500" />;
  }
  return <CircleDotIcon className="size-3.5 shrink-0 text-muted-foreground" />;
}
