import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PackageCheckIcon, XIcon } from "lucide-react";
import { useEffect } from "react";

import { useBrainstormStore } from "~/brainstormStore";
import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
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
  const gt = useGT();
  const hidden = useBrainstormStore((state) => state.hiddenHandoffs);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- looks for the file again when the agent stops
  useEffect(() => {
    if (!busy) refresh();
  }, [busy, refresh]);

  if (busy || file.data === null || file.data.exists === false) return null;
  // The size stands in for a version: a hand-off written again shows its notice again.
  const key = `${cwd}/${folder}:${file.data.byteLength}`;
  if (hidden.includes(key)) return null;
  return (
    <div
      ref={keepClearOfWatch}
      className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-3 py-1.5 text-xs"
    >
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
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt("Dismiss")}
        onClick={() => useBrainstormStore.getState().hideHandoff(key)}
      >
        <XIcon />
      </Button>
    </div>
  );
}
