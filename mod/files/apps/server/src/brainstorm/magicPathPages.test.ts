/**
 * The map drawn on a stand-in MagicPath canvas. Requests are held to the input shapes MagicPath
 * publishes, and answers copy real ones: a bare shape id, its parent written as "<id>",
 * and "page:page" at the top. One variant answers without naming anything.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import { mapPending } from "@t3tools/shared/brainstormPages";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as ExternalMcpService from "../mcp/ExternalMcpService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import * as MagicPathPages from "./magicPathPages.ts";
import * as MagicPathProject from "./magicPathProject.ts";

interface Shape {
  shapeId: string;
  type: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  name?: string;
  text?: string;
  dash?: string | undefined;
  componentId?: string;
  parentShapeId?: string;
}

const CREATE_KEYS = [
  "end",
  "geo",
  "h",
  "name",
  "parentShapeId",
  "style",
  "text",
  "type",
  "w",
  "x",
  "y",
];
const TYPES = ["geo", "text", "note", "arrow", "line", "frame"];

/** What MagicPath's own tool definitions allow. */
function refusal(tool: string, args: Record<string, unknown>): string | null {
  const ids = args.shapeIds as Array<unknown> | undefined;
  const list = (value: Array<unknown> | undefined) =>
    Array.isArray(value) && value.length >= 1 && value.length <= 50;
  if (typeof args.projectId !== "string" || !/^\d+$/.test(args.projectId)) return "projectId";
  if (tool === "get_canvas_context") {
    const limit = args.limit as number;
    return limit >= 1 && limit <= 200 ? null : "limit";
  }
  if (tool === "delete_canvas_shapes") return list(ids) ? null : "shapeIds";
  if (tool === "style_canvas_shapes") {
    return list(ids) && String(args.text ?? "").length <= 2_000 ? null : "shapeIds";
  }
  if (tool === "group_canvas_shapes") {
    if (!list(ids)) return "shapeIds";
    if (!["group", "ungroup", "frame"].includes(args.action as string)) return "action";
    return String(args.name ?? "").length <= 200 ? null : "name";
  }
  if (tool !== "create_canvas_shapes") return "tool";
  const shapes = args.shapes as Array<Record<string, unknown>> | undefined;
  if (!list(shapes)) return "shapes";
  for (const shape of shapes!) {
    if (Object.keys(shape).some((key) => !CREATE_KEYS.includes(key))) return "unknown key";
    if (!TYPES.includes(shape.type as string)) return "type";
    if (typeof shape.x !== "number" || typeof shape.y !== "number") return "position";
    if (String(shape.text ?? "").length > 2_000 || String(shape.name ?? "").length > 200) {
      return "too long";
    }
    if (shape.w !== undefined && !((shape.w as number) > 0)) return "w";
  }
  return null;
}

function fakeCanvas(options: { readonly silent?: boolean; readonly pageSize?: number } = {}) {
  let shapes: Array<Shape> = [];
  let next = 1;
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const broken = new Set<string>();
  const answer = (name: string, args: Record<string, unknown>): unknown => {
    if (broken.has(name)) throw new Error("MagicPath refused");
    const wrong = refusal(name, args);
    if (wrong !== null) throw new Error(`Refused ${name}: ${wrong}`);
    if (name === "get_canvas_context") {
      const from = Number(args.cursor ?? 0);
      const size = options.pageSize ?? 200;
      return {
        view: "flat",
        shapes: shapes.slice(from, from + size).map(({ parentShapeId, ...shape }) => ({
          ...shape,
          parentId: parentShapeId === undefined ? "page:page" : `shape:${parentShapeId}`,
        })),
        shapeCount: shapes.length,
        ...(from + size < shapes.length ? { nextCursor: String(from + size) } : {}),
      };
    }
    if (name === "delete_canvas_shapes") {
      const ids = args.shapeIds as Array<string>;
      for (const id of ids) {
        const shape = shapes.find((entry) => entry.shapeId === id);
        if (!shape) throw new Error(`No shape ${id}`);
        if (shape.type === "mp-component") throw new Error("Components cannot be deleted");
        for (const child of shapes.filter((entry) => entry.parentShapeId === id)) {
          child.x += shape.x;
          child.y += shape.y;
          delete child.parentShapeId;
        }
        shapes = shapes.filter((entry) => entry !== shape);
      }
      return { ok: true };
    }
    if (name === "style_canvas_shapes") {
      for (const shape of shapes) {
        if ((args.shapeIds as Array<string>).includes(shape.shapeId))
          shape.name = args.text as string;
      }
      return { ok: true };
    }
    if (name === "group_canvas_shapes") {
      const members = (args.shapeIds as Array<string>).map((id) =>
        shapes.find((entry) => entry.shapeId === id)!,
      );
      const frame: Shape = {
        shapeId: `made${next++}`,
        type: "frame",
        name: args.name as string,
        x: Math.min(...members.map((entry) => entry.x)) - 20,
        y: Math.min(...members.map((entry) => entry.y)) - 20,
        w: 800,
        h: 600,
      };
      for (const member of members) {
        member.x -= frame.x;
        member.y -= frame.y;
        member.parentShapeId = frame.shapeId;
      }
      shapes.push(frame);
      return options.silent
        ? { ok: true }
        : { changed: [frame.shapeId], created: [{ shapeId: frame.shapeId, type: "frame" }] };
    }
    const made = (args.shapes as Array<Record<string, unknown>>).map((shape) => {
      const added: Shape = {
        ...(shape as unknown as Shape),
        shapeId: `made${next++}`,
        dash: (shape.style as { dash?: string } | undefined)?.dash,
      };
      shapes.push(added);
      return { shapeId: added.shapeId, type: added.type };
    });
    return options.silent
      ? { ok: true }
      : { changed: made.map((shape) => shape.shapeId), deleted: [], created: made };
  };
  const service = Option.some({
    callTool: (_id: string, name: string, args: Record<string, unknown>) =>
      Effect.try({
        try: () => {
          calls.push({ name, args });
          return answer(name, args);
        },
        catch: (cause) =>
          new ExternalMcpService.ExternalMcpError({ detail: (cause as Error).message }),
      }),
  } as unknown as ExternalMcpService.ExternalMcpService["Service"]);
  return {
    service,
    calls,
    broken,
    shapes: () => shapes,
    add: (shape: Shape) => shapes.push(shape),
    names: () => calls.map((call) => call.name),
    of: (type: string) => shapes.filter((entry) => entry.type === type),
  };
}

const chat = ThreadId.make("thread-sign-in");
const titleOf = () => Effect.succeed<string | null>("Sign-in");

/** A connected project with one chat that made one design and has one open comment. */
const connected = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "brainstorm-pages-" });
  yield* BrainstormStore.updateDesign(root, (design) => ({
    ...design,
    magicpath: { projectId: "123456", name: "App", connectedAt: "2026-01-01T00:00:00Z" },
    quota: {
      remaining: 40,
      limit: 50,
      unlimited: false,
      resetsAt: "2999-01-01T00:00:00Z",
      readAt: "2026-01-01T00:00:00Z",
    },
  }));
  yield* BrainstormStore.saveConnection(
    root,
    chat,
    { type: "describe", connected: true, how: "adds sign-in before Home" },
    "you",
  );
  yield* BrainstormStore.saveConnection(
    root,
    chat,
    { type: "say", commentId: null, text: "Does this replace Home?" },
    "you",
  );
  yield* MagicPathPages.recordMade(root, chat, ["777"]);
  return root;
});

const design = (id: string, componentId: string, x: number): Shape => ({
  shapeId: id,
  type: "mp-component",
  componentId,
  x,
  y: 100,
  w: 400,
  h: 700,
});

const update = (root: string, canvas: ReturnType<typeof fakeCanvas>) =>
  MagicPathPages.updateMap(root, canvas.service, titleOf);

describe("magicPathPages", () => {
  it.effect("makes a page per chat, frames its designs and draws how they connect", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      canvas.add(design("screen", "777", 0));
      canvas.add({ shapeId: "mine", type: "note", x: 2_000, y: 0, text: "my own note" });

      const result = yield* update(root, canvas);

      assert.deepEqual(canvas.names(), [
        "get_canvas_context",
        "group_canvas_shapes",
        "create_canvas_shapes",
      ]);
      assert.equal(result.calls, 3);
      const frames = canvas.of("frame");
      assert.deepEqual(frames.map((frame) => frame.name).toSorted(), ["Project board", "Sign-in"]);
      const page = frames.find((frame) => frame.name === "Sign-in")!;
      assert.equal(
        canvas.shapes().find((entry) => entry.shapeId === "screen")?.parentShapeId,
        page.shapeId,
      );
      const [arrow] = canvas.of("arrow");
      assert.deepEqual([arrow?.text, arrow?.dash], ["adds sign-in before Home", "solid"]);
      assert.include(
        canvas.of("note").map((note) => note.text),
        "You: Does this replace Home?",
      );
      const after = (yield* BrainstormStore.read(root)).design;
      assert.equal(after.quota?.remaining, 37);
      assert.isNull(mapPending(after, null));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("spends nothing when MagicPath already shows the map", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      canvas.add(design("screen", "777", 0));
      yield* update(root, canvas);
      const before = canvas.calls.length;
      assert.equal((yield* update(root, canvas)).calls, 0);
      assert.equal(canvas.calls.length, before);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("redraws only its own lines, and dashes a chat that is not connected", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas({ pageSize: 2 });
      canvas.add(design("screen", "777", 0));
      canvas.add({ shapeId: "mine", type: "arrow", x: 0, y: 0, text: "my own arrow" });
      yield* update(root, canvas);
      const frames = canvas.of("frame").map((frame) => frame.shapeId);

      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: false, how: "" },
        "you",
      );
      yield* update(root, canvas);

      const arrows = canvas.of("arrow").map((entry) => [entry.text, entry.dash]);
      assert.deepEqual(arrows, [
        ["my own arrow", undefined],
        ["not connected", "dashed"],
      ]);
      assert.equal(canvas.of("note").length, 1);
      assert.deepEqual(
        canvas.of("frame").map((frame) => frame.shapeId),
        frames,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("frames a later design with the earlier ones, leaving ones filed elsewhere", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      canvas.add(design("screen", "777", 0));
      yield* update(root, canvas);
      canvas.add(design("second", "778", 1_500));
      canvas.add({ shapeId: "archive", type: "frame", name: "Old", x: 0, y: 3_000 });
      canvas.add({ ...design("filed", "779", 10), parentShapeId: "archive" });
      yield* MagicPathPages.recordMade(root, chat, ["778", "779"]);

      yield* update(root, canvas);

      const page = canvas.of("frame").filter((frame) => frame.name === "Sign-in");
      assert.equal(page.length, 1);
      const parentOf = (id: string) =>
        canvas.shapes().find((entry) => entry.shapeId === id)?.parentShapeId;
      assert.deepEqual(
        [parentOf("screen"), parentOf("second"), parentOf("filed")],
        [page[0]!.shapeId, page[0]!.shapeId, "archive"],
      );
      assert.isNull(mapPending((yield* BrainstormStore.read(root)).design, null));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("renames a page when its chat gets a title, without redrawing frames", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      yield* MagicPathPages.updateMap(root, canvas.service, () => Effect.succeed("New chat"));
      const frames = canvas.of("frame").map((frame) => frame.shapeId);
      const renamed = () => "Waving character";
      const after = (yield* BrainstormStore.read(root)).design;
      // A chat whose title is not known never looks renamed.
      assert.isNull(mapPending(after, null));
      assert.isNotNull(mapPending(after, null, renamed));

      const before = canvas.calls.length;
      const expected = mapPending(after, null, renamed)!.calls;

      const result = yield* MagicPathPages.updateMap(root, canvas.service, () =>
        Effect.succeed(renamed()),
      );

      // A new name alone is one read and one rename: the lines are not drawn again.
      assert.deepEqual(canvas.names().slice(before), ["get_canvas_context", "style_canvas_shapes"]);
      assert.deepEqual([result.calls, expected], [2, 2]);
      assert.include(
        canvas.of("frame").map((frame) => frame.name),
        "Waving character",
      );
      assert.deepEqual(
        canvas.of("frame").map((frame) => frame.shapeId),
        frames,
      );
      assert.isNull(mapPending((yield* BrainstormStore.read(root)).design, null, renamed));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the lines when MagicPath refuses a new name, and stays behind", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      yield* MagicPathPages.updateMap(root, canvas.service, () => Effect.succeed("New chat"));
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: true, how: "replaces Home" },
        "you",
      );
      canvas.broken.add("style_canvas_shapes");

      yield* Effect.flip(update(root, canvas));

      assert.equal(canvas.of("arrow")[0]?.text, "replaces Home");
      assert.equal(canvas.of("note").length, 1);
      const after = (yield* BrainstormStore.read(root)).design;
      assert.isNotNull(mapPending(after, null, () => "Sign-in"));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("can be run again after an update that broke halfway", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      yield* update(root, canvas);
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: true, how: "replaces Home" },
        "you",
      );
      canvas.broken.add("create_canvas_shapes");
      yield* Effect.flip(update(root, canvas));
      // Put back as it was, the map still counts as behind: its lines are gone from MagicPath.
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: true, how: "adds sign-in before Home" },
        "you",
      );
      assert.isNotNull(mapPending((yield* BrainstormStore.read(root)).design, null));

      canvas.broken.clear();
      yield* update(root, canvas);

      assert.equal(canvas.of("arrow").length, 1);
      assert.equal(canvas.of("note").length, 1);
      assert.equal(canvas.of("frame").length, 2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves the name of a page whose chat can no longer be found", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      yield* update(root, canvas);
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: true, how: "replaces Home" },
        "you",
      );

      yield* MagicPathPages.updateMap(root, canvas.service, () => Effect.succeed(null));

      assert.notInclude(canvas.names(), "style_canvas_shapes");
      assert.include(
        canvas.of("frame").map((frame) => frame.name),
        "Sign-in",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("starts the map over on another MagicPath project, and keeps it on the same one", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas();
      yield* update(root, canvas);
      const account = Option.some({
        callTool: (_id: string, name: string) =>
          Effect.succeed(name === "get_project" ? { name: "App" } : null),
      } as unknown as ExternalMcpService.ExternalMcpService["Service"]);
      const connectTo = (link: string) =>
        MagicPathProject.connect(root, account, {
          target: { type: "existing", link },
          projectTitle: "App",
        });

      yield* MagicPathProject.disconnect(root);
      yield* connectTo("123456");
      assert.isNull(mapPending((yield* BrainstormStore.read(root)).design, null));

      yield* MagicPathProject.disconnect(root);
      yield* connectTo("654321");
      const moved = (yield* BrainstormStore.read(root)).design;
      assert.isNotNull(mapPending(moved, null));
      const fresh = fakeCanvas();
      yield* update(root, fresh);
      assert.equal(fresh.of("frame").length, 2);
      assert.equal(fresh.of("arrow").length, 1);
      assert.equal(fresh.of("note").length, 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not draw twice when MagicPath does not say what it made", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const canvas = fakeCanvas({ silent: true });
      canvas.add(design("screen", "777", 0));
      yield* update(root, canvas);
      yield* BrainstormStore.saveConnection(
        root,
        chat,
        { type: "describe", connected: true, how: "replaces Home" },
        "you",
      );
      yield* update(root, canvas);
      assert.equal(canvas.of("arrow").length, 1);
      assert.equal(canvas.of("note").length, 1);
      assert.equal(canvas.of("frame").length, 2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("changes nothing when the canvas cannot be read or the calls have run out", () =>
    Effect.gen(function* () {
      const root = yield* connected;
      const asked: Array<string> = [];
      const unreadable = Option.some({
        callTool: (_id: string, name: string) =>
          Effect.sync(() => {
            asked.push(name);
            return "MagicPath is busy";
          }),
      } as unknown as ExternalMcpService.ExternalMcpService["Service"]);
      const failed = yield* Effect.flip(MagicPathPages.updateMap(root, unreadable, titleOf));
      assert.include(failed.message, "nothing on it was changed");
      assert.deepEqual(asked, ["get_canvas_context"]);

      yield* BrainstormStore.updateDesign(root, (current) => ({
        ...current,
        quota: { ...current.quota!, remaining: 1 },
      }));
      const canvas = fakeCanvas();
      const broke = yield* Effect.flip(update(root, canvas));
      assert.include(broke.message, "1 are left");
      assert.deepEqual(canvas.calls, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
