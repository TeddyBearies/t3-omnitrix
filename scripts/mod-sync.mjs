#!/usr/bin/env node
/**
 * Syncs Omnitrix changes from a hydrated T3 Code checkout (default: .work/t3code)
 * into this repo's clean mod layer (`mod/files/` + `mod/patches/` + `mod/patches/manifest.json`).
 *
 * Zero upstream T3 Code source files are ever committed here:
 * - Newly added Omnitrix files are copied verbatim into `mod/files/<relpath>`.
 * - Edits to upstream T3 Code files are stored as scoped unified diffs in `mod/patches/*.patch`.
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

const PATCH_GROUPS = [
  { name: "01-desktop.patch", match: (p) => p.startsWith("apps/desktop/") },
  { name: "02-server.patch", match: (p) => p.startsWith("apps/server/") },
  { name: "03-web.patch", match: (p) => p.startsWith("apps/web/") },
  { name: "04-mobile.patch", match: (p) => p.startsWith("apps/mobile/") },
  { name: "05-packages.patch", match: () => true },
];

function runGit(cwd, args, opts = {}) {
  const res = childProcess.spawnSync("git", args, {
    cwd,
    encoding: opts.buffer ? undefined : "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) {
    const stderr = opts.buffer ? res.stderr?.toString("utf8") : res.stderr;
    throw new Error(`git ${args.join(" ")} failed (${res.status}): ${stderr?.trim() || "unknown error"}`);
  }
  return res.stdout;
}

function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function parseArgs(argv) {
  const opts = {
    from: path.join(ROOT, ".work", "t3code"),
    ref: null, // null = working tree (HEAD + uncommitted + untracked) vs baseCommit
    allowHardcodedPaths: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--from" && argv[i + 1]) {
      opts.from = path.resolve(argv[++i]);
    } else if (arg === "--ref" && argv[i + 1]) {
      opts.ref = argv[++i];
    } else if (arg === "--allow-hardcoded-paths") {
      opts.allowHardcodedPaths = true;
    }
  }
  return opts;
}

function listChangedFiles(repoDir, baseCommit, ref) {
  const added = [];
  const modified = [];
  const other = [];

  if (ref) {
    const out = runGit(repoDir, ["diff", "--name-status", "--no-renames", `${baseCommit}..${ref}`]);
    for (const line of out.split("\n")) {
      if (!line.trim()) continue;
      const [status, ...rest] = line.split("\t");
      const file = rest.join("\t");
      if (status === "A") added.push(file);
      else if (status === "M") modified.push(file);
      else other.push({ status, file });
    }
  } else {
    // Working tree vs baseCommit (includes staged, unstaged, and untracked non-ignored files)
    const diffOut = runGit(repoDir, ["diff", "--name-status", "--no-renames", baseCommit]);
    const seen = new Set();
    for (const line of diffOut.split("\n")) {
      if (!line.trim()) continue;
      const [status, ...rest] = line.split("\t");
      const file = rest.join("\t");
      seen.add(file);
      if (status === "A") added.push(file);
      else if (status === "M") modified.push(file);
      else other.push({ status, file });
    }
    const untrackedOut = runGit(repoDir, ["ls-files", "--others", "--exclude-standard"]);
    for (const line of untrackedOut.split("\n")) {
      const file = line.trim();
      if (!file || seen.has(file)) continue;
      added.push(file);
    }
  }

  return {
    added: added.sort(),
    modified: modified.sort(),
    other,
  };
}

function readSourceFile(repoDir, ref, relPath) {
  if (ref) {
    return runGit(repoDir, ["show", `${ref}:${relPath}`], { buffer: true });
  }
  return fs.readFileSync(path.join(repoDir, relPath));
}

function checkNoPersonalPaths(relPath, buf) {
  if (relPath.includes(".test.") || relPath.includes("testFixtures")) return null;
  const text = buf.toString("utf8");
  const match = text.match(/\/Users\/[a-zA-Z0-9._-]+\/(?!example\b)/);
  return match ? `${relPath}: contains personal path "${match[0]}"` : null;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(UPSTREAM_FILE)) {
    throw new Error(`Missing ${UPSTREAM_FILE}`);
  }
  const upstream = JSON.parse(fs.readFileSync(UPSTREAM_FILE, "utf8"));
  const { baseCommit, t3Version } = upstream;
  const excluded = new Set(upstream.excludedPaths ?? []);

  if (!fs.existsSync(path.join(opts.from, ".git"))) {
    throw new Error(`Source repo not found at ${opts.from}. Run \`pnpm mod:hydrate\` or pass --from <repo>.`);
  }

  // Verify baseCommit exists in source repo
  runGit(opts.from, ["cat-file", "-e", `${baseCommit}^{commit}`]);

  const { added: rawAdded, modified: rawModified, other } = listChangedFiles(
    opts.from,
    baseCommit,
    opts.ref,
  );

  if (other.length > 0) {
    const list = other.map((o) => `${o.status} ${o.file}`).join(", ");
    throw new Error(`Unsupported file change kinds vs upstream base (handle explicitly): ${list}`);
  }

  const added = rawAdded.filter((f) => !excluded.has(f));
  const modified = rawModified.filter((f) => !excluded.has(f));

  // Reset output directories cleanly
  fs.rmSync(FILES_DIR, { recursive: true, force: true });
  fs.rmSync(PATCHES_DIR, { recursive: true, force: true });
  fs.mkdirSync(FILES_DIR, { recursive: true });
  fs.mkdirSync(PATCHES_DIR, { recursive: true });

  const pathWarnings = [];
  const addedManifest = [];

  for (const relPath of added) {
    const buf = readSourceFile(opts.from, opts.ref, relPath);
    const warning = checkNoPersonalPaths(relPath, buf);
    if (warning) pathWarnings.push(warning);
    const dest = path.join(FILES_DIR, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    addedManifest.push({ path: relPath, sha256: sha256Buffer(buf), bytes: buf.byteLength });
  }

  // Group modified files into deterministic patch files
  const buckets = PATCH_GROUPS.map((g) => ({ name: g.name, match: g.match, files: [] }));
  for (const relPath of modified) {
    const bucket = buckets.find((b) => b.match(relPath));
    bucket.files.push(relPath);
  }

  const patchesManifest = [];
  for (const bucket of buckets) {
    if (bucket.files.length === 0) continue;
    const diffArgs = [
      "diff",
      "--binary",
      "--full-index",
      "--no-ext-diff",
      "--no-color",
      ...(opts.ref ? [`${baseCommit}..${opts.ref}`] : [baseCommit]),
      "--",
      ...bucket.files,
    ];
    const patchContent = runGit(opts.from, diffArgs, { buffer: true });
    if (patchContent.byteLength === 0) continue;
    const patchPath = path.join(PATCHES_DIR, bucket.name);
    fs.writeFileSync(patchPath, patchContent);
    patchesManifest.push({
      file: bucket.name,
      sha256: sha256Buffer(patchContent),
      bytes: patchContent.byteLength,
      fileCount: bucket.files.length,
      files: bucket.files,
    });
  }

  const manifest = {
    schemaVersion: 1,
    t3Version,
    baseCommit,
    sourceRef: opts.ref ?? "working-tree",
    addedFileCount: addedManifest.length,
    modifiedFileCount: modified.length,
    excludedPaths: [...excluded],
    patches: patchesManifest,
    addedFiles: addedManifest,
  };
  fs.writeFileSync(path.join(PATCHES_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(`✓ Synced Omnitrix mod layer into ${path.relative(ROOT, MOD_DIR)}/`);
  console.log(`  Upstream base: ${baseCommit.slice(0, 10)} (T3 Code ${t3Version})`);
  console.log(`  Added files:   ${addedManifest.length} (excluded: ${rawAdded.length - added.length})`);
  console.log(`  Modified:      ${modified.length} across ${patchesManifest.length} patch files`);

  if (pathWarnings.length > 0) {
    console.warn("\n⚠ Personal path findings:");
    for (const w of pathWarnings) console.warn(`  - ${w}`);
    if (!opts.allowHardcodedPaths) {
      console.warn("  (Fix these paths or re-run with --allow-hardcoded-paths before committing.)");
      process.exitCode = 2;
    }
  }
}

main();
