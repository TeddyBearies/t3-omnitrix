import * as childProcess from "node:child_process";
import { fetchWithRetry } from "./net.js";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import { omnitrixPaths, readDeviceConfig, readServerConfig } from "@t3-omnitrix/config/node";
import {
  ASAR_ACTION,
  buildMacDragWatcher,
  detectT3Installs,
  type OmnitrixBuildMetadata,
  repackMacAppFromDists,
  repackWinAppFromDists,
  tarCommand,
  windowsBaseApp,
  resolveModpackBaseAppDecision,
  runBundledAsar,
  runExec,
  verifySourceFeatures,
} from "./index.js";
import {
  checkForUpdates,
  exportModpack,
  fetchOfficialMacApp,
  type OmnitrixManifest,
  restoreOmnitrix,
  updateEverything,
  windowsAppPids,
} from "./updater.js";

const DEFAULT_RELEASE_REPO = process.env.OMNITRIX_REPO ?? "TeddyBearies/t3-omnitrix";
const CLI_DIR = path.dirname(url.fileURLToPath(import.meta.url));

function findSourceRepo(explicitRepo?: string | null): string | null {
  const deviceCfg = readDeviceConfig();
  const candidates = [
    explicitRepo,
    process.env.OMNITRIX_SOURCE_REPO,
    deviceCfg.repackager.customSourceRepoPath,
    path.join(process.cwd(), ".work", "t3code"),
    path.resolve(CLI_DIR, "../../..", ".work", "t3code"),
    path.join(os.homedir(), "Developer", "t3-omnitrix", ".work", "t3code"),
    path.join(os.homedir(), "Developer", "t3-omnitrix", "mod-pack"),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "apps", "server")) && fs.existsSync(path.join(dir, "apps", "web"))) {
      return dir;
    }
  }
  return null;
}

function findAsarBin(repoDir?: string | null): string | null {
  if (!repoDir) return null;
  const pnpmRoot = path.join(repoDir, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmRoot)) {
    for (const entry of fs.readdirSync(pnpmRoot)) {
      if (entry.startsWith("@electron+asar@")) {
        const candidate = path.join(
          pnpmRoot,
          entry,
          "node_modules",
          "@electron",
          "asar",
          "bin",
          "asar.js",
        );
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  const direct = path.join(repoDir, "node_modules", "@electron", "asar", "bin", "asar.js");
  return fs.existsSync(direct) ? direct : null;
}

async function downloadFile(url: string, destPath: string, showProgress: boolean): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const curlCmd = process.platform === "win32" ? "curl.exe" : "curl";
  const curlArgs = [
    "-fL",
    "--retry",
    "3",
    "--connect-timeout",
    "15",
    ...(showProgress ? ["--progress-bar"] : ["-sS"]),
    "-o",
    destPath,
    url,
  ];
  const res = childProcess.spawnSync(curlCmd, curlArgs, {
    stdio: showProgress ? "inherit" : "pipe",
  });
  if (res.status === 0 && fs.existsSync(destPath)) {
    return;
  }
  // Fallback to native fetch if curl is unavailable
  const response = await fetchWithRetry(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText}): ${url}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  fs.writeFileSync(destPath, Buffer.from(arrayBuffer));
}

async function downloadTextOptional(url: string): Promise<string | null> {
  try {
    const response = await fetchWithRetry(url, { redirect: "follow" });
    if (!response.ok) return null;
    return (await response.text()).trim();
  } catch {
    return null;
  }
}

async function installFromModPack(params: {
  explicitModpack?: string | null;
  explicitOut?: string | null;
  allowVersionMismatch?: boolean;
  asJson: boolean;
}): Promise<Record<string, unknown>> {
  const installs = detectT3Installs();
  if (!installs.officialAppPath) {
    throw new Error(
      installs.platform === "darwin"
        ? "Official T3 Code was not found in /Applications. Install official T3 Code first, then re-run this installer."
        : "Official T3 Code was not found in %LOCALAPPDATA%\\Programs. Install official T3 Code first, then re-run this installer.",
    );
  }

  const log = (msg: string) => {
    if (!params.asJson) console.log(msg);
  };

  const workDir = omnitrixPaths(os.homedir()).repackerDir;
  fs.mkdirSync(workDir, { recursive: true });

  const modpackArchive = params.explicitModpack
    ? path.resolve(params.explicitModpack)
    : path.join(workDir, "t3-omnitrix-modpack.tar.gz");

  if (!params.explicitModpack) {
    const baseUrl = `https://github.com/${DEFAULT_RELEASE_REPO}/releases/latest/download`;
    log(`-> Downloading T3 Omnitrix Mod-Pack from github.com/${DEFAULT_RELEASE_REPO} ...`);
    await downloadFile(`${baseUrl}/t3-omnitrix-modpack.tar.gz`, modpackArchive, !params.asJson);

    const expectedShaRaw = await downloadTextOptional(`${baseUrl}/t3-omnitrix-modpack.sha256`);
    if (expectedShaRaw) {
      const expectedSha = expectedShaRaw.split(/\s+/)[0]?.toLowerCase();
      const actualSha = crypto
        .createHash("sha256")
        .update(fs.readFileSync(modpackArchive))
        .digest("hex")
        .toLowerCase();
      if (expectedSha && expectedSha !== actualSha) {
        throw new Error(
          `SHA-256 verification failed for mod-pack (expected ${expectedSha}, got ${actualSha}).`,
        );
      }
      log(`-> Verified SHA-256 checksum (${actualSha.slice(0, 12)}...)`);
    }
  }

  const extractDir = path.join(workDir, "_modpack_extract");
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });

  log("-> Extracting Omnitrix Mod-Pack...");
  runExec(tarCommand(), ["-xzf", modpackArchive, "-C", extractDir]);

  const webDistDir = path.join(extractDir, "web-dist");
  const serverDistDir = path.join(extractDir, "server-dist");
  const desktopDistDir = path.join(extractDir, "desktop-dist");
  const iconIcnsPath = path.join(extractDir, "omnitrix.icns");
  const extractedOdHeadlessDir = path.join(extractDir, "open-design-headless");
  const manifestPath = path.join(extractDir, "omnitrix-manifest.json");
  let manifest: OmnitrixManifest | null = null;
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as OmnitrixManifest;
    } catch {
      manifest = null;
    }
  }

  if (!fs.existsSync(path.join(webDistDir, "index.html")) || !fs.existsSync(serverDistDir)) {
    throw new Error("Invalid mod-pack archive: missing web-dist/ or server-dist/.");
  }

  const versionDecision = resolveModpackBaseAppDecision({
    platform: installs.platform,
    officialVersion: installs.officialVersion,
    manifestVersion: manifest?.t3Version ?? null,
    allowMismatch: params.allowVersionMismatch,
  });

  // Windows decides below: an Omnitrix already on the right version can still be rebuilt.
  if (versionDecision.action === "mismatch-error" && installs.platform !== "win32") {
    fs.rmSync(extractDir, { recursive: true, force: true });
    throw new Error(versionDecision.reason);
  }
  if (versionDecision.action === "use-installed" && versionDecision.warning) {
    log(`! ${versionDecision.warning}`);
  }

  let baseAppPath =
    installs.platform === "win32"
      ? windowsBaseApp(installs, manifest?.t3Version ?? null, params.allowVersionMismatch)
      : installs.officialAppPath;
  if (versionDecision.action === "fetch-matching-mac") {
    log(
      `-> Installed T3 Code is v${versionDecision.installedVersion ?? "unknown"}, while this Omnitrix mod-pack targets v${versionDecision.targetVersion}.`,
    );
    log(
      `   Fetching official T3 Code v${versionDecision.targetVersion} into the Omnitrix cache (your /Applications/T3 Code.app stays untouched)...`,
    );
    try {
      baseAppPath = await fetchOfficialMacApp(versionDecision.targetVersion, log);
    } catch (err) {
      fs.rmSync(extractDir, { recursive: true, force: true });
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not download matching T3 Code v${versionDecision.targetVersion} (${msg}). Re-run when online, or pass --allow-version-mismatch to force repacking against v${versionDecision.installedVersion ?? "unknown"}.`,
      );
    }
  }

  const targetAppPath = params.explicitOut ? path.resolve(params.explicitOut) : installs.omnitrixAppPath;
  const buildMeta: OmnitrixBuildMetadata = {
    releaseTag: manifest?.releaseTag ?? null,
    t3Version: manifest?.t3Version ?? null,
    commit: manifest?.commit ?? null,
    builtAt: manifest?.builtAt ?? null,
  };

  // Its files can't be replaced while it runs.
  if (installs.platform === "win32" && windowsAppPids(targetAppPath).length > 0) {
    throw new Error("Close T3 Omnitrix, then run this again.");
  }

  log(`-> Repacking side-by-side from ${baseAppPath} ...`);
  log("   (Your official T3 Code install is NEVER modified.)");

  const repacked =
    installs.platform === "darwin"
      ? repackMacAppFromDists({
          upstreamAppPath: baseAppPath,
          targetAppPath,
          asarBinPath: null,
          webDistDir,
          serverDistDir,
          desktopDistDir: fs.existsSync(desktopDistDir) ? desktopDistDir : null,
          openDesignHeadlessDir: fs.existsSync(
            path.join(extractedOdHeadlessDir, ".build-fingerprint.json"),
          )
            ? extractedOdHeadlessDir
            : null,
          iconIcnsPath: fs.existsSync(iconIcnsPath) ? iconIcnsPath : null,
          buildMeta,
          workDir,
        })
      : installs.platform === "win32"
        ? repackWinAppFromDists({
            upstreamAppPath: baseAppPath,
            targetAppPath,
            asarBinPath: null,
            webDistDir,
            serverDistDir,
            desktopDistDir: fs.existsSync(desktopDistDir) ? desktopDistDir : null,
            buildMeta,
            workDir,
          })
        : (() => {
            throw new Error(`Unsupported platform "${installs.platform}". Use macOS or Windows.`);
          })();

  fs.rmSync(extractDir, { recursive: true, force: true });

  log(`\n✓ T3 Omnitrix installed at: ${repacked.appPath}`);
  log("  Open T3 Omnitrix and visit Settings → Omnitrix to toggle all 12 modules.\n");

  return {
    action: "install",
    platform: installs.platform,
    officialAppUntouched: installs.officialAppPath,
    baseAppUsed: baseAppPath,
    manifestVersion: manifest?.t3Version ?? null,
    repacked,
  };
}

async function main() {
  // The in-app updater runs this on Omnitrix's own Electron, whose fs treats app.asar as a folder.
  // Repacking has to read and write the archive itself.
  (process as NodeJS.Process & { noAsar?: boolean }).noAsar = true;
  const args = process.argv.slice(2);
  const action = args[0];
  if (action === ASAR_ACTION) {
    await runBundledAsar(args.slice(1));
    return;
  }
  if (!action || action.startsWith("-")) {
    // Never fall through to a default: an install overwrites the app.
    console.log(
      "Usage: omnitrix-repack <install|update|update-all|rollback|check|status|uninstall|build-repack|export-modpack> [--json] [--app-path <T3 Omnitrix app>]",
    );
    return;
  }
  const flagValue = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? (args[i + 1] ?? null) : null;
  };
  const asJson = args.includes("--json");
  const repoIdx = args.indexOf("--repo");
  const explicitRepo = repoIdx >= 0 ? args[repoIdx + 1] : null;
  const modpackIdx = args.indexOf("--modpack");
  const explicitModpack = modpackIdx >= 0 ? args[modpackIdx + 1] : null;

  // The Omnitrix app to act on. The running app passes its own path; without one the default install folder is used.
  const appPath = flagValue("--app-path") ?? process.env.OMNITRIX_APP_PATH ?? null;
  const installs = detectT3Installs(os.homedir(), process.platform, appPath);
  const sourceRepo = findSourceRepo(explicitRepo);
  const serverCfg = readServerConfig();

  let result: Record<string, unknown>;

  if (action === "check") {
    result = { action, ...(await checkForUpdates({ appPath })) };
  } else if (action === "update-all") {
    await updateEverything({
      relaunch: args.includes("--relaunch"),
      skipOfficial: args.includes("--skip-official"),
      skipOfficialIfRunning: args.includes("--skip-official-if-running"),
      appPath,
      log: asJson ? undefined : (m) => console.log(`-> ${m}`),
    });
    result = { action, ok: true };
  } else if (action === "rollback") {
    await restoreOmnitrix({
      relaunch: args.includes("--relaunch"),
      appPath,
      log: asJson ? undefined : (m) => console.log(`-> ${m}`),
    });
    result = { action, ok: true };
  } else if (action === "export-modpack") {
    const repo = flagValue("--repo") ?? sourceRepo;
    const out = flagValue("--out");
    if (!repo || !out) throw new Error("Usage: export-modpack --repo <fork checkout> --out <folder>");
    const icon = flagValue("--icon");
    result = {
      action,
      ...exportModpack({
        repo,
        out,
        iconPath: icon,
        t3Version: flagValue("--t3-version"),
        releaseTag: flagValue("--release-tag"),
        includeOpenDesignHeadless: args.includes("--include-open-design-headless"),
      }),
    };
  } else if (action === "install" || action === "update") {
    result = await installFromModPack({
      explicitModpack,
      explicitOut: flagValue("--out"),
      allowVersionMismatch: args.includes("--allow-version-mismatch"),
      asJson,
    });
  } else if (action === "status") {
    const verify = sourceRepo ? verifySourceFeatures(sourceRepo) : null;
    const branch = sourceRepo
      ? runExec("git", ["symbolic-ref", "--short", "HEAD"], { cwd: sourceRepo, check: false }) || "HEAD"
      : "mod-pack";
    const headSha = sourceRepo
      ? runExec("git", ["rev-parse", "--short", "HEAD"], { cwd: sourceRepo, check: false })
      : "release";
    result = {
      action: "status",
      platform: installs.platform,
      branch,
      headSha,
      upstreamTag: installs.officialVersion
        ? `v${installs.officialVersion.replace(/^v/, "")}`
        : "unknown",
      installs,
      sourceRepo,
      featuresVerified: verify?.allOk ?? true,
      features: verify?.features ?? [],
      canonicalApps: [
        ...(installs.omnitrixInstalled ? [installs.omnitrixAppPath] : []),
        ...installs.legacyCustomApps,
      ],
      duplicateCount: 0,
      serverConfigPreset: serverCfg.preset,
    };
  } else if (action === "build-repack") {
    if (!sourceRepo) {
      throw new Error(
        "Source repository not configured. Pass --repo <path> or use `install` for the prebuilt mod-pack.",
      );
    }
    const verify = verifySourceFeatures(sourceRepo);
    if (!verify.allOk) {
      const failed = verify.features.filter((f) => !f.ok).map((f) => f.name);
      throw new Error(`Feature integrity check failed: ${failed.join(", ")}`);
    }
    runExec(
      path.join(sourceRepo, "node_modules", ".bin", "vp"),
      ["run", "@t3tools/desktop#build:bundle"],
      { cwd: sourceRepo },
    );

    if (!installs.officialAppPath) {
      throw new Error("Official T3 Code app not found.");
    }
    const workDir = omnitrixPaths(os.homedir()).repackerDir;
    fs.mkdirSync(workDir, { recursive: true });
    const odHeadlessDir = path.join(sourceRepo, ".open-design-headless");
    const desktopDistDir = path.join(sourceRepo, "apps", "desktop", "dist-electron");
    if (installs.platform === "darwin") {
      buildMacDragWatcher(sourceRepo, path.join(desktopDistDir, "omnitrix-drag-watcher"));
    }
    const explicitOut = flagValue("--out");
    const outPath = explicitOut ? path.resolve(explicitOut) : installs.omnitrixAppPath;
    const defaultIconPath = path.resolve(CLI_DIR, "../../..", "assets", "omnitrix.icns");
    const explicitIcon = flagValue("--icon");
    const iconIcnsPath = explicitIcon
      ? path.resolve(explicitIcon)
      : fs.existsSync(defaultIconPath)
        ? defaultIconPath
        : null;
    // A build from a local checkout is not a published release, so it records no release tag.
    const buildMeta: OmnitrixBuildMetadata = {
      releaseTag: null,
      t3Version:
        runExec("git", ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "--exclude", "*nightly*", "HEAD"], {
          cwd: sourceRepo,
          check: false,
        }).replace(/^v/, "") || null,
      commit: runExec("git", ["rev-parse", "--short", "HEAD"], { cwd: sourceRepo, check: false }) || null,
      builtAt: new Date().toISOString(),
    };
    const repacked =
      installs.platform === "darwin"
        ? repackMacAppFromDists({
            upstreamAppPath: installs.officialAppPath,
            targetAppPath: outPath,
            asarBinPath: findAsarBin(sourceRepo),
            webDistDir: path.join(sourceRepo, "apps", "web", "dist"),
            serverDistDir: path.join(sourceRepo, "apps", "server", "dist"),
            desktopDistDir: fs.existsSync(desktopDistDir) ? desktopDistDir : null,
            openDesignHeadlessDir: fs.existsSync(odHeadlessDir) ? odHeadlessDir : null,
            iconIcnsPath,
            buildMeta,
            workDir,
          })
        : repackWinAppFromDists({
            upstreamAppPath: installs.officialAppPath,
            targetAppPath: outPath,
            asarBinPath: findAsarBin(sourceRepo),
            webDistDir: path.join(sourceRepo, "apps", "web", "dist"),
            serverDistDir: path.join(sourceRepo, "apps", "server", "dist"),
            desktopDistDir: fs.existsSync(desktopDistDir) ? desktopDistDir : null,
            buildMeta,
            workDir,
          });
    result = {
      action: "build-repack",
      repacked,
      featuresVerified: true,
      features: verify.features,
      canonicalApps: [repacked.appPath],
      duplicateCount: 0,
    };
  } else if (action === "uninstall" || action === "restore-vanilla") {
    if (installs.omnitrixInstalled && fs.existsSync(installs.omnitrixAppPath)) {
      fs.rmSync(installs.omnitrixAppPath, { recursive: true, force: true });
    }
    if (!asJson) {
      console.log(`✓ Removed ${installs.omnitrixAppPath}. Official T3 Code is untouched.`);
    }
    result = {
      action: "uninstall",
      removedOmnitrixApp: installs.omnitrixAppPath,
      officialAppUntouched: installs.officialAppPath,
    };
  } else {
    throw new Error(
      `Unknown action "${action}". Use: install | update | update-all | rollback | check | status | uninstall | build-repack | export-modpack`,
    );
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  if (process.argv.includes("--json")) {
    console.error(JSON.stringify({ error: msg }));
  } else {
    console.error("ERROR:", msg);
  }
  process.exit(1);
});
