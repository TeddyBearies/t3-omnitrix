// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it, vi } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import {
  lidCommands,
  makeWindowsLidControl,
  parseLidQuery,
  rememberForSignIn,
  startWindowsWatchdog,
} from "./windowsLid.ts";

const BALANCED = "381b4222-f694-41f0-9685-ff5bb260df2e";
const HIGH = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";

// A German Windows: the labels are translated, the numbers are not.
const query = (scheme: string, ac: number, dc: number) =>
  `GUID des Energieschemas: ${scheme}  (Ausbalanciert)
    GUID der Energieeinstellung: 5ca83367-6e45-459f-a27b-476b1d01c936  (Zuklappen)
      Index der möglichen Einstellung: 000
    Index der aktuellen Wechselstromeinstellung: 0x0000000${ac}
    Index der aktuellen Gleichstromeinstellung: 0x0000000${dc}
`;

/** A fake Windows: `powercfg` reads and writes two power plans, `reg` holds the sign-in entry. */
function fakeWindows(start: { ac?: number; dc?: number } = {}) {
  const state = {
    scheme: BALANCED,
    plans: new Map([
      [BALANCED, { ac: start.ac ?? 1, dc: start.dc ?? 2 }],
      [HIGH, { ac: 1, dc: 1 }],
    ]),
    signIn: null as string | null,
    refuses: false,
    calls: 0,
    watchdogs: 0,
  };
  const run = (command: string, args: ReadonlyArray<string>) => {
    state.calls += 1;
    if (command === "reg.exe") {
      state.signIn = args[0] === "add" ? args[args.indexOf("/d") + 1]! : null;
      return "";
    }
    const [flag, scheme] = args;
    if (flag === "/getactivescheme") return `Power Scheme GUID: ${state.scheme}  (Balanced)\n`;
    if (flag === "/qh") {
      const plan = state.plans.get(state.scheme)!;
      return query(state.scheme, plan.ac, plan.dc);
    }
    if (flag === "/setactive") return "";
    if (state.refuses) throw new Error("Access is denied.");
    state.plans.get(scheme!)![flag === "/setacvalueindex" ? "ac" : "dc"] = Number(args.at(-1));
    return "";
  };
  const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stay-awake-win-"));
  const lid = makeWindowsLidControl({
    stateDir,
    serverPid: 1,
    watchdog: () => {
      state.watchdogs += 1;
    },
    exec: async (command, args) => {
      try {
        return { ok: true, stdout: run(command, args), stderr: "" };
      } catch (error) {
        return { ok: false, stdout: "", stderr: String(error) };
      }
    },
    execSync: (command, args) => void run(command, args),
  });
  const plan = (scheme = BALANCED) => {
    const { ac, dc } = state.plans.get(scheme)!;
    return [ac, dc];
  };
  const done = () => NodeFS.rmSync(stateDir, { recursive: true, force: true });
  return { lid, state, plan, done };
}

describe("lid-closed mode on Windows", () => {
  it("sets Do nothing and puts back what was there, watched while it is changed", async () => {
    const { lid, state, plan, done } = fakeWindows({ ac: 1, dc: 2 });
    await lid.set(true);
    await lid.set(true);
    expect([plan(), lid.active(), state.watchdogs]).toEqual([[0, 0], true, 1]);
    expect(state.signIn).toContain(`/setdcvalueindex ${BALANCED} SUB_BUTTONS LIDACTION 2`);
    await lid.set(false);
    expect([plan(), lid.active(), state.signIn]).toEqual([[1, 2], false, null]);
    await lid.set(true);
    lid.releaseSync();
    expect([plan(), lid.active(), state.signIn]).toEqual([[1, 2], false, null]);
    done();
  });

  it("leaves alone a lid already set to Do nothing", async () => {
    const { lid, state, plan, done } = fakeWindows({ ac: 0, dc: 0 });
    await lid.set(true);
    await lid.set(false);
    expect([plan(), lid.active(), state.signIn]).toEqual([[0, 0], false, null]);
    done();
  });

  it("reports a refusal once, and tries again only after being switched off", async () => {
    const { lid, state, plan, done } = fakeWindows();
    state.refuses = true;
    await lid.set(true);
    expect([lid.blocked(), plan()]).toEqual([true, [1, 2]]);
    const calls = state.calls;
    await lid.set(true);
    expect(state.calls).toBe(calls);
    state.refuses = false;
    await lid.set(false);
    expect([lid.blocked(), lid.active()]).toEqual([false, false]);
    await lid.set(true);
    expect(plan()).toEqual([0, 0]);
    done();
  });

  it("follows a change of power plan without leaving the old one altered", async () => {
    const { lid, state, plan, done } = fakeWindows();
    await lid.set(true);
    state.scheme = HIGH;
    await lid.set(true);
    // One watchdog for each change; the first stands down once its marker goes.
    expect([plan(BALANCED), plan(HIGH), state.watchdogs]).toEqual([[1, 2], [0, 0], 2]);
    await lid.set(false);
    expect(plan(HIGH)).toEqual([1, 1]);
    done();
  });

  it("reads translated output and keeps the sign-in entry within Windows' limit", () => {
    expect(parseLidQuery(query(BALANCED, 1, 3))).toEqual({ scheme: BALANCED, ac: 1, dc: 3 });
    expect(parseLidQuery("The parameter is incorrect.")).toBe(null);
    const command = rememberForSignIn({ scheme: BALANCED, ac: 1, dc: 2 });
    const entry = command[command.indexOf("/d") + 1]!;
    expect(entry).toMatch(/^cmd \/c powercfg \/setacvalueindex .* & powercfg \/setactive/);
    expect(entry.length).toBeLessThanOrEqual(260);
    expect(lidCommands({ scheme: BALANCED, ac: 1, dc: 2 }).at(-1)).toContain("SCHEME_CURRENT");
  });

  it.effect("restores once the server is gone, from a process that is not the server's child", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      yield* Effect.promise(async () => {
        const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stay-awake-watch-"));
        const marker = NodePath.join(directory, "marker");
        const restored = NodePath.join(directory, "restored");
        NodeFS.writeFileSync(marker, JSON.stringify({ id: "one" }));
        const server = NodeChildProcess.spawn(process.execPath, [
          "-e",
          "setInterval(() => {}, 1000)",
        ]);
        startWindowsWatchdog(server.pid!, marker, "one", [
          [
            process.execPath,
            "-e",
            `require("node:fs").writeFileSync(${JSON.stringify(restored)}, "")`,
          ],
        ]);
        // Windows' `taskkill /T` follows parent ids; this puts the same question to `ps`.
        if (platform !== "win32") {
          await vi.waitFor(
            () => {
              const watching = NodeChildProcess.execFileSync("ps", [
                "-axww",
                "-o",
                "ppid=,command=",
              ])
                .toString()
                .split("\n")
                .filter((line) => line.includes(marker));
              expect(watching).toHaveLength(1);
              expect(Number.parseInt(watching[0]!, 10)).not.toBe(process.pid);
            },
            { timeout: 10_000, interval: 100 },
          );
        }
        expect(NodeFS.existsSync(restored)).toBe(false);
        server.kill("SIGKILL");
        await vi.waitFor(() => expect(NodeFS.existsSync(marker)).toBe(false), {
          timeout: 10_000,
          interval: 100,
        });
        expect(NodeFS.existsSync(restored)).toBe(true);
        NodeFS.rmSync(directory, { recursive: true });
      });
    }),
  );
});
