// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off -- Runs the external Omnitrix repacker, outside Effect services.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";

import { omnitrixPaths } from "@t3tools/shared/omnitrixPaths";

/** GitHub repo holding your Omnitrix releases (mod-pack plus repacker). */
export const OMNITRIX_RELEASE_REPO = process.env.OMNITRIX_REPO ?? "TeddyBearies/t3-omnitrix";

const resolvePaths = (homeDir: string) =>
  omnitrixPaths({
    homeDir,
    t3Home: process.env.T3CODE_HOME,
    joinPath: NodePath.join,
  });
const repackerDir = (homeDir: string) => resolvePaths(homeDir).repackerDir;
const repackerPath = (homeDir: string) => resolvePaths(homeDir).repackerScriptPath;

export interface OmnitrixUpdateInfo {
  readonly officialInstalled: string | null;
  readonly officialLatest: string | null;
  readonly omnitrixInstalledTag: string | null;
  readonly omnitrixInstalledBase: string | null;
  readonly omnitrixLatestTag: string | null;
  readonly omnitrixBuiltFor: string | null;
  readonly releaseRepo: string;
  /** Official T3 Code is open; a full update would close it. */
  readonly officialRunning: boolean;
  /** Installed Omnitrix uses its own isolated identity and data directory. */
  readonly isolatedIdentity: boolean;
  readonly updateRunning: boolean;
  readonly started: boolean;
  readonly lastUpdate: {
    readonly state: string;
    readonly finishedAt: string | null;
    readonly summary: string | null;
    readonly error: string | null;
    readonly steps: ReadonlyArray<string>;
  } | null;
  readonly summary: string;
}

async function fetchBytes(url: string): Promise<Buffer | null> {
  const res = await fetch(url, { redirect: "follow", headers: { "User-Agent": "t3-omnitrix-updater" } });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

/**
 * Downloads the repacker from your latest release and installs it only if it matches the published
 * checksum. Returns false (keeping the current copy) when the release can't be verified.
 */
async function refreshRepacker(homeDir: string): Promise<{ ok: boolean; reason?: string }> {
  const base = `https://github.com/${OMNITRIX_RELEASE_REPO}/releases/latest/download`;
  const [script, sum] = await Promise.all([
    fetchBytes(`${base}/omnitrix-repack.mjs`).catch(() => null),
    fetchBytes(`${base}/omnitrix-repack.mjs.sha256`).catch(() => null),
  ]);
  if (!script) return { ok: false, reason: `Couldn't download the repacker from github.com/${OMNITRIX_RELEASE_REPO}.` };
  const expected = sum?.toString("utf8").trim().split(/\s+/)[0]?.toLowerCase();
  if (!expected) {
    return { ok: false, reason: "The latest release has no omnitrix-repack.mjs.sha256, so it can't be verified." };
  }
  const actual = NodeCrypto.createHash("sha256").update(script).digest("hex");
  if (actual !== expected) return { ok: false, reason: "The downloaded repacker doesn't match its checksum." };
  NodeFs.mkdirSync(repackerDir(homeDir), { recursive: true });
  const partial = `${repackerPath(homeDir)}.partial`;
  NodeFs.writeFileSync(partial, script, { mode: 0o755 });
  NodeFs.renameSync(partial, repackerPath(homeDir));
  return { ok: true };
}

function runRepacker(homeDir: string, args: ReadonlyArray<string>): Promise<string> {
  // Old repackers ran a full install for unknown arguments. Never run one that lacks update-all.
  const source = NodeFs.readFileSync(repackerPath(homeDir), "utf8");
  if (!source.includes("update-all")) {
    return Promise.reject(
      new Error("The installed repacker is too old. Publish a new Omnitrix release, then try again."),
    );
  }
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      process.execPath,
      [repackerPath(homeDir), ...args],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => (error ? reject(new Error(stderr || stdout || error.message)) : resolve(stdout)),
    );
  });
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(NodeFs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const str = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A live update holds update.lock with its pid. */
function updateLockHolder(homeDir: string): number | null {
  const pid = readJson(NodePath.join(repackerDir(homeDir), "update.lock"))?.["pid"];
  return pidAlive(pid) ? (pid as number) : null;
}

function readLastUpdate(homeDir: string): OmnitrixUpdateInfo["lastUpdate"] {
  const paths = resolvePaths(homeDir);
  const status = readJson(paths.updateStatusPath);
  if (!status) return null;
  // A "running" status whose updater died (crash, reboot) would otherwise show as running forever.
  const interrupted =
    status["state"] === "running" && "pid" in status && !pidAlive(status["pid"]);
  const steps = Array.isArray(status["steps"]) ? status["steps"] : [];
  return {
    state: interrupted ? "interrupted" : (str(status["state"]) ?? "unknown"),
    finishedAt: str(status["finishedAt"]),
    summary: str(status["summary"]),
    error: interrupted
      ? `The update stopped before it finished. Details are in ${paths.updateLogPath}.`
      : str(status["error"]),
    steps: steps.map((s) => str((s as Record<string, unknown>)?.["label"]) ?? "").filter(Boolean),
  };
}

export async function checkOmnitrixUpdates(homeDir: string): Promise<OmnitrixUpdateInfo> {
  const refreshed = await refreshRepacker(homeDir);
  if (!NodeFs.existsSync(repackerPath(homeDir))) {
    throw new Error(refreshed.reason ?? "The Omnitrix repacker isn't installed.");
  }
  const raw = JSON.parse(await runRepacker(homeDir, ["check", "--json"])) as Record<string, unknown>;
  if (raw["action"] !== "check") {
    throw new Error(refreshed.reason ?? "The installed repacker is too old to check for updates.");
  }
  const installed = (raw["omnitrixInstalled"] ?? null) as Record<string, unknown> | null;
  const info = {
    officialInstalled: str(raw["officialInstalled"]),
    officialLatest: str(raw["officialLatest"]),
    omnitrixInstalledTag: str(installed?.["releaseTag"]),
    omnitrixInstalledBase: str(installed?.["t3Version"]),
    omnitrixLatestTag: str(raw["omnitrixLatestTag"]),
    omnitrixBuiltFor: str(raw["omnitrixBuiltFor"]),
    releaseRepo: str(raw["releaseRepo"]) ?? OMNITRIX_RELEASE_REPO,
    officialRunning: raw["officialRunning"] === true,
    isolatedIdentity: raw["isolatedIdentity"] === true,
    updateRunning: updateLockHolder(homeDir) !== null,
    started: false,
    lastUpdate: readLastUpdate(homeDir),
  };
  return {
    ...info,
    summary: refreshed.ok ? "Checked for updates." : `Checked with the repacker already installed. ${refreshed.reason}`,
  };
}

/**
 * Starts the update in its own process: it downloads and builds everything, then quits this app,
 * swaps the new build in and reopens it. It must outlive this server, so it is fully detached.
 */
export async function startOmnitrixUpdate(
  homeDir: string,
  options: { readonly omnitrixOnly: boolean },
): Promise<OmnitrixUpdateInfo> {
  const holder = updateLockHolder(homeDir);
  if (holder !== null) throw new Error(`An update is already running (process ${holder}).`);
  const refreshed = await refreshRepacker(homeDir);
  if (!refreshed.ok) throw new Error(refreshed.reason);
  const info = await checkOmnitrixUpdates(homeDir);
  const log = NodeFs.openSync(NodePath.join(repackerDir(homeDir), "update.log"), "w");
  const child = NodeChildProcess.spawn(process.execPath, [
      repackerPath(homeDir),
      "update-all",
      "--relaunch",
      // Never close official T3 Code by surprise: the UI asks first, and the updater re-checks.
      options.omnitrixOnly ? "--skip-official" : "--skip-official-if-running",
    ], {
    detached: true,
    stdio: ["ignore", log, log],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.unref();
  NodeFs.closeSync(log);
  return { ...info, started: true, summary: "Update started. Omnitrix will restart when it's ready." };
}
