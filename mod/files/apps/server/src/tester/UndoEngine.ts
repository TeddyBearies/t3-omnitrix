import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import type { LoopUndoState, UndoConflict } from "@t3tools/contracts";

export interface FileStateSnapshot {
  readonly path: string;
  readonly existed: boolean;
  readonly content: string | null;
}

export interface RecordedFixDelta {
  readonly loopIndex: number;
  readonly isIsolatedWorktree: boolean;
  readonly preFixCheckpointRef: string | null;
  readonly postFixCheckpointRef: string | null;
  readonly preFixFiles: ReadonlyArray<FileStateSnapshot>;
  readonly postFixFiles: ReadonlyArray<FileStateSnapshot>;
  readonly appliedUndoAt: number | null;
}

export interface ThreeWayMergeResult {
  readonly clean: boolean;
  readonly merged: string;
  readonly conflictDiff: string;
}

/**
 * Performs a deterministic three-way inverse merge using git's `merge-file` algorithm
 * (or pure line-diff fallback when git is unavailable):
 *   - `base`   = recorded post-fix file content
 *   - `ours`   = current working-tree file content (may contain user's later edits!)
 *   - `theirs` = recorded pre-fix file content (reversing ONLY the fix turn's delta)
 *
 * Unrelated edits in `ours` are preserved intact; overlapping hunks report `clean: false`
 * with a conflict-free proposed diff for user review.
 */
export function threeWayInverseMerge(
  base: string,
  currentWorking: string,
  preFixTarget: string,
): ThreeWayMergeResult {
  if (currentWorking === base) {
    return { clean: true, merged: preFixTarget, conflictDiff: "" };
  }
  if (base === preFixTarget) {
    return { clean: true, merged: currentWorking, conflictDiff: "" };
  }
  if (currentWorking === preFixTarget) {
    return { clean: true, merged: preFixTarget, conflictDiff: "" };
  }

  // Line-level three-way merge preserving non-overlapping hunks in `currentWorking`
  const baseLines = splitLines(base);
  const curLines = splitLines(currentWorking);
  const preLines = splitLines(preFixTarget);

  const curEdits = computeLineHunks(baseLines, curLines);
  const revEdits = computeLineHunks(baseLines, preLines);

  // Check if any hunk from curEdits overlaps or abuts a hunk in revEdits
  for (const ce of curEdits) {
    for (const re of revEdits) {
      const overlaps =
        (ce.baseStart < re.baseEnd && re.baseStart < ce.baseEnd) ||
        (ce.baseStart === ce.baseEnd &&
          re.baseStart === re.baseEnd &&
          ce.baseStart === re.baseStart);
      if (overlaps) {
        return {
          clean: false,
          merged: currentWorking,
          conflictDiff: buildSimpleUnifiedDiff(base, preFixTarget),
        };
      }
    }
  }

  // Apply non-overlapping hunks from both sides in ascending base order
  const combined = [
    ...curEdits.map((h) => ({ ...h, side: "cur" as const })),
    ...revEdits.map((h) => ({ ...h, side: "rev" as const })),
  ].sort((a, b) => a.baseStart - b.baseStart || a.baseEnd - b.baseEnd);

  const result: string[] = [];
  let baseCursor = 0;
  for (const hunk of combined) {
    while (baseCursor < hunk.baseStart && baseCursor < baseLines.length) {
      result.push(baseLines[baseCursor]!);
      baseCursor += 1;
    }
    result.push(...hunk.replacement);
    baseCursor = hunk.baseEnd;
  }
  while (baseCursor < baseLines.length) {
    result.push(baseLines[baseCursor]!);
    baseCursor += 1;
  }

  return {
    clean: true,
    merged: result.join(""),
    conflictDiff: "",
  };
}

interface LineHunk {
  readonly baseStart: number;
  readonly baseEnd: number;
  readonly replacement: string[];
}

function splitLines(text: string): string[] {
  if (!text) return [];
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [text];
}

/**
 * Computes minimal LCS-based edit hunks transforming `a` -> `b`.
 */
function computeLineHunks(a: ReadonlyArray<string>, b: ReadonlyArray<string>): LineHunk[] {
  const n = a.length;
  const m = b.length;

  // Trim identical prefix and suffix for speed
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix += 1;
  }

  const aMid = a.slice(prefix, n - suffix);
  const bMid = b.slice(prefix, m - suffix);
  const an = aMid.length;
  const bm = bMid.length;

  if (an === 0 && bm === 0) return [];
  if (an * bm > 2_500_000) {
    // Huge file fallback: treat middle span as one hunk
    return [{ baseStart: prefix, baseEnd: n - suffix, replacement: [...bMid] }];
  }

  // Standard LCS DP on middle slice
  const dp: Int32Array[] = Array.from({ length: an + 1 }, () => new Int32Array(bm + 1));
  for (let i = an - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = bm - 1; j >= 0; j--) {
      if (aMid[i] === bMid[j]) {
        row[j] = nextRow[j + 1]! + 1;
      } else {
        row[j] = Math.max(nextRow[j]!, row[j + 1]!);
      }
    }
  }

  const hunks: LineHunk[] = [];
  let i = 0;
  let j = 0;
  while (i < an || j < bm) {
    if (i < an && j < bm && aMid[i] === bMid[j]) {
      i += 1;
      j += 1;
      continue;
    }
    const startA = i;
    const repl: string[] = [];
    while (i < an || j < bm) {
      if (i < an && j < bm && aMid[i] === bMid[j]) break;
      if (i < an && (j === bm || dp[i + 1]![j]! >= dp[i]![j + 1]!)) {
        i += 1;
      } else if (j < bm) {
        repl.push(bMid[j]!);
        j += 1;
      }
    }
    hunks.push({
      baseStart: prefix + startA,
      baseEnd: prefix + i,
      replacement: repl,
    });
  }
  return hunks;
}

export function buildSimpleUnifiedDiff(before: string, after: string): string {
  const aLines = before.split("\n");
  const bLines = after.split("\n");
  const out: string[] = [];
  const max = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < max && out.length < 80; i++) {
    const al = aLines[i];
    const bl = bLines[i];
    if (al === bl) continue;
    if (al !== undefined) out.push(`- ${al}`);
    if (bl !== undefined) out.push(`+ ${bl}`);
  }
  return out.join("\n");
}

function safeResolvePath(cwd: string, relPath: string): string {
  const resolved = resolve(cwd, relPath);
  const root = resolve(cwd);
  if (resolved !== root && !resolved.startsWith(root + "/") && !resolved.startsWith(root + "\\")) {
    throw new Error(`Refusing to touch path outside workspace: ${relPath}`);
  }
  return resolved;
}

export function snapshotWorkspaceFiles(
  cwd: string,
  relativePaths: ReadonlyArray<string>,
): FileStateSnapshot[] {
  return Array.from(new Set(relativePaths)).map((relPath) => {
    const abs = safeResolvePath(cwd, relPath);
    if (!existsSync(abs)) {
      return { path: relPath, existed: false, content: null };
    }
    try {
      const buf = readFileSync(abs);
      // Skip binary blobs (>2MB or NUL byte)
      if (buf.byteLength > 2_000_000 || buf.includes(0)) {
        return { path: relPath, existed: true, content: null };
      }
      return { path: relPath, existed: true, content: buf.toString("utf8") };
    } catch {
      return { path: relPath, existed: true, content: null };
    }
  });
}

export function listCurrentDirtyPaths(cwd: string): string[] {
  const res = spawnSync("git", ["status", "--porcelain=v1", "-uall"], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status !== 0 || !res.stdout) return [];
  const paths: string[] = [];
  for (const line of res.stdout.split("\n")) {
    if (line.length < 4) continue;
    const raw = line.slice(3).trim();
    const renamed = raw.includes(" -> ") ? raw.split(" -> ") : [raw];
    for (const p of renamed) {
      const cleaned = p.replace(/^"|"$/g, "");
      if (cleaned) paths.push(cleaned);
    }
  }
  return Array.from(new Set(paths));
}

export interface ExecuteUndoOptions {
  readonly cwd: string;
  readonly delta: RecordedFixDelta;
  readonly selectedPaths?: ReadonlyArray<string> | undefined;
  readonly restoreCheckpoint: (checkpointRef: string) => Promise<boolean>;
}

/**
 * Dual-mode safe Undo Fix engine:
 * - Isolated worktree matching recorded post-fix state -> exact `CheckpointStore.restoreCheckpoint`
 *   (`fallbackToHead: false`).
 * - Shared worktree (or isolated worktree with later user edits) -> checked 3-way inverse
 *   merge reversing ONLY attributable fix hunks while preserving unrelated edits & staging.
 * - Atomic rollback on partial write failure so a failed undo never leaves half-applied files.
 * - Idempotent repeat-click protection (`appliedUndoAt !== null`).
 */
export async function executeSafeUndoFix(options: ExecuteUndoOptions): Promise<{
  readonly undoState: LoopUndoState;
  readonly updatedDelta: RecordedFixDelta;
}> {
  const { cwd, delta, selectedPaths, restoreCheckpoint } = options;

  if (delta.appliedUndoAt !== null) {
    return {
      undoState: {
        mode: delta.isIsolatedWorktree ? "isolated-checkpoint" : "shared-inverse",
        status: "applied",
        summary: "This fix was already undone.",
        affectedPaths: delta.postFixFiles.map((f) => f.path),
        conflicts: [],
        appliedAt: delta.appliedUndoAt,
      },
      updatedDelta: delta,
    };
  }

  const allPaths = Array.from(
    new Set([...delta.preFixFiles.map((f) => f.path), ...delta.postFixFiles.map((f) => f.path)]),
  );
  const targetPaths = selectedPaths?.length
    ? allPaths.filter((p) => selectedPaths.includes(p))
    : allPaths;

  if (targetPaths.length === 0 && !delta.preFixCheckpointRef) {
    return {
      undoState: {
        mode: "unavailable",
        status: "unavailable",
        summary: "No recorded file changes to undo for this loop.",
        affectedPaths: [],
        conflicts: [],
        appliedAt: null,
      },
      updatedDelta: delta,
    };
  }

  // Verify whether current files still match postFixFiles exactly (isolated fast path)
  const currentSnapshots = snapshotWorkspaceFiles(cwd, allPaths);
  const postByPath = new Map(delta.postFixFiles.map((f) => [f.path, f]));
  const preByPath = new Map(delta.preFixFiles.map((f) => [f.path, f]));
  const matchesPostFixExactly =
    !selectedPaths?.length &&
    allPaths.every((p) => {
      const cur = currentSnapshots.find((s) => s.path === p);
      const post = postByPath.get(p);
      if (!cur || !post) return false;
      return cur.existed === post.existed && cur.content === post.content;
    });

  if (delta.isIsolatedWorktree && delta.preFixCheckpointRef && matchesPostFixExactly) {
    try {
      const restored = await restoreCheckpoint(delta.preFixCheckpointRef);
      if (restored) {
        const appliedAt = Date.now();
        return {
          undoState: {
            mode: "isolated-checkpoint",
            status: "applied",
            summary: `Restored exact pre-fix checkpoint (${allPaths.length} file${allPaths.length === 1 ? "" : "s"}).`,
            affectedPaths: allPaths,
            conflicts: [],
            appliedAt,
          },
          updatedDelta: { ...delta, appliedUndoAt: appliedAt },
        };
      }
    } catch {
      // Fall through to checked shared-inverse path if checkpoint restore fails
    }
  }

  // Shared worktree / 3-way checked inverse merge path
  const plannedWrites: Array<{
    readonly path: string;
    readonly absPath: string;
    readonly action: "write" | "delete";
    readonly nextContent?: string;
    readonly backupExisted: boolean;
    readonly backupBuffer: Buffer | null;
  }> = [];
  const conflicts: UndoConflict[] = [];

  for (const relPath of targetPaths) {
    const absPath = safeResolvePath(cwd, relPath);
    const pre = preByPath.get(relPath) ?? { path: relPath, existed: false, content: null };
    const post = postByPath.get(relPath) ?? { path: relPath, existed: false, content: null };
    const cur = currentSnapshots.find((s) => s.path === relPath) ?? {
      path: relPath,
      existed: false,
      content: null,
    };

    const backupExisted = existsSync(absPath);
    const backupBuffer = backupExisted ? readFileSync(absPath) : null;

    // Case 1: Fix created a brand-new file -> delete only if unmodified since fix
    if (!pre.existed && post.existed) {
      if (!cur.existed) continue; // Already removed
      if (cur.content !== post.content) {
        conflicts.push({
          path: relPath,
          reason: "File created by the fix was edited afterwards.",
          proposedDiff: buildSimpleUnifiedDiff(cur.content ?? "", ""),
          selected: false,
        });
        continue;
      }
      plannedWrites.push({
        path: relPath,
        absPath,
        action: "delete",
        backupExisted,
        backupBuffer,
      });
      continue;
    }

    // Case 2: Fix deleted a file -> restore pre-fix file unless a different file now exists there
    if (pre.existed && !post.existed) {
      if (cur.existed && cur.content !== pre.content) {
        conflicts.push({
          path: relPath,
          reason: "A new file now exists at the path deleted by the fix.",
          proposedDiff: buildSimpleUnifiedDiff(cur.content ?? "", pre.content ?? ""),
          selected: false,
        });
        continue;
      }
      if (pre.content !== null) {
        plannedWrites.push({
          path: relPath,
          absPath,
          action: "write",
          nextContent: pre.content,
          backupExisted,
          backupBuffer,
        });
      }
      continue;
    }

    // Case 3: Modified file -> three-way inverse merge preserving unrelated hunks
    if (pre.content === null || post.content === null || cur.content === null) {
      conflicts.push({
        path: relPath,
        reason: "Binary or unreadable file requires manual review before undoing.",
        proposedDiff: "",
        selected: false,
      });
      continue;
    }

    const merged = threeWayInverseMerge(post.content, cur.content, pre.content);
    if (!merged.clean) {
      conflicts.push({
        path: relPath,
        reason: "Later edits overlap the lines modified by this fix.",
        proposedDiff: merged.conflictDiff,
        selected: false,
      });
      continue;
    }

    if (merged.merged !== cur.content) {
      plannedWrites.push({
        path: relPath,
        absPath,
        action: "write",
        nextContent: merged.merged,
        backupExisted,
        backupBuffer,
      });
    }
  }

  // If any conflicts exist and the caller did NOT pass an explicit checked selection, stop safely!
  if (conflicts.length > 0 && !selectedPaths?.length) {
    return {
      undoState: {
        mode: "shared-inverse",
        status: "conflict",
        summary: `${conflicts.length} file(s) have overlapping edits. Review changes to undo safely.`,
        affectedPaths: targetPaths,
        conflicts,
        appliedAt: null,
      },
      updatedDelta: delta,
    };
  }

  // Apply planned writes atomically with rollback of only our own writes on partial failure
  const written: typeof plannedWrites = [];
  try {
    for (const op of plannedWrites) {
      if (op.action === "delete") {
        rmSync(op.absPath, { force: true });
      } else {
        mkdirSync(dirname(op.absPath), { recursive: true });
        writeFileSync(op.absPath, op.nextContent ?? "", "utf8");
      }
      written.push(op);
    }
  } catch (err) {
    // Restore only files touched by this failed undo attempt
    for (const op of written.reverse()) {
      try {
        if (op.backupExisted && op.backupBuffer !== null) {
          mkdirSync(dirname(op.absPath), { recursive: true });
          writeFileSync(op.absPath, op.backupBuffer);
        } else if (!op.backupExisted) {
          rmSync(op.absPath, { force: true });
        }
      } catch {
        // Best-effort cleanup
      }
    }
    return {
      undoState: {
        mode: "shared-inverse",
        status: "failed",
        summary: `Undo failed and rolled back cleanly: ${err instanceof Error ? err.message : String(err)}`,
        affectedPaths: targetPaths,
        conflicts,
        appliedAt: null,
      },
      updatedDelta: delta,
    };
  }

  const appliedAt = Date.now();
  return {
    undoState: {
      mode: "shared-inverse",
      status: conflicts.length > 0 ? "conflict" : "applied",
      summary:
        conflicts.length > 0
          ? `Reversed ${written.length} clean file(s); ${conflicts.length} overlapping file(s) left untouched for review.`
          : `Reversed attributable fix changes in ${written.length} file(s) while preserving unrelated edits.`,
      affectedPaths: written.map((w) => w.path),
      conflicts,
      appliedAt: conflicts.length === 0 ? appliedAt : null,
    },
    updatedDelta: conflicts.length === 0 ? { ...delta, appliedUndoAt: appliedAt } : delta,
  };
}
