import type { TesterNotice, TesterState } from "@t3tools/contracts";

/** How long a finished test stays in the notch. */
export const DONE_NOTICE_MS = 10 * 60_000;

/** What the notch and the thread say about a thread's test, or null when there's nothing to say. */
export function noticeFor(
  threadId: string,
  state: TesterState,
  billing: TesterNotice["billing"],
  now: number,
): TesterNotice | null {
  const run = state.runs.find((r) => r.id === state.activeRunId) ?? state.runs[0];
  if (!run) return null;
  const active = run.id === state.activeRunId;
  if (!active && (run.finishedAt === null || now - run.finishedAt > DONE_NOTICE_MS)) return null;
  // A test the person stopped needs no announcing.
  if (!active && run.outcome === "cancelled") return null;
  const startedByAgent = run.setup.startedBy === "agent";
  const checks = run.checks ?? [];
  return {
    threadId: threadId as TesterNotice["threadId"],
    kind: !active ? "done" : run.phase === "paused_human" ? "needs-you" : "running",
    startedByAgent,
    detail: run.phase === "paused_human" ? (run.takeover?.message ?? run.phaseDetail) : "",
    requestId: null,
    billing: startedByAgent ? billing : null,
    checksDone: checks.filter((c) => c.result !== "waiting" && c.result !== "running").length,
    checksTotal: checks.length,
    bugs: run.tickets.filter(
      (t) => t.confidence === "confirmed" && t.status !== "fixed" && t.status !== "dismissed",
    ).length,
    at: run.finishedAt ?? run.startedAt,
  };
}
