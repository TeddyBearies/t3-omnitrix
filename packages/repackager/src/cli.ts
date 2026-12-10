import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readDeviceConfig, readServerConfig } from "@t3-omnitrix/config/node";
import {
  detectT3Installs,
  repackMacAppFromDists,
  runExec,
  verifySourceFeatures,
} from "./index.js";

function findSourceRepo(explicitRepo?: string | null): string | null {
  const deviceCfg = readDeviceConfig();
  const candidates = [
    explicitRepo,
    process.env.OMNITRIX_SOURCE_REPO,
    deviceCfg.repackager.customSourceRepoPath,
    path.join(os.homedir(), "Developer", "t3-omnitrix", "mod-pack"),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "apps", "server")) && fs.existsSync(path.join(dir, "apps", "web"))) {
      return dir;
    }
  }
  return null;
}

function findAsarBin(repoDir: string): string {
  const pnpmRoot = path.join(repoDir, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmRoot)) {
    for (const entry of fs.readdirSync(pnpmRoot)) {
      if (entry.startsWith("@electron+asar@")) {
        const candidate = path.join(pnpmRoot, entry, "node_modules", "@electron", "asar", "bin", "asar.js");
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  const direct = path.join(repoDir, "node_modules", "@electron", "asar", "bin", "asar.js");
  if (fs.existsSync(direct)) return direct;
  throw new Error("Could not locate @electron/asar binary in source repository.");
}

function main() {
  const args = process.argv.slice(2);
  const action = args[0] ?? "status";
  const asJson = args.includes("--json");
  const repoIdx = args.indexOf("--repo");
  const explicitRepo = repoIdx >= 0 ? args[repoIdx + 1] : null;

  const installs = detectT3Installs();
  const sourceRepo = findSourceRepo(explicitRepo);
  const serverCfg = readServerConfig();

  let result: Record<string, unknown>;

  if (action === "status") {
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
      upstreamTag: installs.officialVersion ? `v${installs.officialVersion.replace(/^v/, "")}` : "unknown",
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
      throw new Error("Source repository not configured. Pass --repo <path> or set customSourceRepoPath.");
    }
    const verify = verifySourceFeatures(sourceRepo);
    if (!verify.allOk) {
      const failed = verify.features.filter((f) => !f.ok).map((f) => f.name);
      throw new Error(`Feature integrity check failed: ${failed.join(", ")}`);
    }
    runExec("pnpm", ["--filter", "@t3tools/web", "run", "build"], { cwd: sourceRepo });
    runExec(path.join(sourceRepo, "node_modules", ".bin", "vp"), ["pack"], {
      cwd: path.join(sourceRepo, "apps", "server"),
    });

    if (installs.platform !== "darwin") {
      throw new Error(
        "On Windows, use the pre-built T3 Omnitrix Windows release artifact from GitHub Releases or run `pnpm dist:desktop:win` in source mode.",
      );
    }
    if (!installs.officialAppPath) {
      throw new Error("Official T3 Code app not found in /Applications.");
    }
    const workDir = path.join(os.homedir(), ".t3", "omnitrix-repacker");
    fs.mkdirSync(workDir, { recursive: true });
    const odHeadlessDir = path.join(sourceRepo, ".open-design-headless");
    const repacked = repackMacAppFromDists({
      upstreamAppPath: installs.officialAppPath,
      targetAppPath: installs.omnitrixAppPath,
      asarBinPath: findAsarBin(sourceRepo),
      webDistDir: path.join(sourceRepo, "apps", "web", "dist"),
      serverDistDir: path.join(sourceRepo, "apps", "server", "dist"),
      openDesignHeadlessDir: fs.existsSync(odHeadlessDir) ? odHeadlessDir : null,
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
  } else if (action === "restore-vanilla") {
    if (installs.omnitrixInstalled && fs.existsSync(installs.omnitrixAppPath)) {
      fs.rmSync(installs.omnitrixAppPath, { recursive: true, force: true });
    }
    result = {
      action: "restore-vanilla",
      removedOmnitrixApp: installs.omnitrixAppPath,
      officialAppUntouched: installs.officialAppPath,
    };
  } else {
    throw new Error(`Unknown action "${action}". Use: status | build-repack | restore-vanilla`);
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("T3 Omnitrix Repackager:", JSON.stringify(result, null, 2));
  }
}

try {
  main();
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  if (process.argv.includes("--json")) {
    console.error(JSON.stringify({ error: msg }));
  } else {
    console.error("ERROR:", msg);
  }
  process.exit(1);
}
