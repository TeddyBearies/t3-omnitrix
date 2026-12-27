// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { adminAppleScript, makeLidControl, sudoersRule } from "./lid.ts";

/** A fake Mac: `pmset` reports the setting, `sudo pmset` changes it. */
function fakeLid(initial: { sleepDisabled?: boolean; sudoWorks?: boolean } = {}) {
  const state = { sleepDisabled: false, sudoWorks: true, watchdogs: 0, ...initial };
  const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stay-awake-lid-"));
  const lid = makeLidControl({
    stateDir,
    user: "sam",
    serverPid: 1,
    watchdog: () => {
      state.watchdogs += 1;
      return () => {
        state.watchdogs -= 1;
      };
    },
    exec: async (command, args) => {
      if (command.endsWith("sudo")) {
        if (!state.sudoWorks) return { ok: false, stdout: "", stderr: "a password is required" };
        state.sleepDisabled = args.at(-1) === "1";
        return { ok: true, stdout: "", stderr: "" };
      }
      return { ok: true, stdout: ` SleepDisabled\t\t${state.sleepDisabled ? 1 : 0}\n`, stderr: "" };
    },
  });
  return { lid, state, stateDir };
}

describe("lid-closed mode", () => {
  it("switches lid sleep off and back, watched while it is off", async () => {
    const { lid, state, stateDir } = fakeLid();
    await lid.set(true);
    await lid.set(true);
    expect([state.sleepDisabled, lid.active(), state.watchdogs]).toEqual([true, true, 1]);
    await lid.set(false);
    expect([state.sleepDisabled, lid.active(), state.watchdogs]).toEqual([false, false, 0]);
    NodeFS.rmSync(stateDir, { recursive: true });
  });

  it("never claims, and so never undoes, a setting someone else made", async () => {
    const { lid, state, stateDir } = fakeLid({ sleepDisabled: true });
    await lid.set(true);
    await lid.set(false);
    expect([state.sleepDisabled, lid.active()]).toEqual([true, false]);
    NodeFS.rmSync(stateDir, { recursive: true });
  });

  it("stays inactive without the permission, and keeps trying to restore after a failure", async () => {
    const { lid, state, stateDir } = fakeLid({ sudoWorks: false });
    await lid.set(true);
    expect([lid.active(), state.watchdogs]).toEqual([false, 0]);

    state.sudoWorks = true;
    await lid.set(true);
    state.sudoWorks = false;
    await lid.set(false);
    expect(lid.active()).toBe(true);
    state.sudoWorks = true;
    await lid.set(false);
    expect([state.sleepDisabled, lid.active()]).toEqual([false, false]);
    NodeFS.rmSync(stateDir, { recursive: true });
  });

  it("writes a rule only for a plain account name, for exactly the two commands", () => {
    expect(sudoersRule("sam.o-k_1")).toBe(
      "sam.o-k_1 ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 0, /usr/bin/pmset -a disablesleep 1",
    );
    for (const user of ["", "sam ALL", "sam\nroot", "'sam", "sam,root", "%admin"]) {
      expect(sudoersRule(user)).toBe(null);
    }
    expect(adminAppleScript('echo "a\\b"', 'Say "yes"')).toBe(
      'do shell script "echo \\"a\\\\b\\"" with prompt "Say \\"yes\\"" with administrator privileges',
    );
  });
});
