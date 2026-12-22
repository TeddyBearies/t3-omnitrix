import type { LoopRecord, TesterRun } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AlertTriangleIcon, CheckIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export interface TesterLoopStripProps {
  readonly run: TesterRun | null;
  readonly activeLoopFilter: number | null;
  readonly busy: boolean;
  readonly onSelectLoop: (loopIndex: number | null) => void;
  readonly onUndoFix: (loopIndex: number, selectedPaths?: ReadonlyArray<string>) => Promise<void>;
}

/**
 * Multi-loop progression bar with per-loop Fixed / Open / New / Regressed deltas,
 * circuit-breaker halt explanations, and safe Undo Fix (including shared-worktree
 * conflict review modal).
 */
export function TesterLoopStrip(props: TesterLoopStripProps) {
  const gt = useGT();
  const { run, activeLoopFilter, busy, onSelectLoop, onUndoFix } = props;
  const [conflictLoop, setConflictLoop] = useState<LoopRecord | null>(null);
  const [selectedConflictPaths, setSelectedConflictPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  if (!run) return null;
  const hasMultipleLoops = run.setup.maxLoops > 1 || run.loops.length > 1;
  const hasUndoOrHalt = run.loops.some(
    (l) => l.undo.status !== "unavailable" || Boolean(l.haltReason),
  );
  if (!hasMultipleLoops && !hasUndoOrHalt) return null;

  const currentLoop =
    run.loops.find((l) => l.loopIndex === (activeLoopFilter ?? run.activeLoop)) ??
    run.loops.at(-1) ??
    null;

  const openUndo = async (loop: LoopRecord) => {
    if (loop.undo.status === "conflict") {
      setConflictLoop(loop);
      setSelectedConflictPaths(new Set());
      return;
    }
    await onUndoFix(loop.loopIndex);
  };

  return (
    <div className="shrink-0 border-b border-border/70 bg-muted/20 px-2.5 py-1.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-foreground">
            {gt("Loop")} {run.activeLoop}/{run.setup.maxLoops}
          </span>

          {run.loops.map((loop) => {
            const selected = activeLoopFilter === loop.loopIndex;
            return (
              <button
                key={loop.loopIndex}
                type="button"
                onClick={() => onSelectLoop(selected ? null : loop.loopIndex)}
                className={cn(
                  "flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] transition-colors",
                  selected
                    ? "border-primary bg-primary/15 text-foreground"
                    : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="font-mono font-semibold">L{loop.loopIndex}</span>
                {loop.fixedCount > 0 ? (
                  <span className="text-emerald-400">✓{loop.fixedCount}</span>
                ) : null}
                {loop.openCount > 0 ? (
                  <span className="text-rose-400">●{loop.openCount}</span>
                ) : null}
                {loop.regressedCount > 0 ? (
                  <span className="text-amber-400">↺{loop.regressedCount}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Undo fix control for the selected / latest loop */}
        {currentLoop && currentLoop.undo.status !== "unavailable" ? (
          <div className="flex items-center gap-1.5">
            {currentLoop.undo.status === "applied" ? (
              <span className="inline-flex items-center gap-1 text-[10.5px] text-emerald-400">
                <CheckIcon className="size-3" />
                {gt("Fix undone")}
              </span>
            ) : (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void openUndo(currentLoop)}
                className={cn(
                  "h-6 gap-1 px-2 text-[10.5px]",
                  currentLoop.undo.status === "conflict" &&
                    "border-amber-500/50 text-amber-300",
                )}
              >
                <RotateCcwIcon className="size-3" />
                {currentLoop.undo.status === "conflict"
                  ? gt("Review changes to undo")
                  : `${gt("Undo L")}${currentLoop.loopIndex} ${gt("fix")}`}
              </Button>
            )}
          </div>
        ) : null}
      </div>

      {/* Circuit-breaker halt notice */}
      {currentLoop?.haltReason ? (
        <div className="mt-1.5 flex items-center gap-1.5 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10.5px] text-amber-300">
          <AlertTriangleIcon className="size-3.5 shrink-0" />
          <span>{currentLoop.haltReason}</span>
        </div>
      ) : null}

      {/* Shared-worktree Undo Conflict Review Modal */}
      {conflictLoop ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={gt("Review changes to undo")}
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-card p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {gt("Review changes to undo")} (Loop {conflictLoop.loopIndex})
              </h3>
              <button
                type="button"
                aria-label={gt("Close")}
                onClick={() => setConflictLoop(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{conflictLoop.undo.summary}</p>

            <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
              {conflictLoop.undo.conflicts.map((conflict) => {
                const checked = selectedConflictPaths.has(conflict.path);
                return (
                  <div
                    key={conflict.path}
                    className="rounded-lg border border-border/80 bg-background p-2.5 text-xs"
                  >
                    <label className="flex items-center gap-2 font-mono font-semibold text-foreground">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedConflictPaths((prev) => {
                            const next = new Set(prev);
                            if (next.has(conflict.path)) next.delete(conflict.path);
                            else next.add(conflict.path);
                            return next;
                          });
                        }}
                      />
                      <span>{conflict.path}</span>
                    </label>
                    <p className="mt-0.5 text-[11px] text-amber-300">{conflict.reason}</p>
                    {conflict.proposedDiff ? (
                      <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-zinc-950 p-1.5 font-mono text-[10px] text-zinc-300">
                        {conflict.proposedDiff}
                      </pre>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <Button size="xs" variant="ghost" onClick={() => setConflictLoop(null)}>
                {gt("Keep Current Files")}
              </Button>
              <Button
                size="xs"
                variant="destructive"
                disabled={busy || selectedConflictPaths.size === 0}
                onClick={async () => {
                  const targetLoop = conflictLoop.loopIndex;
                  const paths = [...selectedConflictPaths];
                  setConflictLoop(null);
                  await onUndoFix(targetLoop, paths);
                }}
              >
                {gt("Undo Selected")} ({selectedConflictPaths.size})
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
