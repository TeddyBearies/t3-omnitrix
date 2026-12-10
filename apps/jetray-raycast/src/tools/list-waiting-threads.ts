import { runningThreads, waitingThreads } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "../client";

/** @jetray Raycast AI Tool: returns active running & waiting T3 threads. */
export default async function listWaitingThreadsTool() {
  const shell = await createJetrayClient().getShell();
  return {
    waiting: waitingThreads(shell).map((t) => ({
      id: t.id,
      title: t.title,
      branch: t.branch,
      needsDecision: (t.pendingRequestCount ?? 0) > 0,
      updatedAt: t.updatedAt,
    })),
    running: runningThreads(shell).map((t) => ({
      id: t.id,
      title: t.title,
      branch: t.branch,
      updatedAt: t.updatedAt,
    })),
  };
}
