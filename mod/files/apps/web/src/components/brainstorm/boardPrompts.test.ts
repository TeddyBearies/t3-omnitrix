import { describe, expect, it } from "vite-plus/test";

import { DESIGN_MOVES, withNote } from "./boardPrompts";

describe("withNote", () => {
  const move = DESIGN_MOVES[0]!;

  it("puts what was typed ahead of the quick action", () => {
    expect(withNote(move, "  only the login screen  ").prompt).toBe(
      `only the login screen\n\n${move.prompt}`,
    );
  });

  it("leaves the action alone when nothing was typed", () => {
    expect(withNote(move, "   ")).toBe(move);
  });
});
