// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import { scanArtifactFiles } from "./scanArtifactFiles.ts";

async function folderWith(files: Record<string, number>) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "artifacts-"));
  for (const [path, seconds] of Object.entries(files)) {
    const full = NodePath.join(root, path);
    await NodeFSP.mkdir(NodePath.dirname(full), { recursive: true });
    await NodeFSP.writeFile(full, "x");
    await NodeFSP.utimes(full, seconds, seconds);
  }
  return root;
}

describe("scanArtifactFiles", () => {
  it("lists artifacts newest first and skips code, dependencies and hidden folders", async () => {
    const root = await folderWith({
      "old.pdf": 100,
      "outputs/new.png": 300,
      "notes.md": 200,
      "src/index.ts": 400,
      "node_modules/pkg/readme.md": 500,
      ".cache/shot.png": 600,
    });
    const result = await scanArtifactFiles(root);
    assert.deepStrictEqual(
      result.files.map((file) => file.path),
      ["outputs/new.png", "notes.md", "old.pdf"],
    );
    assert.strictEqual(result.truncated, false);
  });

  it("finds every file past the old 200 cap", async () => {
    const root = await folderWith(
      Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`docs/${i}.md`, i + 1])),
    );
    assert.strictEqual((await scanArtifactFiles(root)).files.length, 250);
  });

  it("stays inside the folder it was given", async () => {
    const root = await folderWith({ "one/mine.pdf": 100, "two/theirs.pdf": 100 });
    const result = await scanArtifactFiles(NodePath.join(root, "one"));
    assert.deepStrictEqual(
      result.files.map((file) => file.path),
      ["mine.pdf"],
    );
  });
});
