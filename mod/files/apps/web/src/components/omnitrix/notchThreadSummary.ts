import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import {
  type DesktopOmnitrixProjectIcon,
  type DesktopOmnitrixThreadSummary,
  isListedThreadLineage,
} from "@t3tools/contracts";

export function omnitrixConnectionLabel(
  phases: Iterable<EnvironmentConnectionPhase>,
): string | null {
  const states = new Set(phases);
  if (states.has("connected")) return null;
  if (states.has("reconnecting")) return "Reconnecting…";
  if (states.has("connecting")) return "Connecting…";
  if (states.has("offline")) return "Offline";
  if (states.has("error") || states.has("unsupported")) return "Connection unavailable";
  return null;
}

/** How many settled-down (idle, seen) threads the notch keeps under the ones that need attention. */
export const NOTCH_RECENT_LIMIT = 5;
/** Upper bound for attention rows (waiting, running, unseen), so a busy day still fits. */
export const NOTCH_ATTENTION_LIMIT = 12;

export type NotchThreadShell = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "projectId"
  | "title"
  | "lineage"
  | "delegatedFrom"
  | "archivedAt"
  | "deletedAt"
  | "settledOverride"
  | "snoozedUntil"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "runtime"
  | "latestRun"
  | "updatedAt"
  | "branch"
  | "lastVisitedAt"
  | "providerInstanceId"
> & {
  readonly source?: {
    readonly pendingRuntimeRequest?: { readonly id: string } | null;
    readonly latestVisibleMessage?: { readonly role: string; readonly text: string } | null;
    readonly changedFileCount?: number | undefined;
  } | null;
};

export interface NotchThreadContext {
  readonly now: number;
  readonly project: (
    environmentId: string,
    projectId: string,
  ) => { readonly name: string; readonly icon: DesktopOmnitrixProjectIcon | null } | undefined;
  readonly providerLogo?: (thread: NotchThreadShell) => string | null;
  /** Live detail the bridge only has for the thread it has loaded. */
  readonly selected?: {
    readonly environmentId: string;
    readonly threadId: string;
    readonly activity: string | null;
    readonly approvalId: string | null;
    readonly approvalSummary: string | null;
    readonly questionId?: string | null;
    readonly questionSummary?: string | null;
  } | null;
}

export type NotchStatus = DesktopOmnitrixThreadSummary["status"];

function ms(iso: string | null | undefined): number {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

function firstLine(text: string, max: number): string {
  const line =
    text
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s`]+/, "").trim())
      .find((l) => l.length > 0) ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function notchThreadStatus(thread: NotchThreadShell): NotchStatus {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return "waiting";
  if (threadRuntimeIsActive(thread.runtime)) return "running";
  if (thread.latestRun?.status === "failed") return "error";
  return "idle";
}

export function summarizeOmnitrixActivity(threads: ReadonlyArray<NotchThreadShell>) {
  const work = new Map<string, number>();
  let unseenResultCount = 0;
  for (const thread of threads) {
    if (
      thread.archivedAt ||
      thread.deletedAt ||
      (thread.lineage && !isListedThreadLineage(thread.lineage) && !thread.delegatedFrom)
    )
      continue;
    const owner = thread.delegatedFrom ?? {
      environmentId: thread.environmentId,
      threadId: thread.id,
    };
    const key = `${owner.environmentId}::${owner.threadId}`;
    const priority = thread.hasPendingApprovals
      ? 3
      : thread.hasPendingUserInput
        ? 2
        : threadRuntimeIsActive(thread.runtime)
          ? 1
          : 0;
    if (priority) work.set(key, Math.max(priority, work.get(key) ?? 0));
    if (
      !priority &&
      !thread.delegatedFrom &&
      thread.settledOverride !== "settled" &&
      isNotchThreadUnseen(thread)
    )
      unseenResultCount += 1;
  }
  let activeCount = 0;
  let waitingCount = 0;
  let questionCount = 0;
  for (const priority of work.values()) {
    if (priority === 1) activeCount += 1;
    else {
      waitingCount += 1;
      if (priority === 2) questionCount += 1;
    }
  }
  return { activeCount, waitingCount, questionCount, unseenResultCount };
}

/** Finished or failed after the user last looked at the thread. */
export function isNotchThreadUnseen(thread: NotchThreadShell): boolean {
  const done = ms(thread.latestRun?.completedAt);
  if (!Number.isFinite(done)) return false;
  // Servers without visit tracking leave this undefined: we can't tell, so don't nag.
  if (thread.lastVisitedAt === undefined) return false;
  if (thread.lastVisitedAt === null) return true;
  return ms(thread.lastVisitedAt) < done;
}

/** When the row's current state began: run start while working, completion when done. */
export function notchStatusSince(thread: NotchThreadShell): string {
  const status = notchThreadStatus(thread);
  if (status === "running") {
    return thread.runtime?.activityStartedAt ?? thread.latestRun?.startedAt ?? thread.updatedAt;
  }
  if (status === "waiting") return thread.updatedAt;
  return thread.latestRun?.completedAt ?? thread.updatedAt;
}

/** A thread the notch should never list: archived, settled, a sub-agent or delegated child. */
export function isNotchThreadHidden(
  thread: NotchThreadShell,
  now: number,
  includeSnoozed = false,
): boolean {
  if (thread.archivedAt || thread.deletedAt) return true;
  if (thread.delegatedFrom) return true;
  if (thread.lineage && !isListedThreadLineage(thread.lineage)) return true;
  const waiting = thread.hasPendingApprovals || thread.hasPendingUserInput;
  if (thread.settledOverride === "settled" && !waiting) return true;
  const snoozedUntil = ms(thread.snoozedUntil);
  if (!includeSnoozed && Number.isFinite(snoozedUntil) && snoozedUntil > now && !waiting)
    return true;
  return false;
}

/** One line that says what the thread is doing; never just "Ready". */
export function notchStatusLine(
  thread: NotchThreadShell,
  ctx: Pick<NotchThreadContext, "selected">,
): string {
  const status = notchThreadStatus(thread);
  const sel =
    ctx.selected &&
    ctx.selected.environmentId === thread.environmentId &&
    ctx.selected.threadId === thread.id
      ? ctx.selected
      : null;
  if (status === "waiting") {
    if (thread.hasPendingApprovals) return sel?.approvalSummary || "Needs your approval";
    return "Asked you a question";
  }
  if (status === "running") {
    return (
      sel?.activity ||
      (thread.runtime?.status === "preparing" ||
      thread.runtime?.status === "starting" ||
      thread.runtime?.status === "queued"
        ? "Starting…"
        : "Working…")
    );
  }
  const message = thread.source?.latestVisibleMessage;
  const preview =
    message && message.role === "assistant" && message.text ? firstLine(message.text, 70) : "";
  if (status === "error") {
    const err = thread.runtime?.lastError ? firstLine(thread.runtime.lastError, 70) : "";
    return err ? `Failed · ${err}` : "Failed";
  }
  if (Number.isFinite(ms(thread.latestRun?.completedAt))) {
    return preview ? `Finished · ${preview}` : "Finished";
  }
  if (message && message.text) {
    const who = message.role === "user" ? "You: " : "";
    return `${who}${firstLine(message.text, 70)}`;
  }
  return "No messages yet";
}

function rank(thread: NotchThreadShell): number {
  const status = notchThreadStatus(thread);
  if (status === "waiting") return 0;
  if (status === "running") return 1;
  if (isNotchThreadUnseen(thread)) return 2;
  return 3;
}

/**
 * The notch list: everything that needs you or is moving (waiting, running, finished-unseen),
 * then the last few active threads. Settled, snoozed, archived and sub-agent threads are left out.
 */
export function selectNotchThreads<T extends NotchThreadShell>(
  threads: ReadonlyArray<T>,
  now: number,
): { readonly picked: ReadonlyArray<T>; readonly hiddenCount: number } {
  const listed = threads.filter((t) => !isNotchThreadHidden(t, now));
  const byRecent = (a: T, b: T) => (ms(b.updatedAt) || 0) - (ms(a.updatedAt) || 0);
  const attention = listed
    .filter((t) => rank(t) < 3)
    .toSorted((a, b) => rank(a) - rank(b) || byRecent(a, b))
    .slice(0, NOTCH_ATTENTION_LIMIT);
  const recent = listed
    .filter((t) => rank(t) === 3)
    .toSorted(byRecent)
    .slice(0, NOTCH_RECENT_LIMIT);
  const picked = [...attention, ...recent];
  return { picked, hiddenCount: Math.max(0, listed.length - picked.length) };
}

export function buildNotchThreadSummaries(
  threads: ReadonlyArray<NotchThreadShell>,
  ctx: NotchThreadContext,
  includeAll = false,
): { readonly threads: DesktopOmnitrixThreadSummary[]; readonly hiddenCount: number } {
  const { picked, hiddenCount } = includeAll
    ? {
        picked: threads
          .filter((t) => !isNotchThreadHidden(t, ctx.now, true))
          .toSorted(
            (a, b) => rank(a) - rank(b) || String(b.updatedAt).localeCompare(String(a.updatedAt)),
          ),
        hiddenCount: 0,
      }
    : selectNotchThreads(threads, ctx.now);
  const summaries = picked.map((t): DesktopOmnitrixThreadSummary => {
    const status = notchThreadStatus(t);
    const project = ctx.project(t.environmentId, t.projectId);
    const sel =
      ctx.selected &&
      ctx.selected.environmentId === t.environmentId &&
      ctx.selected.threadId === t.id
        ? ctx.selected
        : null;
    const approvalId = t.hasPendingApprovals
      ? (sel?.approvalId ?? t.source?.pendingRuntimeRequest?.id ?? null)
      : t.hasPendingUserInput
        ? (sel?.questionId ?? t.source?.pendingRuntimeRequest?.id ?? null)
        : null;
    return {
      id: t.id,
      environmentId: t.environmentId,
      projectId: t.projectId,
      projectName: project?.name ?? "No project",
      projectIcon: project?.icon ?? null,
      providerLogo: ctx.providerLogo?.(t) ?? null,
      title: t.title || "Untitled thread",
      status,
      updatedAt: t.updatedAt,
      branch: t.branch ?? null,
      currentActivity: status === "running" ? (sel?.activity ?? null) : null,
      pendingRequestId: approvalId,
      pendingRequestKind: t.hasPendingApprovals
        ? "approval"
        : t.hasPendingUserInput
          ? "user_input"
          : null,
      pendingRequestSummary: t.hasPendingApprovals
        ? (sel?.approvalSummary ?? "Needs your approval")
        : t.hasPendingUserInput
          ? (sel?.questionSummary ?? "Asked you a question")
          : null,
      statusLine: notchStatusLine(t, ctx),
      statusSince: notchStatusSince(t),
      unseen: status !== "running" && status !== "waiting" && isNotchThreadUnseen(t),
      ...(typeof t.source?.changedFileCount === "number" && t.source.changedFileCount > 0
        ? { changedFileCount: t.source.changedFileCount }
        : {}),
      snoozed: ms(t.snoozedUntil) > ctx.now,
      snoozedUntil: t.snoozedUntil ?? null,
    };
  });
  return { threads: summaries, hiddenCount };
}
