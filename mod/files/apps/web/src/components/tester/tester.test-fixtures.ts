import {
  createDefaultTesterSetup,
  type BugTicket,
  type ModelSelection,
  ProviderInstanceId,
  type ResolvedRunCapabilities,
  type TesterAdapterDescriptor,
  type TesterRun,
  type TesterState,
  type TesterStep,
  type TesterSuggestionsResult,
  type TesterTargetDescriptor,
} from "@t3tools/contracts";

export const TEST_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-test",
};

export function testerFixture(
  id: string,
  extra: Partial<TesterAdapterDescriptor> = {},
): TesterAdapterDescriptor {
  return {
    id,
    kind: "provider",
    version: "1",
    displayName: id,
    description: id,
    available: true,
    unavailableReason: null,
    supportedSurfaces: ["web", "mobile-web", "electron", "tauri"],
    supportsLiveView: true,
    supportsTakeover: true,
    supportsAI: false,
    status: "ready",
    setupAction: null,
    needsModel: false,
    watchMode: "progress",
    goals: ["regression-suite"],
    limits: [],
    ...extra,
  };
}

export const TEST_TESTERS: ReadonlyArray<TesterAdapterDescriptor> = [
  testerFixture("omnitrix-vision", {
    displayName: "AI tester",
    summary: "Uses the app like a person and tells you what broke",
    needsModel: true,
    watchMode: "live",
    goals: ["diff-sweep", "goal", "exploratory"],
    limits: ["steps", "cost"],
  }),
  testerFixture("playwright", {
    displayName: "Playwright",
    summary: "Runs the Playwright specs in this project",
    setupFields: [
      {
        key: "playwrightMode",
        label: "How Playwright runs",
        kind: "choice",
        required: false,
        options: [
          { value: "workspace", label: "Use my config" },
          { value: "watch-live", label: "One at a time" },
        ],
        defaultValue: "workspace",
      },
    ],
  }),
  testerFixture("maestro-ad", {
    displayName: "Maestro",
    summary: "Runs this project's Maestro flows on a phone",
    available: false,
    status: "needs-setup",
    unavailableReason: "No iOS Simulator is running.",
    supportedSurfaces: ["ios", "android"],
  }),
  testerFixture("mcp-tester", {
    displayName: "Your own command",
    summary: "Runs any test command and reads whether it passed",
    available: false,
    status: "needs-setup",
    unavailableReason: "Enter the command to run.",
    watchMode: "results",
    goals: ["regression-suite", "goal"],
    setupFields: [
      {
        key: "mcpCommand",
        label: "Command",
        kind: "command",
        required: true,
        placeholder: "npm test",
      },
    ],
  }),
  testerFixture("stagehand", {
    displayName: "Stagehand",
    summary: "Runs a Stagehand script from this project",
    available: false,
    status: "coming-next",
    unavailableReason: "Running Stagehand scripts isn't built yet.",
  }),
];

export const TEST_TARGET: TesterTargetDescriptor = {
  id: "web:http://localhost:5173",
  kind: "web",
  label: "localhost:5173",
  urlOrRef: "http://localhost:5173",
  source: "thread-port",
  available: true,
  detail: "vite, started in this thread",
};

export const TEST_SUGGESTIONS: TesterSuggestionsResult = {
  suggestions: [],
  hasWorkspacePlaywright: true,
  hasTauriApp: false,
  hasElectronApp: false,
  touchedFiles: ["src/Coupon.tsx"],
  touchesInterface: true,
  suggestedChecks: ["Find the coupon form and use everything in it", "Try an expired coupon"],
  savedTests: [{ provider: "playwright", path: "e2e/checkout.spec.ts", name: "checkout" }],
};

export const READY: ResolvedRunCapabilities = {
  ready: true,
  targetLabel: "http://localhost:5173",
  providerLabel: "AI tester",
  executionMode: "Recent changes",
  setupReason: null,
  setupAction: null,
  mediaMode: "live",
  controls: ["pause", "takeover"],
  evidenceKinds: ["frames"],
  exportFormats: ["playwright", "vision-yaml"],
  supportsVisionOverlay: true,
  supportsKnownStepTotal: false,
};

export function stepFixture(seq: number, extra: Partial<TesterStep> = {}): TesterStep {
  return {
    seq,
    stepId: `step-${seq}`,
    loopIndex: 1,
    attemptId: "a",
    flowId: "check-1-desktop",
    flowTitle: "Apply a coupon",
    at: seq,
    durationMs: 10,
    phase: "act",
    status: "passed",
    hitBy: null,
    title: `Step ${seq}`,
    actionSummary: "",
    rationale: "",
    routeOrScreen: "/checkout",
    logicalSize: { width: 1280, height: 800 },
    logicalPoint: null,
    searchAreaRect: null,
    targetRect: null,
    semanticLocator: null,
    hasBeforeFrame: false,
    hasAfterFrame: false,
    hasA11ySnapshot: false,
    capturePausedReason: null,
    tokenCostUsd: 0,
    oracleSignalIds: [],
    ...extra,
  };
}

export function bugFixture(id: string, extra: Partial<BugTicket> = {}): BugTicket {
  return {
    id,
    fingerprint: id,
    title: id,
    summary: "",
    category: "app_defect",
    severity: "high",
    confidence: "confirmed",
    status: "new",
    verificationOutcome: "pending",
    unverifiedReason: null,
    firstSeenLoop: 1,
    lastSeenLoop: 1,
    consecutiveOpenLoops: 1,
    reproSteps: ["Open checkout", "Click Apply"],
    expected: "The total changes",
    actual: "The total stays the same",
    surfaceKind: "web",
    routeOrScreen: "/checkout",
    evidenceAt: null,
    screenshotStepSeq: null,
    stackTrace: null,
    stackFrames: [],
    failedRequests: [],
    consoleErrors: [],
    locatorContext: null,
    verificationRecipe: null,
    userNote: null,
    queuedForNextLoop: false,
    sentInLoop: null,
    ...extra,
  };
}

export function runFixture(extra: Partial<TesterRun> = {}): TesterRun {
  return {
    id: "run-1",
    eventSeq: 1,
    startedAt: Date.now() - 112_000,
    finishedAt: Date.now(),
    phase: "completed",
    outcome: "passed",
    phaseDetail: "",
    setup: {
      ...createDefaultTesterSetup("http://localhost:5173/"),
      checks: ["Apply a coupon", "Empty the cart"],
      testerModel: TEST_MODEL,
    },
    capabilities: READY,
    activeLoop: 1,
    tabId: null,
    popupTabIds: [],
    activeTabId: null,
    knownStepTotal: null,
    completedStepCount: 2,
    totalCostUsd: 0,
    takeover: null,
    autoCountdown: null,
    steps: [
      stepFixture(1, { title: "Opened checkout" }),
      stepFixture(2, { title: "Clicked Apply" }),
    ],
    signals: [],
    tickets: [],
    loops: [
      {
        loopIndex: 1,
        startedAt: 0,
        finishedAt: 1,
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
          summary: "",
          affectedPaths: [],
          conflicts: [],
          appliedAt: null,
        },
      },
    ],
    artifactDir: null,
    remoteCancelStatus: null,
    testingMs: 112_000,
    checks: [
      { id: "check-1-desktop", title: "Apply a coupon", result: "passed" },
      { id: "check-2-desktop", title: "Empty the cart", result: "passed" },
    ],
    ...extra,
  };
}

export function stateFixture(extra: Partial<TesterState> = {}): TesterState {
  return {
    enabled: true,
    desktopLiveAvailable: true,
    activeRunId: null,
    runs: [],
    profiles: [],
    authProfiles: [],
    dismissedFingerprints: [],
    targets: [TEST_TARGET],
    adapters: [...TEST_TESTERS],
    modelChecks: [],
    ...extra,
  };
}
