#!/usr/bin/env node
/**
 * Shows ONLY your new feature changes inside `.work/t3code` relative to the `omnitrix-base`
 * baseline commit (ignoring the 358 pre-existing Omnitrix baseline files).
 *
 * Usage:
 *   pnpm mod:diff           # compact status + --stat summary
 *   pnpm mod:diff -- --full # full unified diff of your new feature changes
 */
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const WORK_T3 = path.join(ROOT, ".work", "t3code");

if (!fs.existsSync(path.join(WORK_T3, ".git"))) {
  console.error("Hydrated workspace not found at .work/t3code. Run `pnpm mod:hydrate` first.");
  process.exit(1);
}

const args = process.argv.slice(2);
const full = args.includes("--full");
const baseRef =
  childProcess.spawnSync("git", ["rev-parse", "-q", "--verify", "refs/tags/omnitrix-base"], {
    cwd: WORK_T3,
  }).status === 0
    ? "omnitrix-base"
    : "HEAD";

console.log(`=== Feature changes in .work/t3code (relative to ${baseRef}) ===`);
childProcess.spawnSync("git", ["status", "-sb"], { cwd: WORK_T3, stdio: "inherit" });
const diffArgs = full ? ["diff", baseRef] : ["diff", "--stat", baseRef];
const res = childProcess.spawnSync("git", diffArgs, { cwd: WORK_T3, stdio: "inherit" });
process.exit(res.status ?? 0);
