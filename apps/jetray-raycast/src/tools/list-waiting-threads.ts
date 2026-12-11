import { runningThreads, waitingThreads } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "../lib/client";

export default async function listWaitingThreadsTool() {
  const client = createJetrayClient();
  const shell = await client.getShell();
  const projectMap = new Map(shell.projects.map((p) => [p.id, p.title]));
  const waiting = waitingThreads(shell).slice(0, 12);
  const running = runningThreads(shell).slice(0, 8);
  return {
    waitingCount: waiting.length,
    runningCount: running.length,
    waiting: waiting.map((t) => ({
      id: t.id,
      title: t.title,
      project: projectMap.get(t.projectId) ?? "Workspace",
      pendingRequestCount: t.pendingRequestCount ?? 0,
      pendingRequestId: t.pendingRuntimeRequest?.id ?? null,
      updatedAt: t.updatedAt,
      deepLink: `t3omnitrix://thread/${encodeURIComponent(t.id)}`,
    })),
    running: running.map((t) => ({
      id: t.id,
      title: t.title,
      project: projectMap.get(t.projectId) ?? "Workspace",
      updatedAt: t.updatedAt,
      deepLink: `t3omnitrix://thread/${encodeURIComponent(t.id)}`,
    })),
  };
}
