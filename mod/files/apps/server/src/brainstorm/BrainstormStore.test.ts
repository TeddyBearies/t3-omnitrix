import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as BrainstormStore from "./BrainstormStore.ts";

const board = (id: string, url = `https://magicpath.ai/${id}`) => ({
  id,
  kind: "magicpath" as const,
  title: id,
  url,
});
const chat = ThreadId.make("thread:chat");
const other = ThreadId.make("thread:other");

const project = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: "brainstorm-" }),
);

describe("BrainstormStore", () => {
  it.effect("reads nothing and creates nothing for an untouched project", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* project;
      assert.deepEqual(yield* BrainstormStore.read(root), {
        project: null,
        chats: [],
        projectThreadId: null,
        docs: [],
      });
      assert.deepEqual(yield* fs.readDirectory(root), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a chat canvas made before the project canvas", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* project;
      yield* BrainstormStore.saveCanvas(root, chat, { boards: [board("a")], activeBoardId: "a" });
      yield* BrainstormStore.saveCanvas(root, null, { boards: [board("p")], activeBoardId: "p" });
      yield* BrainstormStore.setProjectThread(root, other);
      yield* BrainstormStore.saveCanvas(root, null, { boards: [board("q")], activeBoardId: "q" });
      const snapshot = yield* BrainstormStore.read(root);
      assert.equal(snapshot.project?.boards[0]?.id, "q");
      assert.equal(snapshot.projectThreadId, other);
      assert.deepEqual(
        snapshot.chats.map((entry) => entry.threadId),
        [chat],
      );
      const ignore = path.join(root, ".omnitrix", "brainstorm", ".gitignore");
      assert.equal(yield* fs.readFileString(ignore), "*\n");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("drops links that are not web pages and removes an emptied chat canvas", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.saveCanvas(root, chat, {
        boards: [board("a"), board("bad", "file:///etc/passwd")],
        activeBoardId: "bad",
      });
      const saved = (yield* BrainstormStore.read(root)).chats[0]?.canvas;
      assert.deepEqual(
        saved?.boards.map((entry) => entry.id),
        ["a"],
      );
      assert.equal(saved?.activeBoardId, "a");
      yield* BrainstormStore.saveCanvas(root, chat, { boards: [], activeBoardId: "" });
      assert.deepEqual((yield* BrainstormStore.read(root)).chats, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("sets an unreadable file aside instead of overwriting it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* project;
      const file = path.join(root, ".omnitrix", "brainstorm", "project.json");
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, "{ not json");
      yield* BrainstormStore.saveCanvas(root, null, { boards: [board("p")], activeBoardId: "p" });
      assert.equal(yield* fs.readFileString(`${file}.invalid`), "{ not json");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not write through a linked .omnitrix folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* project;
      const elsewhere = yield* project;
      yield* fs.symlink(elsewhere, path.join(root, ".omnitrix"));
      const result = yield* Effect.result(
        BrainstormStore.saveCanvas(root, null, { boards: [board("p")], activeBoardId: "p" }),
      );
      assert.equal(result._tag, "Failure");
      assert.deepEqual(yield* fs.readDirectory(elsewhere), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it("tells a connected chat about its board and the project's", () => {
    const note = BrainstormStore.canvasNote(
      {
        project: { boards: [board("p")], activeBoardId: "p" },
        chats: [
          { threadId: chat, canvas: { boards: [board("a")], activeBoardId: "a", attached: true } },
          { threadId: other, canvas: { boards: [board("b")], activeBoardId: "b" } },
        ],
        projectThreadId: null,
      },
      chat,
    );
    assert.include(note, "https://magicpath.ai/a (on screen)");
    assert.include(note, "https://magicpath.ai/p");
    assert.notInclude(note, "https://magicpath.ai/b");
  });

  it("says nothing to a chat that is not connected, and lists chats to the project chat", () => {
    const snapshot = {
      project: null,
      chats: [{ threadId: chat, canvas: { boards: [board("a")], activeBoardId: "a" } }],
      projectThreadId: other,
    };
    assert.isNull(BrainstormStore.canvasNote(snapshot, chat));
    assert.include(BrainstormStore.canvasNote(snapshot, other), `thread ${chat}`);
  });

  const note = (id: string, text: string, extra = {}) => ({
    type: "put" as const,
    item: { id, type: "note" as const, x: 0, y: 0, w: 200, h: 100, text, ...extra },
  });

  it.effect("changes a board by operation and removes it once cleared", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.editDoc(root, chat, [
        { type: "name", name: "  Name <the> app\n" },
        note("one", "Students\nand teachers"),
        note("far", "Far away", { x: 1e9, w: 5 }),
        { type: "link", link: { id: "l1", from: "one", to: "far" } },
        { type: "link", link: { id: "l2", from: "one", to: "missing" } },
      ]);
      // Two writers adding at once both keep their note.
      yield* Effect.forEach(
        ["two", "three"],
        (id) => BrainstormStore.editDoc(root, chat, [note(id, id)]),
        { concurrency: "unbounded" },
      );
      yield* BrainstormStore.editDoc(root, chat, [
        { type: "patch", id: "one", x: 40, starred: true },
        { type: "remove", ids: ["gone-already", "far"] },
      ]);
      const saved = (yield* BrainstormStore.read(root)).docs?.[0];
      assert.equal(saved?.threadId, chat);
      assert.equal(saved?.doc.name, "Name the app");
      assert.deepEqual(saved?.doc.items.map((item) => item.id).toSorted(), ["one", "three", "two"]);
      const one = saved?.doc.items.find((item) => item.id === "one");
      assert.equal(one?.x, 40);
      assert.equal(one?.starred, true);
      assert.equal(one?.text, "Students\nand teachers");
      // The connection went with the note it joined.
      assert.deepEqual(saved?.doc.links, []);

      yield* BrainstormStore.editDoc(root, chat, [{ type: "clear" }]);
      assert.deepEqual((yield* BrainstormStore.read(root)).docs, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a picture in the project and reads it back", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const base64 = Buffer.from("not really a picture").toString("base64");
      const saved = yield* BrainstormStore.saveAsset(root, "image/png", base64, "img-abc");
      assert.deepEqual(saved, { asset: "img-abc.png", path: ".omnitrix/brainstorm/assets/img-abc.png" });
      const read = yield* BrainstormStore.readAsset(root, saved.asset);
      assert.equal(read.dataUrl, `data:image/png;base64,${base64}`);
      const escaped = yield* Effect.flip(BrainstormStore.readAsset(root, "../project.json"));
      assert.equal(escaped._tag, "BrainstormError");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tells a chat about its board until the user disconnects it", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.editDoc(root, chat, [
        { type: "name", name: "Name the app" },
        note("a", "Sparkline", { starred: true }),
      ]);
      const text = yield* BrainstormStore.turnNote(root, chat);
      assert.include(text ?? "", "Name the app");
      assert.include(text ?? "", "1 notes");
      assert.include(text ?? "", "- Sparkline");
      assert.include(text ?? "", "brainstorm_ideas");
      assert.isNull(yield* BrainstormStore.turnNote(root, other));
      yield* BrainstormStore.saveCanvas(root, chat, {
        boards: [],
        activeBoardId: "",
        attached: false,
      });
      assert.isNull(yield* BrainstormStore.turnNote(root, chat));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
