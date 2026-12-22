/**
 * The free-form Brainstorm board: how it changes and how it reads as text. The server saves it,
 * the app shows changes before the server has answered, and agents are told about it, all
 * through the functions here, so they never disagree.
 */
import type { BrainstormDoc, BrainstormItem, BrainstormOp } from "@t3tools/contracts";

export const MAX_ITEMS = 800;
export const MAX_LINKS = 800;
export const NOTE_WIDTH = 208;
export const NOTE_HEIGHT = 144;
export const GROUP_GAP = 16;
export const GROUP_HEADER = 44;

export const DEFAULT_SIZE = {
  note: { w: NOTE_WIDTH, h: NOTE_HEIGHT },
  text: { w: 240, h: 48 },
  group: { w: 460, h: 300 },
  image: { w: 280, h: 200 },
  link: { w: 260, h: 72 },
  file: { w: 240, h: 64 },
  design: { w: 300, h: 190 },
  draw: { w: 100, h: 100 },
} as const satisfies Record<BrainstormItem["type"], { w: number; h: number }>;

const MIN_SIDE = 24;
const MAX_SIDE = 6_000;
const MAX_COORDINATE = 1_000_000;

/** One line, no control characters and no angle brackets: safe inside a prompt. */
export const cleanLine = (value: string, max: number) =>
  value
    .replace(/[\p{Cc}<>]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** A note's words keep their line breaks. */
export const cleanText = (value: string, max: number) =>
  value
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const place = (value: number) => Math.round(clamp(value, -MAX_COORDINATE, MAX_COORDINATE));
const side = (value: number) => Math.round(clamp(value, MIN_SIDE, MAX_SIDE));

const webUrl = (value: string | undefined) => {
  if (value === undefined || !URL.canParse(value)) return undefined;
  const { protocol } = new URL(value);
  return protocol === "http:" || protocol === "https:" ? value : undefined;
};

const projectPath = (value: string | undefined) => {
  if (value === undefined) return undefined;
  const normal = value.replaceAll("\\", "/").replace(/^\.\//, "");
  if (normal === "" || normal.startsWith("/") || /^[a-z]:/i.test(normal)) return undefined;
  return normal.split("/").includes("..") ? undefined : normal;
};

/** What the app and agents may keep: sizes in range, links that are web links, paths inside the project. */
export function cleanItem(item: BrainstormItem): BrainstormItem {
  const url = item.type === "link" || item.type === "design" ? webUrl(item.url) : undefined;
  const path =
    item.type === "file" || item.type === "image" ? projectPath(item.path) : undefined;
  const points =
    item.type === "draw" && item.points !== undefined
      ? item.points.slice(0, item.points.length - (item.points.length % 2)).map((v) => Math.round(v))
      : undefined;
  return {
    id: item.id,
    type: item.type,
    x: place(item.x),
    y: place(item.y),
    w: side(item.w),
    h: side(item.h),
    text: cleanText(item.text, 4_000),
    ...(item.color === undefined ? {} : { color: item.color }),
    ...(item.starred ? { starred: true } : {}),
    ...(item.fromAi ? { fromAi: true } : {}),
    ...(url === undefined ? {} : { url }),
    ...(path === undefined ? {} : { path }),
    ...(item.type === "image" && item.asset !== undefined ? { asset: item.asset } : {}),
    ...(item.type === "design" && item.ref !== undefined ? { ref: item.ref } : {}),
    ...(points === undefined ? {} : { points }),
  };
}

const EMPTY: BrainstormDoc = { items: [], links: [] };

export const boardIsEmpty = (doc: BrainstormDoc) =>
  doc.items.length === 0 && doc.links.length === 0 && doc.name === undefined;

/** An operation on something already gone is skipped, so a stale click never fails. */
function applyOp(doc: BrainstormDoc, op: BrainstormOp): BrainstormDoc {
  switch (op.type) {
    case "put": {
      const item = cleanItem(op.item);
      if (doc.items.some((entry) => entry.id === item.id)) {
        return { ...doc, items: doc.items.map((entry) => (entry.id === item.id ? item : entry)) };
      }
      return doc.items.length >= MAX_ITEMS ? doc : { ...doc, items: [...doc.items, item] };
    }
    case "patch": {
      const { type: _type, id, ...changes } = op;
      return {
        ...doc,
        items: doc.items.map((entry) => {
          if (entry.id !== id) return entry;
          // Rebuilt through the same cleaning, so a patch can never store what a put could not.
          return cleanItem({ ...entry, ...changes });
        }),
      };
    }
    case "remove": {
      const gone = new Set(op.ids);
      return {
        ...doc,
        items: doc.items.filter((entry) => !gone.has(entry.id)),
        links: doc.links.filter(
          (link) => !gone.has(link.id) && !gone.has(link.from) && !gone.has(link.to),
        ),
      };
    }
    case "link": {
      const { link } = op;
      if (link.from === link.to || doc.links.length >= MAX_LINKS) return doc;
      const ids = new Set(doc.items.map((entry) => entry.id));
      if (!ids.has(link.from) || !ids.has(link.to)) return doc;
      if (doc.links.some((entry) => entry.id === link.id)) return doc;
      if (doc.links.some((entry) => entry.from === link.from && entry.to === link.to)) return doc;
      const label = cleanLine(link.label ?? "", 200);
      return {
        ...doc,
        links: [
          ...doc.links,
          { id: link.id, from: link.from, to: link.to, ...(label ? { label } : {}) },
        ],
      };
    }
    case "name": {
      const name = cleanLine(op.name, 200);
      if (name) return { ...doc, name };
      const { name: _name, ...rest } = doc;
      return rest;
    }
    case "clear":
      return EMPTY;
  }
}

export function applyBoardOps(
  current: BrainstormDoc | null,
  ops: ReadonlyArray<BrainstormOp>,
): BrainstormDoc {
  return ops.reduce(applyOp, current ?? EMPTY);
}

const centerInside = (item: BrainstormItem, group: BrainstormItem) => {
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  return cx >= group.x && cx <= group.x + group.w && cy >= group.y && cy <= group.y + group.h;
};

/** The smallest group a thing sits in, or `null`. A group never counts as inside itself. */
export function groupOf(doc: BrainstormDoc, item: BrainstormItem): BrainstormItem | null {
  let best: BrainstormItem | null = null;
  for (const entry of doc.items) {
    if (entry.type !== "group" || entry.id === item.id || !centerInside(item, entry)) continue;
    // A bigger group inside a smaller one would loop; the smaller area wins.
    if (best === null || entry.w * entry.h < best.w * best.h) best = entry;
  }
  return best;
}

/** What sits inside a group, nested groups' contents included. */
export function itemsInGroup(doc: BrainstormDoc, group: BrainstormItem): BrainstormItem[] {
  return doc.items.filter((entry) => entry.id !== group.id && centerInside(entry, group));
}

export function boardBounds(doc: BrainstormDoc) {
  if (doc.items.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const item of doc.items) {
    left = Math.min(left, item.x);
    top = Math.min(top, item.y);
    right = Math.max(right, item.x + item.w);
    bottom = Math.max(bottom, item.y + item.h);
  }
  return { left, top, right, bottom };
}

/** How tall a group must be to hold this many notes in two columns. */
export const groupHeightFor = (notes: number) =>
  GROUP_HEADER + Math.ceil(notes / 2) * (NOTE_HEIGHT + GROUP_GAP) + GROUP_GAP;

export const groupWidth = 2 * NOTE_WIDTH + 3 * GROUP_GAP;

const label = (item: BrainstormItem) => {
  const text = cleanLine(item.text, 200);
  switch (item.type) {
    case "image":
      return `Image${text ? ` "${text}"` : ""}${item.path ? ` (file ${item.path})` : ""}`;
    case "link":
      return `Link${text ? ` "${text}"` : ""} ${item.url ?? ""}`.trim();
    case "file":
      return `File ${item.path ?? text}`;
    case "design":
      return `Design board${text ? ` "${text}"` : ""} ${item.url ?? ""}`.trim();
    case "draw":
      return "Drawing";
    default:
      return text;
  }
};

const star = (item: BrainstormItem) => (item.starred === true ? " (starred)" : "");

/** The whole board as plain text, for copying and for agents. Positions are left out. */
export function boardText(doc: BrainstormDoc): string {
  const lines: string[] = [];
  if (doc.name) lines.push(cleanLine(doc.name, 200));
  const placed = new Set<string>();
  const groups = doc.items.filter((item) => item.type === "group");
  for (const group of groups) {
    placed.add(group.id);
    const inside = doc.items.filter((item) => groupOf(doc, item)?.id === group.id);
    lines.push("", `${cleanLine(group.text, 200) || "Group"} [${group.id}]`);
    for (const item of inside) {
      if (item.type === "group") continue;
      placed.add(item.id);
      lines.push(`- ${label(item)}${star(item)} [${item.id}]`);
    }
  }
  const loose = doc.items.filter((item) => !placed.has(item.id));
  if (loose.length > 0) {
    lines.push("", groups.length > 0 ? "Not in a group" : "Items");
    for (const item of loose) lines.push(`- ${label(item)}${star(item)} [${item.id}]`);
  }
  const names = new Map(doc.items.map((item) => [item.id, label(item) || item.type]));
  if (doc.links.length > 0) {
    lines.push("", "Connections");
    for (const link of doc.links) {
      const text = link.label ? ` (${cleanLine(link.label, 80)})` : "";
      lines.push(`- ${names.get(link.from)} -> ${names.get(link.to)}${text}`);
    }
  }
  return lines.join("\n").trim();
}

const MAX_STARRED_IN_NOTE = 15;

/** A short outline for a turn's note: the full board is one `brainstorm_context` call away. */
export function boardOutline(heading: string, doc: BrainstormDoc): string {
  const count = (type: BrainstormItem["type"]) => doc.items.filter((i) => i.type === type).length;
  const parts = (
    [
      ["note", "notes"],
      ["group", "groups"],
      ["image", "images"],
      ["link", "links"],
      ["file", "files"],
      ["design", "design boards"],
      ["draw", "drawings"],
    ] as const
  )
    .map(([type, word]) => [count(type), word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`);
  const lines = [`${heading}${doc.name ? ` "${cleanLine(doc.name, 120)}"` : ""}: ${parts.join(", ") || "empty"}`];
  const groups = doc.items.filter((item) => item.type === "group");
  if (groups.length > 0) {
    lines.push(`Groups: ${groups.map((g) => cleanLine(g.text, 80) || "Group").join("; ")}`);
  }
  const starred = doc.items.filter((item) => item.starred === true);
  if (starred.length > 0) {
    lines.push("Starred by the user:");
    for (const item of starred.slice(0, MAX_STARRED_IN_NOTE)) lines.push(`- ${label(item).slice(0, 200)}`);
  }
  return lines.join("\n");
}

/**
 * The operations that put things back as they were, for undo. They are worked out against the
 * board as it is before `ops` run, one operation at a time.
 */
export function inverseBoardOps(
  current: BrainstormDoc | null,
  ops: ReadonlyArray<BrainstormOp>,
): BrainstormOp[] {
  let doc: BrainstormDoc = current ?? EMPTY;
  const undo: BrainstormOp[][] = [];
  const restore = (items: ReadonlyArray<BrainstormItem>, links: BrainstormDoc["links"]) => [
    ...items.map((item): BrainstormOp => ({ type: "put", item })),
    ...links.map((link): BrainstormOp => ({ type: "link", link })),
  ];
  for (const op of ops) {
    switch (op.type) {
      case "put": {
        const before = doc.items.find((item) => item.id === op.item.id);
        undo.push(before ? [{ type: "put", item: before }] : [{ type: "remove", ids: [op.item.id] }]);
        break;
      }
      case "patch": {
        const before = doc.items.find((item) => item.id === op.id);
        if (before === undefined) break;
        undo.push([
          {
            type: "patch",
            id: op.id,
            ...(op.x === undefined ? {} : { x: before.x }),
            ...(op.y === undefined ? {} : { y: before.y }),
            ...(op.w === undefined ? {} : { w: before.w }),
            ...(op.h === undefined ? {} : { h: before.h }),
            ...(op.text === undefined ? {} : { text: before.text }),
            ...(op.color === undefined || before.color === undefined ? {} : { color: before.color }),
            ...(op.starred === undefined ? {} : { starred: before.starred === true }),
            ...(op.url === undefined || before.url === undefined ? {} : { url: before.url }),
          },
        ]);
        break;
      }
      case "remove": {
        const gone = new Set(op.ids);
        const items = doc.items.filter((item) => gone.has(item.id));
        const links = doc.links.filter(
          (link) => gone.has(link.id) || gone.has(link.from) || gone.has(link.to),
        );
        undo.push(restore(items, links));
        break;
      }
      case "link":
        undo.push([{ type: "remove", ids: [op.link.id] }]);
        break;
      case "name":
        undo.push([{ type: "name", name: doc.name ?? "" }]);
        break;
      case "clear":
        undo.push(restore(doc.items, doc.links));
        break;
    }
    doc = applyOp(doc, op);
  }
  return [...undo].reverse().flat();
}
