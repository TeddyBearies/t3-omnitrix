import { describe, expect, it } from "vite-plus/test";

import {
  clampReserve,
  reserveAfterKey,
  reserveFromPointer,
  reserveSentence,
} from "./usageReserveEditing";

describe("usage reserve editing", () => {
  it("rounds to whole percents within 0 to 100", () => {
    expect([clampReserve(-4), clampReserve(33.4), clampReserve(33.5), clampReserve(180)]).toEqual([
      0, 33, 34, 100,
    ]);
    expect(clampReserve(Number.NaN)).toBe(0);
  });

  it("maps a pointer to a percent of the bar", () => {
    const rect = { left: 100, width: 200 };
    expect(reserveFromPointer(100, rect)).toBe(0);
    expect(reserveFromPointer(160, rect)).toBe(30);
    expect(reserveFromPointer(900, rect)).toBe(100);
    expect(reserveFromPointer(0, rect)).toBe(0);
    expect(reserveFromPointer(150, { left: 0, width: 0 })).toBe(0);
  });

  it("steps 1% by arrow and 5% with Shift, within bounds", () => {
    expect(reserveAfterKey("ArrowRight", false, 20)).toBe(21);
    expect(reserveAfterKey("ArrowLeft", false, 20)).toBe(19);
    expect(reserveAfterKey("ArrowRight", true, 20)).toBe(25);
    expect(reserveAfterKey("ArrowLeft", true, 3)).toBe(0);
    expect(reserveAfterKey("ArrowRight", true, 98)).toBe(100);
    expect(reserveAfterKey("a", false, 20)).toBeNull();
  });

  it("says what saving does", () => {
    expect(reserveSentence(0, [{ name: "A", left: 50 }])).toEqual({ kind: "none" });
    expect(reserveSentence(20, [{ name: "A", left: 100 }])).toEqual({
      kind: "pauses",
      value: 20,
      usable: 80,
    });
    expect(reserveSentence(20, [{ name: "A", left: 15 }])).toEqual({
      kind: "pausesNow",
      left: 15,
      names: [],
    });
    expect(reserveSentence(20, [{ name: "A", left: 20 }]).kind).toBe("pausesNow");
    expect(
      reserveSentence(20, [
        { name: "A", left: 90 },
        { name: "B", left: 10 },
        { name: "C", left: 5 },
      ]),
    ).toEqual({ kind: "pausesNow", left: 5, names: ["B", "C"] });
    expect(
      reserveSentence(20, [
        { name: "A", left: 90 },
        { name: "B", left: 40 },
      ]),
    ).toEqual({ kind: "pauses", value: 20, usable: null });
  });
});
