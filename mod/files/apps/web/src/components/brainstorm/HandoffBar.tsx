import type { EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { PackageCheckIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";

/** Shown once a board's hand-off has been written, so another chat or model can take it. */
export function HandoffBar({
  environmentId,
  cwd,
  folder,
  busy,
  onBuildNew,
}: {
  readonly environmentId: EnvironmentId;
  /** Where the board's chat works: its worktree, else the project. */
  readonly cwd: string;
  readonly folder: string;
  readonly busy: boolean;
  readonly onBuildNew: () => void;
}) {
  const file = useEnvironmentQuery(
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath: `${folder}/HANDOFF.md`, allowMissing: true },
    }),
  );
  const { refresh } = file;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- looks for the file again when the agent stops
  useEffect(() => {
    if (!busy) refresh();
  }, [busy, refresh]);

  if (busy || file.data === null || file.data.exists === false) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-3 py-1.5 text-xs">
      <PackageCheckIcon aria-hidden className="size-4 shrink-0 text-success" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">
          <T>Hand-off ready</T>
        </span>{" "}
        <span className="text-muted-foreground">{folder}</span>
      </span>
      <Button size="xs" variant="outline" onClick={onBuildNew}>
        <T>Build in a new chat</T>
      </Button>
    </div>
  );
}
