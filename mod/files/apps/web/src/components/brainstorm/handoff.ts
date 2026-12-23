/* oxlint-disable t3code/no-untranslated-copy -- every string here is a message or a file written for the model */
import type { BrainstormDoc } from "@t3tools/contracts";
import { boardText, cleanLine } from "@t3tools/shared/brainstormBoard";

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

/** The board as text, leaving out notes nobody wrote in. */
function notesText(doc: BrainstormDoc): string {
  const items = doc.items.filter(
    (item) => (item.type !== "note" && item.type !== "text") || item.text.trim() !== "",
  );
  const ids = new Set(items.map((item) => item.id));
  return boardText({
    ...doc,
    items,
    links: doc.links.filter((link) => ids.has(link.from) && ids.has(link.to)),
  });
}

export function handoffContext(input: {
  readonly title: string;
  readonly projectRoot: string;
  readonly designs: ReadonlyArray<{
    readonly kind: string;
    readonly title: string;
    readonly url: string;
  }>;
  readonly doc: BrainstormDoc;
  /** The project board's notes, for a chat's hand-off. */
  readonly projectDoc: BrainstormDoc | null;
}): string {
  const line = (design: { readonly title: string; readonly url: string }) =>
    `- ${cleanLine(design.title, 200)}: ${design.url}`;
  // Only MagicPath pages can be read as design code; anything else is just a page to know about.
  const designs = input.designs.filter(hasDesign).map(line);
  const pages = input.designs
    .filter((design) => design.kind !== "magicpath" || !isMagicPathUrl(design.url))
    .map(line);
  const projectNotes = input.projectDoc === null ? "" : notesText(input.projectDoc);
  return `${[
    `# ${cleanLine(input.title, 200)}: board context`,
    `Written by Omnitrix from the Brainstorm board. File paths are relative to ${input.projectRoot}.`,
    "## MagicPath boards",
    designs.join("\n") || "None.",
    ...(pages.length === 0 ? [] : ["## Other pages on the board", pages.join("\n")]),
    "## Notes",
    notesText(input.doc) || "Nothing on the notes board.",
    ...(projectNotes === "" ? [] : ["## Project notes", projectNotes]),
  ].join("\n\n")}\n`;
}

/**
 * What there is to build from. Omnitrix cannot see inside MagicPath, so a board that has left
 * the front page counts as a design.
 */
export function buildSources(
  doc: BrainstormDoc,
  designs: ReadonlyArray<{ readonly kind: string; readonly url: string }>,
) {
  return {
    notes: doc.items.filter((item) =>
      item.type === "note" || item.type === "text"
        ? item.text.trim() !== ""
        : item.type === "image" || item.type === "link" || item.type === "file",
    ).length,
    design: designs.some(hasDesign),
  };
}

const typedFirst = (note: string) => (note.trim() === "" ? "" : `${note.trim()}\n\n`);

/** What goes into the folder, whether or not it is built from straight away. */
const contents = (folder: string, contextPath: string) =>
  `The folder is ${folder}/. My notes and design links are already in ${contextPath}; read it first and leave it as it is.

1. The design itself: take the MagicPath screens and components that are selected on my open board, or all of them if nothing is selected, with everything each one needs to look and move the same. Read the real source with the MagicPath tools (magicpath://guide says how) and save the files exactly as returned under ${folder}/code/<component name>/: components, styles, animation code and any others they import. Save every image, SVG, font, sprite, video and animation file they use under ${folder}/assets/, downloading the linked ones. Never rebuild a design from a screenshot or a description. If there is no MagicPath design, skip this.
2. Copy any pictures the context lists into ${folder}/pictures/.
3. Write ${folder}/HANDOFF.md with these headings:
   - What we are building
   - Context and decisions: what we chose, what we turned down and why, and any limits
   - Storyboard: one numbered entry per screen, in the order a person meets them, with what it is for, what they see and do there, where each action leads, its empty, loading and error states, and its files in code/
   - Motion and assets: for each animation, what starts it, what moves, how long, the easing, whether it repeats and which file holds it; and where each asset is used
   - How it fits this project: where each piece goes, what existing code to reuse, and the packages needed
   - What to do: ordered steps, each with how to tell it is done. Use the plan we agreed if there is one.
   - Open questions

Write only what you know, and put anything you would have to guess under Open questions. If some code or an asset could not be read, say which at the top of HANDOFF.md.`;

const BUILD_RULE =
  'For every screen or component with files in code/, start from those files and their assets and change only what is needed to fit this project. Never recreate one from its description, and never swap an animation or artwork for a simpler one of your own. If the code or an asset of a designed piece could not be read, stop there and tell me. Follow "What to do" in order, tell me when each step is done, and ask me about any open question that blocks a step. When it runs, check that it looks and moves like the design and tell me anything that differs.';

/** Packs the design up without building it, to read over or to give to someone else. */
export function handoffPrompt(folder: string, contextPath: string, note = ""): string {
  return `${typedFirst(note)}Prepare a hand-off of what we designed, so that someone who has not read this chat, or another model, can build it from one folder. Do not build anything yet.

${contents(folder, contextPath)} Then tell me in a few lines what is in it.`;
}

/** "Build it": the hand-off and the build in one go. */
export function buildPrompt(folder: string, contextPath: string, note = ""): string {
  return `${typedFirst(note)}Build what we designed. First write the hand-off, then build from it without waiting for me.

${contents(folder, contextPath)}

4. Build it. ${BUILD_RULE}`;
}

/** For a chat that did not do the designing. */
export function handoffBuildPrompt(folderPath: string): string {
  return `Build from the hand-off in ${folderPath}/. Read HANDOFF.md first, then context.md. ${BUILD_RULE}`;
}
