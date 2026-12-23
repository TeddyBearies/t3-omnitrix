import type { BrainstormDoc, BrainstormItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { planNotesTransfer } from "./boardTransfer";

const item = (id: string, patch: Partial<BrainstormItem> = {}): BrainstormItem => ({
  id,
  type: "note",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  text: id,
  ...patch,
});

let counter = 0;
const newId = (kind: string) => `${kind}-new-${(counter += 1)}`;

describe("planNotesTransfer", () => {
  it("copies everything when nothing is chosen, keeping layout and connections", () => {
    const from: BrainstormDoc = {
      items: [item("a", { x: 300, y: 200 }), item("b", { x: 500, y: 200 })],
      links: [{ id: "l", from: "a", to: "b" }],
    };
    const to: BrainstormDoc = { items: [item("z", { x: 0, y: 0, w: 200 })], links: [] };
    const plan = planNotesTransfer(from, to, null, newId)!;
    const puts = plan.put.filter((op) => op.type === "put");
    expect(puts).toHaveLength(2);
    expect(plan.sourceIds).toEqual(["a", "b"]);
    const [first, second] = puts.map((op) => (op.type === "put" ? op.item : null)!);
    // Lands to the right of what is already there, with the same spacing.
    expect(first!.x).toBe(260);
    expect(second!.x - first!.x).toBe(200);
    expect(first!.id).not.toBe("a");
    const links = plan.put.filter((op) => op.type === "link");
    expect(links).toHaveLength(1);
    const link = links[0]!;
    expect(link.type === "link" && [link.link.from, link.link.to]).toEqual([first!.id, second!.id]);
  });

  it("takes a chosen group with what sits inside it, and skips design cards", () => {
    const from: BrainstormDoc = {
      items: [
        item("g", { type: "group", x: 0, y: 0, w: 400, h: 400 }),
        item("in", { x: 50, y: 50 }),
        item("out", { x: 900, y: 900 }),
        item("d", { type: "design", x: 60, y: 60, ref: "board" }),
      ],
      links: [],
    };
    const plan = planNotesTransfer(from, { items: [], links: [] }, ["g"], newId)!;
    expect(plan.sourceIds.toSorted()).toEqual(["g", "in"]);
  });

  it("returns null when there is nothing to copy", () => {
    expect(
      planNotesTransfer({ items: [], links: [] }, { items: [], links: [] }, null, newId),
    ).toBeNull();
    const onlyDesign: BrainstormDoc = { items: [item("d", { type: "design" })], links: [] };
    expect(planNotesTransfer(onlyDesign, { items: [], links: [] }, null, newId)).toBeNull();
  });
});
