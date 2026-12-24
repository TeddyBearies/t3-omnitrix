/**
 * Cuts a Playwright `ai` accessibility tree down to what can be clicked or typed into, so a
 * whole page fits where the full tree would be cut off. Headings stay to say which part is which.
 */

const ACTIONABLE = new Set([
  "button",
  "checkbox",
  "combobox",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);
const MAX_LABEL = 100;
const MAX_OPTIONS = 300;

interface Row {
  readonly indent: number;
  readonly role: string;
  /** The line without its bullet, boxes, cursor and the colon that opens its children. */
  readonly text: string;
  readonly ref: boolean;
  readonly pointer: boolean;
}

const parse = (line: string): Row | undefined => {
  const match = /^(\s*)- (.*)$/.exec(line);
  if (!match) return undefined;
  const content = match[2]!;
  return {
    indent: match[1]!.length,
    role: /^['"]?([^\s:['"]+)/.exec(content)?.[1] ?? "",
    text: content.replace(/ \[(?:box=[^\]]*|cursor=pointer)\]/g, "").replace(/:$/, ""),
    ref: content.includes("[ref="),
    pointer: content.includes("[cursor=pointer]"),
  };
};

/** The words a row carries itself: its accessible name or its inline text. */
const ownLabel = (row: Row) =>
  /^['"]?\S+ "((?:[^"\\]|\\.)*)"/.exec(row.text)?.[1] ??
  /^(?:\/placeholder|[^\s:]+(?: \[[^\]]*\])*): (.+)$/.exec(row.text)?.[1];

/** The rows below `start` that belong to it. */
const childrenOf = (rows: ReadonlyArray<Row>, start: number) => {
  let end = start + 1;
  while (end < rows.length && rows[end]!.indent > rows[start]!.indent) end++;
  return rows.slice(start + 1, end);
};

export const clickableTree = (tree: string, maxChars: number): string => {
  const rows = tree.split("\n").flatMap((line) => parse(line) ?? []);
  const kept: Array<string> = [];
  // Indents of the kept rows above this one: a pointer cursor is inherited by everything inside.
  const above: Array<number> = [];
  for (const [index, row] of rows.entries()) {
    while (above.length > 0 && above.at(-1)! >= row.indent) above.pop();
    if (row.role === "heading") {
      kept.push(`- ${row.text}`);
      continue;
    }
    const actionable = ACTIONABLE.has(row.role) || (row.pointer && above.length === 0);
    if (!actionable || !row.ref) continue;
    above.push(row.indent);
    const children = childrenOf(rows, index);
    let line = `- ${row.text}`;
    if (ownLabel(row) === undefined) {
      const label = children
        .filter((child) => child.role !== "/url")
        .flatMap((child) => ownLabel(child) ?? [])
        .join(" ")
        .slice(0, MAX_LABEL);
      if (label) line += ` "${label}"`;
    }
    // A native select's options have no refs; `select` needs their labels.
    const options = children
      .filter((child) => child.role === "option" && !child.ref)
      .flatMap((child) => ownLabel(child) ?? [])
      .join(", ");
    if (options) {
      line += ` options: ${options.length > MAX_OPTIONS ? `${options.slice(0, MAX_OPTIONS)}…` : options}`;
    }
    kept.push(line);
  }
  let size = 0;
  const fits = kept.findIndex((line) => (size += line.length + 1) > maxChars - 40);
  return fits === -1
    ? kept.join("\n")
    : [...kept.slice(0, fits), `(${kept.length - fits} more not shown)`].join("\n");
};
