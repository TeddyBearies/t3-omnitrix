import type { BrainstormDesignCheck, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PackageCheckIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useBrainstormStore } from "~/brainstormStore";
import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  designChanges,
  designProblems,
  fixDesignPrompt,
  readDesignPrompt,
  undoChangesPrompt,
} from "./designCheck";
import { DesignCheckList } from "./DesignCheckList";

/**
 * Shown once a board's hand-off has been written: whether the app holds what was handed off,
 * and a way to give the folder to another chat or model.
 */
export function HandoffBar({
  environmentId,
  projectId,
  threadId,
  cwd,
  folder,
  busy,
  expectsDesign,
  onBuildNew,
  onFix,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** The chat whose build is checked. */
  readonly threadId: ThreadId | null;
  /** Where the board's chat works: its worktree, else the project. */
  readonly cwd: string;
  readonly folder: string;
  readonly busy: boolean;
  /** The board holds a MagicPath design, so there should be something to check against. */
  readonly expectsDesign: boolean;
  readonly onBuildNew: () => void;
  readonly onFix: (prompt: string) => void;
}) {
  const file = useEnvironmentQuery(
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath: `${folder}/HANDOFF.md`, allowMissing: true },
    }),
  );
  const { refresh } = file;
  const gt = useGT();
  const hidden = useBrainstormStore((state) => state.hiddenHandoffs);
  const checkBuild = useAtomCommand(serverEnvironment.brainstormCheckBuild, {
    reportFailure: false,
  });
  const [check, setCheck] = useState<BrainstormDesignCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const written = file.data !== null && file.data.exists !== false;

  const runCheck = useStableCallback(() =>
    checkBuild({ environmentId, input: { projectId, threadId, folder } }).then((result) =>
      setCheck(result._tag === "Success" ? result.value : null),
    ),
  );
  const checkAgain = async () => {
    setChecking(true);
    await runCheck();
    setChecking(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- looks for the file again when the agent stops
  useEffect(() => {
    if (!busy) refresh();
  }, [busy, refresh]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- compares the files once the agent stops
  useEffect(() => {
    if (!busy && written) void runCheck();
  }, [busy, written, runCheck]);

  if (busy || file.data === null || file.data.exists === false) return null;
  // The size stands in for a version: a hand-off written again shows its notice again.
  const key = `${cwd}/${folder}:${file.data.byteLength}`;
  if (hidden.includes(key)) return null;

  const total = check?.files.length ?? 0;
  const problems = check === null ? [] : designProblems(check);
  const changes = check === null ? [] : designChanges(check);
  const formatted = check?.files.filter((entry) => entry.state === "formatted").length ?? 0;
  const notBuilt =
    total > 0 && problems.length === total && problems.every((entry) => entry.state === "missing");
  const differing = [...problems, ...changes];
  // Putting the saved files back would undo a newer design, so that is not offered.
  const outdated = check?.outdated ?? [];
  // Without the saved list, a screen the AI never opened would go unnoticed.
  const partial = check?.basis === "read";
  const summary = notBuilt
    ? gt(
        "{count, plural, one {{count} design file is not in the app yet} other {{count} design files are not in the app yet}}",
        { count: total },
      )
    : problems.length > 0
      ? gt(
          "{total, plural, one {The design file differs} other {{count} of {total} design files differ}}",
          { count: problems.length, total },
        )
      : changes.length > 0
        ? gt(
            "{count, plural, one {Design check passed with {count} change by the AI} other {Design check passed with {count} changes by the AI}}",
            { count: changes.length },
          )
        : partial
          ? gt(
              "{count, plural, one {{count} file matches, but only what the AI opened was checked} other {{count} files match, but only what the AI opened was checked}}",
              { count: total },
            )
          : formatted > 0
            ? gt(
                "{count, plural, one {Design check passed: only formatting differs in {count} file} other {Design check passed: only formatting differs in {count} files}}",
                { count: formatted },
              )
            : gt(
                "{count, plural, one {Design check passed: {count} file} other {Design check passed: {count} files}}",
                { count: total },
              );
  return (
    <div
      ref={keepClearOfWatch}
      className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-3 py-1.5 text-xs"
    >
      <PackageCheckIcon aria-hidden className="size-4 shrink-0 text-success" />
      <span className="min-w-40 flex-1 truncate">
        <span className="font-medium">
          <T>Hand-off ready</T>
        </span>{" "}
        <span className="text-muted-foreground">{folder}</span>
      </span>
      {expectsDesign && check?.basis === "none" ? (
        <>
          <span role="status" className="font-medium text-warning-foreground">
            <T>Design not checked: nothing to compare against</T>
          </span>
          <Button size="xs" variant="outline" onClick={() => onFix(readDesignPrompt(folder))}>
            <T>Ask AI to check</T>
          </Button>
        </>
      ) : null}
      {total > 0 ? (
        <span
          role="status"
          className={cn(
            "font-medium",
            notBuilt
              ? ""
              : differing.length > 0 || partial
                ? "text-warning-foreground"
                : "text-success",
          )}
        >
          {summary}
        </span>
      ) : null}
      {total > 0 && partial && differing.length > 0 ? (
        <span className="text-muted-foreground">
          <T>Only what the AI opened was checked</T>
        </span>
      ) : null}
      {differing.length > 0 && !notBuilt ? (
        <>
          <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <T>Hide</T> : <T>Show</T>}
          </Button>
          {outdated.length > 0 ? null : problems.length > 0 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => onFix(fixDesignPrompt(problems, folder))}
            >
              <T>Ask AI to fix</T>
            </Button>
          ) : (
            <Button
              size="xs"
              variant="outline"
              onClick={() => onFix(undoChangesPrompt(changes, folder))}
            >
              <T>Undo the changes</T>
            </Button>
          )}
        </>
      ) : null}
      {outdated.length > 0 ? (
        <span className="text-warning-foreground">
          {gt("{names} changed on MagicPath after it was saved. Press Build it to save it again.", {
            names: outdated.join(", "),
          })}
        </span>
      ) : null}
      {total > 0 ? (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Check the design files again")}
          disabled={checking}
          onClick={() => void checkAgain()}
        >
          <RefreshCwIcon className={cn(checking && "animate-spin")} />
        </Button>
      ) : null}
      <Button size="xs" variant="outline" onClick={onBuildNew}>
        <T>Build in a new chat</T>
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt("Dismiss")}
        onClick={() => useBrainstormStore.getState().hideHandoff(key)}
      >
        <XIcon />
      </Button>
      {open && differing.length > 0 && !notBuilt ? <DesignCheckList files={differing} /> : null}
    </div>
  );
}
