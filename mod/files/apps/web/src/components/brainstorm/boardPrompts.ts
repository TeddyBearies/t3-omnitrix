/* oxlint-disable t3code/no-untranslated-copy -- every string here is a message written for the model */
import type { BrainstormItem } from "@t3tools/contracts";
import { boardText } from "@t3tools/shared/brainstormBoard";
import { msg } from "gt-react";

export interface BoardMove {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  /** Planning happens in the chat's plan mode, so nothing is built yet. */
  readonly plan?: boolean;
}

const BOARD_RULE =
  "Put what you suggest on the board with the brainstorm_ideas tool instead of repeating it in your reply, then say in a line or two what you did.";

/** Optional shortcuts. Nothing on the board has to go through them. */
export const BOARD_MOVES: ReadonlyArray<BoardMove> = [
  {
    id: "ideas",
    label: msg("Add ideas"),
    prompt: `Read my board with brainstorm_context, then add a few new ideas that build on it and are not on it yet. ${BOARD_RULE}`,
  },
  {
    id: "sort",
    label: msg("Sort it out"),
    prompt: `Read my board with brainstorm_context. Group related notes under clear group titles and connect notes that depend on each other. Do not delete anything I wrote or starred. ${BOARD_RULE}`,
  },
  {
    id: "holes",
    label: msg("Poke holes"),
    prompt: `Read my board with brainstorm_context. Find the weak spots, risks and missing pieces, and add each as a note in a group called "Risks". ${BOARD_RULE}`,
  },
  {
    id: "plan",
    label: msg("Make a plan"),
    plan: true,
    prompt:
      "Read my board with brainstorm_context, favouring what I starred, and write a short plan for what to build: what to do first, what each step needs, and what could go wrong. Do not change any files yet.",
  },
];

const DESIGN_RULE =
  "Draw it on the open MagicPath board with the MagicPath tools, then say in a line or two what you did. If MagicPath is not available to you, say so and describe it instead.";

/** Shortcuts while MagicPath is the surface on screen. */
export const DESIGN_MOVES: ReadonlyArray<BoardMove> = [
  {
    id: "screens",
    label: msg("Draw screens"),
    prompt: `Sketch the main screens for what we are working on as frames on my open MagicPath board, using this project's visual style. If I have a sketch or a note selected there, work from it. ${DESIGN_RULE}`,
  },
  {
    id: "directions",
    label: msg("3 directions"),
    prompt: `Create three clearly different visual directions side by side on my open MagicPath board, then list the trade-offs in a few lines. ${DESIGN_RULE}`,
  },
  {
    id: "flow",
    label: msg("Map the flow"),
    prompt: `Lay out the user flow as connected screens on my open MagicPath board, starting from what my notes (brainstorm_context) and this project's specs say. ${DESIGN_RULE}`,
  },
  {
    id: "plan",
    label: msg("Make a plan"),
    plan: true,
    prompt:
      "Look at the MagicPath board I have open and my notes (brainstorm_context), favouring what I starred, and write a short plan for what to build: what to do first, what each step needs, and what could go wrong. Name each MagicPath component a step is built from. Do not change any files yet.",
  },
];

const about = (items: ReadonlyArray<BrainstormItem>) =>
  items.length === 0
    ? ""
    : `\n\nThe user has these items selected on the board (ids in brackets):\n${boardText({ items: [...items], links: [] })}`;

/** What the user typed, plus a note of what is selected, so "these" means something. */
export function askPrompt(text: string, selected: ReadonlyArray<BrainstormItem>): string {
  return `${text.trim()}${about(selected)}\n\nThe board is open beside this chat. ${BOARD_RULE}`;
}

/**
 * What the user typed while MagicPath is on screen. It goes as written: the turn's board note
 * already tells the model MagicPath is the main board, so the message stays the user's words.
 */
export function askDesignPrompt(text: string): string {
  return text.trim();
}

export function expandPrompt(item: BrainstormItem): string {
  return `Build on this note from my board: "${item.text.slice(0, 300)}" [${item.id}]. Add three to five more ideas, questions or next steps close to it, in the same group if it has one. ${BOARD_RULE}`;
}

export const SELECTION_MOVES: ReadonlyArray<BoardMove> = [
  { id: "more", label: msg("More like these"), prompt: "Add more ideas like the selected items." },
  {
    id: "group",
    label: msg("Group these"),
    prompt:
      "Put the selected items under a clear group title and connect any that depend on each other. Do not delete anything.",
  },
  {
    id: "weak",
    label: msg("Poke holes"),
    prompt:
      'What is weak or missing in the selected items? Add each point as a note in a group called "Risks".',
  },
  {
    id: "plan",
    label: msg("Plan from these"),
    plan: true,
    prompt: "Write a short plan to build the selected items. Do not change any files yet.",
  },
];

/** A quick action with whatever was typed alongside it, so those words are not lost. */
export function withNote(move: BoardMove, text: string): BoardMove {
  const note = text.trim();
  return note === "" ? move : { ...move, prompt: `${note}\n\n${move.prompt}` };
}
