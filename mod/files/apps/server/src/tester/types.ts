import type { DesktopRequest, DesktopResult } from "../desktop/DesktopControl.ts";
import type { Page } from "playwright-core";
import type {
  BugTicket,
  LogicalPoint,
  LogicalRect,
  LogicalSize,
  ModelSelection,
  OracleSignal,
  ResolvedRunCapabilities,
  SemanticLocatorSnapshot,
  TesterActivity,
  TesterAdapterDescriptor,
  TesterExportFormat,
  TesterHitSource,
  TesterProviderId,
  TesterSetup,
  TesterStepPhase,
  TesterStepStatus,
  TesterRun,
  TesterSurfaceKind,
  TesterTakeoverPrompt,
  TesterTargetDescriptor,
  VerificationRecipe,
} from "@t3tools/contracts";

export interface AtomicObservation {
  readonly observationId: string;
  readonly targetId: string;
  readonly generation: number;
  readonly screenshotBase64: string | null;
  readonly mime: "image/jpeg" | "image/png";
  readonly shotSize: LogicalSize;
  readonly logicalSize: LogicalSize;
  readonly devicePixelRatio: number;
  readonly zoom: number;
  readonly orientation: "portrait" | "landscape";
  readonly urlOrScreen: string;
  readonly title: string;
  readonly sensitiveVisible: boolean;
  readonly capturePausedReason: string | null;
  readonly capturedAt: number;
}

export interface CachedLocatorFeature {
  readonly playwrightLocator?: string;
  readonly testId?: string;
  readonly role?: string;
  readonly accessibleName?: string;
  readonly xpaths?: ReadonlyArray<string>;
}

/** What can be read and used on screen, however the app is being driven. */
export interface ScreenReading {
  readonly headings: ReadonlyArray<string>;
  readonly visibleText: string;
  readonly controls: ReadonlyArray<{
    readonly index: number;
    readonly role: string;
    readonly label: string;
    readonly value?: string;
    readonly testId?: string;
    readonly href?: string | null;
    readonly rect: LogicalRect;
  }>;
}

/** The desktop tool, held for one run under the thread's name. */
export interface DesktopDriver {
  request(request: DesktopRequest): Promise<DesktopResult>;
}

/** One phone, held for one run. */
export interface PhoneDriver {
  readonly deviceId: string;
  readonly name: string;
  /** An agent-device command already pointed at this phone. */
  run(args: ReadonlyArray<string>): Promise<{ ok: boolean; stdout: string; stderr: string }>;
  screenshot(): Promise<Uint8Array>;
  /** Runs the user's build-and-install command in the project, and throws if it fails. */
  build(command: string): Promise<void>;
  close(): Promise<void>;
}

export interface SurfaceCapabilities {
  readonly supportsLiveStream: boolean;
  readonly supportsTakeover: boolean;
  readonly supportsVisionOverlay: boolean;
  readonly supportsSemanticLocators: boolean;
  readonly supportsMultiTab: boolean;
  readonly supportsAuthProfiles: boolean;
  readonly supportsA11yTree: boolean;
}

export interface TargetSurface {
  readonly id: string;
  readonly kind: TesterSurfaceKind;
  readonly tabId: string | null;
  readonly capabilities: SurfaceCapabilities;

  observe(opts?: { readonly includeFrame?: boolean }): Promise<AtomicObservation>;
  captureA11ySnapshot?(): Promise<string | null>;
  resolveSemanticLocatorAt?(point: LogicalPoint): Promise<SemanticLocatorSnapshot | null>;
  resolveRectForCachedFeature?(feature: CachedLocatorFeature): Promise<LogicalRect | null>;

  /** Execute raw Playwright page work under T3 SessionControl when backed by WebSurface. */
  actOnPage?<T>(work: (page: Page) => Promise<T>): Promise<T>;
  /** Inspect the underlying Playwright page for passive oracle attachment. */
  getPage?(): Page | null;
  /** For apps with no web page to read. */
  readScreen?(): Promise<ScreenReading>;
  hasText?(text: string): Promise<boolean>;
  /** Current monotonic navigation/tab/resize generation for stale-action guards. */
  getGeneration(): number;

  click(
    point: LogicalPoint,
    opts?: {
      readonly button?: "left" | "right";
      readonly count?: number;
      readonly expectedGeneration?: number;
    },
  ): Promise<void>;
  clickSemantic?(
    locator: string,
    opts?: { readonly expectedGeneration?: number },
  ): Promise<LogicalPoint | null>;
  type(
    text: string,
    opts?: { readonly clear?: boolean | undefined; readonly sensitive?: boolean | undefined },
  ): Promise<void>;
  keyPress(key: string): Promise<void>;
  scroll(point: LogicalPoint, delta: { readonly dx: number; readonly dy: number }): Promise<void>;
  navigate?(url: string): Promise<void>;
  setViewport?(width: number, height: number): Promise<void>;
  invalidateRefs?(): Promise<void>;
  dismissKeyboard?(): Promise<void>;
  handleSystemAlert?(action: "accept" | "dismiss"): Promise<void>;
  resetSessionState(authProfileId?: string | null): Promise<void>;
  selectPopupTab?(tabId: string): Promise<void>;
  close(): Promise<void>;
}

export interface SurfaceOpenOptions {
  readonly threadId: string;
  readonly projectId: string;
  readonly runId: string;
  readonly setup: TesterSetup;
  readonly viewportOverride?: "desktop" | "mobile-web" | undefined;
  readonly browserProfileId?: string | null | undefined;
  readonly onPopup?: ((tabId: string) => void) | undefined;
  readonly onHumanTakeover?: ((taken: boolean) => void) | undefined;
}

export interface SurfaceAvailability {
  readonly available: boolean;
  readonly reason: string | null;
  readonly setupAction?: string | null;
}

export interface TargetSurfaceAdapter {
  readonly id: TesterSurfaceKind;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly capabilities: SurfaceCapabilities;
  checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability>;
  discoverTargets(ctx: AdapterProbeContext): Promise<ReadonlyArray<TesterTargetDescriptor>>;
  open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface>;
}

export interface AdapterProbeContext {
  readonly cwd: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly platform: NodeJS.Platform;
  readonly desktopLiveAvailable: boolean;
  /** Whether the person has Desktop control on. */
  readonly desktopControl?: boolean;
  readonly discoveredPorts: ReadonlyArray<{
    readonly url: string;
    readonly port: number;
    readonly label: string;
    readonly source: "thread-port" | "project-port" | "configured";
    readonly isCodingAgent?: boolean;
  }>;
  readonly bootedDevices: ReadonlyArray<{
    readonly hostId: string;
    readonly deviceId: string;
    readonly name: string;
    readonly platform: "ios" | "android";
    readonly state: string;
  }>;
}

export interface VlmMessageRequest {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly imageBase64?: string | null;
  readonly imageMime?: "image/jpeg" | "image/png";
  readonly maxTokens?: number;
  /** "locate" only finds something on screen and may use the run's second model. */
  readonly role?: "test" | "locate";
  /** Missing means the thread's model. */
  readonly modelSelection?: ModelSelection | undefined;
}

export interface VlmMessageResponse {
  readonly text: string;
  /** Known only to callers that know a price; the run works its own out from `approxTokens`. */
  readonly estimatedCostUsd: number;
  readonly approxTokens?: number;
  /** Whether a screenshot was really part of the request. */
  readonly usedVision: boolean;
}

export interface RecordedStepInput {
  readonly loopIndex: number;
  readonly attemptId: string;
  readonly flowId?: string | null | undefined;
  readonly flowTitle?: string | null | undefined;
  readonly phase: TesterStepPhase;
  readonly status: TesterStepStatus;
  readonly hitBy?: TesterHitSource | null | undefined;
  readonly title: string;
  readonly actionSummary: string;
  readonly rationale?: string | undefined;
  readonly routeOrScreen?: string | undefined;
  readonly durationMs?: number | undefined;
  readonly logicalSize?: LogicalSize | null | undefined;
  readonly logicalPoint?: LogicalPoint | null | undefined;
  readonly searchAreaRect?: LogicalRect | null | undefined;
  readonly targetRect?: LogicalRect | null | undefined;
  readonly semanticLocator?: SemanticLocatorSnapshot | null | undefined;
  readonly beforeFrame?: Buffer | null | undefined;
  readonly afterFrame?: Buffer | null | undefined;
  readonly a11ySnapshot?: string | null | undefined;
  readonly capturePausedReason?: string | null | undefined;
  readonly tokenCostUsd?: number | undefined;
  readonly oracleSignalIds?: ReadonlyArray<string> | undefined;
}

export interface RecordedFindingInput {
  readonly causalKey: string;
  /** Set on a re-test, so the bug it confirms is the same one and not a new one. */
  readonly fingerprint?: string | undefined;
  readonly title: string;
  readonly summary: string;
  readonly category: BugTicket["category"];
  readonly severity: BugTicket["severity"];
  readonly confidence: BugTicket["confidence"];
  readonly expected: string;
  readonly actual: string;
  readonly routeOrScreen: string;
  readonly reproSteps: ReadonlyArray<string>;
  readonly stepSeq?: number | null;
  readonly stepId?: string | null;
  readonly frame?: Buffer | null;
  readonly signals?: ReadonlyArray<OracleSignal>;
  readonly locatorContext?: SemanticLocatorSnapshot | null;
  readonly verificationRecipe?: VerificationRecipe | null;
}

export interface ProviderRunOutcome {
  readonly completedChecks: number;
  readonly passedChecks: number;
  readonly failedChecks: number;
  readonly blockedChecks: number;
  readonly skippedChecks: number;
  readonly summary: string;
  readonly incompleteReason?: string | null;
  readonly remoteCancelStatus?: string | null;
}

export interface TesterRunContext {
  readonly threadId: string;
  readonly projectId: string;
  readonly cwd: string;
  readonly runId: string;
  readonly loopIndex: number;
  readonly attemptId: string;
  readonly setup: TesterSetup;
  readonly capabilities: ResolvedRunCapabilities;
  readonly signal: AbortSignal;
  readonly priorOpenTickets: ReadonlyArray<BugTicket>;
  readonly priorFixedTickets: ReadonlyArray<BugTicket>;
  readonly knownSecrets: ReadonlyArray<string>;

  openSurface(opts?: {
    readonly viewportOverride?: "desktop" | "mobile-web" | undefined;
  }): Promise<TargetSurface>;
  attachTab(tabId: string | null): void;
  recordPopupTab(tabId: string): void;
  setKnownStepTotal(total: number | null): void;
  /** Lists the checks this run will do; `setCheckResult` then follows each one. */
  setChecks(checks: ReadonlyArray<{ readonly id: string; readonly title: string }>): void;
  setCheckResult(id: string, result: NonNullable<TesterRun["checks"]>[number]["result"]): void;
  setPhaseDetail(detail: string): void;
  /** Shows the app as it is now, for runs with no browser tab. */
  showPicture?(base64: string): void;
  /** Moves the pointer people follow. Without a point it stays where it was. */
  setActivity(
    kind: TesterActivity["kind"],
    label: string,
    at?: { readonly point?: LogicalPoint; readonly size?: LogicalSize },
  ): void;
  requestTakeover(
    reason: TesterTakeoverPrompt["reason"],
    message: string,
    capturePaused?: boolean,
  ): Promise<string | null>;
  checkpoint(): Promise<void>;
  consumeTakeoverHint(): string | null;
  askModel(request: VlmMessageRequest): Promise<VlmMessageResponse>;
  recordStep(step: RecordedStepInput): { readonly seq: number; readonly stepId: string };
  recordSignal(signal: OracleSignal): void;
  recordFinding(finding: RecordedFindingInput): void;
  isCostBudgetExceeded(): boolean;
  getAccumulatedCostUsd(): number;
}

/** What the user is told about a tester before they choose it. */
export type TesterProviderCard = Pick<
  TesterAdapterDescriptor,
  "summary" | "setupFields" | "needsModel" | "watchMode" | "goals" | "limits"
> & {
  /** Set while the tester can't do a real run yet; it is listed but can't be chosen. */
  readonly notFinished?: string;
};

export interface TesterProviderAdapter {
  readonly id: TesterProviderId;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly supportedSurfaces: ReadonlyArray<TesterSurfaceKind>;
  readonly supportsAI: boolean;
  readonly supportsDeterministic: boolean;
  readonly supportsLiveView: boolean;
  readonly supportsLivePause: boolean;
  readonly supportsTakeover: boolean;
  readonly supportsVisionOverlay: boolean;
  readonly supportsAsyncCloud: boolean;
  readonly supportsRemoteCancel: boolean;
  readonly card?: TesterProviderCard;
  preflight(setup: TesterSetup, probe: AdapterProbeContext): Promise<ResolvedRunCapabilities>;
  run(ctx: TesterRunContext): Promise<ProviderRunOutcome>;
  requestRemoteCancel?(runId: string): Promise<string>;
}

export interface RegressionExporterAdapter {
  readonly id: TesterExportFormat;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly fileExtension: string;
  readonly defaultDirectory: string;
  exportTickets(
    tickets: ReadonlyArray<BugTicket>,
    setup: TesterSetup,
  ): {
    readonly suggestedFileName: string;
    readonly content: string;
  };
}

export interface ServerBrowserTesterHandle {
  readonly tabId: string;
  readonly page: Page;
  act<T>(work: (page: Page) => Promise<T>): Promise<T>;
  observe<T>(work: (page: Page) => Promise<T>): Promise<T>;
  releaseAgentOwnership(): void;
  invalidateRefs(): Promise<void>;
  close(): Promise<void>;
}

export interface TesterHostBridge {
  openDesktop?(): DesktopDriver;
  openPhone?(input: {
    readonly platform: "ios" | "android";
    readonly deviceId: string;
    readonly hostId?: string | undefined;
  }): Promise<PhoneDriver>;
  readonly cwd: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly worktreePath: string | null;
  readonly isIsolatedWorktree: boolean;
  readonly desktopLiveAvailable: boolean;
  openServerBrowser(opts: {
    readonly runId: string;
    readonly width: number;
    readonly height: number;
    readonly browserProfileId?: string | null;
    readonly onPopup?: (tabId: string) => void;
    readonly onHumanTakeover?: (taken: boolean) => void;
  }): Promise<ServerBrowserTesterHandle>;
  askModel(request: VlmMessageRequest, signal: AbortSignal): Promise<VlmMessageResponse>;
  dispatchFixTurn(input: {
    readonly commandId: string;
    readonly text: string;
    readonly destination: TesterSetup["fixDestination"];
    /** The separate thread an earlier round of this run already uses. */
    readonly fixThreadId?: string | null;
    /** The model picked for the fix. Missing means the thread's own. */
    readonly modelSelection?: ModelSelection | undefined;
  }): Promise<{ readonly targetThreadId: string; readonly alreadyDispatched: boolean }>;
  isThreadBusy(): Promise<boolean>;
  hasPendingApprovalRequest(): Promise<boolean>;
  waitForFixTurnCompletion(input: {
    readonly targetThreadId: string;
    readonly commandId: string;
    readonly signal: AbortSignal;
    readonly onApprovalPause: (paused: boolean) => void;
  }): Promise<{ readonly completed: boolean; readonly summary: string }>;
  captureCheckpoint(checkpointRef: string): Promise<boolean>;
  restoreCheckpoint(checkpointRef: string): Promise<boolean>;
  diffCheckpoints(fromRef: string, toRef: string): Promise<string>;
  listAuthoredPaths(fromRef: string, toRef: string): Promise<ReadonlyArray<string>>;
  getGitDiff(): Promise<{
    readonly diffText: string;
    readonly touchedFiles: ReadonlyArray<string>;
  }>;
  /** Looks for running apps and devices. `onApps` gets the apps when devices take longer. */
  probeContext(onApps?: (partial: AdapterProbeContext) => void): Promise<AdapterProbeContext>;
  getKnownSecrets(): ReadonlyArray<string>;
  toDescriptorList?(): ReadonlyArray<TesterAdapterDescriptor>;
}

/** The app can't be used at all right now, so trying again in the same run won't help. */
export class SurfaceBlockedError extends Error {
  override readonly name = "SurfaceBlockedError";
}
