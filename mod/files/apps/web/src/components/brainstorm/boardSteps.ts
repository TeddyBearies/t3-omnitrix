import { msg } from "gt-react";

export type StepId = "signin" | "draw" | "bring" | "note" | "keep";

export interface BoardStep {
  readonly id: StepId;
  readonly title: string;
  readonly hint: string;
  /** Whether the step has a "Try" shortcut. */
  readonly tryable: boolean;
}

/**
 * Suggestions, not stages: each ticks itself the first time it happens, anywhere and in any
 * order, and none of them changes what the pop-up lets you do.
 */
export const BOARD_STEPS: ReadonlyArray<BoardStep> = [
  {
    id: "signin",
    title: msg("Let the AI draw"),
    hint: msg("Sign in to MagicPath once. After that the AI draws on the board you see."),
    tryable: true,
  },
  {
    id: "draw",
    title: msg("Ask for a design"),
    hint: msg("Type below, or use a shortcut. Screens, directions, flows."),
    tryable: true,
  },
  {
    id: "bring",
    title: msg("Bring something in"),
    hint: msg("A screenshot, a spec or a clip from your project."),
    tryable: true,
  },
  {
    id: "note",
    title: msg("Jot a note"),
    hint: msg("Notes keeps thoughts, links and pictures beside the design."),
    tryable: true,
  },
  {
    id: "keep",
    title: msg("Keep what you like"),
    hint: msg("Save a snapshot to Artifacts, or send one to the chat."),
    tryable: false,
  },
];
