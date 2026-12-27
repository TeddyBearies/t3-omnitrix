import * as childProcess from "node:child_process";
import { fetchWithRetry } from "./net.js";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { omnitrixPaths, writeJsonAtomic } from "@t3-omnitrix/config/node";
import {
  buildMacDragWatcher,
  detectT3Installs,
  hasIsolatedOmnitrixIdentity,
  type OmnitrixBuildMetadata,
  readOmnitrixIdentityMetadata,
  repackMacAppFromDists,
  repackWinAppFromDists,
  runExec,
  tarCommand,
  windowsBaseApp,
} from "./index.js";

/** Where official T3 Code is released, and where your Omnitrix releases live. */
export const OFFICIAL_REPO = process.env.T3_OFFICIAL_REPO ?? "pingdotgg/t3code";
export const RELEASE_REPO = process.env.OMNITRIX_REPO ?? "TeddyBearies/t3-omnitrix";

export const WORK_DIR = omnitrixPaths(os.homedir()).repackerDir;
/** Written while an update runs and when it ends, so the app can show the result after relaunch. */
export const UPDATE_STATUS_FILE = path.join(WORK_DIR, "last-update.json");
/** Which release is installed. Written only after a successful install. */
export const INSTALLED_FILE = path.join(WORK_DIR, "installed.json");
/** Holds the pid of the running update so two can never swap the same app at once. */
export const UPDATE_LOCK_FILE = path.join(WORK_DIR, "update.lock");

/** Every file the updater keeps in its work folder, so tests and callers can point it elsewhere. */
export interface UpdaterPaths {
  readonly workDir: string;
  readonly statusFile: string;
  readonly installedFile: string;
  readonly lockFile: string;
  /** ETag-cached GitHub release lookups, so a re-check costs no rate limit when nothing changed. */
  readonly githubCacheFile: string;
  /** The app an update or restore replaced, kept so it can be put back. */
  readonly backupDir: string;
}

export const updaterPaths = (workDir: string = WORK_DIR): UpdaterPaths => ({
  workDir,
  statusFile: path.join(workDir, "last-update.json"),
  installedFile: path.join(workDir, "installed.json"),
  lockFile: path.join(workDir, "update.lock"),
  githubCacheFile: path.join(workDir, "github-cache.json"),
  backupDir: path.join(workDir, "backup"),
});

export function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The pid holding the update lock, or null when no live update holds it. */
export function updateLockHolder(paths: UpdaterPaths = updaterPaths()): number | null {
  const lock = readJson<{ pid?: number }>(paths.lockFile);
  return lock && pidAlive(lock.pid) ? (lock.pid as number) : null;
}

function acquireUpdateLock(paths: UpdaterPaths): () => void {
  const holder = updateLockHolder(paths);
  if (holder !== null && holder !== process.pid) {
    throw new Error(`Another update is already running (process ${holder}).`);
  }
  fs.mkdirSync(paths.workDir, { recursive: true });
  fs.writeFileSync(paths.lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  return () => {
    if (readJson<{ pid?: number }>(paths.lockFile)?.pid === process.pid) fs.rmSync(paths.lockFile, { force: true });
  };
}

export interface OmnitrixManifest {
  /** Official T3 Code version the mod-pack was built against. Omnitrix is always built on that version. */
  readonly t3Version: string;
  readonly commit?: string;
  readonly builtAt?: string;
  /** The release this mod-pack was published as (for example `v0.3.2`). */
  readonly releaseTag?: string;
}

export interface InstalledRecord {
  readonly releaseTag: string;
  readonly t3Version: string;
  readonly installedAt: string;
  readonly commit?: string | null;
}

/** The Omnitrix build that is installed, resolved from the running bundle first and the install record second. */
export interface InstalledBuild extends OmnitrixBuildMetadata {
  readonly source: "bundle" | "install-record" | "unknown";
}

/** Details of the app an update or restore replaced. */
export interface BackupInfo {
  readonly hasBackup: boolean;
  readonly backupReleaseTag: string | null;
  readonly backupAppPath: string | null;
}

export interface UpdateCheck {
  readonly platform: NodeJS.Platform;
  readonly officialAppPath: string | null;
  readonly officialInstalled: string | null;
  readonly officialLatest: string | null;
  /** The install record left by the last in-app update (`installed.json`). */
  readonly omnitrixInstalled: InstalledRecord | null;
  /** The installed build as resolved from the running bundle, falling back to the install record. */
  readonly omnitrixInstalledBuild: InstalledBuild;
  readonly omnitrixLatestTag: string | null;
  readonly omnitrixBuiltFor: string | null;
  readonly omnitrixReleaseName: string | null;
  /** GitHub's release description, cut to a safe size. */
  readonly omnitrixReleaseNotes: string | null;
  readonly omnitrixPublishedAt: string | null;
  readonly omnitrixReleaseUrl: string | null;
  /** The Omnitrix app this check and any update would act on. */
  readonly omnitrixAppPath: string;
  /** Official T3 Code is open right now; updating it would close it. */
  readonly officialRunning: boolean;
  /** Installed Omnitrix has its own bundle id and isolated data folder. */
  readonly isolatedIdentity: boolean;
  /** An update is already running (pid), or null. */
  readonly updateRunningPid: number | null;
  readonly hasBackup: boolean;
  readonly backupReleaseTag: string | null;
  readonly backupAppPath: string | null;
  /** GitHub refused the lookup for rate limits; the answer came from the last good one. */
  readonly rateLimited: boolean;
  /** The answer came from the cache because GitHub could not be reached. */
  readonly stale: boolean;
  readonly releaseRepo: string;
}

// ---------------------------------------------------------------------------------------------
// GitHub lookups, cached by ETag
// ---------------------------------------------------------------------------------------------

const GITHUB_HEADERS = { "User-Agent": "t3-omnitrix-updater", Accept: "application/vnd.github+json" };
const RELEASE_NOTES_LIMIT_BYTES = 8 * 1024;
const GITHUB_CACHE_VERSION = 1;

export interface GithubRelease {
  readonly tag_name: string;
  readonly name?: string | null;
  readonly body?: string | null;
  readonly published_at?: string | null;
  readonly html_url?: string | null;
  readonly assets: ReadonlyArray<{ readonly name: string; readonly browser_download_url: string }>;
}

interface GithubCacheFile {
  readonly version: typeof GITHUB_CACHE_VERSION;
  readonly releases: Record<string, { readonly etag: string | null; readonly checkedAt: string; readonly release: GithubRelease }>;
  /** A release's manifest never changes once published, so it is kept by tag. */
  readonly manifests: Record<string, OmnitrixManifest>;
}

export interface ReleaseLookup {
  readonly release: GithubRelease | null;
  readonly rateLimited: boolean;
  readonly stale: boolean;
}

type FetchLike = typeof fetch;

/** Cuts text to a byte budget on a line boundary, never in the middle of a character. */
export function truncateReleaseNotes(text: string, limitBytes: number = RELEASE_NOTES_LIMIT_BYTES): string {
  if (Buffer.byteLength(text, "utf8") <= limitBytes) return text;
  let cut = Buffer.from(text, "utf8").subarray(0, limitBytes).toString("utf8");
  // A cut inside a multi-byte character decodes to U+FFFD at the end; drop it.
  cut = cut.replace(/\uFFFD+$/u, "");
  const lastBreak = cut.lastIndexOf("\n");
  if (lastBreak > cut.length * 0.6) cut = cut.slice(0, lastBreak);
  return `${cut.trimEnd()}\n…`;
}

function slimRelease(raw: unknown): GithubRelease | null {
  if (!raw || typeof raw !== "object") return null;
  const release = raw as Record<string, unknown>;
  if (typeof release["tag_name"] !== "string" || !release["tag_name"]) return null;
  const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);
  const assets = Array.isArray(release["assets"]) ? release["assets"] : [];
  const body = text(release["body"]);
  return {
    tag_name: release["tag_name"],
    name: text(release["name"]),
    body: body === null ? null : truncateReleaseNotes(body),
    published_at: text(release["published_at"]),
    html_url: text(release["html_url"]),
    assets: assets.flatMap((asset) => {
      const entry = asset as Record<string, unknown>;
      return typeof entry["name"] === "string" && typeof entry["browser_download_url"] === "string"
        ? [{ name: entry["name"], browser_download_url: entry["browser_download_url"] }]
        : [];
    }),
  };
}

function readGithubCache(paths: UpdaterPaths): GithubCacheFile {
  const cache = readJson<GithubCacheFile>(paths.githubCacheFile);
  return cache?.version === GITHUB_CACHE_VERSION && cache.releases && cache.manifests
    ? cache
    : { version: GITHUB_CACHE_VERSION, releases: {}, manifests: {} };
}

/**
 * Applies one change to the cache. The file is read again right here, with nothing awaited before the
 * write, so two lookups that finish close together (the official and Omnitrix checks run side by side)
 * each keep the other's entry instead of one overwriting the other.
 */
function updateGithubCache(paths: UpdaterPaths, change: (current: GithubCacheFile) => GithubCacheFile): void {
  writeJsonAtomic(paths.githubCacheFile, change(readGithubCache(paths)));
}

function isRateLimited(res: Response): boolean {
  if (res.status === 429) return true;
  return res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after"));
}

/**
 * Looks up the latest release of a repo. A repeat lookup sends the stored ETag, and GitHub answers
 * `304 Not Modified` without spending rate limit. When GitHub refuses or can't be reached, the last good
 * answer is returned and marked stale instead of failing the whole check.
 */
export async function fetchLatestRelease(
  repo: string,
  opts: { readonly paths?: UpdaterPaths; readonly fetchImpl?: FetchLike } = {},
): Promise<ReleaseLookup> {
  const paths = opts.paths ?? updaterPaths();
  const doFetch = opts.fetchImpl ?? fetchWithRetry;
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const cache = readGithubCache(paths);
  const cached = cache.releases[url];
  const fromCache = (rateLimited: boolean): ReleaseLookup => ({
    release: cached?.release ?? null,
    rateLimited,
    stale: cached !== undefined,
  });

  let res: Response;
  try {
    res = await doFetch(url, {
      headers: { ...GITHUB_HEADERS, ...(cached?.etag ? { "If-None-Match": cached.etag } : {}) },
      redirect: "follow",
    });
  } catch {
    return fromCache(false);
  }

  if (res.status === 304 && cached) {
    // Nothing changed, but the answer was confirmed just now.
    updateGithubCache(paths, (current) => ({
      ...current,
      releases: {
        ...current.releases,
        [url]: { ...(current.releases[url] ?? cached), checkedAt: new Date().toISOString() },
      },
    }));
    return { release: cached.release, rateLimited: false, stale: false };
  }
  if (isRateLimited(res)) return fromCache(true);
  if (!res.ok) return { release: null, rateLimited: false, stale: false };

  const release = slimRelease(await res.json().catch(() => null));
  if (!release) return fromCache(false);
  updateGithubCache(paths, (current) => ({
    ...current,
    releases: {
      ...current.releases,
      [url]: { etag: res.headers.get("etag"), checkedAt: new Date().toISOString(), release },
    },
  }));
  return { release, rateLimited: false, stale: false };
}

async function getText(url: string, doFetch: FetchLike = fetchWithRetry): Promise<string | null> {
  try {
    const res = await doFetch(url, { headers: { "User-Agent": GITHUB_HEADERS["User-Agent"] }, redirect: "follow" });
    return res.ok ? (await res.text()).trim() : null;
  } catch {
    return null;
  }
}

/** The manifest of a published release, downloaded once and then kept by tag. */
async function loadReleaseManifest(
  release: GithubRelease,
  paths: UpdaterPaths,
  doFetch: FetchLike,
): Promise<OmnitrixManifest | null> {
  const known = readGithubCache(paths).manifests[release.tag_name];
  if (known) return known;
  const asset = release.assets.find((a) => a.name === "omnitrix-manifest.json");
  const text = asset ? await getText(asset.browser_download_url, doFetch) : null;
  if (!text) return null;
  try {
    const manifest = JSON.parse(text) as OmnitrixManifest;
    if (typeof manifest.t3Version !== "string" || manifest.t3Version.length === 0) return null;
    updateGithubCache(paths, (current) => ({
      ...current,
      manifests: { ...current.manifests, [release.tag_name]: manifest },
    }));
    return manifest;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Versions, files and processes
// ---------------------------------------------------------------------------------------------

export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/, "").split("-")[0]!.split(".").map((n) => Number(n) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

export function downloadFile(url: string, destPath: string, showProgress = false): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const partial = `${destPath}.partial`;
  fs.rmSync(partial, { force: true });
  const res = childProcess.spawnSync(
    process.platform === "win32" ? "curl.exe" : "curl",
    ["-fL", "--retry", "3", "--connect-timeout", "15", showProgress ? "--progress-bar" : "-sS", "-o", partial, url],
    { stdio: showProgress ? "inherit" : "pipe", encoding: "utf8" },
  );
  if (res.status !== 0 || !fs.existsSync(partial)) {
    fs.rmSync(partial, { force: true });
    throw new Error(`Download failed: ${url}${res.stderr ? `\n${res.stderr}` : ""}`);
  }
  // Only a complete download takes the real name, so a cut-off one is never mistaken for good.
  fs.renameSync(partial, destPath);
}

function fileHash(file: string, algorithm: "sha256" | "sha512", encoding: "hex" | "base64"): string {
  return crypto.createHash(algorithm).update(fs.readFileSync(file)).digest(encoding);
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Written to a temp file and renamed, so a status poll never reads half a file. */
function writeJson(file: string, value: unknown): void {
  writeJsonAtomic(file, value);
}

/** For files that leave this machine (the release manifest), where the normal file mode matters. */
function writeJsonPlain(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Keeps the newest staged build and the newest backup in workDir, removing older `local-build.*`
 * and `local-backup.*` folders so repeated installs never accumulate gigabytes on disk.
 */
export function pruneOldBuilds(workDir: string = WORK_DIR, keepBuilds = 1, keepBackups = 1): string[] {
  if (!fs.existsSync(workDir)) return [];
  const entries = fs
    .readdirSync(workDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const fullPath = path.join(workDir, entry.name);
      const mtimeMs = fs.statSync(fullPath).mtimeMs;
      return { name: entry.name, fullPath, mtimeMs };
    });
  const prunePrefix = (prefix: string, keep: number) =>
    entries
      .filter((entry) => entry.name.startsWith(prefix))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(keep);

  const removed: string[] = [];
  for (const old of [...prunePrefix("local-build.", keepBuilds), ...prunePrefix("local-backup.", keepBackups)]) {
    try {
      fs.rmSync(old.fullPath, { recursive: true, force: true });
      removed.push(old.name);
    } catch {
      // ignore locked/in-use leftovers
    }
  }
  return removed;
}

export function readMacVersion(appPath: string): string | null {
  return runExec("defaults", ["read", path.join(appPath, "Contents", "Info.plist"), "CFBundleShortVersionString"], {
    check: false,
  }) || null;
}

const macArch = () => (process.arch === "arm64" ? "arm64" : "x64");

/** The official macOS zip for one version, with the sha512 published next to it. */
async function officialMacZip(version: string): Promise<{ url: string; sha512: string }> {
  const tag = `v${version.replace(/^v/, "")}`;
  const base = `https://github.com/${OFFICIAL_REPO}/releases/download/${tag}`;
  const yml = await getText(`${base}/latest-mac.yml`);
  if (!yml) throw new Error(`No macOS build listed for official T3 Code ${tag}.`);
  const entries = [...yml.matchAll(/-\s*url:\s*(\S+)\s+sha512:\s*(\S+)/g)].map((m) => ({ file: m[1]!, sha512: m[2]! }));
  const entry = entries.find((e) => e.file.endsWith(`-${macArch()}.zip`));
  if (!entry) throw new Error(`Official T3 Code ${tag} has no ${macArch()} zip.`);
  return { url: `${base}/${entry.file}`, sha512: entry.sha512 };
}

/** Downloads and unpacks an official T3 Code app (verified against its sha512). Cached per version. */
export async function fetchOfficialMacApp(version: string, log: (m: string) => void): Promise<string> {
  const dir = path.join(WORK_DIR, "official", version.replace(/^v/, ""));
  const existing = fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => n.endsWith(".app")) : undefined;
  if (existing) return path.join(dir, existing);

  const { url, sha512 } = await officialMacZip(version);
  const zip = path.join(WORK_DIR, "downloads", path.basename(url));
  log(`Downloading official T3 Code ${version}…`);
  downloadFile(url, zip);
  if (fileHash(zip, "sha512", "base64") !== sha512) {
    fs.rmSync(zip, { force: true });
    throw new Error(`Checksum mismatch for ${path.basename(url)}.`);
  }
  const unpack = `${dir}.partial`;
  fs.rmSync(unpack, { recursive: true, force: true });
  fs.mkdirSync(unpack, { recursive: true });
  runExec("ditto", ["-x", "-k", zip, unpack]);
  fs.rmSync(zip, { force: true });
  const app = fs.readdirSync(unpack).find((n) => n.endsWith(".app"));
  if (!app) throw new Error(`The official ${version} download contained no app.`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(unpack, dir);
  return path.join(dir, app);
}

/** Process ids of a running app bundle, never including this updater. */
function appPids(appPath: string): { all: number[]; main: number[] } {
  const out = runExec("ps", ["-axo", "pid=,command="], { check: false });
  const all: number[] = [];
  const main: number[] = [];
  for (const line of out.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const command = match[2]!;
    if (pid === process.pid || command.includes("omnitrix-repack") || !command.includes(`${appPath}/Contents/`)) {
      continue;
    }
    all.push(pid);
    if (command.includes(`${appPath}/Contents/MacOS/`)) main.push(pid);
  }
  return { all, main };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function quitMacApp(appPath: string): Promise<boolean> {
  const { main } = appPids(appPath);
  if (main.length === 0) return false;
  for (const pid of main) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  for (let i = 0; i < 40 && appPids(appPath).all.length > 0; i += 1) await sleep(500);
  for (const pid of appPids(appPath).all) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  await sleep(500);
  return true;
}

/** Swaps a finished bundle into place. The old one is kept as a backup and restored on failure. */
function swapBundle(fresh: string, target: string, backup: string): void {
  const move = (from: string, to: string) => {
    try {
      fs.renameSync(from, to);
    } catch {
      runExec("ditto", [from, to]);
      fs.rmSync(from, { recursive: true, force: true });
    }
  };
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.rmSync(backup, { recursive: true, force: true });
  const hadTarget = fs.existsSync(target);
  if (hadTarget) move(target, backup);
  try {
    move(fresh, target);
  } catch (error) {
    if (hadTarget && !fs.existsSync(target)) move(backup, target);
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// What is installed, and what could be restored
// ---------------------------------------------------------------------------------------------

/**
 * Works out which Omnitrix build is installed. The running bundle knows best, so dragging a newer app
 * into place is noticed at once. A bundle that records nothing (made before builds recorded metadata)
 * falls back to the install record the last in-app update left.
 */
export function resolveInstalledBuild(input: {
  readonly appPath: string;
  readonly platform: NodeJS.Platform;
  readonly record: InstalledRecord | null;
}): InstalledBuild {
  const identity = readOmnitrixIdentityMetadata(input.appPath, input.platform);
  if (identity?.recorded) {
    return {
      releaseTag: identity.releaseTag,
      t3Version: identity.t3Version,
      commit: identity.commit,
      builtAt: identity.builtAt,
      source: "bundle",
    };
  }
  if (input.record) {
    return {
      releaseTag: input.record.releaseTag || null,
      t3Version: input.record.t3Version || null,
      commit: input.record.commit ?? null,
      builtAt: input.record.installedAt || null,
      source: "install-record",
    };
  }
  return { releaseTag: null, t3Version: null, commit: null, builtAt: null, source: "unknown" };
}

const backupAppPathFor = (paths: UpdaterPaths, appPath: string) => path.join(paths.backupDir, path.basename(appPath));
const backupRecordPathFor = (paths: UpdaterPaths) => path.join(paths.backupDir, "omnitrix-backup.json");

interface BackupRecord extends OmnitrixBuildMetadata {
  readonly appPath: string;
  readonly savedAt: string;
}

/** Cheap checks that the backup is a whole app. Restoring additionally verifies its signature. */
function looksLikeBundle(appPath: string, platform: NodeJS.Platform): boolean {
  return platform === "darwin"
    ? fs.existsSync(path.join(appPath, "Contents", "Resources", "app.asar")) &&
        fs.existsSync(path.join(appPath, "Contents", "Info.plist"))
    : false;
}

/** On Windows an update patches the install in place, so there is nothing to put back. */
export function describeBackup(paths: UpdaterPaths, appPath: string, platform: NodeJS.Platform): BackupInfo {
  const backup = backupAppPathFor(paths, appPath);
  if (platform !== "darwin" || !looksLikeBundle(backup, platform)) {
    return { hasBackup: false, backupReleaseTag: null, backupAppPath: null };
  }
  const record = readJson<BackupRecord>(backupRecordPathFor(paths));
  const identity = readOmnitrixIdentityMetadata(backup, platform);
  return {
    hasBackup: true,
    backupReleaseTag: (identity?.recorded ? identity.releaseTag : null) ?? record?.releaseTag ?? null,
    backupAppPath: backup,
  };
}

function writeBackupRecord(paths: UpdaterPaths, appPath: string, build: InstalledBuild): void {
  writeJson(backupRecordPathFor(paths), {
    appPath,
    releaseTag: build.releaseTag,
    t3Version: build.t3Version,
    commit: build.commit,
    builtAt: build.builtAt,
    savedAt: new Date().toISOString(),
  } satisfies BackupRecord);
}

/** Records which release is installed, or forgets the record when the build is not a published release. */
function writeInstalledRecord(paths: UpdaterPaths, build: InstalledBuild, installedAt: string): void {
  if (!build.releaseTag || !build.t3Version) {
    fs.rmSync(paths.installedFile, { force: true });
    return;
  }
  writeJson(paths.installedFile, {
    releaseTag: build.releaseTag,
    t3Version: build.t3Version,
    installedAt,
    commit: build.commit,
  } satisfies InstalledRecord);
}

// ---------------------------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------------------------

export async function checkForUpdates(
  opts: { readonly appPath?: string | null; readonly paths?: UpdaterPaths; readonly fetchImpl?: FetchLike } = {},
): Promise<UpdateCheck> {
  const paths = opts.paths ?? updaterPaths();
  const doFetch = opts.fetchImpl ?? fetchWithRetry;
  const installs = detectT3Installs(os.homedir(), process.platform, opts.appPath);
  const [official, omnitrix] = await Promise.all([
    fetchLatestRelease(OFFICIAL_REPO, { paths, fetchImpl: doFetch }),
    fetchLatestRelease(RELEASE_REPO, { paths, fetchImpl: doFetch }),
  ]);
  const manifest = omnitrix.release ? await loadReleaseManifest(omnitrix.release, paths, doFetch) : null;
  const record = readJson<InstalledRecord>(paths.installedFile);
  const installedBuild = resolveInstalledBuild({
    appPath: installs.omnitrixAppPath,
    platform: installs.platform,
    record,
  });
  const backup = describeBackup(paths, installs.omnitrixAppPath, installs.platform);
  return {
    platform: installs.platform,
    officialAppPath: installs.officialAppPath,
    officialInstalled: installs.officialVersion,
    officialLatest: official.release ? official.release.tag_name.replace(/^v/, "") : null,
    omnitrixInstalled: record,
    omnitrixInstalledBuild: installedBuild,
    omnitrixLatestTag: omnitrix.release?.tag_name ?? null,
    omnitrixBuiltFor: manifest?.t3Version ?? null,
    omnitrixReleaseName: omnitrix.release?.name ?? null,
    omnitrixReleaseNotes: omnitrix.release?.body ?? null,
    omnitrixPublishedAt: omnitrix.release?.published_at ?? null,
    omnitrixReleaseUrl: omnitrix.release?.html_url ?? null,
    omnitrixAppPath: installs.omnitrixAppPath,
    officialRunning:
      installs.platform === "darwin" && installs.officialAppPath !== null && appPids(installs.officialAppPath).main.length > 0,
    isolatedIdentity: hasIsolatedOmnitrixIdentity(installs.omnitrixAppPath, installs.platform),
    updateRunningPid: updateLockHolder(paths),
    ...backup,
    rateLimited: official.rateLimited || omnitrix.rateLimited,
    stale: official.stale || omnitrix.stale,
    releaseRepo: RELEASE_REPO,
  };
}

// ---------------------------------------------------------------------------------------------
// Updating and restoring
// ---------------------------------------------------------------------------------------------

interface StepRecord {
  readonly label: string;
  readonly at: string;
}

export interface UpdateStatus {
  readonly state: "running" | "done" | "failed";
  /** What the run was doing; older status files carry no kind and were updates. */
  readonly kind?: "update" | "restore";
  /** The release being installed (or restored), when known. */
  readonly targetTag?: string | null;
  /** The updater's pid while running, so a dead update can be told apart from a slow one. */
  readonly pid?: number;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly steps: ReadonlyArray<StepRecord>;
  readonly summary?: string;
  readonly error?: string;
}

/** Writes the progress of one run into `last-update.json`, one atomic write per step. */
function createRunRecorder(
  paths: UpdaterPaths,
  kind: NonNullable<UpdateStatus["kind"]>,
  log?: (m: string) => void,
) {
  const startedAt = new Date().toISOString();
  const steps: StepRecord[] = [];
  let targetTag: string | null = null;
  const write = (extra: Pick<UpdateStatus, "state"> & Partial<UpdateStatus>) =>
    writeJson(paths.statusFile, { kind, targetTag, startedAt, steps, ...extra } satisfies UpdateStatus);
  return {
    notes: [] as string[],
    setTarget(tag: string | null) {
      targetTag = tag;
    },
    step(label: string) {
      steps.push({ label, at: new Date().toISOString() });
      log?.(label);
      write({ state: "running", pid: process.pid });
    },
    done(summary: string) {
      write({ state: "done", finishedAt: new Date().toISOString(), summary });
      log?.(summary);
    },
    fail(error: string, summary: string) {
      write({ state: "failed", finishedAt: new Date().toISOString(), summary, error });
    },
  };
}

/** Pids of the Windows app in `appPath`. This repacker runs on that app's Electron, so it is left out. */
export function windowsAppPids(appPath: string): number[] {
  const out = runExec(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:OMNITRIX_APP_DIR, 'OrdinalIgnoreCase') -and $_.CommandLine -notlike '*omnitrix-repack*' } | ForEach-Object { $_.ProcessId }",
    ],
    { env: { OMNITRIX_APP_DIR: `${appPath}\\` }, check: false },
  );
  return out
    .split(/\s+/)
    .map(Number)
    .filter((pid) => pid > 0 && pid !== process.pid);
}

/**
 * Ends the Windows app so its files can be replaced. Outright: asked politely, it would end its
 * child processes on the way out, and this updater is one of them.
 */
async function quitWindowsApp(appPath: string): Promise<void> {
  for (const pid of windowsAppPids(appPath)) {
    try {
      process.kill(pid);
    } catch {}
  }
  for (let i = 0; i < 40 && windowsAppPids(appPath).length > 0; i += 1) await sleep(500);
  if (windowsAppPids(appPath).length > 0) throw new Error("T3 Omnitrix didn't close. Close it and try again.");
}

/** Reopens whatever is installed now: the new build, or the untouched old one after a failure. */
function relaunchIfClosed(target: string, relaunch: boolean) {
  if (!relaunch || !fs.existsSync(target)) return;
  if (process.platform === "darwin" && appPids(target).main.length === 0) {
    runExec("open", [target], { check: false });
  }
  if (process.platform === "win32" && windowsAppPids(target).length === 0) {
    const exe = fs.readdirSync(target).find((name) => /^T3 .*\.exe$/i.test(name));
    if (!exe) return;
    // With this set the app would start as a bare Node process, as this updater did.
    const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
    childProcess.spawn(path.join(target, exe), [], { detached: true, stdio: "ignore", env }).unref();
  }
}

/**
 * Updates official T3 Code to its latest release, then installs the latest Omnitrix release built on the
 * T3 Code version it was made for. Everything is downloaded and built before any app is quit.
 */
export async function updateEverything(opts: {
  relaunch: boolean;
  skipOfficial?: boolean;
  /** Leave official T3 Code alone when it's open, instead of closing it mid-work. */
  skipOfficialIfRunning?: boolean;
  /** The Omnitrix app to replace, for an app that does not live in the default install folder. */
  appPath?: string | null;
  paths?: UpdaterPaths;
  log?: (m: string) => void;
}) {
  const paths = opts.paths ?? updaterPaths();
  // Resolved first: a path that is not an Omnitrix app is refused before anything is touched.
  const installs = detectT3Installs(os.homedir(), process.platform, opts.appPath);
  const releaseLock = acquireUpdateLock(paths);
  const run = createRunRecorder(paths, "update", opts.log);
  const { notes, step } = run;

  try {
    step("Checking for updates");
    const check = await checkForUpdates({ appPath: opts.appPath, paths });

    // 1. Official T3 Code.
    const officialRunning =
      installs.platform === "darwin" && installs.officialAppPath !== null && appPids(installs.officialAppPath).main.length > 0;
    if (opts.skipOfficial) {
      notes.push("Skipped official T3 Code.");
    } else if (opts.skipOfficialIfRunning && officialRunning) {
      notes.push("Left official T3 Code alone because it was open.");
    } else if (installs.officialAppPath === null) {
      // Never install official T3 Code on a Mac that never had it (for example a DMG-only Omnitrix install).
      notes.push("Official T3 Code isn't installed, so it was left alone.");
    } else if (
      !check.isolatedIdentity &&
      check.omnitrixBuiltFor &&
      check.officialLatest &&
      compareVersions(check.officialLatest, check.omnitrixBuiltFor) > 0
    ) {
      // Legacy installs share one data folder with official T3 Code. Keep official on the version
      // Omnitrix is built for until Omnitrix has been upgraded to its isolated identity.
      notes.push(
        `Kept T3 Code at ${check.officialInstalled ?? "its current version"}: Omnitrix is built on ${check.omnitrixBuiltFor} and this install still shares data.`,
      );
    } else if (installs.platform !== "darwin") {
      notes.push("Official T3 Code updates itself on this platform.");
    } else if (!check.officialLatest) {
      notes.push("Could not reach official T3 Code releases.");
    } else if (check.officialInstalled && compareVersions(check.officialLatest, check.officialInstalled) <= 0) {
      notes.push(`T3 Code is up to date (${check.officialInstalled}).`);
    } else {
      step(`Updating T3 Code to ${check.officialLatest}`);
      const fresh = await fetchOfficialMacApp(check.officialLatest, step);
      const target = installs.officialAppPath;
      const staged = path.join(paths.workDir, "staging", path.basename(target));
      fs.rmSync(staged, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(staged), { recursive: true });
      runExec("ditto", [fresh, staged]);
      runExec("xattr", ["-dr", "com.apple.quarantine", staged], { check: false });
      const wasRunning = await quitMacApp(target);
      swapBundle(staged, target, path.join(paths.backupDir, path.basename(target)));
      if (wasRunning) runExec("open", [target], { check: false });
      notes.push(`T3 Code ${check.officialInstalled ?? "?"} → ${check.officialLatest}.`);
    }

    // 2. Omnitrix from your release.
    if (!check.omnitrixLatestTag) throw new Error(`No release found on github.com/${RELEASE_REPO}.`);
    const tag = check.omnitrixLatestTag;
    run.setTarget(tag);
    const base = `https://github.com/${RELEASE_REPO}/releases/download/${tag}`;
    const downloads = path.join(paths.workDir, "downloads", tag);
    const archive = path.join(downloads, "t3-omnitrix-modpack.tar.gz");
    step(`Downloading Omnitrix ${tag}`);
    const checksum = await fetchWithRetry(`${base}/t3-omnitrix-modpack.sha256`).catch((error: unknown) => {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      throw new Error(`Couldn't reach GitHub to verify ${tag}: ${cause instanceof Error ? cause.message : String(cause)}`);
    });
    if (checksum.status === 404) throw new Error(`Release ${tag} has no t3-omnitrix-modpack.sha256, so it can't be verified.`);
    if (!checksum.ok) throw new Error(`GitHub answered ${checksum.status} while verifying ${tag}. Try again in a moment.`);
    const expected = (await checksum.text()).trim().split(/\s+/)[0]!.toLowerCase();
    if (!fs.existsSync(archive) || fileHash(archive, "sha256", "hex") !== expected) {
      downloadFile(`${base}/t3-omnitrix-modpack.tar.gz`, archive);
      step("Verifying checksum");
      if (fileHash(archive, "sha256", "hex") !== expected) {
        fs.rmSync(archive, { force: true });
        throw new Error(`Checksum mismatch for the Omnitrix ${tag} mod-pack.`);
      }
    } else {
      step("Verifying checksum");
    }

    step("Extracting mod-pack");
    const extract = path.join(paths.workDir, "_modpack_extract");
    fs.rmSync(extract, { recursive: true, force: true });
    fs.mkdirSync(extract, { recursive: true });
    runExec(tarCommand(), ["-xzf", archive, "-C", extract]);
    if (!fs.existsSync(path.join(extract, "web-dist", "index.html")) || !fs.existsSync(path.join(extract, "server-dist"))) {
      throw new Error(`The ${tag} mod-pack is missing web-dist/ or server-dist/.`);
    }
    const manifest = readJson<OmnitrixManifest>(path.join(extract, "omnitrix-manifest.json"));
    // Older releases carry no manifest; they were built on the version the current install runs.
    const t3Version =
      manifest?.t3Version ??
      (installs.omnitrixInstalled && installs.platform === "darwin" ? readMacVersion(installs.omnitrixAppPath) : null) ??
      installs.officialVersion;
    if (!t3Version) throw new Error("Could not tell which T3 Code version this release needs.");
    const buildMeta: OmnitrixBuildMetadata = {
      releaseTag: tag,
      t3Version,
      commit: manifest?.commit ?? null,
      builtAt: manifest?.builtAt ?? null,
    };

    // What is installed now becomes the backup's record, so it can be named and restored later.
    const before = resolveInstalledBuild({
      appPath: installs.omnitrixAppPath,
      platform: installs.platform,
      record: readJson<InstalledRecord>(paths.installedFile),
    });

    const desktopDist = path.join(extract, "desktop-dist");
    const icon = path.join(extract, "omnitrix.icns");
    const extractedOdHeadless = path.join(extract, "open-design-headless");
    const existingOdHeadless = path.join(installs.omnitrixAppPath, "Contents", "Resources", "open-design-headless");
    const odHeadlessDir = fs.existsSync(path.join(extractedOdHeadless, ".build-fingerprint.json"))
      ? extractedOdHeadless
      : fs.existsSync(path.join(existingOdHeadless, ".build-fingerprint.json"))
        ? existingOdHeadless
        : null;
    if (installs.platform === "darwin") {
      const officialNow = installs.officialAppPath ? readMacVersion(installs.officialAppPath) : null;
      const baseApp =
        installs.officialAppPath && officialNow && compareVersions(officialNow, t3Version) === 0
          ? installs.officialAppPath
          : (step(`Getting T3 Code ${t3Version} for Omnitrix to build on`), await fetchOfficialMacApp(t3Version, step));
      step("Repacking Omnitrix");
      const staged = path.join(paths.workDir, "staging", path.basename(installs.omnitrixAppPath));
      fs.rmSync(staged, { recursive: true, force: true });
      repackMacAppFromDists({
        upstreamAppPath: baseApp,
        targetAppPath: staged,
        webDistDir: path.join(extract, "web-dist"),
        serverDistDir: path.join(extract, "server-dist"),
        desktopDistDir: fs.existsSync(desktopDist) ? desktopDist : null,
        openDesignHeadlessDir: odHeadlessDir,
        iconIcnsPath: fs.existsSync(icon) ? icon : null,
        buildMeta,
        workDir: paths.workDir,
      });
      // Checked before anything is quit, so a bad build never replaces a working app.
      runExec("codesign", ["--verify", "--deep", "--strict", staged]);
      step("Restarting Omnitrix");
      await quitMacApp(installs.omnitrixAppPath);
      swapBundle(staged, installs.omnitrixAppPath, backupAppPathFor(paths, installs.omnitrixAppPath));
      writeBackupRecord(paths, installs.omnitrixAppPath, before);
    } else if (installs.platform === "win32") {
      // Decided before anything is quit, so a version that can't be built on leaves the app open.
      const baseApp = windowsBaseApp(installs, t3Version);
      step("Restarting Omnitrix");
      await quitWindowsApp(installs.omnitrixAppPath);
      step("Repacking Omnitrix");
      repackWinAppFromDists({
        upstreamAppPath: baseApp,
        targetAppPath: installs.omnitrixAppPath,
        webDistDir: path.join(extract, "web-dist"),
        serverDistDir: path.join(extract, "server-dist"),
        desktopDistDir: fs.existsSync(desktopDist) ? desktopDist : null,
        buildMeta,
        workDir: paths.workDir,
      });
    } else {
      throw new Error(`Unsupported platform ${installs.platform}.`);
    }
    fs.rmSync(extract, { recursive: true, force: true });
    pruneOldBuilds(paths.workDir, 1, 1);
    writeInstalledRecord(paths, { ...buildMeta, source: "bundle" }, new Date().toISOString());
    notes.push(`Omnitrix ${tag} installed (built on T3 Code ${t3Version}).`);
    run.done(notes.join(" "));
  } catch (error) {
    run.fail(error instanceof Error ? error.message : String(error), notes.join(" "));
    throw error;
  } finally {
    releaseLock();
    relaunchIfClosed(installs.omnitrixAppPath, opts.relaunch);
  }
}

/**
 * Puts back the Omnitrix app the last update replaced. The app being replaced becomes the new backup,
 * so a restore can itself be undone. Runs as its own process: it quits the app it was started from.
 */
export async function restoreOmnitrix(opts: {
  relaunch: boolean;
  appPath?: string | null;
  paths?: UpdaterPaths;
  log?: (m: string) => void;
  /** Checks the backup is a sound app before anything is quit. Defaults to a codesign check. */
  verifyBundle?: (appPath: string) => void;
  /** Quits the app being replaced. Defaults to ending the running Omnitrix. */
  quitApp?: (appPath: string) => Promise<unknown>;
}) {
  const paths = opts.paths ?? updaterPaths();
  const installs = detectT3Installs(os.homedir(), process.platform, opts.appPath);
  const target = installs.omnitrixAppPath;
  if (installs.platform !== "darwin") {
    throw new Error("Restoring the previous version isn't available on this platform: updates patch the install in place.");
  }
  const releaseLock = acquireUpdateLock(paths);
  const run = createRunRecorder(paths, "restore", opts.log);
  const verify =
    opts.verifyBundle ??
    ((appPath: string) => void runExec("codesign", ["--verify", "--deep", "--strict", appPath]));

  try {
    run.step("Checking the previous version");
    const backup = backupAppPathFor(paths, target);
    if (!looksLikeBundle(backup, installs.platform)) {
      throw new Error("There is no previous version to restore.");
    }
    verify(backup);
    const backupInfo = describeBackup(paths, target, installs.platform);
    const restoredBuild = resolveInstalledBuild({
      appPath: backup,
      platform: installs.platform,
      record: (() => {
        const record = readJson<BackupRecord>(backupRecordPathFor(paths));
        return record?.releaseTag && record.t3Version
          ? { releaseTag: record.releaseTag, t3Version: record.t3Version, installedAt: record.builtAt ?? "", commit: record.commit }
          : null;
      })(),
    });
    run.setTarget(backupInfo.backupReleaseTag);
    const leaving = resolveInstalledBuild({
      appPath: target,
      platform: installs.platform,
      record: readJson<InstalledRecord>(paths.installedFile),
    });

    // Stage the backup first, so the swap below is the same safe move an update uses.
    const staged = path.join(paths.workDir, "staging", path.basename(target));
    fs.rmSync(staged, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(staged), { recursive: true });
    fs.renameSync(backup, staged);

    run.step(backupInfo.backupReleaseTag ? `Restoring Omnitrix ${backupInfo.backupReleaseTag}` : "Restoring the previous Omnitrix");
    try {
      await (opts.quitApp ?? quitMacApp)(target);
      swapBundle(staged, target, backup);
    } catch (error) {
      // Put the backup back where it was if the swap never happened.
      if (fs.existsSync(staged) && !fs.existsSync(backup)) fs.renameSync(staged, backup);
      throw error;
    }
    writeBackupRecord(paths, target, leaving);
    writeInstalledRecord(paths, restoredBuild, new Date().toISOString());
    run.done(
      backupInfo.backupReleaseTag
        ? `Restored Omnitrix ${backupInfo.backupReleaseTag}.`
        : "Restored the previous Omnitrix.",
    );
  } catch (error) {
    run.fail(error instanceof Error ? error.message : String(error), run.notes.join(" "));
    throw error;
  } finally {
    releaseLock();
    relaunchIfClosed(target, opts.relaunch);
  }
}

/** Packs a built fork into a release folder: mod-pack, checksum, manifest and this repacker. */
export function exportModpack(opts: {
  repo: string;
  out: string;
  iconPath?: string | null;
  t3Version?: string | null;
  /** The release tag the pack is published as; recorded so an install knows which release it is. */
  releaseTag?: string | null;
  includeOpenDesignHeadless?: boolean;
}) {
  const { repo, out } = opts;
  const need = [
    path.join(repo, "apps", "web", "dist", "index.html"),
    path.join(repo, "apps", "server", "dist"),
    path.join(repo, "apps", "desktop", "dist-electron", "main.cjs"),
  ];
  const missing = need.filter((p) => !fs.existsSync(p));
  if (missing.length) throw new Error(`Build the fork first. Missing: ${missing.join(", ")}`);

  const t3Version =
    opts.t3Version ??
    runExec("git", ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "--exclude", "*nightly*", "HEAD"], {
      cwd: repo,
    }).replace(/^v/, "");
  const commit = runExec("git", ["rev-parse", "--short", "HEAD"], { cwd: repo, check: false });
  const dirty = runExec("git", ["status", "--porcelain"], { cwd: repo, check: false }).length > 0;
  const releaseTag = opts.releaseTag?.trim() || null;
  const manifest: OmnitrixManifest = {
    t3Version,
    commit: dirty ? `${commit}-dirty` : commit,
    builtAt: new Date().toISOString(),
    ...(releaseTag ? { releaseTag } : {}),
  };

  const stage = path.join(WORK_DIR, "_export");
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  fs.cpSync(path.join(repo, "apps", "web", "dist"), path.join(stage, "web-dist"), { recursive: true });
  fs.cpSync(path.join(repo, "apps", "server", "dist"), path.join(stage, "server-dist"), { recursive: true });
  fs.cpSync(path.join(repo, "apps", "desktop", "dist-electron"), path.join(stage, "desktop-dist"), { recursive: true });
  if (process.platform === "darwin" && !fs.existsSync(path.join(stage, "desktop-dist", "omnitrix-drag-watcher"))) {
    buildMacDragWatcher(repo, path.join(stage, "desktop-dist", "omnitrix-drag-watcher"));
  }
  const odHeadlessSrc = path.join(repo, ".open-design-headless");
  if (
    opts.includeOpenDesignHeadless &&
    fs.existsSync(path.join(odHeadlessSrc, ".build-fingerprint.json"))
  ) {
    fs.cpSync(odHeadlessSrc, path.join(stage, "open-design-headless"), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
  if (opts.iconPath && fs.existsSync(opts.iconPath)) fs.copyFileSync(opts.iconPath, path.join(stage, "omnitrix.icns"));
  writeJsonPlain(path.join(stage, "omnitrix-manifest.json"), manifest);

  fs.mkdirSync(out, { recursive: true });
  const archive = path.join(out, "t3-omnitrix-modpack.tar.gz");
  runExec("tar", ["-czf", archive, "-C", stage, "."]);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.writeFileSync(`${archive.replace(/\.tar\.gz$/, "")}.sha256`, `${fileHash(archive, "sha256", "hex")}  t3-omnitrix-modpack.tar.gz\n`);
  writeJsonPlain(path.join(out, "omnitrix-manifest.json"), manifest);

  // Ship this repacker with the release so the in-app Update button runs the matching version.
  const self = process.argv[1];
  if (self && fs.existsSync(self) && self.endsWith(".mjs")) {
    fs.copyFileSync(self, path.join(out, "omnitrix-repack.mjs"));
    fs.writeFileSync(
      path.join(out, "omnitrix-repack.mjs.sha256"),
      `${fileHash(path.join(out, "omnitrix-repack.mjs"), "sha256", "hex")}  omnitrix-repack.mjs\n`,
    );
  }
  return { out, manifest, files: fs.readdirSync(out) };
}
