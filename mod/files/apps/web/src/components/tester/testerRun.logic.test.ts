import { describe, expect, it } from "vite-plus/test";

import { bugFixture, runFixture } from "./tester.test-fixtures";
import {
  fixingLoop,
  groupBugs,
  openBugs,
  remainingSetup,
  resolveTesterView,
  retestResult,
  runHeadline,
} from "./testerRun.logic";

const countdown = {
  runId: "run-1",
  loopIndex: 1,
  ticketIds: [],
  queuedTicketIds: [],
  endsAt: 0,
  destination: "active-thread" as const,
};
const waiting = (reason: "user_requested" | "agent_approval" | "model_unavailable") => ({
  reason,
  message: "",
  owner: "human" as const,
  capturePaused: false,
});

describe("resolveTesterView", () => {
  it("puts every phase on one screen", () => {
    const view = (extra: Parameters<typeof runFixture>[0]) => resolveTesterView(runFixture(extra));
    expect(resolveTesterView(null)).toBe("setup");
    expect(view({ phase: "preflight" })).toBe("watch");
    expect(view({ phase: "running" })).toBe("watch");
    expect(view({ phase: "paused_human", takeover: waiting("model_unavailable") })).toBe("watch");
    expect(view({ phase: "paused_human", takeover: waiting("agent_approval") })).toBe("results");
    expect(view({ phase: "triaging" })).toBe("watch");
    expect(view({ phase: "triaging", autoCountdown: countdown })).toBe("results");
    expect(view({ phase: "fixing" })).toBe("results");
    expect(view({ phase: "waiting_rebuild" })).toBe("results");
    expect(view({ phase: "completed" })).toBe("results");
    expect(view({ phase: "halted" })).toBe("results");
  });
});

describe("bugs", () => {
  it("keeps opinions and setup trouble out of the confirmed ones, worst first", () => {
    const bugs = [
      bugFixture("low", { severity: "low" }),
      bugFixture("maybe", { confidence: "suspected" }),
      bugFixture("blocker", { severity: "blocker" }),
      bugFixture("flake", { category: "setup_flake" }),
      bugFixture("done", { status: "fixed" }),
      bugFixture("no", { status: "dismissed" }),
    ];
    const groups = groupBugs(bugs);
    expect(groups.confirmed.map((bug) => bug.id)).toEqual(["blocker", "low"]);
    expect(groups.worthALook.map((bug) => bug.id)).toEqual(["maybe"]);
    expect(groups.couldNotCheck.map((bug) => bug.id)).toEqual(["flake"]);
    expect(openBugs(runFixture({ tickets: bugs })).map((bug) => bug.id)).toEqual([
      "blocker",
      "low",
      "maybe",
    ]);
  });

  it("only judges a fix once it was tested again", () => {
    const sent = bugFixture("bug", { status: "open", sentInLoop: 1 });
    expect(retestResult(sent, runFixture())).toBeNull();
    const retested = runFixture({ activeLoop: 2 });
    expect(retestResult(sent, { ...retested, phase: "running" })).toBeNull();
    expect(retestResult(sent, retested)).toBe("unconfirmed");
    expect(retestResult({ ...sent, lastSeenLoop: 2 }, retested)).toBe("still-broken");
    expect(retestResult({ ...sent, status: "regressed" }, retested)).toBe("broke-again");
    expect(retestResult({ ...sent, status: "fixed" }, retested)).toBe("fixed");
  });
});

describe("the result", () => {
  it("only calls a bug found when it was confirmed", () => {
    const sure = bugFixture("sure");
    const unsure = bugFixture("unsure", { confidence: "suspected" });
    const title = (tickets: ReadonlyArray<typeof sure>) =>
      runHeadline(runFixture({ outcome: "findings", tickets: [...tickets] })).title;
    expect(title([unsure])).toBe("1 possible bug");
    expect(title([sure, unsure])).toBe("2 bugs found");
  });

  it("never calls an open search or an unfinished test a pass", () => {
    expect(runHeadline(runFixture())).toMatchObject({ tone: "good", title: "Both checks passed" });
    expect(runHeadline(runFixture({ outcome: "no_findings" }))).toMatchObject({
      title: "No problems found",
      detail: expect.stringContaining("isn't proof"),
    });
    const limited = runFixture({
      phase: "halted",
      outcome: "incomplete",
      phaseDetail: "Stopped at your 10-minute limit.",
      checks: [
        { id: "check-1-desktop", title: "Apply a coupon", result: "passed" },
        { id: "check-2-desktop", title: "Empty the cart", result: "not-reached" },
      ],
    });
    expect(runHeadline(limited)).toEqual({
      tone: "attention",
      title: "Couldn't finish",
      detail: "Stopped at your 10-minute limit. 1 of 2 checks done.",
    });
  });

  it("keeps going with only the checks that are left", () => {
    expect(remainingSetup(runFixture())).toBeNull();
    const stopped = runFixture({
      checks: [
        { id: "check-1-desktop", title: "Apply a coupon (desktop)", result: "passed" },
        { id: "check-1-mobile-web", title: "Apply a coupon (phone)", result: "passed" },
        { id: "check-2-desktop", title: "Empty the cart (desktop)", result: "blocked" },
        { id: "check-2-mobile-web", title: "Empty the cart (phone)", result: "not-reached" },
      ],
    });
    expect(remainingSetup(stopped)?.checks).toEqual(["Empty the cart"]);
  });

  it("finds the round being fixed even after the test itself ended", () => {
    const run = runFixture();
    expect(fixingLoop(run)).toBeNull();
    const working = {
      ...run,
      loops: run.loops.map((loop) => ({ ...loop, fixState: "working" as const })),
    };
    expect(fixingLoop(working)?.loopIndex).toBe(1);
  });
});
