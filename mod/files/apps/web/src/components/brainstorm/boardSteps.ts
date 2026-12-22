import type { BrainstormDoc } from "@t3tools/contracts";
import { msg } from "gt-react";

export type StepId = "note" | "drop" | "ask" | "connect" | "keep";

export interface BoardStep {
  readonly id: StepId;
  readonly title: string;
  readonly hint: string;
  readonly done: (doc: BrainstormDoc) => boolean;
}

/**
 * Suggestions, not stages: each ticks itself whenever it happens, in any order, and none of
 * them changes what the board lets you do.
 */
export const BOARD_STEPS: ReadonlyArray<BoardStep> = [
  {
    id: "note",
    title: msg("Put a thought down"),
    hint: msg("Double-click the board, or press N."),
    done: (doc) => doc.items.some((item) => item.type === "note" && item.fromAi !== true),
  },
  {
    id: "drop",
    title: msg("Drop something in"),
    hint: msg("A picture, a web link, a file or a design board."),
    done: (doc) =>
      doc.items.some((item) => ["image", "link", "file", "design", "draw"].includes(item.type)),
  },
  {
    id: "ask",
    title: msg("Ask the AI"),
    hint: msg("Type below. It adds notes you can move, edit or delete."),
    done: (doc) => doc.items.some((item) => item.fromAi === true),
  },
  {
    id: "connect",
    title: msg("Group and connect"),
    hint: msg("Drag a dot from one thing onto another, or press G."),
    done: (doc) => doc.links.length > 0 || doc.items.some((item) => item.type === "group"),
  },
  {
    id: "keep",
    title: msg("Star the keepers"),
    hint: msg("Then ask for a plan from them."),
    done: (doc) => doc.items.some((item) => item.starred === true),
  },
];
