import * as Schema from "effect/Schema";
import { ThreadId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

const ShortId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
const LabelText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const TargetUrl = Schema.String.check(Schema.isMaxLength(2048));
const LongText = Schema.String.check(Schema.isMaxLength(4000));

// ---------------------------------------------------------------------------
// Core surface, provider, and policy enums
// ---------------------------------------------------------------------------

export const TesterSurfaceKind = Schema.Literals([
  "web",
  "mobile-web",
  "electron",
  "tauri",
  "ios",
  "android",
  "desktop",
]);
export type TesterSurfaceKind = typeof TesterSurfaceKind.Type;

export const TesterProviderId = Schema.Literals([
  "omnitrix-vision",
  "playwright",
  "combined",
  "maestro-ad",
  "mcp-tester",
  "stagehand",
  "cloud-firebase",
  "cloud-journeys",
]);
export type TesterProviderId = typeof TesterProviderId.Type;

export const TesterPlaywrightMode = Schema.Literals(["workspace", "watch-live"]);
export type TesterPlaywrightMode = typeof TesterPlaywrightMode.Type;

export const TesterRunMode = Schema.Literals([
  "diff-sweep",
  "goal",
  "exploratory",
  "regression-suite",
]);
export type TesterRunMode = typeof TesterRunMode.Type;

export const TesterViewportPreset = Schema.Literals(["desktop", "mobile-web", "both"]);
export type TesterViewportPreset = typeof TesterViewportPreset.Type;

export const TesterHandoffMode = Schema.Literals(["review", "auto-confirmed", "auto-all"]);
export type TesterHandoffMode = typeof TesterHandoffMode.Type;

export const TesterFixDestination = Schema.Literals(["active-thread", "fix-subthread"]);
export type TesterFixDestination = typeof TesterFixDestination.Type;

export const TesterExportFormat = Schema.Literals(["playwright", "vision-yaml", "maestro"]);
export type TesterExportFormat = typeof TesterExportFormat.Type;

export const TesterSessionPhase = Schema.Literals([
  "idle",
  "preflight",
  "running",
  "paused_human",
  "triaging",
  "fixing",
  "waiting_rebuild",
  "completed",
  "halted",
]);
export type TesterSessionPhase = typeof TesterSessionPhase.Type;

export const TesterTerminalOutcome = Schema.Literals([
  "passed",
  "no_findings",
  "findings",
  "incomplete",
  "cancelled",
]);
export type TesterTerminalOutcome = typeof TesterTerminalOutcome.Type;

export const TesterHitSource = Schema.Literals(["plan", "semantic", "cache", "ai"]);
export type TesterHitSource = typeof TesterHitSource.Type;

export const TesterStepPhase = Schema.Literals(["plan", "locate", "act", "assert", "notice"]);
export type TesterStepPhase = typeof TesterStepPhase.Type;

export const TesterStepStatus = Schema.Literals(["running", "passed", "failed", "skipped"]);
export type TesterStepStatus = typeof TesterStepStatus.Type;

export const TesterTicketSeverity = Schema.Literals(["blocker", "high", "medium", "low"]);
export type TesterTicketSeverity = typeof TesterTicketSeverity.Type;

export const TesterTicketConfidence = Schema.Literals(["confirmed", "suspected"]);
export type TesterTicketConfidence = typeof TesterTicketConfidence.Type;

export const TesterTicketCategory = Schema.Literals(["app_defect", "visual_ux", "setup_flake"]);
export type TesterTicketCategory = typeof TesterTicketCategory.Type;

export const TesterTicketStatus = Schema.Literals([
  "new",
  "open",
  "fixed",
  "regressed",
  "dismissed",
]);
export type TesterTicketStatus = typeof TesterTicketStatus.Type;

export const TesterVerificationOutcome = Schema.Literals([
  "pending",
  "verified_fixed",
  "reproduced",
  "unverified",
  "regressed",
]);
export type TesterVerificationOutcome = typeof TesterVerificationOutcome.Type;

// ---------------------------------------------------------------------------
// Geometry, semantic locators & oracle diagnostics
// ---------------------------------------------------------------------------

export const LogicalPoint = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
});
export type LogicalPoint = typeof LogicalPoint.Type;

export const LogicalRect = Schema.Struct({
  left: Schema.Number,
  top: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type LogicalRect = typeof LogicalRect.Type;

export const LogicalSize = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
});
export type LogicalSize = typeof LogicalSize.Type;

export const SemanticLocatorSnapshot = Schema.Struct({
  ariaRef: Schema.optional(Schema.String),
  playwrightLocator: Schema.optional(Schema.String),
  testId: Schema.optional(Schema.String),
  role: Schema.optional(Schema.String),
  accessibleName: Schema.optional(Schema.String),
  xpaths: Schema.optional(Schema.Array(Schema.String)),
  domSnippet: Schema.optional(Schema.String),
  componentHint: Schema.optional(Schema.String),
});
export type SemanticLocatorSnapshot = typeof SemanticLocatorSnapshot.Type;

export const OracleSignalKind = Schema.Literals([
  "console_error",
  "page_error",
  "worker_error",
  "http_error",
  "graphql_error",
  "broken_image",
  "layout_overflow",
  "clipped_control",
  "stuck_spinner",
  "blank_screen",
  "crash",
  "state_assertion",
]);
export type OracleSignalKind = typeof OracleSignalKind.Type;

export const SourceStackFrame = Schema.Struct({
  file: Schema.String,
  line: Schema.NullOr(Schema.Int),
  column: Schema.NullOr(Schema.Int),
  functionName: Schema.NullOr(Schema.String),
  ignored: Schema.Boolean,
  workspaceRelative: Schema.NullOr(Schema.String),
});
export type SourceStackFrame = typeof SourceStackFrame.Type;

export const FailedRequestEvidence = Schema.Struct({
  method: Schema.String,
  url: Schema.String,
  status: Schema.Int,
  bodySnippet: Schema.optional(Schema.String),
  graphqlErrors: Schema.optional(Schema.Array(Schema.String)),
});
export type FailedRequestEvidence = typeof FailedRequestEvidence.Type;

export const OracleSignal = Schema.Struct({
  id: ShortId,
  kind: OracleSignalKind,
  severity: TesterTicketSeverity,
  at: Schema.Number,
  stepSeq: Schema.NullOr(Schema.Int),
  navigationId: Schema.Int,
  message: Schema.String,
  detail: Schema.String,
  routeOrScreen: Schema.String,
  causalKey: Schema.String,
  stackFrames: Schema.Array(SourceStackFrame),
  request: Schema.NullOr(FailedRequestEvidence),
});
export type OracleSignal = typeof OracleSignal.Type;

// ---------------------------------------------------------------------------
// Configuration, capabilities & discovery
// ---------------------------------------------------------------------------

export const TesterTargetDescriptor = Schema.Struct({
  id: ShortId,
  kind: TesterSurfaceKind,
  label: LabelText,
  urlOrRef: TargetUrl,
  source: Schema.Literals([
    "thread-port",
    "project-port",
    "configured",
    "manual",
    "electron-cdp",
    "tauri-app",
    "device-service",
    "desktop-host",
  ]),
  available: Schema.Boolean,
  detail: Schema.String,
  /** A coding agent's own server. It can be tested when asked for, but is never the guess. */
  isCodingAgent: Schema.optional(Schema.Boolean),
  setupHint: Schema.optional(Schema.String),
  /** Read from the project's own files, for phones. */
  suggestedAppId: Schema.optional(Schema.String),
  suggestedBuildCommand: Schema.optional(Schema.String),
  deviceHostId: Schema.optional(Schema.String),
  deviceId: Schema.optional(Schema.String),
});
export type TesterTargetDescriptor = typeof TesterTargetDescriptor.Type;

export const TesterSetup = Schema.Struct({
  surfaceKind: TesterSurfaceKind,
  provider: TesterProviderId,
  runMode: TesterRunMode,
  playwrightMode: TesterPlaywrightMode,
  viewport: TesterViewportPreset,
  url: TargetUrl,
  targetId: Schema.optional(Schema.String),
  deviceHostId: Schema.optional(Schema.String),
  deviceId: Schema.optional(Schema.String),
  /** The app on the phone: a bundle or package id. */
  appId: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  /** Builds and installs it, before every test and re-test. */
  buildCommand: Schema.optional(Schema.String.check(Schema.isMaxLength(1000))),
  goal: Schema.String.check(Schema.isMaxLength(1500)),
  hint: Schema.String.check(Schema.isMaxLength(800)),
  successCriteria: Schema.String.check(Schema.isMaxLength(800)),
  expectedText: Schema.String.check(Schema.isMaxLength(400)),
  authProfileId: Schema.NullOr(ShortId),
  handoffMode: TesterHandoffMode,
  fixDestination: TesterFixDestination,
  maxLoops: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
  batchCapPerLoop: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
  pauseBetweenLoops: Schema.Boolean,
  autoPauseOnRegressions: Schema.Boolean,
  promoteFixedToTests: Schema.Boolean,
  continueOnError: Schema.Boolean,
  deepLocate: Schema.Boolean,
  saveFrames: Schema.Boolean,
  stepLimit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  timeoutMs: Schema.Int.check(Schema.isBetween({ minimum: 10_000, maximum: 1_800_000 })),
  maxCostUsd: Schema.Number.check(Schema.isBetween({ minimum: 0.05, maximum: 25 })),
  allowedOrigins: Schema.Array(TargetUrl),
  observationOnly: Schema.Boolean,
  /** Test files, one per line, or a filter typed by the user. */
  specFilter: Schema.String.check(Schema.isMaxLength(6000)),
  providerOptions: Schema.Record(Schema.String, Schema.String),
  /** The checks to run, one flow each. Empty or missing means one flow from the goal. */
  checks: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(300))).check(Schema.isMaxLength(8)),
  ),
  /** The model that runs the test. Missing means the thread's model. */
  testerModel: Schema.optional(ModelSelection),
  /** A second model that only finds things on screen. Missing means `testerModel`. */
  locatorModel: Schema.optional(ModelSelection),
  /** The coding agent that fixes the bugs. Missing means the thread's own. */
  fixModel: Schema.optional(ModelSelection),
  /** Set on runs the thread's agent started, which get stricter rules. */
  startedBy: Schema.optional(Schema.Literal("agent")),
  /** Work from page text and controls only; no screenshot is sent to a model. */
  textOnly: Schema.optional(Schema.Boolean),
  /** What the user pays per million tokens. `maxCostUsd` applies only when this is set. */
  pricePerMillionTokens: Schema.optional(
    Schema.Number.check(Schema.isBetween({ minimum: 0.01, maximum: 500 })),
  ),
});
export type TesterSetup = typeof TesterSetup.Type;

export const TesterControlCapability = Schema.Literals([
  "pause",
  "takeover",
  "remote-cancel",
  "retry-attempt",
]);
export type TesterControlCapability = typeof TesterControlCapability.Type;

export const ResolvedRunCapabilities = Schema.Struct({
  ready: Schema.Boolean,
  targetLabel: Schema.String,
  providerLabel: Schema.String,
  executionMode: Schema.String,
  setupReason: Schema.NullOr(Schema.String),
  setupAction: Schema.NullOr(Schema.String),
  /** Which answer has to change before this can run. Missing means the tester. */
  blockedBy: Schema.optional(Schema.Literals(["app", "tester"])),
  mediaMode: Schema.Literals(["live", "artifacts", "status"]),
  controls: Schema.Array(TesterControlCapability),
  evidenceKinds: Schema.Array(Schema.String),
  exportFormats: Schema.Array(TesterExportFormat),
  supportsVisionOverlay: Schema.Boolean,
  supportsKnownStepTotal: Schema.Boolean,
});
export type ResolvedRunCapabilities = typeof ResolvedRunCapabilities.Type;

/** One question a tester asks before it can run; answers are saved in `providerOptions`. */
export const TesterSetupField = Schema.Struct({
  key: ShortId,
  label: LabelText,
  kind: Schema.Literals(["text", "file", "command", "choice"]),
  help: Schema.optional(Schema.String),
  placeholder: Schema.optional(Schema.String),
  required: Schema.Boolean,
  options: Schema.optional(
    Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
  ),
  defaultValue: Schema.optional(Schema.String),
});
export type TesterSetupField = typeof TesterSetupField.Type;

export const TesterAdapterStatus = Schema.Literals(["ready", "needs-setup", "coming-next"]);
export type TesterAdapterStatus = typeof TesterAdapterStatus.Type;

export const TesterAdapterDescriptor = Schema.Struct({
  id: ShortId,
  kind: Schema.Literals(["surface", "provider", "exporter"]),
  version: Schema.String,
  displayName: Schema.String,
  description: Schema.String,
  available: Schema.Boolean,
  unavailableReason: Schema.NullOr(Schema.String),
  supportedSurfaces: Schema.Array(TesterSurfaceKind),
  supportsLiveView: Schema.Boolean,
  supportsTakeover: Schema.Boolean,
  supportsAI: Schema.Boolean,
  /** One plain sentence for the tester's card. */
  summary: Schema.optional(Schema.String),
  status: Schema.optional(TesterAdapterStatus),
  setupAction: Schema.optional(Schema.NullOr(Schema.String)),
  setupFields: Schema.optional(Schema.Array(TesterSetupField)),
  /** Whether a run needs the user to choose a model in Tester. */
  needsModel: Schema.optional(Schema.Boolean),
  /** What the user sees while it runs. */
  watchMode: Schema.optional(Schema.Literals(["live", "progress", "results"])),
  /** The goals it can work toward. */
  goals: Schema.optional(Schema.Array(TesterRunMode)),
  /** The run limits it obeys besides time, which applies to every tester. */
  limits: Schema.optional(Schema.Array(Schema.Literals(["steps", "cost"]))),
});
export type TesterAdapterDescriptor = typeof TesterAdapterDescriptor.Type;

export const TesterSuggestion = Schema.Struct({
  id: ShortId,
  title: LabelText,
  goal: Schema.String,
  hint: Schema.String,
  successCriteria: Schema.String,
  runMode: TesterRunMode,
  viewport: TesterViewportPreset,
  source: Schema.Literals(["diff", "workspace-suite", "smoke"]),
  touchedFiles: Schema.Array(Schema.String),
});
export type TesterSuggestion = typeof TesterSuggestion.Type;

/** A test file already in the project. */
export const TesterSavedTest = Schema.Struct({
  provider: TesterProviderId,
  path: Schema.String,
  name: Schema.String,
});
export type TesterSavedTest = typeof TesterSavedTest.Type;

/** What one small picture test showed about a model. */
export const TesterModelCheck = Schema.Struct({
  instanceId: Schema.String,
  model: Schema.String,
  result: Schema.Literals(["sees", "text-only"]),
  checkedAt: Schema.Number,
});
export type TesterModelCheck = typeof TesterModelCheck.Type;

export const TesterRunProfile = Schema.Struct({
  name: LabelText,
  updatedAt: Schema.Number,
  setup: TesterSetup,
});
export type TesterRunProfile = typeof TesterRunProfile.Type;

export const TesterAuthProfile = Schema.Struct({
  id: ShortId,
  name: LabelText,
  origin: Schema.String,
  browserProfileId: Schema.String,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});
export type TesterAuthProfile = typeof TesterAuthProfile.Type;

// ---------------------------------------------------------------------------
// Steps, tickets, loops & undo state
// ---------------------------------------------------------------------------

export const VerificationRecipeStep = Schema.Struct({
  intent: Schema.String,
  action: Schema.String,
  semanticLocator: Schema.optional(SemanticLocatorSnapshot),
  logicalPoint: Schema.optional(LogicalPoint),
});
export type VerificationRecipeStep = typeof VerificationRecipeStep.Type;

export const VerificationRecipe = Schema.Struct({
  routeOrScreen: Schema.String,
  viewportPreset: Schema.optional(Schema.Literals(["desktop", "mobile-web"])),
  steps: Schema.Array(VerificationRecipeStep),
  expectedAssertion: Schema.String,
  expectedAbsentSignals: Schema.Array(Schema.String),
});
export type VerificationRecipe = typeof VerificationRecipe.Type;

export const TesterStep = Schema.Struct({
  seq: Schema.Int,
  stepId: ShortId,
  loopIndex: Schema.Int,
  attemptId: ShortId,
  flowId: Schema.NullOr(ShortId),
  flowTitle: Schema.NullOr(Schema.String),
  at: Schema.Number,
  durationMs: Schema.Int,
  phase: TesterStepPhase,
  status: TesterStepStatus,
  hitBy: Schema.NullOr(TesterHitSource),
  title: Schema.String,
  actionSummary: Schema.String,
  rationale: Schema.String,
  routeOrScreen: Schema.String,
  logicalSize: Schema.NullOr(LogicalSize),
  logicalPoint: Schema.NullOr(LogicalPoint),
  searchAreaRect: Schema.NullOr(LogicalRect),
  targetRect: Schema.NullOr(LogicalRect),
  semanticLocator: Schema.NullOr(SemanticLocatorSnapshot),
  hasBeforeFrame: Schema.Boolean,
  hasAfterFrame: Schema.Boolean,
  hasA11ySnapshot: Schema.Boolean,
  capturePausedReason: Schema.NullOr(Schema.String),
  tokenCostUsd: Schema.Number,
  oracleSignalIds: Schema.Array(ShortId),
});
export type TesterStep = typeof TesterStep.Type;

export const BugTicket = Schema.Struct({
  id: ShortId,
  fingerprint: ShortId,
  title: Schema.String,
  summary: Schema.String,
  category: TesterTicketCategory,
  severity: TesterTicketSeverity,
  confidence: TesterTicketConfidence,
  status: TesterTicketStatus,
  verificationOutcome: TesterVerificationOutcome,
  unverifiedReason: Schema.NullOr(Schema.String),
  firstSeenLoop: Schema.Int,
  lastSeenLoop: Schema.Int,
  consecutiveOpenLoops: Schema.Int,
  reproSteps: Schema.Array(Schema.String),
  expected: Schema.String,
  actual: Schema.String,
  surfaceKind: TesterSurfaceKind,
  routeOrScreen: Schema.String,
  evidenceAt: Schema.NullOr(
    Schema.Struct({
      runId: ShortId,
      stepSeq: Schema.Int,
      stepId: ShortId,
    }),
  ),
  screenshotStepSeq: Schema.NullOr(Schema.Int),
  stackTrace: Schema.NullOr(Schema.String),
  stackFrames: Schema.Array(SourceStackFrame),
  failedRequests: Schema.Array(FailedRequestEvidence),
  consoleErrors: Schema.Array(Schema.String),
  locatorContext: Schema.NullOr(SemanticLocatorSnapshot),
  verificationRecipe: Schema.NullOr(VerificationRecipe),
  userNote: Schema.NullOr(Schema.String),
  queuedForNextLoop: Schema.Boolean,
  sentInLoop: Schema.NullOr(Schema.Int),
  /** Set when the last round saw the bug on both screen sizes, so it is listed once. */
  viewports: Schema.optionalKey(Schema.Array(Schema.Literals(["desktop", "mobile-web"]))),
});
export type BugTicket = typeof BugTicket.Type;

export const UndoConflict = Schema.Struct({
  path: Schema.String,
  reason: Schema.String,
  proposedDiff: Schema.String,
  selected: Schema.Boolean,
});
export type UndoConflict = typeof UndoConflict.Type;

export const LoopUndoState = Schema.Struct({
  mode: Schema.Literals(["isolated-checkpoint", "shared-inverse", "unavailable"]),
  status: Schema.Literals(["available", "applied", "conflict", "failed", "unavailable"]),
  summary: Schema.String,
  affectedPaths: Schema.Array(Schema.String),
  conflicts: Schema.Array(UndoConflict),
  appliedAt: Schema.NullOr(Schema.Number),
});
export type LoopUndoState = typeof LoopUndoState.Type;

export const LoopRecord = Schema.Struct({
  loopIndex: Schema.Int,
  startedAt: Schema.Number,
  finishedAt: Schema.NullOr(Schema.Number),
  fixedCount: Schema.Int,
  openCount: Schema.Int,
  newCount: Schema.Int,
  regressedCount: Schema.Int,
  unverifiedCount: Schema.Int,
  preFixCheckpointRef: Schema.NullOr(Schema.String),
  postFixCheckpointRef: Schema.NullOr(Schema.String),
  handoffCommandId: Schema.NullOr(Schema.String),
  handoffThreadId: Schema.NullOr(Schema.String),
  handoffTicketIds: Schema.Array(ShortId),
  authoredPaths: Schema.Array(Schema.String),
  buildRetries: Schema.Int,
  haltReason: Schema.NullOr(Schema.String),
  undo: LoopUndoState,
  /** Where the coding agent is with this round's fixes. Missing means none were sent. */
  fixState: Schema.optional(Schema.Literals(["working", "done", "stopped"])),
  /** The model picked for this round's fixes. Missing means the thread's own. */
  fixModel: Schema.optional(ModelSelection),
});
export type LoopRecord = typeof LoopRecord.Type;

export const TesterAutoCountdown = Schema.Struct({
  runId: ShortId,
  loopIndex: Schema.Int,
  ticketIds: Schema.Array(ShortId),
  queuedTicketIds: Schema.Array(ShortId),
  endsAt: Schema.Number,
  destination: TesterFixDestination,
});
export type TesterAutoCountdown = typeof TesterAutoCountdown.Type;

export const TesterTakeoverPrompt = Schema.Struct({
  reason: Schema.Literals([
    "user_requested",
    "sensitive_input",
    "stuck_screen",
    "captcha_or_2fa",
    "agent_approval",
    "model_unavailable",
  ]),
  message: Schema.String,
  owner: Schema.Literals(["agent", "human", "unclaimed"]),
  capturePaused: Schema.Boolean,
});
export type TesterTakeoverPrompt = typeof TesterTakeoverPrompt.Type;

/** What the tester is doing at this moment, for the pointer people follow on the live view. */
export const TesterActivity = Schema.Struct({
  kind: Schema.Literals([
    "looking",
    "thinking",
    "clicking",
    "typing",
    "pressing",
    "scrolling",
    "checking",
    // How the last thing it did turned out, or that it is waiting for the person.
    "passed",
    "bug",
    "unsure",
    "help",
  ]),
  label: Schema.String,
  /** Where the pointer is on the app's own screen, whose size is `size`. */
  point: Schema.NullOr(LogicalPoint),
  size: Schema.NullOr(LogicalSize),
  at: Schema.Number,
});
export type TesterActivity = typeof TesterActivity.Type;

export const TesterRun = Schema.Struct({
  id: ShortId,
  eventSeq: Schema.Int,
  startedAt: Schema.Number,
  finishedAt: Schema.NullOr(Schema.Number),
  phase: TesterSessionPhase,
  outcome: Schema.NullOr(TesterTerminalOutcome),
  phaseDetail: Schema.String,
  setup: TesterSetup,
  capabilities: ResolvedRunCapabilities,
  activeLoop: Schema.Int,
  tabId: Schema.NullOr(Schema.String),
  popupTabIds: Schema.Array(Schema.String),
  activeTabId: Schema.NullOr(Schema.String),
  knownStepTotal: Schema.NullOr(Schema.Int),
  completedStepCount: Schema.Int,
  totalCostUsd: Schema.Number,
  takeover: Schema.NullOr(TesterTakeoverPrompt),
  autoCountdown: Schema.NullOr(TesterAutoCountdown),
  steps: Schema.Array(TesterStep),
  signals: Schema.Array(OracleSignal),
  tickets: Schema.Array(BugTicket),
  loops: Schema.Array(LoopRecord),
  artifactDir: Schema.NullOr(Schema.String),
  remoteCancelStatus: Schema.NullOr(Schema.String),
  /** Answered model requests, and how many of them carried a screenshot. */
  modelCalls: Schema.optional(Schema.Int),
  modelCallsWithImage: Schema.optional(Schema.Int),
  /** Time spent testing, without pauses, fixing or rebuilding. */
  testingMs: Schema.optional(Schema.Number),
  activity: Schema.optional(Schema.NullOr(TesterActivity)),
  /** The checks this run set out to do, in order, with where each one got to. */
  checks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        title: Schema.String,
        result: Schema.Literals([
          "waiting",
          "running",
          "passed",
          "failed",
          "blocked",
          "not-reached",
        ]),
      }),
    ),
  ),
});
export type TesterRun = typeof TesterRun.Type;

/** A tester a project declares in `.omnitrix/testers`. */
export const TesterCustomTester = Schema.Struct({
  id: ShortId,
  name: LabelText,
  command: Schema.String,
  results: Schema.optional(Schema.String),
  /** The person has allowed this exact command. */
  allowed: Schema.Boolean,
});
export type TesterCustomTester = typeof TesterCustomTester.Type;

export const TesterState = Schema.Struct({
  enabled: Schema.Boolean,
  desktopLiveAvailable: Schema.Boolean,
  activeRunId: Schema.NullOr(ShortId),
  runs: Schema.Array(TesterRun),
  profiles: Schema.Array(TesterRunProfile),
  authProfiles: Schema.Array(TesterAuthProfile),
  dismissedFingerprints: Schema.Array(ShortId),
  targets: Schema.Array(TesterTargetDescriptor),
  adapters: Schema.Array(TesterAdapterDescriptor),
  modelChecks: Schema.optional(Schema.Array(TesterModelCheck)),
  customTesters: Schema.optional(Schema.Array(TesterCustomTester)),
  /** Set while the first look for running apps is under way, so none listed isn't none there. */
  looking: Schema.optional(Schema.Boolean),
});
export type TesterState = typeof TesterState.Type;

// ---------------------------------------------------------------------------
// Stream events, evidence payloads & RPC request schemas
// ---------------------------------------------------------------------------

/** What a run is doing this moment, sent without the rest of the state because it changes often. */
export const TesterLiveUpdate = Schema.Struct({
  runId: ShortId,
  phaseDetail: Schema.String,
  activity: Schema.NullOr(TesterActivity),
  /** The app right now, as base64, for runs with no browser tab to show. Never saved. */
  picture: Schema.optionalKey(Schema.String),
});
export type TesterLiveUpdate = typeof TesterLiveUpdate.Type;

export const TesterEvent = Schema.Struct({
  threadId: ThreadId,
  sessionId: ShortId,
  seq: Schema.Int,
  at: Schema.Number,
  kind: Schema.Literals([
    "snapshot",
    "session_state",
    "loop_updated",
    "step_recorded",
    "signal_recorded",
    "tickets_updated",
    "takeover_updated",
    "countdown_updated",
    "state_changed",
    "activity",
  ]),
  /** Left out of `activity` events, which carry `live` instead. */
  state: Schema.optionalKey(TesterState),
  live: Schema.optionalKey(TesterLiveUpdate),
});
export type TesterEvent = typeof TesterEvent.Type;

export const TesterRead = Schema.Struct({
  threadId: ThreadId,
  /** Waits for a new look at what is running instead of answering with what is known. */
  fresh: Schema.optional(Schema.Boolean),
});
export type TesterRead = typeof TesterRead.Type;

export const TesterPreflightInput = Schema.Struct({
  threadId: ThreadId,
  setup: TesterSetup,
});
export type TesterPreflightInput = typeof TesterPreflightInput.Type;

export const TesterSuggestionsInput = Schema.Struct({
  threadId: ThreadId,
});
export type TesterSuggestionsInput = typeof TesterSuggestionsInput.Type;

export const TesterSuggestionsResult = Schema.Struct({
  suggestions: Schema.Array(TesterSuggestion),
  hasWorkspacePlaywright: Schema.Boolean,
  hasTauriApp: Schema.Boolean,
  hasElectronApp: Schema.Boolean,
  touchedFiles: Schema.optional(Schema.Array(Schema.String)),
  touchesInterface: Schema.optional(Schema.Boolean),
  /** Focused checks worked out from the changed files, without a model. */
  suggestedChecks: Schema.optional(Schema.Array(Schema.String)),
  savedTests: Schema.optional(Schema.Array(TesterSavedTest)),
});
export type TesterSuggestionsResult = typeof TesterSuggestionsResult.Type;

export const TesterSubscribeInput = Schema.Struct({
  threadId: ThreadId,
  afterSeq: Schema.optional(Schema.Int),
});
export type TesterSubscribeInput = typeof TesterSubscribeInput.Type;

export const TesterEvidence = Schema.Struct({
  threadId: ThreadId,
  runId: ShortId,
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  frameKind: Schema.optional(Schema.Literals(["before", "after", "a11y"])),
});
export type TesterEvidence = typeof TesterEvidence.Type;

export const TesterEvidenceResult = Schema.Struct({
  runId: ShortId,
  seq: Schema.Int,
  beforeBase64: Schema.NullOr(Schema.String),
  afterBase64: Schema.NullOr(Schema.String),
  a11ySnapshot: Schema.NullOr(Schema.String),
  mime: Schema.Literals(["image/jpeg", "image/webp", "image/png"]),
});
export type TesterEvidenceResult = typeof TesterEvidenceResult.Type;

export const TesterExportResult = Schema.Struct({
  format: TesterExportFormat,
  filePath: Schema.String,
  relativePath: Schema.String,
  content: Schema.String,
  ticketCount: Schema.Int,
});
export type TesterExportResult = typeof TesterExportResult.Type;

/** What the notch and the thread show about a test without opening the panel. */
export const TesterNotice = Schema.Struct({
  threadId: ThreadId,
  kind: Schema.Literals(["ask", "running", "needs-you", "done"]),
  startedByAgent: Schema.Boolean,
  detail: Schema.String,
  /** Set with `ask`: what `answerAgent` answers. */
  requestId: Schema.NullOr(ShortId),
  /** Whether it uses a plan's limits or bills an API account. Null when no model runs. */
  billing: Schema.NullOr(Schema.Literals(["plan", "paid", "unknown"])),
  checksDone: Schema.Int,
  checksTotal: Schema.Int,
  bugs: Schema.Int,
  at: Schema.Number,
});
export type TesterNotice = typeof TesterNotice.Type;

export const TesterNotices = Schema.Struct({ notices: Schema.Array(TesterNotice) });
export type TesterNotices = typeof TesterNotices.Type;

export const TesterCommand = Schema.Struct({
  threadId: ThreadId,
  action: Schema.Union([
    Schema.TaggedStruct("start", {
      id: ShortId,
      setup: TesterSetup,
    }),
    Schema.TaggedStruct("control", {
      runId: ShortId,
      mode: Schema.Literals(["pause", "resume", "stop", "cancel-countdown", "switch-to-review"]),
      hint: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
      /** Resumes with this model for the rest of the run. */
      modelSelection: Schema.optional(ModelSelection),
    }),
    Schema.TaggedStruct("takeover", {
      runId: ShortId,
      mode: Schema.Literals(["take", "handback", "select-tab"]),
      hint: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
      tabId: Schema.optional(Schema.String),
    }),
    Schema.TaggedStruct("review", {
      runId: ShortId,
      ticketIds: Schema.Array(ShortId).check(Schema.isMaxLength(60)),
      mode: Schema.Literals(["dismiss", "reopen", "handoff", "handoff-and-retest", "note"]),
      note: Schema.optional(LongText),
      destination: Schema.optional(TesterFixDestination),
      /** Who fixes the bugs. Null means the thread's own model; missing means the setup's choice. */
      fixModel: Schema.optional(Schema.NullOr(ModelSelection)),
      commandId: Schema.optional(ShortId),
    }),
    Schema.TaggedStruct("undoFix", {
      runId: ShortId,
      loopIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      selectedPaths: Schema.optional(Schema.Array(Schema.String)),
    }),
    Schema.TaggedStruct("exportRegression", {
      runId: ShortId,
      format: TesterExportFormat,
      ticketIds: Schema.Array(ShortId).check(Schema.isMaxLength(60)),
      writeToWorkspace: Schema.Boolean,
    }),
    Schema.TaggedStruct("exportArtifacts", {
      runId: ShortId,
    }),
    Schema.TaggedStruct("profile", {
      name: LabelText,
      setup: Schema.NullOr(TesterSetup),
    }),
    Schema.TaggedStruct("authProfile", {
      mode: Schema.Literals([
        "begin-manual-login",
        "cancel-manual-login",
        "save-session",
        "delete",
      ]),
      name: Schema.optional(LabelText),
      url: Schema.optional(TargetUrl),
      profileId: Schema.optional(ShortId),
      runId: Schema.optional(ShortId),
    }),
    /** Writes a tester into the project and allows the command the person just typed. */
    Schema.TaggedStruct("saveTester", {
      name: LabelText,
      command: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
      results: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    }),
    /** Allows the command a project's tester runs, as the person was shown it. */
    Schema.TaggedStruct("allowTester", {
      command: Schema.String.check(Schema.isMaxLength(1000)),
    }),
    /** Shows the model a small picture and saves whether it can read it. */
    Schema.TaggedStruct("checkModel", { modelSelection: ModelSelection }),
    /** The person's answer to an agent that wants to run a test costing money. */
    Schema.TaggedStruct("answerAgent", { requestId: ShortId, allow: Schema.Boolean }),
    /** Asks the model for checks that suit the current changes. */
    Schema.TaggedStruct("suggestChecks", {
      modelSelection: ModelSelection,
      goal: Schema.String.check(Schema.isMaxLength(1500)),
    }),
  ]),
});
export type TesterCommand = typeof TesterCommand.Type;

export const TesterCommandResult = Schema.Struct({
  state: TesterState,
  exported: Schema.optional(TesterExportResult),
  artifactDir: Schema.optional(Schema.String),
  manualLoginTabId: Schema.optional(Schema.String),
  modelCheck: Schema.optional(TesterModelCheck),
  suggestedChecks: Schema.optional(Schema.Array(Schema.String)),
});
export type TesterCommandResult = typeof TesterCommandResult.Type;

export class TesterError extends Schema.TaggedError<TesterError>()("TesterError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

export function createDefaultTesterSetup(url = "http://localhost:3000"): TesterSetup {
  return {
    surfaceKind: "web",
    provider: "omnitrix-vision",
    runMode: "diff-sweep",
    playwrightMode: "workspace",
    viewport: "desktop",
    url,
    goal: "",
    hint: "",
    successCriteria: "",
    expectedText: "",
    authProfileId: null,
    handoffMode: "review",
    fixDestination: "active-thread",
    maxLoops: 1,
    batchCapPerLoop: 4,
    pauseBetweenLoops: false,
    autoPauseOnRegressions: true,
    promoteFixedToTests: true,
    continueOnError: true,
    deepLocate: false,
    saveFrames: true,
    stepLimit: 25,
    timeoutMs: 600_000,
    maxCostUsd: 2.0,
    allowedOrigins: [],
    observationOnly: false,
    specFilter: "",
    providerOptions: {},
  };
}
