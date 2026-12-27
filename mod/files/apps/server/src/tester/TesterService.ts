import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type {
  BugTicket,
  LoopRecord,
  ModelSelection,
  OracleSignal,
  ResolvedRunCapabilities,
  TesterAdapterDescriptor,
  TesterAuthProfile,
  TesterCommand,
  TesterCommandResult,
  TesterEvent,
  TesterModelCheck,
  TesterRun,
  TesterSetup,
  TesterState,
  TesterStep,
  TesterSuggestionsResult,
  TesterTargetDescriptor,
} from "@t3tools/contracts";
import {
  evaluateCircuitBreakers,
  localAppAnswers,
  sleepAbortable,
  waitForBuildHealthy,
} from "./LoopController.ts";
import {
  maestroExporterAdapter,
  playwrightExporterAdapter,
  visionYamlExporterAdapter,
  writeExportedRegression,
} from "./RegressionExporter.ts";
import { openOnceBrowserIsInstalled } from "./browserInstall.ts";
import { readCustomTesters, writeCustomTester } from "./customTesters.ts";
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
import {
  AhoCorasickMasker,
  extractAllowedOrigin,
  maskAccessibilityTree,
  redactText,
} from "./secretMask.ts";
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
import { answersVisionQuestion, createVisionQuestion, TesterModelError } from "./modelRoute.ts";
import { findSavedTests, isJourney, readJourney } from "./savedTests.ts";
import { askForChecks, isInterfaceFile, suggestChecksForFiles } from "./vision/checkSuggestions.ts";
import { buildDiffSuggestions } from "./vision/planningProtocol.ts";

const AUTO_COUNTDOWN_MS = 5_000;
const MAX_CONCURRENT_RUNS = 4;
const CLOCK_TICK_MS = 500;
const MAX_CLOCK_GAP_MS = 5_000;
const MODEL_RETRY_DELAY_MS = 1_500;
/** How long a look for running apps is good for before opening the panel starts another. */
const FOUND_FRESH_MS = 10_000;

function foundKey(threadId: string, projectId: string): string {
  return `${threadId}:${projectId}`;
}

/** The project itself, before anyone has looked for what is running. */
function bareContext(host: TesterHostBridge): AdapterProbeContext {
  return {
    cwd: host.cwd,
    projectId: host.projectId,
    threadId: host.threadId,
    platform: process.platform,
    desktopLiveAvailable: host.desktopLiveAvailable,
    discoveredPorts: [],
    bootedDevices: [],
  };
}

interface ActiveRunController {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly abort: AbortController;
  done: Promise<void>;
  activeSurface: TargetSurface | null;
  /** Whether a round of testing is under way. Fixing and rebuilding don't count. */
  testing: boolean;
  paused: boolean;
  testingMs: number;
  /** Testing time in the current round, which is what the time limit applies to. */
  roundMs: number;
  timeLimitReached: boolean;
  /** Changes when the user picks another model after one stops answering. */
  testerModel: ModelSelection | undefined;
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

function emptyLoop(loopIndex: number): LoopRecord {
  return {
    loopIndex,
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
}

function createController(
  runId: string,
  threadId: string,
  projectId: string,
  setup: TesterSetup,
): ActiveRunController {
  return {
    runId,
    threadId,
    projectId,
    abort: new AbortController(),
    done: Promise.resolve(),
    activeSurface: null,
    testing: false,
    paused: false,
    testingMs: 0,
    roundMs: 0,
    timeLimitReached: false,
    testerModel: setup.testerModel,
    resumeResolver: null,
    pendingHint: null,
    countdownResolver: null,
    loopHistory: [],
  };
}

/** Changes what the pointer shows, on runs where Juryrigg has one. */
function pointerSays(
  run: TesterRun,
  kind: "bug" | "unsure" | "help",
  label: string,
): Partial<TesterRun> {
  return run.activity ? { activity: { ...run.activity, kind, label, at: Date.now() } } : {};
}

function minutes(ms: number): string {
  const value = Math.round(ms / 60_000);
  return value >= 1 ? `${value}-minute` : `${Math.round(ms / 1000)}-second`;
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
  /** Fixes being followed after their run ended, as `thread:run:loop`. */
  private readonly fixWatches = new Set<string>();
  /** Threads whose agent is fixing bugs right now, counted per fix being waited for. */
  private readonly fixingThreads = new Map<string, number>();
  /** What was last found running, by thread and project. `at` is 0 until someone has looked. */
  private readonly found = new Map<
    string,
    {
      readonly context: AdapterProbeContext;
      readonly targets: ReadonlyArray<TesterTargetDescriptor>;
      readonly adapters: ReadonlyArray<TesterAdapterDescriptor>;
      readonly at: number;
    }
  >();
  private readonly looks = new Map<string, Promise<AdapterProbeContext>>();

  private readonly stateDir: string;
  private readonly isEnabled: () => boolean;

  constructor(stateDir: string, isEnabled: () => boolean, registry?: TesterAdapterRegistry) {
    this.stateDir = stateDir;
    this.isEnabled = isEnabled;
    this.registry = registry ?? createDefaultTesterRegistry(stateDir);
    this.store = new RunBundleStore(stateDir);
  }

  /**
   * The state right away, from what is already known. Looking for apps can take seconds, so it
   * goes on in the background and reaches subscribers when it's done.
   */
  async open(
    threadId: string,
    host: TesterHostBridge,
    options: { readonly fresh?: boolean } = {},
  ): Promise<TesterState> {
    const key = foundKey(threadId, host.projectId);
    if (!this.found.has(key)) {
      // The testers need no looking for, so the setup can be answered meanwhile.
      const context = bareContext(host);
      const adapters = await this.registry.describeAdapters(context);
      if (!this.found.has(key)) this.found.set(key, { context, targets: [], adapters, at: 0 });
    }
    const found = this.found.get(key);
    if (options.fresh) await this.look(threadId, host).catch(() => {});
    else if (!found || Date.now() - found.at > FOUND_FRESH_MS) {
      void this.look(threadId, host).catch(() => {});
    }
    return this.readState(threadId, host.projectId);
  }

  /** Looks for apps and devices once, however many callers ask meanwhile. */
  private look(threadId: string, host: TesterHostBridge): Promise<AdapterProbeContext> {
    const key = foundKey(threadId, host.projectId);
    const underway = this.looks.get(key);
    if (underway) return underway;
    const save = async (context: AdapterProbeContext) => {
      const [targets, adapters] = await Promise.all([
        this.registry.discoverTargets(context),
        this.registry.describeAdapters(context),
      ]);
      this.found.set(key, { context, targets, adapters, at: Date.now() });
      await this.publishState(threadId, host.projectId, "targets", "state_changed");
    };
    const work = (async () => {
      let apps: Promise<void> = Promise.resolve();
      const context = await host.probeContext((partial) => {
        apps = save(partial).catch(() => {});
      });
      await apps;
      await save(context);
      return context;
    })().finally(() => {
      this.looks.delete(key);
      // A look that failed must not leave the panel looking forever.
      if (!this.found.get(key)?.at) {
        void this.publishState(threadId, host.projectId, "targets", "state_changed");
      }
    });
    this.looks.set(key, work);
    return work;
  }

  /** What a setup is checked against. Only a device has to be found before that is known. */
  private async contextFor(
    setup: TesterSetup,
    host: TesterHostBridge,
  ): Promise<AdapterProbeContext> {
    const found = this.found.get(foundKey(host.threadId, host.projectId));
    if (setup.surfaceKind === "ios" || setup.surfaceKind === "android") {
      if (found && Date.now() - found.at <= FOUND_FRESH_MS) return found.context;
      return this.look(host.threadId, host);
    }
    return found?.context ?? bareContext(host);
  }

  async readState(
    threadId: string,
    projectId: string,
    probe?: AdapterProbeContext,
  ): Promise<TesterState> {
    if (probe) {
      const targets = await this.registry.discoverTargets(probe);
      const adapters = await this.registry.describeAdapters(probe);
      this.found.set(foundKey(threadId, projectId), {
        context: probe,
        targets,
        adapters,
        at: Date.now(),
      });
    }
    return this.snapshot(threadId, projectId);
  }

  private snapshot(threadId: string, projectId: string): TesterState {
    const active = this.activeRuns.get(threadId);
    const journal = this.store.readJournal(threadId, active?.runId ?? null);
    const project = this.store.readProjectSettings(projectId);
    const key = foundKey(threadId, projectId);
    const found = this.found.get(key);

    return {
      enabled: this.isEnabled(),
      desktopLiveAvailable: found?.context.desktopLiveAvailable ?? false,
      activeRunId: active?.runId ?? null,
      runs: journal.runs.map((run) => this.withLiveFixState(threadId, run)),
      profiles: project.profiles,
      authProfiles: project.authProfiles,
      dismissedFingerprints: project.dismissedFingerprints,
      targets: [...(found?.targets ?? [])],
      adapters: [...(found?.adapters ?? [])],
      modelChecks: [...this.store.readModelChecks()],
      customTesters: found
        ? readCustomTesters(found.context.cwd).map((tester) => ({
            ...tester,
            allowed: project.allowedCommands?.includes(tester.command) ?? false,
          }))
        : [],
      ...(!found?.at && this.looks.has(key) ? { looking: true } : {}),
    };
  }

  isRunning(threadId: string): boolean {
    return this.activeRuns.has(threadId);
  }

  isFixing(threadId: string): boolean {
    return this.fixingThreads.has(threadId) || this.store.isFixThread(threadId);
  }

  rememberFixThread(threadId: string): void {
    this.store.rememberFixThread(threadId);
  }

  onState(listener: (threadId: string, state: TesterState) => void): () => void {
    return this.store.onState(listener);
  }

  latestRun(threadId: string): TesterRun | undefined {
    return this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null).runs[0];
  }

  /** The setup an agent's test reuses: this thread's last, else the project's. */
  savedSetup(threadId: string, projectId: string): TesterSetup | null {
    return (
      this.latestRun(threadId)?.setup ?? this.store.readProjectSettings(projectId).lastSetup ?? null
    );
  }

  needsModel(setup: TesterSetup): boolean {
    return this.registry.getProvider(setup.provider)?.card?.needsModel !== false;
  }

  private whileFixing<A>(targetThreadId: string, work: Promise<A>): Promise<A> {
    const count = (by: number) => {
      const next = (this.fixingThreads.get(targetThreadId) ?? 0) + by;
      if (next > 0) this.fixingThreads.set(targetThreadId, next);
      else this.fixingThreads.delete(targetThreadId);
    };
    count(1);
    return work.finally(() => count(-1));
  }

  /** A fix nobody follows any more, such as after a restart, must not look like it's still going. */
  private withLiveFixState(threadId: string, run: TesterRun): TesterRun {
    if (this.activeRuns.get(threadId)?.runId === run.id) return run;
    const stale = (l: LoopRecord) =>
      l.fixState === "working" && !this.fixWatches.has(`${threadId}:${run.id}:${l.loopIndex}`);
    if (!run.loops.some(stale)) return run;
    return {
      ...run,
      loops: run.loops.map((l) => (stale(l) ? { ...l, fixState: "stopped" as const } : l)),
    };
  }

  /** Shows the model a picture of random digits, which settles whether it can see. */
  private async checkModel(
    modelSelection: ModelSelection,
    host: TesterHostBridge,
  ): Promise<TesterModelCheck> {
    const question = createVisionQuestion();
    const reply = await host.askModel(
      { ...question.request, modelSelection },
      new AbortController().signal,
    );
    const check: TesterModelCheck = {
      instanceId: modelSelection.instanceId,
      model: modelSelection.model,
      result: answersVisionQuestion(reply.text, question.digits) ? "sees" : "text-only",
      checkedAt: Date.now(),
    };
    this.store.saveModelCheck(check);
    return check;
  }

  /** The AI tester follows one Android Journey itself, as a goal made of its steps. */
  private fromJourney(
    setup: TesterSetup,
    cwd: string,
  ): { readonly setup: TesterSetup; readonly refusal: string | null } {
    const picked = setup.specFilter.split("\n").filter(isJourney);
    const journeys =
      picked.length > 0
        ? picked
        : findSavedTests(cwd)
            .map((test) => test.path)
            .filter(isJourney);
    const [path] = journeys;
    if (!path || journeys.length > 1) return { setup, refusal: "Pick one journey to run." };
    const steps = readJourney(cwd, path);
    if (steps.length === 0) return { setup, refusal: "That journey has no steps to follow." };
    const list = steps.map((step, index) => `${index + 1}. ${step}`).join("\n");
    return {
      setup: {
        ...setup,
        runMode: "goal",
        goal: `Follow these steps in order, and report any that fails:\n${list}`.slice(0, 1800),
        specFilter: "",
      },
      refusal: null,
    };
  }

  /**
   * What the project's own files add to a setup. A project's tester runs the command its file
   * holds now, and only once the person has allowed that exact command.
   */
  private fromProject(
    setup: TesterSetup,
    host: TesterHostBridge,
  ): { readonly setup: TesterSetup; readonly refusal: string | null } {
    if (setup.provider === "omnitrix-vision" && setup.runMode === "regression-suite") {
      return this.fromJourney(setup, host.cwd);
    }
    const id = setup.providerOptions.customTester;
    if (setup.provider !== "mcp-tester" || !id) return { setup, refusal: null };
    const tester = readCustomTesters(host.cwd).find((candidate) => candidate.id === id);
    if (!tester) {
      return { setup, refusal: "This tester is no longer in the project's .omnitrix/testers." };
    }
    const allowed = this.store.readProjectSettings(host.projectId).allowedCommands ?? [];
    const { mcpResults: _, ...options } = setup.providerOptions;
    return {
      setup: {
        ...setup,
        providerOptions: {
          ...options,
          mcpCommand: tester.command,
          ...(tester.results ? { mcpResults: tester.results } : {}),
        },
      },
      refusal: allowed.includes(tester.command) ? null : "Allow this command once before it runs.",
    };
  }

  private allowCommand(projectId: string, command: string): void {
    const settings = this.store.readProjectSettings(projectId);
    this.store.saveProjectSettings(projectId, {
      ...settings,
      allowedCommands: [
        command,
        ...(settings.allowedCommands ?? []).filter((known) => known !== command),
      ].slice(0, 50),
    });
  }

  async preflight(asked: TesterSetup, host: TesterHostBridge): Promise<ResolvedRunCapabilities> {
    const { setup, refusal } = this.fromProject(asked, host);
    const resolved = await this.registry.resolveCapabilities(
      setup,
      await this.contextFor(setup, host),
    );
    const capabilities = refusal
      ? { ...resolved, ready: false, setupReason: refusal, setupAction: null }
      : resolved;
    if (!capabilities.ready || (await localAppAnswers(setup.url))) return capabilities;
    return {
      ...capabilities,
      ready: false,
      setupReason: `${new URL(setup.url).host} isn't responding.`,
      setupAction: "Start the app, then try again.",
      blockedBy: "app",
    };
  }

  async suggestions(host: TesterHostBridge): Promise<TesterSuggestionsResult> {
    const { touchedFiles } = await host.getGitDiff().catch(() => ({
      diffText: "",
      touchedFiles: [] as ReadonlyArray<string>,
    }));
    const hasWorkspacePlaywright =
      resolvePlaywrightCli(host.cwd) !== null || detectWorkspacePlaywrightConfig(host.cwd) !== null;
    const hasTauriApp = detectTauriConfig(host.cwd) !== null;
    const hasElectronApp =
      (await electronSurfaceAdapter.discoverTargets(bareContext(host))).length > 0;
    return {
      suggestions: buildDiffSuggestions(touchedFiles, hasWorkspacePlaywright),
      hasWorkspacePlaywright,
      hasTauriApp,
      hasElectronApp,
      touchedFiles: [...touchedFiles],
      touchesInterface: touchedFiles.some(isInterfaceFile),
      suggestedChecks: suggestChecksForFiles(touchedFiles),
      savedTests: findSavedTests(host.cwd),
    };
  }

  readEvidence(threadId: string, runId: string, seq: number) {
    return this.store.readStepEvidence(threadId, runId, seq);
  }

  subscribe(threadId: string, listener: TesterEventListener, afterSeq?: number): () => void {
    return this.store.subscribe(threadId, listener, afterSeq);
  }

  async shutdown(): Promise<void> {
    const runs = [...this.activeRuns.values()];
    for (const run of runs) {
      run.abort.abort(new Error("Juryrigg stopped."));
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
      throw new Error("Enable Juryrigg Tester in Settings → Omnitrix → Features first.");
    }

    switch (action._tag) {
      case "saveTester": {
        writeCustomTester(host.cwd, action);
        this.allowCommand(host.projectId, action.command.trim());
        return {
          state: await this.publishState(threadId, host.projectId, "testers", "state_changed"),
        };
      }
      case "allowTester": {
        this.allowCommand(host.projectId, action.command);
        return {
          state: await this.publishState(threadId, host.projectId, "testers", "state_changed"),
        };
      }
      case "answerAgent":
        throw new Error("Approvals for an agent's test are answered by the server that asked.");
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
        const state = await this.publishState(
          threadId,
          host.projectId,
          "profiles",
          "state_changed",
        );
        return { state };
      }

      case "authProfile": {
        return this.handleAuthProfile(threadId, action, host);
      }

      case "checkModel": {
        const modelCheck = await this.checkModel(action.modelSelection, host);
        const state = await this.publishState(threadId, host.projectId, "models", "state_changed");
        return { state, modelCheck };
      }

      case "suggestChecks": {
        const suggestedChecks = await askForChecks({
          goal: action.goal,
          diff: await host.getGitDiff(),
          ask: (request) =>
            host.askModel(
              { ...request, modelSelection: action.modelSelection },
              new AbortController().signal,
            ),
        });
        return { state: await this.readState(threadId, host.projectId), suggestedChecks };
      }

      case "start": {
        await this.startRun(threadId, action.id, action.setup, host);
        const state = await this.readState(threadId, host.projectId);
        return { state };
      }

      case "control": {
        await this.handleControl(threadId, action, host);
        const state = await this.readState(threadId, host.projectId);
        return { state };
      }

      case "takeover": {
        await this.handleTakeover(threadId, action, host);
        const state = await this.readState(threadId, host.projectId);
        return { state };
      }

      case "review": {
        await this.handleReview(threadId, action, host);
        const state = await this.readState(threadId, host.projectId);
        return { state };
      }

      case "undoFix": {
        await this.handleUndoFix(
          threadId,
          action.runId,
          action.loopIndex,
          action.selectedPaths,
          host,
        );
        const state = await this.readState(threadId, host.projectId);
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
        const state = await this.readState(threadId, host.projectId);
        return { state, exported };
      }

      case "exportArtifacts": {
        const journal = this.store.readJournal(
          threadId,
          this.activeRuns.get(threadId)?.runId ?? null,
        );
        const run = journal.runs.find((r) => r.id === action.runId);
        if (!run) throw new Error("Run not found.");
        const artifactDir = this.store.exportRunToProjectArtifacts(host.cwd, threadId, run);
        this.patchRun(
          threadId,
          host.projectId,
          run.id,
          (r) => ({ ...r, artifactDir }),
          "state_changed",
        );
        const state = await this.readState(threadId, host.projectId);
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
    asked: TesterSetup,
    host: TesterHostBridge,
  ): Promise<void> {
    const { setup, refusal } = this.fromProject(asked, host);
    if (refusal) throw new Error(refusal);
    const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    if (journal.runs.some((r) => r.id === runId)) return; // Idempotent duplicate start
    this.store.sweepRecordings(Date.now());
    if (this.activeRuns.has(threadId)) {
      throw new Error("Stop the active test run before starting another.");
    }
    if (this.activeRuns.size >= MAX_CONCURRENT_RUNS) {
      throw new Error("Four tests are already running in this environment.");
    }

    const capabilities = await this.registry.resolveCapabilities(
      setup,
      await this.contextFor(setup, host),
    );
    if (!capabilities.ready) {
      throw new Error(capabilities.setupReason ?? "Selected target or provider is not ready.");
    }

    const provider = this.registry.getProvider(setup.provider);
    if (!provider) {
      throw new Error(`Testing provider "${setup.provider}" is not registered.`);
    }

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
      loops: [emptyLoop(1)],
      artifactDir: null,
      remoteCancelStatus: null,
    };

    this.store.saveJournal(threadId, {
      ...journal,
      eventSeq: nextEventSeq,
      runs: [newRun, ...journal.runs],
    });

    const controller = createController(runId, threadId, host.projectId, setup);
    this.activeRuns.set(threadId, controller);
    // An agent's test is a stricter copy of this, so it never replaces what the person chose.
    if (!setup.startedBy) {
      this.store.saveProjectSettings(host.projectId, {
        ...this.store.readProjectSettings(host.projectId),
        lastSetup: setup,
      });
    }
    await this.publishState(threadId, host.projectId, runId, "session_state");

    this.superviseRun(controller, setup, () =>
      this.executeLoopCycle(controller, setup, capabilities, host),
    );
  }

  /** Runs `work` for an active run: keeps its clock, and always ends and releases it. */
  private superviseRun(
    controller: ActiveRunController,
    setup: TesterSetup,
    work: () => Promise<void>,
  ): void {
    const { threadId, projectId, runId } = controller;
    let lastTick = Date.now();
    const clock = setInterval(() => {
      const now = Date.now();
      // A longer gap means the computer slept, which isn't testing time.
      const elapsed = Math.min(now - lastTick, MAX_CLOCK_GAP_MS);
      lastTick = now;
      if (!controller.testing || controller.paused) return;
      controller.testingMs += elapsed;
      controller.roundMs += elapsed;
      if (controller.roundMs < setup.timeoutMs || controller.abort.signal.aborted) return;
      controller.timeLimitReached = true;
      controller.abort.abort(new Error("Time limit reached."));
      controller.countdownResolver?.("cancel");
      controller.resumeResolver?.(null);
    }, CLOCK_TICK_MS);

    controller.done = work()
      .catch((err: unknown) => {
        if (controller.abort.signal.aborted) {
          this.finalizeStopped(controller, setup);
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "halted",
          "incomplete",
          redactText(message, { maxLength: 300 }),
        );
      })
      .finally(() => {
        clearInterval(clock);
        if (this.activeRuns.get(threadId)?.runId === runId) {
          this.activeRuns.delete(threadId);
        }
        void this.publishState(threadId, projectId, runId, "session_state");
      });
    void controller.done.catch(() => {});
  }

  /** Ends an aborted run with the reason it was aborted. */
  private finalizeStopped(controller: ActiveRunController, setup: TesterSetup): void {
    const { threadId, projectId, runId, timeLimitReached } = controller;
    this.finalizeRun(
      threadId,
      projectId,
      runId,
      "halted",
      timeLimitReached ? "incomplete" : "cancelled",
      timeLimitReached
        ? `Stopped at your ${minutes(setup.timeoutMs)} limit.`
        : "You stopped the test.",
    );
  }

  private async executeLoopCycle(
    controller: ActiveRunController,
    setup: TesterSetup,
    capabilities: ResolvedRunCapabilities,
    host: TesterHostBridge,
    startLoopIndex = 1,
  ): Promise<void> {
    const { threadId, projectId, runId } = controller;
    const provider = this.registry.getProvider(setup.provider)!;
    const masker = new AhoCorasickMasker(host.getKnownSecrets());
    let currentLoop = startLoopIndex;

    while (!controller.abort.signal.aborted) {
      if (!this.isEnabled()) {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "halted",
          "cancelled",
          "Juryrigg Tester was turned off.",
        );
        return;
      }

      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
          ...r,
          activeLoop: currentLoop,
          phase: "running",
          phaseDetail:
            currentLoop === 1 ? `Running ${capabilities.providerLabel}` : "Re-testing the fixes",
          takeover: null,
          autoCountdown: null,
        }),
        "session_state",
      );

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
          const detail = this.getRun(threadId, runId)?.phaseDetail ?? "";
          const describe = (phaseDetail: string) =>
            this.patchRun(
              threadId,
              projectId,
              runId,
              (r) => (r.phase === "running" ? { ...r, phaseDetail } : r),
              "session_state",
            );
          describe("Opening the app. The first time can take a minute.");
          const surface = await openOnceBrowserIsInstalled({
            signal: controller.abort.signal,
            onWaiting: describe,
            open: () =>
              adapter.open(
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
                      this.patchRun(
                        threadId,
                        projectId,
                        runId,
                        (r) => ({
                          ...r,
                          phase: "paused_human",
                          phaseDetail: "You're in control",
                          takeover: {
                            reason: "user_requested",
                            message: "You're in control of the app.",
                            owner: "human",
                            capturePaused: false,
                          },
                        }),
                        "takeover_updated",
                      );
                    }
                  },
                },
                host,
              ),
          });
          controller.activeSurface = surface;
          describe(detail);
          return surface;
        },

        attachTab: (tabId) => {
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              tabId,
              activeTabId: tabId,
            }),
            "session_state",
          );
        },

        recordPopupTab: (popupTabId) => {
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              popupTabIds: r.popupTabIds.includes(popupTabId)
                ? r.popupTabIds
                : [...r.popupTabIds, popupTabId],
              activeTabId: popupTabId,
            }),
            "session_state",
          );
        },

        setChecks: (checks) => {
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              checks: checks.map((c) => ({ id: c.id, title: c.title, result: "waiting" as const })),
            }),
            "session_state",
          );
        },

        setCheckResult: (id, result) => {
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              checks: (r.checks ?? []).map((c) => (c.id === id ? { ...c, result } : c)),
            }),
            "session_state",
          );
        },

        setKnownStepTotal: (total) => {
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({ ...r, knownStepTotal: total }),
            "session_state",
          );
        },

        setPhaseDetail: (detail) => {
          this.patchLive(threadId, runId, (r) => ({
            ...r,
            phaseDetail: redactText(detail, { masker, maxLength: 180 }),
          }));
        },

        showPicture: (picture) => this.showPicture(threadId, runId, picture),

        setActivity: (kind, label, at) => {
          this.patchLive(threadId, runId, (r) => ({
            ...r,
            activity: {
              kind,
              label: redactText(label, { masker, maxLength: 120 }),
              point: at?.point ?? r.activity?.point ?? null,
              size: at?.size ?? r.activity?.size ?? null,
              at: Date.now(),
            },
          }));
        },

        requestTakeover: async (reason, message, capturePaused = false) => {
          controller.paused = true;
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              phase: "paused_human",
              phaseDetail: message,
              ...pointerSays(r, "help", "Needs you"),
              takeover: {
                reason,
                message,
                owner: "human",
                capturePaused,
              },
            }),
            "takeover_updated",
          );

          const hint = await new Promise<string | null>((resolve) => {
            controller.resumeResolver = resolve;
          });
          controller.resumeResolver = null;
          controller.paused = false;
          controller.abort.signal.throwIfAborted();
          if (hint) controller.pendingHint = hint;

          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              phase: "running",
              phaseDetail: "Carrying on",
              takeover: null,
            }),
            "takeover_updated",
          );
          return hint;
        },

        checkpoint: async () => {
          controller.abort.signal.throwIfAborted();
          if (!this.isEnabled()) throw new Error("Juryrigg Tester was turned off.");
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
          for (let attempt = 0; ;) {
            const locating = req.role === "locate" && setup.locatorModel;
            try {
              const response = await host.askModel(
                {
                  ...req,
                  imageBase64: setup.textOnly ? null : (req.imageBase64 ?? null),
                  modelSelection: locating ? setup.locatorModel : controller.testerModel,
                },
                controller.abort.signal,
              );
              const cost =
                setup.pricePerMillionTokens !== undefined && response.approxTokens !== undefined
                  ? (response.approxTokens / 1_000_000) * setup.pricePerMillionTokens
                  : response.estimatedCostUsd;
              this.patchRun(
                threadId,
                projectId,
                runId,
                (r) => ({
                  ...r,
                  totalCostUsd: Number((r.totalCostUsd + cost).toFixed(5)),
                  modelCalls: (r.modelCalls ?? 0) + 1,
                  modelCallsWithImage: (r.modelCallsWithImage ?? 0) + (response.usedVision ? 1 : 0),
                }),
                "state_changed",
              );
              return { ...response, estimatedCostUsd: cost };
            } catch (err) {
              controller.abort.signal.throwIfAborted();
              if (!(err instanceof TesterModelError)) throw err;
              if (attempt === 0 && err.worthRetrying) {
                attempt += 1;
                await sleepAbortable(MODEL_RETRY_DELAY_MS, controller.abort.signal);
                continue;
              }
              // Never switch models quietly: keep the progress and let the user decide.
              await runCtx.requestTakeover(
                "model_unavailable",
                redactText(err.message, { masker, maxLength: 300 }),
              );
              attempt = 0;
            }
          }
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
            beforeFrame: setup.saveFrames ? stepInput.beforeFrame : null,
            afterFrame: setup.saveFrames ? stepInput.afterFrame : null,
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
            routeOrScreen: redactText(stepInput.routeOrScreen ?? setup.url ?? "", {
              masker,
              maxLength: 240,
            }),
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
          this.store.appendRunEventLog(threadId, runId, {
            type: "step",
            seq,
            phase: step.phase,
            title: step.title,
          });
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              completedStepCount: r.completedStepCount + 1,
              testingMs: controller.testingMs,
              steps: [...r.steps.slice(-249), step],
            }),
            "step_recorded",
          );
          return { seq, stepId };
        },

        recordSignal: (signal: OracleSignal) => {
          this.store.appendRunEventLog(threadId, runId, {
            type: "signal",
            kind: signal.kind,
            message: signal.message,
          });
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => ({
              ...r,
              signals: [...r.signals.slice(-249), signal],
            }),
            "signal_recorded",
          );
        },

        recordFinding: (finding: RecordedFindingInput) => {
          const projectSettings = this.store.readProjectSettings(projectId);
          const dismissedSet = new Set(projectSettings.dismissedFingerprints);
          const exactFingerprint =
            finding.fingerprint ?? fingerprintForFinding(finding.causalKey, finding.routeOrScreen);
          currentFindings.add(exactFingerprint);
          this.patchRun(
            threadId,
            projectId,
            runId,
            (r) => {
              const nextTickets = upsertFindingIntoTickets(r.tickets, finding, {
                runId,
                loopIndex: currentLoop,
                surfaceKind: setup.surfaceKind,
                dismissedFingerprints: dismissedSet,
                masker,
              });
              this.store.writeTicketsSnapshot(threadId, runId, nextTickets);
              const title = redactText(finding.title, { masker, maxLength: 90 });
              const sure = finding.confidence === "confirmed";
              return {
                ...r,
                tickets: nextTickets,
                ...(dismissedSet.has(exactFingerprint)
                  ? {}
                  : pointerSays(
                      r,
                      sure ? "bug" : "unsure",
                      `${sure ? "Bug found" : "Worth a look"}: ${title}`,
                    )),
              };
            },
            "tickets_updated",
          );
        },

        isCostBudgetExceeded: () => {
          if (setup.pricePerMillionTokens === undefined) return false;
          const current = this.getRun(threadId, runId);
          return (current?.totalCostUsd ?? 0) >= setup.maxCostUsd;
        },

        getAccumulatedCostUsd: () => this.getRun(threadId, runId)?.totalCostUsd ?? 0,
      };

      let outcome;
      controller.roundMs = 0;
      controller.testing = true;
      try {
        outcome = await provider.run(runCtx);
      } catch (err) {
        if (controller.abort.signal.aborted) {
          this.finalizeStopped(controller, setup);
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        runCtx.recordStep({
          loopIndex: currentLoop,
          attemptId: `loop-${currentLoop}`,
          phase: "notice",
          status: "failed",
          title: "The test couldn't run",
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
        controller.testing = false;
      }

      if (controller.abort.signal.aborted) {
        this.finalizeStopped(controller, setup);
        return;
      }

      // Triage & cross-loop reconciliation
      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
          ...r,
          phase: "triaging",
          phaseDetail: "Sorting what it found",
          tabId: null,
          activeTabId: null,
        }),
        "session_state",
      );

      const preTriage = this.getRun(threadId, runId)!;
      const checksExecuted =
        outcome.completedChecks > 0 && outcome.blockedChecks === 0 && !outcome.incompleteReason;
      const reconciled = reconcileTicketsAfterLoop({
        priorTickets: preTriage.tickets,
        currentLoopFindings: currentFindings,
        loopIndex: currentLoop,
        checksExecuted,
        blockedOrIncompleteReason:
          outcome.incompleteReason ?? (outcome.blockedChecks > 0 ? outcome.summary : null),
      });

      const autoSelection = selectAutoHandoffBatch(
        reconciled.tickets,
        setup.handoffMode,
        setup.batchCapPerLoop,
      );

      controller.loopHistory.push({
        fixedFingerprints: new Set(
          autoSelection.updatedTickets
            .filter((t) => t.status === "fixed")
            .map((t) => t.fingerprint),
        ),
        regressedFingerprints: new Set(
          autoSelection.updatedTickets
            .filter((t) => t.status === "regressed")
            .map((t) => t.fingerprint),
        ),
      });

      this.store.writeTicketsSnapshot(threadId, runId, autoSelection.updatedTickets);

      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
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
        }),
        "loop_updated",
      );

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
            ? "No problems found."
            : reconciled.fixedCount > 0
              ? "The fixes work."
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
      if (
        setup.handoffMode === "review" ||
        setup.pauseBetweenLoops ||
        autoSelection.selectedIds.length === 0
      ) {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "completed",
          "findings",
          outcome.incompleteReason ?? "",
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
        this.patchRun(
          threadId,
          projectId,
          runId,
          (r) => ({
            ...r,
            loops: r.loops.map((l) =>
              l.loopIndex === currentLoop ? { ...l, haltReason: breaker.reason } : l,
            ),
          }),
          "loop_updated",
        );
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
      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
          ...r,
          phase: "triaging",
          phaseDetail: "About to send the bugs to the coding agent",
          autoCountdown: {
            runId,
            loopIndex: currentLoop,
            ticketIds: autoSelection.selectedIds,
            queuedTicketIds: autoSelection.queuedIds,
            endsAt,
            destination,
          },
        }),
        "countdown_updated",
      );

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
      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({ ...r, autoCountdown: null }),
        "countdown_updated",
      );

      if (decision === "cancel" || controller.abort.signal.aborted) {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "halted",
          "cancelled",
          "You cancelled the automatic fix.",
        );
        return;
      }
      if (decision === "review") {
        this.finalizeRun(
          threadId,
          projectId,
          runId,
          "completed",
          "findings",
          "You chose to review the bugs first.",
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
        fixModel: setup.fixModel,
        host,
      });

      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
          ...r,
          phase: "fixing",
          phaseDetail: "The coding agent is fixing the bugs",
        }),
        "session_state",
      );

      const fix = await this.waitForFix(controller, dispatched.targetThreadId, commandId, host);

      // Record post-fix worktree state for UndoEngine
      await this.finalizePostFixUndoSnapshot(
        threadId,
        projectId,
        runId,
        currentLoop,
        dispatched.preFixCheckpointRef,
        dispatched.preDirtyPaths,
        host,
        fix.completed,
      );

      if (controller.abort.signal.aborted) {
        this.finalizeStopped(controller, setup);
        return;
      }
      if (!fix.completed) {
        this.finalizeRun(threadId, projectId, runId, "halted", "incomplete", fix.summary);
        return;
      }

      // Build & HMR Health Gate (up to 2 build-fix retries without burning a UI loop)
      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
          ...r,
          phase: "waiting_rebuild",
          phaseDetail: "Waiting for the app to rebuild",
        }),
        "session_state",
      );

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
        this.patchRun(
          threadId,
          projectId,
          runId,
          (r) => ({
            ...r,
            phase: "fixing",
            phaseDetail: "The fix broke the build, so the coding agent is repairing it",
            loops: r.loops.map((l) =>
              l.loopIndex === currentLoop ? { ...l, buildRetries: buildRetry + 1 } : l,
            ),
          }),
          "session_state",
        );
        const bounce = await host.dispatchFixTurn({
          commandId: buildCmdId,
          destination,
          fixThreadId: dispatched.targetThreadId,
          modelSelection: setup.fixModel,
          text: [
            `## Juryrigg Tester Build Gate Error (Loop ${currentLoop}, Retry ${buildRetry + 1})`,
            `Your previous fix broke compilation or the dev server before re-testing could run:`,
            "```",
            redactText(health.compileError ?? "Compile error", { masker, maxLength: 1000 }),
            "```",
            "Fix the build error cleanly so the app compiles and loads again.",
          ].join("\n\n"),
        });
        await this.waitForFix(controller, bounce.targetThreadId, buildCmdId, host);
        await sleepAbortable(600, controller.abort.signal);
      }

      if (!buildHealthy) return;

      // Advance to Loop k+1
      currentLoop += 1;
      this.patchRun(
        threadId,
        projectId,
        runId,
        (r) => ({
          ...r,
          activeLoop: currentLoop,
          loops: [...r.loops, emptyLoop(currentLoop)],
        }),
        "loop_updated",
      );
    }
  }

  /** Waits for the coding agent, showing when it needs the user. */
  private waitForFix(
    controller: ActiveRunController,
    targetThreadId: string,
    commandId: string,
    host: TesterHostBridge,
  ): Promise<{ readonly completed: boolean; readonly summary: string }> {
    const { threadId, projectId, runId } = controller;
    const fix = host.waitForFixTurnCompletion({
      targetThreadId,
      commandId,
      signal: controller.abort.signal,
      onApprovalPause: (paused) => {
        this.patchRun(
          threadId,
          projectId,
          runId,
          (r) => ({
            ...r,
            phase: paused ? "paused_human" : "fixing",
            phaseDetail: paused
              ? "The coding agent needs your permission"
              : "The coding agent is fixing the bugs",
            takeover: paused
              ? {
                  reason: "agent_approval",
                  message: "Answer the coding agent in its thread to continue.",
                  owner: "human",
                  capturePaused: false,
                }
              : null,
          }),
          "takeover_updated",
        );
      },
    });
    return this.whileFixing(targetThreadId, fix);
  }

  // -------------------------------------------------------------------------
  // Control, takeover, review, undo, auth profiles & export handlers
  // -------------------------------------------------------------------------

  private async handleControl(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "control" }>,
    host: TesterHostBridge,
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
        this.patchRun(
          threadId,
          host.projectId,
          action.runId,
          (r) => ({
            ...r,
            remoteCancelStatus: remoteStatus,
          }),
          "session_state",
        );
      }
      return;
    }

    if (action.mode === "pause") {
      active.paused = true;
      this.patchRun(
        threadId,
        host.projectId,
        action.runId,
        (r) => ({
          ...r,
          phase: "paused_human",
          phaseDetail: "Paused",
          takeover: {
            reason: "user_requested",
            message: "Paused.",
            owner: "unclaimed",
            capturePaused: false,
          },
        }),
        "takeover_updated",
      );
      return;
    }

    if (action.mode === "resume") {
      active.paused = false;
      const nextModel = action.modelSelection;
      if (nextModel) {
        active.testerModel = nextModel;
        this.patchRun(
          threadId,
          host.projectId,
          action.runId,
          (r) => ({
            ...r,
            setup: { ...r.setup, testerModel: nextModel },
          }),
          "session_state",
        );
      }
      if (action.hint?.trim()) active.pendingHint = action.hint.trim();
      active.resumeResolver?.(action.hint?.trim() || null);
      this.patchRun(
        threadId,
        host.projectId,
        action.runId,
        (r) => ({
          ...r,
          phase: "running",
          phaseDetail: "Carrying on",
          takeover: null,
        }),
        "takeover_updated",
      );
    }
  }

  private async handleTakeover(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "takeover" }>,
    host: TesterHostBridge,
  ): Promise<void> {
    const active = this.activeRuns.get(threadId);
    if (!active || active.runId !== action.runId) return;

    if (action.mode === "select-tab" && action.tabId) {
      this.patchRun(
        threadId,
        host.projectId,
        action.runId,
        (r) => ({
          ...r,
          activeTabId: action.tabId!,
        }),
        "session_state",
      );
      return;
    }

    if (action.mode === "take") {
      active.paused = true;
      this.patchRun(
        threadId,
        host.projectId,
        action.runId,
        (r) => ({
          ...r,
          phase: "paused_human",
          phaseDetail: "You're in control",
          takeover: {
            reason: "user_requested",
            message: "You're in control of the app.",
            owner: "human",
            capturePaused: false,
          },
        }),
        "takeover_updated",
      );
      return;
    }

    if (action.mode === "handback") {
      await active.activeSurface?.invalidateRefs?.().catch(() => {});
      active.paused = false;
      active.resumeResolver?.(action.hint?.trim() || null);
      this.patchRun(
        threadId,
        host.projectId,
        action.runId,
        (r) => ({
          ...r,
          phase: "running",
          phaseDetail: "Carrying on",
          takeover: null,
        }),
        "takeover_updated",
      );
    }
  }

  private async handleReview(
    threadId: string,
    action: Extract<TesterCommand["action"], { _tag: "review" }>,
    host: TesterHostBridge,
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
        this.patchRun(
          threadId,
          host.projectId,
          run.id,
          (r) => ({
            ...r,
            tickets: r.tickets.map((t) =>
              ids.has(t.id) ? { ...t, userNote: action.note?.trim() || null } : t,
            ),
          }),
          "tickets_updated",
        );
        return;
      }

      if (action.mode === "dismiss" || action.mode === "reopen") {
        const settings = this.store.readProjectSettings(host.projectId);
        const dismissed = new Set(settings.dismissedFingerprints);
        this.patchRun(
          threadId,
          host.projectId,
          run.id,
          (r) => ({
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
          }),
          "tickets_updated",
        );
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
      const fixModel =
        action.fixModel === undefined ? run.setup.fixModel : (action.fixModel ?? undefined);
      const lastFix = run.loops.find((l) => l.loopIndex === loopIndex);
      // A double click is one request. Asking again once the agent is done is another try.
      const attempt =
        lastFix?.fixState === "done" || lastFix?.fixState === "stopped"
          ? `:after:${lastFix.handoffCommandId}`
          : "";
      const commandId =
        action.commandId ||
        `tester:${stableId(
          `${run.id}:review:${loopIndex}:${selectedTickets
            .map((t) => t.id)
            .sort()
            .join(",")}${fixModel ? `:${JSON.stringify(fixModel)}` : ""}${attempt}`,
        )}`;
      const alreadySent = run.loops.some((l) => l.handoffCommandId === commandId);
      if (this.activeRuns.has(threadId)) {
        if (alreadySent) return;
        throw new Error("Wait for the current test to finish, or stop it first.");
      }

      const send = () =>
        this.dispatchTicketsWithUndoTracking({
          threadId,
          projectId: host.projectId,
          runId: run.id,
          loopIndex,
          ticketIds: selectedTickets.map((t) => t.id),
          destination: action.destination ?? run.setup.fixDestination,
          commandId,
          userNote: action.note ?? null,
          fixModel,
          host,
        });

      if (action.mode === "handoff-and-retest") {
        await this.fixAndRetest(run, commandId, fixModel, send, host);
        return;
      }

      const dispatched = await send();
      if (alreadySent) return;
      // The run itself is over; this only follows the fix so it can be undone.
      const watchKey = `${threadId}:${run.id}:${loopIndex}`;
      this.fixWatches.add(watchKey);
      void this.whileFixing(
        dispatched.targetThreadId,
        host.waitForFixTurnCompletion({
          targetThreadId: dispatched.targetThreadId,
          commandId,
          signal: new AbortController().signal,
          onApprovalPause: () => undefined,
        }),
      )
        .then((fix) =>
          this.finalizePostFixUndoSnapshot(
            threadId,
            host.projectId,
            run.id,
            loopIndex,
            dispatched.preFixCheckpointRef,
            dispatched.preDirtyPaths,
            host,
            fix.completed,
          ),
        )
        .catch(() => {})
        .finally(() => {
          this.fixWatches.delete(watchKey);
          void this.publishState(threadId, host.projectId, run.id, "loop_updated");
        });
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
    readonly fixModel: ModelSelection | undefined;
    readonly host: TesterHostBridge;
  }): Promise<{
    readonly targetThreadId: string;
    readonly preFixCheckpointRef: string | null;
    readonly preDirtyPaths: string[];
  }> {
    const {
      threadId,
      projectId,
      runId,
      loopIndex,
      ticketIds,
      destination,
      commandId,
      userNote,
      fixModel,
      host,
    } = input;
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

    const separateThread = run.loops.findLast(
      (l) => l.handoffThreadId !== null && l.handoffThreadId !== threadId,
    )?.handoffThreadId;
    const dispatched = await host.dispatchFixTurn({
      commandId,
      text: digest,
      destination,
      fixThreadId: separateThread ?? null,
      modelSelection: fixModel,
    });

    // Clear pending handoff & record receipt on the loop and tickets
    const fresh = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    this.store.saveJournal(threadId, {
      ...fresh,
      pendingHandoff: null,
    });

    this.patchRun(
      threadId,
      projectId,
      runId,
      (r) => ({
        ...r,
        tickets: r.tickets.map((t) =>
          ticketIds.includes(t.id) ? { ...t, sentInLoop: loopIndex, queuedForNextLoop: false } : t,
        ),
        loops: r.loops.map((l) =>
          l.loopIndex === loopIndex
            ? {
                ...l,
                fixModel,
                preFixCheckpointRef: captured ? preFixCheckpointRef : l.preFixCheckpointRef,
                handoffCommandId: commandId,
                handoffThreadId: dispatched.targetThreadId,
                handoffTicketIds: [...ticketIds],
                fixState: "working" as const,
              }
            : l,
        ),
      }),
      "loop_updated",
    );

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
    fixCompleted: boolean,
  ): Promise<void> {
    const postFixCheckpointRef = `refs/t3/tester/${runId.slice(0, 12)}/loop-${loopIndex}-post`;
    const postCaptured = await host.captureCheckpoint(postFixCheckpointRef).catch(() => false);

    let authoredPaths: string[] = [];
    if (preFixCheckpointRef && postCaptured) {
      authoredPaths = [
        ...(await host
          .listAuthoredPaths(preFixCheckpointRef, postFixCheckpointRef)
          .catch(() => [])),
      ];
    }
    const postDirtyPaths = listCurrentDirtyPaths(host.cwd);
    const mergedPaths = Array.from(
      new Set([...authoredPaths, ...postDirtyPaths, ...preDirtyPaths]),
    );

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

    this.patchRun(
      threadId,
      projectId,
      runId,
      (r) => ({
        ...r,
        loops: r.loops.map((l) =>
          l.loopIndex === loopIndex
            ? {
                ...l,
                postFixCheckpointRef: postCaptured ? postFixCheckpointRef : null,
                authoredPaths: mergedPaths,
                fixState: fixCompleted ? ("done" as const) : ("stopped" as const),
                undo: {
                  mode: host.isIsolatedWorktree ? "isolated-checkpoint" : "shared-inverse",
                  status:
                    mergedPaths.length > 0 || preFixCheckpointRef ? "available" : "unavailable",
                  summary:
                    mergedPaths.length > 0
                      ? `${mergedPaths.length} changed ${mergedPaths.length === 1 ? "file" : "files"}`
                      : "The coding agent didn't change any files.",
                  affectedPaths: mergedPaths,
                  conflicts: [],
                  appliedAt: null,
                },
              }
            : l,
        ),
      }),
      "loop_updated",
    );
  }

  private async handleUndoFix(
    threadId: string,
    runId: string,
    loopIndex: number,
    selectedPaths: ReadonlyArray<string> | undefined,
    host: TesterHostBridge,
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
      this.patchRun(
        threadId,
        host.projectId,
        runId,
        (r) => ({
          ...r,
          loops: r.loops.map((l) => (l.loopIndex === loopIndex ? { ...l, undo: undoState } : l)),
        }),
        "loop_updated",
      );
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
  ): Promise<TesterCommandResult> {
    const settings = this.store.readProjectSettings(host.projectId);

    if (action.mode === "delete" && action.profileId) {
      this.store.saveProjectSettings(host.projectId, {
        ...settings,
        authProfiles: settings.authProfiles.filter((p) => p.id !== action.profileId),
      });
      const state = await this.publishState(threadId, host.projectId, "auth", "state_changed");
      return { state };
    }

    if (action.mode === "cancel-manual-login") {
      const session = this.manualLogins.get(threadId);
      this.manualLogins.delete(threadId);
      await session?.handle.close().catch(() => {});
      return { state: await this.readState(threadId, host.projectId) };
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
      const state = await this.readState(threadId, host.projectId);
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
      const state = await this.publishState(threadId, host.projectId, "auth", "state_changed");
      return { state };
    }

    const state = await this.readState(threadId, host.projectId);
    return { state };
  }

  /**
   * Reopens a finished run, sends the chosen bugs to the coding agent, then tests again as the
   * next round so each bug ends as fixed, still broken or broken again.
   */
  private async fixAndRetest(
    run: TesterRun,
    commandId: string,
    fixModel: ModelSelection | undefined,
    send: () => Promise<{
      readonly targetThreadId: string;
      readonly preFixCheckpointRef: string | null;
      readonly preDirtyPaths: string[];
    }>,
    host: TesterHostBridge,
  ): Promise<void> {
    const { threadId, projectId } = host;
    const fixedLoop = run.activeLoop;
    const nextLoop = fixedLoop + 1;
    const { fixModel: _before, ...sameSetup } = run.setup;
    const setup: TesterSetup = {
      ...sameSetup,
      // Automatic rounds after this one keep the model the person just picked.
      ...(fixModel ? { fixModel } : {}),
      maxLoops: Math.min(10, Math.max(run.setup.maxLoops, nextLoop)),
    };
    const controller = createController(run.id, threadId, projectId, setup);
    controller.testingMs = run.testingMs ?? 0;
    this.activeRuns.set(threadId, controller);
    this.patchRun(
      threadId,
      projectId,
      run.id,
      (r) => ({
        ...r,
        setup,
        finishedAt: null,
        outcome: null,
        phase: "fixing",
        phaseDetail: "The coding agent is fixing the bugs",
      }),
      "session_state",
    );

    let sent: Awaited<ReturnType<typeof send>>;
    try {
      sent = await send();
    } catch (err) {
      this.activeRuns.delete(threadId);
      this.patchRun(
        threadId,
        projectId,
        run.id,
        (r) => ({
          ...r,
          setup: run.setup,
          finishedAt: run.finishedAt,
          outcome: run.outcome,
          phase: run.phase,
          phaseDetail: run.phaseDetail,
        }),
        "session_state",
      );
      throw err;
    }

    this.superviseRun(controller, setup, async () => {
      const fix = await this.waitForFix(controller, sent.targetThreadId, commandId, host);
      await this.finalizePostFixUndoSnapshot(
        threadId,
        projectId,
        run.id,
        fixedLoop,
        sent.preFixCheckpointRef,
        sent.preDirtyPaths,
        host,
        fix.completed,
      );
      controller.abort.signal.throwIfAborted();
      if (!fix.completed) {
        this.finalizeRun(threadId, projectId, run.id, "halted", "incomplete", fix.summary);
        return;
      }

      this.patchRun(
        threadId,
        projectId,
        run.id,
        (r) => ({
          ...r,
          activeLoop: nextLoop,
          phase: "waiting_rebuild",
          phaseDetail: "Waiting for the app to rebuild",
          loops: [...r.loops, emptyLoop(nextLoop)],
        }),
        "loop_updated",
      );
      const health = await waitForBuildHealthy(setup.url, controller.abort.signal, 20_000);
      controller.abort.signal.throwIfAborted();
      if (!health.healthy) {
        this.finalizeRun(
          threadId,
          projectId,
          run.id,
          "halted",
          "incomplete",
          health.compileError ?? "The app didn't come back after the fix.",
        );
        return;
      }
      await this.executeLoopCycle(controller, setup, run.capabilities, host, nextLoop);
    });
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
    const testingMs = this.activeRuns.get(threadId)?.testingMs;
    this.patchRun(
      threadId,
      projectId,
      runId,
      (r) => ({
        ...r,
        phase,
        outcome,
        phaseDetail,
        finishedAt: Date.now(),
        ...(testingMs === undefined ? {} : { testingMs }),
        ...(r.checks
          ? {
              checks: r.checks.map((c) =>
                c.result === "waiting" || c.result === "running"
                  ? { ...c, result: "not-reached" as const }
                  : c,
              ),
            }
          : {}),
        tabId: null,
        activeTabId: null,
        takeover: null,
        autoCountdown: null,
      }),
      "session_state",
    );
  }

  private patchRun(
    threadId: string,
    projectId: string,
    runId: string,
    update: (run: TesterRun) => TesterRun,
    eventKind: TesterEvent["kind"],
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
    void this.publishState(threadId, projectId, runId, eventKind);
  }

  private async publishState(
    threadId: string,
    projectId: string,
    sessionId: string,
    kind: TesterEvent["kind"],
  ): Promise<TesterState> {
    const active = this.activeRuns.get(threadId);
    const journal = this.store.readJournal(threadId, active?.runId ?? null);
    const state = this.snapshot(threadId, projectId);
    this.store.publishEvent(threadId, sessionId, kind, journal.eventSeq, state);
    return state;
  }

  private showPicture(threadId: string, runId: string, picture: string): void {
    const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    const run = journal.runs.find((r) => r.id === runId);
    if (!run) return;
    this.store.publishLive(threadId, journal.eventSeq, {
      runId,
      phaseDetail: run.phaseDetail,
      activity: run.activity ?? null,
      picture,
    });
  }

  /** What the agent is doing this moment. It skips the disk and the rest of the state. */
  private patchLive(threadId: string, runId: string, update: (run: TesterRun) => TesterRun): void {
    const journal = this.store.readJournal(threadId, this.activeRuns.get(threadId)?.runId ?? null);
    const run = journal.runs.find((r) => r.id === runId);
    if (!run) return;
    const next = update(run);
    this.store.holdJournal(threadId, {
      ...journal,
      runs: journal.runs.map((r) => (r === run ? next : r)),
    });
    this.store.publishLive(threadId, journal.eventSeq, {
      runId: next.id,
      phaseDetail: next.phaseDetail,
      activity: next.activity ?? null,
    });
  }
}
