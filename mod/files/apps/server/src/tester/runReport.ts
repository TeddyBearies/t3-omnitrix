import type { BugTicket, TesterRun } from "@t3tools/contracts";

const SEVERITY: Readonly<Record<BugTicket["severity"], string>> = {
  blocker: "Blocks people",
  high: "Serious",
  medium: "Moderate",
  low: "Minor",
};
const CHECK_RESULT: Readonly<Record<NonNullable<TesterRun["checks"]>[number]["result"], string>> = {
  passed: "Passed",
  failed: "Failed",
  blocked: "Couldn't finish",
  running: "Running",
  waiting: "Not reached",
  "not-reached": "Not reached",
};

function describeBug(bug: BugTicket, index: number): string[] {
  const state =
    bug.status === "fixed"
      ? "Fixed"
      : bug.status === "dismissed"
        ? "Marked as not a bug"
        : bug.confidence === "confirmed"
          ? "Confirmed"
          : "Not certain";
  return [
    `### ${index + 1}. ${bug.title}`,
    "",
    `${SEVERITY[bug.severity]}. ${state}.`,
    "",
    ...(bug.expected ? [`- **Expected:** ${bug.expected}`] : []),
    ...(bug.actual ? [`- **Got:** ${bug.actual}`] : []),
    ...(bug.routeOrScreen ? [`- **Where:** \`${bug.routeOrScreen}\``] : []),
    ...(bug.userNote ? [`- **Note:** ${bug.userNote}`] : []),
    ...(bug.reproSteps.length > 0
      ? ["", "Steps to repeat:", "", ...bug.reproSteps.map((step, at) => `${at + 1}. ${step}`)]
      : []),
    "",
  ];
}

/** The saved report: what happened in plain words first, the details for developers last. */
export function describeRun(run: TesterRun): string {
  const checks = run.checks ?? [];
  return [
    "# Juryrigg test report",
    "",
    `Tested ${run.setup.url || run.capabilities.targetLabel} on ${new Date(run.startedAt).toLocaleString("en")}.`,
    ...(run.phaseDetail ? ["", run.phaseDetail] : []),
    "",
    "## Bugs",
    "",
    ...(run.tickets.length === 0 ? ["None found.", ""] : run.tickets.flatMap(describeBug)),
    ...(checks.length > 0
      ? [
          "## Checks",
          "",
          ...checks.map((check) => `- **${CHECK_RESULT[check.result]}:** ${check.title}`),
          "",
        ]
      : []),
    "## For developers",
    "",
    `- **Run:** \`${run.id}\``,
    `- **Target:** ${run.setup.url || run.setup.surfaceKind} (${run.capabilities.targetLabel})`,
    `- **Tester:** ${run.capabilities.providerLabel} (${run.capabilities.executionMode})`,
    `- **Phase and outcome:** ${run.phase}, ${run.outcome ?? "in progress"}`,
    `- **Steps:** ${run.steps.length}. **Bugs:** ${run.tickets.length}. **Rounds:** ${run.loops.length}`,
    "- **Files:** `tickets.json` has every bug in full, and `frames` has the screenshots.",
  ].join("\n");
}
