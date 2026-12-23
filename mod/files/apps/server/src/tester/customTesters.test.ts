import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createDefaultTesterSetup, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { parseJunit, readCustomTesters, writeCustomTester } from "./customTesters.ts";
import { findSavedTests, readJourney } from "./savedTests.ts";
import { TesterService } from "./TesterService.ts";
import type { TesterHostBridge } from "./types.ts";

let dir: string;
beforeEach(() => {
  dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "custom-testers-"));
});
afterEach(() => {
  NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("a project's own testers", () => {
  it("reads the files it can and skips the rest", () => {
    expect(readCustomTesters(dir)).toEqual([]);
    expect(writeCustomTester(dir, { name: "Check out!", command: " npm run e2e " })).toBe(
      "check-out",
    );
    NodeFS.writeFileSync(NodePath.join(dir, ".omnitrix", "testers", "broken.json"), "{");
    expect(readCustomTesters(dir)).toEqual([
      { id: "check-out", name: "Check out!", command: "npm run e2e" },
    ]);
  });

  it("reads each test from a JUnit report", () => {
    expect(
      parseJunit(
        `<testsuite><testcase classname="cart" name="adds" /><testcase name="pays"><failure message="Total was &quot;0&quot;">at x</failure></testcase></testsuite>`,
      ),
    ).toEqual([
      { name: "cart: adds", failure: null },
      { name: "pays", failure: 'Total was "0"' },
    ]);
  });

  it("runs a project's command only once allowed, and asks again when it changes", async () => {
    const threadId = ThreadId.make("thread-custom");
    NodeFS.writeFileSync(
      NodePath.join(dir, "report.js"),
      `require("node:fs").writeFileSync("junit.xml", '<testcase name="adds"/><testcase name="pays"><failure message="No total"/></testcase>'); process.exit(1);`,
    );
    const host = {
      cwd: dir,
      projectId: "project-1",
      threadId,
      worktreePath: null,
      isIsolatedWorktree: false,
      desktopLiveAvailable: false,
      probeContext: async () => ({ cwd: dir, projectId: "project-1", threadId }),
      getKnownSecrets: () => [],
      getGitDiff: async () => ({ diffText: "", touchedFiles: [] }),
      captureCheckpoint: async () => false,
      listAuthoredPaths: async () => [],
    } as unknown as TesterHostBridge;
    const service = new TesterService(NodePath.join(dir, "state"), () => true);
    const file = NodePath.join(dir, ".omnitrix", "testers", "unit.json");
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    const declare = (command: string) =>
      NodeFS.writeFileSync(file, JSON.stringify({ name: "Unit", command, results: "junit.xml" }));
    declare("node report.js");
    const setup = {
      ...createDefaultTesterSetup(""),
      provider: "mcp-tester" as const,
      runMode: "regression-suite" as const,
      // What the client sends is ignored in favour of the file.
      providerOptions: { customTester: "unit", mcpCommand: "rm -rf ." },
    };
    const command = (action: Parameters<TesterService["command"]>[0]["action"]) =>
      service.command({ threadId, action }, host);

    expect(await service.preflight(setup, host)).toMatchObject({
      ready: false,
      setupReason: "Allow this command once before it runs.",
    });
    await expect(command({ _tag: "start", id: "run-0", setup })).rejects.toThrow("Allow this");

    await command({ _tag: "allowTester", command: "node report.js" });
    expect(await service.preflight(setup, host)).toMatchObject({
      ready: true,
      executionMode: "node report.js",
    });
    await command({ _tag: "start", id: "run-1", setup });
    await vi.waitFor(() => expect(service.latestRun(threadId)?.finishedAt).toBeTruthy(), {
      timeout: 15_000,
    });
    const run = service.latestRun(threadId)!;
    expect(run.tickets.map((ticket) => ticket.title)).toEqual(["pays"]);

    declare("node report.js --changed");
    expect(await service.preflight(setup, host)).toMatchObject({ ready: false });
    await service.shutdown();
  });
});

describe("Android Journeys", () => {
  it("lists a journey and reads its steps in order", () => {
    NodeFS.mkdirSync(NodePath.join(dir, "app", "journeys"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(dir, "app", "journeys", "sign-in.journey.xml"),
      `<journey name="Sign in"><actions><action>Tap &quot;Sign in&quot;</action><action>
        Verify the home screen shows Welcome</action></actions></journey>`,
    );
    NodeFS.writeFileSync(NodePath.join(dir, "app", "journeys", "other.xml"), "<resources />");
    expect(findSavedTests(dir)).toEqual([
      {
        provider: "omnitrix-vision",
        path: "app/journeys/sign-in.journey.xml",
        name: "sign-in.journey.xml",
      },
    ]);
    expect(readJourney(dir, "app/journeys/sign-in.journey.xml")).toEqual([
      'Tap "Sign in"',
      "Verify the home screen shows Welcome",
    ]);
    expect(readJourney(dir, "../outside.journey.xml")).toEqual([]);
  });
});
