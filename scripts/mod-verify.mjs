#!/usr/bin/env node
/**
 * Verifies the unified `t3-omnitrix` repository:
 * 1. No upstream T3 Code source files are tracked in git outside `mod/files/` + `mod/patches/`.
 * 2. Every patch & added file matches `mod/patches/manifest.json` SHA-256 checksums.
 * 3. No personal `/Users/<name>` paths leak into `mod/files/` or `mod/patches/`.
 * 4. Every feature in `OMNITRIX_FEATURE_SPECS` is covered by `mod/files/` or `mod/patches/`
 *    (and markers match in `mod/files/` where applicable).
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

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function walkFiles(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

async function main() {
  const errors = [];

  if (!fs.existsSync(UPSTREAM_FILE)) errors.push("Missing mod/upstream.json");
  if (!fs.existsSync(MANIFEST_FILE)) errors.push("Missing mod/patches/manifest.json");
  if (errors.length > 0) fail(errors);

  const upstream = JSON.parse(fs.readFileSync(UPSTREAM_FILE, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"));

  if (manifest.baseCommit !== upstream.baseCommit) {
    errors.push(`manifest baseCommit (${manifest.baseCommit}) != upstream.json (${upstream.baseCommit})`);
  }
  if (manifest.t3Version !== upstream.t3Version) {
    errors.push(`manifest t3Version (${manifest.t3Version}) != upstream.json (${upstream.t3Version})`);
  }

  // 1. Verify zero upstream T3 Code source directories exist at top-level of this repo
  const forbiddenTopDirs = [
    "apps/web",
    "apps/server",
    "apps/desktop",
    "apps/mobile",
    "apps/marketing",
    "packages/contracts",
    "packages/client-runtime",
    "packages/shared",
    ".work",
  ];
  const tracked = childProcess
    .spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean);
  for (const file of tracked) {
    for (const forbidden of forbiddenTopDirs) {
      if (file === forbidden || file.startsWith(`${forbidden}/`)) {
        errors.push(`Upstream T3 Code path tracked in git: ${file}`);
      }
    }
  }

  // 2. Verify mod/files/ matches manifest exactly (no drift, no orphan files)
  const actualFiles = walkFiles(FILES_DIR);
  const manifestFileMap = new Map(manifest.addedFiles.map((e) => [e.path, e]));
  for (const rel of actualFiles) {
    const entry = manifestFileMap.get(rel);
    if (!entry) {
      errors.push(`Unindexed file in mod/files/: ${rel} (run pnpm mod:sync)`);
      continue;
    }
    const full = path.join(FILES_DIR, rel);
    const actualSha = sha256File(full);
    if (actualSha !== entry.sha256) {
      errors.push(`SHA-256 mismatch for mod/files/${rel}`);
    }
    if (!rel.includes(".test.") && !rel.includes("testFixtures")) {
      const content = fs.readFileSync(full, "utf8");
      const m = content.match(/\/Users\/[a-zA-Z0-9._-]+\/(?!example\b)/);
      if (m) errors.push(`Personal path "${m[0]}" found in mod/files/${rel}`);
    }
  }
  for (const rel of manifestFileMap.keys()) {
    if (!fs.existsSync(path.join(FILES_DIR, rel))) {
      errors.push(`Manifest lists missing file: mod/files/${rel}`);
    }
  }

  // 3. Verify mod/patches/*.patch checksums and scan for personal paths in added lines
  const modifiedSet = new Set();
  for (const patch of manifest.patches) {
    const full = path.join(PATCHES_DIR, patch.file);
    if (!fs.existsSync(full)) {
      errors.push(`Missing patch file: mod/patches/${patch.file}`);
      continue;
    }
    const actualSha = sha256File(full);
    if (actualSha !== patch.sha256) {
      errors.push(`SHA-256 mismatch for mod/patches/${patch.file}`);
    }
    for (const f of patch.files) modifiedSet.add(f);
    const text = fs.readFileSync(full, "utf8");
    let currentPatchFile = "";
    for (const line of text.split("\n")) {
      if (line.startsWith("+++ b/")) {
        currentPatchFile = line.slice("+++ b/".length);
        continue;
      }
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      if (
        currentPatchFile.includes(".test.") ||
        currentPatchFile.includes("testFixtures") ||
        currentPatchFile.includes(".e2e.")
      ) {
        continue;
      }
      if (line.includes("/Users/example") || line.includes("/Users/alice")) continue;
      const m = line.match(/\/Users\/[a-zA-Z0-9._-]+\//);
      if (m) {
        errors.push(`Personal path "${m[0]}" added in mod/patches/${patch.file} (${currentPatchFile})`);
        break;
      }
    }
  }

  // 4. Cross-check OMNITRIX_FEATURE_SPECS against mod/files + mod/patches
  const repackagerDist = path.join(ROOT, "packages", "repackager", "dist", "index.js");
  if (fs.existsSync(repackagerDist)) {
    const { OMNITRIX_FEATURE_SPECS } = await import(url.pathToFileURL(repackagerDist).href);
    for (const spec of OMNITRIX_FEATURE_SPECS) {
      for (const rel of spec.files) {
        const inAdded = manifestFileMap.has(rel);
        const inModified = modifiedSet.has(rel);
        if (!inAdded && !inModified) {
          errors.push(`Feature "${spec.id}" references "${rel}" which is in neither mod/files/ nor mod/patches/`);
        }
      }
      if (spec.marker && manifestFileMap.has(spec.marker.file)) {
        const content = fs.readFileSync(path.join(FILES_DIR, spec.marker.file), "utf8");
        if (!content.includes(spec.marker.pattern)) {
          errors.push(
            `Feature "${spec.id}" marker "${spec.marker.pattern}" missing from mod/files/${spec.marker.file}`,
          );
        }
      }
    }
  } else {
    console.warn("Note: packages/repackager/dist/index.js not built yet; skipping feature spec check.");
  }

  if (errors.length > 0) fail(errors);

  console.log(
    `✓ Mod layer verified: ${manifest.addedFileCount} added files, ${manifest.modifiedFileCount} patched upstream files across ${manifest.patches.length} patches, 0 upstream T3 source files tracked.`,
  );
}

function fail(errors) {
  console.error("✗ Mod layer verification failed:");
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
