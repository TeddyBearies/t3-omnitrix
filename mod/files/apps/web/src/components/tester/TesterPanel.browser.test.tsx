import "~/index.css";

import {
  createDefaultTesterSetup,
  EnvironmentId,
  ThreadId,
  type TesterRun,
  type TesterState,
} from "@t3tools/contracts";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { useRightPanelStore } from "~/rightPanelStore";
import { render } from "../../../test/render";
import TesterPanel from "./TesterPanel";

const dispatchSpy = vi.hoisted(() => vi.fn(async () => null));
let cachedSession: ReturnType<typeof buildMockSession> | null = null;
function getMockSession() {
  return (cachedSession ??= buildMockSession());
}

function buildMockSession() {
  const setup = createDefaultTesterSetup("http://localhost:3000");
  const sampleRun: TesterRun = {
    id: "run-ui-1",
    eventSeq: 4,
    startedAt: Date.now() - 12_000,
    finishedAt: Date.now(),
    phase: "completed",
    outcome: "findings",
    phaseDetail: "1 finding ready for review.",
    setup,
    capabilities: {
      ready: true,
      targetLabel: "http://localhost:3000",
      providerLabel: "Vision AI",
      executionMode: "Diff-guided sweep",
      setupReason: null,
      setupAction: null,
      mediaMode: "live",
      controls: ["pause", "takeover"],
      evidenceKinds: ["frames", "a11y", "console", "network"],
      exportFormats: ["playwright", "vision-yaml"],
      supportsVisionOverlay: true,
      supportsKnownStepTotal: false,
    },
    activeLoop: 1,
    tabId: null,
    popupTabIds: [],
    activeTabId: null,
    knownStepTotal: null,
    completedStepCount: 1,
    totalCostUsd: 0.004,
    takeover: null,
    autoCountdown: null,
    steps: [
      {
        seq: 1,
        stepId: "step_1",
        loopIndex: 1,
        attemptId: "loop-1",
        flowId: "flow-1",
        flowTitle: "Checkout",
        at: Date.now() - 5_000,
        durationMs: 320,
        phase: "act",
        status: "failed",
        hitBy: "semantic",
        title: 'Click "Apply Coupon"',
        actionSummary: "Clicked Apply Coupon -> HTTP 500",
        rationale: "Testing coupon flow",
        routeOrScreen: "/checkout",
        logicalSize: { width: 1280, height: 800 },
        logicalPoint: { x: 240, y: 180 },
        searchAreaRect: null,
        targetRect: { left: 190, top: 160, width: 100, height: 40 },
        semanticLocator: { testId: "apply-coupon", playwrightLocator: "getByTestId('apply-coupon')" },
        hasBeforeFrame: false,
        hasAfterFrame: false,
        hasA11ySnapshot: true,
        capturePausedReason: null,
        tokenCostUsd: 0.004,
        oracleSignalIds: ["sig_1"],
      },
    ],
    signals: [
      {
        id: "sig_1",
        kind: "http_error",
        severity: "blocker",
        at: Date.now() - 4_800,
        stepSeq: 1,
        navigationId: 1,
        message: "POST /api/coupon returned HTTP 500",
        detail: "POST /api/coupon (500)\nCoupon engine crashed",
        routeOrScreen: "/checkout",
        causalKey: "http:POST:/api/coupon:500",
        stackFrames: [],
        request: { method: "POST", url: "/api/coupon", status: 500, bodySnippet: "Coupon engine crashed" },
      },
    ],
    tickets: [
      {
        id: "tkt_coupon",
        fingerprint: "fp_coupon",
        title: "Coupon apply throws HTTP 500",
        summary: "POST /api/coupon returned 500",
        category: "app_defect",
        severity: "blocker",
        confidence: "confirmed",
        status: "new",
        verificationOutcome: "reproduced",
        unverifiedReason: null,
        firstSeenLoop: 1,
        lastSeenLoop: 1,
        consecutiveOpenLoops: 1,
        reproSteps: ['Click "Apply Coupon"'],
        expected: "Discount applied",
        actual: "HTTP 500",
        surfaceKind: "web",
        routeOrScreen: "/checkout",
        evidenceAt: { runId: "run-ui-1", stepSeq: 1, stepId: "step_1" },
        screenshotStepSeq: null,
        stackTrace: null,
        stackFrames: [],
        failedRequests: [{ method: "POST", url: "/api/coupon", status: 500, bodySnippet: "Coupon engine crashed" }],
        consoleErrors: [],
        locatorContext: { testId: "apply-coupon", playwrightLocator: "getByTestId('apply-coupon')" },
        verificationRecipe: null,
        userNote: null,
        queuedForNextLoop: false,
        sentInLoop: null,
      },
    ],
    loops: [
      {
        loopIndex: 1,
        startedAt: Date.now() - 12_000,
        finishedAt: Date.now(),
        fixedCount: 0,
        openCount: 1,
        newCount: 1,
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
          summary: "No fix yet",
          affectedPaths: [],
          conflicts: [],
          appliedAt: null,
        },
      },
    ],
    artifactDir: null,
    remoteCancelStatus: null,
  };

  const state: TesterState = {
    enabled: true,
    desktopLiveAvailable: true,
    activeRunId: null,
    runs: [sampleRun],
    profiles: [],
    authProfiles: [],
    dismissedFingerprints: [],
    targets: [
      {
        id: "web:http://localhost:3000",
        kind: "web",
        label: "Vite :3000 (http://localhost:3000)",
        urlOrRef: "http://localhost:3000",
        source: "thread-port",
        available: true,
        detail: "Running in this thread",
      },
    ],
    adapters: [],
  };

  return {
    state,
    activeRun: sampleRun,
    capabilities: sampleRun.capabilities,
    suggestions: {
      suggestions: [
        {
          id: "diff-1",
          title: "Sweep changed flows (Desktop + Mobile)",
          goal: "Test checkout coupon flow",
          hint: "",
          successCriteria: "No 500 errors",
          runMode: "diff-sweep" as const,
          viewport: "both" as const,
          source: "diff" as const,
          touchedFiles: ["src/checkout.tsx"],
        },
      ],
      hasWorkspacePlaywright: true,
      hasTauriApp: false,
      hasElectronApp: false,
    },
    loading: false,
    busy: false,
    error: null,
    clearError: vi.fn(),
    refresh: vi.fn(),
    dispatchCommand: dispatchSpy,
    loadStepEvidence: vi.fn(async () => ({
      runId: "run-ui-1",
      seq: 1,
      beforeBase64: null,
      afterBase64: null,
      a11ySnapshot: '- button "Apply Coupon" [ref=e1]',
      mime: "image/jpeg" as const,
    })),
    evidenceCache: {
      "run-ui-1:1": {
        runId: "run-ui-1",
        seq: 1,
        beforeBase64: null,
        afterBase64: null,
        a11ySnapshot: '- button "Apply Coupon" [ref=e1]',
        mime: "image/jpeg" as const,
      },
    },
  };
}

vi.mock("~/state/testerAtoms", () => ({
  useTesterSession: () => getMockSession(),
}));

vi.mock("~/components/preview/useDiscoveredLocalServers", () => ({
  useDiscoveredLocalServers: () => [],
}));

describe("TesterPanel interactive browser UI", () => {
  it("renders TesterPanel, toggles Focus via setMaximized, opens handoff preview modal, and opens Diagnostics drawer", async () => {
    const threadRef = scopeThreadRef(EnvironmentId.make("env-1"), ThreadId.make("thread-1"));
    useRightPanelStore.getState().open(threadRef, "tester");
    const screen = await render(
      <div style={{ width: 960, height: 700, display: "flex" }}>
        <TesterPanel threadRef={threadRef} visible={true} />
      </div>,
    );

    // Confirm Launch Bar & Diff Suggestion chip rendered
    await expect.element(screen.getByText("Sweep changed flows (Desktop + Mobile)")).toBeVisible();

    // Clicking Focus calls setMaximized cleanly without runtime error
    const focusBtn = screen.getByRole("button", { name: "Full-Stage Focus" });
    await userEvent.click(focusBtn);
    expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(threadRef)]?.maximized).toBe(true);
    const exitFocusBtn = screen.getByRole("button", { name: "Exit Focus mode" });
    await userEvent.click(exitFocusBtn);
    expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(threadRef)]?.maximized).toBeUndefined();

    // Tickets tab shows the confirmed blocker defect & Handoff Preview modal works
    const ticketsTab = screen.getByRole("tab", { name: /Tickets/i });
    await userEvent.click(ticketsTab);
    await expect.element(screen.getByText("Coupon apply throws HTTP 500")).toBeVisible();

    // Open Figma-style Handoff Preview Modal, switch destination, & confirm dispatch
    const fixSelectedBtn = screen.getByRole("button", { name: /Fix Selected \(1\)/i });
    await userEvent.click(fixSelectedBtn);
    await expect.element(screen.getByRole("dialog", { name: "Review bug handoff" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dedicated fix sub-thread" }));
    await userEvent.click(screen.getByRole("button", { name: /Confirm & Send/i }));
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        _tag: "review",
        runId: "run-ui-1",
        mode: "handoff",
        destination: "fix-subthread",
        ticketIds: ["tkt_coupon"],
      }),
    );

    // Open Diagnostics drawer and confirm Network 500 signal & DOM/A11y Tree tab are visible
    await userEvent.click(screen.getByRole("button", { name: /Diagnostics/i }));
    await userEvent.click(screen.getByRole("tab", { name: "Network (1)" }));
    await expect.element(screen.getByText(/POST \/api\/coupon returned HTTP 500/)).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "DOM / A11y Tree" }));
    await expect.element(screen.getByText(/button "Apply Coupon" \[ref=e1\]/)).toBeVisible();
  });
});
