import type {
  ModelSelection,
  TesterCommand,
  TesterCommandResult,
  TesterRun,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, CircleIcon, HandIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { JuryriggHeader } from "../Juryrigg";
import { Screen } from "../parts";
import { fixingLoop, isRunActive } from "../testerRun.logic";

/** Bugs on their way to being fixed: the countdown before, then one line per stage. */
export function FixProgress(props: {
  readonly run: TesterRun;
  readonly busy: boolean;
  readonly notice: ReactNode;
  readonly fixerName: (selection: ModelSelection) => string;
  readonly onCommand: (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;
  readonly onOpenThread: (threadId: string) => void;
}) {
  const gt = useGT();
  const { run, onCommand } = props;
  const loop = fixingLoop(run);
  const active = isRunActive(run);
  const threadId = loop?.handoffThreadId ?? null;
  const ids = new Set(run.autoCountdown?.ticketIds ?? loop?.handoffTicketIds ?? []);
  const bugs = run.tickets.filter((bug) => ids.has(bug.id));
  const fixModel = run.autoCountdown ? run.setup.fixModel : loop?.fixModel;
  const fixer = fixModel ? props.fixerName(fixModel) : gt("your coding agent");
  const list = (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {bugs.map((bug) => (
        <li key={bug.id} className="px-3 py-2 text-foreground text-sm">
          {bug.title}
        </li>
      ))}
    </ul>
  );

  if (run.autoCountdown) {
    const queued = run.autoCountdown.queuedTicketIds.length;
    const control = (mode: "switch-to-review" | "cancel-countdown") =>
      void onCommand({ _tag: "control", runId: run.id, mode });
    return (
      <Screen
        notice={props.notice}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={props.busy}
              onClick={() => control("cancel-countdown")}
            >
              {gt("Cancel")}
            </Button>
            <Button
              className="ml-auto"
              disabled={props.busy}
              onClick={() => control("switch-to-review")}
            >
              {gt("Review first")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Countdown endsAt={run.autoCountdown.endsAt} count={bugs.length} />
          {list}
          <p className="text-muted-foreground text-sm">
            {run.autoCountdown.destination === "active-thread"
              ? gt("They go to {agent} in this thread.", { agent: fixer })
              : gt("They go to {agent} in a separate thread.", { agent: fixer })}{" "}
            {queued > 0
              ? gt("{count, plural, one {# more waits} other {# more wait}} for the next round.", {
                  count: queued,
                })
              : null}
          </p>
        </div>
      </Screen>
    );
  }

  const rebuilding = run.phase === "waiting_rebuild";
  const fixing = fixModel ? gt("Fixing with {model}", { model: fixer }) : gt("Fixing");
  const stages = active
    ? [
        { label: fixing, state: rebuilding ? "done" : "now" },
        { label: gt("Restarting the app"), state: rebuilding ? "now" : "next" },
        { label: gt("Re-testing"), state: "next" },
      ]
    : [{ label: fixing, state: "now" }];
  const needsPermission = run.takeover?.reason === "agent_approval";

  return (
    <Screen
      notice={props.notice}
      footer={
        <>
          {active ? (
            <Button
              variant="outline"
              disabled={props.busy}
              onClick={() => void onCommand({ _tag: "control", runId: run.id, mode: "stop" })}
            >
              {gt("Stop")}
            </Button>
          ) : null}
          {threadId ? (
            <Button
              className="ml-auto"
              variant={needsPermission ? "default" : "outline"}
              onClick={() => props.onOpenThread(threadId)}
            >
              {gt("Open thread")}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-4">
        <JuryriggHeader
          state={needsPermission ? "attention" : "running"}
          title={gt("Fixing {count, plural, one {# bug} other {# bugs}}", { count: bugs.length })}
        >
          {run.setup.maxLoops > 1 && active ? (
            <p>
              {gt("Round {round} of {total}", { round: run.activeLoop, total: run.setup.maxLoops })}
            </p>
          ) : null}
        </JuryriggHeader>
        {needsPermission ? (
          <Alert variant="warning">
            <HandIcon />
            <AlertDescription>{run.takeover?.message}</AlertDescription>
            {threadId ? (
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => props.onOpenThread(threadId)}>
                  {gt("Open thread")}
                </Button>
              </AlertAction>
            ) : null}
          </Alert>
        ) : null}
        <ol className="space-y-2" role="status">
          {stages.map((stage) => (
            <li
              key={stage.label}
              className={cn(
                "flex items-center gap-2.5 text-sm",
                stage.state === "next" ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {stage.state === "done" ? (
                <CheckIcon className="size-4 text-success" aria-hidden />
              ) : stage.state === "now" ? (
                <Spinner size="md" />
              ) : (
                <CircleIcon className="size-4" aria-hidden />
              )}
              {stage.label}
            </li>
          ))}
        </ol>
        {list}
      </div>
    </Screen>
  );
}

function Countdown(props: { readonly endsAt: number; readonly count: number }) {
  const gt = useGT();
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Ticks the countdown while it is shown; the timer is cleared on unmount.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((props.endsAt - now) / 1000));
  return (
    <JuryriggHeader
      state="running"
      title={gt("Fixing {count, plural, one {# bug} other {# bugs}} in {seconds}", {
        count: props.count,
        seconds,
      })}
    />
  );
}
