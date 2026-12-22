import type {
  OracleSignal,
  TesterEvidenceResult,
  TesterRun,
  TesterStep,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, TerminalIcon } from "lucide-react";
import { useMemo, useState } from "react";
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

  const signals = useMemo(() => {
    const all = run?.signals ?? [];
    if (!scopeToStep || !selectedStep) return all;
    return all.filter(
      (s) => s.stepSeq === selectedStep.seq || selectedStep.oracleSignalIds.includes(s.id),
    );
  }, [run?.signals, scopeToStep, selectedStep]);

  const consoleSignals = useMemo(
    () =>
      signals.filter(
        (s) =>
          s.kind === "console_error" ||
          s.kind === "page_error" ||
          s.kind === "worker_error" ||
          s.kind === "state_assertion",
      ),
    [signals],
  );

  const networkSignals = useMemo(
    () => signals.filter((s) => s.kind === "http_error" || s.kind === "graphql_error"),
    [signals],
  );

  const crashSignals = useMemo(
    () =>
      signals.filter(
        (s) =>
          s.kind === "crash" ||
          s.kind === "blank_screen" ||
          s.kind === "stuck_spinner" ||
          s.kind === "layout_overflow" ||
          s.kind === "clipped_control" ||
          s.kind === "broken_image",
      ),
    [signals],
  );

  return (
    <section
      className="shrink-0 border-t border-border/80 bg-card/85"
      aria-label={gt("Test diagnostics")}
    >
      {/* Collapsed summary toggle bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex items-center gap-2 text-left font-medium text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronDownIcon className="size-3.5" /> : <ChevronUpIcon className="size-3.5" />}
          <TerminalIcon className="size-3" />
          <span>{gt("Diagnostics")}</span>
          <span
            className={cn(
              "rounded px-1.5 py-0.2 font-mono text-[10px]",
              consoleSignals.length > 0
                ? "bg-rose-500/15 text-rose-400"
                : "bg-muted text-muted-foreground",
            )}
          >
            {gt("Console")} ({consoleSignals.length})
          </span>
          <span
            className={cn(
              "rounded px-1.5 py-0.2 font-mono text-[10px]",
              networkSignals.length > 0
                ? "bg-amber-500/15 text-amber-400"
                : "bg-muted text-muted-foreground",
            )}
          >
            {gt("Network")} ({networkSignals.length})
          </span>
          <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
            {gt("Audits & Crashes")} ({crashSignals.length})
          </span>
        </button>

        {open && selectedStep ? (
          <label className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <input
              type="checkbox"
              checked={scopeToStep}
              onChange={(e) => setScopeToStep(e.target.checked)}
            />
            {gt("Step")} #{selectedStep.seq} {gt("only")}
          </label>
        ) : null}
      </div>

      {open ? (
        <div className="border-t border-border/60">
          <div
            role="tablist"
            aria-label={gt("Diagnostic views")}
            className="flex items-center gap-1 border-b border-border/50 px-2.5 py-1 text-[11px]"
          >
            {(
              [
                ["console", `${gt("Console")} (${consoleSignals.length})`],
                ["network", `${gt("Network")} (${networkSignals.length})`],
                ["crashes", `${gt("Audits / Crashes")} (${crashSignals.length})`],
                ["a11y", gt("DOM / A11y Tree")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "rounded px-2 py-0.5 text-[11px]",
                  tab === id
                    ? "bg-secondary font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-48 overflow-y-auto p-2.5 text-[11px]">
            {tab === "console" ? (
              <SignalList signals={consoleSignals} onOpenWorkspaceFile={onOpenWorkspaceFile} />
            ) : tab === "network" ? (
              <SignalList signals={networkSignals} onOpenWorkspaceFile={onOpenWorkspaceFile} />
            ) : tab === "crashes" ? (
              <SignalList signals={crashSignals} onOpenWorkspaceFile={onOpenWorkspaceFile} />
            ) : evidence?.a11ySnapshot ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-foreground/90">
                {evidence.a11ySnapshot}
              </pre>
            ) : (
              <div className="text-muted-foreground">
                {gt("Select a captured step to inspect its redacted text ARIA/DOM tree.")}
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
    return <div className="text-muted-foreground">{gt("No signals recorded in this view.")}</div>;
  }
  return (
    <div className="space-y-1.5">
      {props.signals.map((sig) => (
        <div
          key={sig.id}
          className="rounded-md border border-border/70 bg-background/80 p-2 font-mono text-[10.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "font-semibold",
                sig.severity === "blocker"
                  ? "text-rose-400"
                  : sig.severity === "high"
                    ? "text-amber-400"
                    : "text-sky-400",
              )}
            >
              [{sig.kind}] {sig.message}
            </span>
            <span className="shrink-0 text-[10px] text-muted-foreground">{sig.routeOrScreen}</span>
          </div>

          {sig.request?.bodySnippet ? (
            <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-muted/40 p-1.5 text-[10px] text-muted-foreground">
              {sig.request.bodySnippet}
            </pre>
          ) : null}

          {sig.stackFrames.length > 0 ? (
            <div className="mt-1 space-y-0.5 border-l-2 border-border pl-2">
              {sig.stackFrames.slice(0, 6).map((frame, i) => (
                <div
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
                      className="underline decoration-emerald-500/60 underline-offset-2 hover:text-emerald-400"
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
