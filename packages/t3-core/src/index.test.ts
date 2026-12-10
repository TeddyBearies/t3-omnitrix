import { describe, expect, it } from "vitest";
import {
  assertTokenSafeOrigin,
  modelLabel,
  normalizeThread,
  T3Error,
  waitingThreads,
  type ShellSnapshot,
  type Thread,
} from "./index.js";

describe("t3-core", () => {
  it("allows loopback, https, and Tailscale MagicDNS origins while rejecting plain LAN/public HTTP", () => {
    expect(assertTokenSafeOrigin("http://127.0.0.1:3773")).toBe("http://127.0.0.1:3773");
    expect(assertTokenSafeOrigin("http://macbook.tail123.ts.net:3773")).toBe(
      "http://macbook.tail123.ts.net:3773",
    );
    expect(assertTokenSafeOrigin("https://t3.example.com")).toBe("https://t3.example.com");
    expect(() => assertTokenSafeOrigin("http://192.168.1.50:3773")).toThrow(T3Error);
    expect(() => assertTokenSafeOrigin("http://100.64.0.10:3773")).toThrow(T3Error);
  });

  it("formats model labels cleanly and strips noise options", () => {
    expect(
      modelLabel({
        instanceId: "claudeAgent",
        model: "claude-opus-5.5",
        options: [
          { id: "effort", value: "high" },
          { id: "fastMode", value: false },
          { id: "serviceTier", value: "default" },
        ],
      }),
    ).toBe("Claude · Opus 5.5 · high");
  });

  it("sorts waiting threads with pending decisions first, then errors, then newest", () => {
    const base: Omit<Thread, "id" | "title" | "updatedAt"> = {
      projectId: "p1",
      modelSelection: null,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      latestTurn: null,
      createdAt: "2026-12-10T00:00:00Z",
      archivedAt: null,
      settledAt: null,
      snoozedUntil: null,
      deletedAt: null,
      session: null,
    };
    const snap: ShellSnapshot = {
      snapshotSequence: 1,
      projects: [],
      updatedAt: "2026-12-10T00:00:00Z",
      threads: [
        normalizeThread({ ...base, id: "t-ready", title: "Ready", updatedAt: "2026-12-10T03:00:00Z", status: "completed" }),
        normalizeThread({ ...base, id: "t-err", title: "Err", updatedAt: "2026-12-10T02:00:00Z", status: "error" }),
        normalizeThread({
          ...base,
          id: "t-ask",
          title: "Question",
          updatedAt: "2026-12-10T01:00:00Z",
          status: "completed",
          pendingRequestCount: 1,
        }),
      ],
    };
    expect(waitingThreads(snap).map((t) => t.id)).toEqual(["t-ask", "t-err", "t-ready"]);
  });
});
