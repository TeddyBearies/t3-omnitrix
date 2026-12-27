// @effect-diagnostics nodeBuiltinImport:off
/**
 * `pmset disablesleep` needs root and stays set until cleared, so a marker records that it is ours
 * and a watchdog, a boot-time daemon and the next server start each restore normal lid sleep.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const SUDOERS_PATH = "/etc/sudoers.d/omnitrix-stayawake";
export const BOOT_RESET_PATH = "/Library/LaunchDaemons/com.omnitrix.stayawake.reset.plist";

const BOOT_RESET_PLIST = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0"><dict>',
  "<key>Label</key><string>com.omnitrix.stayawake.reset</string>",
  "<key>ProgramArguments</key><array>",
  "<string>/usr/bin/pmset</string><string>-a</string><string>disablesleep</string><string>0</string>",
  "</array>",
  "<key>RunAtLoad</key><true/>",
  "</dict></plist>",
].join("");

/** `null` for a user name that could not safely be written into a sudo rule. */
export function sudoersRule(user: string): string | null {
  if (!/^[A-Za-z_][A-Za-z0-9._-]*$/.test(user)) return null;
  return `${user} ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 0, /usr/bin/pmset -a disablesleep 1`;
}

/** Runs as root. The rule is checked by `visudo` before it can reach sudo's folder. */
export function setupScript(rule: string): string {
  return [
    "f=$(/usr/bin/mktemp)",
    `/usr/bin/printf '%s\\n' '${rule}' > "$f"`,
    '/usr/sbin/visudo -cf "$f"',
    `/usr/bin/install -o root -g wheel -m 0440 "$f" ${SUDOERS_PATH}`,
    '/bin/rm -f "$f"',
    `/usr/bin/printf '%s' '${BOOT_RESET_PLIST}' > ${BOOT_RESET_PATH}`,
    `/usr/sbin/chown root:wheel ${BOOT_RESET_PATH}`,
    `/bin/chmod 0644 ${BOOT_RESET_PATH}`,
  ].join(" && ");
}

export const REMOVE_SCRIPT = `/bin/rm -f ${SUDOERS_PATH} ${BOOT_RESET_PATH}`;

export function adminAppleScript(script: string, prompt: string): string {
  const quote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return `do shell script ${quote(script)} with prompt ${quote(prompt)} with administrator privileges`;
}

export function parseSleepDisabled(pmsetOutput: string): boolean {
  return /^\s*SleepDisabled\s+1\b/m.test(pmsetOutput);
}

export function parseLidClosed(ioregOutput: string): boolean {
  return /"AppleClamshellState"\s*=\s*Yes/.test(ioregOutput);
}

export interface ExecResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export type Exec = (command: string, args: ReadonlyArray<string>) => Promise<ExecResult>;

export const exec: Exec = (command, args) =>
  new Promise((resolve) => {
    // Long enough for someone to type their password into the setup prompt.
    NodeChildProcess.execFile(
      command,
      [...args],
      // Without `windowsHide`, each `powercfg` call would flash a console window.
      { timeout: 180_000, windowsHide: true },
      (error, stdout, stderr) => resolve({ ok: !error, stdout, stderr }),
    );
  });

const SET_ARGS = (on: boolean) => ["-n", "/usr/bin/pmset", "-a", "disablesleep", on ? "1" : "0"];

/** Clears the setting if the process it was set for is gone, unless it was already cleared. */
export const WATCHDOG_SCRIPT = `while kill -0 "$1" 2>/dev/null; do sleep 5; done
[ -f "$2" ] && /usr/bin/sudo -n /usr/bin/pmset -a disablesleep 0 && /bin/rm -f "$2"`;

function startWatchdog(serverPid: number, marker: string): () => void {
  const child = NodeChildProcess.spawn(
    "/bin/sh",
    ["-c", WATCHDOG_SCRIPT, "sh", String(serverPid), marker],
    // Its own session, so quitting the app does not take it down with the server.
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  return () => void child.kill();
}

export function makeLidControl(options: {
  readonly exec: Exec;
  readonly stateDir: string;
  readonly user: string;
  readonly serverPid: number;
  readonly exists?: (path: string) => boolean;
  readonly watchdog?: (serverPid: number, marker: string) => () => void;
}) {
  const exists = options.exists ?? NodeFS.existsSync;
  const watchdog = options.watchdog ?? startWatchdog;
  const marker = NodePath.join(options.stateDir, "stay-awake-lid");
  let stopWatchdog: (() => void) | null = null;

  const ready = () => exists(SUDOERS_PATH);
  const active = () => NodeFS.existsSync(marker);

  const forget = () => {
    NodeFS.rmSync(marker, { force: true });
    stopWatchdog?.();
    stopWatchdog = null;
  };

  const set = async (on: boolean): Promise<void> => {
    if (on) {
      if (active()) {
        stopWatchdog ??= watchdog(options.serverPid, marker);
        return;
      }
      // Already off without us: someone else's choice, which we must not later undo.
      if (parseSleepDisabled((await options.exec("/usr/bin/pmset", ["-g"])).stdout)) return;
      NodeFS.writeFileSync(marker, "");
      if (!(await options.exec("/usr/bin/sudo", SET_ARGS(true))).ok) return forget();
      stopWatchdog = watchdog(options.serverPid, marker);
      return;
    }
    if (!active()) return;
    // Keep the marker on failure, so the next pass, the watchdog or the next start tries again.
    if ((await options.exec("/usr/bin/sudo", SET_ARGS(false))).ok) forget();
  };

  /** For shutdown, where nothing asynchronous is sure to finish. */
  const releaseSync = (): void => {
    if (!active()) return;
    try {
      NodeChildProcess.execFileSync("/usr/bin/sudo", SET_ARGS(false), {
        stdio: "ignore",
        timeout: 4_000,
      });
      forget();
    } catch {
      // The marker stays for the watchdog and the next start.
    }
  };

  const admin = async (script: string, prompt: string): Promise<void> => {
    const result = await options.exec("/usr/bin/osascript", [
      "-e",
      adminAppleScript(script, prompt),
    ]);
    if (result.ok) return;
    throw new Error(
      result.stderr.includes("-128")
        ? "Cancelled. Nothing was changed."
        : `The setup did not finish: ${result.stderr.trim() || "macOS refused it."}`,
    );
  };

  const setUp = async (): Promise<void> => {
    const rule = sudoersRule(options.user);
    if (rule === null) throw new Error("This account name cannot be written into a sudo rule.");
    await admin(
      setupScript(rule),
      "Omnitrix wants to keep your Mac awake with the lid closed. This lets it switch lid sleep on and off without asking again.",
    );
    // Lists the rule without running it; fails if sudo does not read the folder it went into.
    const check = await options.exec("/usr/bin/sudo", ["-n", "-l", ...SET_ARGS(false).slice(1)]);
    if (!check.ok) {
      throw new Error("The permission was saved, but macOS is not applying it. Nothing changed.");
    }
  };

  const remove = async (): Promise<void> => {
    await set(false);
    await admin(REMOVE_SCRIPT, "Omnitrix wants to remove the lid-closed permission.");
  };

  // Refusals surface from `setUp`, so there is never a silent one to report.
  const blocked = () => false;

  return { ready, active, blocked, set, releaseSync, setUp, remove };
}

export interface LidControl {
  /** Lid sleep can be switched without asking. */
  readonly ready: () => boolean;
  /** Lid sleep is off right now because of us. */
  readonly active: () => boolean;
  /** The system refused the last change. */
  readonly blocked: () => boolean;
  readonly set: (on: boolean) => Promise<void>;
  readonly releaseSync: () => void;
  readonly setUp: () => Promise<void>;
  readonly remove: () => Promise<void>;
}
