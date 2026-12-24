// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
/**
 * Reads what Stay Awake reacts to from tools every Mac ships with (`windows.ts` does the same for
 * Windows). Nothing here needs a permission prompt, and agent session files are only ever checked
 * for their modification time.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { StayAwakePrefs } from "@t3tools/contracts";

import { NO_SIGNALS, type StayAwakeSignals } from "./decide.ts";

export type RunCommand = (command: string, args: ReadonlyArray<string>) => Promise<string>;

/** Resolves to the command's output, or "" when it fails: a missing reading never ends the loop. */
export const runCommand: RunCommand = (command, args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      { timeout: 8_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => resolve(error ? "" : stdout),
    );
  });

export function parseBattery(output: string): {
  readonly onPower: boolean;
  readonly batteryPercent: number | null;
} {
  const percent = /\bInternalBattery\b.*?(\d{1,3})%/.exec(output)?.[1];
  return {
    onPower: !output.includes("'Battery Power'"),
    batteryPercent: percent === undefined ? null : Number(percent),
  };
}

export function parseThermalLevel(output: string): number {
  return Number(/thermalpressurelevel\s+(\d+)/.exec(output)?.[1] ?? 0);
}

export function parseExternalDisplay(output: string): boolean {
  try {
    const cards = (JSON.parse(output) as { SPDisplaysDataType?: Array<Record<string, unknown>> })
      .SPDisplaysDataType;
    return (cards ?? []).some((card) =>
      ((card["spdisplays_ndrvs"] ?? []) as Array<Record<string, unknown>>).some(
        (display) => display["spdisplays_connection_type"] !== "spdisplays_internal",
      ),
    );
  } catch {
    return false;
  }
}

export interface ProcessEntry {
  readonly pid: number;
  readonly command: string;
}

export function parseProcesses(output: string): ReadonlyArray<ProcessEntry> {
  return output.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    return match ? [{ pid: Number(match[1]), command: match[2]!.trim() }] : [];
  });
}

/** Someone is signed in to this Mac over SSH (not merely that sshd is listening). */
export function hasRemoteSession(processes: ReadonlyArray<ProcessEntry>): boolean {
  return processes.some(
    ({ command }) => /^(sshd-session|sshd): /.test(command) && !command.includes("[listener]"),
  );
}

export function isKeepressoRunning(processes: ReadonlyArray<ProcessEntry>): boolean {
  return processes.some(({ command }) =>
    command.endsWith("/Keepresso.app/Contents/MacOS/Keepresso"),
  );
}

const AGENT_NAMES = new Set([
  "aider",
  "agy",
  "claude",
  "codex",
  "cursor-agent",
  "gemini",
  "goose",
  "grok",
  "kiro-cli",
  "opencode",
  "qwen",
]);

/** Agents that keep the Mac awake while working start `caffeinate` themselves. */
export function hasAgentCaffeinate(
  assertions: string,
  processes: ReadonlyArray<ProcessEntry>,
): boolean {
  const commands = new Map(processes.map((entry) => [entry.pid, entry.command]));
  for (const match of assertions.matchAll(/caffeinate asserting on behalf of Process ID (\d+)/g)) {
    const program = commands.get(Number(match[1]))?.split(" ")[0] ?? "";
    if (AGENT_NAMES.has(NodePath.basename(program))) return true;
  }
  return false;
}

/** The audio system holds an assertion for as long as any app records from a microphone. */
export function hasMicrophoneInUse(assertions: string): boolean {
  // One block per assertion: its header line and the indented details under it.
  return assertions
    .split(/\n(?=\s*pid \d+\()/)
    .some(
      (block) =>
        block.includes("(coreaudiod)") &&
        (/Resources:.*\baudio-in\b/.test(block) ||
          /com\.apple\.audio\.[^"]*Microphone/.test(block)),
    );
}

const AGENT_ACTIVITY_MS = 180_000;

async function entries(directory: string) {
  try {
    return await NodeFSP.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function hasFreshFile(
  directory: string,
  matches: (name: string) => boolean,
  since: number,
): Promise<boolean> {
  for (const entry of await entries(directory)) {
    if (!entry.isFile() || !matches(entry.name)) continue;
    try {
      if ((await NodeFSP.stat(NodePath.join(directory, entry.name))).mtimeMs >= since) return true;
    } catch {
      // Removed between listing and reading.
    }
  }
  return false;
}

/**
 * Claude Code, Codex and Antigravity append to a session file as they work, wherever they were
 * started from. A recent write means one is busy.
 */
export async function hasRecentAgentActivity(
  homes: { readonly claude: string; readonly codex: string; readonly gemini: string },
  now: number,
): Promise<boolean> {
  const since = now - AGENT_ACTIVITY_MS;
  const jsonl = (name: string) => name.endsWith(".jsonl");

  const projects = NodePath.join(homes.claude, "projects");
  for (const project of await entries(projects)) {
    if (!project.isDirectory()) continue;
    const directory = NodePath.join(projects, project.name);
    if (await hasFreshFile(directory, jsonl, since)) return true;
    for (const session of await entries(directory)) {
      if (!session.isDirectory()) continue;
      if (await hasFreshFile(NodePath.join(directory, session.name, "subagents"), jsonl, since)) {
        return true;
      }
    }
  }

  // Codex files by local date, so a session started before midnight sits in yesterday's folder.
  for (const day of [new Date(now), new Date(now - 24 * 60 * 60 * 1000)]) {
    const directory = NodePath.join(
      homes.codex,
      "sessions",
      String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, "0"),
      String(day.getDate()).padStart(2, "0"),
    );
    if (await hasFreshFile(directory, jsonl, since)) return true;
  }

  for (const app of ["antigravity", "antigravity-cli"]) {
    const directory = NodePath.join(homes.gemini, app, "conversations");
    if (await hasFreshFile(directory, (name) => /\.(db|db-wal|pb)$/.test(name), since)) return true;
  }
  return false;
}

// `system_profiler` takes a noticeable fraction of a second; displays rarely change.
const DISPLAY_CACHE_MS = 30_000;

export type AgentHomes = Parameters<typeof hasRecentAgentActivity>[0];

export type ReadSignals = (
  prefs: StayAwakePrefs,
  agentsEnabled: boolean,
  now: number,
) => Promise<{
  readonly signals: StayAwakeSignals;
  /** Another keep-awake app owns the lid setting. */
  readonly conflict: boolean;
}>;

export function makeSignalReader(options: {
  readonly run: RunCommand;
  readonly homes: AgentHomes;
}): ReadSignals {
  let display: { readonly at: number; readonly external: boolean } | null = null;

  return async (prefs, agentsEnabled, now) => {
    const { run } = options;
    const needsDisplay = prefs.externalDisplay || prefs.lidClosed;
    const [battery, thermal, processList, assertions, displays] = await Promise.all([
      run("/usr/bin/pmset", ["-g", "batt"]),
      prefs.pauseWhenHot
        ? run("/usr/bin/notifyutil", ["-g", "com.apple.system.thermalpressurelevel"])
        : "",
      run("/bin/ps", ["-axo", "pid=,command="]),
      prefs.calls || agentsEnabled ? run("/usr/bin/pmset", ["-g", "assertions"]) : "",
      needsDisplay && (display === null || now - display.at >= DISPLAY_CACHE_MS)
        ? run("/usr/sbin/system_profiler", ["SPDisplaysDataType", "-json"])
        : null,
    ]);
    if (displays !== null) display = { at: now, external: parseExternalDisplay(displays) };
    const processes = parseProcesses(processList);
    const outsideAgent =
      agentsEnabled &&
      (hasAgentCaffeinate(assertions, processes) ||
        (await hasRecentAgentActivity(options.homes, now)));
    return {
      conflict: isKeepressoRunning(processes),
      signals: {
        ...NO_SIGNALS,
        ...parseBattery(battery),
        thermalLevel: parseThermalLevel(thermal),
        externalDisplay: needsDisplay && (display?.external ?? false),
        remoteSession: hasRemoteSession(processes),
        call: hasMicrophoneInUse(assertions),
        outsideAgent,
      },
    };
  };
}
