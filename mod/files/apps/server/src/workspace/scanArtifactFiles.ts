// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isArtifactFilePath } from "@t3tools/shared/artifactFiles";

/** Dependency and build folders: large, and nothing in them was made for the person. */
const SKIPPED_FOLDERS = new Set(
  "node_modules dist build target vendor coverage venv __pycache__ Pods DerivedData".split(" "),
);

/**
 * Walks `root` for artifact files, ignored ones included, newest first. Folders are
 * visited level by level so a capped scan keeps the shallow files. Links are not followed.
 */
export async function scanArtifactFiles(
  root: string,
  limits = { visited: 50_000, results: 2_000 },
) {
  const found: string[] = [];
  const folders = [""];
  let visited = 0;
  let truncated = false;
  for (let index = 0; index < folders.length && !truncated; index++) {
    const folder = folders[index]!;
    const entries = await NodeFSP.readdir(NodePath.join(root, folder), {
      withFileTypes: true,
    }).catch((error: unknown) => {
      // A folder that vanished or refuses reads is skipped; an unreadable root is an error.
      if (folder === "") throw error;
      return [];
    });
    for (const entry of entries) {
      if (++visited > limits.visited) {
        truncated = true;
        break;
      }
      const relativePath = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !SKIPPED_FOLDERS.has(entry.name)) {
          folders.push(relativePath);
        }
      } else if (entry.isFile() && isArtifactFilePath(relativePath)) {
        found.push(relativePath);
      }
    }
  }

  const files: { path: string; byteLength: number; modifiedAt: number }[] = [];
  for (let start = 0; start < found.length; start += 64) {
    const batch = await Promise.all(
      found.slice(start, start + 64).map(async (path) => {
        const stat = await NodeFSP.lstat(NodePath.join(root, path)).catch(() => null);
        return stat ? { path, byteLength: stat.size, modifiedAt: Math.round(stat.mtimeMs) } : null;
      }),
    );
    files.push(...batch.filter((file) => file !== null));
  }
  files.sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path));
  return {
    files: files.slice(0, limits.results),
    truncated: truncated || files.length > limits.results,
  };
}
