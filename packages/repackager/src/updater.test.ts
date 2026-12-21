import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OMNITRIX_IDENTITY_MARKER_FILE } from "./index.js";
import {
  checkForUpdates,
  describeBackup,
  fetchLatestRelease,
  resolveInstalledBuild,
  restoreOmnitrix,
  truncateReleaseNotes,
  updateEverything,
  updaterPaths,
  type UpdaterPaths,
} from "./updater.js";

let root: string;
let paths: UpdaterPaths;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-updater-test-")));
  paths = updaterPaths(path.join(root, "repacker"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** A minimal macOS bundle: enough for the updater to treat it as an app. */
function makeApp(
  name: string,
  opts: { marker?: Record<string, unknown> | null; payload?: string; dir?: string } = {},
): string {
  const appPath = path.join(opts.dir ?? root, name);
  const resources = path.join(appPath, "Contents", "Resources");
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(path.join(resources, "app.asar"), opts.payload ?? "asar");
  fs.writeFileSync(
    path.join(appPath, "Contents", "Info.plist"),
    "<plist><dict><key>CFBundleShortVersionString</key><string>0.1.11</string></dict></plist>",
  );
  if (opts.marker !== null) {
    fs.writeFileSync(
      path.join(resources, OMNITRIX_IDENTITY_MARKER_FILE),
      JSON.stringify({ app: "t3-omnitrix", isolatedData: true, ...(opts.marker ?? {}) }),
    );
  }
  return appPath;
}

const releaseJson = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  name: `T3 Omnitrix ${tag}`,
  body: "- Faster updates",
  published_at: "2026-12-18T19:45:23Z",
  html_url: `https://github.com/TeddyBearies/t3-omnitrix/releases/tag/${tag}`,
  assets: [{ name: "omnitrix-manifest.json", browser_download_url: `https://example.test/${tag}/manifest` }],
  ...extra,
});

function response(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  // A 304 may not carry a body.
  const payload = status === 304 ? null : typeof body === "string" ? body : JSON.stringify(body);
  return new Response(payload, { status, headers });
}

describe("truncateReleaseNotes", () => {
  it("keeps short notes as they are", () => {
    expect(truncateReleaseNotes("- one\n- two", 100)).toBe("- one\n- two");
  });

  it("cuts long notes on a line boundary and marks the cut", () => {
    const text = Array.from({ length: 50 }, (_, i) => `- item number ${i}`).join("\n");
    const cut = truncateReleaseNotes(text, 120);
    expect(Buffer.byteLength(cut, "utf8")).toBeLessThanOrEqual(130);
    expect(cut.endsWith("\n…")).toBe(true);
    expect(cut.split("\n").slice(0, -1).every((line) => /^- item number \d+$/.test(line))).toBe(true);
  });

  it("never leaves half a character behind", () => {
    const cut = truncateReleaseNotes("🙂".repeat(40), 30);
    expect(cut).not.toContain("\uFFFD");
  });
});

describe("fetchLatestRelease", () => {
  it("stores the ETag and answers a repeat lookup from a 304 without a new download", async () => {
    const seen: Array<Record<string, string>> = [];
    const first = await fetchLatestRelease("o/r", {
      paths,
      fetchImpl: async (_url, init) => {
        seen.push({ ...(init?.headers as Record<string, string>) });
        return response(200, releaseJson("v1.0.0"), { etag: 'W/"abc"' });
      },
    });
    expect(first).toMatchObject({ rateLimited: false, stale: false, release: { tag_name: "v1.0.0" } });

    const second = await fetchLatestRelease("o/r", {
      paths,
      fetchImpl: async (_url, init) => {
        seen.push({ ...(init?.headers as Record<string, string>) });
        return response(304, "");
      },
    });
    expect(seen[0]).not.toHaveProperty("If-None-Match");
    expect(seen[1]).toMatchObject({ "If-None-Match": 'W/"abc"' });
    expect(second).toEqual({ release: first.release, rateLimited: false, stale: false });
    // A confirmed-unchanged answer still counts as checked just now.
    const stored = JSON.parse(fs.readFileSync(paths.githubCacheFile, "utf8")) as {
      releases: Record<string, { checkedAt: string; etag: string }>;
    };
    const entry = Object.values(stored.releases)[0]!;
    expect(entry.etag).toBe('W/"abc"');
    expect(Date.now() - Date.parse(entry.checkedAt)).toBeLessThan(5_000);
  });

  it("falls back to the last good answer when GitHub rate limits", async () => {
    await fetchLatestRelease("o/r", { paths, fetchImpl: async () => response(200, releaseJson("v1.0.0"), { etag: '"a"' }) });
    for (const limited of [
      response(403, { message: "rate limit exceeded" }, { "x-ratelimit-remaining": "0" }),
      response(429, ""),
    ]) {
      const lookup = await fetchLatestRelease("o/r", { paths, fetchImpl: async () => limited });
      expect(lookup).toMatchObject({ rateLimited: true, stale: true, release: { tag_name: "v1.0.0" } });
    }
  });

  it("falls back to the last good answer when the network is down", async () => {
    await fetchLatestRelease("o/r", { paths, fetchImpl: async () => response(200, releaseJson("v1.0.0"), { etag: '"a"' }) });
    const lookup = await fetchLatestRelease("o/r", {
      paths,
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    expect(lookup).toMatchObject({ rateLimited: false, stale: true, release: { tag_name: "v1.0.0" } });
  });

  it("reports nothing, not an error, when there is no release and no cache", async () => {
    expect(await fetchLatestRelease("o/r", { paths, fetchImpl: async () => response(404, {}) })).toEqual({
      release: null,
      rateLimited: false,
      stale: false,
    });
    expect(
      await fetchLatestRelease("o/r", {
        paths,
        fetchImpl: async () => {
          throw new Error("offline");
        },
      }),
    ).toEqual({ release: null, rateLimited: false, stale: false });
  });

  it("keeps only the fields it uses and cuts huge notes", async () => {
    const lookup = await fetchLatestRelease("o/r", {
      paths,
      fetchImpl: async () =>
        response(200, releaseJson("v1.0.0", { body: "x\n".repeat(20_000), author: { login: "someone" }, zipball_url: "z" })),
    });
    expect(Object.keys(lookup.release ?? {}).sort()).toEqual(
      ["assets", "body", "html_url", "name", "published_at", "tag_name"].sort(),
    );
    expect(Buffer.byteLength(lookup.release?.body ?? "", "utf8")).toBeLessThan(9 * 1024);
  });

  it("keeps both entries when two lookups finish at the same time", async () => {
    // The official and Omnitrix checks run side by side; neither may erase the other's cached answer.
    const delayed = (tag: string, delayMs: number) => async () => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return response(200, releaseJson(tag), { etag: `"${tag}"` });
    };
    await Promise.all([
      fetchLatestRelease("official/repo", { paths, fetchImpl: delayed("v0.1.12", 5) }),
      fetchLatestRelease("omnitrix/repo", { paths, fetchImpl: delayed("v0.3.2", 5) }),
    ]);
    const cache = JSON.parse(fs.readFileSync(paths.githubCacheFile, "utf8")) as { releases: Record<string, unknown> };
    expect(Object.keys(cache.releases).sort()).toEqual([
      "https://api.github.com/repos/official/repo/releases/latest",
      "https://api.github.com/repos/omnitrix/repo/releases/latest",
    ]);
  });

  it("leaves no temp files behind when writing the cache", async () => {
    await fetchLatestRelease("o/r", { paths, fetchImpl: async () => response(200, releaseJson("v1.0.0")) });
    expect(fs.readdirSync(paths.workDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(JSON.parse(fs.readFileSync(paths.githubCacheFile, "utf8"))).toMatchObject({ version: 1 });
  });
});

describe("resolveInstalledBuild", () => {
  const record = { releaseTag: "v0.2.0", t3Version: "0.1.10", installedAt: "2026-12-01T00:00:00Z" };

  it("trusts the running bundle over the install record", () => {
    const app = makeApp("T3 Omnitrix.app", {
      marker: { releaseTag: "v0.3.1", t3Version: "0.1.11", commit: "abc123", builtAt: "2026-12-17T00:00:00Z" },
    });
    expect(resolveInstalledBuild({ appPath: app, platform: "darwin", record })).toEqual({
      releaseTag: "v0.3.1",
      t3Version: "0.1.11",
      commit: "abc123",
      builtAt: "2026-12-17T00:00:00Z",
      source: "bundle",
    });
  });

  it("uses the install record for a bundle made before builds recorded their release", () => {
    const app = makeApp("T3 Omnitrix.app");
    expect(resolveInstalledBuild({ appPath: app, platform: "darwin", record })).toMatchObject({
      releaseTag: "v0.2.0",
      t3Version: "0.1.10",
      source: "install-record",
    });
  });

  it("treats a local build as no release, even when an old install record exists", () => {
    const app = makeApp("T3 Omnitrix.app", {
      marker: { releaseTag: null, t3Version: "0.1.11", commit: "dev1", builtAt: "2026-12-20T00:00:00Z" },
    });
    expect(resolveInstalledBuild({ appPath: app, platform: "darwin", record })).toMatchObject({
      releaseTag: null,
      commit: "dev1",
      source: "bundle",
    });
  });

  it("reports unknown when nothing says what is installed", () => {
    const app = makeApp("T3 Omnitrix.app");
    expect(resolveInstalledBuild({ appPath: app, platform: "darwin", record: null })).toMatchObject({
      releaseTag: null,
      source: "unknown",
    });
  });
});

describe.runIf(process.platform === "darwin")("checking and restoring (macOS bundles)", () => {
  const manifestFor = (t3Version: string) => response(200, { t3Version, commit: "c0ffee", builtAt: "2026-12-18T00:00:00Z" });
  const github = (omnitrixTag: string, builtFor = "0.1.11") => async (url: string | URL | Request) => {
    const target = String(url);
    if (target.includes("/pingdotgg/t3code/")) return response(200, releaseJson("v0.1.12"), { etag: '"o"' });
    if (target.includes("/repos/") && target.includes("/releases/latest")) {
      return response(200, releaseJson(omnitrixTag), { etag: '"t"' });
    }
    return manifestFor(builtFor);
  };

  it("describes the installed build, the latest release and the backup from one check", async () => {
    const app = makeApp("T3 Omnitrix.app", {
      marker: { releaseTag: "v0.3.1", t3Version: "0.1.11", commit: "abc", builtAt: "2026-12-17T00:00:00Z" },
    });
    makeApp("T3 Omnitrix.app", {
      dir: paths.backupDir,
      marker: { releaseTag: "v0.3.0", t3Version: "0.1.11", commit: "old", builtAt: "2026-12-13T00:00:00Z" },
    });

    const check = await checkForUpdates({ appPath: app, paths, fetchImpl: github("v0.3.2", "0.1.12") });

    expect(check).toMatchObject({
      omnitrixAppPath: app,
      omnitrixInstalledBuild: { releaseTag: "v0.3.1", source: "bundle" },
      omnitrixLatestTag: "v0.3.2",
      omnitrixBuiltFor: "0.1.12",
      omnitrixReleaseName: "T3 Omnitrix v0.3.2",
      omnitrixReleaseNotes: "- Faster updates",
      omnitrixPublishedAt: "2026-12-18T19:45:23Z",
      omnitrixReleaseUrl: "https://github.com/TeddyBearies/t3-omnitrix/releases/tag/v0.3.2",
      officialLatest: "0.1.12",
      hasBackup: true,
      backupReleaseTag: "v0.3.0",
      rateLimited: false,
      stale: false,
    });
  });

  it("downloads a release's manifest once and keeps it", async () => {
    const app = makeApp("T3 Omnitrix.app");
    let manifestDownloads = 0;
    const fetchImpl = async (url: string | URL | Request) => {
      if (String(url).includes("/manifest")) manifestDownloads += 1;
      return github("v0.3.2")(url);
    };
    await checkForUpdates({ appPath: app, paths, fetchImpl });
    await checkForUpdates({ appPath: app, paths, fetchImpl });
    expect(manifestDownloads).toBe(1);
  });

  it("still answers when GitHub is rate limited, from the last good lookup", async () => {
    const app = makeApp("T3 Omnitrix.app");
    await checkForUpdates({ appPath: app, paths, fetchImpl: github("v0.3.2") });
    const check = await checkForUpdates({
      appPath: app,
      paths,
      fetchImpl: async () => response(429, ""),
    });
    expect(check).toMatchObject({ omnitrixLatestTag: "v0.3.2", rateLimited: true, stale: true });
  });

  it("refuses an app path that is not Omnitrix", async () => {
    const official = makeApp("T3 Code.app", { marker: null });
    await expect(checkForUpdates({ appPath: official, paths, fetchImpl: github("v0.3.2") })).rejects.toThrow(
      /not a T3 Omnitrix app/,
    );
    await expect(updateEverything({ relaunch: false, appPath: official, paths })).rejects.toThrow(
      /not a T3 Omnitrix app/,
    );
    // Nothing was written: the refusal happens before any lock or status.
    expect(fs.existsSync(paths.lockFile)).toBe(false);
    expect(fs.existsSync(paths.statusFile)).toBe(false);
  });

  describe("restoreOmnitrix", () => {
    const stubs = { relaunch: false, verifyBundle: () => {}, quitApp: async () => true };
    const releaseIdentity = (tag: string, t3Version = "0.1.11") => ({
      releaseTag: tag,
      t3Version,
      commit: tag,
      builtAt: "2026-12-01T00:00:00Z",
    });

    it("swaps the previous app back in and keeps the replaced one as the new backup", async () => {
      const app = makeApp("T3 Omnitrix.app", { payload: "new-build", marker: releaseIdentity("v0.3.2") });
      makeApp("T3 Omnitrix.app", { dir: paths.backupDir, payload: "old-build", marker: releaseIdentity("v0.3.1") });
      fs.mkdirSync(paths.workDir, { recursive: true });
      fs.writeFileSync(
        paths.installedFile,
        JSON.stringify({ releaseTag: "v0.3.2", t3Version: "0.1.11", installedAt: "2026-12-18T00:00:00Z" }),
      );

      await restoreOmnitrix({ ...stubs, appPath: app, paths });

      const asar = (appPath: string) => fs.readFileSync(path.join(appPath, "Contents", "Resources", "app.asar"), "utf8");
      expect(asar(app)).toBe("old-build");
      expect(asar(path.join(paths.backupDir, "T3 Omnitrix.app"))).toBe("new-build");
      expect(JSON.parse(fs.readFileSync(paths.installedFile, "utf8"))).toMatchObject({
        releaseTag: "v0.3.1",
        t3Version: "0.1.11",
      });
      expect(describeBackup(paths, app, "darwin")).toMatchObject({ hasBackup: true, backupReleaseTag: "v0.3.2" });
      expect(JSON.parse(fs.readFileSync(paths.statusFile, "utf8"))).toMatchObject({
        state: "done",
        kind: "restore",
        targetTag: "v0.3.1",
        summary: "Restored Omnitrix v0.3.1.",
      });
      expect(fs.existsSync(paths.lockFile)).toBe(false);
    });

    it("can undo itself: restoring twice returns to the original app", async () => {
      const app = makeApp("T3 Omnitrix.app", { payload: "new-build", marker: releaseIdentity("v0.3.2") });
      makeApp("T3 Omnitrix.app", { dir: paths.backupDir, payload: "old-build", marker: releaseIdentity("v0.3.1") });
      await restoreOmnitrix({ ...stubs, appPath: app, paths });
      await restoreOmnitrix({ ...stubs, appPath: app, paths });
      expect(fs.readFileSync(path.join(app, "Contents", "Resources", "app.asar"), "utf8")).toBe("new-build");
    });

    it("forgets the install record when the restored build is not a published release", async () => {
      const app = makeApp("T3 Omnitrix.app", { payload: "new-build", marker: releaseIdentity("v0.3.2") });
      makeApp("T3 Omnitrix.app", { dir: paths.backupDir, payload: "legacy-build", marker: null });
      fs.mkdirSync(paths.workDir, { recursive: true });
      fs.writeFileSync(
        paths.installedFile,
        JSON.stringify({ releaseTag: "v0.3.2", t3Version: "0.1.11", installedAt: "2026-12-18T00:00:00Z" }),
      );
      await restoreOmnitrix({ ...stubs, appPath: app, paths });
      expect(fs.existsSync(paths.installedFile)).toBe(false);
    });

    it("fails clearly, touching nothing, when there is no previous version", async () => {
      const app = makeApp("T3 Omnitrix.app", { payload: "current", marker: releaseIdentity("v0.3.2") });
      await expect(restoreOmnitrix({ ...stubs, appPath: app, paths })).rejects.toThrow(/no previous version/);
      expect(fs.readFileSync(path.join(app, "Contents", "Resources", "app.asar"), "utf8")).toBe("current");
      expect(JSON.parse(fs.readFileSync(paths.statusFile, "utf8"))).toMatchObject({ state: "failed", kind: "restore" });
      expect(fs.existsSync(paths.lockFile)).toBe(false);
    });

    it("does not quit or swap anything when the backup fails verification", async () => {
      const app = makeApp("T3 Omnitrix.app", { payload: "current", marker: releaseIdentity("v0.3.2") });
      makeApp("T3 Omnitrix.app", { dir: paths.backupDir, payload: "broken", marker: releaseIdentity("v0.3.1") });
      let quit = false;
      await expect(
        restoreOmnitrix({
          ...stubs,
          appPath: app,
          paths,
          verifyBundle: () => {
            throw new Error("code signature invalid");
          },
          quitApp: async () => {
            quit = true;
          },
        }),
      ).rejects.toThrow(/code signature invalid/);
      expect(quit).toBe(false);
      expect(fs.readFileSync(path.join(app, "Contents", "Resources", "app.asar"), "utf8")).toBe("current");
      expect(fs.readFileSync(path.join(paths.backupDir, "T3 Omnitrix.app", "Contents", "Resources", "app.asar"), "utf8")).toBe(
        "broken",
      );
    });

    it("refuses while another update holds the lock", async () => {
      const app = makeApp("T3 Omnitrix.app", { marker: releaseIdentity("v0.3.2") });
      makeApp("T3 Omnitrix.app", { dir: paths.backupDir, marker: releaseIdentity("v0.3.1") });
      fs.mkdirSync(paths.workDir, { recursive: true });
      // pid 1 is always alive and never this test's process.
      fs.writeFileSync(paths.lockFile, JSON.stringify({ pid: 1 }));
      await expect(restoreOmnitrix({ ...stubs, appPath: app, paths })).rejects.toThrow(/already running/);
    });
  });
});
