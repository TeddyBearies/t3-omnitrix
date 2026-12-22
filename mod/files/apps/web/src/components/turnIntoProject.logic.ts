export interface PromotionShell {
  readonly environmentId: string;
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly worktreePath: string | null;
}

/**
 * Turning a chat into a project moves every No project chat that works in the same folder with it,
 * so the dialog names them before it happens.
 */
export function chatsMovingWithPromotion<T extends PromotionShell>(input: {
  readonly thread: T;
  readonly shells: ReadonlyArray<T>;
  readonly isScratchProjectId: (projectId: T["projectId"]) => boolean;
}): ReadonlyArray<T> {
  const folder = input.thread.worktreePath;
  if (folder === null) return [];
  return input.shells.filter(
    (shell) =>
      shell.environmentId === input.thread.environmentId &&
      shell.id !== input.thread.id &&
      shell.worktreePath === folder &&
      input.isScratchProjectId(shell.projectId),
  );
}

export const DEFAULT_PROJECT_NAME = "New project";

/** The name the dialog starts with: the chat title without stray spaces or a trailing ellipsis. */
export function defaultProjectName(title: string): string {
  const cleaned = title
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[….]+$/u, "")
    .trim();
  return cleaned.length > 0 ? cleaned : DEFAULT_PROJECT_NAME;
}
