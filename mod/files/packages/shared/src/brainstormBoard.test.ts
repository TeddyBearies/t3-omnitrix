import type { BrainstormDoc, BrainstormItem, BrainstormOp } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyBoardOps,
  boardOutline,
  boardText,
  groupOf,
  inverseBoardOps,
  itemsInGroup,
} from "./brainstormBoard.ts";

const note = (id: string, x: number, y: number, extra: Partial<BrainstormItem> = {}): BrainstormItem => ({
  id,
  type: "note",
  x,
  y,
  w: 100,
  h: 60,
  text: id,
  ...extra,
});
const group: BrainstormItem = { id: "g", type: "group", x: 0, y: 0, w: 400, h: 300, text: "Plans" };

describe("brainstormBoard", () => {
  it("cleans what is kept, and skips what is already gone", () => {
    const doc = applyBoardOps(null, [
      { type: "put", item: note("a", 0, 0, { text: "  Line one\nline two  ", w: 1, h: 99_999 }) },
      { type: "put", item: { ...note("l", 0, 0), type: "link", url: "javascript:alert(1)" } },
      { type: "put", item: { ...note("f", 0, 0), type: "file", path: "../../etc/passwd" } },
      { type: "patch", id: "missing", x: 5 },
      { type: "link", link: { id: "x", from: "a", to: "nowhere" } },
      { type: "name", name: " <My> board " },
    ]);
    const a = doc.items.find((item) => item.id === "a");
    expect(a?.text).toBe("Line one\nline two");
    expect(a?.w).toBe(24);
    expect(a?.h).toBe(6000);
    expect(doc.items.find((item) => item.id === "l")?.url).toBeUndefined();
    expect(doc.items.find((item) => item.id === "f")?.path).toBeUndefined();
    expect(doc.links).toEqual([]);
    expect(doc.name).toBe("My board");
  });

  it("removes an item with its connections and refuses duplicate or self connections", () => {
    const base: BrainstormDoc = applyBoardOps(null, [
      { type: "put", item: note("a", 0, 0) },
      { type: "put", item: note("b", 200, 0) },
      { type: "link", link: { id: "l1", from: "a", to: "b" } },
      { type: "link", link: { id: "l2", from: "a", to: "b" } },
      { type: "link", link: { id: "l3", from: "a", to: "a" } },
    ]);
    expect(base.links.map((link) => link.id)).toEqual(["l1"]);
    expect(applyBoardOps(base, [{ type: "remove", ids: ["b"] }]).links).toEqual([]);
  });

  it("knows what sits inside a group, and which group is the smallest around a thing", () => {
    const inner = { ...group, id: "g2", x: 10, y: 10, w: 200, h: 150, text: "Inner" };
    const doc: BrainstormDoc = {
      items: [group, inner, note("in", 20, 20), note("out", 900, 900)],
      links: [],
    };
    expect(groupOf(doc, doc.items[2]!)?.id).toBe("g2");
    expect(groupOf(doc, doc.items[3]!)).toBeNull();
    expect(itemsInGroup(doc, group).map((item) => item.id).toSorted()).toEqual(["g2", "in"]);
    const text = boardText(doc);
    expect(text).toContain("Inner [g2]");
    expect(text).toContain("Not in a group");
    expect(boardOutline("Board", doc)).toContain("2 groups");
  });

  it("puts everything back as it was when the inverse runs", () => {
    const start: BrainstormDoc = applyBoardOps(null, [
      { type: "put", item: note("a", 0, 0, { starred: true }) },
      { type: "put", item: note("b", 200, 0) },
      { type: "link", link: { id: "l1", from: "a", to: "b" } },
      { type: "name", name: "One" },
    ]);
    const ops: BrainstormOp[] = [
      { type: "patch", id: "a", x: 50, starred: false, text: "changed" },
      { type: "put", item: note("c", 5, 5) },
      { type: "remove", ids: ["b"] },
      { type: "name", name: "Two" },
    ];
    const changed = applyBoardOps(start, ops);
    expect(changed).not.toEqual(start);
    const back = applyBoardOps(changed, inverseBoardOps(start, ops));
    expect(back.name).toBe("One");
    expect(back.items.map((item) => item.id).toSorted()).toEqual(["a", "b"]);
    expect(back.items.find((item) => item.id === "a")).toMatchObject({ x: 0, text: "a", starred: true });
    expect(back.links.map((link) => link.id)).toEqual(["l1"]);
  });
});
