import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type {
  BugTicket,
  LoopRecord,
  OracleSignal,
  ResolvedRunCapabilities,
  TesterAdapterDescriptor,
  TesterAuthProfile,
  TesterCommand,
  TesterCommandResult,
  TesterEvent,
  TesterRun,
  TesterSetup,
  TesterState,
  TesterStep,
  TesterSuggestionsResult,
  TesterTargetDescriptor,
} from "@t3tools/contracts";
import { evaluateCircuitBreakers, sleepAbortable, waitForBuildHealthy } from "./LoopController.ts";
import {
  maestroExporterAdapter,
  playwrightExporterAdapter,
  visionYamlExporterAdapter,
  writeExportedRegression,
} from "./RegressionExporter.ts";
import { RunBundleStore, type TesterEventListener } from "./RunBundleStore.ts";
import {
  buildFailureDigest,
  fingerprintForFinding,
  reconcileTicketsAfterLoop,
  selectAutoHandoffBatch,
  upsertFindingIntoTickets,
} from "./TicketSynthesizer.ts";
import {
  executeSafeUndoFix,
  listCurrentDirtyPaths,
  snapshotWorkspaceFiles,
  type RecordedFixDelta,
} from "./UndoEngine.ts";
import { createCombinedProvider } from "./providers/CombinedProvider.ts";
import {
  androidJourneysProviderAdapter,
  firebaseAppTestingProviderAdapter,
  mcpTesterProviderAdapter,
  stagehandProviderAdapter,
} from "./providers/ExternalProviders.ts";
import { maestroProviderAdapter } from "./providers/MaestroProvider.ts";
import {
  detectWorkspacePlaywrightConfig,
  playwrightProviderAdapter,
  resolvePlaywrightCli,
} from "./providers/PlaywrightProvider.ts";
import { createVisionProvider } from "./providers/VisionProvider.ts";
import { TesterAdapterRegistry } from "./registry.ts";
import { AhoCorasickMasker, extractAllowedOrigin, maskAccessibilityTree, redactText } from "./secretMask.ts";
import { desktopSurfaceAdapter } from "./surfaces/DesktopSurface.ts";
import { androidSurfaceAdapter, iosSurfaceAdapter } from "./surfaces/MobileSurface.ts";
import { detectTauriConfig, tauriSurfaceAdapter } from "./surfaces/TauriSurface.ts";
import {
  electronSurfaceAdapter,
  mobileWebSurfaceAdapter,
  webSurfaceAdapter,
} from "./surfaces/WebSurface.ts";
import type {
  AdapterProbeContext,
  RecordedFindingInput,
  RecordedStepInput,
  ServerBrowserTesterHandle,
  TargetSurface,
  TesterHostBridge,
  TesterRunContext,
} from "./types.ts";
import { buildDiffSuggestions } from "./vision/planningProtocol.ts";

const AUTO_COUNTDOWN_MS = 5_000;
const MAX_CONCURRENT_RUNS = 4;

interface ActiveRunController {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly abort: AbortController;
  done: Promise<void>;
  activeSurface: TargetSurface | null;
  paused: boolean;
  resumeResolver: ((hint: string | null) => void) | null;
  pendingHint: string | null;
  countdownResolver: ((decision: "proceed" | "cancel" | "review") => void) | null;
  readonly loopHistory: Array<{
    readonly fixedFingerprints: Set<string>;
    readonly regressedFingerprints: Set<string>;
  }>;
}

interface ManualLoginSession {
  readonly threadId: string;
  readonly projectId: string;
  readonly origin: string;
  readonly browserProfileId: string;
  readonly handle: ServerBrowserTesterHandle;
}

function stableId(seed: string): string {
  return createHash("sha256").update(seed).digest("hex").slice(0, 16);
}

/**
 * Creates the default modular registry with all built-in targets, providers, and exporters.
 */
export function createDefaultTesterRegistry(stateDir: string): TesterAdapterRegistry {
  const visionProvider = createVisionProvider(join(stateDir, "tester-cache"));
  const combinedProvider = createCombinedProvider(visionProvider, playwrightProviderAdapter);

  return new TesterAdapterRegistry()
    .registerSurface(webSurfaceAdapter)
    .registerSurface(mobileWebSurfaceAdapter)
    .registerSurface(electronSurfaceAdapter)
    .registerSurface(tauriSurfaceAdapter)
    .registerSurface(iosSurfaceAdapter)
    .registerSurface(androidSurfaceAdapter)
    .registerSurface(desktopSurfaceAdapter)
    .registerProvider(visionProvider)
    .registerProvider(playwrightProviderAdapter)
    .registerProvider(combinedProvider)
    .registerProvider(maestroProviderAdapter)
    .registerProvider(mcpTesterProviderAdapter)
    .registerProvider(stagehandProviderAdapter)
    .registerProvider(firebaseAppTestingProviderAdapter)
    .registerProvider(androidJourneysProviderAdapter)
    .registerExporter(playwrightExporterAdapter)
    .registerExporter(visionYamlExporterAdapter)
    .registerExporter(maestroExporterAdapter);
}

/**
 * Top-level Omnitrix Tester composition root.
 *
 * Owns run lifecycle, preflight capability resolution, durable evidence & streaming
 * events, ticket review/handoff idempotency, multi-loop fixing, dual-mode undo,
 * regression export, named run profiles, and manual auth profile capture.
 */
export class TesterService {
  readonly registry: TesterAdapterRegistry;
  readonly store: RunBundleStore;

  private readonly activeRuns = new Map<string, ActiveRunController>();
  private readonly manualLogins = new Map<string, ManualLoginSession>();
  private readonly handoffLocks = new Set<string>();
  private readonly undoLocks = new Set<string>();
  private readonly cachedProbeInfo = new Map<
    string,
    {
      readonly desktopLiveAvailable: boolean;
      readonly targets: ReadonlyArray<TesterTargetDescriptor>;
      readonly adapters: ReadonlyArray<TesterAdapterDescriptor>;
    }
  >();

  private readonly stateDir: string;
  private readonly isEnabled: () => boolean;

  constructor(
    stateDir: string,
    isEnabled: () => boolean,
    registry?: TesterAdapterRegistry,
  ) {
    this.stateDir = stateDir;
    this.isEnabled = isEnabled;
    this.registry = registry ?? createDefaultTesterRegistry(stateDir);
    this.store = new RunBundleStore(stateDir);
  }

  async readState(
    threadId: string,
    projectId: string,
    probe?: AdapterProbeContext,
  ): Promise<TesterState> {
    const active = this.activeRuns.get(threadId);
    const journal = this.store.readJournal(threadId, active?.runId ?? null);
    const project = this.store.readProjectSettings(projectId);
    const cacheKey = `${threadId}:${projectId}`;
    let desktopLiveAvailable = false;
    let targets: ReadonlyArray<TesterTargetDescriptor> = [];
    let adapters: ReadonlyArray<TesterAdapterDescriptor> = [];

    if (probe) {
      targets = await this.registry.discoverTargets(probe);
      adapters = await this.registry.describeAdapters(probe);
      desktopLiveAvailable = probe.desktopLiveAvailable;
      this.cachedProbeInfo.set(cacheKey, { desktopLiveAvailable, targets, adapters });
    } else {
      const cached = this.cachedProbeInfo.get(cacheKey);
      if (cached) {
        desktopLiveAvailable = cached.desktopLiveAvailable;
        targets = cached.targets;
        adapters = cached.adapters;
      }
    }

    return {
      enabled: this.isEnabled(),
      desktopLiveAvailable,
      activeRunId: active?.runId ?? null,
      runs: journal.runs,
      profiles: project.profiles,
      authProfiles: project.authProfiles,
      dismissedFingerprints: project.dismissedFingerprints,
      targets: [...targets],
      adapters: [...adapters],
    };
  }

  async preflight(
    setup: TesterSetup,
    probe: AdapterProbeContext,
  ): Promise<ResolvedRunCapabilities> {
    return this.registry.resolveCapabilities(setup, probe);
  }

  async suggestions(host: TesterHostBridge): Promise<TesterSuggestionsResult> {
    const { touchedFiles } = await host.getGitDiff().catch(() => ({
      diffText: "",
      touchedFiles: [] as ReadonlyArray<string>,
    }));
    const hasWorkspacePlaywright =
      resolvePlaywrightCli(host.cwd) !== null || detectWorkspacePlaywrightConfig(host.cwd) !== null;
    const hasTauriApp = detectTauriConfig(host.cwd) !== null;
    const hasElectronApp = (await electronSurfaceAdapter.discoverTargets(await host.probeContext())).length > 0;
    const suggestions = buildDiffSuggestions(touchedFiles, hasWorkspacePlaywright);
    return {
      suggestions,
      hasWorkspacePlaywright,
      hasTauriApp,
      hasElectronApp,
    };
  }

  readEvidence(threadId: string, runId: string, seq: number) {
    return this.store.readStepEvidence(threadId, runId, seq);
  }

  subscribe(
    threadId: string,
    listener: TesterEventListener,
    afterSeq?: number,
  ): () => void {
    return this.store.subscribe(threadId, listener, afterSeq);
  }

  async shutdown(): Promise<void> {
    const runs = [...this.activeRuns.values()];
    for (const run of runs) {
      run.abort.abort(new Error("Tester stopped."));
      run.countdownResolver?.("cancel");
      run.resumeResolver?.(null);
      await run.activeSurface?.close().catch(() => {});
    }
    await Promise.allSettled(runs.map((r) => r.done));

    for (const login of this.manualLogins.values()) {
      await login.handle.close().catch(() => {});
    }
    this.manualLogins.clear();
  }

  async command(input: TesterCommand, host: TesterHostBridge): Promise<TesterCommandResult> {
    const { threadId, action } = input;
    if (!this.isEnabled()) {
      throw new Error("Enable App Tester in Settings → Omnitrix → Features first.");
    }

    const probe = await host.probeContext();

    switch (action._tag) {
      case "profile": {
        const settings = this.store.readProjectSettings(host.projectId);
        const filtered = settings.profiles.filter((p) => p.name !== action.name);
        if (action.setup) {
          if (filtered.length >= 24) {
            throw new Error("Remove an existing Run profile before saving another (limit 24).");
          }
          filtered.push({
            name: action.name,
            updatedAt: Date.now(),
            setup: action.setup,
          });
        }
        this.store.saveProjectSettings(host.projectId, {
          ...settings,
          profiles: filtered,
        });
        const state = await this.publishState(threadId, host.projectId, "profiles", "state_changed", probe);
        return { state };
      }

      case "authProfile": {
        return this.handleAuthProfile(threadId, action, host, probe);
      }

      case "start": {
        await this.startRun(threadId, action.id, action.setup, host, probe);
        const state = await this.readState(threadId, host.projectId, probe);
        return { state };
      }

      case "control": {
        await this.handleControl(threadId, action, host, probe);
        const state = await this.readState(threadId, host.projectId, probe);
        return { state };
      }

      case "takeover": {
        await this.handleTakeover(threadId, action, host, probe);
        const state = await this.readState(threadId, host.projectId, probe);
        return { state };
      }

      case "review": {
        await this.handleReview(threadId, action, host, probe);
        const state = await this.readState(threadId, host.projectId, probe);
        return { state };
      }

      case "undoFix": {
        await this.handleUndoFix(threadId, action.runId, action.loopIndex, action.selectedPaths, host, probe);
        const state = await this.readState(threadId, host.projectId, probe);
        return { state };
      }

      case "exportRegression": {
        const exported = this.handleExportRegression(
          threadId,
          action.runId,
          action.format,
          action.ticketIds,
          action.writeToWorkspace,
          host,
        );
        const state = await this.readState(threadId, host.projectId, probe);
        return { state, exported };
      }

      case "exportArtifacts": {
        const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
        const run = journal.runs.find((r) => r.id === action.runId);
        if (!run) throw new Error("Run not found.");
        const artifactDir = this.store.exportRunToProjectArtifacts(host.cwd, threadId, run);
        this.patchRun(threadId, host.projectId, run.id, (r) => ({ ...r, artifactDir }), "state_changed", probe);
        const state = await this.readState(threadId, host.projectId, probe);
        return { state, artifactDir };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Run orchestration & multi-loop execution
  // -------------------------------------------------------------------------

  private async startRun(
    threadId: string,
    runId: string,
    setup: TesterSetup,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<void> {
    const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    if (journal.runs.some((r) => r.id === runId)) return; // Idempotent duplicate start
    if (this.activeRuns.has(threadId)) {
      throw new Error("Stop the active test run before starting another.");
    }
    if (this.activeRuns.size >= MAX_CONCURRENT_RUNS) {
      throw new Error("Four tests are already running in this environment.");
    }

    const capabilities = await this.registry.resolveCapabilities(setup, probe);
    if (!capabilities.ready) {
      throw new Error(capabilities.setupReason ?? "Selected target or provider is not ready.");
    }

    const provider = this.registry.getProvider(setup.provider);
    if (!provider) {
      throw new Error(`Testing provider "${setup.provider}" is not registered.`);
    }

    const initialLoop: LoopRecord = {
      loopIndex: 1,
      startedAt: Date.now(),
      finishedAt: null,
      fixedCount: 0,
      openCount: 0,
      newCount: 0,
      regressedCount: 0,
      unverifiedCount: 0,
      preFixCheckpointRef: null,
      postFixCheckpointRef: null,
      handoffCommandId: null,
      handoffThreadId: null,
      handoffTicketIds: [],
      authoredPaths: [],
      buildRetries: 0,
      haltReason: null,
      undo: {
        mode: "unavailable",
        status: "unavailable",
        summary: "No fix has been applied in this loop yet.",
        affectedPaths: [],
        conflicts: [],
        appliedAt: null,
      },
    };

    const nextEventSeq = journal.eventSeq + 1;
    const newRun: TesterRun = {
      id: runId,
      eventSeq: nextEventSeq,
      startedAt: Date.now(),
      finishedAt: null,
      phase: "preflight",
      outcome: null,
      phaseDetail: `Starting ${capabilities.providerLabel}…`,
      setup,
      capabilities,
      activeLoop: 1,
      tabId: null,
      popupTabIds: [],
      activeTabId: null,
      knownStepTotal: null,
      completedStepCount: 0,
      totalCostUsd: 0,
      takeover: null,
      autoCountdown: null,
      steps: [],
      signals: [],
      tickets: [],
      loops: [initialLoop],
      artifactDir: null,
      remoteCancelStatus: null,
    };

    this.store.saveJournal(threadId, {
      ...journal,
      eventSeq: nextEventSeq,
      runs: [newRun, ...journal.runs],
    });

    const controller: ActiveRunController = {
      runId,
      threadId,
      projectId: host.projectId,
      abort: new AbortController(),
      done: Promise.resolve(),
      activeSurface: null,
      paused: false,
      resumeResolver: null,
      pendingHint: null,
      countdownResolver: null,
      loopHistory: [],
    };
    this.activeRuns.set(threadId, controller);
    await this.publishState(threadId, host.projectId, runId, "session_state", probe);

    const timeoutTimer = setTimeout(() => {
      controller.abort.abort(new Error(`Run time limit (${Math.round(setup.timeoutMs / 1000)}s) reached.`));
      controller.countdownResolver?.("cancel");
      controller.resumeResolver?.(null);
    }, setup.timeoutMs);

    controller.done = this.executeLoopCycle(controller, setup, capabilities, host, probe)
      .catch((err) => {
        if (!controller.abort.signal.aborted) {
          const msg = err instanceof Error ? err.message : String(err);
          this.patchRun(threadId, host.projectId, runId, (r) => ({
            ...r,
            phase: "halted",
            outcome: "incomplete",
            phaseDetail: redactText(msg, { maxLength: 300 }),
            finishedAt: Date.now(),
            tabId: null,
            activeTabId: null,
            takeover: null,
            autoCountdown: null,
          }), "session_state");
        }
      })
      .finally(() => {
        clearTimeout(timeoutTimer);
        if (this.activeRuns.get(threadId)?.runId === runId) {
          this.activeRuns.delete(threadId);
        }
        void this.publishState(threadId, host.projectId, runId, "session_state");
      });
    void controller.done.catch(() => {});
  }

  private async executeLoopCycle(
    controller: ActiveRunController,
    setup: TesterSetup,
    capabilities: ResolvedRunCapabilities,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
    startLoopIndex = 1,
  ): Promise<void> {
    const { threadId, projectId, runId } = controller;
    const provider = this.registry.getProvider(setup.provider)!;
    const masker = new AhoCorasickMasker(host.getKnownSecrets());
    let currentLoop = startLoopIndex;

    while (!controller.abort.signal.aborted) {
      if (!this.isEnabled()) {
        this.finalizeRun(threadId, projectId, runId, "halted", "cancelled", "Tester disabled.");
        return;
      }

      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        activeLoop: currentLoop,
        phase: "running",
        phaseDetail: currentLoop === 1 ? `Running ${capabilities.providerLabel}` : `Loop ${currentLoop}/${setup.maxLoops} · Re-verifying`,
        takeover: null,
        autoCountdown: null,
      }), "session_state");

      const currentFindings = new Set<string>();
      const snapshotBeforeLoop = this.getRun(threadId, runId);
      const priorOpen = (snapshotBeforeLoop?.tickets ?? []).filter(
        (t) => t.status === "new" || t.status === "open" || t.status === "regressed",
      );
      const priorFixed = (snapshotBeforeLoop?.tickets ?? []).filter((t) => t.status === "fixed");

      const runCtx: TesterRunContext = {
        threadId,
        projectId,
        cwd: host.cwd,
        runId,
        loopIndex: currentLoop,
        attemptId: `loop-${currentLoop}`,
        setup,
        capabilities,
        signal: controller.abort.signal,
        priorOpenTickets: priorOpen,
        priorFixedTickets: priorFixed,
        knownSecrets: host.getKnownSecrets(),

        openSurface: async (opts) => {
          const adapter = this.registry.getSurface(setup.surfaceKind);
          if (!adapter) throw new Error(`Target surface "${setup.surfaceKind}" unavailable.`);
          const projectSettings = this.store.readProjectSettings(projectId);
          const authProfile = setup.authProfileId
            ? projectSettings.authProfiles.find((p) => p.id === setup.authProfileId)
            : null;
          const surface = await adapter.open(
            {
              threadId,
              projectId,
              runId,
              setup,
              ...(opts?.viewportOverride ? { viewportOverride: opts.viewportOverride } : {}),
              browserProfileId: authProfile?.browserProfileId ?? null,
              onPopup: (popupTabId) => runCtx.recordPopupTab(popupTabId),
              onHumanTakeover: (taken) => {
                if (taken) {
                  controller.paused = true;
                  this.patchRun(threadId, projectId, runId, (r) => ({
                    ...r,
                    phase: "paused_human",
                    phaseDetail: "You have control of the live app",
                    takeover: {
                      reason: "user_requested",
                      message: "Interact directly with the app, then click Hand Back.",
                      owner: "human",
                      capturePaused: false,
                    },
                  }), "takeover_updated");
                }
              },
            },
            host,
          );
          controller.activeSurface = surface;
          return surface;
        },

        attachTab: (tabId) => {
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            tabId,
            activeTabId: tabId,
          }), "session_state");
        },

        recordPopupTab: (popupTabId) => {
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            popupTabIds: r.popupTabIds.includes(popupTabId) ? r.popupTabIds : [...r.popupTabIds, popupTabId],
            activeTabId: popupTabId,
          }), "session_state");
        },

        setKnownStepTotal: (total) => {
          this.patchRun(threadId, projectId, runId, (r) => ({ ...r, knownStepTotal: total }), "session_state");
        },

        setPhaseDetail: (detail) => {
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            phaseDetail: redactText(detail, { masker, maxLength: 180 }),
          }), "session_state");
        },

        requestTakeover: async (reason, message, capturePaused = false) => {
          controller.paused = true;
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            phase: "paused_human",
            phaseDetail: message,
            takeover: {
              reason,
              message,
              owner: "human",
              capturePaused,
            },
          }), "takeover_updated");

          const hint = await new Promise<string | null>((resolve) => {
            controller.resumeResolver = resolve;
          });
          controller.resumeResolver = null;
          controller.paused = false;
          controller.abort.signal.throwIfAborted();
          if (hint) controller.pendingHint = hint;

          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            phase: "running",
            phaseDetail: "Resuming after human handback…",
            takeover: null,
          }), "takeover_updated");
          return hint;
        },

        checkpoint: async () => {
          controller.abort.signal.throwIfAborted();
          if (!this.isEnabled()) throw new Error("Tester was disabled.");
          if (controller.paused) {
            const hint = await new Promise<string | null>((resolve) => {
              controller.resumeResolver = resolve;
            });
            controller.resumeResolver = null;
            controller.paused = false;
            if (hint) controller.pendingHint = hint;
            controller.abort.signal.throwIfAborted();
          }
        },

        consumeTakeoverHint: () => {
          const hint = controller.pendingHint;
          controller.pendingHint = null;
          return hint;
        },

        askModel: async (req) => {
          const response = await host.askModel(req, controller.abort.signal);
          if (response.estimatedCostUsd > 0) {
            this.patchRun(threadId, projectId, runId, (r) => ({
              ...r,
              totalCostUsd: Number((r.totalCostUsd + response.estimatedCostUsd).toFixed(4)),
            }), "state_changed");
          }
          return response;
        },

        recordStep: (stepInput: RecordedStepInput) => {
          const existing = this.getRun(threadId, runId);
          const seq = (existing?.steps.at(-1)?.seq ?? 0) + 1;
          const stepId = `step_${runId.slice(0, 6)}_${seq}`;
          const currentFrameCount = (existing?.steps ?? []).reduce(
            (acc, s) => acc + (s.hasBeforeFrame ? 1 : 0) + (s.hasAfterFrame ? 1 : 0),
            0,
          );
          const evidence = this.store.saveStepEvidence(threadId, runId, seq, {
            beforeFrame: stepInput.beforeFrame,
            afterFrame: stepInput.afterFrame,
            a11ySnapshot: stepInput.a11ySnapshot
              ? maskAccessibilityTree(stepInput.a11ySnapshot, masker)
              : null,
            currentFrameCount,
          });
          const step: TesterStep = {
            seq,
            stepId,
            loopIndex: stepInput.loopIndex,
            attemptId: stepInput.attemptId,
            flowId: stepInput.flowId ?? null,
            flowTitle: stepInput.flowTitle ?? null,
            at: Date.now(),
            durationMs: stepInput.durationMs ?? 0,
            phase: stepInput.phase,
            status: stepInput.status,
            hitBy: stepInput.hitBy ?? null,
            title: redactText(stepInput.title, { masker, maxLength: 240 }),
            actionSummary: redactText(stepInput.actionSummary, { masker, maxLength: 600 }),
            rationale: redactText(stepInput.rationale ?? "", { masker, maxLength: 500 }),
            routeOrScreen: redactText(stepInput.routeOrScreen ?? setup.url ?? "", { masker, maxLength: 240 }),
            logicalSize: stepInput.logicalSize ?? null,
            logicalPoint: stepInput.logicalPoint ?? null,
            searchAreaRect: stepInput.searchAreaRect ?? null,
            targetRect: stepInput.targetRect ?? null,
            semanticLocator: stepInput.semanticLocator ?? null,
            hasBeforeFrame: evidence.hasBeforeFrame,
            hasAfterFrame: evidence.hasAfterFrame,
            hasA11ySnapshot: evidence.hasA11ySnapshot,
            capturePausedReason: stepInput.capturePausedReason ?? null,
            tokenCostUsd: stepInput.tokenCostUsd ?? 0,
            oracleSignalIds: [...(stepInput.oracleSignalIds ?? [])],
          };
          this.store.appendRunEventLog(threadId, runId, { type: "step", seq, phase: step.phase, title: step.title });
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            completedStepCount: r.completedStepCount + 1,
            steps: [...r.steps.slice(-249), step],
          }), "step_recorded");
          return { seq, stepId };
        },

        recordSignal: (signal: OracleSignal) => {
          this.store.appendRunEventLog(threadId, runId, { type: "signal", kind: signal.kind, message: signal.message });
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            signals: [...r.signals.slice(-249), signal],
          }), "signal_recorded");
        },

        recordFinding: (finding: RecordedFindingInput) => {
          const projectSettings = this.store.readProjectSettings(projectId);
          const dismissedSet = new Set(projectSettings.dismissedFingerprints);
          const exactFingerprint = fingerprintForFinding(finding.causalKey, finding.routeOrScreen);
          currentFindings.add(exactFingerprint);
          this.patchRun(threadId, projectId, runId, (r) => {
            const nextTickets = upsertFindingIntoTickets(r.tickets, finding, {
              runId,
              loopIndex: currentLoop,
              surfaceKind: setup.surfaceKind,
              dismissedFingerprints: dismissedSet,
              masker,
            });
            this.store.writeTicketsSnapshot(threadId, runId, nextTickets);
            return { ...r, tickets: nextTickets };
          }, "tickets_updated");
        },

        isCostBudgetExceeded: () => {
          const current = this.getRun(threadId, runId);
          return (current?.totalCostUsd ?? 0) >= setup.maxCostUsd;
        },

        getAccumulatedCostUsd: () => this.getRun(threadId, runId)?.totalCostUsd ?? 0,
      };

      let outcome;
      try {
        outcome = await provider.run(runCtx);
      } catch (err) {
        if (controller.abort.signal.aborted) {
          this.finalizeRun(threadId, projectId, runId, "halted", "cancelled", "Stopped by user.");
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        runCtx.recordStep({
          loopIndex: currentLoop,
          attemptId: `loop-${currentLoop}`,
          phase: "notice",
          status: "failed",
          title: "Run blocked",
          actionSummary: message,
        });
        outcome = {
          completedChecks: 0,
          passedChecks: 0,
          failedChecks: 0,
          blockedChecks: 1,
          skippedChecks: 0,
          summary: message,
          incompleteReason: message,
        };
      } finally {
        controller.activeSurface = null;
      }

      if (controller.abort.signal.aborted) {
        this.finalizeRun(threadId, projectId, runId, "halted", "cancelled", "Stopped by user.");
        return;
      }

      // Triage & cross-loop reconciliation
      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        phase: "triaging",
        phaseDetail: "Synthesizing bug tickets…",
        tabId: null,
        activeTabId: null,
      }), "session_state");

      const preTriage = this.getRun(threadId, runId)!;
      const checksExecuted = outcome.completedChecks > 0 && outcome.blockedChecks === 0 && !outcome.incompleteReason;
      const reconciled = reconcileTicketsAfterLoop({
        priorTickets: preTriage.tickets,
        currentLoopFindings: currentFindings,
        loopIndex: currentLoop,
        checksExecuted,
        blockedOrIncompleteReason: outcome.incompleteReason ?? (outcome.blockedChecks > 0 ? outcome.summary : null),
      });

      const autoSelection = selectAutoHandoffBatch(
        reconciled.tickets,
        setup.handoffMode,
        setup.batchCapPerLoop,
      );

      controller.loopHistory.push({
        fixedFingerprints: new Set(
          autoSelection.updatedTickets.filter((t) => t.status === "fixed").map((t) => t.fingerprint),
        ),
        regressedFingerprints: new Set(
          autoSelection.updatedTickets.filter((t) => t.status === "regressed").map((t) => t.fingerprint),
        ),
      });

      this.store.writeTicketsSnapshot(threadId, runId, autoSelection.updatedTickets);

      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        tickets: autoSelection.updatedTickets,
        remoteCancelStatus: outcome.remoteCancelStatus ?? r.remoteCancelStatus,
        loops: r.loops.map((l) =>
          l.loopIndex === currentLoop
            ? {
                ...l,
                finishedAt: Date.now(),
                fixedCount: reconciled.fixedCount,
                openCount: reconciled.openCount,
                newCount: reconciled.newCount,
                regressedCount: reconciled.regressedCount,
                unverifiedCount: reconciled.unverifiedCount,
              }
            : l,
        ),
      }), "loop_updated");

      const activeDefects = autoSelection.updatedTickets.filter(
        (t) => t.status !== "fixed" && t.status !== "dismissed" && t.category !== "setup_flake",
      );

      // Green completion!
      if (activeDefects.length === 0 && !outcome.incompleteReason && outcome.blockedChecks === 0) {
        const terminalOutcome =
          setup.runMode === "exploratory" && autoSelection.updatedTickets.length === 0
            ? "no_findings"
            : "passed";
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "completed",
          terminalOutcome,
          terminalOutcome === "no_findings"
            ? "No issues found in this run."
            : reconciled.fixedCount > 0
              ? `All ${reconciled.fixedCount} finding(s) verified fixed!`
              : outcome.summary,
        );
        return;
      }

      // Incomplete run with no actionable tickets
      if (activeDefects.length === 0 && (outcome.incompleteReason || outcome.blockedChecks > 0)) {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "halted",
          "incomplete",
          outcome.incompleteReason ?? outcome.summary,
        );
        return;
      }

      // Review mode or pauseBetweenLoops -> stop in triaging for human ticket review
      if (setup.handoffMode === "review" || setup.pauseBetweenLoops || autoSelection.selectedIds.length === 0) {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "completed",
          "findings",
          `${activeDefects.length} finding(s) ready for review.`,
        );
        return;
      }

      // Evaluate anti-churn circuit breakers before dispatching another auto fix
      const latestRun = this.getRun(threadId, runId)!;
      const breaker = evaluateCircuitBreakers({
        loopIndex: currentLoop,
        setup,
        tickets: latestRun.tickets,
        loops: latestRun.loops,
        historyByLoop: controller.loopHistory,
      });
      if (breaker.shouldHalt) {
        this.patchRun(threadId, projectId, runId, (r) => ({
          ...r,
          loops: r.loops.map((l) =>
            l.loopIndex === currentLoop ? { ...l, haltReason: breaker.reason } : l,
          ),
        }), "loop_updated");
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "halted",
          "findings",
          breaker.reason ?? "Auto-fix halted.",
        );
        return;
      }

      // Auto Mode: 5-second interruptible countdown toast!
      const destination =
        setup.fixDestination === "active-thread" && (await host.isThreadBusy())
          ? "fix-subthread"
          : setup.fixDestination;
      const endsAt = Date.now() + AUTO_COUNTDOWN_MS;
      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        phase: "triaging",
        phaseDetail: `Shipping ${autoSelection.selectedIds.length} confirmed bug(s) in 5s…`,
        autoCountdown: {
          runId,
          loopIndex: currentLoop,
          ticketIds: autoSelection.selectedIds,
          queuedTicketIds: autoSelection.queuedIds,
          endsAt,
          destination,
        },
      }), "countdown_updated");

      const decision = await new Promise<"proceed" | "cancel" | "review">((resolve) => {
        controller.countdownResolver = resolve;
        const timer = setTimeout(() => resolve("proceed"), AUTO_COUNTDOWN_MS);
        const onAbort = () => {
          clearTimeout(timer);
          resolve("cancel");
        };
        controller.abort.signal.addEventListener("abort", onAbort, { once: true });
      });
      controller.countdownResolver = null;
      this.patchRun(threadId, projectId, runId, (r) => ({ ...r, autoCountdown: null }), "countdown_updated");

      if (decision === "cancel" || controller.abort.signal.aborted) {
        this.finalizeRun(threadId, projectId, runId, "halted", "cancelled", "Auto-fix cancelled.");
        return;
      }
      if (decision === "review") {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "completed",
          "findings",
          "Switched to Review mode.",
        );
        return;
      }

      // Dispatch auto-fix batch and wait for fix turn + Build/HMR Gate!
      const commandId = `tester:${stableId(`${runId}:loop:${currentLoop}:${autoSelection.selectedIds.join(",")}`)}`;
      const dispatched = await this.dispatchTicketsWithUndoTracking({
        threadId,
        projectId,
        runId,
        loopIndex: currentLoop,
        ticketIds: autoSelection.selectedIds,
        destination,
        commandId,
        userNote: null,
        host,
      });

      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        phase: "fixing",
        phaseDetail: `Coding agent fixing ${autoSelection.selectedIds.length} bug(s)…`,
      }), "session_state");

      await host.waitForFixTurnCompletion({
        targetThreadId: dispatched.targetThreadId,
        commandId,
        signal: controller.abort.signal,
        onApprovalPause: (paused) => {
          this.patchRun(threadId, projectId, runId, (r) => ({
            ...r,
            phase: paused ? "paused_human" : "fixing",
            phaseDetail: paused
              ? "Coding agent is waiting for your approval in chat"
              : "Coding agent resuming fix…",
            takeover: paused
              ? {
                  reason: "agent_approval",
                  message: "Answer the coding agent's approval or question in chat to continue the loop.",
                  owner: "human",
                  capturePaused: false,
                }
              : null,
          }), "takeover_updated");
        },
      });

      // Record post-fix worktree state for UndoEngine
      await this.finalizePostFixUndoSnapshot(threadId, projectId, runId, currentLoop, dispatched.preFixCheckpointRef, dispatched.preDirtyPaths, host);

      if (controller.abort.signal.aborted) {
        this.finalizeRun(threadId, projectId, runId, "halted", "cancelled", "Stopped after fix turn.");
        return;
      }

      // Build & HMR Health Gate (up to 2 build-fix retries without burning a UI loop)
      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        phase: "waiting_rebuild",
        phaseDetail: "Waiting for dev server / HMR rebuild…",
      }), "session_state");

      let buildHealthy = false;
      for (let buildRetry = 0; buildRetry <= 2; buildRetry++) {
        const health = await waitForBuildHealthy(setup.url, controller.abort.signal, 20_000);
        if (health.healthy) {
          buildHealthy = true;
          break;
        }
        if (buildRetry === 2 || controller.abort.signal.aborted) {
          this.finalizeRun(
            threadId,
            projectId,
            runId,
            "halted",
            "incomplete",
            health.compileError ?? "Build did not become healthy after fix.",
          );
          return;
        }
        // Bounce compile error straight back to coding agent without burning a UI loop!
        const buildCmdId = `tester:${stableId(`${runId}:buildfix:${currentLoop}:${buildRetry}`)}`;
        this.patchRun(threadId, projectId, runId, (r) => ({
          ...r,
          phase: "fixing",
          phaseDetail: `Build error detected — bouncing compiler error to agent (retry ${buildRetry + 1}/2)…`,
          loops: r.loops.map((l) =>
            l.loopIndex === currentLoop ? { ...l, buildRetries: buildRetry + 1 } : l,
          ),
        }), "session_state");
        const bounce = await host.dispatchFixTurn({
          commandId: buildCmdId,
          destination,
          text: [
            `## Omnitrix Tester Build Gate Error (Loop ${currentLoop}, Retry ${buildRetry + 1})`,
            `Your previous fix broke compilation or the dev server before re-testing could run:`,
            "```",
            redactText(health.compileError ?? "Compile error", { masker, maxLength: 1000 }),
            "```",
            "Fix the build error cleanly so the app compiles and loads again.",
          ].join("\n\n"),
        });
        await host.waitForFixTurnCompletion({
          targetThreadId: bounce.targetThreadId,
          commandId: buildCmdId,
          signal: controller.abort.signal,
          onApprovalPause: () => undefined,
        });
        await sleepAbortable(600, controller.abort.signal);
      }

      if (!buildHealthy) return;

      // Advance to Loop k+1
      currentLoop += 1;
      const nextLoopRecord: LoopRecord = {
        loopIndex: currentLoop,
        startedAt: Date.now(),
        finishedAt: null,
        fixedCount: 0,
        openCount: 0,
        newCount: 0,
        regressedCount: 0,
        unverifiedCount: 0,
        preFixCheckpointRef: null,
        postFixCheckpointRef: null,
        handoffCommandId: null,
        handoffThreadId: null,
        handoffTicketIds: [],
        authoredPaths: [],
        buildRetries: 0,
        haltReason: null,
        undo: {
          mode: "unavailable",
          status: "unavailable",
          summary: "No fix has been applied in this loop yet.",
          affectedPaths: [],
          conflicts: [],
          appliedAt: null,
        },
      };
      this.patchRun(threadId, projectId, runId, (r) => ({
        ...r,
        activeLoop: currentLoop,
        loops: [...r.loops, nextLoopRecord],
      }), "loop_updated");
    }
  }

  // -------------------------------------------------------------------------
  // Control, takeover, review, undo, auth profiles & export handlers
  // -------------------------------------------------------------------------

  private async handleControl(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "control" }>,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<void> {
    const active = this.activeRuns.get(threadId);
    if (!active || active.runId !== action.runId) return;

    if (action.mode === "cancel-countdown") {
      active.countdownResolver?.("cancel");
      return;
    }
    if (action.mode === "switch-to-review") {
      active.countdownResolver?.("review");
      return;
    }
    if (action.mode === "stop") {
      const run = this.getRun(threadId, action.runId);
      const provider = run ? this.registry.getProvider(run.setup.provider) : undefined;
      let remoteStatus: string | null = null;
      if (provider?.supportsRemoteCancel && provider.requestRemoteCancel) {
        remoteStatus = await provider.requestRemoteCancel(action.runId).catch(() => null);
      }
      active.abort.abort(new Error("Stopped by user."));
      active.countdownResolver?.("cancel");
      active.resumeResolver?.(null);
      await active.done;
      if (remoteStatus) {
        this.patchRun(threadId, host.projectId, action.runId, (r) => ({
          ...r,
          remoteCancelStatus: remoteStatus,
        }), "session_state", probe);
      }
      return;
    }

    if (action.mode === "pause") {
      active.paused = true;
      this.patchRun(threadId, host.projectId, action.runId, (r) => ({
        ...r,
        phase: "paused_human",
        phaseDetail: "Paused",
        takeover: {
          reason: "user_requested",
          message: "Paused. Click Resume or Take Control to interact directly.",
          owner: "unclaimed",
          capturePaused: false,
        },
      }), "takeover_updated", probe);
      return;
    }

    if (action.mode === "resume") {
      active.paused = false;
      if (action.hint?.trim()) active.pendingHint = action.hint.trim();
      active.resumeResolver?.(action.hint?.trim() || null);
      this.patchRun(threadId, host.projectId, action.runId, (r) => ({
        ...r,
        phase: "running",
        phaseDetail: "Resumed",
        takeover: null,
      }), "takeover_updated", probe);
    }
  }

  private async handleTakeover(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "takeover" }>,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<void> {
    const active = this.activeRuns.get(threadId);
    if (!active || active.runId !== action.runId) return;

    if (action.mode === "select-tab" && action.tabId) {
      this.patchRun(threadId, host.projectId, action.runId, (r) => ({
        ...r,
        activeTabId: action.tabId!,
      }), "session_state", probe);
      return;
    }

    if (action.mode === "take") {
      active.paused = true;
      this.patchRun(threadId, host.projectId, action.runId, (r) => ({
        ...r,
        phase: "paused_human",
        phaseDetail: "You have control — interact directly with the app",
        takeover: {
          reason: "user_requested",
          message: "You have control — interact directly with the app, then click Hand Back.",
          owner: "human",
          capturePaused: false,
        },
      }), "takeover_updated", probe);
      return;
    }

    if (action.mode === "handback") {
      await active.activeSurface?.invalidateRefs?.().catch(() => {});
      active.paused = false;
      active.resumeResolver?.(action.hint?.trim() || null);
      this.patchRun(threadId, host.projectId, action.runId, (r) => ({
        ...r,
        phase: "running",
        phaseDetail: "Agent resumed after handback",
        takeover: null,
      }), "takeover_updated", probe);
    }
  }

  private async handleReview(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "review" }>,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<void> {
    if (this.handoffLocks.has(threadId)) {
      throw new Error("Another ticket review or handoff is already in progress.");
    }
    this.handoffLocks.add(threadId);
    try {
      const run = this.getRun(threadId, action.runId);
      if (!run) throw new Error("Run not found.");

      const ids = new Set(action.ticketIds);
      if (action.mode === "note") {
        this.patchRun(threadId, host.projectId, run.id, (r) => ({
          ...r,
          tickets: r.tickets.map((t) =>
            ids.has(t.id) ? { ...t, userNote: action.note?.trim() || null } : t,
          ),
        }), "tickets_updated", probe);
        return;
      }

      if (action.mode === "dismiss" || action.mode === "reopen") {
        const settings = this.store.readProjectSettings(host.projectId);
        const dismissed = new Set(settings.dismissedFingerprints);
        this.patchRun(threadId, host.projectId, run.id, (r) => ({
          ...r,
          tickets: r.tickets.map((t) => {
            if (!ids.has(t.id)) return t;
            if (action.mode === "dismiss") {
              dismissed.add(t.fingerprint);
              return { ...t, status: "dismissed" as const };
            }
            dismissed.delete(t.fingerprint);
            return { ...t, status: "open" as const };
          }),
        }), "tickets_updated", probe);
        this.store.saveProjectSettings(host.projectId, {
          ...settings,
          dismissedFingerprints: [...dismissed],
        });
        return;
      }

      // Selective / Bulk Handoff (`handoff` or `handoff-and-retest`)
      const selectedTickets = run.tickets.filter(
        (t) => ids.has(t.id) && t.status !== "dismissed" && t.status !== "fixed",
      );
      if (selectedTickets.length === 0) {
        throw new Error("Select at least one open ticket to send to the coding agent.");
      }

      const loopIndex = run.activeLoop;
      const commandId =
        action.commandId ||
        `tester:${stableId(`${run.id}:review:${loopIndex}:${selectedTickets.map((t) => t.id).sort().join(",")}`)}`;
      const destination = action.destination ?? run.setup.fixDestination;

      const dispatched = await this.dispatchTicketsWithUndoTracking({
        threadId,
        projectId: host.projectId,
        runId: run.id,
        loopIndex,
        ticketIds: selectedTickets.map((t) => t.id),
        destination,
        commandId,
        userNote: action.note ?? null,
        host,
      });

      // Track post-fix snapshot asynchronously once the coding turn settles
      const watchAbort = new AbortController();
      void host
        .waitForFixTurnCompletion({
          targetThreadId: dispatched.targetThreadId,
          commandId,
          signal: watchAbort.signal,
          onApprovalPause: () => undefined,
        })
        .then(async () => {
          await this.finalizePostFixUndoSnapshot(
            threadId,
            host.projectId,
            run.id,
            loopIndex,
            dispatched.preFixCheckpointRef,
            dispatched.preDirtyPaths,
            host,
          );
          if (action.mode === "handoff-and-retest" && !this.activeRuns.has(threadId)) {
            await this.continueRunNextLoop(threadId, host.projectId, run.id, host, probe).catch(
              () => {},
            );
          }
        })
        .catch(() => {});
    } finally {
      this.handoffLocks.delete(threadId);
    }
  }

  private async dispatchTicketsWithUndoTracking(input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly runId: string;
    readonly loopIndex: number;
    readonly ticketIds: ReadonlyArray<string>;
    readonly destination: TesterSetup["fixDestination"];
    readonly commandId: string;
    readonly userNote: string | null;
    readonly host: TesterHostBridge;
  }): Promise<{
    readonly targetThreadId: string;
    readonly preFixCheckpointRef: string | null;
    readonly preDirtyPaths: string[];
  }> {
    const { threadId, projectId, runId, loopIndex, ticketIds, destination, commandId, userNote, host } = input;
    const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    const run = journal.runs.find((r) => r.id === runId);
    if (!run) throw new Error("Run not found.");

    // Idempotency guard: if this exact commandId already dispatched for this loop, return cleanly
    const existingLoop = run.loops.find((l) => l.loopIndex === loopIndex);
    if (existingLoop?.handoffCommandId === commandId && existingLoop.handoffThreadId) {
      return {
        targetThreadId: existingLoop.handoffThreadId,
        preFixCheckpointRef: existingLoop.preFixCheckpointRef,
        preDirtyPaths: listCurrentDirtyPaths(host.cwd),
      };
    }

    // 1. Capture pre-fix checkpoint & dirty workspace snapshot before the agent edits anything
    const preFixCheckpointRef = `refs/t3/tester/${runId.slice(0, 12)}/loop-${loopIndex}-pre`;
    const captured = await host.captureCheckpoint(preFixCheckpointRef).catch(() => false);
    const preDirtyPaths = listCurrentDirtyPaths(host.cwd);
    const preDirtySnapshots = snapshotWorkspaceFiles(host.cwd, preDirtyPaths);

    // Save initial delta record (will be augmented with post-fix snapshots once fix completes)
    this.store.saveUndoDelta(threadId, runId, {
      loopIndex,
      isIsolatedWorktree: host.isIsolatedWorktree,
      preFixCheckpointRef: captured ? preFixCheckpointRef : null,
      postFixCheckpointRef: null,
      preFixFiles: preDirtySnapshots,
      postFixFiles: [],
      appliedUndoAt: null,
    });

    // 2. Release Tester surface input lease so the coding agent can inspect the browser freely
    const active = this.activeRuns.get(threadId);
    if (active?.activeSurface) {
      await active.activeSurface.close().catch(() => {});
      active.activeSurface = null;
    }

    // 3. Persist pending handoff commandId before dispatching (crash/retry idempotency)
    this.store.saveJournal(threadId, {
      ...journal,
      pendingHandoff: {
        commandId,
        runId,
        loopIndex,
        ticketIds: [...ticketIds],
        destination,
        dispatchedThreadId: null,
      },
    });

    const selectedTickets = run.tickets.filter((t) => ticketIds.includes(t.id));
    const fixedTickets = run.tickets.filter((t) => t.status === "fixed");
    const regressedTickets = run.tickets.filter((t) => t.status === "regressed");
    const prevLoop = run.loops.find((l) => l.loopIndex === loopIndex - 1);
    const masker = new AhoCorasickMasker(host.getKnownSecrets());

    const digest = buildFailureDigest({
      runId,
      loopIndex,
      targetUrl: run.setup.url,
      providerLabel: run.capabilities.providerLabel,
      selectedTickets,
      fixedTickets,
      regressedTickets,
      priorAuthoredPaths: prevLoop?.authoredPaths ?? [],
      userNote,
      masker,
    });
    this.store.writeDigestMarkdown(threadId, runId, loopIndex, digest);

    const dispatched = await host.dispatchFixTurn({
      commandId,
      text: digest,
      destination,
    });

    // Clear pending handoff & record receipt on the loop and tickets
    const fresh = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    this.store.saveJournal(threadId, {
      ...fresh,
      pendingHandoff: null,
    });

    this.patchRun(threadId, projectId, runId, (r) => ({
      ...r,
      tickets: r.tickets.map((t) =>
        ticketIds.includes(t.id) ? { ...t, sentInLoop: loopIndex, queuedForNextLoop: false } : t,
      ),
      loops: r.loops.map((l) =>
        l.loopIndex === loopIndex
          ? {
              ...l,
              preFixCheckpointRef: captured ? preFixCheckpointRef : l.preFixCheckpointRef,
              handoffCommandId: commandId,
              handoffThreadId: dispatched.targetThreadId,
              handoffTicketIds: [...ticketIds],
            }
          : l,
      ),
    }), "loop_updated");

    return {
      targetThreadId: dispatched.targetThreadId,
      preFixCheckpointRef: captured ? preFixCheckpointRef : null,
      preDirtyPaths,
    };
  }

  private async finalizePostFixUndoSnapshot(
    threadId: string,
    projectId: string,
    runId: string,
    loopIndex: number,
    preFixCheckpointRef: string | null,
    preDirtyPaths: ReadonlyArray<string>,
    host: TesterHostBridge,
  ): Promise<void> {
    const postFixCheckpointRef = `refs/t3/tester/${runId.slice(0, 12)}/loop-${loopIndex}-post`;
    const postCaptured = await host.captureCheckpoint(postFixCheckpointRef).catch(() => false);

    let authoredPaths: string[] = [];
    if (preFixCheckpointRef && postCaptured) {
      authoredPaths = [...(await host.listAuthoredPaths(preFixCheckpointRef, postFixCheckpointRef).catch(() => []))];
    }
    const postDirtyPaths = listCurrentDirtyPaths(host.cwd);
    const mergedPaths = Array.from(new Set([...authoredPaths, ...postDirtyPaths, ...preDirtyPaths]));

    const existingDelta = this.store.readUndoDelta(threadId, runId, loopIndex);
    const preByPath = new Map((existingDelta?.preFixFiles ?? []).map((f) => [f.path, f]));

    // Read pre-fix content from checkpoint ref or HEAD for tracked files that were clean before the fix turn!
    const readGitBlob = (ref: string, relPath: string): string | null => {
      const res = spawnSync("git", ["show", `${ref}:${relPath}`], {
        cwd: host.cwd,
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
      return res.status === 0 && typeof res.stdout === "string" ? res.stdout : null;
    };

    const preFixFiles = mergedPaths.map((p) => {
      const saved = preByPath.get(p);
      if (saved) return saved;
      const fromCheckpoint = preFixCheckpointRef ? readGitBlob(preFixCheckpointRef, p) : null;
      if (fromCheckpoint !== null) {
        return { path: p, existed: true, content: fromCheckpoint };
      }
      const fromHead = readGitBlob("HEAD", p);
      if (fromHead !== null) {
        return { path: p, existed: true, content: fromHead };
      }
      return { path: p, existed: false, content: null };
    });
    const postFixFiles = snapshotWorkspaceFiles(host.cwd, mergedPaths);

    const delta: RecordedFixDelta = {
      loopIndex,
      isIsolatedWorktree: host.isIsolatedWorktree,
      preFixCheckpointRef,
      postFixCheckpointRef: postCaptured ? postFixCheckpointRef : null,
      preFixFiles,
      postFixFiles,
      appliedUndoAt: null,
    };
    this.store.saveUndoDelta(threadId, runId, delta);

    this.patchRun(threadId, projectId, runId, (r) => ({
      ...r,
      loops: r.loops.map((l) =>
        l.loopIndex === loopIndex
          ? {
              ...l,
              postFixCheckpointRef: postCaptured ? postFixCheckpointRef : null,
              authoredPaths: mergedPaths,
              undo: {
                mode: host.isIsolatedWorktree ? "isolated-checkpoint" : "shared-inverse",
                status: mergedPaths.length > 0 || preFixCheckpointRef ? "available" : "unavailable",
                summary:
                  mergedPaths.length > 0
                    ? `Undo available for ${mergedPaths.length} changed file(s) (${host.isIsolatedWorktree ? "exact checkpoint" : "safe 3-way inverse"}).`
                    : "No workspace edits detected in this fix turn.",
                affectedPaths: mergedPaths,
                conflicts: [],
                appliedAt: null,
              },
            }
          : l,
      ),
    }), "loop_updated");
  }

  private async handleUndoFix(
    threadId: string,
    runId: string,
    loopIndex: number,
    selectedPaths: ReadonlyArray<string> | undefined,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<void> {
    const lockKey = `${threadId}:${runId}:${loopIndex}`;
    if (this.undoLocks.has(lockKey)) {
      throw new Error("Undo is already running for this loop.");
    }
    this.undoLocks.add(lockKey);
    try {
      const delta = this.store.readUndoDelta(threadId, runId, loopIndex);
      if (!delta) {
        throw new Error("No recorded fix delta is available to undo for this loop.");
      }

      const { undoState, updatedDelta } = await executeSafeUndoFix({
        cwd: host.cwd,
        delta,
        selectedPaths,
        restoreCheckpoint: (ref) => host.restoreCheckpoint(ref),
      });

      this.store.saveUndoDelta(threadId, runId, updatedDelta);
      this.patchRun(threadId, host.projectId, runId, (r) => ({
        ...r,
        loops: r.loops.map((l) => (l.loopIndex === loopIndex ? { ...l, undo: undoState } : l)),
      }), "loop_updated", probe);
    } finally {
      this.undoLocks.delete(lockKey);
    }
  }

  private handleExportRegression(
    threadId: string,
    runId: string,
    format: "playwright" | "vision-yaml" | "maestro",
    ticketIds: ReadonlyArray<string>,
    writeToWorkspace: boolean,
    host: TesterHostBridge,
  ) {
    const run = this.getRun(threadId, runId);
    if (!run) throw new Error("Run not found.");
    const exporter = this.registry.getExporter(format);
    if (!exporter) throw new Error(`Export format "${format}" is not registered.`);

    const chosen =
      ticketIds.length > 0
        ? run.tickets.filter((t) => ticketIds.includes(t.id))
        : run.tickets.filter((t) => t.status === "fixed" || t.category === "app_defect");
    if (chosen.length === 0) {
      throw new Error("No eligible tickets available to export.");
    }
    return writeExportedRegression({
      cwd: host.cwd,
      exporter,
      tickets: chosen,
      setup: run.setup,
      writeToWorkspace,
    });
  }

  private async handleAuthProfile(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "authProfile" }>,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<TesterCommandResult> {
    const settings = this.store.readProjectSettings(host.projectId);

    if (action.mode === "delete" && action.profileId) {
      this.store.saveProjectSettings(host.projectId, {
        ...settings,
        authProfiles: settings.authProfiles.filter((p) => p.id !== action.profileId),
      });
      const state = await this.publishState(threadId, host.projectId, "auth", "state_changed", probe);
      return { state };
    }

    if (action.mode === "begin-manual-login") {
      const targetUrl = action.url || "http://localhost:3000";
      const origin = extractAllowedOrigin(targetUrl);
      if (!origin) throw new Error("Provide a valid http:// or https:// URL for manual login.");
      const existing = this.manualLogins.get(threadId);
      if (existing) {
        await existing.handle.close().catch(() => {});
        this.manualLogins.delete(threadId);
      }
      const profileKey = `tester:${stableId(`${host.projectId}:${action.name ?? origin}`)}`;
      const handle = await host.openServerBrowser({
        runId: `auth-${Date.now()}`,
        width: 1280,
        height: 800,
        browserProfileId: profileKey,
      });
      await handle.act(async (page) => {
        await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
      });
      handle.releaseAgentOwnership();
      this.manualLogins.set(threadId, {
        threadId,
        projectId: host.projectId,
        origin,
        browserProfileId: profileKey,
        handle,
      });
      const state = await this.readState(threadId, host.projectId, probe);
      return { state, manualLoginTabId: handle.tabId };
    }

    if (action.mode === "save-session") {
      const session = this.manualLogins.get(threadId);
      if (!session) throw new Error("Start manual login first before saving a session.");
      const name = action.name?.trim() || `Session (${new URL(session.origin).host})`;
      const id = `auth_${stableId(`${host.projectId}:${name}`)}`;
      const now = Date.now();
      const profile: TesterAuthProfile = {
        id,
        name,
        origin: session.origin,
        browserProfileId: session.browserProfileId,
        createdAt: now,
        updatedAt: now,
      };
      await session.handle.close().catch(() => {});
      this.manualLogins.delete(threadId);
      const nextProfiles = [...settings.authProfiles.filter((p) => p.id !== id), profile];
      this.store.saveProjectSettings(host.projectId, {
        ...settings,
        authProfiles: nextProfiles,
      });
      const state = await this.publishState(threadId, host.projectId, "auth", "state_changed", probe);
      return { state };
    }

    const state = await this.readState(threadId, host.projectId, probe);
    return { state };
  }

  /**
   * Resumes an existing run into Loop k+1 after a reviewed Fix & Re-test handoff
   * so previously open tickets transition cleanly to `fixed` / `open` / `regressed`.
   */
  private async continueRunNextLoop(
    threadId: string,
    projectId: string,
    runId: string,
    host: TesterHostBridge,
    probe: AdapterProbeContext,
  ): Promise<void> {
    if (this.activeRuns.has(threadId) || !this.isEnabled()) return;
    const run = this.getRun(threadId, runId);
    if (!run) return;

    const nextLoopIndex = run.activeLoop + 1;
    const nextSetup: TesterSetup = {
      ...run.setup,
      maxLoops: Math.max(run.setup.maxLoops, nextLoopIndex),
    };
    const nextLoopRecord: LoopRecord = {
      loopIndex: nextLoopIndex,
      startedAt: Date.now(),
      finishedAt: null,
      fixedCount: 0,
      openCount: 0,
      newCount: 0,
      regressedCount: 0,
      unverifiedCount: 0,
      preFixCheckpointRef: null,
      postFixCheckpointRef: null,
      handoffCommandId: null,
      handoffThreadId: null,
      handoffTicketIds: [],
      authoredPaths: [],
      buildRetries: 0,
      haltReason: null,
      undo: {
        mode: "unavailable",
        status: "unavailable",
        summary: "No fix has been applied in this loop yet.",
        affectedPaths: [],
        conflicts: [],
        appliedAt: null,
      },
    };

    const controller: ActiveRunController = {
      runId,
      threadId,
      projectId,
      abort: new AbortController(),
      done: Promise.resolve(),
      activeSurface: null,
      paused: false,
      resumeResolver: null,
      pendingHint: null,
      countdownResolver: null,
      loopHistory: [],
    };
    this.activeRuns.set(threadId, controller);

    this.patchRun(threadId, projectId, runId, (r) => ({
      ...r,
      setup: nextSetup,
      activeLoop: nextLoopIndex,
      finishedAt: null,
      outcome: null,
      phase: "waiting_rebuild",
      phaseDetail: `Loop ${nextLoopIndex} · Waiting for healthy build before re-test…`,
      loops: [...r.loops, nextLoopRecord],
    }), "loop_updated", probe);

    controller.done = (async () => {
      const health = await waitForBuildHealthy(nextSetup.url, controller.abort.signal, 20_000);
      if (!health.healthy && !controller.abort.signal.aborted) {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "halted",
          "incomplete",
          health.compileError ?? "Build unhealthy before re-test.",
        );
        return;
      }
      await this.executeLoopCycle(controller, nextSetup, run.capabilities, host, probe, nextLoopIndex);
    })()
      .catch((err) => {
        if (!controller.abort.signal.aborted) {
          this.finalizeRun(
            threadId,
            projectId,
            runId,
            "halted",
            "incomplete",
            err instanceof Error ? err.message : String(err),
          );
        }
      })
      .finally(() => {
        if (this.activeRuns.get(threadId)?.runId === runId) {
          this.activeRuns.delete(threadId);
        }
        void this.publishState(threadId, projectId, runId, "session_state");
      });
    void controller.done.catch(() => {});
  }

  // -------------------------------------------------------------------------
  // Internal journal helpers
  // -------------------------------------------------------------------------

  private getRun(threadId: string, runId: string): TesterRun | undefined {
    const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    return journal.runs.find((r) => r.id === runId);
  }

  private finalizeRun(
    threadId: string,
    projectId: string,
    runId: string,
    phase: "completed" | "halted",
    outcome: NonNullable<TesterRun["outcome"]>,
    phaseDetail: string,
  ): void {
    this.patchRun(threadId, projectId, runId, (r) => ({
      ...r,
      phase,
      outcome,
      phaseDetail,
      finishedAt: Date.now(),
      tabId: null,
      activeTabId: null,
      takeover: null,
      autoCountdown: null,
    }), "session_state");
  }

  private patchRun(
    threadId: string,
    projectId: string,
    runId: string,
    update: (run: TesterRun) => TesterRun,
    eventKind: TesterEvent["kind"],
    probe?: AdapterProbeContext,
  ): void {
    const active = this.activeRuns.get(threadId);
    const journal = this.store.readJournal(threadId, active?.runId ?? null);
    const nextSeq = journal.eventSeq + 1;
    const updatedRuns = journal.runs.map((r) =>
      r.id === runId ? { ...update(r), eventSeq: nextSeq } : r,
    );
    this.store.saveJournal(threadId, {
      ...journal,
      eventSeq: nextSeq,
      runs: updatedRuns,
    });
    void this.publishState(threadId, projectId, runId, eventKind, probe);
  }

  private async publishState(
    threadId: string,
    projectId: string,
    sessionId: string,
    kind: TesterEvent["kind"],
    probe?: AdapterProbeContext,
  ): Promise<TesterState> {
    const active = this.activeRuns.get(threadId);
    const journal = this.store.readJournal(threadId, active?.runId ?? null);
    const state = await this.readState(threadId, projectId, probe);
    this.store.publishEvent(threadId, sessionId, kind, journal.eventSeq, state);
    return state;
  }
}
