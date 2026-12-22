import type { OracleSignal, TesterEvidenceResult, TesterRun, TesterStep } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, TerminalIcon } from "lucide-react";
import { useState } from "react";
import { Checkbox } from "~/components/ui/checkbox";
import { cn } from "~/lib/utils";

export interface TesterDiagnosticsDrawerProps {
  readonly run: TesterRun | null;
  readonly selectedStep: TesterStep | null;
  readonly evidence: TesterEvidenceResult | null;
  readonly open: boolean;
  readonly onToggleOpen: () => void;
  readonly onOpenWorkspaceFile?: ((relativePath: string) => void) | undefined;
}

type DiagTab = "console" | "network" | "crashes" | "a11y";

export function TesterDiagnosticsDrawer(props: TesterDiagnosticsDrawerProps) {
  const gt = useGT();
  const { run, selectedStep, evidence, open, onToggleOpen, onOpenWorkspaceFile } = props;
  const [tab, setTab] = useState<DiagTab>("console");
  const [scopeToStep, setScopeToStep] = useState(false);

  const all = run?.signals ?? [];
  const signals =
    scopeToStep && selectedStep
      ? all.filter(
          (s) => s.stepSeq === selectedStep.seq || selectedStep.oracleSignalIds.includes(s.id),
        )
      : all;
  const ofKind = (kinds: ReadonlyArray<OracleSignal["kind"]>) =>
    signals.filter((signal) => kinds.includes(signal.kind));
  const consoleSignals = ofKind(["console_error", "page_error", "worker_error", "state_assertion"]);
  const networkSignals = ofKind(["http_error", "graphql_error"]);
  const crashSignals = ofKind([
    "crash",
    "blank_screen",
    "stuck_spinner",
    "layout_overflow",
    "clipped_control",
    "broken_image",
  ]);

  return (
    <section className="shrink-0 border-t border-border" aria-label={gt("Technical details")}>
      <div className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex items-center gap-2 text-left font-medium text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronDownIcon className="size-3.5" /> : <ChevronUpIcon className="size-3.5" />}
          <TerminalIcon className="size-3" />
          <span>{gt("Technical details")}</span>
          {signals.length > 0 ? (
            <span className="text-destructive-foreground text-xs">
              {gt("{count, plural, one {# problem} other {# problems}} recorded", {
                count: signals.length,
              })}
            </span>
          ) : null}
        </button>

        {open && selectedStep ? (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              checked={scopeToStep}
              onCheckedChange={(checked) => setScopeToStep(checked)}
            />
            {gt("This step only")}
          </label>
        ) : null}
      </div>

      {open ? (
        <div className="border-t border-border/60">
          <div
            role="tablist"
            aria-label={gt("Technical details")}
            className="flex flex-wrap items-center gap-1 border-border border-b px-4 py-1.5 text-sm"
          >
            {(
              [
                ["console", gt("Console ({count})", { count: consoleSignals.length })],
                ["network", gt("Network ({count})", { count: networkSignals.length })],
                ["crashes", gt("Page problems ({count})", { count: crashSignals.length })],
                ["a11y", gt("Page structure")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "min-h-8 rounded-md px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  tab === id
                    ? "bg-secondary font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-48 overflow-y-auto p-2.5 text-sm">
            {tab === "console" ? (
              <SignalList signals={consoleSignals} onOpenWorkspaceFile={onOpenWorkspaceFile} />
            ) : tab === "network" ? (
              <SignalList signals={networkSignals} onOpenWorkspaceFile={onOpenWorkspaceFile} />
            ) : tab === "crashes" ? (
              <SignalList signals={crashSignals} onOpenWorkspaceFile={onOpenWorkspaceFile} />
            ) : evidence?.a11ySnapshot ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90">
                {evidence.a11ySnapshot}
              </pre>
            ) : (
              <div className="text-muted-foreground">
                {gt("Open a step to see the page as text.")}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function SignalList(props: {
  readonly signals: ReadonlyArray<OracleSignal>;
  readonly onOpenWorkspaceFile?: ((relativePath: string) => void) | undefined;
}) {
  const gt = useGT();
  if (props.signals.length === 0) {
    return <div className="text-muted-foreground">{gt("Nothing recorded.")}</div>;
  }
  return (
    <div className="space-y-1.5">
      {props.signals.map((sig) => (
        <div
          key={sig.id}
          className="rounded-md border border-border/70 bg-background/80 p-2 font-mono text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "font-semibold",
                sig.severity === "blocker"
                  ? "text-destructive-foreground"
                  : sig.severity === "high"
                    ? "text-warning-foreground"
                    : "text-info-foreground",
              )}
            >
              {sig.message}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{sig.routeOrScreen}</span>
          </div>

          {sig.request?.bodySnippet ? (
            <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-muted/40 p-1.5 text-xs text-muted-foreground">
              {sig.request.bodySnippet}
            </pre>
          ) : null}

          {sig.stackFrames.length > 0 ? (
            <div className="mt-1 space-y-0.5 border-l-2 border-border pl-2">
              {sig.stackFrames.slice(0, 6).map((frame, i) => (
                <div
                  // oxlint-disable-next-line react/no-array-index-key -- A recorded stack never changes, and recursion repeats frames.
                  key={`${sig.id}-f-${i}`}
                  className={cn(
                    "flex items-center gap-1.5",
                    frame.ignored ? "opacity-45" : "text-foreground",
                  )}
                >
                  <span>{frame.ignored ? "[lib]" : "at"}</span>
                  {frame.workspaceRelative && props.onOpenWorkspaceFile ? (
                    <button
                      type="button"
                      onClick={() => props.onOpenWorkspaceFile!(frame.workspaceRelative!)}
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      {frame.workspaceRelative}
                      {frame.line !== null ? `:${frame.line}` : ""}
                    </button>
                  ) : (
                    <span>
                      {frame.file}
                      {frame.line !== null ? `:${frame.line}` : ""}
                    </span>
                  )}
                  {frame.functionName ? (
                    <span className="text-muted-foreground">({frame.functionName})</span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
