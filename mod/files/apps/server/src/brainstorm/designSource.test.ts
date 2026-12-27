// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

import { checkDesigns } from "./checkBuild.ts";
import {
  assetUrls,
  extractDesignFiles,
  isPublicUrl,
  listDesigns,
  recordDesignRead,
  safeDesignPath,
} from "./designSource.ts";

const LOTTIE = "https://cdn.example.com/anim/wave.lottie";
const HERO = `export const Hero = () => <Player src="${LOTTIE}" />;\n`;
const ARM = "@keyframes wave {\n  from { rotate: 0deg; }\n  to { rotate: 20deg; }\n}\n";
const DATA = {
  componentId: "42",
  editableFiles: [
    { path: "src/components/generated/Hero.tsx", content: HERO },
    { path: "src/components/generated/arm.css", content: ARM },
    { path: "src/App.tsx", content: "// preview wrapper\n" },
  ],
};

let root = "";
beforeEach(async () => {
  root = await NodeFSP.realpath(await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "design-")));
});
afterEach(async () => {
  await NodeFSP.rm(root, { recursive: true, force: true });
});

const put = async (file: string, content: string | Uint8Array) => {
  const target = NodePath.join(root, file);
  await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
  await NodeFSP.writeFile(target, content);
};

const asset = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
const record = (data: unknown = DATA, fetched: Array<string> = []) =>
  recordDesignRead({
    workspaceRoot: root,
    threadId: "thread-1",
    key: "42",
    name: "Hero",
    revisionId: "7",
    data,
    readAt: "2026-01-01T00:00:00Z",
    fetchImpl: (async (url: string) => {
      fetched.push(url);
      return new Response(asset);
    }) as typeof fetch,
  });

const states = async (workRoot = root) =>
  Object.fromEntries(
    (
      await checkDesigns({ workspaceRoot: root, workRoot, threadId: "thread-1", folder: null })
    ).files.map((file) => [NodePath.posix.basename(file.path), [file.state, file.declared]]),
  );

describe("design files", () => {
  // The shape MagicPath's own command-line tool reads: pictures arrive as base64.
  it("keeps a picture as the bytes it is, and finds that same picture in the app", async () => {
    const picture = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 32, 9]);
    const manifest = await record({
      component: { id: "42", name: "Hero", selectedRevisionId: "7" },
      editableFiles: [
        {
          path: "assets/face.png",
          content: Buffer.from(picture).toString("base64"),
          encoding: "base64",
          mimeType: "image/png",
        },
      ],
    });
    assert.equal(manifest?.files[0]?.bytes, picture.byteLength);
    assert.deepEqual(
      new Uint8Array(
        await NodeFSP.readFile(
          NodePath.join(root, ".omnitrix/brainstorm/source/42/files/assets/face.png"),
        ),
      ),
      picture,
    );

    await put("public/face.png", picture);
    await put("src/main.tsx", 'export const face = "/face.png";\n');
    assert.deepEqual(await states(), { "face.png": ["same", false] });
    // One byte of space is a different picture, not the same one spaced differently.
    await put("public/face.png", picture.slice(0, -1));
    assert.deepEqual(await states(), { "face.png": ["changed", false] });
  });

  it("keeps paths inside the folder and links to public addresses only", () => {
    assert.equal(safeDesignPath("./src/a.tsx"), "src/a.tsx");
    for (const bad of ["../a", "a/../../b", "/etc/passwd", "C:\\x", "a//b", ""]) {
      assert.isNull(safeDesignPath(bad), bad);
    }
    assert.isTrue(isPublicUrl(LOTTIE));
    for (const bad of [
      "http://cdn.example.com/a.png",
      "https://127.0.0.1/a.png",
      "https://[::1]/a.png",
      "https://localhost/a.png",
      "https://printer.local/a.png",
      "file:///etc/passwd",
    ]) {
      assert.isFalse(isPublicUrl(bad), bad);
    }
  });

  it("finds files however they are listed, contents before fingerprints", () => {
    const sha = "a".repeat(64);
    const found = extractDesignFiles({
      manifest: [{ path: "a.tsx", sha256: sha, bytes: 9 }],
      baseline: { files: [{ filePath: "a.tsx", content: "real" }] },
      listed: [{ path: "big.json", sha256: sha, bytes: 5_000 }],
      outside: [{ path: "../x", content: "no" }],
    });
    assert.deepEqual(
      found.map((file) => [file.path, file.content, file.bytes]),
      [
        ["a.tsx", "real", 4],
        ["big.json", null, 5_000],
      ],
    );
    assert.deepEqual(assetUrls(extractDesignFiles(DATA)), [LOTTIE]);
  });

  it("saves the exact files and the animation they load, kept out of git", async () => {
    const fetched: Array<string> = [];
    const manifest = await record(DATA, fetched);
    assert.deepEqual(fetched, [LOTTIE]);
    const folder = ".omnitrix/brainstorm/source/42/files";
    assert.equal(
      await NodeFSP.readFile(
        NodePath.join(root, folder, "src/components/generated/Hero.tsx"),
        "utf8",
      ),
      HERO,
    );
    const saved = manifest!.files.find((file) => file.url === LOTTIE)!;
    assert.isTrue(saved.saved);
    assert.deepEqual(
      new Uint8Array(await NodeFSP.readFile(NodePath.join(root, folder, saved.path))),
      asset,
    );
    assert.equal(
      await NodeFSP.readFile(NodePath.join(root, ".omnitrix/brainstorm/.gitignore"), "utf8"),
      "*\n",
    );
    assert.equal((await listDesigns(root)).length, 1);
  });

  it("will not write through a linked .omnitrix folder", async () => {
    const elsewhere = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "elsewhere-"));
    await NodeFSP.symlink(elsewhere, NodePath.join(root, ".omnitrix"));
    let refused = "";
    await record().catch((error: Error) => (refused = error.message));
    assert.include(refused, "is a link");
    assert.deepEqual(
      (await NodeFSP.readdir(elsewhere, { recursive: true })).filter((name) =>
        String(name).endsWith(".tsx"),
      ),
      [],
    );
    await NodeFSP.rm(elsewhere, { recursive: true, force: true });
  });

  it("tells copied, reformatted, changed, missing and linked apart", async () => {
    await record();
    // Nothing built yet. The preview wrapper is not expected in the app.
    assert.deepEqual(await states(), {
      "Hero.tsx": ["missing", false],
      "arm.css": ["missing", false],
      [NodePath.posix.basename((await listDesigns(root))[0]!.files.at(-1)!.path)]: [
        "missing",
        false,
      ],
    });

    await put("app/ui/Hero.tsx", HERO);
    await put("app/ui/arm.css", ARM.replace(/\n {2}/g, "\n    "));
    await put("app/main.tsx", 'import "./ui/arm.css";\nimport { Hero } from "./ui/Hero";\n');
    let found = await states();
    assert.deepEqual(found["Hero.tsx"], ["same", false]);
    assert.deepEqual(found["arm.css"], ["formatted", false]);
    // The animation is still loaded from the web, which counts as there.
    assert.include(Object.values(found).map(String), "linked,false");

    // Retyped with one number off: the animation that was designed is not what got built.
    await put("app/ui/arm.css", ARM.replace("20deg", "25deg"));
    assert.deepEqual((await states())["arm.css"], ["changed", false]);

    await put(
      "design-handoff/hero/HANDOFF.md",
      "# Hand-off\n\n## Changed design files\n\n- arm.css: the arm swings further on purpose\n\n## Next\n\nHero.tsx\n",
    );
    found = await states();
    assert.deepEqual(found["arm.css"], ["changed", true]);
    assert.deepEqual(found["Hero.tsx"], ["same", false]);
  });

  it("expects an animation written in the preview's stylesheet to reach the app", async () => {
    const spin = "@keyframes spin {\n  to {\n    rotate: 360deg;\n  }\n}\n";
    await record({
      editableFiles: [{ path: "src/index.css", content: `@import "tailwindcss";\n${spin}` }],
    });
    const check = async () =>
      (
        await checkDesigns({
          workspaceRoot: root,
          workRoot: root,
          threadId: "thread-1",
          folder: null,
        })
      ).files.map((file) => [file.path, file.state]);
    const name = "src/index.css @keyframes spin";
    assert.deepEqual(await check(), [[name, "missing"]]);
    await put("app/styles.css", `body {}\n${spin.replace("360deg", "180deg")}`);
    assert.deepEqual(await check(), [[name, "changed"]]);
    await put("app/styles.css", `body {}\n@keyframes spin { to { rotate: 360deg; } }`);
    // Written, but no page loads that stylesheet yet.
    assert.deepEqual(await check(), [[name, "unused"]]);
    await put("app/main.ts", 'import "./styles.css";\n');
    assert.deepEqual(await check(), [[name, "same"]]);
  });

  it("does not count copies in the hand-off, dependencies or build output", async () => {
    await record();
    for (const folder of ["node_modules/x", "design-handoff/hero", "dist", ".omnitrix/copy"]) {
      await put(`${folder}/Hero.tsx`, HERO);
    }
    assert.deepEqual((await states())["Hero.tsx"], ["missing", false]);
  });

  it("checks what a chat built in its own worktree", async () => {
    await record();
    const worktree = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "worktree-"));
    await NodeFSP.writeFile(NodePath.join(worktree, "Hero.tsx"), HERO);
    await NodeFSP.writeFile(NodePath.join(worktree, "main.tsx"), 'import "./Hero";\n');
    assert.deepEqual((await states(worktree))["Hero.tsx"], ["same", false]);
    await NodeFSP.rm(worktree, { recursive: true, force: true });
  });
});
