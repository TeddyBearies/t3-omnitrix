interface CheckpointFiles {
  readonly files: ReadonlyArray<{ readonly path: string }>;
}

interface TurnItemEntry {
  readonly item: {
    readonly type: string;
    readonly fileName?: string | undefined;
    readonly changes?:
      | ReadonlyArray<{ readonly path: string; readonly operation: string }>
      | undefined;
  };
}

const withSlashes = (path: string) => path.replaceAll("\\", "/");

/** A path as the workspace lists it, or null when it points somewhere else. */
function relativeTo(root: string, path: string): string | null {
  const base = withSlashes(root).replace(/\/+$/, "");
  let next = withSlashes(path);
  if (next.startsWith(`${base}/`)) next = next.slice(base.length + 1);
  else if (next.startsWith("/") || /^[a-z]:\//i.test(next)) return null;
  next = next.replace(/^(\.\/)+/, "");
  return next === "" || next.startsWith("../") ? null : next;
}

/**
 * The files a chat made or changed. Turn checkpoints catch anything written during a turn,
 * however it was written; the file tool calls also cover projects without git.
 */
export function collectChatFiles(
  root: string,
  checkpoints: ReadonlyArray<CheckpointFiles>,
  turnItems: ReadonlyArray<TurnItemEntry>,
): ReadonlySet<string> {
  const found = new Set<string>();
  const add = (path: string) => {
    const relative = relativeTo(root, path);
    if (relative !== null) found.add(relative);
  };
  for (const checkpoint of checkpoints) {
    for (const file of checkpoint.files) add(file.path);
  }
  for (const { item } of turnItems) {
    if (item.type !== "file_change") continue;
    if (item.changes === undefined || item.changes.length === 0) {
      if (item.fileName !== undefined) add(item.fileName);
      continue;
    }
    for (const change of item.changes) if (change.operation !== "delete") add(change.path);
  }
  return found;
}
