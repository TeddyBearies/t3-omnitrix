import { createHash } from "node:crypto";
import type {
  BugTicket,
  FailedRequestEvidence,
  SourceStackFrame,
  TesterHandoffMode,
  TesterSurfaceKind,
  TesterTicketSeverity,
} from "@t3tools/contracts";
import { formatStackFrames } from "./OracleSidecar.ts";
import { AhoCorasickMasker, normalizeForFingerprint, redactText } from "./secretMask.ts";
import type { RecordedFindingInput } from "./types.ts";

const SEVERITY_RANK: Record<TesterTicketSeverity, number> = {
  blocker: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function fingerprintForFinding(causalKey: string, routeOrScreen: string): string {
  const normalized = `${normalizeForFingerprint(causalKey)}|${normalizeForFingerprint(routeOrScreen)}`;
  return "fp_" + createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

export function ticketIdForFingerprint(fingerprint: string): string {
  return "tkt_" + fingerprint.slice(3, 15);
}

/**
 * Merges a newly observed finding into an existing ticket map by causal fingerprint,
 * grouping corroborating signals (same request, exception, or assertion) while keeping
 * unrelated simultaneous failures strictly separate.
 */
export function upsertFindingIntoTickets(
  existingTickets: ReadonlyArray<BugTicket>,
  finding: RecordedFindingInput,
  context: {
    readonly runId: string;
    readonly loopIndex: number;
    readonly surfaceKind: TesterSurfaceKind;
    readonly dismissedFingerprints: ReadonlySet<string>;
    readonly masker?: AhoCorasickMasker;
  },
): BugTicket[] {
  const fingerprint =
    finding.fingerprint ?? fingerprintForFinding(finding.causalKey, finding.routeOrScreen);
  const seenAt = finding.verificationRecipe?.viewportPreset;
  const id = ticketIdForFingerprint(fingerprint);
  const isDismissed = context.dismissedFingerprints.has(fingerprint);

  const clean = (text: string, maxLength = 1400) =>
    redactText(text, { masker: context.masker, maxLength });

  const signals = finding.signals ?? [];
  const stackFrames: SourceStackFrame[] = signals.flatMap((s) => s.stackFrames).slice(0, 14);
  const failedRequests: FailedRequestEvidence[] = signals
    .map((s) => s.request)
    .filter((r): r is FailedRequestEvidence => r !== null)
    .slice(0, 8);
  const consoleErrors = signals
    .filter(
      (s) => s.kind === "console_error" || s.kind === "page_error" || s.kind === "worker_error",
    )
    .map((s) => clean(s.message, 400))
    .slice(0, 8);
  const stackTrace = formatStackFrames(stackFrames);

  const existingIdx = existingTickets.findIndex((t) => t.fingerprint === fingerprint);
  if (existingIdx >= 0) {
    const prev = existingTickets[existingIdx]!;
    const mergedRequests = mergeByKey(
      prev.failedRequests,
      failedRequests,
      (r) => `${r.method}:${r.url}:${r.status}`,
    );
    const mergedConsole = Array.from(new Set([...prev.consoleErrors, ...consoleErrors])).slice(
      0,
      10,
    );
    const mergedFrames = prev.stackFrames.length > 0 ? prev.stackFrames : stackFrames;
    const upgradedSeverity =
      SEVERITY_RANK[finding.severity] < SEVERITY_RANK[prev.severity]
        ? finding.severity
        : prev.severity;
    const upgradedConfidence =
      prev.confidence === "confirmed" || finding.confidence === "confirmed"
        ? "confirmed"
        : "suspected";

    // Screen sizes add up within a round. A later round starts over, so fixed sizes drop off.
    const sameRound = context.loopIndex === prev.lastSeenLoop;
    const before = prev.viewports ?? [prev.verificationRecipe?.viewportPreset];
    const viewports = [...new Set([...(sameRound ? before : []), seenAt])].filter(
      (v) => v !== undefined,
    );
    const { viewports: _earlier, ...rest } = prev;

    const updated: BugTicket = {
      ...rest,
      ...(viewports.length > 1 ? { viewports } : {}),
      severity: upgradedSeverity,
      confidence: upgradedConfidence,
      lastSeenLoop: context.loopIndex,
      status:
        prev.status === "dismissed" || isDismissed
          ? "dismissed"
          : prev.status === "fixed"
            ? "regressed"
            : context.loopIndex > prev.firstSeenLoop
              ? "open"
              : prev.status,
      verificationOutcome:
        prev.status === "fixed"
          ? "regressed"
          : context.loopIndex > prev.firstSeenLoop
            ? "reproduced"
            : prev.verificationOutcome,
      unverifiedReason: null,
      evidenceAt:
        finding.stepSeq != null && finding.stepId
          ? { runId: context.runId, stepSeq: finding.stepSeq, stepId: finding.stepId }
          : prev.evidenceAt,
      screenshotStepSeq:
        finding.frame && finding.stepSeq != null ? finding.stepSeq : prev.screenshotStepSeq,
      stackTrace: stackTrace ?? prev.stackTrace,
      stackFrames: mergedFrames,
      failedRequests: mergedRequests,
      consoleErrors: mergedConsole,
      locatorContext: finding.locatorContext ?? prev.locatorContext,
      verificationRecipe: finding.verificationRecipe ?? prev.verificationRecipe,
    };
    const next = [...existingTickets];
    next[existingIdx] = updated;
    return next;
  }

  const ticket: BugTicket = {
    id,
    fingerprint,
    title: clean(finding.title, 220),
    summary: clean(finding.summary, 1400),
    category: finding.category,
    severity: finding.severity,
    confidence: finding.confidence,
    status: isDismissed ? "dismissed" : context.loopIndex === 1 ? "new" : "new",
    verificationOutcome: "pending",
    unverifiedReason: null,
    firstSeenLoop: context.loopIndex,
    lastSeenLoop: context.loopIndex,
    consecutiveOpenLoops: 1,
    reproSteps: finding.reproSteps.map((s) => clean(s, 280)).slice(0, 12),
    expected: clean(finding.expected, 500),
    actual: clean(finding.actual, 600),
    surfaceKind: context.surfaceKind,
    routeOrScreen: clean(finding.routeOrScreen, 300),
    evidenceAt:
      finding.stepSeq != null && finding.stepId
        ? { runId: context.runId, stepSeq: finding.stepSeq, stepId: finding.stepId }
        : null,
    screenshotStepSeq: finding.frame && finding.stepSeq != null ? finding.stepSeq : null,
    stackTrace,
    stackFrames,
    failedRequests,
    consoleErrors,
    locatorContext: finding.locatorContext ?? null,
    verificationRecipe: finding.verificationRecipe ?? null,
    userNote: null,
    queuedForNextLoop: false,
    sentInLoop: null,
  };

  return [...existingTickets, ticket];
}

export interface LoopReconciliationResult {
  readonly tickets: BugTicket[];
  readonly fixedCount: number;
  readonly openCount: number;
  readonly newCount: number;
  readonly regressedCount: number;
  readonly unverifiedCount: number;
}

/**
 * Reconciles ticket lifecycle states at the end of Loop `k`.
 *
 * Strict verification rule (per plan §3.3):
 * - A ticket is marked `fixed` ONLY when its verification check actually ran against
 *   the new build (`loopCompletedChecks > 0` and not blocked/skipped) AND the failure
 *   fingerprint did NOT reappear.
 * - If the re-test was blocked, skipped, timed out, or had no reliable recipe, the
 *   ticket stays `open` with `verificationOutcome = "unverified"` and explicit reason.
 */
export function reconcileTicketsAfterLoop(input: {
  readonly priorTickets: ReadonlyArray<BugTicket>;
  readonly currentLoopFindings: ReadonlySet<string>;
  readonly loopIndex: number;
  readonly checksExecuted: boolean;
  readonly blockedOrIncompleteReason: string | null;
}): LoopReconciliationResult {
  let fixedCount = 0;
  let openCount = 0;
  let newCount = 0;
  let regressedCount = 0;
  let unverifiedCount = 0;

  const updated = input.priorTickets.map((ticket): BugTicket => {
    if (ticket.status === "dismissed") return ticket;

    const reproducedInLoop = input.currentLoopFindings.has(ticket.fingerprint);

    // Loop 1: brand-new findings
    if (input.loopIndex === 1) {
      if (ticket.category !== "setup_flake") {
        newCount += 1;
        openCount += 1;
      }
      return {
        ...ticket,
        status: "new",
        verificationOutcome: "reproduced",
        consecutiveOpenLoops: 1,
      };
    }

    // Loop >= 2: previously fixed ticket regressed
    if (ticket.status === "fixed") {
      if (reproducedInLoop) {
        regressedCount += 1;
        openCount += 1;
        return {
          ...ticket,
          status: "regressed",
          verificationOutcome: "regressed",
          unverifiedReason: null,
          lastSeenLoop: input.loopIndex,
          consecutiveOpenLoops: 1,
        };
      }
      fixedCount += 1;
      return ticket;
    }

    // Ticket discovered for the first time in Loop >= 2 (e.g., unblocked flow)
    if (ticket.firstSeenLoop === input.loopIndex) {
      if (ticket.category !== "setup_flake") {
        newCount += 1;
        openCount += 1;
      }
      return {
        ...ticket,
        status: "new",
        verificationOutcome: "reproduced",
        consecutiveOpenLoops: 1,
      };
    }

    // Ticket was open/new/regressed before this loop
    if (reproducedInLoop) {
      openCount += 1;
      return {
        ...ticket,
        status: ticket.status === "regressed" ? "regressed" : "open",
        verificationOutcome: "reproduced",
        unverifiedReason: null,
        lastSeenLoop: input.loopIndex,
        consecutiveOpenLoops: ticket.consecutiveOpenLoops + 1,
      };
    }

    // Ticket did NOT reproduce — verify that checks actually executed cleanly!
    if (!input.checksExecuted || input.blockedOrIncompleteReason) {
      openCount += 1;
      unverifiedCount += 1;
      return {
        ...ticket,
        status: "open",
        verificationOutcome: "unverified",
        unverifiedReason:
          input.blockedOrIncompleteReason ||
          "Verification check did not execute completely against the updated build.",
      };
    }

    if (!ticket.verificationRecipe && ticket.category === "setup_flake") {
      openCount += 1;
      unverifiedCount += 1;
      return {
        ...ticket,
        status: "open",
        verificationOutcome: "unverified",
        unverifiedReason: "Setup/flake issue requires environment fix before re-verification.",
      };
    }

    // Verified fixed!
    fixedCount += 1;
    return {
      ...ticket,
      status: "fixed",
      verificationOutcome: "verified_fixed",
      unverifiedReason: null,
      queuedForNextLoop: false,
    };
  });

  return {
    tickets: sortTicketsForDisplay(updated),
    fixedCount,
    openCount,
    newCount,
    regressedCount,
    unverifiedCount,
  };
}

export function sortTicketsForDisplay(tickets: ReadonlyArray<BugTicket>): BugTicket[] {
  const statusWeight = (t: BugTicket): number => {
    if (t.status === "regressed") return 0;
    if (t.status === "new" || t.status === "open") return 1;
    if (t.status === "fixed") return 2;
    return 3;
  };
  return [...tickets].sort((a, b) => {
    const sw = statusWeight(a) - statusWeight(b);
    if (sw !== 0) return sw;
    const sev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sev !== 0) return sev;
    return a.firstSeenLoop - b.firstSeenLoop;
  });
}

/**
 * Selects eligible tickets for Auto Mode respecting `handoffMode` and `batchCapPerLoop`.
 * `setup_flake` tickets are NEVER auto-dispatched. Overflow tickets are marked
 * `queuedForNextLoop: true` so the UI and orchestrator match 100%.
 */
export function selectAutoHandoffBatch(
  tickets: ReadonlyArray<BugTicket>,
  handoffMode: TesterHandoffMode,
  batchCapPerLoop: number,
): {
  readonly selectedIds: string[];
  readonly queuedIds: string[];
  readonly updatedTickets: BugTicket[];
} {
  if (handoffMode === "review") {
    return {
      selectedIds: [],
      queuedIds: [],
      updatedTickets: tickets.map((t) => ({ ...t, queuedForNextLoop: false })),
    };
  }

  const eligible = sortTicketsForDisplay(
    tickets.filter((t) => {
      if (t.status === "fixed" || t.status === "dismissed") return false;
      if (t.category === "setup_flake") return false;
      if (handoffMode === "auto-confirmed") {
        return t.category === "app_defect" && t.confidence === "confirmed";
      }
      return true;
    }),
  );

  const cap = Math.max(1, batchCapPerLoop);
  const selectedIds = eligible.slice(0, cap).map((t) => t.id);
  const queuedIds = eligible.slice(cap).map((t) => t.id);
  const queuedSet = new Set(queuedIds);

  const updatedTickets = tickets.map((t) => ({
    ...t,
    queuedForNextLoop: queuedSet.has(t.id),
  }));

  return { selectedIds, queuedIds, updatedTickets };
}

/**
 * Builds the compact, redacted Failure Digest markdown dispatched to the coding agent
 * via T3 `ThreadMessageIntake`, including Loop Memory for Loop >= 2.
 */
export function buildFailureDigest(input: {
  readonly runId: string;
  readonly loopIndex: number;
  readonly targetUrl: string;
  readonly providerLabel: string;
  readonly selectedTickets: ReadonlyArray<BugTicket>;
  readonly fixedTickets: ReadonlyArray<BugTicket>;
  readonly regressedTickets: ReadonlyArray<BugTicket>;
  readonly priorAuthoredPaths: ReadonlyArray<string>;
  readonly userNote?: string | null;
  readonly masker?: AhoCorasickMasker;
}): string {
  const clean = (s: string, max = 1400) => redactText(s, { masker: input.masker, maxLength: max });
  const lines: string[] = [
    `## Juryrigg Tester Failure Digest (Run \`${input.runId.slice(0, 8)}\` · Loop ${input.loopIndex})`,
    `Target: ${input.targetUrl || "workspace"} · Engine: ${input.providerLabel}`,
    `Fix the ${input.selectedTickets.length} reviewed finding(s) below without regressing previously passing flows.`,
  ];
  if (input.selectedTickets.some((ticket) => ticket.surfaceKind === "desktop")) {
    lines.push(
      "The re-test looks at the desktop app that's running. When you're done, rebuild and relaunch it so your change is what gets tested.",
    );
  }

  if (input.userNote?.trim()) {
    lines.push("", `**User note:** ${clean(input.userNote.trim(), 800)}`);
  }

  if (input.loopIndex >= 2) {
    lines.push("", "### Loop Memory");
    if (input.fixedTickets.length > 0) {
      lines.push(
        `- **Verified Fixed (do not regress):** ${input.fixedTickets.map((t) => t.title).join("; ")}`,
      );
    }
    if (input.regressedTickets.length > 0) {
      lines.push(
        `- **Regressed in last edit:** ${input.regressedTickets.map((t) => t.title).join("; ")}`,
      );
    }
    if (input.priorAuthoredPaths.length > 0) {
      lines.push(
        `- **Files touched in previous loop:** ${input.priorAuthoredPaths.slice(0, 12).join(", ")}`,
      );
    }
  }

  lines.push("", "### Findings to Fix");
  for (const [idx, ticket] of input.selectedTickets.entries()) {
    lines.push(
      "",
      `#### ${idx + 1}. [${ticket.severity.toUpperCase()} · ${ticket.status.toUpperCase()}] ${clean(ticket.title, 220)}`,
      `- **Route / Surface:** \`${ticket.routeOrScreen}\` (${ticket.surfaceKind})`,
      `- **Expected:** ${clean(ticket.expected, 400)}`,
      `- **Actual:** ${clean(ticket.actual, 500)}`,
    );
    if (ticket.locatorContext?.playwrightLocator || ticket.locatorContext?.componentHint) {
      const parts = [
        ticket.locatorContext.playwrightLocator
          ? `locator=\`${ticket.locatorContext.playwrightLocator}\``
          : null,
        ticket.locatorContext.componentHint
          ? `component=\`${ticket.locatorContext.componentHint}\``
          : null,
      ].filter(Boolean);
      lines.push(`- **UI Target:** ${parts.join(" · ")}`);
    }
    if (ticket.reproSteps.length > 0) {
      lines.push(`- **Repro steps:** ${ticket.reproSteps.map((s) => clean(s, 180)).join(" → ")}`);
    }
    if (ticket.failedRequests.length > 0) {
      for (const req of ticket.failedRequests.slice(0, 3)) {
        lines.push(
          `- **Failed Request:** \`${req.method} ${req.url}\` → HTTP ${req.status}${req.bodySnippet ? ` (\`${clean(req.bodySnippet, 220)}\`)` : ""}`,
        );
      }
    }
    if (ticket.stackTrace) {
      lines.push(
        "- **Source-mapped Stack (app frames first):**",
        "```",
        clean(ticket.stackTrace, 900),
        "```",
      );
    } else if (ticket.consoleErrors.length > 0) {
      lines.push(`- **Console Errors:** ${ticket.consoleErrors.slice(0, 3).join(" | ")}`);
    }
    if (ticket.userNote?.trim()) {
      lines.push(`- **Ticket Note:** ${clean(ticket.userNote.trim(), 400)}`);
    }
  }

  return lines.join("\n");
}

function mergeByKey<T>(
  base: ReadonlyArray<T>,
  added: ReadonlyArray<T>,
  keyFn: (item: T) => string,
): T[] {
  const map = new Map<string, T>();
  for (const item of base) map.set(keyFn(item), item);
  for (const item of added) map.set(keyFn(item), item);
  return [...map.values()].slice(0, 8);
}
