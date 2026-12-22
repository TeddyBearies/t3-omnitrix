// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off globalTimers:off -- Exercises the real repacker spawn path with timers and a stubbed fetch.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  checkOmnitrixUpdates,
  deriveOmnitrixUpdateFlags,
  type OmnitrixUpdaterHost,
  readOmnitrixUpdateStatus,
  resolveRunningOmnitrixApp,
  startOmnitrixRollback,
  startOmnitrixUpdate,
} from "./omnitrixUpdater.ts";

let root: string;
let homeDir: string;
let repackerDir: string;

beforeEach(() => {
  root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "omnitrix-updater-srv-")),
  );
  homeDir = NodePath.join(root, "home");
  repackerDir = NodePath.join(homeDir, ".t3", "omnitrix-repacker");
  NodeFS.mkdirSync(repackerDir, { recursive: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.FAKE_ARGS_FILE;
  NodeFS.rmSync(root, { recursive: true, force: true });
});

const writeJson = (file: string, value: unknown) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, JSON.stringify(value));
};

/** A minimal macOS bundle. `marker: null` leaves out the identity file, like official T3 Code. */
function makeApp(
  dir: string,
  name: string,
  marker: Record<string, unknown> | null = { app: "t3-omnitrix", isolatedData: true },
): string {
  const app = NodePath.join(dir, name);
  const resources = NodePath.join(app, "Contents", "Resources");
  NodeFS.mkdirSync(NodePath.join(app, "Contents", "MacOS"), { recursive: true });
  NodeFS.mkdirSync(resources, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(resources, "app.asar"), "asar");
  NodeFS.writeFileSync(
    NodePath.join(app, "Contents", "Info.plist"),
    "<plist><dict><key>CFBundleShortVersionString</key><string>0.1.11</string></dict></plist>",
  );
  if (marker) writeJson(NodePath.join(resources, "omnitrix-identity.json"), marker);
  return app;
}

const hostIn = (app: string): OmnitrixUpdaterHost => ({
  execPath: NodePath.join(app, "Contents", "MacOS", "T3 Code (Beta)"),
  platform: "darwin",
  env: {},
});

const releaseEntry = (tag: string, extra: Record<string, unknown> = {}) => ({
  etag: '"e"',
  checkedAt: "2026-12-20T10:00:00.000Z",
  release: {
    tag_name: tag,
    name: `T3 Omnitrix ${tag}`,
    body: "- Faster updates",
    published_at: "2026-12-18T19:45:23Z",
    html_url: `https://github.com/TeddyBearies/t3-omnitrix/releases/tag/${tag}`,
    assets: [],
    ...extra,
  },
});

const writeGithubCache = (
  omnitrixTag: string | null,
  officialTag: string | null,
  builtFor = "0.1.11",
) =>
  writeJson(NodePath.join(repackerDir, "github-cache.json"), {
    version: 1,
    releases: {
      ...(omnitrixTag
        ? {
            "https://api.github.com/repos/TeddyBearies/t3-omnitrix/releases/latest":
              releaseEntry(omnitrixTag),
          }
        : {}),
      ...(officialTag
        ? {
            "https://api.github.com/repos/pingdotgg/t3code/releases/latest":
              releaseEntry(officialTag),
          }
        : {}),
    },
    manifests: omnitrixTag ? { [omnitrixTag]: { t3Version: builtFor } } : {},
  });

describe("resolveRunningOmnitrixApp", () => {
  it("finds the Omnitrix app the server runs inside, wherever it was installed", () => {
    const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
    expect(resolveRunningOmnitrixApp(hostIn(app))).toBe(app);
  });

  it("returns null inside official T3 Code, so an update can never target it", () => {
    const official = makeApp(root, "T3 Code.app", null);
    expect(resolveRunningOmnitrixApp(hostIn(official))).toBeNull();
  });

  it("returns null for a dev server that is not running from an app", () => {
    expect(
      resolveRunningOmnitrixApp({ execPath: "/usr/local/bin/node", platform: "darwin", env: {} }),
    ).toBeNull();
  });

  it("honors OMNITRIX_APP_PATH only for an Omnitrix app", () => {
    const omnitrix = makeApp(root, "T3 Omnitrix.app");
    const official = makeApp(root, "T3 Code.app", null);
    const host = (path: string): OmnitrixUpdaterHost => ({
      execPath: "/usr/local/bin/node",
      platform: "darwin",
      env: { OMNITRIX_APP_PATH: path },
    });
    expect(resolveRunningOmnitrixApp(host(omnitrix))).toBe(omnitrix);
    expect(resolveRunningOmnitrixApp(host(official))).toBeNull();
  });

  it("finds a Windows install by its identity marker", () => {
    const dir = NodePath.join(root, "T3 Omnitrix");
    writeJson(NodePath.join(dir, "resources", "omnitrix-identity.json"), { app: "t3-omnitrix" });
    expect(
      resolveRunningOmnitrixApp({
        execPath: NodePath.join(dir, "T3 Omnitrix.exe"),
        platform: "win32",
        env: {},
      }),
    ).toBe(dir);
  });
});

describe("deriveOmnitrixUpdateFlags", () => {
  const base = {
    installedTag: "v0.3.1",
    installedBase: "0.1.11",
    latestTag: "v0.3.1",
    builtFor: "0.1.11",
    officialInstalled: "0.1.11",
    officialLatest: "0.1.11",
  };

  it("flags an update only when a published release is newer than the installed one", () => {
    expect(deriveOmnitrixUpdateFlags(base).hasUpdate).toBe(false);
    expect(deriveOmnitrixUpdateFlags({ ...base, latestTag: "v0.3.2" }).hasUpdate).toBe(true);
    expect(deriveOmnitrixUpdateFlags({ ...base, latestTag: "v0.3.0" }).hasUpdate).toBe(false);
    // 0.10.0 is newer than 0.9.0: versions compare as numbers, not text.
    expect(
      deriveOmnitrixUpdateFlags({ ...base, installedTag: "v0.9.0", latestTag: "v0.10.0" })
        .hasUpdate,
    ).toBe(true);
  });

  it("never claims a local build is behind a release", () => {
    const flags = deriveOmnitrixUpdateFlags({ ...base, installedTag: null, latestTag: "v9.9.9" });
    expect(flags).toMatchObject({ hasUpdate: false, localBuild: true });
  });

  it("holds Omnitrix back when official T3 Code is ahead of the version it is built on", () => {
    expect(deriveOmnitrixUpdateFlags({ ...base, officialLatest: "0.1.17" }).officialAheadHold).toBe(
      true,
    );
    expect(deriveOmnitrixUpdateFlags(base).officialAheadHold).toBe(false);
    // With no installed base recorded, the latest release's base is the reference.
    expect(
      deriveOmnitrixUpdateFlags({
        ...base,
        installedBase: null,
        builtFor: "0.1.11",
        officialLatest: "0.1.17",
      }).officialAheadHold,
    ).toBe(true);
    expect(
      deriveOmnitrixUpdateFlags({
        ...base,
        installedBase: null,
        builtFor: null,
        officialLatest: "0.1.17",
      }).officialAheadHold,
    ).toBe(false);
  });

  it("offers the official app only when it is installed and behind", () => {
    expect(
      deriveOmnitrixUpdateFlags({ ...base, officialLatest: "0.1.12" }).officialUpdateAvailable,
    ).toBe(true);
    expect(
      deriveOmnitrixUpdateFlags({ ...base, officialInstalled: null, officialLatest: "0.1.12" }),
    ).toMatchObject({ officialUpdateAvailable: false });
    expect(deriveOmnitrixUpdateFlags(base).officialUpdateAvailable).toBe(false);
  });
});

describe("readOmnitrixUpdateStatus", () => {
  const appDir = () => NodePath.join(root, "Applications");

  it("reads local files only: no network, answered from what the repacker saved", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("status must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const app = makeApp(appDir(), "T3 Omnitrix.app", {
      app: "t3-omnitrix",
      releaseTag: "v0.3.1",
      t3Version: "0.1.11",
      commit: "abc123",
      builtAt: "2026-12-17T00:00:00Z",
    });
    writeGithubCache("v0.3.2", "0.1.11", "0.1.12");

    const status = readOmnitrixUpdateStatus(homeDir, hostIn(app));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(status).toMatchObject({
      omnitrixInstalledTag: "v0.3.1",
      omnitrixInstalledBase: "0.1.11",
      omnitrixInstalledCommit: "abc123",
      omnitrixLatestTag: "v0.3.2",
      omnitrixBuiltFor: "0.1.12",
      omnitrixReleaseName: "T3 Omnitrix v0.3.2",
      omnitrixReleaseNotes: "- Faster updates",
      omnitrixPublishedAt: "2026-12-18T19:45:23Z",
      omnitrixReleaseUrl: "https://github.com/TeddyBearies/t3-omnitrix/releases/tag/v0.3.2",
      checkedAt: "2026-12-20T10:00:00.000Z",
      hasUpdate: true,
      localBuild: false,
      isolatedIdentity: true,
      started: false,
      updateRunning: false,
    });
  });

  it("shows a local build as such, never as behind the latest release", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app", {
      app: "t3-omnitrix",
      releaseTag: null,
      t3Version: "0.1.11",
      commit: "dev1",
      builtAt: "2026-12-20T00:00:00Z",
    });
    writeGithubCache("v0.3.2", "0.1.11");
    // A stale install record from an older in-app update must not make the local build look released.
    writeJson(NodePath.join(repackerDir, "installed.json"), {
      releaseTag: "v0.2.0",
      t3Version: "0.1.10",
    });
    expect(readOmnitrixUpdateStatus(homeDir, hostIn(app))).toMatchObject({
      omnitrixInstalledTag: null,
      omnitrixInstalledBase: "0.1.11",
      hasUpdate: false,
      localBuild: true,
    });
  });

  it("uses the install record for an app built before builds recorded their release", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app");
    writeGithubCache("v0.3.2", null);
    writeJson(NodePath.join(repackerDir, "installed.json"), {
      releaseTag: "v0.3.1",
      t3Version: "0.1.11",
    });
    expect(readOmnitrixUpdateStatus(homeDir, hostIn(app))).toMatchObject({
      omnitrixInstalledTag: "v0.3.1",
      hasUpdate: true,
    });
  });

  it("holds Omnitrix back when official T3 Code has moved ahead of its base", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app", {
      app: "t3-omnitrix",
      releaseTag: "v0.3.1",
      t3Version: "0.1.11",
      builtAt: "x",
    });
    writeGithubCache("v0.3.1", "0.1.17");
    expect(readOmnitrixUpdateStatus(homeDir, hostIn(app))).toMatchObject({
      hasUpdate: false,
      officialLatest: "0.1.17",
      officialAheadHold: true,
    });
  });

  it("still answers with nothing saved yet", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app");
    expect(readOmnitrixUpdateStatus(homeDir, hostIn(app))).toMatchObject({
      omnitrixLatestTag: null,
      hasUpdate: false,
      lastUpdate: null,
      hasBackup: false,
    });
  });

  it("reports a running update whose process died as interrupted, not running forever", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app");
    writeJson(NodePath.join(repackerDir, "last-update.json"), {
      state: "running",
      kind: "update",
      targetTag: "v0.3.2",
      pid: 99_999_999,
      startedAt: "2026-12-20T10:00:00Z",
      steps: [{ label: "Downloading Omnitrix v0.3.2", at: "x" }],
    });
    const status = readOmnitrixUpdateStatus(homeDir, hostIn(app));
    expect(status.lastUpdate).toMatchObject({
      state: "interrupted",
      kind: "update",
      targetTag: "v0.3.2",
      steps: ["Downloading Omnitrix v0.3.2"],
    });
    expect(status.lastUpdate?.error).toContain("update.log");
    expect(status.updateRunning).toBe(false);
  });

  it("reports a live update, with its latest step, while its process holds the lock", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app");
    writeJson(NodePath.join(repackerDir, "update.lock"), { pid: process.pid });
    writeJson(NodePath.join(repackerDir, "last-update.json"), {
      state: "running",
      pid: process.pid,
      startedAt: "2026-12-20T10:00:00Z",
      steps: [
        { label: "Checking for updates", at: "x" },
        { label: "Repacking Omnitrix", at: "y" },
      ],
    });
    const status = readOmnitrixUpdateStatus(homeDir, hostIn(app));
    expect(status.updateRunning).toBe(true);
    expect(status.lastUpdate).toMatchObject({
      state: "running",
      steps: ["Checking for updates", "Repacking Omnitrix"],
    });
  });

  it("finds the previous app an update kept, and which release it was", () => {
    const app = makeApp(appDir(), "T3 Omnitrix.app", {
      app: "t3-omnitrix",
      releaseTag: "v0.3.2",
      builtAt: "x",
    });
    makeApp(NodePath.join(repackerDir, "backup"), "T3 Omnitrix.app", {
      app: "t3-omnitrix",
      releaseTag: "v0.3.1",
      builtAt: "x",
    });
    expect(readOmnitrixUpdateStatus(homeDir, hostIn(app))).toMatchObject({
      hasBackup: true,
      backupReleaseTag: "v0.3.1",
    });
  });

  it("reports no restorable backup on Windows, where updates patch in place", () => {
    const dir = NodePath.join(root, "T3 Omnitrix");
    writeJson(NodePath.join(dir, "resources", "omnitrix-identity.json"), { app: "t3-omnitrix" });
    makeApp(NodePath.join(repackerDir, "backup"), "T3 Omnitrix", null);
    const status = readOmnitrixUpdateStatus(homeDir, {
      execPath: NodePath.join(dir, "T3 Omnitrix.exe"),
      platform: "win32",
      env: {},
    });
    expect(status.hasBackup).toBe(false);
  });
});

/** A stand-in repacker: answers `check`, and records the arguments of anything else it is asked to do. */
const FAKE_REPACKER = `
import * as fs from "node:fs";
const args = process.argv.slice(2);
// "check" "update-all" "rollback"
if (args[0] === "check") {
  console.log(JSON.stringify({
    action: "check",
    officialInstalled: "0.1.11",
    officialLatest: "0.1.17",
    omnitrixLatestTag: "v0.3.2",
    omnitrixBuiltFor: "0.1.11",
    officialRunning: false,
    isolatedIdentity: true,
    rateLimited: false,
    stale: false,
  }));
} else {
  fs.writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify(args));
}
`;

/** The fake repacker runs detached, so its output appears when it gets scheduled. */
async function waitForFile(file: string): Promise<string> {
  await expect
    .poll(() => (NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").length : 0), {
      timeout: 10_000,
    })
    .toBeGreaterThan(0);
  return NodeFS.readFileSync(file, "utf8");
}

describe("running the repacker", () => {
  const installFakeRepacker = (script = FAKE_REPACKER) =>
    NodeFS.writeFileSync(NodePath.join(repackerDir, "omnitrix-repack.mjs"), script, {
      mode: 0o755,
    });
  const repackerBytes = () =>
    NodeFS.readFileSync(NodePath.join(repackerDir, "omnitrix-repack.mjs"), "utf8");

  it("a check never replaces the repacker that is already installed", async () => {
    const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
    installFakeRepacker();
    const fetchSpy = vi.fn(() => {
      throw new Error("a check must not download the repacker");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const before = repackerBytes();
    const result = await checkOmnitrixUpdates(homeDir, hostIn(app));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(repackerBytes()).toBe(before);
    expect(result).toMatchObject({
      omnitrixLatestTag: "v0.3.2",
      officialLatest: "0.1.17",
      summary: "Checked for updates.",
    });
  });

  it("a check fetches the repacker only when none is installed yet", async () => {
    const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
    const sha = NodeCrypto.createHash("sha256").update(FAKE_REPACKER).digest("hex");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith(".sha256")
          ? new Response(`${sha}  omnitrix-repack.mjs\n`)
          : new Response(FAKE_REPACKER),
      ),
    );
    const result = await checkOmnitrixUpdates(homeDir, hostIn(app));
    expect(repackerBytes()).toBe(FAKE_REPACKER);
    expect(result.omnitrixLatestTag).toBe("v0.3.2");
  });

  it("never installs a downloaded repacker whose checksum does not match", async () => {
    const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith(".sha256")
          ? new Response("0".repeat(64))
          : new Response(FAKE_REPACKER),
      ),
    );
    await expect(checkOmnitrixUpdates(homeDir, hostIn(app))).rejects.toThrow(
      /doesn't match its checksum/,
    );
    expect(NodeFS.existsSync(NodePath.join(repackerDir, "omnitrix-repack.mjs"))).toBe(false);
  });

  it("starting an update refreshes the repacker, keeps the old one, and targets the running app", async () => {
    const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
    const OLD = `// "update-all" old copy\n`;
    installFakeRepacker(OLD);
    const argsFile = NodePath.join(root, "args.json");
    process.env.FAKE_ARGS_FILE = argsFile;
    const sha = NodeCrypto.createHash("sha256").update(FAKE_REPACKER).digest("hex");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith(".sha256")
          ? new Response(`${sha}  omnitrix-repack.mjs\n`)
          : new Response(FAKE_REPACKER),
      ),
    );

    const result = await startOmnitrixUpdate(homeDir, { omnitrixOnly: true }, hostIn(app));

    expect(result).toMatchObject({ started: true, updateRunning: true });
    expect(repackerBytes()).toBe(FAKE_REPACKER);
    expect(
      NodeFS.readFileSync(NodePath.join(repackerDir, "omnitrix-repack.mjs.prev"), "utf8"),
    ).toBe(OLD);
    expect(JSON.parse(await waitForFile(argsFile))).toEqual([
      "update-all",
      "--relaunch",
      "--skip-official",
      "--app-path",
      app,
    ]);
  });

  it("refuses to start a second update while one holds the lock", async () => {
    const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
    installFakeRepacker();
    writeJson(NodePath.join(repackerDir, "update.lock"), { pid: process.pid });
    vi.stubGlobal("fetch", vi.fn());
    await expect(
      startOmnitrixUpdate(homeDir, { omnitrixOnly: false }, hostIn(app)),
    ).rejects.toThrow(/already running/);
    await expect(startOmnitrixRollback(homeDir, hostIn(app))).rejects.toThrow(/already running/);
  });

  describe("rollback", () => {
    it("starts a detached restore of the running app when a previous version is kept", async () => {
      const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
      makeApp(NodePath.join(repackerDir, "backup"), "T3 Omnitrix.app", {
        app: "t3-omnitrix",
        releaseTag: "v0.3.1",
        builtAt: "x",
      });
      installFakeRepacker();
      const argsFile = NodePath.join(root, "args.json");
      process.env.FAKE_ARGS_FILE = argsFile;

      const result = await startOmnitrixRollback(homeDir, hostIn(app));

      expect(result).toMatchObject({
        started: true,
        updateRunning: true,
        hasBackup: true,
        backupReleaseTag: "v0.3.1",
      });
      expect(JSON.parse(await waitForFile(argsFile))).toEqual([
        "rollback",
        "--relaunch",
        "--app-path",
        app,
      ]);
    });

    it("refuses when there is nothing to restore, and starts nothing", async () => {
      const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
      installFakeRepacker();
      const argsFile = NodePath.join(root, "args.json");
      process.env.FAKE_ARGS_FILE = argsFile;
      await expect(startOmnitrixRollback(homeDir, hostIn(app))).rejects.toThrow(
        /no previous version/,
      );
      expect(NodeFS.existsSync(argsFile)).toBe(false);
    });

    it("refuses with a clear message when the installed repacker predates restoring", async () => {
      const app = makeApp(NodePath.join(root, "Applications"), "T3 Omnitrix.app");
      makeApp(NodePath.join(repackerDir, "backup"), "T3 Omnitrix.app");
      installFakeRepacker(`// "update-all" only\n`);
      await expect(startOmnitrixRollback(homeDir, hostIn(app))).rejects.toThrow(
        /can't restore a previous version/,
      );
    });
  });
});
