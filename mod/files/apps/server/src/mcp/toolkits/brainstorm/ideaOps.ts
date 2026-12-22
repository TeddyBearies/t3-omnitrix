/** Turns what a model asks for (group titles, idea lines) into board operations and places them. */
import type { BrainstormDoc, BrainstormItem, BrainstormOp } from "@t3tools/contracts";
import {
  applyBoardOps,
  boardBounds,
  cleanLine,
  GROUP_GAP,
  GROUP_HEADER,
  groupHeightFor,
  groupWidth,
  itemsInGroup,
  NOTE_HEIGHT,
  NOTE_WIDTH,
} from "@t3tools/shared/brainstormBoard";

export interface IdeaRequest {
  readonly name?: string | undefined;
  readonly add?:
    | ReadonlyArray<{ readonly group?: string | undefined; readonly ideas: ReadonlyArray<string> }>
    | undefined;
  readonly change?:
    | ReadonlyArray<{
        readonly id: string;
        readonly text?: string | undefined;
        readonly group?: string | undefined;
        readonly remove?: boolean | undefined;
      }>
    | undefined;
  readonly connect?:
    | ReadonlyArray<{
        readonly from: string;
        readonly to: string;
        readonly label?: string | undefined;
      }>
    | undefined;
}

const MAX_OPS = 800;
const DEFAULT_GROUP = "Ideas";
const same = (value: string) => value.toLowerCase();

/** Only plain notes are the model's to throw away; a user's picture, drawing or pick is not. */
const mayRemove = (item: BrainstormItem) => item.type === "note" && item.starred !== true;
const mayReword = (item: BrainstormItem) =>
  item.type === "note" || item.type === "text" || item.type === "group";

export function ideaOpsFor(
  current: BrainstormDoc | null,
  request: IdeaRequest,
  newId: (kind: "group" | "note" | "link") => string,
): BrainstormOp[] {
  const ops: BrainstormOp[] = [];
  let doc: BrainstormDoc = current ?? { items: [], links: [] };
  const emit = (op: BrainstormOp) => {
    ops.push(op);
    doc = applyBoardOps(doc, [op]);
  };

  const name = cleanLine(request.name ?? "", 200);
  if (name && doc.name === undefined) emit({ type: "name", name });

  const groupFor = (raw: string): BrainstormItem | null => {
    const title = cleanLine(raw, 120) || DEFAULT_GROUP;
    const known = doc.items.find((item) => item.type === "group" && same(cleanLine(item.text, 120)) === same(title));
    if (known !== undefined) return known;
    const bounds = boardBounds(doc);
    const id = newId("group");
    emit({
      type: "put",
      item: {
        id,
        type: "group",
        x: bounds === null ? 0 : bounds.right + 80,
        y: bounds === null ? 0 : bounds.top,
        w: groupWidth,
        h: groupHeightFor(1),
        text: title,
        fromAi: true,
      },
    });
    return doc.items.find((item) => item.id === id) ?? null;
  };

  /** The next free cell in a group's two columns; the group grows to fit. */
  const cellIn = (group: BrainstormItem) => {
    const taken = itemsInGroup(doc, group).filter((item) => item.type !== "group").length;
    const column = taken % 2;
    const row = Math.floor(taken / 2);
    const x = group.x + GROUP_GAP + column * (NOTE_WIDTH + GROUP_GAP);
    const y = group.y + GROUP_HEADER + row * (NOTE_HEIGHT + GROUP_GAP);
    const needed = y + NOTE_HEIGHT + GROUP_GAP - group.y;
    if (needed > group.h) emit({ type: "patch", id: group.id, h: needed });
    return { x, y };
  };

  // A model repeating itself must not fill the board with copies.
  const seen = new Set(doc.items.filter((item) => item.type === "note").map((item) => same(item.text)));
  for (const entry of request.add ?? []) {
    const group = groupFor(entry.group ?? DEFAULT_GROUP);
    if (group === null) continue;
    for (const raw of entry.ideas) {
      const text = cleanLine(raw, 600);
      if (!text || seen.has(same(text))) continue;
      seen.add(same(text));
      const fresh = doc.items.find((item) => item.id === group.id) ?? group;
      const { x, y } = cellIn(fresh);
      emit({
        type: "put",
        item: { id: newId("note"), type: "note", x, y, w: NOTE_WIDTH, h: NOTE_HEIGHT, text, fromAi: true },
      });
    }
  }

  for (const change of request.change ?? []) {
    const item = doc.items.find((entry) => entry.id === change.id);
    if (item === undefined) continue;
    if (change.remove === true) {
      if (mayRemove(item)) emit({ type: "remove", ids: [item.id] });
      continue;
    }
    const text = cleanLine(change.text ?? "", 600);
    if (text && mayReword(item)) emit({ type: "patch", id: item.id, text });
    if (change.group !== undefined && item.type === "note") {
      const group = groupFor(change.group);
      if (group !== null) {
        const { x, y } = cellIn(doc.items.find((entry) => entry.id === group.id) ?? group);
        emit({ type: "patch", id: item.id, x, y });
      }
    }
  }

  const find = (ref: string) => {
    const byId = doc.items.find((item) => item.id === ref);
    if (byId !== undefined) return byId;
    const wanted = same(cleanLine(ref, 600));
    return doc.items.find((item) => item.type !== "draw" && same(cleanLine(item.text, 600)) === wanted);
  };
  for (const link of request.connect ?? []) {
    const from = find(link.from);
    const to = find(link.to);
    if (from === undefined || to === undefined) continue;
    emit({
      type: "link",
      link: { id: newId("link"), from: from.id, to: to.id, ...(link.label ? { label: link.label } : {}) },
    });
  }
  return ops.slice(0, MAX_OPS);
}
