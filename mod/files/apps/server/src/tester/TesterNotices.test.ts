import type { TesterRun, TesterState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { DONE_NOTICE_MS, noticeFor } from "./TesterNotices.ts";

const run = (over: Partial<TesterRun>) =>
  ({
    id: "run-1",
    phase: "running",
    phaseDetail: "Clicking",
    outcome: null,
    startedAt: 0,
    finishedAt: null,
    setup: {},
    takeover: null,
    checks: [{ result: "passed" }, { result: "running" }, { result: "waiting" }],
    tickets: [
      { confidence: "confirmed", status: "new" },
      { confidence: "suspected", status: "new" },
    ],
    ...over,
  }) as unknown as TesterRun;

const state = (runs: TesterRun[], activeRunId: string | null) =>
  ({ runs, activeRunId }) as unknown as TesterState;

describe("what is said about a test outside its panel", () => {
  it("counts the checks of a running test", () => {
    expect(noticeFor("t", state([run({})], "run-1"), null, 1)).toMatchObject({
      kind: "running",
      checksDone: 1,
      checksTotal: 3,
      startedByAgent: false,
    });
  });

  it("says when it needs the person, and what for", () => {
    const paused = run({ phase: "paused_human", takeover: { message: "Sign in" } as never });
    expect(noticeFor("t", state([paused], "run-1"), null, 1)).toMatchObject({
      kind: "needs-you",
      detail: "Sign in",
    });
  });

  it("counts only proven bugs once done, then goes quiet", () => {
    const done = state([run({ phase: "completed", outcome: "findings", finishedAt: 1_000 })], null);
    expect(noticeFor("t", done, null, 2_000)).toMatchObject({ kind: "done", bugs: 1 });
    expect(noticeFor("t", done, null, 1_001 + DONE_NOTICE_MS)).toBeNull();
  });

  it("says nothing about a test the person stopped", () => {
    const stopped = state([run({ outcome: "cancelled", finishedAt: 1_000 })], null);
    expect(noticeFor("t", stopped, null, 2_000)).toBeNull();
  });
});
