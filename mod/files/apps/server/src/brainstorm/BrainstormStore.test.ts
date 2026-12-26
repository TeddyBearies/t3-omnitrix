import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import { EMPTY_BRIEF } from "@t3tools/shared/brainstormBoard";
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
const canvasNoteOf = (snapshot: Parameters<typeof BrainstormStore.canvasNote>[0], id: ThreadId) =>
  BrainstormStore.canvasNote(snapshot, id) ?? "";

describe("BrainstormStore", () => {
  it.effect("reads nothing and creates nothing for an untouched project", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* project;
      assert.deepEqual(yield* BrainstormStore.read(root), {
        project: null,
        chats: [],
        projectThreadId: null,
        design: { magicpath: null, quota: null, brief: EMPTY_BRIEF, canvases: [] },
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

  const oldBoardFile = `boards/chats/${encodeURIComponent(chat)}.json`;
  const writeOldBoard = (root: string, doc: unknown) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const target = path.join(root, ".omnitrix", "brainstorm", oldBoardFile);
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* fs.writeFileString(target, JSON.stringify({ version: 1, threadId: chat, doc }));
    });
  const item = (id: string, type: string, text: string, extra = {}) => ({
    id,
    type,
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    text,
    ...extra,
  });

  it.effect("turns an earlier Notes board into a brief without touching its files", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* project;
      yield* BrainstormStore.saveCanvas(root, chat, {
        boards: [board("a", "https://www.magicpath.ai/projects/123456789")],
        activeBoardId: "a",
        attached: true,
        title: "Name the app",
      });
      yield* writeOldBoard(root, {
        name: "Name the app",
        items: [
          item("one", "note", "Students\nand teachers"),
          item("two", "note", "Sparkline", { starred: true }),
          item("pic", "image", "", { path: ".omnitrix/brainstorm/assets/a.png" }),
        ],
        links: [],
      });
      const { design } = yield* BrainstormStore.read(root);
      assert.deepEqual(design.magicpath?.projectId, "123456789");
      const [work] = design.canvases;
      assert.deepEqual([work?.id, work?.title, work?.chats], [chat, "Name the app", [chat]]);
      assert.equal(work?.brief.must, "- Sparkline");
      assert.include(work?.brief.notes ?? "", "Students");
      assert.deepEqual(work?.brief.files, [".omnitrix/brainstorm/assets/a.png"]);
      // Reading is not writing: an older build still finds everything where it left it.
      assert.isFalse(yield* fs.exists(path.join(root, ".omnitrix", "brainstorm", "design.json")));
      yield* BrainstormStore.saveBrief(root, chat, "Ignored", { what: "A paywall" });
      const saved = (yield* BrainstormStore.read(root)).design.canvases[0];
      assert.deepEqual(
        [saved?.title, saved?.brief.what, saved?.brief.must],
        ["Name the app", "A paywall", "- Sparkline"],
      );
      assert.isTrue(yield* fs.exists(path.join(root, ".omnitrix", "brainstorm", oldBoardFile)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps both of two additions to a brief made at once", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.saveBrief(root, chat, "Billing", { what: "  A paywall\n" });
      yield* Effect.forEach(
        ["one.png", "two.png", "one.png"],
        (file) => BrainstormStore.saveBrief(root, chat, "Billing", { addFiles: [file] }),
        { concurrency: "unbounded" },
      );
      yield* BrainstormStore.saveBrief(root, chat, "Billing", { addNote: "From a clip" });
      yield* BrainstormStore.saveBrief(root, chat, "Billing", { addNote: "From a file" });
      yield* BrainstormStore.saveBrief(root, null, "Billing", { avoid: "Dark patterns" });
      const { design } = yield* BrainstormStore.read(root);
      const [work] = design.canvases;
      assert.equal(work?.brief.what, "A paywall");
      assert.deepEqual(work?.brief.files.toSorted(), ["one.png", "two.png"]);
      assert.equal(work?.brief.notes, "From a clip\n\nFrom a file");
      assert.equal(design.brief.avoid, "Dark patterns");
      assert.equal(design.canvases.length, 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a picture inside the project", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const base64 = Buffer.from("not really a picture").toString("base64");
      const saved = yield* BrainstormStore.saveAsset(root, "image/png", base64, "img-abc");
      assert.deepEqual(saved, {
        asset: "img-abc.png",
        path: ".omnitrix/brainstorm/assets/img-abc.png",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a comment thread on a connection, which only the user finishes", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.setProjectThread(root, other);
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: true, how: "adds sign-in before Home" },
        "you",
      );
      const commentId = yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "say", commentId: null, text: "Does this replace Home?" },
        "you",
      );
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "say", commentId: commentId!, text: "No, it goes before it." },
        "ai",
      );

      const asked = canvasNoteOf(yield* BrainstormStore.read(root), chat);
      assert.include(asked, "Connects to the project board: adds sign-in before Home");
      assert.include(
        asked,
        `[${commentId}] user: Does this replace Home? / you: No, it goes before it.`,
      );
      // The project's chat hears how every board connects.
      assert.include(
        canvasNoteOf(yield* BrainstormStore.read(root), other),
        "How chats connect to this project",
      );

      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "done", commentId: commentId!, done: true },
        "you",
      );
      const finished = (yield* BrainstormStore.read(root)).design.connections![0]!;
      assert.isTrue(finished.comments[0]!.done);
      assert.notInclude(canvasNoteOf(yield* BrainstormStore.read(root), chat), "Does this replace");
      // The AI answering does not reopen it; the user writing again does.
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "say", commentId: commentId!, text: "Glad to help." },
        "ai",
      );
      assert.isTrue((yield* BrainstormStore.read(root)).design.connections![0]!.comments[0]!.done);
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "say", commentId: commentId!, text: "One more thing" },
        "you",
      );
      assert.isFalse((yield* BrainstormStore.read(root)).design.connections![0]!.comments[0]!.done);

      const missing = yield* Effect.flip(
        BrainstormStore.saveConnection(
          root,
          chat,
          { type: "say", commentId: "nope", text: "hello" },
          "you",
        ),
      );
      assert.include(missing.message, "comment");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves the project's brief out of a chat that was unconnected", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.saveBrief(root, null, "", { what: "A habit tracker" });
      yield* BrainstormStore.saveBrief(root, chat, "Sign-in", { what: "A sign-in screen" });
      assert.include(canvasNoteOf(yield* BrainstormStore.read(root), chat), "A habit tracker");
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: false, how: "" },
        "you",
      );
      const note = canvasNoteOf(yield* BrainstormStore.read(root), chat);
      assert.include(note, "A sign-in screen");
      assert.include(note, "Not connected to the project board.");
      assert.notInclude(note, "A habit tracker");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tells a chat about its brief until the user disconnects it", () =>
    Effect.gen(function* () {
      const root = yield* project;
      yield* BrainstormStore.saveBrief(root, chat, "Name the app", { what: "Sparkline" });
      yield* BrainstormStore.updateDesign(root, (design) => ({
        ...design,
        magicpath: { projectId: "123456789", name: "My app", connectedAt: "2026-12-23" },
      }));
      const text = yield* BrainstormStore.turnNote(root, chat);
      assert.include(text ?? "", "Sparkline");
      assert.include(text ?? "", "123456789");
      assert.include(text ?? "", "brainstorm_brief");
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
