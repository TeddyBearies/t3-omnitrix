/**
 * Trims Cua Driver's window listing to what an agent acts on. The driver renumbers rows on every
 * read, so rows keep the number they were first given, or a reused number would hit another button.
 */

const MAX_LINE = 240;
/** The driver's own notes around the rows. */
const NOTES =
  /^(window_id=|element_token for row|since[ =]|no change since|Invalidated snapshot|Screenshot|$)/;
const ROW = /^(\s*)- (?:\[(\d+)\] )?(.*)$/;
/** Where a row's bracketed details start. Windows may put the value or `password` first. */
const ATTRIBUTES =
  / \[(?:(?:id|help|actions|custom_actions|enabled|selected|expanded|focused|value)=|password[ \]])/;

export interface Row {
  /** What and where the row is: the same from one read to the next. */
  readonly key: string;
  readonly depth: number;
  /** The driver's number in this read, for rows that can be acted on. */
  readonly index: number | undefined;
  readonly text: string;
}

/** The numbers an agent knows one window's rows by. A number is never passed to another row. */
export interface Numbering {
  readonly ids: Map<string, number>;
  next: number;
}
export const numbering = (): Numbering => ({ ids: new Map(), next: 1 });

const compact = (body: string): string => {
  const at = body.search(ATTRIBUTES);
  let kept = body;
  if (at !== -1) {
    const attributes = body.slice(at);
    kept = body.slice(0, at);
    // A row with no name, value or label is only known by its identifier.
    if (/^(?:AX)?[A-Za-z]+$/.test(kept)) {
      const id = /[[ ]id=([^\s\]]+)/.exec(attributes)?.[1];
      if (id !== undefined && !id.startsWith("_NS")) kept += ` #${id}`;
    }
    // Windows keeps a field's value among the details.
    const value = /[[ ]value="(.*?)"(?=[ \]])/.exec(attributes)?.[1];
    if (value && !/[[ ]password[ \]]/.test(attributes)) kept += ` = "${value}"`;
    if (attributes.includes("enabled=false")) kept += " (disabled)";
    if (attributes.includes("selected=true")) kept += " (selected)";
  }
  kept = kept.replace(/ \(menus collapsed:.*$/, "").replace(/\bAX(?=[A-Z])/, "");
  return kept.length > MAX_LINE ? `${kept.slice(0, MAX_LINE)}…` : kept;
};

/** A row without its value, which is what changes. */
const identity = (body: string): string => {
  const role = body.split(" ", 1)[0]!;
  const at = body.search(ATTRIBUTES);
  const id = at === -1 ? undefined : /[[ ]id=([^\s\];]+)/.exec(body.slice(at))?.[1];
  if (id !== undefined && !id.startsWith("_NS")) return `${role}#${id}`;
  // A window is renamed by the document in it, and everything inside would be renumbered.
  if (role === "AXWindow" || role === "Window") return role;
  return (at === -1 ? body : body.slice(0, at)).replace(/ = "(?:[^"\\]|\\.)*"/, "");
};

export const parseTree = (read: string): ReadonlyArray<Row> => {
  const rows: Array<{ -readonly [K in keyof Row]: Row[K] }> = [];
  const inside: Array<Pick<Row, "key" | "depth">> = [];
  const seen = new Map<string, number>();
  for (const line of read.split("\n")) {
    if (NOTES.test(line.trim())) continue;
    const match = ROW.exec(line);
    if (match === null) {
      // The rest of a value that runs over several lines.
      const last = rows.at(-1);
      if (last !== undefined && last.text.length < MAX_LINE) {
        last.text = `${last.text} ${line.trim()}`.slice(0, MAX_LINE);
      }
      continue;
    }
    const depth = match[1]!.length;
    while (inside.length > 0 && inside.at(-1)!.depth >= depth) inside.pop();
    const own = `${inside.at(-1)?.key ?? ""}/${identity(match[3]!)}`;
    const nth = seen.get(own) ?? 0;
    seen.set(own, nth + 1);
    const key = `${own}~${nth}`;
    inside.push({ key, depth });
    rows.push({
      key,
      depth,
      index: match[2] === undefined ? undefined : Number(match[2]),
      text: compact(match[3]!),
    });
  }
  return rows;
};

const label = (numbers: Numbering, row: Row): string => {
  if (row.index === undefined) return row.text;
  let id = numbers.ids.get(row.key);
  if (id === undefined) numbers.ids.set(row.key, (id = numbers.next++));
  return `[${id}] ${row.text}`;
};

/** The whole window, or the rows matching `filter` with what they are inside. */
export const renderTree = (
  rows: ReadonlyArray<Row>,
  numbers: Numbering,
  filter?: string,
): string => {
  // Numbered in reading order first, so a filtered read gives the same numbers.
  const lines = rows.map((row) => `${" ".repeat(row.depth)}${label(numbers, row)}`);
  const wanted = filter?.toLowerCase();
  if (!wanted) return lines.join("\n");
  const keep = new Set<number>();
  const inside: Array<number> = [];
  for (const [at, row] of rows.entries()) {
    while (inside.length > 0 && rows[inside.at(-1)!]!.depth >= row.depth) inside.pop();
    inside.push(at);
    if (row.text.toLowerCase().includes(wanted)) for (const above of inside) keep.add(above);
  }
  return lines.filter((_, at) => keep.has(at)).join("\n");
};

/**
 * What differs from the rows read before: `+` new ones, `~` changed ones, and how many went.
 * `null` when nothing did.
 */
export const renderChanges = (
  before: ReadonlyArray<Row>,
  rows: ReadonlyArray<Row>,
  numbers: Numbering,
): string | null => {
  const old = new Map(before.map((row) => [row.key, row.text]));
  const changes = rows.flatMap((row) => {
    const line = label(numbers, row);
    const was = old.get(row.key);
    old.delete(row.key);
    if (was === undefined) return [`+ ${line}`];
    return was === row.text ? [] : [`~ ${line}`];
  });
  if (old.size > 0) changes.push(`(${old.size} removed)`);
  return changes.length === 0 ? null : changes.join("\n");
};

/** The driver's number for the row the agent calls `id`, in the read `rows` came from. */
export const driverIndex = (
  rows: ReadonlyArray<Row>,
  numbers: Numbering,
  id: number,
): number | undefined =>
  rows.find((row) => row.index !== undefined && numbers.ids.get(row.key) === id)?.index;
