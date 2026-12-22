// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off -- Runs the external Omnitrix repacker, outside Effect services.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type {
  ServerCustomUpdateAction,
  ServerCustomUpdateLastUpdate,
  ServerCustomUpdateResult,
} from "@t3tools/contracts";
import {
  OMNITRIX_IDENTITY_MARKER_FILE,
  omnitrixPaths,
  type OmnitrixPaths,
} from "@t3tools/shared/omnitrixPaths";
import { compareSemverVersions } from "@t3tools/shared/semver";

/** GitHub repo holding your Omnitrix releases (mod-pack plus repacker). */
export const OMNITRIX_RELEASE_REPO = process.env.OMNITRIX_REPO ?? "TeddyBearies/t3-omnitrix";
const OFFICIAL_REPO = process.env.T3_OFFICIAL_REPO ?? "pingdotgg/t3code";

/** The machine the updater is asked about. Defaults to the running process; tests pass their own. */
export interface OmnitrixUpdaterHost {
  readonly execPath: string;
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
}

// oxlint-disable-next-line t3code/no-global-process-runtime -- the real host, only where no test supplies one
const HOST_PLATFORM = process.platform;
const currentHost = (): OmnitrixUpdaterHost => ({
  execPath: process.execPath,
  platform: HOST_PLATFORM,
  env: process.env,
});

const resolvePaths = (homeDir: string, host: OmnitrixUpdaterHost = currentHost()): OmnitrixPaths =>
  omnitrixPaths({
    homeDir,
    t3Home: host.env.T3CODE_HOME,
    joinPath: NodePath.join,
  });
const githubCachePath = (paths: OmnitrixPaths) =>
  NodePath.join(paths.repackerDir, "github-cache.json");
const backupDirOf = (paths: OmnitrixPaths) => NodePath.join(paths.repackerDir, "backup");

export type OmnitrixUpdateInfo = ServerCustomUpdateResult;

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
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
function updateLockHolder(paths: OmnitrixPaths): number | null {
  const pid = readJson(paths.updateLockPath)?.["pid"];
  return pidAlive(pid) ? (pid as number) : null;
}

function readLastUpdate(paths: OmnitrixPaths): ServerCustomUpdateLastUpdate | null {
  const status = readJson(paths.updateStatusPath);
  if (!status) return null;
  // A "running" status whose updater died (crash, reboot) would otherwise show as running forever.
  const interrupted = status["state"] === "running" && "pid" in status && !pidAlive(status["pid"]);
  const steps = Array.isArray(status["steps"]) ? status["steps"] : [];
  const kind =
    status["kind"] === "restore" ? "restore" : status["kind"] === "update" ? "update" : undefined;
  return {
    state: interrupted ? "interrupted" : (str(status["state"]) ?? "unknown"),
    finishedAt: str(status["finishedAt"]),
    summary: str(status["summary"]),
    error: interrupted
      ? `The update stopped before it finished. Details are in ${paths.updateLogPath}.`
      : str(status["error"]),
    steps: steps.map((s) => str((s as Record<string, unknown>)?.["label"]) ?? "").filter(Boolean),
    ...(kind ? { kind } : {}),
    targetTag: str(status["targetTag"]),
    startedAt: str(status["startedAt"]),
  };
}

const identityMarkerPath = (appPath: string, platform: NodeJS.Platform) =>
  platform === "darwin"
    ? NodePath.join(appPath, "Contents", "Resources", OMNITRIX_IDENTITY_MARKER_FILE)
    : NodePath.join(appPath, "resources", OMNITRIX_IDENTITY_MARKER_FILE);

const looksLikeOmnitrixApp = (appPath: string, platform: NodeJS.Platform) =>
  NodeFS.existsSync(identityMarkerPath(appPath, platform)) ||
  /t3 omnitrix/i.test(NodePath.basename(appPath));

/**
 * The Omnitrix app this server is running inside, or null when it is not running from one (a dev server,
 * or official T3 Code). The updater swaps this exact app, so an app dragged to /Applications from a DMG is
 * updated in place instead of a second copy appearing in ~/Applications.
 */
export function resolveRunningOmnitrixApp(
  host: OmnitrixUpdaterHost = currentHost(),
): string | null {
  const fromEnv = host.env.OMNITRIX_APP_PATH?.trim();
  if (fromEnv && NodeFS.existsSync(fromEnv) && looksLikeOmnitrixApp(fromEnv, host.platform))
    return fromEnv;
  if (host.platform === "darwin") {
    let dir = NodePath.dirname(host.execPath);
    while (dir !== NodePath.dirname(dir)) {
      if (dir.endsWith(".app")) return looksLikeOmnitrixApp(dir, host.platform) ? dir : null;
      dir = NodePath.dirname(dir);
    }
    return null;
  }
  if (host.platform === "win32") {
    const dir = NodePath.dirname(host.execPath);
    return NodeFS.existsSync(identityMarkerPath(dir, host.platform)) ? dir : null;
  }
  return null;
}

/** Where the repacker installs Omnitrix when it is not told otherwise. */
function defaultOmnitrixAppPath(homeDir: string, host: OmnitrixUpdaterHost): string | null {
  if (host.platform === "darwin") return NodePath.join(homeDir, "Applications", "T3 Omnitrix.app");
  if (host.platform === "win32") {
    const localAppData = host.env.LOCALAPPDATA ?? NodePath.join(homeDir, "AppData", "Local");
    return NodePath.join(localAppData, "Programs", "T3 Omnitrix");
  }
  return null;
}

interface InstalledBuild {
  readonly releaseTag: string | null;
  readonly t3Version: string | null;
  readonly commit: string | null;
}

/**
 * Which build is installed, the same way the repacker works it out: the bundle's own record first, so a
 * newer app dragged into place is noticed at once; the install record of the last in-app update for a
 * bundle that predates build records. A local build records no release tag on purpose.
 */
function readInstalledBuild(
  appPath: string | null,
  platform: NodeJS.Platform,
  paths: OmnitrixPaths,
): InstalledBuild {
  const identity = appPath ? readJson(identityMarkerPath(appPath, platform)) : null;
  if (identity && ("releaseTag" in identity || "builtAt" in identity)) {
    return {
      releaseTag: str(identity["releaseTag"]),
      t3Version: str(identity["t3Version"]),
      commit: str(identity["commit"]),
    };
  }
  const record = readJson(paths.installedRecordPath);
  return {
    releaseTag: str(record?.["releaseTag"]),
    t3Version: str(record?.["t3Version"]),
    commit: str(record?.["commit"]),
  };
}

function readMacBundleVersion(appPath: string): string | null {
  try {
    const plist = NodeFS.readFileSync(NodePath.join(appPath, "Contents", "Info.plist"), "utf8");
    return (
      /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/
        .exec(plist)?.[1]
        ?.trim() ?? null
    );
  } catch {
    return null;
  }
}

const OFFICIAL_MAC_APPS = [
  "/Applications/T3 Code.app",
  "/Applications/T3 Code (Beta).app",
  "/Applications/T3 Code (Alpha).app",
  "/Applications/T3 Code (Nightly).app",
];

function readOfficialInstalledVersion(platform: NodeJS.Platform): string | null {
  if (platform !== "darwin") return null;
  const app = OFFICIAL_MAC_APPS.find((candidate) => NodeFS.existsSync(candidate));
  return app ? readMacBundleVersion(app) : null;
}

/** The app an update replaced, kept in the repacker folder so it can be put back. */
function readBackup(
  paths: OmnitrixPaths,
  appPath: string | null,
  platform: NodeJS.Platform,
): { readonly hasBackup: boolean; readonly backupReleaseTag: string | null } {
  // Windows updates patch the install in place; there is nothing to put back.
  if (platform !== "darwin" || !appPath) return { hasBackup: false, backupReleaseTag: null };
  const backup = NodePath.join(backupDirOf(paths), NodePath.basename(appPath));
  const whole =
    NodeFS.existsSync(NodePath.join(backup, "Contents", "Resources", "app.asar")) &&
    NodeFS.existsSync(NodePath.join(backup, "Contents", "Info.plist"));
  if (!whole) return { hasBackup: false, backupReleaseTag: null };
  const identity = readJson(identityMarkerPath(backup, platform));
  const record = readJson(NodePath.join(backupDirOf(paths), "omnitrix-backup.json"));
  return {
    hasBackup: true,
    backupReleaseTag:
      (identity && ("releaseTag" in identity || "builtAt" in identity)
        ? str(identity["releaseTag"])
        : null) ?? str(record?.["releaseTag"]),
  };
}

interface CachedRelease {
  readonly tag: string;
  readonly name: string | null;
  readonly body: string | null;
  readonly publishedAt: string | null;
  readonly url: string | null;
  readonly checkedAt: string | null;
}

interface ReleaseCache {
  readonly official: CachedRelease | null;
  readonly omnitrix: CachedRelease | null;
  /** The T3 Code version the latest Omnitrix release is built on. */
  readonly omnitrixBuiltFor: string | null;
}

function readReleaseCache(paths: OmnitrixPaths): ReleaseCache {
  const cache = readJson(githubCachePath(paths));
  const releases = (cache?.["version"] === 1 ? cache["releases"] : null) as Record<
    string,
    unknown
  > | null;
  const entryFor = (repo: string): CachedRelease | null => {
    const entry = releases?.[`https://api.github.com/repos/${repo}/releases/latest`] as
      | Record<string, unknown>
      | undefined;
    const release = entry?.["release"] as Record<string, unknown> | undefined;
    const tag = str(release?.["tag_name"]);
    return tag
      ? {
          tag,
          name: str(release?.["name"]),
          body: str(release?.["body"]),
          publishedAt: str(release?.["published_at"]),
          url: str(release?.["html_url"]),
          checkedAt: str(entry?.["checkedAt"]),
        }
      : null;
  };
  const omnitrix = entryFor(OMNITRIX_RELEASE_REPO);
  const manifests = cache?.["manifests"] as Record<string, Record<string, unknown>> | undefined;
  return {
    official: entryFor(OFFICIAL_REPO),
    omnitrix,
    omnitrixBuiltFor: omnitrix ? str(manifests?.[omnitrix.tag]?.["t3Version"]) : null,
  };
}

export interface OmnitrixUpdateFlags {
  /** A newer published Omnitrix release exists than the installed one. */
  readonly hasUpdate: boolean;
  /** The installed build is not a known published release, so it can't be compared with one. */
  readonly localBuild: boolean;
  /** Official T3 Code is ahead of the T3 Code version Omnitrix is built on. */
  readonly officialAheadHold: boolean;
  /** Official T3 Code is installed here and has a newer release. */
  readonly officialUpdateAvailable: boolean;
}

export function deriveOmnitrixUpdateFlags(input: {
  readonly installedTag: string | null;
  readonly installedBase: string | null;
  readonly latestTag: string | null;
  readonly builtFor: string | null;
  readonly officialInstalled: string | null;
  readonly officialLatest: string | null;
}): OmnitrixUpdateFlags {
  const { installedTag, latestTag, officialInstalled, officialLatest } = input;
  // The T3 Code version Omnitrix runs on: what is installed, or what the latest release would bring.
  const base = input.installedBase ?? input.builtFor;
  return {
    hasUpdate:
      installedTag !== null &&
      latestTag !== null &&
      compareSemverVersions(latestTag, installedTag) > 0,
    localBuild: installedTag === null,
    officialAheadHold:
      officialLatest !== null && base !== null && compareSemverVersions(officialLatest, base) > 0,
    officialUpdateAvailable:
      officialInstalled !== null &&
      officialLatest !== null &&
      compareSemverVersions(officialLatest, officialInstalled) > 0,
  };
}

interface RemoteFacts {
  readonly officialInstalled: string | null;
  readonly officialLatest: string | null;
  readonly officialRunning: boolean;
  readonly isolatedIdentity: boolean | undefined;
  readonly omnitrixLatestTag: string | null;
  readonly omnitrixBuiltFor: string | null;
  readonly release: Pick<CachedRelease, "name" | "body" | "publishedAt" | "url"> | null;
  readonly checkedAt: string | null;
  readonly rateLimited: boolean;
  readonly stale: boolean;
}

/** Puts what is installed here together with what GitHub last said. */
function composeResult(
  homeDir: string,
  host: OmnitrixUpdaterHost,
  remote: RemoteFacts,
  extra: { readonly started: boolean; readonly summary: string },
): OmnitrixUpdateInfo {
  const paths = resolvePaths(homeDir, host);
  const appPath = resolveRunningOmnitrixApp(host) ?? defaultOmnitrixAppPath(homeDir, host);
  const installed = readInstalledBuild(appPath, host.platform, paths);
  const backup = readBackup(paths, appPath, host.platform);
  const flags = deriveOmnitrixUpdateFlags({
    installedTag: installed.releaseTag,
    installedBase: installed.t3Version,
    latestTag: remote.omnitrixLatestTag,
    builtFor: remote.omnitrixBuiltFor,
    officialInstalled: remote.officialInstalled,
    officialLatest: remote.officialLatest,
  });
  return {
    officialInstalled: remote.officialInstalled,
    officialLatest: remote.officialLatest,
    omnitrixInstalledTag: installed.releaseTag,
    omnitrixInstalledBase: installed.t3Version,
    omnitrixLatestTag: remote.omnitrixLatestTag,
    omnitrixBuiltFor: remote.omnitrixBuiltFor,
    releaseRepo: OMNITRIX_RELEASE_REPO,
    officialRunning: remote.officialRunning,
    ...(remote.isolatedIdentity === undefined ? {} : { isolatedIdentity: remote.isolatedIdentity }),
    updateRunning: updateLockHolder(paths) !== null,
    started: extra.started,
    lastUpdate: readLastUpdate(paths),
    summary: extra.summary,
    omnitrixInstalledCommit: installed.commit,
    omnitrixReleaseName: remote.release?.name ?? null,
    omnitrixReleaseNotes: remote.release?.body ?? null,
    omnitrixPublishedAt: remote.release?.publishedAt ?? null,
    omnitrixReleaseUrl: remote.release?.url ?? null,
    ...flags,
    hasBackup: backup.hasBackup,
    backupReleaseTag: backup.backupReleaseTag,
    rateLimited: remote.rateLimited,
    stale: remote.stale,
    checkedAt: remote.checkedAt,
  };
}

/** Facts the saved GitHub answers can give without any network. */
function remoteFactsFromCache(
  paths: OmnitrixPaths,
  host: OmnitrixUpdaterHost,
  appPath: string | null,
) {
  const cache = readReleaseCache(paths);
  return {
    officialInstalled: readOfficialInstalledVersion(host.platform),
    officialLatest: cache.official ? cache.official.tag.replace(/^v/, "") : null,
    officialRunning: false,
    isolatedIdentity: appPath
      ? NodeFS.existsSync(identityMarkerPath(appPath, host.platform))
      : undefined,
    omnitrixLatestTag: cache.omnitrix?.tag ?? null,
    omnitrixBuiltFor: cache.omnitrixBuiltFor,
    release: cache.omnitrix,
    checkedAt: cache.omnitrix?.checkedAt ?? null,
    rateLimited: false,
    stale: false,
  } satisfies RemoteFacts;
}

async function fetchBytes(url: string): Promise<Buffer | null> {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "t3-omnitrix-updater" },
  });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

/**
 * Downloads the repacker from your latest release and installs it only if it matches the published
 * checksum. Returns false (keeping the current copy) when the release can't be verified. The copy it
 * replaces is kept next to it as `.prev`.
 */
async function refreshRepacker(paths: OmnitrixPaths): Promise<{ ok: boolean; reason?: string }> {
  const base = `https://github.com/${OMNITRIX_RELEASE_REPO}/releases/latest/download`;
  const [script, sum] = await Promise.all([
    fetchBytes(`${base}/omnitrix-repack.mjs`).catch(() => null),
    fetchBytes(`${base}/omnitrix-repack.mjs.sha256`).catch(() => null),
  ]);
  if (!script)
    return {
      ok: false,
      reason: `Couldn't download the repacker from github.com/${OMNITRIX_RELEASE_REPO}.`,
    };
  const expected = sum?.toString("utf8").trim().split(/\s+/)[0]?.toLowerCase();
  if (!expected) {
    return {
      ok: false,
      reason: "The latest release has no omnitrix-repack.mjs.sha256, so it can't be verified.",
    };
  }
  const actual = NodeCrypto.createHash("sha256").update(script).digest("hex");
  if (actual !== expected)
    return { ok: false, reason: "The downloaded repacker doesn't match its checksum." };
  NodeFS.mkdirSync(paths.repackerDir, { recursive: true });
  const current = NodeFS.existsSync(paths.repackerScriptPath)
    ? NodeFS.readFileSync(paths.repackerScriptPath)
    : null;
  if (current && NodeCrypto.createHash("sha256").update(current).digest("hex") === actual)
    return { ok: true };
  if (current) NodeFS.writeFileSync(`${paths.repackerScriptPath}.prev`, current, { mode: 0o755 });
  const partial = `${paths.repackerScriptPath}.partial`;
  NodeFS.writeFileSync(partial, script, { mode: 0o755 });
  NodeFS.renameSync(partial, paths.repackerScriptPath);
  return { ok: true };
}

/** Only fetches the repacker when there is none yet; a check must never replace one that is already here. */
async function ensureRepacker(paths: OmnitrixPaths): Promise<void> {
  if (NodeFS.existsSync(paths.repackerScriptPath)) return;
  const seeded = await refreshRepacker(paths);
  if (!seeded.ok) throw new Error(seeded.reason ?? "The Omnitrix repacker isn't installed.");
}

/** Old repackers ran a full install for unknown arguments, so only run one that knows the command. */
function assertRepackerKnows(paths: OmnitrixPaths, command: string, tooOld: string): void {
  const source = NodeFS.readFileSync(paths.repackerScriptPath, "utf8");
  if (!source.includes(`"${command}"`)) throw new Error(tooOld);
}

function appPathArgs(appPath: string | null): ReadonlyArray<string> {
  return appPath ? ["--app-path", appPath] : [];
}

function runRepacker(paths: OmnitrixPaths, args: ReadonlyArray<string>): Promise<string> {
  assertRepackerKnows(
    paths,
    "update-all",
    "The installed repacker is too old. Publish a new Omnitrix release, then try again.",
  );
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      process.execPath,
      [paths.repackerScriptPath, ...args],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) =>
        error ? reject(new Error(stderr || stdout || error.message)) : resolve(stdout),
    );
  });
}

/** Starts the repacker in its own process: it quits this app, swaps the build and reopens it. */
function spawnDetachedRepacker(paths: OmnitrixPaths, args: ReadonlyArray<string>): void {
  NodeFS.mkdirSync(paths.repackerDir, { recursive: true });
  const log = NodeFS.openSync(paths.updateLogPath, "w");
  try {
    const child = NodeChildProcess.spawn(process.execPath, [paths.repackerScriptPath, ...args], {
      detached: true,
      stdio: ["ignore", log, log],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    child.unref();
  } finally {
    NodeFS.closeSync(log);
  }
}

/**
 * What is installed and what GitHub last said, from local files alone: no network and no subprocess, so
 * it is cheap to poll while an update runs and instant at startup.
 */
export function readOmnitrixUpdateStatus(
  homeDir: string,
  host: OmnitrixUpdaterHost = currentHost(),
): OmnitrixUpdateInfo {
  const paths = resolvePaths(homeDir, host);
  const appPath = resolveRunningOmnitrixApp(host) ?? defaultOmnitrixAppPath(homeDir, host);
  return composeResult(homeDir, host, remoteFactsFromCache(paths, host, appPath), {
    started: false,
    summary: "",
  });
}

export async function checkOmnitrixUpdates(
  homeDir: string,
  host: OmnitrixUpdaterHost = currentHost(),
): Promise<OmnitrixUpdateInfo> {
  const paths = resolvePaths(homeDir, host);
  await ensureRepacker(paths);
  const runningApp = resolveRunningOmnitrixApp(host);
  const raw = JSON.parse(
    await runRepacker(paths, ["check", "--json", ...appPathArgs(runningApp)]),
  ) as Record<string, unknown>;
  if (raw["action"] !== "check") {
    throw new Error("The installed repacker is too old to check for updates.");
  }
  const fromCache = remoteFactsFromCache(
    paths,
    host,
    runningApp ?? defaultOmnitrixAppPath(homeDir, host),
  );
  const rateLimited = raw["rateLimited"] === true;
  const stale = raw["stale"] === true;
  return composeResult(
    homeDir,
    host,
    {
      officialInstalled: str(raw["officialInstalled"]),
      officialLatest: str(raw["officialLatest"]),
      officialRunning: raw["officialRunning"] === true,
      isolatedIdentity: raw["isolatedIdentity"] === true,
      omnitrixLatestTag: str(raw["omnitrixLatestTag"]),
      omnitrixBuiltFor: str(raw["omnitrixBuiltFor"]),
      // The repacker has just refreshed its saved answers, so release details come from the same file.
      release: fromCache.release,
      checkedAt: fromCache.checkedAt,
      rateLimited,
      stale,
    },
    {
      started: false,
      summary: rateLimited
        ? "GitHub is limiting requests right now, so this is the last known answer."
        : stale
          ? "Couldn't reach GitHub, so this is the last known answer."
          : "Checked for updates.",
    },
  );
}

/**
 * Starts the update in its own process: it downloads and builds everything, then quits this app,
 * swaps the new build in and reopens it. It must outlive this server, so it is fully detached.
 */
export async function startOmnitrixUpdate(
  homeDir: string,
  options: { readonly omnitrixOnly: boolean },
  host: OmnitrixUpdaterHost = currentHost(),
): Promise<OmnitrixUpdateInfo> {
  const paths = resolvePaths(homeDir, host);
  const holder = updateLockHolder(paths);
  if (holder !== null) throw new Error(`An update is already running (process ${holder}).`);
  // The release's own repacker does the update, so it is the one place the installed copy is replaced.
  const refreshed = await refreshRepacker(paths);
  if (!refreshed.ok) throw new Error(refreshed.reason);
  const info = await checkOmnitrixUpdates(homeDir, host);
  spawnDetachedRepacker(paths, [
    "update-all",
    "--relaunch",
    // Never close official T3 Code by surprise: the UI asks first, and the updater re-checks.
    options.omnitrixOnly ? "--skip-official" : "--skip-official-if-running",
    ...appPathArgs(resolveRunningOmnitrixApp(host)),
  ]);
  return {
    ...info,
    started: true,
    updateRunning: true,
    summary: "Update started. Omnitrix will restart when it's ready.",
  };
}

/** Puts back the Omnitrix app the last update replaced. Runs detached, because it quits this app. */
export async function startOmnitrixRollback(
  homeDir: string,
  host: OmnitrixUpdaterHost = currentHost(),
): Promise<OmnitrixUpdateInfo> {
  const paths = resolvePaths(homeDir, host);
  const holder = updateLockHolder(paths);
  if (holder !== null) throw new Error(`An update is already running (process ${holder}).`);
  if (!NodeFS.existsSync(paths.repackerScriptPath))
    throw new Error("The Omnitrix repacker isn't installed.");
  assertRepackerKnows(
    paths,
    "rollback",
    "The installed repacker can't restore a previous version yet. Update Omnitrix once, then try again.",
  );
  const info = readOmnitrixUpdateStatus(homeDir, host);
  if (info.hasBackup !== true) throw new Error("There is no previous version to restore.");
  spawnDetachedRepacker(paths, [
    "rollback",
    "--relaunch",
    ...appPathArgs(resolveRunningOmnitrixApp(host)),
  ]);
  return {
    ...info,
    started: true,
    updateRunning: true,
    summary: "Restoring the previous version. Omnitrix will restart when it's ready.",
  };
}

export function runOmnitrixUpdateAction(
  homeDir: string,
  action: ServerCustomUpdateAction,
): Promise<OmnitrixUpdateInfo> {
  switch (action) {
    case "status":
      return Promise.resolve(readOmnitrixUpdateStatus(homeDir));
    case "check":
      return checkOmnitrixUpdates(homeDir);
    case "rollback":
      return startOmnitrixRollback(homeDir);
    case "update":
    case "update-omnitrix":
      return startOmnitrixUpdate(homeDir, { omnitrixOnly: action === "update-omnitrix" });
  }
}
