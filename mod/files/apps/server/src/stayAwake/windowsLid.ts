// @effect-diagnostics nodeBuiltinImport:off
/**
 * Lid-closed mode on Windows: set "when I close the lid" to "Do nothing" on the active power plan,
 * then put back what was there. A marker records the old values; a watchdog, a one-time sign-in
 * entry and the next server start each restore them if the server cannot.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Exec, LidControl } from "./lid.ts";

export const RUN_ONCE_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce";
const RUN_ONCE_NAME = "OmnitrixStayAwake";
const DO_NOTHING = 0;
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export interface LidSetting {
  readonly scheme: string;
  readonly ac: number;
  readonly dc: number;
}

/**
 * Reads `powercfg /qh`. Its labels are translated, so this relies on order: the plan's id comes
 * first, and the last two hex numbers are the plugged-in and battery values.
 */
export function parseLidQuery(output: string): LidSetting | null {
  const scheme = GUID.exec(output)?.[0];
  const values = output.match(/0x[0-9a-f]+/gi)?.slice(-2);
  if (!scheme || values?.length !== 2) return null;
  return { scheme, ac: Number(values[0]), dc: Number(values[1]) };
}

type Command = readonly [string, ...Array<string>];

/** The commands that write these lid actions, in order. */
export function lidCommands(setting: LidSetting): ReadonlyArray<Command> {
  const write = (flag: string, value: number): Command => [
    "powercfg.exe",
    flag,
    setting.scheme,
    "SUB_BUTTONS",
    "LIDACTION",
    String(value),
  ];
  return [
    write("/setacvalueindex", setting.ac),
    write("/setdcvalueindex", setting.dc),
    // Applies it. Naming the plan here would switch someone back to a plan they left.
    ["powercfg.exe", "/setactive", "SCHEME_CURRENT"],
  ];
}

const forgetSignIn: Command = ["reg.exe", "delete", RUN_ONCE_KEY, "/v", RUN_ONCE_NAME, "/f"];

/** Restores at the next sign-in, for a restart that killed the server and its watchdog. */
export function rememberForSignIn(saved: LidSetting): Command {
  const restore = lidCommands(saved)
    .map((command) => command.join(" ").replace(".exe", ""))
    .join(" & ");
  // Windows ignores a RunOnce entry longer than 260 characters.
  return [
    "reg.exe",
    "add",
    RUN_ONCE_KEY,
    "/v",
    RUN_ONCE_NAME,
    "/t",
    "REG_SZ",
    "/d",
    `cmd /c ${restore}`,
    "/f",
  ];
}

/** What the marker holds. A new `id` for each change tells an older watchdog to stand down. */
type Saved = LidSetting & { readonly id: string };

/** Run by Node on its own: waits for the server to go, then undoes the change if nothing else has. */
export const WINDOWS_WATCHDOG_SCRIPT = `
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const [pid, marker, id, commands] = process.argv.slice(1);
const ours = () => {
  try { return JSON.parse(fs.readFileSync(marker, "utf8")).id === id; } catch { return false; }
};
const timer = setInterval(() => {
  if (!ours()) return clearInterval(timer);
  try { process.kill(Number(pid), 0); return; } catch {}
  clearInterval(timer);
  let restored = true;
  for (const [command, ...args] of JSON.parse(commands)) {
    try { execFileSync(command, args, { stdio: "ignore", windowsHide: true }); }
    catch { if (command !== "reg.exe") restored = false; }
  }
  if (restored && ours()) fs.rmSync(marker, { force: true });
}, 2000);
`;

// The desktop app ends its server with `taskkill /T`, which takes every descendant with it. A
// launcher that exits at once leaves the watchdog with no living parent, so it is not one.
const LAUNCHER_SCRIPT = `
const { spawn } = require("node:child_process");
const options = { detached: true, stdio: "ignore", windowsHide: true };
spawn(process.execPath, ["-e", ...process.argv.slice(1)], options).unref();
`;

export function startWindowsWatchdog(
  serverPid: number,
  marker: string,
  id: string,
  commands: ReadonlyArray<Command>,
): void {
  const args = [String(serverPid), marker, id, JSON.stringify(commands)];
  NodeChildProcess.spawn(
    process.execPath,
    ["-e", LAUNCHER_SCRIPT, WINDOWS_WATCHDOG_SCRIPT, ...args],
    {
      stdio: "ignore",
      windowsHide: true,
      // The desktop app's server runs on the Electron binary, which needs this to act as Node.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  ).unref();
}

export function makeWindowsLidControl(options: {
  readonly exec: Exec;
  readonly execSync?: (command: string, args: ReadonlyArray<string>) => void;
  readonly stateDir: string;
  readonly serverPid: number;
  readonly watchdog?: typeof startWindowsWatchdog;
}): LidControl {
  const watchdog = options.watchdog ?? startWindowsWatchdog;
  const execSync =
    options.execSync ??
    ((command: string, args: ReadonlyArray<string>) => {
      NodeChildProcess.execFileSync(command, [...args], {
        stdio: "ignore",
        timeout: 4_000,
        windowsHide: true,
      });
    });
  const marker = NodePath.join(options.stateDir, "stay-awake-lid");
  // The change our watchdog is waiting on. Removing the marker is what stops it.
  let watched: string | null = null;
  let refused = false;

  const active = () => NodeFS.existsSync(marker);

  const saved = (): Saved | null => {
    try {
      return JSON.parse(NodeFS.readFileSync(marker, "utf8")) as Saved;
    } catch {
      return null;
    }
  };

  const forget = () => {
    NodeFS.rmSync(marker, { force: true });
    watched = null;
  };

  const runAll = async (commands: ReadonlyArray<Command>): Promise<boolean> => {
    for (const [command, ...args] of commands) {
      if (!(await options.exec(command, args)).ok) return false;
    }
    return true;
  };

  const watch = (previous: Saved) => {
    if (watched === previous.id) return;
    watched = previous.id;
    watchdog(options.serverPid, marker, previous.id, [...lidCommands(previous), forgetSignIn]);
  };

  const restore = async (): Promise<void> => {
    if (!active()) return;
    const previous = saved();
    if (previous === null) return forget();
    // Keep the marker on failure, so the next pass, the watchdog or the next start tries again.
    if (!(await runAll(lidCommands(previous)))) return;
    await runAll([forgetSignIn]);
    forget();
  };

  const set = async (on: boolean): Promise<void> => {
    if (!on) {
      refused = false;
      return restore();
    }
    // Retrying a refusal every few seconds would not change the answer.
    if (refused) return;
    const previous = active() ? saved() : null;
    if (previous) {
      const scheme = GUID.exec(
        (await options.exec("powercfg.exe", ["/getactivescheme"])).stdout,
      )?.[0];
      if (scheme === undefined || scheme === previous.scheme) return watch(previous);
      // They switched power plans: put the old plan back before changing the new one.
      await restore();
      if (active()) return;
    }
    const current = parseLidQuery(
      (await options.exec("powercfg.exe", ["/qh", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"]))
        .stdout,
    );
    if (current === null) {
      refused = true;
      return;
    }
    // Already "Do nothing": their own choice, which we must not later undo.
    if (current.ac === DO_NOTHING && current.dc === DO_NOTHING) return;
    const changed = { ...current, id: NodeCrypto.randomUUID() };
    NodeFS.writeFileSync(marker, JSON.stringify(changed));
    await runAll([rememberForSignIn(current)]);
    if (!(await runAll(lidCommands({ scheme: current.scheme, ac: DO_NOTHING, dc: DO_NOTHING })))) {
      refused = true;
      return restore();
    }
    watch(changed);
  };

  /** For shutdown, where nothing asynchronous is sure to finish. */
  const releaseSync = (): void => {
    const previous = active() ? saved() : null;
    if (previous === null) return;
    try {
      for (const [command, ...args] of lidCommands(previous)) execSync(command, args);
    } catch {
      // The marker stays for the watchdog and the next start.
      return;
    }
    try {
      execSync(forgetSignIn[0], forgetSignIn.slice(1));
    } catch {
      // Running it at sign-in only writes the values that are already there.
    }
    forget();
  };

  return {
    // Nothing to set up: Windows lets people change their own power plan.
    ready: () => true,
    active,
    blocked: () => refused,
    set,
    releaseSync,
    setUp: async () => {},
    remove: restore,
  };
}
