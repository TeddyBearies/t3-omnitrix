// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalTimers:off
/**
 * Windows readings. Starting PowerShell costs about a second, so one hidden helper stays running
 * and answers each line written to it with one line of JSON. It needs no administrator rights.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import type * as NodeStream from "node:stream";

import { NO_SIGNALS, type StayAwakeSignals } from "./decide.ts";
import { hasRecentAgentActivity, type AgentHomes, type ReadSignals } from "./signals.ts";

// Kept to Windows PowerShell 5.1 and single quotes, so it survives the command line unchanged.
// It exits when its input closes, which also happens if the server dies.
export const WINDOWS_PROBE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try { Add-Type -AssemblyName System.Windows.Forms } catch {}
$microphone = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone'
# Video output technologies that are not a built-in panel.
$external = [int64[]](0, 1, 2, 3, 4, 5, 8, 9, 10, 12, 14, 15, 16)

function Test-ExternalDisplay {
  foreach ($monitor in Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorConnectionParams) {
    if ($external -contains [int64]$monitor.VideoOutputTechnology) { return $true }
  }
  return $false
}

function Test-RemoteSession {
  $sessions = Get-NetTCPConnection -State Established -LocalPort 22, 3389 -ErrorAction SilentlyContinue |
    Where-Object { $_.RemoteAddress -ne '127.0.0.1' -and $_.RemoteAddress -ne '::1' }
  return [bool]$sessions
}

# Windows records when each app started and stopped using the microphone. No stop time means now.
function Test-Microphone {
  foreach ($key in Get-ChildItem -Path $microphone, ($microphone + '\NonPackaged') -ErrorAction SilentlyContinue) {
    $use = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
    if ($use.LastUsedTimeStart -gt 0 -and $use.LastUsedTimeStop -eq 0) {
      if ($key.PSChildName -notlike '*#*') { return $true }
      # A desktop app that crashed while recording leaves its entry open.
      $name = [System.IO.Path]::GetFileNameWithoutExtension($key.PSChildName.Split('#')[-1])
      if (Get-Process -Name $name -ErrorAction SilentlyContinue) { return $true }
    }
  }
  return $false
}

while ($null -ne [Console]::In.ReadLine()) {
  $reading = @{}
  try {
    $power = [System.Windows.Forms.SystemInformation]::PowerStatus
    $reading.onPower = [string]$power.PowerLineStatus -ne 'Offline'
    $noBattery = ([int]$power.BatteryChargeStatus -band 128) -ne 0
    if (-not $noBattery -and $power.BatteryLifePercent -le 1) {
      $reading.batteryPercent = [int][Math]::Round($power.BatteryLifePercent * 100)
    }
  } catch {}
  try { $reading.externalDisplay = Test-ExternalDisplay } catch {}
  try { $reading.remoteSession = Test-RemoteSession } catch {}
  try { $reading.call = Test-Microphone } catch {}
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $reading -Compress))
}
`;

export const WINDOWS_PROBE_COMMAND = {
  command: "powershell.exe",
  args: ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PROBE_SCRIPT],
} as const;

/** A missing or unreadable value keeps its "nothing is happening" default. */
export function parseWindowsReading(line: string): StayAwakeSignals {
  let reading: Record<string, unknown> = {};
  try {
    reading = (JSON.parse(line) ?? {}) as Record<string, unknown>;
  } catch {
    // The helper failed or timed out.
  }
  const percent = reading["batteryPercent"];
  return {
    ...NO_SIGNALS,
    onPower: reading["onPower"] !== false,
    batteryPercent: typeof percent === "number" ? percent : null,
    externalDisplay: reading["externalDisplay"] === true,
    remoteSession: reading["remoteSession"] === true,
    call: reading["call"] === true,
  };
}

// The first answer waits for PowerShell to start and load its modules.
const ANSWER_TIMEOUT_MS = 20_000;

/** Keeps one helper process and asks it one question at a time. */
export function makeProbe(options: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly timeoutMs?: number;
}) {
  let helper: NodeChildProcess.ChildProcessByStdio<
    NodeStream.Writable,
    NodeStream.Readable,
    null
  > | null = null;
  let answer: ((line: string) => void) | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const settle = (line: string) => {
    answer?.(line);
    answer = null;
  };

  const close = () => {
    const current = helper;
    helper = null;
    settle("");
    current?.kill();
  };

  const start = () => {
    const child = NodeChildProcess.spawn(options.command, [...options.args], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    const gone = () => {
      if (helper !== child) return;
      helper = null;
      settle("");
    };
    child.on("error", gone);
    child.on("exit", gone);
    // Writing to a helper that just exited must not take the server down.
    child.stdin.on("error", () => {});
    NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
      // Anything before the brace (a byte order mark, a stray warning) is not part of the answer.
      const at = line.indexOf("{");
      if (helper === child && at >= 0) settle(line.slice(at));
    });
    return child;
  };

  const ask = () =>
    new Promise<string>((resolve) => {
      const timer = setTimeout(close, options.timeoutMs ?? ANSWER_TIMEOUT_MS);
      answer = (line) => {
        clearTimeout(timer);
        resolve(line);
      };
      helper ??= start();
      helper.stdin.write("\n");
    });

  /** Resolves to "" when the helper cannot answer; the next call starts a fresh one. */
  const read = (): Promise<string> => {
    const next = queue.then(ask);
    queue = next;
    return next;
  };

  return { read, close };
}

export function makeWindowsSignalReader(options: {
  readonly read: () => Promise<string>;
  readonly homes: AgentHomes;
}): ReadSignals {
  return async (_prefs, agentsEnabled, now) => {
    const [line, outsideAgent] = await Promise.all([
      options.read(),
      agentsEnabled ? hasRecentAgentActivity(options.homes, now) : false,
    ]);
    return { conflict: false, signals: { ...parseWindowsReading(line), outsideAgent } };
  };
}
