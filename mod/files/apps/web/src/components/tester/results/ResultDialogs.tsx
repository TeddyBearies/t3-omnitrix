import type {
  LoopRecord,
  TesterCommand,
  TesterCommandResult,
  TesterExportFormat,
  TesterExportResult,
  TesterRun,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { Segments } from "../parts";

type RunCommand = (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;

/** Shows each file before anything is written to the project. */
export function SaveTestsDialog(props: {
  readonly run: TesterRun;
  readonly bugIds: ReadonlyArray<string>;
  readonly onCommand: RunCommand;
  readonly onClose: () => void;
  readonly onSaved: (result: TesterExportResult) => void;
}) {
  const gt = useGT();
  const { run, bugIds, onCommand } = props;
  const formats = run.capabilities.exportFormats;
  const [format, setFormat] = useState<TesterExportFormat>(formats[0] ?? "playwright");
  const [loaded, setLoaded] = useState<{
    readonly format: TesterExportFormat;
    readonly result: TesterExportResult | null;
  } | null>(null);
  const preview = loaded?.format === format ? loaded.result : null;
  const [saving, setSaving] = useState(false);
  const names: Record<TesterExportFormat, string> = {
    playwright: "Playwright",
    "vision-yaml": gt("AI tester"),
    maestro: "Maestro",
  };

  const exportAs = useStableCallback(async (as: TesterExportFormat, writeToWorkspace: boolean) => {
    const result = await onCommand({
      _tag: "exportRegression",
      runId: run.id,
      format: as,
      ticketIds: [...bugIds],
      writeToWorkspace,
    });
    return result?.exported ?? null;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the server for the file as it would be written, once per format; a late answer is dropped.
  useEffect(() => {
    let current = true;
    void exportAs(format, false).then((result) => {
      if (current) setLoaded({ format, result });
    });
    return () => {
      current = false;
    };
  }, [format, exportAs]);

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{gt("Save as tests")}</DialogTitle>
          <DialogDescription>
            {gt("Keeps these bugs from coming back unnoticed.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {formats.length > 1 ? (
            <Segments
              label={gt("Kind of test")}
              value={format}
              onChange={setFormat}
              options={formats.map((value) => ({ value, label: names[value] }))}
            />
          ) : null}
          {preview ? (
            <div className="space-y-1.5">
              <p className="break-all font-mono text-muted-foreground text-xs">
                {preview.relativePath}
              </p>
              <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-foreground text-xs">
                {preview.content}
              </pre>
            </div>
          ) : (
            <Spinner className="mx-auto" size="lg" tone="muted" />
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {gt("Cancel")}
          </Button>
          <Button
            disabled={!preview || saving}
            onClick={async () => {
              setSaving(true);
              const saved = await exportAs(format, true);
              setSaving(false);
              if (saved) props.onSaved(saved);
            }}
          >
            {gt("Save to project")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Files that changed after the fix. Only the ones the person picks are put back. */
export function UndoFixDialog(props: {
  readonly loop: LoopRecord;
  readonly busy: boolean;
  readonly onUndo: (paths: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { loop } = props;
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{gt("These files changed since the fix")}</DialogTitle>
          <DialogDescription>
            {gt("Pick the ones to put back. Newer changes in them are lost.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="space-y-3">
            {loop.undo.conflicts.map((conflict) => (
              <li key={conflict.path} className="space-y-1.5">
                <label className="flex items-start gap-2.5">
                  <Checkbox
                    checked={picked.has(conflict.path)}
                    onCheckedChange={(checked) => {
                      const next = new Set(picked);
                      if (checked) next.add(conflict.path);
                      else next.delete(conflict.path);
                      setPicked(next);
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block break-all font-mono text-foreground text-sm">
                      {conflict.path}
                    </span>
                    <span className="block text-muted-foreground text-xs">{conflict.reason}</span>
                  </span>
                </label>
                {conflict.proposedDiff ? (
                  <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-foreground text-xs">
                    {conflict.proposedDiff}
                  </pre>
                ) : null}
              </li>
            ))}
          </ul>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {gt("Keep my files")}
          </Button>
          <Button
            variant="destructive"
            disabled={props.busy || picked.size === 0}
            onClick={() => props.onUndo([...picked])}
          >
            {gt("Put back {count, plural, one {# file} other {# files}}", { count: picked.size })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
