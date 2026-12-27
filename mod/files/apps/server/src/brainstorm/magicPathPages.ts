/**
 * The project's map on the MagicPath canvas: a frame per chat like a page, lines and notes.
 * MagicPath keeps no undo for these, so only shapes this drew are removed, and every step is
 * written down as it lands.
 */
import {
  BrainstormError,
  type BrainstormMapSync,
  type BrainstormPage,
  type ThreadId,
} from "@t3tools/contracts";
import {
  type BrainstormPagePlan,
  loosePages,
  mapPending,
  pagePlan,
  pageTitle,
} from "@t3tools/shared/brainstormPages";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import type * as ExternalMcpService from "../mcp/ExternalMcpService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import { caller } from "./magicPathProject.ts";

type Mcp = Option.Option<ExternalMcpService.ExternalMcpService["Service"]>;

interface CanvasShape {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** The frame or group it sits in, which its position is measured from. */
  readonly parent: string | null;
  readonly componentId: string | null;
}

const EMPTY_MAP: BrainstormMapSync = { auto: true, pages: [], drawn: [], shown: "" };
const MAX_PAGES_READ = 5;
const PER_CALL = 50;
const MAX_MADE = 200;
const PADDING = 40;
const PROJECT_SIZE = { w: 1200, h: 800 };
const CHAT_SIZE = { w: 900, h: 600 };

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const number = (...values: ReadonlyArray<unknown>) =>
  values.find((value): value is number => typeof value === "number" && Number.isFinite(value)) ?? 0;
const digits = (value: unknown) => {
  const id = typeof value === "number" ? String(value) : value;
  return typeof id === "string" && /^\d{1,32}$/.test(id) ? id : null;
};

/** MagicPath gives a shape its bare id, but names a parent as "shape:<id>". */
const bareId = (id: string) => id.replace(/^shape:/, "");

/** The shapes in a canvas answer, or `null` when it holds no list of them. */
function canvasShapes(data: unknown): ReadonlyArray<CanvasShape> | null {
  const list = Array.isArray(data) ? data : record(data).shapes;
  if (!Array.isArray(list)) return null;
  return list.flatMap((entry): ReadonlyArray<CanvasShape> => {
    const shape = record(entry);
    const props = record(shape.props);
    const id = text(shape.shapeId) ?? text(shape.id);
    if (id === null) return [];
    const parent = text(shape.parentShapeId) ?? text(shape.parentId);
    return [
      {
        id: bareId(id),
        type: text(shape.type) ?? "",
        name: text(shape.name) ?? text(props.name) ?? text(shape.text) ?? "",
        x: number(shape.x),
        y: number(shape.y),
        w: number(shape.w, shape.width, props.w),
        h: number(shape.h, shape.height, props.h),
        parent: parent === null || parent.startsWith("page:") ? null : bareId(parent),
        componentId: digits(shape.componentId ?? props.componentId),
      },
    ];
  });
}

/** Every shape an answer names, in the order it names them. */
function namedShapes(data: unknown): ReadonlyArray<{ id: string; type: string }> {
  const found = new Map<string, string>();
  const add = (id: unknown, type: unknown) => {
    const named = text(id);
    const name = named === null ? null : bareId(named);
    if (name !== null && !found.get(name)) found.set(name, text(type) ?? "");
  };
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const entry = record(value);
    add(entry.shapeId, entry.type);
    add(entry.frameShapeId, "frame");
    add(entry.groupShapeId, "frame");
    for (const [key, child] of Object.entries(entry)) {
      if (/shapeIds$/i.test(key) && Array.isArray(child)) {
        for (const id of child) add(id, "");
      }
      visit(child, depth + 1);
    }
  };
  visit(data, 0);
  return [...found].map(([id, type]) => ({ id, type }));
}

/** The ids of designs an answer says were made. */
export function madeComponents(data: unknown): ReadonlyArray<string> {
  const found = new Set<string>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const entry = record(value);
    const id = digits(entry.componentId) ?? digits(record(entry.component).id);
    if (id !== null) found.add(id);
    for (const child of Object.values(entry)) visit(child, depth + 1);
  };
  visit(data, 0);
  return [...found].slice(0, 10);
}

const withPage = (
  map: BrainstormMapSync,
  threadId: ThreadId | null,
  change: (page: BrainstormPage) => BrainstormPage,
): BrainstormMapSync => {
  const current = map.pages.find((page) => page.threadId === threadId) ?? {
    threadId,
    made: [],
    framed: [],
    frameShapeId: null,
  };
  return {
    ...map,
    pages: [...map.pages.filter((page) => page.threadId !== threadId), change(current)].slice(-500),
  };
};

const keep = (workspaceRoot: string, change: (map: BrainstormMapSync) => BrainstormMapSync) =>
  BrainstormStore.updateDesign(workspaceRoot, (design) => ({
    ...design,
    map: change({
      ...(design.map ?? EMPTY_MAP),
      ...(design.magicpath === null ? {} : { projectId: design.magicpath.projectId }),
    }),
  }));

/** Notes which designs a chat made, so they can be put on its page. */
export const recordMade = (
  workspaceRoot: string,
  threadId: ThreadId | null,
  ids: ReadonlyArray<string>,
) =>
  keep(workspaceRoot, (map) =>
    withPage(map, threadId, (page) => ({
      ...page,
      made: [...new Set([...page.made, ...ids])].slice(-MAX_MADE),
    })),
  );

export const setAuto = (workspaceRoot: string, auto: boolean) =>
  keep(workspaceRoot, (map) => ({ ...map, auto }));

type Call = (
  name: string,
  args: Readonly<Record<string, unknown>>,
) => Effect.Effect<unknown, BrainstormError>;

const readCanvas = Effect.fn("magicPathPages.readCanvas")(function* (call: Call) {
  const shapes: CanvasShape[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES_READ; page += 1) {
    const data: unknown = yield* call("get_canvas_context", {
      limit: 200,
      ...(cursor === null ? {} : { cursor }),
    });
    const found = canvasShapes(data);
    if (found === null) {
      return yield* new BrainstormError({
        message: "Could not read the MagicPath canvas, so nothing on it was changed.",
      });
    }
    shapes.push(...found);
    cursor = text(record(data).nextCursor);
    if (cursor === null) return shapes;
  }
  // Drawing without seeing the whole canvas could double what is already there.
  return yield* new BrainstormError({
    message: "This MagicPath canvas is too big to update from here.",
  });
});

/** Where a shape is on the canvas, whatever it sits in. */
const placed = (shape: CanvasShape, byId: ReadonlyMap<string, CanvasShape>) => {
  let { x, y, parent } = shape;
  for (let depth = 0; parent !== null && depth < 8; depth += 1) {
    const holder = byId.get(parent);
    if (holder === undefined) break;
    x += holder.x;
    y += holder.y;
    parent = holder.parent;
  }
  return { x, y, w: shape.w, h: shape.h };
};

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const around = (boxes: ReadonlyArray<Box>): Box | null => {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
};

const chunks = <A>(list: ReadonlyArray<A>) =>
  Array.from({ length: Math.ceil(list.length / PER_CALL) }, (_, index) =>
    list.slice(index * PER_CALL, (index + 1) * PER_CALL),
  );

const draw = Effect.fn("magicPathPages.draw")(function* (
  workspaceRoot: string,
  call: Call,
  titles: ReadonlyMap<ThreadId, string>,
) {
  const titleOf = (entry: BrainstormPagePlan) =>
    entry.threadId === null ? "Project board" : (titles.get(entry.threadId) ?? "Chat");
  const snapshot = yield* BrainstormStore.read(workspaceRoot);
  const { design, projectThreadId } = snapshot;
  const pending = mapPending(design, projectThreadId, (id) => titles.get(id) ?? null);
  if (pending === null) return;
  const plan = pagePlan(design, projectThreadId);
  const loose = new Set(loosePages(design, plan).map((entry) => entry.threadId));
  const map = design.map ?? EMPTY_MAP;

  const shapes = yield* readCanvas(call);
  if (shapes.some((shape) => shape.type === "mp-component" && shape.componentId === null)) {
    return yield* new BrainstormError({
      message: "Could not tell the designs apart on MagicPath, so nothing on it was changed.",
    });
  }
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  const frameOf = (entry: BrainstormPagePlan) => {
    const id = map.pages.find((page) => page.threadId === entry.threadId)?.frameShapeId;
    const shape = id ? byId.get(id) : undefined;
    return shape?.type === "frame" ? shape : undefined;
  };

  const boxes = new Map<ThreadId | null, Box>();
  const framing: Array<{
    readonly entry: BrainstormPagePlan;
    readonly old: CanvasShape | undefined;
    readonly members: ReadonlyArray<CanvasShape>;
  }> = [];
  const missing: BrainstormPagePlan[] = [];
  const renaming: Array<{ readonly entry: BrainstormPagePlan; readonly id: string }> = [];
  for (const entry of plan) {
    const frame = frameOf(entry);
    // Only loose designs are moved: one the person put in another frame stays where they put it.
    const designs = loose.has(entry.threadId)
      ? shapes.filter(
          (shape) =>
            shape.parent === null &&
            shape.componentId !== null &&
            entry.made.includes(shape.componentId),
        )
      : [];
    if (designs.length > 0) {
      const inside = frame ? shapes.filter((shape) => shape.parent === frame.id) : [];
      framing.push({ entry, old: frame, members: [...designs, ...inside].slice(0, PER_CALL) });
    } else if (frame) {
      boxes.set(entry.threadId, placed(frame, byId));
      const named = map.pages.find((page) => page.threadId === entry.threadId)?.title;
      if (entry.threadId !== null && titles.has(entry.threadId) && named !== titleOf(entry)) {
        renaming.push({ entry, id: frame.id });
      }
    } else {
      missing.push(entry);
    }
  }

  // A new name alone leaves the lines as they are, so they are not paid for twice.
  const redraw =
    pending.signature !== map.shown ||
    framing.length > 0 ||
    missing.length > 0 ||
    map.drawn.some((id) => !byId.has(id));

  // Old lines and notes go, with any frame that has to be made again around more designs.
  const remove = redraw
    ? [
        ...map.drawn.filter((id) => byId.has(id)),
        ...framing.flatMap(({ old }) => (old ? [old.id] : [])),
      ]
    : [];
  for (const shapeIds of chunks(remove)) {
    yield* call("delete_canvas_shapes", { shapeIds });
  }
  if (redraw) {
    // Until the new lines are down the map counts as behind, so a failed update can be run again.
    yield* keep(workspaceRoot, (current) =>
      framing.reduce<BrainstormMapSync>(
        (next, { entry, old }) =>
          old ? withPage(next, entry.threadId, (page) => ({ ...page, frameShapeId: null })) : next,
        { ...current, drawn: [], shown: "" },
      ),
    );
  }

  // Everything on the canvas that this run has accounted for, so anything new can be told apart.
  const known = new Set(byId.keys());
  for (const { entry, members } of framing) {
    const answer = yield* call("group_canvas_shapes", {
      action: "frame",
      name: titleOf(entry),
      shapeIds: members.map((shape) => shape.id),
    });
    const named = namedShapes(answer).filter(
      (shape) => !members.some((member) => member.id === shape.id),
    );
    let frameId = (named.find((shape) => shape.type === "frame") ?? named[0])?.id ?? null;
    if (frameId === null) {
      frameId =
        (yield* readCanvas(call)).find(
          (shape) => shape.type === "frame" && !byId.has(shape.id) && shape.name === titleOf(entry),
        )?.id ?? null;
    }
    if (frameId !== null) known.add(frameId);
    const box = around(members.map((shape) => placed(shape, byId)))!;
    boxes.set(entry.threadId, {
      x: box.x - PADDING,
      y: box.y - PADDING,
      w: box.w + PADDING * 2,
      h: box.h + PADDING * 2,
    });
    const framed = members.flatMap((shape) => (shape.componentId ? [shape.componentId] : []));
    yield* keep(workspaceRoot, (current) =>
      withPage(current, entry.threadId, (page) => ({
        ...page,
        frameShapeId: frameId,
        title: titleOf(entry),
        framed: [...new Set([...page.framed, ...framed])].slice(-MAX_MADE),
      })),
    );
  }

  // New pages go beside everything already there, the project's on top and chats in a row under it.
  const content = around([
    ...shapes
      .filter((shape) => shape.parent === null && !remove.includes(shape.id))
      .map((shape) => placed(shape, byId)),
    ...boxes.values(),
  ]);
  const start = content ? { x: content.x + content.w + 200, y: content.y } : { x: 0, y: 0 };
  const frames: Array<{ readonly entry: BrainstormPagePlan; readonly box: Box }> = [];
  if (missing.some((entry) => entry.threadId === null)) {
    const box = { ...start, ...PROJECT_SIZE };
    boxes.set(null, box);
    frames.push({ entry: plan[0]!, box });
  }
  const project = boxes.get(null)!;
  // Under the project's page, to the right of chat pages already there.
  const row = project.y + project.h + 240;
  let column = Math.max(
    project.x,
    ...[...boxes].filter(([threadId]) => threadId !== null).map(([, box]) => box.x + box.w + 80),
  );
  for (const entry of missing) {
    if (entry.threadId === null) continue;
    const box = { x: column, y: row, ...CHAT_SIZE };
    column += box.w + 80;
    boxes.set(entry.threadId, box);
    frames.push({ entry, box });
  }

  const lines = (redraw ? plan : []).flatMap((entry) => {
    const box = entry.threadId === null ? undefined : boxes.get(entry.threadId);
    if (box === undefined) return [];
    return [
      {
        type: "arrow",
        x: box.x + box.w / 2,
        y: box.y,
        end: { x: project.x + project.w / 2, y: project.y + project.h },
        text: entry.how || (entry.connected ? "adds to the project" : "not connected"),
        style: { dash: entry.connected ? "solid" : "dashed" },
      },
      ...entry.notes.map((note, index) => ({
        type: "note",
        x: box.x + index * 240,
        y: box.y + box.h + 40,
        text: note,
      })),
    ];
  });

  const wanted = [
    ...frames.map(({ entry, box }) => ({ type: "frame", name: titleOf(entry), ...box })),
    ...lines,
  ];
  const drawn: string[] = [];
  let sent = 0;
  for (const batch of chunks(wanted)) {
    const answer = yield* call("create_canvas_shapes", { shapes: batch });
    let made = namedShapes(answer);
    if (made.length !== batch.length) {
      // The answer did not say what it made, so look for what is new.
      made = (yield* readCanvas(call)).filter((shape) => !known.has(shape.id));
    }
    const newFrames: Array<{ readonly entry: BrainstormPagePlan; readonly id: string | null }> = [];
    const unclaimed = [...made];
    for (const [index, shape] of batch.entries()) {
      // Matched by kind, in the order asked for.
      const at = unclaimed.findIndex((entry) => entry.type === "" || entry.type === shape.type);
      const id = at === -1 ? null : unclaimed.splice(at, 1)[0]!.id;
      if (id !== null) known.add(id);
      // Frames are asked for first, so their place in the request is their place in `frames`.
      if (shape.type === "frame") {
        newFrames.push({ entry: frames[sent + index]!.entry, id });
      } else if (id !== null) {
        drawn.push(id);
      }
    }
    sent += batch.length;
    yield* keep(workspaceRoot, (current) =>
      newFrames.reduce<BrainstormMapSync>(
        (next, { entry, id }) =>
          withPage(next, entry.threadId, (page) => ({
            ...page,
            frameShapeId: id,
            title: titleOf(entry),
          })),
        { ...current, drawn: [...drawn] },
      ),
    );
  }
  // Every design is now dealt with: framed here, already in a frame, or gone from the canvas.
  yield* keep(workspaceRoot, (current) =>
    plan.reduce<BrainstormMapSync>(
      (next, entry) =>
        entry.made.length === 0
          ? next
          : withPage(next, entry.threadId, (page) => ({
              ...page,
              framed: [...new Set([...page.framed, ...entry.made])].slice(-MAX_MADE),
            })),
      { ...current, shown: pending.signature },
    ),
  );
  // Names go last: one MagicPath refuses must not cost the map its lines.
  for (const { entry, id } of renaming) {
    yield* call("style_canvas_shapes", { shapeIds: [id], text: titleOf(entry) });
    yield* keep(workspaceRoot, (current) =>
      withPage(current, entry.threadId, (page) => ({ ...page, title: titleOf(entry) })),
    );
  }
});

// One update at a time: two at once would each draw the whole map.
const updating = Semaphore.makeUnsafe(1);

/** Brings MagicPath up to date, and says how many calls that took. */
export const updateMap = Effect.fn("magicPathPages.updateMap")(function* (
  workspaceRoot: string,
  externalMcp: Mcp,
  titleOf: (threadId: ThreadId) => Effect.Effect<string | null>,
) {
  return yield* updating.withPermits(1)(
    Effect.gen(function* () {
      const { design, projectThreadId } = yield* BrainstormStore.read(workspaceRoot);
      if (design.magicpath === null) {
        return yield* new BrainstormError({ message: "Connect this project to MagicPath first." });
      }
      // Read before anything is compared, since a renamed chat is a reason to update.
      const titles = new Map<ThreadId, string>();
      for (const entry of pagePlan(design, projectThreadId)) {
        if (entry.threadId === null) continue;
        const title =
          (yield* titleOf(entry.threadId)) ??
          design.canvases.find((work) => work.chats.includes(entry.threadId!))?.title;
        const name = pageTitle(title ?? "");
        if (name !== "") titles.set(entry.threadId, name);
      }
      const pending = mapPending(design, projectThreadId, (id) => titles.get(id) ?? null);
      if (pending === null) return { calls: 0 };
      const { quota } = design;
      const now = DateTime.formatIso(yield* DateTime.now);
      // Checked up front, so a map is not left half drawn when the week's calls run out.
      if (
        quota !== null &&
        !quota.unlimited &&
        quota.remaining < pending.calls &&
        quota.resetsAt !== null &&
        quota.resetsAt > now
      ) {
        return yield* new BrainstormError({
          message: `Updating the map needs about ${pending.calls} MagicPath calls and ${quota.remaining} are left until ${quota.resetsAt.slice(0, 10)}.`,
        });
      }

      let calls = 0;
      const send = caller(externalMcp, quota);
      const { projectId } = design.magicpath;
      const call: Call = (name, args) => {
        calls += 1;
        return send(name, { projectId, ...args });
      };
      yield* draw(workspaceRoot, call, titles).pipe(
        // What was spent counts whether or not the update got to the end.
        Effect.ensuring(
          BrainstormStore.updateDesign(workspaceRoot, (current) =>
            current.quota === null || current.quota.unlimited
              ? current
              : {
                  ...current,
                  quota: {
                    ...current.quota,
                    remaining: Math.max(0, current.quota.remaining - calls),
                  },
                },
          ).pipe(Effect.ignore),
        ),
      );
      return { calls };
    }),
  );
});
