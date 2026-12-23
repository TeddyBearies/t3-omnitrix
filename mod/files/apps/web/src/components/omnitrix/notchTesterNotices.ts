import type { DesktopOmnitrixThreadSummary, TesterNotice } from "@t3tools/contracts";

/** A finished test stays on its thread this long. */
const DONE_SHOWN_MS = 10 * 60_000;

function testerLine(notice: TesterNotice): string {
  if (notice.kind === "ask") return "Your agent wants to run a test";
  if (notice.kind === "needs-you") return "Test needs you";
  if (notice.kind === "running") {
    const next = Math.min(notice.checksDone + 1, notice.checksTotal);
    return notice.checksTotal ? `Testing ${next} of ${notice.checksTotal}` : "Testing the app";
  }
  if (notice.bugs === 0) return "Test finished";
  return notice.bugs === 1 ? "1 bug found" : `${notice.bugs} bugs found`;
}

/** Puts each thread's test on its notch row, with the ones that need you first. */
export function withTesterNotices(
  threads: ReadonlyArray<DesktopOmnitrixThreadSummary>,
  notices: ReadonlyArray<TesterNotice>,
  environmentId: string | null,
  now: number,
): DesktopOmnitrixThreadSummary[] {
  const byThread = new Map(notices.map((notice) => [String(notice.threadId), notice]));
  const marked = threads.map((thread) => {
    const notice = thread.environmentId === environmentId ? byThread.get(thread.id) : undefined;
    if (!notice) return thread;
    // What the chat itself is waiting on or doing comes before an old test result.
    if (notice.kind === "done") {
      const busy = thread.status === "running" || thread.status === "waiting";
      return busy || now - notice.at > DONE_SHOWN_MS
        ? thread
        : { ...thread, statusLine: testerLine(notice) };
    }
    if (notice.kind === "running") {
      return thread.status === "waiting"
        ? thread
        : { ...thread, status: "running" as const, statusLine: testerLine(notice) };
    }
    if (thread.pendingRequestKind) return thread;
    return {
      ...thread,
      status: "waiting" as const,
      statusLine: testerLine(notice),
      pendingRequestSummary: `${testerLine(notice)}. Open the thread to answer.`,
    };
  });
  return marked.toSorted((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
}
