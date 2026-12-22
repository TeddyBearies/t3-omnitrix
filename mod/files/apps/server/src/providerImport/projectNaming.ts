/** Folders that only mirror an app's own storage, not a place anyone works in. */
export function isMirrorFolder(workspacePath: string): boolean {
  return /[\\/]\.chatgpt-projects[\\/]/.test(workspacePath);
}

function lastSegment(value: string): string {
  const parts = value.split(/[\\/]+/).filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? "";
}

function parentName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]+/).filter((part) => part.length > 0);
  return parts.length >= 2 ? (parts[parts.length - 2] ?? "") : "";
}

/**
 * A new project takes its name from its folder, so two folders called `exam_practice` would look
 * identical in the sidebar. Add the parent folder to new projects whose name is already taken,
 * either by an existing project or by another new one.
 */
export function withUniqueNewProjectTitles<
  T extends { readonly path: string; readonly title: string; readonly projectId?: unknown },
>(candidates: ReadonlyArray<T>, existingTitles: ReadonlyArray<string>): ReadonlyArray<T> {
  const key = (title: string) => title.trim().toLowerCase();
  const counts = new Map<string, number>();
  for (const title of existingTitles) counts.set(key(title), (counts.get(key(title)) ?? 0) + 1);
  for (const candidate of candidates) {
    if (candidate.projectId !== undefined) continue;
    counts.set(key(candidate.title), (counts.get(key(candidate.title)) ?? 0) + 1);
  }
  return candidates.map((candidate) => {
    if (candidate.projectId !== undefined) return candidate;
    if ((counts.get(key(candidate.title)) ?? 0) < 2) return candidate;
    const parent = parentName(candidate.path);
    if (parent.length === 0 || parent === lastSegment(candidate.path)) return candidate;
    return { ...candidate, title: `${candidate.title} (${parent})` };
  });
}
