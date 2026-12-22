import type { OracleSignal, TesterRun, TesterStep } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, CircleIcon, MinusIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { isRunActive } from "./testerRun.logic";

export interface TesterStepRailProps {
  readonly run: TesterRun;
  readonly selectedStepSeq: number | null;
  readonly onSelectStep: (seq: number | null) => void;
}

interface StepGroup {
  readonly key: string;
  readonly title: string | null;
  readonly steps: TesterStep[];
}

function groupSteps(steps: ReadonlyArray<TesterStep>): ReadonlyArray<StepGroup> {
  const groups: StepGroup[] = [];
  for (const step of steps) {
    const key = `${step.loopIndex}:${step.flowId ?? ""}`;
    const last = groups.at(-1);
    if (last?.key === key) last.steps.push(step);
    else groups.push({ key, title: step.flowTitle, steps: [step] });
  }
  return groups;
}

/** What the tester did, one line per action, under the check it belongs to. */
export function TesterStepRail(props: TesterStepRailProps) {
  const gt = useGT();
  const { run, selectedStepSeq } = props;
  const listRef = useRef<HTMLDivElement | null>(null);
  const signals = new Map(run.signals.map((signal) => [signal.id, signal]));
  const waiting = (run.checks ?? []).filter((check) => check.result === "waiting");
  const rounds = new Set(run.steps.map((step) => step.loopIndex)).size;

  // Follows the newest action until the person opens an older one.
  const count = run.steps.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the list element to the newest action after it is drawn.
  useEffect(() => {
    const list = listRef.current;
    if (list && count > 0 && selectedStepSeq === null) list.scrollTop = list.scrollHeight;
  }, [count, selectedStepSeq]);

  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {count === 0 && (waiting.length === 0 || !isRunActive(run)) ? (
        <p className="px-2 py-3 text-muted-foreground text-sm">
          {isRunActive(run)
            ? gt("Each step shows here as it happens.")
            : gt("Nothing was recorded.")}
        </p>
      ) : null}
      {groupSteps(run.steps).map((group) => (
        <section key={group.steps[0]?.stepId ?? group.key} className="mb-2">
          {group.title ? (
            <h4 className="px-2 pt-2 pb-1 font-medium text-foreground text-sm">
              {rounds > 1
                ? gt("Round {round}: {title}", {
                    round: group.steps[0]?.loopIndex ?? 1,
                    title: group.title,
                  })
                : group.title}
            </h4>
          ) : null}
          <ul>
            {group.steps.map((step) => (
              <StepLine
                key={step.stepId}
                step={step}
                selected={selectedStepSeq === step.seq}
                signals={step.oracleSignalIds.flatMap((id) => signals.get(id) ?? [])}
                onSelect={() => props.onSelectStep(selectedStepSeq === step.seq ? null : step.seq)}
              />
            ))}
          </ul>
        </section>
      ))}
      {waiting.length > 0 ? (
        <section className="px-2 pt-2">
          <h4 className="pb-1 text-muted-foreground text-sm">{gt("Up next")}</h4>
          <ul className="space-y-1">
            {waiting.map((check) => (
              <li key={check.id} className="flex items-start gap-2 text-muted-foreground text-sm">
                <CircleIcon className="mt-1 size-3 shrink-0" aria-hidden />
                {check.title}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function StepLine(props: {
  readonly step: TesterStep;
  readonly selected: boolean;
  readonly signals: ReadonlyArray<OracleSignal>;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const { step, selected, signals } = props;
  return (
    <li>
      <button
        type="button"
        aria-expanded={selected}
        onClick={props.onSelect}
        className={cn(
          "flex min-h-9 w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          selected && "bg-accent",
        )}
      >
        <StepIcon status={step.status} />
        <span className="min-w-0 flex-1 text-foreground">{step.title}</span>
        {signals.length > 0 ? (
          <span className="shrink-0 text-destructive-foreground text-xs">
            {gt("{count, plural, one {# error} other {# errors}}", { count: signals.length })}
          </span>
        ) : null}
      </button>
      {selected ? (
        <div className="space-y-1.5 px-2 pt-1 pb-3 ps-8 text-muted-foreground text-sm">
          {step.actionSummary && step.actionSummary !== step.title ? (
            <p className="text-foreground">{step.actionSummary}</p>
          ) : null}
          {step.rationale ? <p>{step.rationale}</p> : null}
          {step.semanticLocator?.playwrightLocator ? (
            <p>
              {gt("Found by")}{" "}
              <code className="break-all font-mono text-xs">
                {step.semanticLocator.playwrightLocator}
              </code>
            </p>
          ) : null}
          {signals.map((signal) => (
            <p key={signal.id} className="text-destructive-foreground">
              {signal.message}
            </p>
          ))}
        </div>
      ) : null}
    </li>
  );
}

function StepIcon({ status }: { readonly status: TesterStep["status"] }) {
  const gt = useGT();
  switch (status) {
    case "running":
      return <Spinner className="mt-0.5 shrink-0" size="md" tone="muted" />;
    case "passed":
      return <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-label={gt("Done")} />;
    case "failed":
      return (
        <XIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-label={gt("Failed")} />
      );
    case "skipped":
      return (
        <MinusIcon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-label={gt("Skipped")}
        />
      );
  }
}
