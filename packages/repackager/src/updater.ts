import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { omnitrixPaths } from "@t3-omnitrix/config/node";
import {
  buildMacDragWatcher,
  detectT3Installs,
  hasIsolatedOmnitrixIdentity,
  repackMacAppFromDists,
  repackWinAppFromDists,
  runExec,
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
export function updateLockHolder(): number | null {
  const lock = readJson<{ pid?: number }>(UPDATE_LOCK_FILE);
  return lock && pidAlive(lock.pid) ? (lock.pid as number) : null;
}

function acquireUpdateLock(): () => void {
  const holder = updateLockHolder();
  if (holder !== null && holder !== process.pid) {
    throw new Error(`Another update is already running (process ${holder}).`);
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });
  fs.writeFileSync(UPDATE_LOCK_FILE, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  return () => {
    if (readJson<{ pid?: number }>(UPDATE_LOCK_FILE)?.pid === process.pid) fs.rmSync(UPDATE_LOCK_FILE, { force: true });
  };
}

export interface OmnitrixManifest {
  /** Official T3 Code version the mod-pack was built against. Omnitrix is always built on that version. */
  readonly t3Version: string;
  readonly commit?: string;
  readonly builtAt?: string;
}

export interface InstalledRecord {
  readonly releaseTag: string;
  readonly t3Version: string;
  readonly installedAt: string;
}

export interface UpdateCheck {
  readonly platform: NodeJS.Platform;
  readonly officialAppPath: string | null;
  readonly officialInstalled: string | null;
  readonly officialLatest: string | null;
  readonly omnitrixInstalled: InstalledRecord | null;
  readonly omnitrixLatestTag: string | null;
  readonly omnitrixBuiltFor: string | null;
  /** Official T3 Code is open right now; updating it would close it. */
  readonly officialRunning: boolean;
  /** Installed Omnitrix has its own bundle id and isolated data folder. */
  readonly isolatedIdentity: boolean;
  /** An update is already running (pid), or null. */
  readonly updateRunningPid: number | null;
  readonly releaseRepo: string;
}

const GITHUB_HEADERS = { "User-Agent": "t3-omnitrix-updater", Accept: "application/vnd.github+json" };

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: GITHUB_HEADERS, redirect: "follow" });
  if (!res.ok) throw new Error(`GitHub request failed (${res.status}): ${url}`);
  return (await res.json()) as T;
}

async function getText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": GITHUB_HEADERS["User-Agent"] }, redirect: "follow" });
    return res.ok ? (await res.text()).trim() : null;
  } catch {
    return null;
  }
}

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

function writeJson(file: string, value: unknown): void {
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

interface GithubRelease {
  readonly tag_name: string;
  readonly assets: ReadonlyArray<{ readonly name: string; readonly browser_download_url: string }>;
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

export async function checkForUpdates(): Promise<UpdateCheck> {
  const installs = detectT3Installs();
  const [official, omnitrix] = await Promise.all([
    getJson<GithubRelease>(`https://api.github.com/repos/${OFFICIAL_REPO}/releases/latest`).catch(() => null),
    getJson<GithubRelease>(`https://api.github.com/repos/${RELEASE_REPO}/releases/latest`).catch(() => null),
  ]);
  const manifestAsset = omnitrix?.assets.find((a) => a.name === "omnitrix-manifest.json");
  const manifest = manifestAsset ? await getText(manifestAsset.browser_download_url) : null;
  let builtFor: string | null = null;
  try {
    builtFor = manifest ? (JSON.parse(manifest) as OmnitrixManifest).t3Version : null;
  } catch {}
  return {
    platform: installs.platform,
    officialAppPath: installs.officialAppPath,
    officialInstalled: installs.officialVersion,
    officialLatest: official ? official.tag_name.replace(/^v/, "") : null,
    omnitrixInstalled: readJson<InstalledRecord>(INSTALLED_FILE),
    omnitrixLatestTag: omnitrix?.tag_name ?? null,
    omnitrixBuiltFor: builtFor,
    officialRunning:
      installs.platform === "darwin" && installs.officialAppPath !== null && appPids(installs.officialAppPath).main.length > 0,
    isolatedIdentity: hasIsolatedOmnitrixIdentity(installs.omnitrixAppPath, installs.platform),
    updateRunningPid: updateLockHolder(),
    releaseRepo: RELEASE_REPO,
  };
}

interface StepRecord {
  readonly label: string;
  readonly at: string;
}

export interface UpdateStatus {
  readonly state: "running" | "done" | "failed";
  /** The updater's pid while running, so a dead update can be told apart from a slow one. */
  readonly pid?: number;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly steps: ReadonlyArray<StepRecord>;
  readonly summary?: string;
  readonly error?: string;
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
  log?: (m: string) => void;
}) {
  const releaseLock = acquireUpdateLock();
  const startedAt = new Date().toISOString();
  const steps: StepRecord[] = [];
  const step = (label: string) => {
    steps.push({ label, at: new Date().toISOString() });
    opts.log?.(label);
    writeJson(UPDATE_STATUS_FILE, { state: "running", pid: process.pid, startedAt, steps } satisfies UpdateStatus);
  };
  const notes: string[] = [];

  try {
    step("Checking for updates");
    const check = await checkForUpdates();
    const installs = detectT3Installs();

    // 1. Official T3 Code.
    const officialRunning =
      installs.platform === "darwin" && installs.officialAppPath !== null && appPids(installs.officialAppPath).main.length > 0;
    if (opts.skipOfficial) {
      notes.push("Skipped official T3 Code.");
    } else if (opts.skipOfficialIfRunning && officialRunning) {
      notes.push("Left official T3 Code alone because it was open.");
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
      const target = installs.officialAppPath ?? path.join("/Applications", path.basename(fresh));
      const staged = path.join(WORK_DIR, "staging", path.basename(target));
      fs.rmSync(staged, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(staged), { recursive: true });
      runExec("ditto", [fresh, staged]);
      runExec("xattr", ["-dr", "com.apple.quarantine", staged], { check: false });
      const wasRunning = await quitMacApp(target);
      swapBundle(staged, target, path.join(WORK_DIR, "backup", path.basename(target)));
      if (wasRunning) runExec("open", [target], { check: false });
      notes.push(`T3 Code ${check.officialInstalled ?? "?"} → ${check.officialLatest}.`);
    }

    // 2. Omnitrix from your release.
    if (!check.omnitrixLatestTag) throw new Error(`No release found on github.com/${RELEASE_REPO}.`);
    const tag = check.omnitrixLatestTag;
    const base = `https://github.com/${RELEASE_REPO}/releases/download/${tag}`;
    const downloads = path.join(WORK_DIR, "downloads", tag);
    const archive = path.join(downloads, "t3-omnitrix-modpack.tar.gz");
    step(`Downloading Omnitrix ${tag}`);
    const expected = (await getText(`${base}/t3-omnitrix-modpack.sha256`))?.split(/\s+/)[0]?.toLowerCase();
    if (!expected) throw new Error(`Release ${tag} has no t3-omnitrix-modpack.sha256, so it can't be verified.`);
    if (!fs.existsSync(archive) || fileHash(archive, "sha256", "hex") !== expected) {
      downloadFile(`${base}/t3-omnitrix-modpack.tar.gz`, archive);
      if (fileHash(archive, "sha256", "hex") !== expected) {
        fs.rmSync(archive, { force: true });
        throw new Error(`Checksum mismatch for the Omnitrix ${tag} mod-pack.`);
      }
    }

    const extract = path.join(WORK_DIR, "_modpack_extract");
    fs.rmSync(extract, { recursive: true, force: true });
    fs.mkdirSync(extract, { recursive: true });
    runExec("tar", ["-xzf", archive, "-C", extract]);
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

    const desktopDist = path.join(extract, "desktop-dist");
    const icon = path.join(extract, "omnitrix.icns");
    const extractedOdHeadless = path.join(extract, "open-design-headless");
    const existingOdHeadless = path.join(
      installs.omnitrixAppPath,
      "Contents",
      "Resources",
      "open-design-headless",
    );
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
      step("Building Omnitrix");
      const staged = path.join(WORK_DIR, "staging", path.basename(installs.omnitrixAppPath));
      fs.rmSync(staged, { recursive: true, force: true });
      repackMacAppFromDists({
        upstreamAppPath: baseApp,
        targetAppPath: staged,
        webDistDir: path.join(extract, "web-dist"),
        serverDistDir: path.join(extract, "server-dist"),
        desktopDistDir: fs.existsSync(desktopDist) ? desktopDist : null,
        openDesignHeadlessDir: odHeadlessDir,
        iconIcnsPath: fs.existsSync(icon) ? icon : null,
        workDir: WORK_DIR,
      });
      step("Restarting Omnitrix");
      await quitMacApp(installs.omnitrixAppPath);
      swapBundle(staged, installs.omnitrixAppPath, path.join(WORK_DIR, "backup", path.basename(installs.omnitrixAppPath)));
    } else if (installs.platform === "win32") {
      if (!installs.officialAppPath) throw new Error("Official T3 Code was not found.");
      step("Building Omnitrix");
      repackWinAppFromDists({
        upstreamAppPath: installs.officialAppPath,
        targetAppPath: installs.omnitrixAppPath,
        webDistDir: path.join(extract, "web-dist"),
        serverDistDir: path.join(extract, "server-dist"),
        desktopDistDir: fs.existsSync(desktopDist) ? desktopDist : null,
        workDir: WORK_DIR,
      });
    } else {
      throw new Error(`Unsupported platform ${installs.platform}.`);
    }
    fs.rmSync(extract, { recursive: true, force: true });
    pruneOldBuilds(WORK_DIR, 1, 1);
    writeJson(INSTALLED_FILE, { releaseTag: tag, t3Version, installedAt: new Date().toISOString() } satisfies InstalledRecord);
    notes.push(`Omnitrix ${tag} installed (built on T3 Code ${t3Version}).`);

    const summary = notes.join(" ");
    writeJson(UPDATE_STATUS_FILE, { state: "done", startedAt, finishedAt: new Date().toISOString(), steps, summary } satisfies UpdateStatus);
    opts.log?.(summary);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeJson(UPDATE_STATUS_FILE, {
      state: "failed",
      startedAt,
      finishedAt: new Date().toISOString(),
      steps,
      summary: notes.join(" "),
      error: message,
    } satisfies UpdateStatus);
    throw error;
  } finally {
    releaseLock();
    // Reopen whatever is installed now: the new build, or the untouched old one after a failure.
    const target = detectT3Installs().omnitrixAppPath;
    if (opts.relaunch && process.platform === "darwin" && fs.existsSync(target) && appPids(target).main.length === 0) {
      runExec("open", [target], { check: false });
    }
  }
}

/** Packs a built fork into a release folder: mod-pack, checksum, manifest and this repacker. */
export function exportModpack(opts: {
  repo: string;
  out: string;
  iconPath?: string | null;
  t3Version?: string | null;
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
  const manifest: OmnitrixManifest = {
    t3Version,
    commit: dirty ? `${commit}-dirty` : commit,
    builtAt: new Date().toISOString(),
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
  writeJson(path.join(stage, "omnitrix-manifest.json"), manifest);

  fs.mkdirSync(out, { recursive: true });
  const archive = path.join(out, "t3-omnitrix-modpack.tar.gz");
  runExec("tar", ["-czf", archive, "-C", stage, "."]);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.writeFileSync(`${archive.replace(/\.tar\.gz$/, "")}.sha256`, `${fileHash(archive, "sha256", "hex")}  t3-omnitrix-modpack.tar.gz\n`);
  writeJson(path.join(out, "omnitrix-manifest.json"), manifest);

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
