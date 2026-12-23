import type { DesktopOmnitrixThreadSummary, TesterNotice } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { withTesterNotices } from "./notchTesterNotices";

const thread = (id: string, over: Partial<DesktopOmnitrixThreadSummary> = {}) =>
  ({
    id,
    environmentId: "env",
    status: "idle",
    statusLine: "Finished",
    pendingRequestKind: null,
    ...over,
  }) as DesktopOmnitrixThreadSummary;

const notice = (over: Partial<TesterNotice>) =>
  ({
    threadId: "b",
    kind: "running",
    checksDone: 1,
    checksTotal: 5,
    bugs: 0,
    at: 1_000,
    ...over,
  }) as TesterNotice;

const shown = (notices: TesterNotice[], threads = [thread("a"), thread("b")]) =>
  withTesterNotices(threads, notices, "env", 2_000).map(
    (t) => `${t.id}: ${t.status}, ${t.statusLine}`,
  );

describe("tests in the notch", () => {
  it("says which check it is on", () => {
    expect(shown([notice({})])).toEqual(["a: idle, Finished", "b: running, Testing 2 of 5"]);
  });

  it("puts a test that needs you first", () => {
    expect(shown([notice({ kind: "ask" })])[0]).toBe("b: waiting, Your agent wants to run a test");
  });

  it("counts the bugs of a finished test, but not over a working chat", () => {
    const done = notice({ kind: "done", bugs: 3 });
    expect(shown([done])[1]).toBe("b: idle, 3 bugs found");
    expect(shown([done], [thread("b", { status: "running" })])[0]).toBe("b: running, Finished");
  });

  it("leaves other machines' threads alone", () => {
    expect(shown([notice({})], [thread("b", { environmentId: "other" })])).toEqual([
      "b: idle, Finished",
    ]);
  });
});
