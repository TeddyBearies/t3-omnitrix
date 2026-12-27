/**
 * The old free-form Brainstorm board read as text. The board is gone, but what people wrote on
 * it is carried into the brief, and these helpers are how it is read.
 */
import type { BrainstormBrief, BrainstormDoc, BrainstormItem } from "@t3tools/contracts";

/** One line, no control characters and no angle brackets: safe inside a prompt. */
export const cleanLine = (value: string, max: number) =>
  value
    .replace(/[\p{Cc}<>]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** Longer words keep their line breaks. */
export const cleanText = (value: string, max: number) =>
  value
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);

const centerInside = (item: BrainstormItem, group: BrainstormItem) => {
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  return cx >= group.x && cx <= group.x + group.w && cy >= group.y && cy <= group.y + group.h;
};

/** The smallest group a thing sits in, or `null`. A group never counts as inside itself. */
function groupOf(doc: BrainstormDoc, item: BrainstormItem): BrainstormItem | null {
  let best: BrainstormItem | null = null;
  for (const entry of doc.items) {
    if (entry.type !== "group" || entry.id === item.id || !centerInside(item, entry)) continue;
    // A bigger group inside a smaller one would loop; the smaller area wins.
    if (best === null || entry.w * entry.h < best.w * best.h) best = entry;
  }
  return best;
}

const label = (item: BrainstormItem) => {
  const text = cleanLine(item.text, 200);
  switch (item.type) {
    case "image":
      return `Image${text ? ` "${text}"` : ""}${item.path ? ` (file ${item.path})` : ""}`;
    case "link":
      return `Link${text ? ` "${text}"` : ""} ${item.url ?? ""}`.trim();
    case "file":
      return `File ${item.path ?? text}`;
    case "design":
      return `Design board${text ? ` "${text}"` : ""} ${item.url ?? ""}`.trim();
    case "draw":
      return "Drawing";
    default:
      return text;
  }
};

const star = (item: BrainstormItem) => (item.starred === true ? " (starred)" : "");

/** The whole board as plain text, groups and connections included. Positions are left out. */
export function boardText(doc: BrainstormDoc): string {
  const lines: string[] = [];
  const placed = new Set<string>();
  const groups = doc.items.filter((item) => item.type === "group");
  for (const group of groups) {
    placed.add(group.id);
    const inside = doc.items.filter((item) => groupOf(doc, item)?.id === group.id);
    lines.push("", cleanLine(group.text, 200) || "Group");
    for (const item of inside) {
      if (item.type === "group") continue;
      placed.add(item.id);
      lines.push(`- ${label(item)}${star(item)}`);
    }
  }
  const loose = doc.items.filter((item) => !placed.has(item.id));
  if (loose.length > 0) {
    if (groups.length > 0) lines.push("", "Not in a group");
    for (const item of loose) lines.push(`- ${label(item)}${star(item)}`);
  }
  const names = new Map(doc.items.map((item) => [item.id, label(item) || item.type]));
  if (doc.links.length > 0) {
    lines.push("", "Connections");
    for (const link of doc.links) {
      const text = link.label ? ` (${cleanLine(link.label, 80)})` : "";
      lines.push(`- ${names.get(link.from)} -> ${names.get(link.to)}${text}`);
    }
  }
  return lines.join("\n").trim();
}

export const EMPTY_BRIEF: BrainstormBrief = {
  what: "",
  who: "",
  must: "",
  avoid: "",
  questions: "",
  notes: "",
  files: [],
};

const BRIEF_HEADINGS = [
  ["what", "What we're making"],
  ["who", "Who it's for"],
  ["must", "Must have"],
  ["avoid", "Avoid"],
  ["questions", "Open questions"],
  ["notes", "Notes"],
] as const;

export const briefIsEmpty = (brief: BrainstormBrief) =>
  brief.files.length === 0 && BRIEF_HEADINGS.every(([key]) => brief[key].trim() === "");

/** A brief as text for a model or a file, or `""` when nothing is written. */
export function briefText(brief: BrainstormBrief): string {
  const parts = BRIEF_HEADINGS.flatMap(([key, heading]) => {
    const text = cleanText(brief[key], 16_000).replace(/[<>]+/g, " ");
    return text === "" ? [] : [`${heading}:\n${text}`];
  });
  if (brief.files.length > 0) {
    parts.push(`Files:\n${brief.files.map((file) => `- ${cleanLine(file, 1_024)}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

/** The project id in a MagicPath page link (or in a bare id), else `null`. */
export function magicPathProjectId(link: string): string | null {
  const trimmed = link.trim();
  if (/^\d{6,32}$/.test(trimmed)) return trimmed;
  // Typed the way it is shown, without "https://".
  const address = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!URL.canParse(address)) return null;
  const { hostname, pathname } = new URL(address);
  if (hostname !== "magicpath.ai" && !hostname.endsWith(".magicpath.ai")) return null;
  return /^\/(?:projects|files)\/(\d{6,32})(?:\/|$)/.exec(pathname)?.[1] ?? null;
}

export const magicPathProjectUrl = (projectId: string) =>
  `https://www.magicpath.ai/projects/${projectId}`;
