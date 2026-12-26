import { msg } from "gt-react";

export interface BoardMove {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  /** Planning happens in the chat's plan mode, so nothing is built yet. */
  readonly plan?: boolean;
}

const DESIGN_RULE =
  "Draw it on the open MagicPath board with the MagicPath tools, then say in a line or two what you did. If MagicPath is not available to you, say so and describe it instead.";

/** Optional shortcuts. Nothing has to go through them. */
export const DESIGN_MOVES: ReadonlyArray<BoardMove> = [
  {
    id: "screens",
    label: msg("Draw screens"),
    prompt: `Sketch the main screens for what we are working on as frames on my open MagicPath board, using this project's visual style and the brief (brainstorm_context). If I have a sketch or a note selected there, work from it. ${DESIGN_RULE}`,
  },
  {
    id: "directions",
    label: msg("3 directions"),
    prompt: `Create three clearly different visual directions side by side on my open MagicPath board, then list the trade-offs in a few lines. ${DESIGN_RULE}`,
  },
  {
    id: "flow",
    label: msg("Map the flow"),
    prompt: `Lay out the user flow as connected screens on my open MagicPath board, starting from the brief (brainstorm_context) and this project's specs. ${DESIGN_RULE}`,
  },
  {
    id: "review",
    label: msg("Review marks"),
    prompt:
      "Look at the MagicPath board I have open for the marks I made: drawings, circles, arrows and sticky notes on or beside screens (get_canvas_context, then view only the screens they are on). If something is selected, review only that. List what you understand each mark to ask for, numbered, and ask about any you cannot read. Change nothing until I say yes. Then make only those changes and leave my marks where they are. Use as few MagicPath calls as you can.",
  },
  {
    id: "plan",
    label: msg("Make a plan"),
    plan: true,
    prompt:
      "Look at the MagicPath board I have open and the brief (brainstorm_context), and write a short plan for what to build: what to do first, what each step needs, and what could go wrong. Name each MagicPath component a step is built from. Do not change any files yet.",
  },
];

/** Asks the chat to fill the brief in from what has been said. */
export const DRAFT_BRIEF_PROMPT =
  "Fill in the Brainstorm brief from what we have said in this chat and what you know about this project. Read it first with brainstorm_context, keep what I wrote, and save it with brainstorm_brief. Put anything you would have to guess under open questions. Then tell me in two lines what you added.";

/** Asks the chat to put the app's own look on the project's MagicPath project. */
export const APP_LOOK_PROMPT =
  "Read this app's styles (theme, colours, fonts, spacing and its most used components), then draw one style screen on the project's MagicPath project that shows them, named \"App look\", so later designs match the app. Use the real values from the code. Tell me in a line what you drew.";

/** A quick action with whatever was typed alongside it, so those words are not lost. */
export function withNote(move: BoardMove, text: string): BoardMove {
  const note = text.trim();
  return note === "" ? move : { ...move, prompt: `${note}\n\n${move.prompt}` };
}
