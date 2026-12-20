#!/usr/bin/env node
/**
 * Hydrates a clean upstream T3 Code checkout at the pinned commit (`mod/upstream.json`)
 * inside `.work/t3code` (gitignored), applies `mod/patches/*.patch`, overlays `mod/files/**`,
 * and creates a local `omnitrix-base` commit so new feature work (e.g. Brainstorm) shows up
 * as a clean, isolated git diff on top of the Omnitrix baseline.
 *
 * When invoked inside a linked git worktree of `t3-omnitrix`, automatically reuses the main
 * checkout's `.work/t3code` git objects (without alternates) for fast offline hydration.
 */
import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MOD_DIR = path.join(ROOT, "mod");
const FILES_DIR = path.join(MOD_DIR, "files");
const PATCHES_DIR = path.join(MOD_DIR, "patches");
const UPSTREAM_FILE = path.join(MOD_DIR, "upstream.json");
const MANIFEST_FILE = path.join(PATCHES_DIR, "manifest.json");

function run(cmd, args, opts = {}) {
  const res = childProcess.spawnSync(cmd, args, {
    cwd: opts.cwd,
    input: opts.input,
    stdio: opts.capture ? "pipe" : opts.input !== undefined ? ["pipe", "inherit", "inherit"] : "inherit",
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
  if (res.status !== 0) {
    const detail = opts.capture ? res.stderr?.trim() || res.stdout?.trim() : "";
    throw new Error(`${cmd} ${args.join(" ")} failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.stdout ?? "";
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function hasGitCommit(repoDir, sha) {
  return (
    childProcess.spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: repoDir }).status === 0
  );
}

function detectWorktreeUpstreamCache(outDir) {
  const common = childProcess.spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (common.status !== 0) return null;
  const commonGitDir = (common.stdout ?? "").trim();
  if (!commonGitDir) return null;
  const mainRoot = path.dirname(commonGitDir);
  const candidate = path.join(mainRoot, ".work", "t3code");
  if (path.resolve(candidate) === path.resolve(outDir)) return null;
  if (fs.existsSync(path.join(candidate, ".git"))) return candidate;
  return null;
}

function parseArgs(argv) {
  const opts = {
    out: path.join(ROOT, ".work", "t3code"),
    upstreamCache: process.env.OMNITRIX_UPSTREAM_CACHE || null,
    base: null,
    install: false,
    force: false,
    checkOnly: false,
    openDesignHeadlessFrom: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--out" || arg === "--dest") && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (arg === "--upstream-cache" && argv[i + 1]) opts.upstreamCache = path.resolve(argv[++i]);
    else if (arg === "--base" && argv[i + 1]) opts.base = argv[++i];
    else if (arg === "--install") opts.install = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--check-only") opts.checkOnly = true;
    else if (arg === "--copy-open-design-headless" && argv[i + 1]) {
      opts.openDesignHeadlessFrom = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function ensureUpstreamCheckout(outDir, upstreamRepo, targetCommit, upstreamCache) {
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  const hasGit = fs.existsSync(path.join(outDir, ".git"));
  if (!hasGit) {
    fs.mkdirSync(outDir, { recursive: true });
    run("git", ["init", "-q"], { cwd: outDir });
    run("git", ["remote", "add", "origin", upstreamRepo], { cwd: outDir });
  }

  // Ensure targetCommit exists locally without creating any `.git/objects/info/alternates` link.
  if (!hasGitCommit(outDir, targetCommit)) {
    if (upstreamCache && fs.existsSync(path.join(upstreamCache, ".git")) && hasGitCommit(upstreamCache, targetCommit)) {
      console.log(`-> Fetching upstream commit ${targetCommit.slice(0, 10)} from local cache ${upstreamCache}...`);
      const cacheUrl = url.pathToFileURL(upstreamCache).href;
      run("git", ["fetch", "--depth=1", "--no-tags", cacheUrl, targetCommit], { cwd: outDir });
    }
  }

  if (!hasGitCommit(outDir, targetCommit)) {
    console.log(`-> Fetching upstream T3 Code (${targetCommit.slice(0, 10)}) from ${upstreamRepo}...`);
    run("git", ["fetch", "--depth=1", "--no-tags", "origin", targetCommit], { cwd: outDir });
  }

  run("git", ["checkout", "-B", "omnitrix-work", "--force", targetCommit], { cwd: outDir });
  // Clean everything except node_modules, .open-design-headless, and .t3 so re-hydration is fast
  run("git", ["clean", "-fd", "-e", "node_modules", "-e", ".open-design-headless", "-e", ".t3"], {
    cwd: outDir,
  });

  const head = run("git", ["rev-parse", "HEAD"], { cwd: outDir, capture: true }).trim();
  if (head !== targetCommit) {
    throw new Error(`Expected base commit ${targetCommit}, got ${head}`);
  }
}

function hasUnsavedWork(outDir) {
  const dirty = run("git", ["status", "--porcelain"], { cwd: outDir, capture: true }).trim();
  if (dirty.length > 0) return "uncommitted changes";
  const hasBaseTag =
    childProcess.spawnSync("git", ["rev-parse", "-q", "--verify", "refs/tags/omnitrix-base"], {
      cwd: outDir,
    }).status === 0;
  if (hasBaseTag) {
    const ahead = Number(
      run("git", ["rev-list", "--count", "omnitrix-base..HEAD"], { cwd: outDir, capture: true }).trim(),
    );
    if (ahead > 0) return `${ahead} local commit(s) ahead of omnitrix-base`;
  }
  return null;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const upstream = JSON.parse(fs.readFileSync(UPSTREAM_FILE, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"));
  const targetCommit = opts.base ?? upstream.baseCommit;
  const upstreamCache = opts.upstreamCache ?? detectWorktreeUpstreamCache(opts.out);

  if (fs.existsSync(path.join(opts.out, ".git")) && !opts.force) {
    const unsaved = hasUnsavedWork(opts.out);
    if (unsaved) {
      throw new Error(
        `Hydrated workspace ${opts.out} has ${unsaved}.\n` +
          `Run \`pnpm mod:sync\` to save them first, or re-run with \`--force\` to discard and re-hydrate.`,
      );
    }
  }

  // Verify patch checksums before touching the checkout
  for (const patch of manifest.patches) {
    const full = path.join(PATCHES_DIR, patch.file);
    if (!fs.existsSync(full)) throw new Error(`Missing patch file: ${patch.file}`);
    const actual = sha256File(full);
    if (actual !== patch.sha256) {
      throw new Error(`Checksum mismatch for ${patch.file} (expected ${patch.sha256}, got ${actual})`);
    }
  }

  ensureUpstreamCheckout(opts.out, upstream.upstreamRepo, targetCommit, upstreamCache);
  if (upstream.t3Version) {
    const versionTag = `v${String(upstream.t3Version).replace(/^v/, "")}`;
    run("git", ["tag", "-f", versionTag, targetCommit], { cwd: opts.out, capture: true });
  }

  // Dry-run check every patch first so failures report cleanly without leaving a half-applied tree
  console.log(`-> Checking ${manifest.patches.length} Omnitrix patches against ${targetCommit.slice(0, 10)}...`);
  for (const patch of manifest.patches) {
    const full = path.join(PATCHES_DIR, patch.file);
    const check = childProcess.spawnSync("git", ["apply", "--check", "--whitespace=nowarn", full], {
      cwd: opts.out,
      encoding: "utf8",
    });
    if (check.status !== 0) {
      throw new Error(
        `Patch ${patch.file} does not apply cleanly to ${targetCommit.slice(0, 10)}:\n${check.stderr || check.stdout}`,
      );
    }
  }

  if (opts.checkOnly) {
    console.log("✓ All patches apply cleanly (check-only mode).");
    return;
  }

  for (const patch of manifest.patches) {
    const full = path.join(PATCHES_DIR, patch.file);
    run("git", ["apply", "--whitespace=nowarn", full], { cwd: opts.out });
  }

  console.log(`-> Overlaying ${manifest.addedFiles.length} Omnitrix files...`);
  for (const entry of manifest.addedFiles) {
    const src = path.join(FILES_DIR, entry.path);
    if (!fs.existsSync(src)) throw new Error(`Missing mod file: mod/files/${entry.path}`);
    const actual = sha256File(src);
    if (actual !== entry.sha256) {
      throw new Error(`Checksum mismatch for mod/files/${entry.path}`);
    }
    const dest = path.join(opts.out, entry.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }

  // Commit the Omnitrix baseline locally inside `.work/t3code` so any new feature work
  // (e.g. Brainstorm) shows up as a clean git diff against `omnitrix-base`.
  const baselinePaths = [
    ...manifest.patches.flatMap((p) => p.files),
    ...manifest.addedFiles.map((e) => e.path),
  ];
  run("git", ["add", "--pathspec-from-file=-"], {
    cwd: opts.out,
    input: `${baselinePaths.join("\n")}\n`,
    capture: true,
  });
  run(
    "git",
    [
      "-c",
      "user.name=T3 Omnitrix",
      "-c",
      "user.email=omnitrix@local",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--no-verify",
      "-q",
      "-m",
      `chore(omnitrix): apply mod-layer baseline on T3 Code v${upstream.t3Version}`,
    ],
    { cwd: opts.out, capture: true },
  );
  run("git", ["tag", "-f", "omnitrix-base", "HEAD"], { cwd: opts.out, capture: true });

  if (opts.openDesignHeadlessFrom && fs.existsSync(opts.openDesignHeadlessFrom)) {
    const destOd = path.join(opts.out, ".open-design-headless");
    console.log(`-> Copying local Open Design headless engine into ${destOd}...`);
    fs.rmSync(destOd, { recursive: true, force: true });
    fs.cpSync(opts.openDesignHeadlessFrom, destOd, { recursive: true, verbatimSymlinks: true });
  }

  if (opts.install) {
    console.log("-> Installing dependencies inside hydrated workspace...");
    const hasVp = childProcess.spawnSync("which", ["vp"]).status === 0;
    if (hasVp) run("vp", ["i"], { cwd: opts.out });
    else run("pnpm", ["install"], { cwd: opts.out });
  }

  console.log(`\n✓ Hydrated T3 Omnitrix workspace ready at: ${opts.out}`);
  console.log(`  Base:     T3 Code ${upstream.t3Version} (${targetCommit.slice(0, 10)})`);
  console.log(`  Branch:   omnitrix-work (clean baseline tagged \`omnitrix-base\`)`);
  console.log(`  Applied:  ${manifest.patches.length} patches (${manifest.modifiedFileCount} files) + ${manifest.addedFileCount} added files`);
}

main();
