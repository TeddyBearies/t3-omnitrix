import type {
  BrainstormDoc,
  BrainstormOp,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { applyBoardOps } from "@t3tools/shared/brainstormBoard";
import { useRef, useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

const NO_ENTRIES: ReadonlyArray<{
  readonly threadId: ThreadId | null;
  readonly doc: BrainstormDoc;
}> = [];

interface Pending {
  readonly id: number;
  readonly threadId: ThreadId | null;
  readonly ops: ReadonlyArray<BrainstormOp>;
}

/** Changes stay on screen this long after the server accepts them, until its copy arrives. */
const SETTLE_MS = 1_500;

/**
 * A project's free-form boards, live from its server. `threadId: null` is the project's own.
 * A change shows at once and is sent in order; if the server refuses it, it disappears again.
 */
export function useBoards(environmentId: EnvironmentId, projectId: ProjectId) {
  const query = useEnvironmentQuery(
    serverEnvironment.brainstormCanvases({ environmentId, input: { projectId } }),
  );
  const command = useAtomCommand(serverEnvironment.brainstormEditDoc, { reportFailure: true });
  const [pending, setPending] = useState<ReadonlyArray<Pending>>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const sequence = useRef(0);
  const saved = query.data?.docs ?? NO_ENTRIES;

  let shown = saved;
  if (pending.length > 0) {
    const levels = new Map(saved.map((entry) => [entry.threadId, entry.doc]));
    for (const batch of pending) {
      levels.set(batch.threadId, applyBoardOps(levels.get(batch.threadId) ?? null, batch.ops));
    }
    shown = [...levels].map(([threadId, doc]) => ({ threadId, doc }));
  }

  /** `false` when the change was not saved; the failure has already been reported. */
  const edit = (threadId: ThreadId | null, ops: ReadonlyArray<BrainstormOp>): Promise<boolean> => {
    if (ops.length === 0) return Promise.resolve(true);
    sequence.current += 1;
    const batch: Pending = { id: sequence.current, threadId, ops };
    setPending((list) => [...list, batch]);
    const drop = () => setPending((list) => list.filter((entry) => entry.id !== batch.id));
    const run = queue.current.then(async () => {
      const result = await command({ environmentId, input: { projectId, threadId, ops } });
      if (result._tag === "Success") setTimeout(drop, SETTLE_MS);
      else drop();
      return result._tag === "Success";
    });
    queue.current = run.catch(() => false);
    return run;
  };

  const docFor = (threadId: ThreadId | null) =>
    shown.find((entry) => entry.threadId === threadId)?.doc ?? null;

  return {
    loaded: query.data !== null,
    error: query.error,
    entries: shown,
    projectThreadId: query.data?.projectThreadId ?? null,
    docFor,
    edit,
  };
}

export type Boards = ReturnType<typeof useBoards>;
