import { describe, expect, it } from "vite-plus/test";

import {
  NOTCH_RECENT_LIMIT,
  buildNotchThreadSummaries,
  isNotchThreadHidden,
  isNotchThreadUnseen,
  notchStatusLine,
  omnitrixConnectionLabel,
  selectNotchThreads,
  summarizeOmnitrixActivity,
  type NotchThreadShell,
} from "./notchThreadSummary";

it("reports actual connection progress without masking a connected environment", () => {
  expect(omnitrixConnectionLabel(["connected"])).toBeNull();
  expect(omnitrixConnectionLabel(["reconnecting", "connected"])).toBeNull();
  expect(omnitrixConnectionLabel(["available"])).toBeNull();
  expect(omnitrixConnectionLabel(["connecting"])).toBe("Connecting…");
  expect(omnitrixConnectionLabel(["reconnecting", "offline"])).toBe("Reconnecting…");
  expect(omnitrixConnectionLabel(["offline"])).toBe("Offline");
});

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

function shell(id: string, patch: Partial<Record<string, unknown>> = {}): NotchThreadShell {
  return {
    id,
    environmentId: "env",
    projectId: "p1",
    title: `Thread ${id}`,
    lineage: { relationshipToParent: null, sideChat: false },
    delegatedFrom: null,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    runtime: null,
    latestRun: null,
    updatedAt: iso(30),
    branch: null,
    lastVisitedAt: iso(0),
    providerInstanceId: "codex",
    source: null,
    ...patch,
  } as unknown as NotchThreadShell;
}

const running = {
  status: "running",
  activeRunId: "r1",
  providerInstanceId: "codex",
  providerName: null,
  lastError: null,
  updatedAt: iso(1),
  activityStartedAt: iso(3),
};

it("counts work across the whole list and counts a delegated run with its parent once", () => {
  const delegatedFrom = { environmentId: "env", threadId: "parent", title: "Parent" };
  const threads = [
    ...Array.from({ length: 25 }, (_, index) =>
      shell(String(index), { hasPendingUserInput: true }),
    ),
    shell("parent", { runtime: running }),
    shell("child", { runtime: running, delegatedFrom }),
    shell("child-approval", { hasPendingApprovals: true, delegatedFrom }),
    shell("another", { runtime: running }),
  ];
  expect(summarizeOmnitrixActivity(threads)).toEqual({
    activeCount: 1,
    waitingCount: 26,
    questionCount: 25,
    unseenResultCount: 0,
  });
});
const finishedRun = (minutesAgo: number, status = "completed") => ({
  runId: "r1",
  status,
  requestedAt: iso(minutesAgo + 5),
  startedAt: iso(minutesAgo + 5),
  completedAt: iso(minutesAgo),
  assistantMessageId: null,
});

describe("notch thread selection", () => {
  it("hides settled, snoozed, archived, sub-agent and delegated threads", () => {
    expect(isNotchThreadHidden(shell("a", { settledOverride: "settled" }), NOW)).toBe(true);
    expect(isNotchThreadHidden(shell("b", { snoozedUntil: iso(-30) }), NOW)).toBe(true);
    expect(isNotchThreadHidden(shell("c", { archivedAt: iso(1) }), NOW)).toBe(true);
    expect(
      isNotchThreadHidden(shell("d", { lineage: { relationshipToParent: "subagent" } }), NOW),
    ).toBe(true);
    expect(isNotchThreadHidden(shell("e", { delegatedFrom: { threadId: "x" } }), NOW)).toBe(true);
    // A settled thread that asks for you comes back.
    expect(
      isNotchThreadHidden(
        shell("f", { settledOverride: "settled", hasPendingApprovals: true }),
        NOW,
      ),
    ).toBe(false);
    expect(isNotchThreadHidden(shell("g", { snoozedUntil: iso(30) }), NOW)).toBe(false);
  });

  it("puts waiting, running and unseen first, then the last few active threads", () => {
    const threads = [
      ...Array.from({ length: 8 }, (_, i) => shell(`idle${i}`, { updatedAt: iso(100 + i) })),
      shell("run", { runtime: running, updatedAt: iso(50) }),
      shell("wait", { hasPendingUserInput: true, updatedAt: iso(200) }),
      shell("unseen", { latestRun: finishedRun(10), lastVisitedAt: iso(20), updatedAt: iso(10) }),
      shell("settled", { settledOverride: "settled", updatedAt: iso(1) }),
    ];
    const { picked, hiddenCount } = selectNotchThreads(threads, NOW);
    expect(picked.slice(0, 3).map((t) => t.id)).toEqual(["wait", "run", "unseen"]);
    expect(picked.slice(3).map((t) => t.id)).toEqual(["idle0", "idle1", "idle2", "idle3", "idle4"]);
    expect(picked.length).toBe(3 + NOTCH_RECENT_LIMIT);
    expect(hiddenCount).toBe(3);
  });

  it("knows when a finished thread is unseen", () => {
    expect(
      isNotchThreadUnseen(shell("a", { latestRun: finishedRun(5), lastVisitedAt: iso(10) })),
    ).toBe(true);
    expect(
      isNotchThreadUnseen(shell("b", { latestRun: finishedRun(5), lastVisitedAt: iso(1) })),
    ).toBe(false);
    expect(
      isNotchThreadUnseen(shell("c", { latestRun: finishedRun(5), lastVisitedAt: null })),
    ).toBe(true);
    // Old servers without visit tracking: don't nag.
    expect(
      isNotchThreadUnseen(shell("d", { latestRun: finishedRun(5), lastVisitedAt: undefined })),
    ).toBe(false);
  });
});

describe("notch status line", () => {
  const ctx = { selected: null };

  it("never just says Ready", () => {
    expect(notchStatusLine(shell("a"), ctx)).toBe("No messages yet");
    expect(notchStatusLine(shell("b", { hasPendingApprovals: true }), ctx)).toBe(
      "Needs your approval",
    );
    expect(notchStatusLine(shell("c", { hasPendingUserInput: true }), ctx)).toBe(
      "Asked you a question",
    );
    expect(notchStatusLine(shell("d", { runtime: running }), ctx)).toBe("Working…");
    expect(
      notchStatusLine(
        shell("e", {
          latestRun: finishedRun(2),
          source: {
            latestVisibleMessage: { role: "assistant", text: "## Done\nUpdated **3 files**" },
          },
        }),
        ctx,
      ),
    ).toBe("Finished · Done");
    expect(
      notchStatusLine(
        shell("f", {
          latestRun: finishedRun(2, "failed"),
          runtime: { ...running, status: "failed", lastError: "Rate limited\nstack…" },
        }),
        ctx,
      ),
    ).toBe("Failed · Rate limited");
    expect(
      notchStatusLine(
        shell("g", { source: { latestVisibleMessage: { role: "user", text: "hi there" } } }),
        ctx,
      ),
    ).toBe("You: hi there");
  });

  it("uses live detail for the loaded thread", () => {
    const selected = {
      environmentId: "env",
      threadId: "a",
      activity: "Editing files",
      approvalId: "req-1",
      approvalSummary: "Run pnpm install",
    };
    expect(notchStatusLine(shell("a", { runtime: running }), { selected })).toBe("Editing files");
    expect(notchStatusLine(shell("a", { hasPendingApprovals: true }), { selected })).toBe(
      "Run pnpm install",
    );
  });
});

describe("buildNotchThreadSummaries", () => {
  it("fills project, request id and status for every row", () => {
    const { threads } = buildNotchThreadSummaries(
      [
        shell("w", {
          hasPendingApprovals: true,
          source: { pendingRuntimeRequest: { id: "req-9" } },
        }),
        shell("orphan", { projectId: "missing", latestRun: finishedRun(5), lastVisitedAt: iso(9) }),
      ],
      {
        now: NOW,
        project: (_env, projectId) =>
          projectId === "p1"
            ? { name: "Omnitrix", icon: { kind: "emoji", emoji: "⌚" } }
            : undefined,
        providerLogo: () => "data:logo",
      },
    );
    expect(threads[0]).toMatchObject({
      id: "w",
      projectName: "Omnitrix",
      status: "waiting",
      pendingRequestId: "req-9",
      pendingRequestKind: "approval",
      statusLine: "Needs your approval",
      providerLogo: "data:logo",
      unseen: false,
    });
    expect(threads[1]).toMatchObject({
      id: "orphan",
      projectName: "No project",
      projectIcon: null,
      status: "idle",
      statusLine: "Finished",
      statusSince: iso(5),
      unseen: true,
    });
  });
});
