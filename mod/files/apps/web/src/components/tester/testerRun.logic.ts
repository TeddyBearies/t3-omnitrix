import type { BugTicket, LoopRecord, TesterRun, TesterSetup } from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

export type TesterView = "setup" | "watch" | "results";

export function isRunActive(run: TesterRun | null): boolean {
  return (
    run !== null && run.phase !== "completed" && run.phase !== "halted" && run.phase !== "idle"
  );
}

/** The app's own tab while it can be watched live, or null when there is only progress to show. */
export function liveTabId(run: TesterRun): string | null {
  return isRunActive(run) ? (run.activeTabId ?? run.tabId) : null;
}

/** Which screen a run belongs on. Nothing else decides this. */
export function resolveTesterView(run: TesterRun | null): TesterView {
  if (!run) return "setup";
  switch (run.phase) {
    case "idle":
      return "setup";
    case "preflight":
    case "running":
      return "watch";
    case "paused_human":
      return run.takeover?.reason === "agent_approval" ? "results" : "watch";
    case "triaging":
      return run.autoCountdown ? "results" : "watch";
    case "fixing":
    case "waiting_rebuild":
    case "completed":
    case "halted":
      return "results";
  }
}

type RunCheck = NonNullable<TesterRun["checks"]>[number];

export function checkProgress(run: TesterRun) {
  const checks = run.checks ?? [];
  const currentIndex = checks.findIndex((check) => check.result === "running");
  return {
    total: checks.length,
    current: currentIndex >= 0 ? (checks[currentIndex] as RunCheck) : null,
    position: currentIndex + 1,
    passed: checks.filter((check) => check.result === "passed").length,
    finished: checks.filter((check) => check.result === "passed" || check.result === "failed")
      .length,
  };
}

/**
 * A setup for the checks a run didn't get to, or null when there are none. Check ids hold the
 * check's place in the setup, so a check run on two screen sizes stays one check.
 */
export function remainingSetup(run: TesterRun): TesterSetup | null {
  const unfinished = (run.checks ?? []).filter(
    (check) => check.result === "not-reached" || check.result === "blocked",
  );
  if (unfinished.length === 0) return null;
  const { checks } = run.setup;
  if (!checks?.length) return run.setup;
  const indexes = new Set(
    unfinished.map((check) => Number(/^check-(\d+)-/.exec(check.id)?.[1] ?? 0) - 1),
  );
  const remaining = checks.filter((_, index) => indexes.has(index));
  return remaining.length > 0 ? { ...run.setup, checks: remaining } : run.setup;
}

const SEVERITY_ORDER = { blocker: 0, high: 1, medium: 2, low: 3 } as const;

export function bugIsOpen(bug: BugTicket): boolean {
  return bug.status !== "fixed" && bug.status !== "dismissed";
}

function bySeverity(left: BugTicket, right: BugTicket): number {
  return (
    Number(left.confidence !== "confirmed") - Number(right.confidence !== "confirmed") ||
    SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity]
  );
}

export interface BugGroups {
  readonly confirmed: ReadonlyArray<BugTicket>;
  readonly worthALook: ReadonlyArray<BugTicket>;
  readonly couldNotCheck: ReadonlyArray<BugTicket>;
  readonly fixed: ReadonlyArray<BugTicket>;
  readonly notBugs: ReadonlyArray<BugTicket>;
}

/** Setup problems and opinions stay apart from confirmed bugs, so neither is fixed by default. */
export function groupBugs(bugs: ReadonlyArray<BugTicket>): BugGroups {
  const groups = {
    confirmed: [] as BugTicket[],
    worthALook: [] as BugTicket[],
    couldNotCheck: [] as BugTicket[],
    fixed: [] as BugTicket[],
    notBugs: [] as BugTicket[],
  };
  for (const bug of bugs) {
    if (bug.status === "dismissed") groups.notBugs.push(bug);
    else if (bug.status === "fixed") groups.fixed.push(bug);
    else if (bug.category === "setup_flake") groups.couldNotCheck.push(bug);
    else if (bug.category === "visual_ux" || bug.confidence === "suspected") {
      groups.worthALook.push(bug);
    } else groups.confirmed.push(bug);
  }
  groups.confirmed.sort(bySeverity);
  groups.worthALook.sort(bySeverity);
  return groups;
}

export function openBugs(run: TesterRun): ReadonlyArray<BugTicket> {
  const { confirmed, worthALook } = groupBugs(run.tickets);
  return [...confirmed, ...worthALook];
}

export type RetestResult = "fixed" | "still-broken" | "broke-again" | "unconfirmed";

/** What the re-test showed about a bug that was sent to be fixed, or null if it wasn't sent. */
export function retestResult(bug: BugTicket, run: TesterRun): RetestResult | null {
  if (bug.status === "fixed") return "fixed";
  if (bug.status === "regressed") return "broke-again";
  if (bug.sentInLoop === null || run.activeLoop <= bug.sentInLoop || isRunActive(run)) return null;
  return bug.verificationOutcome === "reproduced" || bug.lastSeenLoop > bug.sentInLoop
    ? "still-broken"
    : "unconfirmed";
}

export function retestLabel(result: RetestResult, resolve: MessageResolver = m): string {
  switch (result) {
    case "fixed":
      return resolve(msg("Fixed"));
    case "still-broken":
      return resolve(msg("Still broken"));
    case "broke-again":
      return resolve(msg("Broke again"));
    case "unconfirmed":
      return resolve(msg("Couldn't confirm"));
  }
}

export function severityLabel(
  severity: BugTicket["severity"],
  resolve: MessageResolver = m,
): string {
  switch (severity) {
    case "blocker":
      return resolve(msg("Blocks people"));
    case "high":
      return resolve(msg("Serious"));
    case "medium":
      return resolve(msg("Moderate"));
    case "low":
      return resolve(msg("Minor"));
  }
}

/** The round whose fixes are being worked on, or null. */
export function fixingLoop(run: TesterRun): LoopRecord | null {
  if (run.phase === "fixing" || run.phase === "waiting_rebuild") {
    return run.loops.find((loop) => loop.loopIndex === run.activeLoop) ?? run.loops.at(-1) ?? null;
  }
  return run.loops.find((loop) => loop.fixState === "working") ?? null;
}

export interface RunHeadline {
  readonly tone: "good" | "bad" | "attention";
  readonly title: string;
  readonly detail: string;
}

export function runHeadline(run: TesterRun, resolve: MessageResolver = m): RunHeadline {
  const count = openBugs(run).length;
  const fixed = run.tickets.filter((bug) => bug.status === "fixed").length;
  const { total, passed, finished } = checkProgress(run);
  const done =
    total > 0
      ? resolve(
          msg("{finished} of {total, plural, one {# check} other {# checks}} done.", {
            finished,
            total,
          }),
        )
      : "";
  const detail = [run.phaseDetail, done].filter(Boolean).join(" ");

  if (count > 0) {
    return {
      tone: "bad",
      title:
        fixed > 0
          ? resolve(msg("{fixed} fixed, {count} still open", { fixed, count }))
          : groupBugs(run.tickets).confirmed.length > 0
            ? resolve(msg("{count, plural, one {# bug} other {# bugs}} found", { count }))
            : resolve(
                msg("{count, plural, one {# possible bug} other {# possible bugs}}", { count }),
              ),
      detail:
        total > 0
          ? [
              run.phaseDetail,
              resolve(
                msg("{passed} of {total, plural, one {# check} other {# checks}} passed.", {
                  passed,
                  total,
                }),
              ),
            ]
              .filter(Boolean)
              .join(" ")
          : run.phaseDetail,
    };
  }
  switch (run.outcome) {
    case "passed":
    case "findings":
      if (fixed > 0) {
        return {
          tone: "good",
          title: resolve(
            msg("{fixed, plural, one {# bug} other {# bugs}} fixed and re-tested", { fixed }),
          ),
          detail: done,
        };
      }
      if (run.outcome === "findings") {
        return { tone: "good", title: resolve(msg("No bugs left to review")), detail: done };
      }
      return {
        tone: "good",
        title:
          total > 0
            ? resolve(
                msg(
                  "{total, plural, =1 {The check} =2 {Both checks} other {All # checks}} passed",
                  { total },
                ),
              )
            : resolve(msg("Everything passed")),
        detail:
          total === 0
            ? run.phaseDetail
            : run.setup.testerModel
              ? resolve(msg("Juryrigg couldn't break it."))
              : "",
      };
    case "no_findings":
      return {
        tone: "good",
        title: resolve(msg("No problems found")),
        detail: resolve(
          msg("It explored the app on its own, so this isn't proof that everything works."),
        ),
      };
    case "cancelled":
      return { tone: "attention", title: resolve(msg("You stopped the test")), detail: done };
    default:
      return { tone: "attention", title: resolve(msg("Couldn't finish")), detail };
  }
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
