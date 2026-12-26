import { describe, expect, it } from "vite-plus/test";

import { boardMarks } from "./boardMarks";

const stroke = (x: number, y: number, width: number, height: number) => ({
  id: `stroke-${x}-${y}`,
  color: "#f00",
  width: 3,
  points: [],
  bounds: { x, y, width, height },
});

const marks = (...strokes: ReadonlyArray<ReturnType<typeof stroke>>) =>
  boardMarks({ elements: [], regions: [], strokes });

describe("boardMarks", () => {
  it("numbers separate marks in the order they were drawn", () => {
    expect(marks(stroke(300, 10, 40, 40), stroke(10, 10, 40, 40))).toEqual([
      { x: 300, y: 10, width: 40, height: 40 },
      { x: 10, y: 10, width: 40, height: 40 },
    ]);
  });

  it("gives one number to marks that touch, keeping the first one's place", () => {
    // A circle, something elsewhere, then an arrow head that joins the circle.
    expect(marks(stroke(0, 0, 50, 50), stroke(400, 400, 20, 20), stroke(55, 20, 30, 10))).toEqual([
      { x: 0, y: 0, width: 85, height: 50 },
      { x: 400, y: 400, width: 20, height: 20 },
    ]);
  });

  it("joins two marks that a third one bridges", () => {
    expect(marks(stroke(0, 0, 20, 20), stroke(100, 0, 20, 20), stroke(20, 0, 80, 20))).toEqual([
      { x: 0, y: 0, width: 120, height: 20 },
    ]);
  });

  it("has nothing to number when only a comment was written", () => {
    expect(marks()).toEqual([]);
  });
});
