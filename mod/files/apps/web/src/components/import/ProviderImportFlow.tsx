import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  buildProviderImportStartPayload,
  computeSelectionTotals,
  computeSmartDefaultProjectSelection,
  selectMostRecentPaths,
  filterProjectsByActiveSources,
  hasImportableHistory,
  isImportJobActive,
  isImportJobTerminal,
  partitionImportSources,
  type FilteredProjectRow,
} from "@t3tools/client-runtime/provider-import";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ProviderImportChatPreview,
  type ProviderImportJobId,
  type ProviderImportJobSnapshot,
  type ProviderImportScanResult,
  type ProviderImportSourceSummary,
  type ProviderImportWindowDays,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderGit2Icon,
  FolderIcon,
  LayersIcon,
  Loader2Icon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  SlidersHorizontalIcon,
  StarIcon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { m } from "../../i18n/messages";
import { splitOnboardingProjectPath } from "../../onboarding/projectImport.logic";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  providerImportEnvironment,
  providerImportToastSilenceVersionAtom,
  silenceProviderImportToast,
  unsilenceProviderImportToast,
  useEnvironmentProviderImportJobs,
} from "../../state/providerImport";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import { ImportRemediationStep } from "./ImportRemediationStep";
import { useEnableImportSource } from "./useEnableImportSource";

export interface ProviderImportFlowSelectionSummary {
  readonly projectCount: number;
  readonly newProjectCount: number;
  readonly chatCount: number;
  readonly newChatCount: number;
  readonly stateCount: number;
  readonly isRunning: boolean;
  readonly hasData: boolean;
}

export interface ProviderImportFlowHandle {
  readonly startImport: () => Promise<boolean>;
  readonly refreshScan: () => void;
}

interface LoadedProjectChats {
  readonly chats: ReadonlyArray<ProviderImportChatPreview>;
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly error: string | null;
}

const WINDOW_OPTIONS: ReadonlyArray<{
  readonly value: ProviderImportWindowDays;
  readonly label: string;
}> = [
  { value: 30, label: msg("30 days") },
  { value: 90, label: msg("90 days") },
  { value: 365, label: msg("1 year") },
  { value: null, label: msg("All time") },
];

export function ProviderImportFlow({
  environmentId,
  surface,
  initialInstanceIds,
  externalScan,
  hidePrimaryAction = false,
  actionRef,
  onScanResult,
  onSelectionSummaryChange,
  onContinueInBackground,
  onCompleted,
  onOpenProject,
}: {
  readonly environmentId: EnvironmentId;
  readonly surface: "onboarding" | "settings";
  readonly initialInstanceIds?: ReadonlyArray<ProviderInstanceId>;
  readonly externalScan?: ProviderImportScanResult | null;
  readonly hidePrimaryAction?: boolean;
  readonly actionRef?: Ref<ProviderImportFlowHandle>;
  readonly onScanResult?: (result: ProviderImportScanResult | null) => void;
  readonly onSelectionSummaryChange?: (summary: ProviderImportFlowSelectionSummary) => void;
  readonly onContinueInBackground?: (job: ProviderImportJobSnapshot) => void;
  readonly onCompleted?: (job: ProviderImportJobSnapshot) => void;
  readonly onOpenProject?: (projectId: ProjectId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isPrimaryLocal = primaryEnvironmentId === environmentId;
  const handleNewThread = useNewThreadHandler();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);

  const [windowDays, setWindowDays] = useState<ProviderImportWindowDays>(30);
  const [includeLiveProbe, setIncludeLiveProbe] = useState(false);
  const [liveProbeCwdInput, setLiveProbeCwdInput] = useState("");
  const [scanTick, setScanTick] = useState(0);
  const { enablingInstanceIds, enableSource } = useEnableImportSource(environmentId, () =>
    setScanTick((v) => v + 1),
  );
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [activeSourceIds, setActiveSourceIds] = useState<ReadonlySet<ProviderInstanceId> | null>(
    () =>
      initialInstanceIds !== undefined && initialInstanceIds.length > 0
        ? new Set(initialInstanceIds)
        : null,
  );
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string> | null>(null);
  const [selectedSessionIdsByPath, setSelectedSessionIdsByPath] = useState<
    ReadonlyMap<string, ReadonlySet<string>>
  >(() => new Map());
  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedProjectPaths, setExpandedProjectPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [projectChatsByPath, setProjectChatsByPath] = useState<
    ReadonlyMap<string, LoadedProjectChats>
  >(() => new Map());
  const [watchedJobId, setWatchedJobId] = useState<ProviderImportJobId | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const chatLoadGenRef = useRef<Map<string, number>>(new Map());
  const bumpToastSilence = useAtomSet(providerImportToastSilenceVersionAtom);

  const trimmedProbeCwd = liveProbeCwdInput.trim();
  const scanInput = {
    ...(initialInstanceIds !== undefined && initialInstanceIds.length > 0
      ? { instanceIds: initialInstanceIds }
      : {}),
    includeDetectedDisabled: true,
    includeLiveProbe,
    ...(includeLiveProbe && trimmedProbeCwd.length > 0 ? { liveProbeCwds: [trimmedProbeCwd] } : {}),
    windowDays,
  };
  const scanAtom = providerImportEnvironment.scan({ environmentId, input: scanInput });
  const scanQuery = useAtomValue(scanAtom);
  const refreshScanQuery = useAtomRefresh(scanAtom);
  const startImportCmd = useAtomCommand(providerImportEnvironment.start, { reportFailure: false });
  const cancelImportCmd = useAtomCommand(providerImportEnvironment.cancel, {
    reportFailure: false,
  });
  const undoImportCmd = useAtomCommand(providerImportEnvironment.undo, { reportFailure: false });
  const listProjectChatsCmd = useAtomCommand(providerImportEnvironment.listProjectChats, {
    reportFailure: false,
  });

  const jobs = useEnvironmentProviderImportJobs(environmentId);
  const watchedJob =
    watchedJobId === null ? null : (jobs.find((job) => job.jobId === watchedJobId) ?? null);
  const notifiedCompletionRef = useRef<ProviderImportJobId | null>(null);

  const scanData: ProviderImportScanResult | null = AsyncResult.isSuccess(scanQuery)
    ? scanQuery.value
    : windowDays === 30 && !includeLiveProbe
      ? (externalScan ?? null)
      : null;
  const scanLoading = AsyncResult.isInitial(scanQuery) || scanQuery.waiting;
  const scanError = AsyncResult.isFailure(scanQuery)
    ? (thrownErrorMessage(scanQuery.cause, m) ?? gt("Could not scan coding agent history."))
    : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- surfaces scan snapshots up to WelcomePage so the two-path onboarding fork reacts to passive detection
  useEffect(() => {
    onScanResult?.(scanData);
  }, [onScanResult, scanData]);

  // Trigger a clean refresh whenever the user explicitly bumps scanTick (e.g. after enabling a provider or clicking Re-check).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidates the RPC scan atom when the user requests a re-scan
  useEffect(() => {
    if (scanTick === 0) return;
    refreshScanQuery();
  }, [refreshScanQuery, scanTick]);

  // Silence the global toast only while watching an active job inline; unsilence on unmount so background toasts take over seamlessly.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- coordinates inline progress panel with global ProviderImportToastCoordinator
  useEffect(() => {
    if (watchedJobId === null) return;
    silenceProviderImportToast(watchedJobId);
    bumpToastSilence((v) => v + 1);
    return () => {
      unsilenceProviderImportToast(watchedJobId);
      bumpToastSilence((v) => v + 1);
    };
  }, [bumpToastSilence, watchedJobId]);

  // Notify parent once when the watched job transitions into "done".
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invokes onCompleted once per finished job ID
  useEffect(() => {
    if (
      watchedJob &&
      watchedJob.phase === "done" &&
      notifiedCompletionRef.current !== watchedJob.jobId
    ) {
      notifiedCompletionRef.current = watchedJob.jobId;
      onCompleted?.(watchedJob);
    }
  }, [onCompleted, watchedJob]);

  const sources = scanData?.sources ?? [];
  const partitioned = partitionImportSources(sources);
  // A turned-off agent is only worth a "Turn on" prompt when it has chats to import. An agent with
  // no chats is mentioned quietly, so the dialog never offers a button that leads nowhere.
  const turnOnSources = partitioned.disabledDetected.filter(hasImportableHistory);
  const idleDetectedSources = partitioned.disabledDetected.filter(
    (source) => !hasImportableHistory(source),
  );
  // Filter chips narrow the project list, so an agent with no chats would be a dead filter.
  const filterSources = partitioned.enabledReady.filter((source) => source.chatCount > 0);
  const enabledReadyIds = new Set(partitioned.enabledReady.map((source) => source.instanceId));
  const effectiveSourceFilter =
    activeSourceIds === null
      ? enabledReadyIds.size > 0
        ? enabledReadyIds
        : null
      : activeSourceIds;

  const rows: ReadonlyArray<FilteredProjectRow> = filterProjectsByActiveSources(
    scanData?.projects ?? [],
    effectiveSourceFilter,
  );
  const scanTimestampMs = scanData ? Date.parse(scanData.scannedAt) : 0;
  const smartDefault = computeSmartDefaultProjectSelection(rows, scanTimestampMs);
  const effectiveSelectedPaths: ReadonlySet<string> =
    selectedPaths ?? new Set(smartDefault.selectedPaths);
  const totals = computeSelectionTotals(rows, effectiveSelectedPaths, selectedSessionIdsByPath);

  const discoveredInventory = (() => {
    const seen = new Set<string>();
    const items: Array<
      ProviderImportSourceSummary["inventory"][number] & {
        readonly key: string;
        readonly providerDisplayName: string;
        readonly driver: ProviderImportSourceSummary["driver"];
      }
    > = [];
    for (const source of sources) {
      for (const item of source.inventory) {
        const key = `${source.instanceId}:${item.kind}:${item.scope}:${item.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          ...item,
          key,
          providerDisplayName: source.displayName,
          driver: source.driver,
        });
      }
    }
    return items;
  })();
  const modelSuggestions = scanData?.modelSuggestions ?? [];
  const actionableModelSuggestionIds = new Set(
    modelSuggestions.filter((suggestion) => !suggestion.alreadyApplied).map((s) => s.id),
  );
  const selectedStateCount = [...selectedSuggestionIds].filter((id) =>
    actionableModelSuggestionIds.has(id),
  ).length;
  const isJobRunning = isStarting || watchedJob?.phase === "running";
  const hasAnyActionableData =
    rows.length > 0 ||
    turnOnSources.length > 0 ||
    partitioned.requiresLiveProbe.length > 0 ||
    partitioned.blocked.length > 0 ||
    discoveredInventory.length > 0 ||
    modelSuggestions.length > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps WelcomePage footer CTA counts synchronized with current selection
  useEffect(() => {
    onSelectionSummaryChange?.({
      projectCount: totals.projectCount,
      newProjectCount: totals.newProjectCount,
      chatCount: totals.chatCount,
      newChatCount: totals.newChatCount,
      stateCount: selectedStateCount,
      isRunning: isJobRunning,
      hasData: hasAnyActionableData,
    });
  }, [
    hasAnyActionableData,
    isJobRunning,
    onSelectionSummaryChange,
    selectedStateCount,
    totals.chatCount,
    totals.newChatCount,
    totals.newProjectCount,
    totals.projectCount,
  ]);

  const invalidateLoadedChats = () => {
    for (const [key, gen] of chatLoadGenRef.current.entries()) {
      chatLoadGenRef.current.set(key, gen + 1);
    }
    setProjectChatsByPath(new Map());
    setSelectedSessionIdsByPath(new Map());
  };

  const toggleProjectPath = (projectPath: string, checked: boolean) => {
    const next = new Set(effectiveSelectedPaths);
    if (checked) {
      next.add(projectPath);
    } else {
      next.delete(projectPath);
    }
    setSelectedPaths(next);
    setSelectedSessionIdsByPath((current) => {
      if (!current.has(projectPath)) return current;
      const updated = new Map(current);
      updated.delete(projectPath);
      return updated;
    });
  };

  const selectAllProjects = () => {
    setSelectedPaths(new Set(rows.map((row) => row.project.path)));
    setSelectedSessionIdsByPath(new Map());
  };

  const selectRecentProjects = () => {
    setSelectedPaths(new Set(selectMostRecentPaths(rows)));
    setSelectedSessionIdsByPath(new Map());
  };

  const clearSelectedProjects = () => {
    setSelectedPaths(new Set());
    setSelectedSessionIdsByPath(new Map());
  };

  const toggleSourceChip = (instanceId: ProviderInstanceId | "all") => {
    invalidateLoadedChats();
    if (instanceId === "all") {
      setActiveSourceIds(null);
      return;
    }
    const base = new Set(activeSourceIds ?? enabledReadyIds);
    if (base.has(instanceId)) {
      base.delete(instanceId);
    } else {
      base.add(instanceId);
    }
    setActiveSourceIds(base.size === 0 ? null : base);
  };

  const enableAllDetectedSources = async () => {
    for (const source of partitioned.disabledDetected) {
      await enableSource(source);
    }
  };

  const loadProjectChats = async (row: FilteredProjectRow, cursor?: string) => {
    const projectPath = row.project.path;
    const nextGen = (chatLoadGenRef.current.get(projectPath) ?? 0) + 1;
    chatLoadGenRef.current.set(projectPath, nextGen);
    const prev = projectChatsByPath.get(projectPath);
    setProjectChatsByPath((current) => {
      const next = new Map(current);
      next.set(projectPath, {
        chats: cursor ? (prev?.chats ?? []) : [],
        nextCursor: prev?.nextCursor ?? null,
        loading: true,
        error: null,
      });
      return next;
    });
    const result = await listProjectChatsCmd({
      environmentId,
      input: {
        workspaceRoot: projectPath,
        instanceIds: row.visibleSources.map((source) => source.instanceId),
        windowDays,
        ...(cursor === undefined ? {} : { cursor }),
        limit: 20,
      },
    });
    if (chatLoadGenRef.current.get(projectPath) !== nextGen) return;
    if (result._tag === "Success") {
      setProjectChatsByPath((current) => {
        const next = new Map(current);
        const existingChats = cursor ? (current.get(projectPath)?.chats ?? []) : [];
        next.set(projectPath, {
          chats: [...existingChats, ...result.value.chats],
          nextCursor: result.value.nextCursor,
          loading: false,
          error: null,
        });
        return next;
      });
    } else if (!isAtomCommandInterrupted(result)) {
      setProjectChatsByPath((current) => {
        const next = new Map(current);
        next.set(projectPath, {
          chats: current.get(projectPath)?.chats ?? [],
          nextCursor: null,
          loading: false,
          error:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            gt("Could not load chats for this project."),
        });
        return next;
      });
    }
  };

  const toggleProjectExpand = (row: FilteredProjectRow) => {
    const projectPath = row.project.path;
    const next = new Set(expandedProjectPaths);
    if (next.has(projectPath)) {
      next.delete(projectPath);
    } else {
      next.add(projectPath);
      if (!projectChatsByPath.has(projectPath)) {
        void loadProjectChats(row);
      }
    }
    setExpandedProjectPaths(next);
  };

  const toggleChatSelection = (
    projectPath: string,
    sessionId: string,
    allLoadedIds: ReadonlyArray<string>,
  ) => {
    const existing = selectedSessionIdsByPath.get(projectPath);
    const working = new Set(
      existing ?? (effectiveSelectedPaths.has(projectPath) ? allLoadedIds : []),
    );
    if (working.has(sessionId)) {
      working.delete(sessionId);
    } else {
      working.add(sessionId);
    }
    if (working.size === 0) {
      // Unchecking every loaded chat unchecks the project instead of importing all chats.
      toggleProjectPath(projectPath, false);
      return;
    }
    setSelectedSessionIdsByPath((current) => {
      const next = new Map(current);
      next.set(projectPath, working);
      return next;
    });
    if (!effectiveSelectedPaths.has(projectPath)) {
      const nextSelected = new Set(effectiveSelectedPaths);
      nextSelected.add(projectPath);
      setSelectedPaths(nextSelected);
    }
  };

  const startImport = async (): Promise<boolean> => {
    if (!canOperate || isJobRunning) return false;
    if (totals.projectCount === 0 && selectedStateCount === 0) return false;
    setInlineError(null);
    setIsStarting(true);

    const sessionOverrides = new Map<string, ReadonlyArray<string>>();
    for (const [projectPath, sessionSet] of selectedSessionIdsByPath.entries()) {
      if (sessionSet.size > 0) {
        sessionOverrides.set(projectPath, [...sessionSet]);
      }
    }
    const actionableSelectedSuggestions = [...selectedSuggestionIds].filter((id) =>
      actionableModelSuggestionIds.has(id),
    );
    const payload = buildProviderImportStartPayload({
      rows,
      selectedPaths: effectiveSelectedPaths,
      activeInstanceIds: effectiveSourceFilter === null ? null : [...effectiveSourceFilter],
      selectedSessionIdsByPath: sessionOverrides,
      windowDays,
      applyModelSuggestionIds: canWriteSettings ? actionableSelectedSuggestions : [],
    });

    const result = await startImportCmd({ environmentId, input: payload });
    setIsStarting(false);
    if (result._tag === "Success") {
      silenceProviderImportToast(result.value.jobId);
      setWatchedJobId(result.value.jobId);
      return true;
    }
    if (!isAtomCommandInterrupted(result)) {
      setInlineError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt("Could not start the import."),
      );
    }
    return false;
  };

  const cancelActiveImport = async () => {
    if (!watchedJob || watchedJob.phase !== "running") return;
    await cancelImportCmd({ environmentId, input: { jobId: watchedJob.jobId } });
  };

  const continueInBackground = () => {
    if (!watchedJob) return;
    unsilenceProviderImportToast(watchedJob.jobId);
    bumpToastSilence((v) => v + 1);
    onContinueInBackground?.(watchedJob);
  };

  const undoFinishedImport = async () => {
    if (!watchedJob || !watchedJob.canUndo || isUndoing) return;
    const prompt = requestConfirmDialog(
      gt(
        "Remove the {chats} imported chats and {projects} newly created projects from this import? Original files on disk are untouched.",
        {
          chats: watchedJob.importedChatsCount,
          projects: watchedJob.importedProjectsCount,
        },
      ),
      { variant: "destructive" },
    );
    const confirmed = prompt === undefined ? true : await prompt;
    if (!confirmed) return;
    setIsUndoing(true);
    const result = await undoImportCmd({ environmentId, input: { jobId: watchedJob.jobId } });
    setIsUndoing(false);
    if (result._tag === "Success") {
      const { removedThreads, keptActiveThreads, removedProjects } = result.value;
      toastManager.add({
        type: "info",
        title: gt("Import undone"),
        description:
          keptActiveThreads > 0
            ? gt(
                "Removed {threads} imported chats and {projects} projects. Kept {kept} chats that already have new activity.",
                { threads: removedThreads, projects: removedProjects, kept: keptActiveThreads },
              )
            : gt("Removed {threads} imported chats and {projects} projects.", {
                threads: removedThreads,
                projects: removedProjects,
              }),
      });
      setScanTick((v) => v + 1);
    } else if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not undo import"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("Please try again."),
      });
    }
  };

  const openImportedProject = (projectId: ProjectId) => {
    if (onOpenProject) {
      onOpenProject(projectId);
      return;
    }
    void handleNewThread(scopeProjectRef(environmentId, projectId));
  };

  useImperativeHandle(actionRef, () => ({
    startImport,
    refreshScan: () => setScanTick((v) => v + 1),
  }));

  if (watchedJob && isImportJobActive(watchedJob)) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="space-y-3 rounded-lg border border-border/70 bg-card/60 p-4"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Loader2Icon className="size-4 animate-spin text-primary" aria-hidden />
            <T>Importing provider history…</T>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {watchedJob.percent ?? 0}%
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuenow={watchedJob.percent ?? 0}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={gt("Import progress")}
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-200"
            style={{ width: `${Math.max(4, watchedJob.percent ?? 0)}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {watchedJob.detail ??
              (watchedJob.currentProjectTitle
                ? gt("Importing {project} ({completed} of {total} projects)", {
                    project: watchedJob.currentProjectTitle,
                    completed: watchedJob.completedProjects,
                    total: watchedJob.totalProjects,
                  })
                : gt("{chats} chats imported so far", { chats: watchedJob.importedChatsCount }))}
          </span>
          <span className="tabular-nums">
            {gt("{imported} imported · {skipped} already present", {
              imported: watchedJob.importedChatsCount,
              skipped: watchedJob.skippedAlreadyImportedCount,
            })}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button size="xs" variant="ghost-muted" onClick={() => void cancelActiveImport()}>
            <T>Cancel</T>
          </Button>
          {onContinueInBackground ? (
            <Button size="xs" variant="outline" onClick={continueInBackground}>
              <T>Continue in background</T>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (watchedJob && isImportJobTerminal(watchedJob)) {
    const isFailed = watchedJob.phase === "failed";
    const isUndone = watchedJob.phase === "undone";
    return (
      <div
        role="status"
        aria-live="polite"
        className="space-y-3 rounded-lg border border-border/70 bg-card/60 p-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {isFailed ? (
              <XCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            ) : (
              <CheckCircle2Icon
                className="mt-0.5 size-4 shrink-0 text-success-foreground"
                aria-hidden
              />
            )}
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {isFailed
                  ? gt("Import failed")
                  : isUndone
                    ? gt("Import undone")
                    : watchedJob.phase === "cancelled"
                      ? gt("Import cancelled")
                      : gt("Import complete")}
              </p>
              <p className="text-xs text-muted-foreground">
                {watchedJob.error ??
                  watchedJob.detail ??
                  gt(
                    "{chats} chats imported · {already} already present · {projects} projects added",
                    {
                      chats: watchedJob.importedChatsCount,
                      already: watchedJob.skippedAlreadyImportedCount,
                      projects: watchedJob.importedProjectsCount,
                    },
                  )}
              </p>
            </div>
          </div>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              invalidateLoadedChats();
              setExpandedProjectPaths(new Set());
              setSelectedPaths(null);
              setWatchedJobId(null);
              setScanTick((v) => v + 1);
            }}
          >
            <T>Import more</T>
          </Button>
        </div>

        {watchedJob.failures.length > 0 ? (
          <div className="space-y-1 rounded-md border border-warning/30 bg-warning/5 p-2.5 text-xs">
            <p className="font-medium text-foreground">
              <T>
                Skipped items (<Var>{watchedJob.failures.length}</Var>)
              </T>
            </p>
            <ul className="space-y-0.5 text-muted-foreground">
              {(() => {
                const seen = new Set<string>();
                return watchedJob.failures
                  .filter((failure) => {
                    const key = `${failure.driver}:${failure.title}:${failure.reason}`;
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                  })
                  .slice(0, 5)
                  .map((failure) => (
                    <li key={`${failure.driver}:${failure.title}:${failure.reason}`}>
                      <span className="font-medium text-foreground">{failure.title}:</span>{" "}
                      {failure.reason}
                    </li>
                  ));
              })()}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {watchedJob.hasMoreOlderChats ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                invalidateLoadedChats();
                setExpandedProjectPaths(new Set());
                setSelectedPaths(null);
                setWindowDays(null);
                setWatchedJobId(null);
                setCustomizeOpen(true);
              }}
            >
              <T>Import older chats</T>
            </Button>
          ) : null}
          {watchedJob.canUndo ? (
            <Button
              size="xs"
              variant="outline"
              disabled={isUndoing}
              onClick={() => void undoFinishedImport()}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden />
              {isUndoing ? gt("Undoing…") : gt("Undo import")}
            </Button>
          ) : null}
          {watchedJob.landingProjectId !== null && !isUndone ? (
            <Button size="xs" onClick={() => openImportedProject(watchedJob.landingProjectId!)}>
              <T>Open project</T>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (scanLoading && scanData === null) {
    return (
      <div role="status" className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" aria-hidden />
        <T>Scanning coding agent history…</T>
      </div>
    );
  }

  if (scanError !== null && scanData === null) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-3 text-sm text-muted-foreground"
      >
        <span>{scanError}</span>
        <Button size="xs" variant="outline" onClick={() => setScanTick((v) => v + 1)}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  if (!hasAnyActionableData) {
    return (
      <div className="space-y-2 rounded-lg border border-border/60 bg-card/40 p-3.5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium text-foreground">
            <T>No coding agent history found yet</T>
          </p>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={scanLoading}
            onClick={() => setScanTick((v) => v + 1)}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
            <T>Re-scan</T>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>
            Once you have sessions in Claude Code, Codex, Pi, or another supported harness on this
            machine, you can import them here anytime without modifying the original history.
          </T>
        </p>
      </div>
    );
  }

  const readySourceNames = partitioned.enabledReady.map((source) => source.displayName);

  return (
    <div className="space-y-3">
      {/* Provider source chips */}
      {partitioned.enabledReady.length > 0 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={gt("Provider filter")}
        >
          {filterSources.length > 1 ? (
            <Button
              size="xs"
              variant={activeSourceIds === null ? "secondary" : "ghost-muted"}
              onClick={() => toggleSourceChip("all")}
            >
              <T>All</T>
            </Button>
          ) : null}
          {filterSources.map((source) => {
            const selected = activeSourceIds === null || activeSourceIds.has(source.instanceId);
            return (
              <Button
                key={source.instanceId}
                size="xs"
                variant={selected ? "secondary" : "ghost-muted"}
                onClick={() => toggleSourceChip(source.instanceId)}
              >
                <ProviderInstanceIcon
                  driverKind={source.driver}
                  displayName={source.displayName}
                  iconClassName="size-3.5"
                />
                <span>{source.displayName}</span>
                <span className="text-muted-foreground tabular-nums">({source.chatCount})</span>
              </Button>
            );
          })}
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={scanLoading}
            aria-label={gt("Re-scan provider history")}
            onClick={() => setScanTick((v) => v + 1)}
          >
            <RefreshCwIcon className="size-3" aria-hidden />
          </Button>
        </div>
      ) : null}

      {/* Detected-but-disabled providers: explicit user action, never auto-enabled */}
      {turnOnSources.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">
              <T>Turn on to import</T>
            </p>
            {turnOnSources.length > 1 && canManageProviders ? (
              <Button
                size="xs"
                variant="outline"
                disabled={enablingInstanceIds.size > 0}
                onClick={() => void enableAllDetectedSources()}
              >
                <T>Turn on all detected</T>
              </Button>
            ) : null}
          </div>
          <div className="space-y-1.5">
            {turnOnSources.map((source) => {
              const enabling = enablingInstanceIds.has(source.instanceId);
              return (
                <div
                  key={source.instanceId}
                  className="flex items-center justify-between gap-3 rounded-md bg-background/70 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ProviderInstanceIcon
                      driverKind={source.driver}
                      displayName={source.displayName}
                      iconClassName="size-4"
                    />
                    <span className="truncate font-medium text-foreground">
                      {source.displayName}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {gt("{chats} chats · {projects} projects", {
                        chats: source.chatCount,
                        projects: source.projectCount,
                      })}
                    </span>
                  </div>
                  {canManageProviders ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={enabling}
                      onClick={() => void enableSource(source)}
                    >
                      {enabling ? gt("Turning on…") : gt("Turn on")}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {idleDetectedSources.length > 0 ? (
        <p className="text-2xs text-muted-foreground">
          {gt("Also detected, with nothing to import yet: {names}", {
            names: idleDetectedSources.map((source) => source.displayName).join(", "),
          })}
        </p>
      ) : null}

      {/* Shared-home duplicate info notice */}
      {partitioned.sharedHomeDuplicates.length > 0 ? (
        <p className="text-2xs text-muted-foreground">
          {partitioned.sharedHomeDuplicates
            .map((source) =>
              gt("{name} shares history with {primary} (deduplicated automatically).", {
                name: source.displayName,
                primary:
                  source.sharedHomeWithDisplayName ?? String(source.sharedHomeWithInstanceId),
              }),
            )
            .join(" ")}
        </p>
      ) : null}

      {/* Opt-in ACP / live-probed providers */}
      {partitioned.requiresLiveProbe.length > 0 && !includeLiveProbe ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-card/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            <T>
              <Var>
                {partitioned.requiresLiveProbe.map((source) => source.displayName).join(", ")}
              </Var>{" "}
              lists sessions on demand.
            </T>
          </span>
          <div className="flex items-center gap-2">
            {/* ACP lists sessions per folder; a fresh install has no projects to enumerate, so let the user name one. */}
            <Input
              size="sm"
              value={liveProbeCwdInput}
              onChange={(event) => setLiveProbeCwdInput(event.target.value)}
              placeholder={gt("Folder to check (optional)")}
              aria-label={gt("Folder to check (optional)")}
            />
            <Button size="xs" variant="outline" onClick={() => setIncludeLiveProbe(true)}>
              <T>Check for sessions</T>
            </Button>
          </div>
        </div>
      ) : null}

      {/* Blocked sources remediation */}
      {partitioned.blocked.length > 0 ? (
        <ImportRemediationStep
          sources={partitioned.blocked}
          isPrimaryLocalEnvironment={isPrimaryLocal}
          busy={scanLoading}
          onRecheck={() => setScanTick((v) => v + 1)}
        />
      ) : null}

      {/* Compact default summary OR low-yield banner */}
      {rows.length > 0 ? (
        <div className="space-y-3 rounded-lg border border-border/70 bg-card/50 p-3.5">
          {smartDefault.isLowYield && selectedPaths === null ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  {gt(
                    "{count, plural, one {Found {count} project} other {Found {count} projects}}",
                    { count: rows.length },
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  <T>None are selected yet. Choose the ones to bring in, or select them all.</T>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    clearSelectedProjects();
                    setCustomizeOpen(true);
                  }}
                >
                  <T>Choose projects</T>
                </Button>
                {selectMostRecentPaths(rows).length > 0 ? (
                  <Button size="xs" variant="outline" onClick={selectRecentProjects}>
                    <T>Pick the most recent</T>
                  </Button>
                ) : null}
                <Button size="xs" onClick={selectAllProjects}>
                  <T>Select all</T>
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">
                  {totals.projectCount > 0
                    ? gt(
                        "{projects, plural, one {Ready to import {projects} project} other {Ready to import {projects} projects}} ({chats, plural, one {{chats} chat} other {{chats} chats}})",
                        { projects: totals.projectCount, chats: totals.chatCount },
                      )
                    : gt("No projects selected for import")}
                </p>
                {totals.archivedProjectCount > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {gt(
                      "{count, plural, one {Brings back {count} archived project.} other {Brings back {count} archived projects.}}",
                      { count: totals.archivedProjectCount },
                    )}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {readySourceNames.length > 0 ? <span>{readySourceNames.join(" · ")}</span> : null}
                  {totals.hasNativeResume ? (
                    <Badge variant="outline" size="sm">
                      <T>Native resume</T>
                    </Badge>
                  ) : null}
                  {totals.hasPortableHandoff ? (
                    <Badge variant="outline" size="sm">
                      <T>Portable handoff (recent 200 messages)</T>
                    </Badge>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  aria-expanded={customizeOpen}
                  onClick={() => setCustomizeOpen((open) => !open)}
                >
                  <SlidersHorizontalIcon className="size-3.5" aria-hidden />
                  {customizeOpen ? gt("Hide details") : gt("Customize…")}
                </Button>
                {!hidePrimaryAction ? (
                  <Button
                    size="xs"
                    disabled={
                      !canOperate ||
                      isJobRunning ||
                      (totals.projectCount === 0 && selectedStateCount === 0)
                    }
                    onClick={() => void startImport()}
                  >
                    {surface === "settings" ? gt("Import selected") : gt("Import")}
                  </Button>
                ) : null}
              </div>
            </div>
          )}

          {/* Portable handoff privacy disclosure */}
          {totals.hasPortableHandoff ? (
            <div className="flex items-start gap-2 rounded-md border border-border/60 bg-background/60 px-2.5 py-2 text-2xs text-muted-foreground">
              <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                <T>
                  Continuing a portable handoff with a different model sends up to 200 recent
                  messages from that transcript to the chosen model&apos;s provider.
                </T>
              </span>
            </div>
          ) : null}

          {/* Expandable Customize panel */}
          <Collapsible open={customizeOpen} onOpenChange={setCustomizeOpen}>
            <CollapsiblePanel>
              <div className="space-y-4 border-t border-border/60 pt-3">
                {/* Time window + Bulk select */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="flex flex-wrap items-center gap-1"
                    role="group"
                    aria-label={gt("History time range")}
                  >
                    {WINDOW_OPTIONS.map((option) => (
                      <Button
                        key={String(option.value)}
                        size="xs"
                        variant={windowDays === option.value ? "secondary" : "ghost-muted"}
                        onClick={() => {
                          if (windowDays === option.value) return;
                          invalidateLoadedChats();
                          setExpandedProjectPaths(new Set());
                          setWindowDays(option.value);
                        }}
                      >
                        {m(option.label)}
                      </Button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <Button size="xs" variant="ghost-muted" onClick={selectAllProjects}>
                      <T>Select all</T>
                    </Button>
                    <Button size="xs" variant="ghost-muted" onClick={clearSelectedProjects}>
                      <T>Clear</T>
                    </Button>
                  </div>
                </div>

                {/* Layer 1: Projects & Chats */}
                <ScrollArea className="max-h-64">
                  <div className="space-y-1 pr-2">
                    {rows.map((row) => {
                      const projectPath = row.project.path;
                      const checked = effectiveSelectedPaths.has(projectPath);
                      const expanded = expandedProjectPaths.has(projectPath);
                      const loaded = projectChatsByPath.get(projectPath);
                      const { name, parent } = splitOnboardingProjectPath(projectPath);
                      const loadedIds = loaded?.chats.map((chat) => chat.sessionId) ?? [];
                      const sessionOverrides = selectedSessionIdsByPath.get(projectPath);

                      return (
                        <div
                          key={projectPath}
                          className="rounded-md border border-border/50 bg-background/50"
                        >
                          <div className="flex items-center gap-2 px-2.5 py-2">
                            <Checkbox
                              checked={checked}
                              aria-label={gt("Select {project}", { project: name })}
                              onCheckedChange={(value) =>
                                toggleProjectPath(projectPath, value === true)
                              }
                            />
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={gt("Show chats in {project}", { project: name })}
                              className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                              onClick={() => toggleProjectExpand(row)}
                            >
                              {expanded ? (
                                <ChevronDownIcon className="size-3.5" aria-hidden />
                              ) : (
                                <ChevronRightIcon className="size-3.5" aria-hidden />
                              )}
                            </button>
                            <span className="shrink-0 text-muted-foreground">
                              {row.project.git ? (
                                <FolderGit2Icon className="size-3.5" aria-hidden />
                              ) : (
                                <FolderIcon className="size-3.5" aria-hidden />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-foreground">
                                  {name}
                                </span>
                                {row.project.alreadyImported ? (
                                  <Badge variant="outline" size="sm">
                                    <T>In workspace</T>
                                  </Badge>
                                ) : null}
                                {row.project.archived === true ? (
                                  <Badge
                                    variant="outline"
                                    size="sm"
                                    title={gt(
                                      "Importing brings this project back from the archive.",
                                    )}
                                  >
                                    <T>Archived</T>
                                  </Badge>
                                ) : null}
                                {row.project.mirror === true ? (
                                  <Badge
                                    variant="outline"
                                    size="sm"
                                    title={gt(
                                      "This folder only mirrors an app's own storage. Your code is probably somewhere else.",
                                    )}
                                  >
                                    <T>Mirror folder</T>
                                  </Badge>
                                ) : null}
                              </div>
                              {parent ? (
                                <p className="truncate text-2xs text-muted-foreground">{parent}</p>
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {row.visibleSources.map((src) => (
                                <ProviderInstanceIcon
                                  key={src.instanceId}
                                  driverKind={src.driver}
                                  displayName={String(src.driver)}
                                  iconClassName="size-3.5"
                                />
                              ))}
                              <span className="text-2xs text-muted-foreground tabular-nums">
                                {gt("{count} chats", { count: row.chatCount })}
                              </span>
                            </div>
                          </div>

                          {expanded ? (
                            <div className="border-t border-border/50 bg-muted/20 px-3 py-2">
                              {loaded?.loading && loaded.chats.length === 0 ? (
                                <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                                  <Loader2Icon className="size-3 animate-spin" aria-hidden />
                                  <T>Loading chats…</T>
                                </p>
                              ) : loaded?.error ? (
                                <p className="text-2xs text-destructive">{loaded.error}</p>
                              ) : loaded && loaded.chats.length > 0 ? (
                                <div className="space-y-1">
                                  {loaded.chats.map((chat) => {
                                    const chatChecked =
                                      sessionOverrides === undefined
                                        ? checked
                                        : sessionOverrides.has(chat.sessionId);
                                    return (
                                      <label
                                        key={`${chat.instanceId}:${chat.sessionId}`}
                                        className="flex cursor-pointer items-center gap-2 py-0.5 text-2xs"
                                      >
                                        <Checkbox
                                          checked={chatChecked}
                                          onCheckedChange={() =>
                                            toggleChatSelection(
                                              projectPath,
                                              chat.sessionId,
                                              loadedIds,
                                            )
                                          }
                                        />
                                        <ProviderInstanceIcon
                                          driverKind={chat.driver}
                                          displayName={String(chat.driver)}
                                          iconClassName="size-3"
                                        />
                                        <span className="min-w-0 flex-1 truncate text-foreground">
                                          {chat.title}
                                        </span>
                                        {chat.alreadyImported ? (
                                          <span className="text-muted-foreground">
                                            <T>Imported</T>
                                          </span>
                                        ) : null}
                                        <span className="shrink-0 text-muted-foreground">
                                          {formatRelativeTimeLabel(
                                            chat.updatedAt,
                                            undefined,
                                            messages,
                                          )}
                                        </span>
                                      </label>
                                    );
                                  })}
                                  {loaded.nextCursor !== null ? (
                                    <div className="pt-1">
                                      <Button
                                        size="xs"
                                        variant="ghost-muted"
                                        disabled={loaded.loading}
                                        onClick={() =>
                                          void loadProjectChats(row, loaded.nextCursor ?? undefined)
                                        }
                                      >
                                        {loaded.loading ? gt("Loading…") : gt("Load more chats")}
                                      </Button>
                                    </div>
                                  ) : null}
                                </div>
                              ) : (
                                <p className="text-2xs text-muted-foreground">
                                  <T>No chats found in this time range.</T>
                                </p>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>

                {/* Layer 2: Agents, Skills & MCP Inventory (read-only) */}
                {discoveredInventory.length > 0 ? (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={
                        <button
                          type="button"
                          className="flex w-full items-center justify-between text-left text-xs font-medium text-foreground"
                        />
                      }
                    >
                      <span className="flex items-center gap-1.5">
                        <LayersIcon className="size-3.5 text-muted-foreground" aria-hidden />
                        <T>
                          Discovered skills &amp; agents (<Var>{discoveredInventory.length}</Var>)
                        </T>
                      </span>
                      <span className="text-2xs font-normal text-muted-foreground">
                        <T>Read automatically</T>
                      </span>
                    </CollapsibleTrigger>
                    <CollapsiblePanel>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {discoveredInventory.slice(0, 24).map((item) => (
                          <Badge key={item.key} variant="outline" size="sm">
                            {item.name} · {item.providerDisplayName}
                          </Badge>
                        ))}
                      </div>
                    </CollapsiblePanel>
                  </Collapsible>
                ) : null}

                {/* Layer 3: Opt-in non-secret Preferences */}
                {modelSuggestions.length > 0 ? (
                  <div className="space-y-1.5 border-t border-border/50 pt-3">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <StarIcon className="size-3.5 text-muted-foreground" aria-hidden />
                      <T>Suggested favorite models (optional)</T>
                    </div>
                    <p className="text-2xs text-muted-foreground">
                      <T>Adds to your T3 favorites without replacing existing defaults.</T>
                    </p>
                    <div className="space-y-1">
                      {modelSuggestions.map((suggestion) => {
                        const checked = selectedSuggestionIds.has(suggestion.id);
                        return (
                          <label
                            key={suggestion.id}
                            className="flex cursor-pointer items-center gap-2 text-xs"
                          >
                            <Checkbox
                              checked={checked}
                              disabled={!canWriteSettings}
                              onCheckedChange={(value) => {
                                const next = new Set(selectedSuggestionIds);
                                if (value === true) next.add(suggestion.id);
                                else next.delete(suggestion.id);
                                setSelectedSuggestionIds(next);
                              }}
                            />
                            <span className="font-medium text-foreground">
                              {suggestion.modelName ?? suggestion.modelSlug}
                            </span>
                            <span className="text-2xs text-muted-foreground">
                              ({suggestion.modelSlug})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </CollapsiblePanel>
          </Collapsible>

          {/* Non-destructive assurance & scan limit notice */}
          <p className="text-2xs text-muted-foreground">
            <T>T3 reads your history without modifying or deleting the original files.</T>
          </p>
          {scanData?.truncated ? (
            <p className="text-2xs text-muted-foreground" role="status">
              <T>Scan limit reached. Some older projects or chats may not be listed.</T>
            </p>
          ) : null}
        </div>
      ) : null}

      {inlineError ? (
        <p role="alert" className="text-xs text-destructive">
          {inlineError}
        </p>
      ) : null}
    </div>
  );
}
