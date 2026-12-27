/* oxlint-disable t3code/no-untranslated-copy -- every string here is a message or a file written for the model */
import type { BrainstormBrief, BrainstormBuildColours } from "@t3tools/contracts";
import { briefIsEmpty, briefText, cleanLine } from "@t3tools/shared/brainstormBoard";

import { hasDesign, isMagicPathUrl } from "./brainstormBoards";

/**
 * A hand-off is one folder that someone who never saw the chat can build from: the design's
 * code, the storyboard, what to do and the context behind it. Omnitrix writes what it already
 * knows (context.md); the chat's agent adds what needs MagicPath or the conversation.
 */
export function handoffFolder(boardName: string | undefined, chatId: string | null): string {
  const slug = (boardName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (chatId === null) return `design-handoff/${slug || "project"}`;
  // Two boards can share a name, so a chat's folder also carries part of its id.
  return `design-handoff/${slug || "chat"}-${chatId.slice(0, 8)}`;
}

export function handoffContext(input: {
  readonly title: string;
  readonly projectRoot: string;
  readonly designs: ReadonlyArray<{
    readonly kind: string;
    readonly title: string;
    readonly url: string;
  }>;
  /** The MagicPath project this app is connected to, if it is. */
  readonly magicpath: string | null;
  readonly brief: BrainstormBrief;
  /** The project's brief, for a chat's hand-off. */
  readonly projectBrief: BrainstormBrief | null;
  /** How this board connects to the project, and what is still being discussed about it. */
  readonly connection?: string;
}): string {
  const line = (design: { readonly title: string; readonly url: string }) =>
    `- ${cleanLine(design.title, 200)}: ${design.url}`;
  // Only MagicPath pages can be read as design code; anything else is just a page to know about.
  const designs = input.designs.filter(hasDesign).map(line);
  const pages = input.designs
    .filter((design) => design.kind !== "magicpath" || !isMagicPathUrl(design.url))
    .map(line);
  const projectBrief = input.projectBrief === null ? "" : briefText(input.projectBrief);
  return `${[
    `# ${cleanLine(input.title, 200)}: design context`,
    `Written by Omnitrix from Brainstorm. File paths are relative to ${input.projectRoot}.`,
    ...(input.magicpath === null ? [] : [`MagicPath project: ${input.magicpath}`]),
    "## MagicPath boards",
    designs.join("\n") || "None.",
    ...(pages.length === 0 ? [] : ["## Other pages on the board", pages.join("\n")]),
    "## Brief",
    briefText(input.brief) || "No brief was written.",
    ...(projectBrief === "" ? [] : ["## Project brief", projectBrief]),
    ...(input.connection ? ["## How this connects to the project", input.connection] : []),
  ].join("\n\n")}\n`;
}

/**
 * What there is to build from. Omnitrix cannot see inside MagicPath, so a board that has left
 * the front page counts as a design.
 */
export function buildSources(
  brief: BrainstormBrief,
  designs: ReadonlyArray<{ readonly kind: string; readonly url: string }>,
) {
  return { brief: !briefIsEmpty(brief), design: designs.some(hasDesign) };
}

const typedFirst = (note: string) => (note.trim() === "" ? "" : `${note.trim()}\n\n`);

/** Screens Omnitrix has already saved, for the chat to copy from. */
export interface SavedScreens {
  /** The full path of the folder holding them. */
  readonly root: string;
  readonly screens: ReadonlyArray<{ readonly componentId: string; readonly name: string }>;
  /** What to do about colours and fonts the app does not already have. */
  readonly colours: BrainstormBuildColours | null;
}

const COLOURS: Record<BrainstormBuildColours, string> = {
  design:
    "Colours and fonts: keep the design's, on these screens only. Copy the theme values its code uses under a wrapper selector for these screens, and leave the rest of the app looking as it does.",
  "app-wide": "Colours and fonts: make the design's the whole app's theme.",
  app: "Colours and fonts: use the app's, not the design's. List that under \"Changed design files\".",
};

const designStep = (folder: string, saved: SavedScreens | null) => {
  if (saved === null) {
    return `1. The design itself: take the MagicPath screens and components that are selected on my open board, or all of them if nothing is selected, with everything each one needs to look and move the same. Read each one's real source with get_component_code_context (magicpath://guide says how). Omnitrix keeps every file MagicPath sends, exactly as sent, in the project folder under .omnitrix/brainstorm/source/<component id>/files/, with the pictures and fonts it could download in assets/. Copy from there with cp into ${folder}/code/<component name>/ (assets into ${folder}/assets/); do not retype a file. Only if a file is not there, save it yourself exactly as returned, and download what it links to. Never rebuild a design from a screenshot or a description. If there is no MagicPath design, skip this.`;
  }
  const list = saved.screens
    .map(
      (screen) => `   - ${cleanLine(screen.name, 100)}: ${saved.root}/${screen.componentId}/files/`,
    )
    .join("\n");
  return `1. The design itself: Omnitrix has already saved the exact files MagicPath sent for the screens I chose.
${list}
   Those are the screens, all of them and no others. Copy their files with cp into ${folder}/code/<screen name>/ (assets into ${folder}/assets/). Do not read these designs from MagicPath again, and do not retype a file. Their src/index.css and src/App.tsx are only the design's preview: take colours, fonts and animations from them, and do not copy them over the app's.${saved.colours === null ? "" : `\n   ${COLOURS[saved.colours]}`}`;
};

/** What goes into the folder, whether or not it is built from straight away. */
const contents = (folder: string, contextPath: string, saved: SavedScreens | null) =>
  `The folder is ${folder}/. My brief and design links are already in ${contextPath}; read it first and leave it as it is.

${designStep(folder, saved)}
2. Copy any files the context lists into ${folder}/files/.
3. Write ${folder}/HANDOFF.md with these headings:
   - What we are building
   - Context and decisions: what we chose, what we turned down and why, and any limits
   - Storyboard: one numbered entry per screen, in the order a person meets them, with what it is for, what they see and do there, where each action leads, its empty, loading and error states, and its files in code/
   - Motion and assets: for each animation, what starts it, what moves, how long, the easing, whether it repeats and which file holds it; and where each asset is used
   - How it fits this project: where each piece goes, what existing code to reuse, and the packages needed
   - What to do: ordered steps, each with how to tell it is done. Use the plan we agreed if there is one.
   - Open questions

Write only what you know, and put anything you would have to guess under Open questions. If some code or an asset could not be read, say which at the top of HANDOFF.md.`;

const buildRule = (folder: string) =>
  `For every screen or component with files in code/, copy those files and their assets into the project with cp, make the app actually use them, and change only what is needed to fit them. Never recreate one from its description, and never swap an animation or artwork for a simpler one of your own. If the code or an asset of a designed piece could not be read, stop there and tell me. After building, run brainstorm_check_build with handoff "${folder}" if you have it: every line should come back "same" or "formatted". "unused" means a file was copied but nothing loads it, so wire it in. Put back anything that should not differ, list each deliberate change with its reason under a "Changed design files" heading in HANDOFF.md (I am shown those), and tell me the result. Follow "What to do" in order, tell me when each step is done, and ask me about any open question that blocks a step. When it runs, check that it looks and moves like the design and tell me anything that differs.`;

/** Packs the design up without building it, to read over or to give to someone else. */
export function handoffPrompt(
  folder: string,
  contextPath: string,
  note = "",
  saved: SavedScreens | null = null,
): string {
  return `${typedFirst(note)}Prepare a hand-off of what we designed, so that someone who has not read this chat, or another model, can build it from one folder. Do not build anything yet.

${contents(folder, contextPath, saved)} Then tell me in a few lines what is in it.`;
}

/** "Build it": the hand-off and the build in one go. */
export function buildPrompt(
  folder: string,
  contextPath: string,
  note = "",
  saved: SavedScreens | null = null,
): string {
  return `${typedFirst(note)}Build what we designed. First write the hand-off, then build from it without waiting for me.

${contents(folder, contextPath, saved)}

4. Build it. ${buildRule(folder)}`;
}

/** For a chat that did not do the designing. `folder` is the hand-off's path in the project. */
export function handoffBuildPrompt(folderPath: string, folder: string): string {
  return `Build from the hand-off in ${folderPath}/. Read HANDOFF.md first, then context.md. ${buildRule(folder)}`;
}
