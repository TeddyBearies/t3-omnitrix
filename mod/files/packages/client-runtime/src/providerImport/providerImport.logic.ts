import type {
  ProviderImportJobSnapshot,
  ProviderImportProjectCandidate,
  ProviderImportResolvedResumability,
  ProviderImportScanResult,
  ProviderImportSourceSummary,
  ProviderImportStartInput,
  ProviderImportWindowDays,
  ProviderInstanceId,
  ServerConfig,
} from "@t3tools/contracts";

const RECENT_PROJECT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_SELECTION_MIN_THREADS = 3;

export type WelcomeSetupPath = "migrate" | "fresh";

/** True when the connected server advertises the unified `providerImport.*` RPC family. */
export function hasUnifiedProviderImportCapability(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): boolean {
  return serverConfig?.environment?.capabilities?.providerImport === true;
}

/** True when local OS actions (Open System Settings, Quit app) are meaningful on this connection. */
export function canRunLocalRemediation(input: {
  readonly isDesktopApp: boolean;
  readonly isPrimaryLocalEnvironment: boolean;
}): boolean {
  return input.isDesktopApp && input.isPrimaryLocalEnvironment;
}

/**
 * Determines whether the onboarding page should present the two-path fork
 * ("Migrate existing harnesses" vs "Start fresh"). On a clean machine with zero
 * detected history, inventory, or suggestions, the fork is skipped automatically.
 */
export function hasDetectedMigrationData(
  scan: ProviderImportScanResult | null | undefined,
): boolean {
  if (!scan) return false;
  if (scan.projects.length > 0) return true;
  if (scan.modelSuggestions.length > 0) return true;
  return scan.sources.some(
    (source) =>
      source.chatCount > 0 ||
      source.inventoryCount > 0 ||
      source.status === "disabled_detected" ||
      source.status === "blocked_app_running" ||
      source.status === "blocked_permission",
  );
}

export function resolveWelcomeSetupPath(input: {
  readonly scan: ProviderImportScanResult | null | undefined;
  readonly userChoice: WelcomeSetupPath | null;
}): {
  readonly showFork: boolean;
  readonly activePath: WelcomeSetupPath;
} {
  const showFork = hasDetectedMigrationData(input.scan);
  if (!showFork) {
    return { showFork: false, activePath: "fresh" };
  }
  return {
    showFork: true,
    activePath: input.userChoice ?? "migrate",
  };
}

/**
 * Whether an agent has chats worth importing. Skills and model hints are listed read-only, so an
 * agent that only has those would import nothing: the dialog and the Settings cards both leave it
 * out of anything that offers an action, and mention it quietly instead.
 */
export function hasImportableHistory(
  source: Pick<ProviderImportSourceSummary, "chatCount" | "projectCount">,
): boolean {
  return source.chatCount > 0 || source.projectCount > 0;
}

export interface PartitionedImportSources {
  readonly enabledReady: ReadonlyArray<ProviderImportSourceSummary>;
  readonly disabledDetected: ReadonlyArray<ProviderImportSourceSummary>;
  readonly requiresLiveProbe: ReadonlyArray<ProviderImportSourceSummary>;
  readonly blocked: ReadonlyArray<ProviderImportSourceSummary>;
  readonly sharedHomeDuplicates: ReadonlyArray<ProviderImportSourceSummary>;
}

export function partitionImportSources(
  sources: ReadonlyArray<ProviderImportSourceSummary>,
): PartitionedImportSources {
  const enabledReady: Array<ProviderImportSourceSummary> = [];
  const disabledDetected: Array<ProviderImportSourceSummary> = [];
  const requiresLiveProbe: Array<ProviderImportSourceSummary> = [];
  const blocked: Array<ProviderImportSourceSummary> = [];
  const sharedHomeDuplicates: Array<ProviderImportSourceSummary> = [];

  for (const source of sources) {
    if (source.sharedHomeWithInstanceId !== undefined) {
      sharedHomeDuplicates.push(source);
      continue;
    }
    if (source.status === "blocked_app_running" || source.status === "blocked_permission") {
      blocked.push(source);
    } else if (source.status === "disabled_detected") {
      disabledDetected.push(source);
    } else if (source.status === "requires_live_probe") {
      requiresLiveProbe.push(source);
    } else if (
      source.enabled &&
      (source.chatCount > 0 || source.inventoryCount > 0 || source.modelSuggestionCount > 0)
    ) {
      enabledReady.push(source);
    }
  }

  return {
    enabledReady,
    disabledDetected,
    requiresLiveProbe,
    blocked,
    sharedHomeDuplicates,
  };
}

export interface FilteredProjectRow {
  readonly project: ProviderImportProjectCandidate;
  readonly visibleSources: ProviderImportProjectCandidate["sources"];
  readonly chatCount: number;
  readonly newChatCount: number;
  readonly resumability: ProviderImportResolvedResumability | "mixed";
}

export function filterProjectsByActiveSources(
  projects: ReadonlyArray<ProviderImportProjectCandidate>,
  activeInstanceIds: ReadonlySet<ProviderInstanceId> | null,
): ReadonlyArray<FilteredProjectRow> {
  const rows: Array<FilteredProjectRow> = [];
  for (const project of projects) {
    const visibleSources =
      activeInstanceIds === null
        ? project.sources
        : project.sources.filter((source) => activeInstanceIds.has(source.instanceId));
    if (visibleSources.length === 0) continue;
    const chatCount = visibleSources.reduce((sum, item) => sum + item.chatCount, 0);
    const newChatCount = visibleSources.reduce((sum, item) => sum + item.newChatCount, 0);
    const hasNative = visibleSources.some((item) => item.resumability === "native");
    const hasPortable = visibleSources.some((item) => item.resumability === "portable_handoff");
    const resumability: FilteredProjectRow["resumability"] =
      hasNative && hasPortable ? "mixed" : hasNative ? "native" : "portable_handoff";
    rows.push({
      project,
      visibleSources,
      chatCount,
      newChatCount,
      resumability,
    });
  }
  return rows;
}

/**
 * Preserves T3's documented onboarding default:
 * pre-check git repositories with >= 3 conversations active within the last 30 days.
 * When projects exist but none meet that threshold, `isLowYield` is true so the UI
 * surfaces an explicit "Review all" prompt instead of an empty summary.
 */
export function computeSmartDefaultProjectSelection(
  rows: ReadonlyArray<FilteredProjectRow>,
  nowMs: number,
): {
  readonly selectedPaths: ReadonlyArray<string>;
  readonly isLowYield: boolean;
} {
  const cutoffMs = nowMs - RECENT_PROJECT_WINDOW_MS;
  const selectedPaths = rows
    .filter((row) => {
      if (row.project.mirror) return false;
      // A project that is already here only needs its new chats; nothing new means nothing to pick.
      if (row.project.alreadyImported) return row.newChatCount > 0;
      if (!row.project.git) return false;
      if (row.chatCount < DEFAULT_SELECTION_MIN_THREADS) return false;
      if (row.project.lastActiveAt === null) return false;
      const lastActiveMs = Date.parse(row.project.lastActiveAt);
      return (
        Number.isFinite(lastActiveMs) && lastActiveMs >= cutoffMs && lastActiveMs <= nowMs + 60_000
      );
    })
    .map((row) => row.project.path);

  return {
    selectedPaths,
    isLowYield: rows.length > 0 && selectedPaths.length === 0,
  };
}

export const RECENT_SELECTION_COUNT = 5;

/**
 * The most recently active folders that still have chats to bring in, for a person who finds the
 * default selection empty. Mirror folders are skipped because nobody works in them.
 */
export function selectMostRecentPaths(
  rows: ReadonlyArray<FilteredProjectRow>,
  count: number = RECENT_SELECTION_COUNT,
): ReadonlyArray<string> {
  return rows
    .filter((row) => !row.project.mirror && row.newChatCount > 0)
    .toSorted((left, right) => {
      const leftMs = left.project.lastActiveAt === null ? 0 : Date.parse(left.project.lastActiveAt);
      const rightMs =
        right.project.lastActiveAt === null ? 0 : Date.parse(right.project.lastActiveAt);
      return (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
    })
    .slice(0, count)
    .map((row) => row.project.path);
}

export function buildProviderImportStartPayload(input: {
  readonly rows: ReadonlyArray<FilteredProjectRow>;
  readonly selectedPaths: ReadonlySet<string>;
  readonly activeInstanceIds: ReadonlyArray<ProviderInstanceId> | null;
  readonly selectedSessionIdsByPath?: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly windowDays: ProviderImportWindowDays;
  readonly applyModelSuggestionIds: ReadonlyArray<string>;
}): ProviderImportStartInput {
  const projects: Array<ProviderImportStartInput["projects"][number]> = [];
  for (const row of input.rows) {
    if (!input.selectedPaths.has(row.project.path)) continue;
    const explicitSessions = input.selectedSessionIdsByPath?.get(row.project.path);
    const projectInstanceIds = row.visibleSources.map((source) => source.instanceId);
    projects.push({
      path: row.project.path,
      title: row.project.title,
      ...(row.project.projectId === undefined ? {} : { projectId: row.project.projectId }),
      ...(projectInstanceIds.length > 0 ? { instanceIds: projectInstanceIds } : {}),
      ...(explicitSessions !== undefined && explicitSessions.length > 0
        ? { sessionIds: explicitSessions }
        : {}),
    });
  }
  return {
    projects,
    ...(input.activeInstanceIds !== null && input.activeInstanceIds.length > 0
      ? { instanceIds: input.activeInstanceIds }
      : {}),
    windowDays: input.windowDays,
    ...(input.applyModelSuggestionIds.length > 0
      ? { applyModelSuggestionIds: input.applyModelSuggestionIds }
      : {}),
  };
}

export function isImportJobActive(snapshot: ProviderImportJobSnapshot | null | undefined): boolean {
  return snapshot?.phase === "running";
}

export function isImportJobTerminal(
  snapshot: ProviderImportJobSnapshot | null | undefined,
): boolean {
  return (
    snapshot?.phase === "done" ||
    snapshot?.phase === "cancelled" ||
    snapshot?.phase === "failed" ||
    snapshot?.phase === "undone"
  );
}

/** Picks the most recent job matching an optional instance filter for Settings cards or banner display. */
export function findLatestImportJob(
  jobs: ReadonlyArray<ProviderImportJobSnapshot>,
  instanceId?: ProviderInstanceId,
): ProviderImportJobSnapshot | null {
  let latest: ProviderImportJobSnapshot | null = null;
  for (const job of jobs) {
    if (instanceId !== undefined && !job.instanceIds.includes(instanceId)) continue;
    if (
      latest === null ||
      job.startedAt > latest.startedAt ||
      (job.startedAt === latest.startedAt && job.sequence > latest.sequence)
    ) {
      latest = job;
    }
  }
  return latest;
}

export function computeSelectionTotals(
  rows: ReadonlyArray<FilteredProjectRow>,
  selectedPaths: ReadonlySet<string>,
  selectedSessionIdsByPath?: ReadonlyMap<string, ReadonlySet<string>>,
): {
  readonly projectCount: number;
  readonly newProjectCount: number;
  /** Archived projects that importing will bring back. */
  readonly archivedProjectCount: number;
  readonly chatCount: number;
  readonly newChatCount: number;
  readonly hasPortableHandoff: boolean;
  readonly hasNativeResume: boolean;
} {
  let projectCount = 0;
  let newProjectCount = 0;
  let archivedProjectCount = 0;
  let chatCount = 0;
  let newChatCount = 0;
  let hasPortableHandoff = false;
  let hasNativeResume = false;

  for (const row of rows) {
    if (!selectedPaths.has(row.project.path)) continue;
    projectCount += 1;
    if (!row.project.alreadyImported) newProjectCount += 1;
    if (row.project.archived === true) archivedProjectCount += 1;
    const explicitSessions = selectedSessionIdsByPath?.get(row.project.path);
    if (explicitSessions !== undefined && explicitSessions.size > 0) {
      chatCount += explicitSessions.size;
      newChatCount += Math.min(row.newChatCount, explicitSessions.size);
    } else {
      chatCount += row.chatCount;
      newChatCount += row.newChatCount;
    }
    if (row.resumability === "native" || row.resumability === "mixed") hasNativeResume = true;
    if (row.resumability === "portable_handoff" || row.resumability === "mixed") {
      hasPortableHandoff = true;
    }
  }

  return {
    projectCount,
    newProjectCount,
    archivedProjectCount,
    chatCount,
    newChatCount,
    hasPortableHandoff,
    hasNativeResume,
  };
}
