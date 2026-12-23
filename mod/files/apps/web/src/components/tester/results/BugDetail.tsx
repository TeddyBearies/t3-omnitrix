import type { BugTicket, TesterEvidenceResult } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { Field, MoreOptions } from "../parts";
import { severityLabel } from "../testerRun.logic";

export function BugDetail(props: {
  readonly bug: BugTicket;
  readonly position: number;
  readonly total: number;
  readonly evidence: TesterEvidenceResult | null;
  readonly onLoadEvidence: (seq: number) => void;
  readonly onSeeStep: (seq: number) => void;
  readonly onSaveNote: (note: string) => void;
  readonly onOpenFile: (path: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { bug, evidence, onLoadEvidence } = props;
  const [note, setNote] = useState(bug.userNote ?? "");
  const step = bug.screenshotStepSeq ?? bug.evidenceAt?.stepSeq ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the server for this bug's picture when the bug opens; it is cached per step.
  useEffect(() => {
    if (step !== null) onLoadEvidence(step);
  }, [step, onLoadEvidence]);

  const picture = evidence?.afterBase64 ?? evidence?.beforeBase64 ?? null;
  const why = [
    ...bug.failedRequests.map((request) =>
      gt("{method} {url} failed ({status})", {
        method: request.method,
        url: request.url,
        status: request.status,
      }),
    ),
    ...bug.consoleErrors.slice(0, 2),
  ];
  const facts = [
    { label: gt("Expected"), text: bug.expected },
    { label: gt("Got"), text: bug.actual },
    { label: gt("Why"), text: why.join("\n") },
    { label: gt("Where"), text: bug.routeOrScreen === "/" ? gt("Home page") : bug.routeOrScreen },
    { label: gt("Screens"), text: bug.viewports ? gt("Desktop and phone") : "" },
  ].filter((fact) => fact.text.trim());
  const files = bug.stackFrames.filter((frame) => frame.workspaceRelative && !frame.ignored);

  return (
    <article className="space-y-4">
      <header>
        <p className="text-muted-foreground text-sm">
          {props.position > 0
            ? gt("Bug {position} of {total}, {severity}", {
                position: props.position,
                total: props.total,
                severity: severityLabel(bug.severity, resolve).toLowerCase(),
              })
            : severityLabel(bug.severity, resolve)}
        </p>
        <h3 className="mt-0.5 font-semibold text-foreground text-lg leading-snug">{bug.title}</h3>
        {bug.confidence === "suspected" ? (
          <p className="mt-1 text-sm text-warning-foreground">
            {gt("Juryrigg isn't sure about this one. Compare Expected and Got before you fix it.")}
          </p>
        ) : null}
      </header>

      {picture ? (
        <img
          src={`data:${evidence?.mime ?? "image/jpeg"};base64,${picture}`}
          alt={gt("The app when the bug showed up")}
          className="max-h-72 w-full rounded-lg border border-border bg-muted/40 object-contain"
        />
      ) : null}

      <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
        {facts.map((fact) => (
          <div key={fact.label} className="contents">
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="whitespace-pre-wrap break-words text-foreground">{fact.text}</dd>
          </div>
        ))}
      </dl>
      {bug.unverifiedReason ? (
        <p className="text-muted-foreground text-sm">{bug.unverifiedReason}</p>
      ) : null}

      {step !== null ? (
        <Button size="sm" variant="outline" onClick={() => props.onSeeStep(step)}>
          {gt("See the moment it failed")}
        </Button>
      ) : null}

      <div>
        {bug.reproSteps.length > 0 ? (
          <MoreOptions label={gt("Steps to repeat")}>
            <ol className="list-decimal space-y-1 ps-5 text-foreground text-sm">
              {bug.reproSteps.map((line, index) => (
                // Steps can repeat, and the list never reorders.
                // oxlint-disable-next-line react/no-array-index-key
                <li key={index}>{line}</li>
              ))}
            </ol>
          </MoreOptions>
        ) : null}
        {files.length > 0 || bug.stackTrace || bug.locatorContext?.playwrightLocator ? (
          <MoreOptions label={gt("Technical details")}>
            {files.length > 0 ? (
              <ul className="space-y-1">
                {files.slice(0, 6).map((frame) => (
                  <li key={`${frame.workspaceRelative}:${frame.line}`}>
                    <button
                      type="button"
                      onClick={() => props.onOpenFile(frame.workspaceRelative!)}
                      className="break-all rounded text-left font-mono text-foreground text-xs underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      {frame.workspaceRelative}
                      {frame.line === null ? "" : `:${frame.line}`}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {bug.locatorContext?.playwrightLocator ? (
              <p className="break-all font-mono text-muted-foreground text-xs">
                {bug.locatorContext.playwrightLocator}
              </p>
            ) : null}
            {bug.stackTrace ? (
              <pre className="max-h-48 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-foreground text-xs">
                {bug.stackTrace}
              </pre>
            ) : null}
          </MoreOptions>
        ) : null}
        <MoreOptions label={gt("Add a note for your coding agent")} defaultOpen={note !== ""}>
          <Field label={gt("Note")}>
            {({ id }) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={4000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onBlur={() => {
                  if (note.trim() !== (bug.userNote ?? "")) props.onSaveNote(note.trim());
                }}
              />
            )}
          </Field>
        </MoreOptions>
      </div>
    </article>
  );
}
