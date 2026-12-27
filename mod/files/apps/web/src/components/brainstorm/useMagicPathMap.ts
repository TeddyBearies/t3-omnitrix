import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { mapPending } from "@t3tools/shared/brainstormPages";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import type { useBrainstormData } from "./useBrainstormData";

/**
 * Whether MagicPath is behind the map, and bringing it up to date. A paid plan is updated by
 * itself once the chat stops; a free one only when the user asks, since it spends their calls.
 */
export function useMagicPathMap({
  environmentId,
  projectId,
  data,
  busy,
  titleOf,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly data: ReturnType<typeof useBrainstormData>;
  readonly busy: boolean;
  /** The chat's title, or `null` when the chat is not loaded. */
  readonly titleOf: (threadId: ThreadId) => string | null;
}) {
  const gt = useGT();
  const run = useAtomCommand(serverEnvironment.brainstormUpdateMap, { reportFailure: false });
  const [updating, setUpdating] = useState(false);
  const pending = mapPending(data.design, data.projectThreadId, titleOf);
  const paid = data.design.quota?.unlimited === true;

  const update = useStableCallback(async () => {
    setUpdating(true);
    const result = await run({ environmentId, input: { projectId } });
    setUpdating(false);
    if (result._tag === "Success") return true;
    const failure = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt("MagicPath was not updated"),
      description: failure instanceof Error ? failure.message : "",
    });
    return false;
  });

  // Each state of the map is tried once, so one that cannot be drawn is not retried forever.
  const due =
    paid && (data.design.map?.auto ?? true) && !busy && pending !== null ? pending.key : null;
  const tried = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the map to MagicPath, outside the app
  useEffect(() => {
    if (due === null || tried.current === due) return;
    const timer = setTimeout(() => {
      tried.current = due;
      void update();
    }, 2_000);
    return () => clearTimeout(timer);
  }, [due, update]);

  return { pending, paid, updating, update };
}
