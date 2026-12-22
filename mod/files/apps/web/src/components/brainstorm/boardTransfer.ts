import type { BrainstormDoc, BrainstormItem, BrainstormOp } from "@t3tools/contracts";
import { boardBounds, itemsInGroup } from "@t3tools/shared/brainstormBoard";

const MAX_ITEMS = 380;
const GAP = 60;

export interface NotesTransfer {
  /** What to add to the other board. */
  readonly put: ReadonlyArray<BrainstormOp>;
  /** The ids on this board, for removing them when the notes are moved. */
  readonly sourceIds: ReadonlyArray<string>;
}

/**
 * Copies notes from one board to another. With `ids`, those items and whatever sits inside
 * the groups among them; without, everything. Design cards are skipped, since they follow the
 * design boards. Items land to the right of what is already there, keeping their layout.
 */
export function planNotesTransfer(
  from: BrainstormDoc,
  to: BrainstormDoc,
  ids: ReadonlyArray<string> | null,
  newId: (kind: BrainstormItem["type"]) => string,
): NotesTransfer | null {
  const chosen = new Map<string, BrainstormItem>();
  const add = (item: BrainstormItem) => {
    if (item.type !== "design") chosen.set(item.id, item);
  };
  if (ids === null) {
    for (const item of from.items) add(item);
  } else {
    const wanted = new Set(ids);
    for (const item of from.items) {
      if (!wanted.has(item.id)) continue;
      add(item);
      if (item.type === "group") for (const inside of itemsInGroup(from, item)) add(inside);
    }
  }
  const picked = [...chosen.values()].slice(0, MAX_ITEMS);
  if (picked.length === 0) return null;

  const left = Math.min(...picked.map((item) => item.x));
  const top = Math.min(...picked.map((item) => item.y));
  const bounds = boardBounds(to);
  const originX = bounds === null ? 0 : bounds.right + GAP;
  const originY = bounds === null ? 0 : bounds.top;

  const renamed = new Map(picked.map((item) => [item.id, newId(item.type)]));
  const put: BrainstormOp[] = picked.map((item) => ({
    type: "put",
    item: {
      ...item,
      id: renamed.get(item.id)!,
      x: Math.round(item.x - left + originX),
      y: Math.round(item.y - top + originY),
    },
  }));
  for (const link of from.links) {
    const a = renamed.get(link.from);
    const b = renamed.get(link.to);
    if (a !== undefined && b !== undefined) {
      put.push({ type: "link", link: { ...link, id: newId("note"), from: a, to: b } });
    }
  }
  return { put, sourceIds: picked.map((item) => item.id) };
}
