import type {
  BugTicket,
  EnvironmentId,
  LoopRecord,
  ModelSelection,
  TesterCommand,
  TesterCommandResult,
  TesterEvidenceResult,
  TesterFixDestination,
  TesterRun,
  TesterSetup,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { NO_TRIAGE, type TesterTriage } from "~/state/testerMemory";
import { JuryriggHeader } from "../Juryrigg";
import { Field, Group, MoreOptions, Screen, Segments } from "../parts";
import {
  formatDuration,
  groupBugs,
  isRunActive,
  openBugs,
  remainingSetup,
  retestLabel,
  retestResult,
  runHeadline,
  severityLabel,
} from "../testerRun.logic";
import { FixerChoice } from "../setup/FixerChoice";
import type { TesterModels } from "../setup/useTesterModels";
import { BugDetail } from "./BugDetail";
import { SaveTestsDialog, UndoFixDialog } from "./ResultDialogs";

export interface TesterResultsProps {
  readonly environmentId: EnvironmentId;
  readonly models: TesterModels;
  readonly run: TesterRun;
  /** An older run opened from Past runs: it can be read and repeated, not changed. */
  readonly readOnly: boolean;
  readonly narrow: boolean;
  readonly busy: boolean;
  readonly threadBusy: boolean;
  readonly modelName: string | null;
  readonly notice: ReactNode;
  readonly evidenceFor: (seq: number) => TesterEvidenceResult | null;
  readonly onLoadEvidence: (seq: number) => void;
  readonly onCommand: (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;
  readonly onSeeStep: (seq: number) => void;
  readonly onRun: (setup: TesterSetup) => Promise<void>;
  readonly onEditSetup: () => void;
  readonly onOpenThread: (threadId: string) => void;
  readonly onOpenFile: (path: string) => void;
  readonly triage: TesterTriage;
  readonly onTriage: (patch: Partial<TesterTriage>) => void;
}

/** What a run found, and what to do about it, one bug at a time. */
export function TesterResults(props: TesterResultsProps) {
  const gt = useGT();
  const resolve = useMessages();
  const { run, narrow, busy, onCommand, readOnly, onTriage } = props;
  const { decisions, opened, sending } = props.triage;
  const [savingTests, setSavingTests] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  const headline = runHeadline(run, resolve);
  const groups = groupBugs(run.tickets);
  const reviewable = openBugs(run);
  const chosen = reviewable.filter((bug) => decisions[bug.id] === "fix");
  const current =
    run.tickets.find((bug) => bug.id === opened) ?? (narrow ? null : (reviewable[0] ?? null));
  const position = current ? reviewable.findIndex((bug) => bug.id === current.id) + 1 : 0;
  const remaining = remainingSetup(run);
  const canSaveTests =
    !readOnly && run.capabilities.exportFormats.length > 0 && groups.fixed.length > 0;

  const review = (mode: "dismiss" | "reopen" | "note", bugId: string, note?: string) =>
    onCommand({
      _tag: "review",
      runId: run.id,
      ticketIds: [bugId],
      mode,
      ...(note === undefined ? {} : { note }),
    });

  const without = (bugId: string) =>
    Object.fromEntries(Object.entries(decisions).filter(([id]) => id !== bugId));

  /** Moves to the next bug nobody has decided on, or to sending once there are none. */
  const moveOn = (from: BugTicket, next: TesterTriage["decisions"], gone = false) => {
    const order = [
      ...reviewable.slice(position),
      ...reviewable.slice(0, Math.max(0, position - 1)),
    ];
    const following = order.find((bug) => bug.id !== from.id && next[bug.id] === undefined);
    const isChosen = (bug: BugTicket) => next[bug.id] === "fix" && !(gone && bug.id === from.id);
    onTriage({
      decisions: next,
      opened: following?.id ?? null,
      sending: !following && reviewable.some(isChosen),
    });
  };
  const decide = (bug: BugTicket, decision: "fix" | "skip") =>
    moveOn(bug, { ...decisions, [bug.id]: decision });
  const dismiss = async (bug: BugTicket) => {
    if (await review("dismiss", bug.id)) moveOn(bug, without(bug.id), true);
  };

  if (sending && chosen.length > 0) {
    const { fixModel: picked } = props.triage;
    return (
      <SendFixes
        environmentId={props.environmentId}
        models={props.models}
        fixModel={picked === undefined ? run.setup.fixModel : (picked ?? undefined)}
        bugs={chosen}
        busy={busy}
        threadBusy={props.threadBusy}
        notice={props.notice}
        destination={props.triage.destination ?? run.setup.fixDestination}
        note={props.triage.note}
        onChange={onTriage}
        onRemove={(id) => onTriage({ decisions: without(id) })}
        onBack={() => onTriage({ sending: false })}
        onSend={async (mode, destination, fixModel, note) => {
          const sent = await onCommand({
            _tag: "review",
            runId: run.id,
            ticketIds: chosen.map((bug) => bug.id),
            mode,
            destination,
            fixModel: fixModel ?? null,
            ...(note ? { note } : {}),
          });
          if (sent) onTriage(NO_TRIAGE);
        }}
      />
    );
  }

  const bugRow = (bug: BugTicket) => {
    const retest = retestResult(bug, run);
    const decision = decisions[bug.id];
    return (
      <li key={bug.id}>
        <button
          type="button"
          aria-current={current?.id === bug.id ? "true" : undefined}
          onClick={() => onTriage({ opened: bug.id })}
          className={cn(
            "flex min-h-11 w-full flex-col justify-center rounded-md px-3 py-2 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            current?.id === bug.id && "bg-accent",
          )}
        >
          <span className="text-foreground text-sm">{bug.title}</span>
          <span
            className={cn(
              "text-xs",
              retest === "fixed"
                ? "text-success-foreground"
                : retest
                  ? "text-warning-foreground"
                  : "text-muted-foreground",
            )}
          >
            {retest
              ? retestLabel(retest, resolve)
              : decision === "fix"
                ? gt("To fix")
                : decision === "skip"
                  ? gt("Skipped")
                  : severityLabel(bug.severity, resolve)}
            {bug.viewports ? ` · ${gt("Desktop and phone")}` : null}
          </span>
        </button>
      </li>
    );
  };
  const bugList = (title: string, bugs: ReadonlyArray<BugTicket>, why?: string | null) =>
    bugs.length > 0 ? (
      <section>
        <h4 className="px-3 pb-1 text-muted-foreground text-sm">{title}</h4>
        {why ? <p className="px-3 pb-1 text-muted-foreground text-xs">{why}</p> : null}
        <ul>{bugs.map(bugRow)}</ul>
      </section>
    ) : null;

  const summary = (
    <div className="space-y-5">
      <JuryriggHeader state={headline.tone} title={headline.title}>
        {headline.detail ? <p>{headline.detail}</p> : null}
        <p>
          {[
            formatDuration(run.testingMs ?? (run.finishedAt ?? run.startedAt) - run.startedAt),
            run.capabilities.providerLabel,
            props.modelName,
            run.setup.pricePerMillionTokens ? `$${run.totalCostUsd.toFixed(2)}` : null,
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      </JuryriggHeader>

      {canSaveTests && run.setup.promoteFixedToTests && !savedPath ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3">
          <p className="min-w-0 flex-1 text-foreground text-sm">
            {gt(
              "Save {count, plural, one {the fixed bug} other {the # fixed bugs}} as a test, so it can't come back unnoticed.",
              {
                count: groups.fixed.length,
              },
            )}
          </p>
          <Button size="sm" variant="outline" onClick={() => setSavingTests(true)}>
            {gt("Save as tests")}
          </Button>
        </div>
      ) : null}
      {savedPath ? (
        <p className="text-sm text-success-foreground" role="status">
          {gt("Saved to {path}", { path: savedPath })}
        </p>
      ) : null}

      <div className="-mx-3 space-y-4">
        {bugList(gt("Bugs"), groups.confirmed)}
        {bugList(
          gt("Worth a look"),
          groups.worthALook,
          run.setup.handoffMode === "auto-confirmed" && !readOnly
            ? gt("Not fixed automatically, because Juryrigg isn't sure. You can still send them.")
            : null,
        )}
        {bugList(gt("Fixed"), groups.fixed)}
        {bugList(gt("Couldn't check"), groups.couldNotCheck)}
        {bugList(gt("Not bugs"), groups.notBugs)}
      </div>

      {run.checks?.length ? (
        <Group title={gt("Checks")}>
          <ul className="space-y-1.5">
            {run.checks.map((check) => (
              <li key={check.id} className="flex items-start gap-2 text-sm">
                {check.result === "passed" ? (
                  <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                ) : check.result === "failed" ? (
                  <XIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                ) : (
                  <MinusIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="min-w-0 flex-1 text-foreground">{check.title}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  {check.result === "passed"
                    ? gt("Passed")
                    : check.result === "failed"
                      ? gt("Failed")
                      : check.result === "blocked"
                        ? gt("Couldn't finish")
                        : gt("Not reached")}
                </span>
              </li>
            ))}
          </ul>
        </Group>
      ) : null}

      <Rounds {...props} />
      <MoreOptions label={gt("More options")}>
        <div className="flex flex-wrap gap-2">
          {canSaveTests ? (
            <Button size="sm" variant="outline" onClick={() => setSavingTests(true)}>
              {gt("Save as tests")}
            </Button>
          ) : null}
          {run.steps.length > 0 ? (
            <Button size="sm" variant="outline" onClick={() => props.onSeeStep(run.steps[0]!.seq)}>
              {gt("Replay from the start")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void onCommand({ _tag: "exportArtifacts", runId: run.id })}
          >
            {gt("Save a full report")}
          </Button>
        </div>
        {run.artifactDir ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 break-all text-muted-foreground text-sm">
              {gt("The report, screenshots and bug list are in {path}", { path: run.artifactDir })}
            </p>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                props.onOpenFile(`artifacts/${run.artifactDir!.split(/[\\/]/).at(-1)}/README.md`)
              }
            >
              {gt("Open the report")}
            </Button>
          </div>
        ) : null}
      </MoreOptions>
    </div>
  );

  const detail = current ? (
    <BugDetail
      key={current.id}
      bug={current}
      position={position}
      total={reviewable.length}
      evidence={
        (current.screenshotStepSeq ?? current.evidenceAt?.stepSeq)
          ? props.evidenceFor((current.screenshotStepSeq ?? current.evidenceAt?.stepSeq)!)
          : null
      }
      onLoadEvidence={props.onLoadEvidence}
      onSeeStep={props.onSeeStep}
      onSaveNote={(note) => void review("note", current.id, note)}
      onOpenFile={props.onOpenFile}
    />
  ) : null;

  const confirmedLeft = groups.confirmed.filter((bug) => decisions[bug.id] !== "fix");
  const bugActions =
    current && !readOnly ? (
      current.status === "dismissed" ? (
        <Button
          className="ml-auto"
          variant="outline"
          disabled={busy}
          onClick={() => void review("reopen", current.id)}
        >
          {gt("It is a bug")}
        </Button>
      ) : current.status === "fixed" ? null : (
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => void dismiss(current)}>
            {gt("Not a bug")}
          </Button>
          <Button variant="outline" onClick={() => decide(current, "skip")}>
            {gt("Skip for now")}
          </Button>
          <Button onClick={() => decide(current, "fix")}>{gt("Fix this")}</Button>
        </span>
      )
    ) : null;

  const runActions = (
    <>
      <Button variant="ghost-muted" onClick={props.onEditSetup}>
        {readOnly ? gt("Use this setup again") : gt("Change setup")}
      </Button>
      {!readOnly ? (
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {chosen.length > 0 ? (
            <Button onClick={() => onTriage({ sending: true })}>
              {gt("Fix {count, plural, one {# bug} other {# bugs}}", { count: chosen.length })}
            </Button>
          ) : reviewable.length > 0 ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => void props.onRun(run.setup)}>
                {gt("Test again")}
              </Button>
              <Button onClick={() => onTriage({ opened: reviewable[0]!.id })}>
                {gt("Review bugs")}
              </Button>
            </>
          ) : remaining ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => void props.onRun(run.setup)}>
                {gt("Start over")}
              </Button>
              <Button disabled={busy} onClick={() => void props.onRun(remaining)}>
                {gt("Keep going")}
              </Button>
            </>
          ) : (
            <Button disabled={busy} onClick={() => void props.onRun(run.setup)}>
              {gt("Test again")}
            </Button>
          )}
        </span>
      ) : null}
    </>
  );

  const dialogs = savingTests ? (
    <SaveTestsDialog
      run={run}
      bugIds={groups.fixed.map((bug) => bug.id)}
      onCommand={onCommand}
      onClose={() => setSavingTests(false)}
      onSaved={(result) => {
        setSavingTests(false);
        setSavedPath(result.relativePath);
      }}
    />
  ) : null;

  if (!detail) {
    return (
      <Screen notice={props.notice} footer={runActions}>
        {summary}
        {dialogs}
      </Screen>
    );
  }
  if (narrow) {
    return (
      <Screen
        notice={props.notice}
        footer={
          <>
            <Button variant="ghost" onClick={() => onTriage({ opened: null })}>
              {gt("All results")}
            </Button>
            {bugActions}
          </>
        }
      >
        {detail}
      </Screen>
    );
  }
  return (
    <Screen
      fill
      notice={props.notice}
      footer={
        <>
          <Button variant="ghost-muted" onClick={props.onEditSetup}>
            {readOnly ? gt("Use this setup again") : gt("Change setup")}
          </Button>
          {!readOnly && chosen.length > 0 ? (
            <Button variant="outline" onClick={() => onTriage({ sending: true })}>
              {gt("Fix {count, plural, one {# bug} other {# bugs}}", { count: chosen.length })}
            </Button>
          ) : !readOnly && confirmedLeft.length > 1 ? (
            <Button
              variant="outline"
              onClick={() => {
                onTriage({
                  decisions: Object.fromEntries(groups.confirmed.map((bug) => [bug.id, "fix"])),
                  sending: true,
                });
              }}
            >
              {gt("Fix all confirmed")}
            </Button>
          ) : !readOnly ? (
            <Button variant="outline" disabled={busy} onClick={() => void props.onRun(run.setup)}>
              {gt("Test again")}
            </Button>
          ) : null}
          {bugActions}
        </>
      }
    >
      <div className="flex min-h-0 flex-1">
        <div className="w-[38%] shrink-0 overflow-y-auto border-border border-r p-4">{summary}</div>
        <div className="scrollbar-gutter-both min-w-0 flex-1 overflow-y-auto p-5">
          <div className="mx-auto max-w-2xl">{detail}</div>
        </div>
      </div>
      {dialogs}
    </Screen>
  );
}

/** Each round of fixes, what it changed, and a way back from it. */
function Rounds(props: TesterResultsProps) {
  const gt = useGT();
  const { run, busy, onCommand } = props;
  const [conflict, setConflict] = useState<LoopRecord | null>(null);
  const rounds = run.loops.filter(
    (loop) =>
      loop.handoffTicketIds.length > 0 || loop.undo.status !== "unavailable" || loop.haltReason,
  );
  if (rounds.length === 0) return null;
  const undo = async (loop: LoopRecord, selectedPaths?: ReadonlyArray<string>) => {
    const result = await onCommand({
      _tag: "undoFix",
      runId: run.id,
      loopIndex: loop.loopIndex,
      ...(selectedPaths ? { selectedPaths: [...selectedPaths] } : {}),
    });
    const updated = result?.state.runs
      .find((other) => other.id === run.id)
      ?.loops.find((other) => other.loopIndex === loop.loopIndex);
    if (updated?.undo.status === "conflict") setConflict(updated);
  };
  return (
    <Group title={gt("Fixes")}>
      <ul className="space-y-3">
        {rounds.map((loop) => {
          // A round's fixes are judged by the test that follows them.
          const after = run.loops.find((other) => other.loopIndex === loop.loopIndex + 1);
          const stillUndoable = loop.undo.status === "available" || loop.undo.status === "conflict";
          return (
            <li key={loop.loopIndex} className="space-y-1.5 text-sm">
              <p className="text-foreground">
                {loop.fixModel
                  ? gt(
                      "Round {round}: {count, plural, one {# bug} other {# bugs}} sent to {model}",
                      {
                        round: loop.loopIndex,
                        count: loop.handoffTicketIds.length,
                        model: props.models.fixers.modelName(loop.fixModel),
                      },
                    )
                  : gt("Round {round}: {count, plural, one {# bug} other {# bugs}} sent", {
                      round: loop.loopIndex,
                      count: loop.handoffTicketIds.length,
                    })}
                {after?.finishedAt
                  ? `. ${gt("{fixed} fixed, {open} open", { fixed: after.fixedCount, open: after.openCount })}`
                  : null}
              </p>
              {loop.haltReason ? <p className="text-muted-foreground">{loop.haltReason}</p> : null}
              {loop.fixState === "stopped" ? (
                <p className="text-muted-foreground">
                  {gt("The coding agent stopped before it finished.")}
                </p>
              ) : null}
              {loop.undo.status === "applied" ? (
                <p className="text-muted-foreground">{gt("This fix was undone.")}</p>
              ) : null}
              {loop.undo.status === "failed" ? (
                <p className="text-destructive-foreground">{loop.undo.summary}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {loop.handoffThreadId ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => props.onOpenThread(loop.handoffThreadId!)}
                  >
                    {gt("Open thread")}
                  </Button>
                ) : null}
                {stillUndoable && !props.readOnly ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy || isRunActive(run)}
                    onClick={() =>
                      loop.undo.status === "conflict" ? setConflict(loop) : void undo(loop)
                    }
                  >
                    {gt("Undo this fix")}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {conflict ? (
        <UndoFixDialog
          loop={conflict}
          busy={busy}
          onClose={() => setConflict(null)}
          onUndo={(paths) => {
            setConflict(null);
            void undo(conflict, paths);
          }}
        />
      ) : null}
    </Group>
  );
}

function SendFixes(props: {
  readonly environmentId: EnvironmentId;
  readonly models: TesterModels;
  /** Undefined follows the thread. */
  readonly fixModel: ModelSelection | undefined;
  readonly bugs: ReadonlyArray<BugTicket>;
  readonly busy: boolean;
  readonly threadBusy: boolean;
  readonly notice: ReactNode;
  readonly destination: TesterFixDestination;
  readonly note: string;
  readonly onChange: (patch: Partial<TesterTriage>) => void;
  readonly onRemove: (id: string) => void;
  readonly onBack: () => void;
  readonly onSend: (
    mode: "handoff" | "handoff-and-retest",
    destination: TesterFixDestination,
    fixModel: ModelSelection | undefined,
    note: string,
  ) => Promise<void>;
}) {
  const gt = useGT();
  const { bugs, destination, fixModel, note, onChange } = props;
  const busy = props.busy || (fixModel && props.models.fixers.modelProblem(fixModel) !== null);
  const send = (mode: "handoff" | "handoff-and-retest") =>
    void props.onSend(mode, destination, fixModel, note.trim());
  return (
    <Screen
      notice={props.notice}
      footer={
        <>
          <Button variant="ghost" onClick={props.onBack}>
            {gt("Back")}
          </Button>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={busy} onClick={() => send("handoff")}>
              {gt("Fix only")}
            </Button>
            <Button disabled={busy} onClick={() => send("handoff-and-retest")}>
              {gt("Fix and re-test")}
            </Button>
          </span>
        </>
      }
    >
      <div className="space-y-5">
        <h3 className="font-semibold text-foreground text-lg">
          {gt("Fix {count, plural, one {# bug} other {# bugs}}?", { count: bugs.length })}
        </h3>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {bugs.map((bug) => (
            <li key={bug.id} className="flex items-center gap-2 py-1.5 ps-3 pe-1.5">
              <span className="min-w-0 flex-1 text-foreground text-sm">{bug.title}</span>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt("Leave out {bug}", { bug: bug.title })}
                onClick={() => props.onRemove(bug.id)}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
        <FixerChoice
          environmentId={props.environmentId}
          models={props.models}
          value={fixModel}
          destination={destination}
          onChange={(next) => onChange({ fixModel: next ?? null })}
        />
        <Group title={gt("Where")}>
          <Segments
            label={gt("Where")}
            value={destination}
            onChange={(next) => onChange({ destination: next })}
            options={[
              { value: "active-thread", label: gt("This thread") },
              { value: "fix-subthread", label: gt("A separate thread") },
            ]}
          />
          <p className="text-muted-foreground text-xs">
            {destination === "fix-subthread"
              ? gt("Keeps this conversation clean. The changes land in the same folder.")
              : props.threadBusy
                ? gt("This thread is working right now. A separate thread doesn't have to wait.")
                : gt("Your coding agent sees the bugs as a new message here.")}
          </p>
        </Group>
        <Field
          label={gt("Note (optional)")}
          help={gt(
            "Each bug is sent with its steps, errors and page details. Passwords and keys are removed.",
          )}
        >
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              rows={2}
              maxLength={4000}
              value={note}
              placeholder={gt("Keep the current layout")}
              onChange={(event) => onChange({ note: event.target.value })}
            />
          )}
        </Field>
      </div>
    </Screen>
  );
}
