// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { BrainstormError, ThreadId } from "@t3tools/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as BrainstormStore from "./BrainstormStore.ts";
import { listScreens, saveBuild, setBuildColours } from "./buildRecord.ts";
import { checkDesigns, designsOfBuild, hasNewColours } from "./checkBuild.ts";
import { fingerprint } from "./designCompare.ts";
import { recordDesignRead } from "./designSource.ts";

const FOLDER = "design-handoff/sign-in-1a2b3c4d";
const CARD =
  "import './card.css';\nexport const Card = () => <div className='bg-primary card'>Sign in</div>;\n";
const CARD_CSS = ".card {\n  padding: 1rem;\n}\n";
const THEME =
  "@theme inline {\n  --color-primary: var(--primary);\n}\n:root {\n  --primary: #ff6600;\n  --unused: #123456;\n}\n";
const SCREENS: Readonly<Record<string, ReadonlyArray<{ path: string; content: string }>>> = {
  "11": [
    { path: "src/components/generated/Card.tsx", content: CARD },
    { path: "src/components/generated/card.css", content: CARD_CSS },
    { path: "src/index.css", content: THEME },
    { path: "src/App.tsx", content: "// preview wrapper\n" },
  ],
  "22": [{ path: "src/components/generated/Home.tsx", content: "export const Home = 1;\n" }],
  "44": [{ path: "src/App.tsx", content: "export default () => <p>All of it</p>;\n" }],
};

/** A MagicPath that answers from the screens above and notes what it was asked. */
const magicpath = (asked: Array<string>) =>
  Option.some({
    callTool: (_server: string, name: string, args: Record<string, unknown>) => {
      asked.push(`${name} ${String(args.componentId ?? args.projectId)}`);
      if (name === "list_components") {
        return Effect.succeed({
          components: [
            { id: "11", name: "Card" },
            { id: "22", generatedName: "quiet-home" },
          ],
        });
      }
      const files = SCREENS[String(args.componentId)];
      return files === undefined
        ? Effect.fail(new BrainstormError({ message: "Component not found" }))
        : Effect.succeed({ revisionId: "9", editableFiles: files });
    },
  } as never);

const project = Effect.gen(function* () {
  const root = yield* Effect.acquireRelease(
    Effect.promise(async () =>
      NodeFSP.realpath(await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "build-"))),
    ),
    (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
  );
  yield* BrainstormStore.updateDesign(root, (design) => ({
    ...design,
    magicpath: { projectId: "4242", name: "app", connectedAt: "2026-01-01T00:00:00Z" },
  }));
  return root;
});

const put = (root: string, files: Readonly<Record<string, string>>) =>
  Effect.promise(async () => {
    for (const [path, content] of Object.entries(files)) {
      const target = NodePath.join(root, path);
      await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
      await NodeFSP.writeFile(target, content);
    }
  });

const save = (root: string, ids: ReadonlyArray<string>, asked: Array<string> = []) =>
  saveBuild(root, magicpath(asked), {
    threadId: ThreadId.make("chat-b"),
    folder: FOLDER,
    screens: ids.map((componentId) => ({ componentId, name: `Screen ${componentId}` })),
  });

const check = (root: string, folder: string | null = FOLDER, threadId = "chat-b") =>
  Effect.promise(() => checkDesigns({ workspaceRoot: root, workRoot: root, threadId, folder }));

/** `name:state` for every line, sorted, with `*` after a change the hand-off lists. */
const lines = (root: string) =>
  check(root).pipe(
    Effect.map((result) =>
      result.files
        .map((file) => `${file.path.split("/").at(-1)}:${file.state}${file.declared ? "*" : ""}`)
        .toSorted(),
    ),
  );

/** The whole screen, copied exactly and used. */
const BUILT = {
  "src/design/Card.tsx": CARD,
  "src/design/card.css": CARD_CSS,
  "src/theme.css": ".sign-in { --primary: #FF6600; }\n",
  "src/main.tsx": "import './theme.css';\nimport { Card } from './design/Card';\n",
};
const ALL_SAME = ["Card.tsx:same", "card.css:same", "index.css --primary:same"];

describe("the saved list of what was handed off", () => {
  it.effect("fetches each chosen screen itself and keeps exactly what was sent", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const asked: Array<string> = [];
      const build = yield* save(root, ["11", "22"], asked);
      assert.deepEqual(asked, ["get_component_code_context 11", "get_component_code_context 22"]);
      assert.deepEqual(
        build?.designs.map((design) => [design.name, design.revisionId]),
        [
          ["Screen 11", "9"],
          ["Screen 22", "9"],
        ],
      );
      const saved = yield* Effect.promise(() =>
        NodeFSP.readFile(
          NodePath.join(
            root,
            ".omnitrix/brainstorm/builds/sign-in-1a2b3c4d/11/files/src/components/generated/Card.tsx",
          ),
          "utf8",
        ),
      );
      assert.equal(saved, CARD);
      // A screen that never reaches the app is missing, whatever the AI opened.
      yield* put(root, BUILT);
      assert.deepEqual(yield* lines(root), [...ALL_SAME, "Home.tsx:missing"].toSorted());
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps nothing when one screen cannot be read", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const failed = yield* save(root, ["11", "33"]).pipe(Effect.flip);
      assert.include(failed.message, "Saved 1 of 2 screens, so nothing was started.");
      assert.include(failed.message, "Component not found");
      assert.equal((yield* check(root)).basis, "none");
      const builds = yield* Effect.promise(() =>
        NodeFSP.readdir(NodePath.join(root, ".omnitrix/brainstorm/builds")),
      );
      assert.deepEqual(builds, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("forgets an earlier list when a hand-off goes without one", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["11"]);
      assert.equal((yield* check(root, null)).basis, "handoff");
      assert.isNull(yield* save(root, []));
      assert.equal((yield* check(root)).basis, "none");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("lists the screens and marks the ones this chat made", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.updateDesign(root, (design) => ({
        ...design,
        map: {
          auto: true,
          pages: [
            { threadId: ThreadId.make("chat-b"), made: ["22"], framed: [], frameShapeId: null },
          ],
          drawn: [],
          shown: "",
        },
      }));
      const asked: Array<string> = [];
      const listed = yield* listScreens(root, magicpath(asked), ThreadId.make("chat-b"));
      assert.deepEqual(asked, ["list_components 4242"]);
      assert.deepEqual(listed, {
        calls: 1,
        screens: [
          { componentId: "11", name: "Card", mine: false },
          { componentId: "22", name: "quiet-home", mine: true },
        ],
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("the build check", () => {
  it.effect("never passes a chat on the strength of another chat's designs", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* Effect.promise(() =>
        recordDesignRead({
          workspaceRoot: root,
          threadId: "chat-a",
          key: "1",
          name: "Earlier",
          revisionId: null,
          data: { editableFiles: [{ path: "src/Old.tsx", content: "export const Old = 1;\n" }] },
          readAt: "2026-01-01T00:00:00Z",
        }),
      );
      yield* put(root, {
        "src/Old.tsx": "export const Old = 1;\n",
        "src/main.tsx": "import './Old';\n",
      });
      const result = yield* check(root, null);
      assert.deepEqual([result.basis, result.files], ["none", []]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not count files that nothing loads", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["11"]);
      yield* put(root, { ...BUILT, "src/main.tsx": "import './theme.css';\n" });
      // The stylesheet is only loaded by the card, which nothing loads.
      assert.deepEqual(yield* lines(root), [
        "Card.tsx:unused",
        "card.css:unused",
        "index.css --primary:same",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("checks the colours the design uses, unless the app's were chosen", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["11"]);
      yield* put(root, { ...BUILT, "src/theme.css": ".sign-in { --primary: #0000ff; }\n" });
      assert.deepEqual(yield* lines(root), [
        "Card.tsx:same",
        "card.css:same",
        "index.css --primary:changed",
      ]);
      yield* setBuildColours(root, FOLDER, "app");
      const result = yield* check(root);
      assert.equal(result.colours, "app");
      assert.deepEqual(yield* lines(root), ["Card.tsx:same", "card.css:same"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("passes what a formatter did, and still sees a changed word", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["11"]);
      const formatted = CARD.replaceAll("'", '"')
        .replace("<div", "(\n  <div")
        .replace("</div>;", "</div>\n);");
      yield* put(root, { ...BUILT, "src/design/Card.tsx": formatted });
      assert.include(yield* lines(root), "Card.tsx:formatted");
      yield* put(root, { "src/design/Card.tsx": formatted.replace("Sign in", "Signin") });
      assert.include(yield* lines(root), "Card.tsx:changed");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("marks a change only when this hand-off lists that very file", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["11"]);
      yield* put(root, {
        ...BUILT,
        "src/design/Card.tsx": CARD.replace("Sign in", "Log in"),
        "design-handoff/other/HANDOFF.md": "## Changed design files\n- Card.tsx: theirs\n",
        [`${FOLDER}/HANDOFF.md`]: "## Changed design files\n- IconCard.tsx: not this one\n",
      });
      assert.include(yield* lines(root), "Card.tsx:changed");
      yield* put(root, {
        [`${FOLDER}/HANDOFF.md`]: "## Changed design files\n- src/design/Card.tsx: wording\n",
      });
      assert.include(yield* lines(root), "Card.tsx:changed*");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("counts a pages folder as loaded only where the framework routes by folder", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["22"]);
      yield* put(root, { "src/pages/Home.tsx": "export const Home = 1;\n" });
      assert.deepEqual(yield* lines(root), ["Home.tsx:unused"]);
      yield* put(root, { "package.json": '{ "dependencies": { "next": "16.0.0" } }\n' });
      assert.deepEqual(yield* lines(root), ["Home.tsx:same"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("still looks for a screen written entirely in the preview file", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["44"]);
      assert.deepEqual(yield* lines(root), ["App.tsx:missing"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("says when a saved screen has since changed", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* save(root, ["22"]);
      assert.deepEqual((yield* check(root)).outdated, []);
      yield* Effect.promise(() =>
        recordDesignRead({
          workspaceRoot: root,
          threadId: "chat-b",
          key: "22",
          name: "Home",
          revisionId: "10",
          data: {
            editableFiles: [
              { path: "src/components/generated/Home.tsx", content: "export const Home = 2;\n" },
            ],
          },
          readAt: "2999-01-01T00:00:00Z",
        }),
      );
      assert.deepEqual((yield* check(root)).outdated, ["Screen 22"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("knows whether the app already has the design's colours", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const build = yield* save(root, ["11"]);
      const ask = Effect.promise(() =>
        hasNewColours({ workspaceRoot: root, workRoot: root, designs: designsOfBuild(build!) }),
      );
      yield* put(root, { "src/app.css": ":root { --primary: #333333; }\n" });
      assert.isTrue(yield* ask);
      yield* put(root, { "src/app.css": ":root { --primary: #ff6600; }\n" });
      assert.isFalse(yield* ask);
      // Tailwind lets an app name the same colour in its theme instead.
      yield* put(root, { "src/app.css": "@theme { --color-primary: #ff6600; }\n" });
      assert.isFalse(yield* ask);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("fingerprint", () => {
  it("ignores what a formatter changes and nothing a person would see", () => {
    const written = "const a = x => ['b', 'c',]\nif (a) { go('Sign in') }\n";
    const tidied = 'const a = (x) => ["b", "c"];\nif (a) {\n  go("Sign in");\n}\n';
    assert.equal(fingerprint(written), fingerprint(tidied));
    for (const [from, to] of [
      ["Sign in", "Signin"],
      ["'b'", "'B'"],
      ["go(", "stop("],
      ["['b', 'c',]", "['c', 'b']"],
    ] as const) {
      assert.notEqual(fingerprint(written), fingerprint(written.replace(from, to)), to);
    }
    assert.notEqual(fingerprint("x = (a + b) * c"), fingerprint("x = a + b * c"));
  });
});
