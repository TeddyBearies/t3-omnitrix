import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { TesterSavedTest } from "@t3tools/contracts";

const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "vendor",
  "target",
]);
const MAX_DEPTH = 7;
const MAX_ENTRIES = 6_000;
const MAX_TESTS = 200;

/** Lists the Playwright specs and Maestro flows already in the project. */
export function findSavedTests(cwd: string): TesterSavedTest[] {
  const tests: TesterSavedTest[] = [];
  let visited = 0;

  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (tests.length >= MAX_TESTS || (visited += 1) > MAX_ENTRIES) return;
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        const hidden = entry.name.startsWith(".") && entry.name !== ".maestro";
        if (!hidden && !SKIPPED_DIRS.has(entry.name) && depth < MAX_DEPTH) walk(full, depth + 1);
        continue;
      }
      const path = NodePath.relative(cwd, full).split(NodePath.sep).join("/");
      if (/\.(spec|test|e2e)\.[cm]?[jt]sx?$/i.test(entry.name) && isPlaywrightSpec(full, path)) {
        tests.push({ provider: "playwright", path, name: NodePath.basename(path) });
      } else if (
        /\.ya?ml$/i.test(entry.name) &&
        /(^|\/)\.?maestro\//.test(path) &&
        !/^config\./i.test(entry.name)
      ) {
        tests.push({ provider: "maestro-ad", path, name: NodePath.basename(path) });
      }
    }
  };

  walk(cwd, 0);
  return tests;
}

// Unit tests share these file names, so the folder or the import tells them apart.
function isPlaywrightSpec(file: string, path: string): boolean {
  if (/(^|\/)(e2e|playwright)\/.*\.spec\./i.test(path)) return true;
  try {
    return /["'](@playwright\/test|playwright\/test)["']/.test(
      NodeFS.readFileSync(file, "utf8").slice(0, 4_000),
    );
  } catch {
    return false;
  }
}
