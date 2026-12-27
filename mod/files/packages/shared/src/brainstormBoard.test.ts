import type { BrainstormDoc, BrainstormItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { boardText, cleanLine, magicPathProjectId } from "./brainstormBoard.ts";

const note = (
  id: string,
  x: number,
  y: number,
  extra: Partial<BrainstormItem> = {},
): BrainstormItem => ({ id, type: "note", x, y, w: 100, h: 60, text: id, ...extra });

describe("brainstormBoard", () => {
  it("reads an old board with its groups, stars and connections", () => {
    const doc: BrainstormDoc = {
      items: [
        { id: "g", type: "group", x: 0, y: 0, w: 400, h: 300, text: "Plans" },
        note("Monthly", 20, 40, { starred: true }),
        note("Loose", 900, 900),
      ],
      links: [{ id: "l", from: "Monthly", to: "Loose", label: "leads to" }],
    };
    expect(boardText(doc)).toBe(
      "Plans\n- Monthly (starred)\n\nNot in a group\n- Loose\n\nConnections\n- Monthly -> Loose (leads to)",
    );
  });

  it("keeps a line safe to put in a prompt", () => {
    expect(cleanLine(" <My>\nboard ", 200)).toBe("My board");
  });
});

describe("magicPathProjectId", () => {
  it("reads a project link however it was typed", () => {
    for (const link of [
      "123456789",
      "magicpath.ai/projects/123456789",
      "www.magicpath.ai/files/123456789",
      "https://www.magicpath.ai/projects/123456789/edit",
    ]) {
      expect(magicPathProjectId(link)).toBe("123456789");
    }
  });

  it("takes nothing that is not MagicPath's", () => {
    for (const link of [
      "evil.com/projects/123456789",
      "https://magicpath.ai.evil.com/projects/123456789",
      "file:///projects/123456789",
      "javascript:alert(1)",
      "magicpath.ai/projects/12",
      "",
    ]) {
      expect(magicPathProjectId(link)).toBeNull();
    }
  });
});
