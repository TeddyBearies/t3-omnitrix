import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultTesterSetup } from "@t3tools/contracts";
import { evaluateCircuitBreakers } from "./LoopController.ts";
import {
  maestroExporterAdapter,
  playwrightExporterAdapter,
  visionYamlExporterAdapter,
} from "./RegressionExporter.ts";
import {
  AhoCorasickMasker,
  maskAccessibilityTree,
  normalizeForFingerprint,
  redactText,
} from "./secretMask.ts";
import {
  buildFailureDigest,
  reconcileTicketsAfterLoop,
  selectAutoHandoffBatch,
  upsertFindingIntoTickets,
} from "./TicketSynthesizer.ts";
import { executeSafeUndoFix, threeWayInverseMerge } from "./UndoEngine.ts";
import {
  computeFrameSampleSignature,
  computeVisualDelta,
  prepareImageGeometry,
  projectBboxToLogical,
} from "./vision/imagePreprocess.ts";
import { parseJsonWithSemanticRetry, resolveElementWaterfall } from "./vision/locateProtocol.ts";
import {
  expandSearchArea,
  mergeSearchAreaResults,
  projectFineBoxFromSection,
} from "./vision/sectionLocate.ts";
import { TaskCache } from "./vision/taskCache.ts";
import type { AtomicObservation, TargetSurface } from "./types.ts";

describe("secretMask (Aho-Corasick + maskTree)", () => {
  it("redacts multiple known secrets in linear time alongside unknown tokens & queries", () => {
    const masker = new AhoCorasickMasker(["SUPER_SECRET_VALUE_99", "my-db-password-42"]);
    const raw =
      "Calling https://localhost:3000/api?token=abc with Bearer xyz123456 SUPER_SECRET_VALUE_99 and my-db-password-42 for alice@example.com";
    const masked = redactText(raw, { masker });
    expect(masked).not.toContain("SUPER_SECRET_VALUE_99");
    expect(masked).not.toContain("my-db-password-42");
    expect(masked).not.toContain("token=abc");
    expect(masked).not.toContain("xyz123456");
    expect(masked).not.toContain("alice@example.com");
    expect(masked).toContain("[REDACTED_SECRET]");
  });

  it("preserves [ref=eN] handles in ARIA snapshots while masking sensitive values", () => {
    const masker = new AhoCorasickMasker(["TopSecretApiKey123"]);
    const tree = [
      '- button "Apply Coupon" [ref=e12]',
      '- textbox "Password" [ref=e13]: "hunter2"',
      '- text "Key: TopSecretApiKey123" [ref=e14]',
    ].join("\n");
    const masked = maskAccessibilityTree(tree, masker);
    expect(masked).toContain("[ref=e12]");
    expect(masked).toContain("[ref=e13]");
    expect(masked).toContain("[ref=e14]");
    expect(masked).not.toContain("hunter2");
    expect(masked).not.toContain("TopSecretApiKey123");
  });

  it("normalizes volatile UUIDs, hex hashes, and timestamps for cross-loop fingerprints", () => {
    const a = normalizeForFingerprint(
      "Error 500 on /orders/123e4567-e89b-12d3-a456-426614174000 at 2026-12-20T05:00:00Z",
    );
    const b = normalizeForFingerprint(
      "Error 500 on /orders/987e6543-e21b-34d5-b678-999999999999 at 2026-12-21T09:15:30Z",
    );
    expect(a).toBe(b);
  });
});

describe("Vision core (imagePreprocess, sectionLocate, TaskCache, 4-tier waterfall)", () => {
  it("pads to model block size and clips projected bounding boxes safely to logical bounds", () => {
    const geom = prepareImageGeometry(
      { width: 1280, height: 800 },
      { width: 1280, height: 800 },
      28,
    );
    expect(geom.preparedSize.width % 28).toBe(0);
    expect(geom.preparedSize.height % 28).toBe(0);

    const rect = projectBboxToLogical([500, 500, 1200, 1200], geom, "normalized-1000");
    expect(rect.left).toBeGreaterThan(600);
    expect(rect.left + rect.width).toBeLessThanOrEqual(1280);
    expect(rect.top + rect.height).toBeLessThanOrEqual(800);
  });

  it("merges, expands, and back-projects 2-stage sectionLocate regions accurately", () => {
    const primary = { left: 400, top: 300, width: 80, height: 32 };
    const ref = { left: 320, top: 280, width: 60, height: 24 };
    const merged = mergeSearchAreaResults(primary, [ref]);
    expect(merged.left).toBe(320);
    expect(merged.top).toBe(280);

    const expanded = expandSearchArea(merged, { width: 1280, height: 800 });
    expect(expanded.width).toBeGreaterThanOrEqual(240);
    const fine = projectFineBoxFromSection(
      { left: 40, top: 30, width: 60, height: 28 },
      { searchArea: expanded, scale: 1 },
      { width: 1280, height: 800 },
    );
    expect(fine.left).toBe(expanded.left + 40);
    expect(fine.top).toBe(expanded.top + 30);
  });

  it("detects <2% visual delta on identical frames and high delta on distinct frames", () => {
    const frameA = Buffer.alloc(1024, 42).toString("base64");
    const frameB = Buffer.alloc(1024, 42).toString("base64");
    const frameC = Buffer.alloc(1024, 210).toString("base64");
    const sigA = computeFrameSampleSignature(frameA);
    const sigB = computeFrameSampleSignature(frameB);
    const sigC = computeFrameSampleSignature(frameC);
    expect(computeVisualDelta(sigA, sigB)).toBe(0);
    expect(computeVisualDelta(sigA, sigC)).toBeGreaterThan(0.9);
  });

  it("preserves distinct consumedCacheIndices for repeated prompts and replaces stale indices in place", () => {
    const cache = new TaskCache();
    cache.saveLocate("/wizard", "Click Next", { testId: "step-1-next" });
    cache.saveLocate("/wizard", "Click Next", { testId: "step-2-next" });
    cache.resetSessionConsumption();

    const first = cache.matchLocate("/wizard", "Click Next");
    const second = cache.matchLocate("/wizard", "Click Next");
    expect(first?.entry.feature.testId).toBe("step-1-next");
    expect(second?.entry.feature.testId).toBe("step-2-next");

    // Mark second stale and re-save: must overwrite index 1 in place (length stays 2)
    cache.markStale("locate", "/wizard", "Click Next", second!.index);
    const replacedIdx = cache.saveLocate("/wizard", "Click Next", { testId: "step-2-next-v2" });
    expect(replacedIdx).toBe(1);
    expect(cache.getAllEntries()).toHaveLength(2);
    const secondEntry = cache.getAllEntries()[1];
    expect(secondEntry?.type === "locate" ? secondEntry.feature.testId : null).toBe(
      "step-2-next-v2",
    );
  });

  it("executes 4-tier waterfall (Plan -> Semantic -> Cache -> AI) with JSON semantic retry", async () => {
    const cache = new TaskCache();
    const obs: AtomicObservation = {
      observationId: "obs_1",
      targetId: "web:1",
      generation: 1,
      screenshotBase64: null,
      mime: "image/jpeg",
      shotSize: { width: 1280, height: 800 },
      logicalSize: { width: 1280, height: 800 },
      devicePixelRatio: 1,
      zoom: 1,
      orientation: "landscape",
      urlOrScreen: "http://localhost:3000/checkout",
      title: "Checkout",
      sensitiveVisible: false,
      capturePausedReason: null,
      capturedAt: Date.now(),
    };
    const fakeSurface: TargetSurface = {
      id: "web:1",
      kind: "web",
      tabId: "tab-1",
      capabilities: {
        supportsLiveStream: true,
        supportsTakeover: true,
        supportsVisionOverlay: true,
        supportsSemanticLocators: true,
        supportsMultiTab: true,
        supportsAuthProfiles: true,
        supportsA11yTree: true,
      },
      getGeneration: () => 1,
      observe: async () => obs,
      resolveSemanticLocatorAt: async () => ({
        testId: "apply-btn",
        playwrightLocator: "getByTestId('apply-btn')",
      }),
      resolveRectForCachedFeature: async (f) =>
        f.testId === "cached-btn" ? { left: 100, top: 100, width: 80, height: 32 } : null,
      click: async () => {},
      type: async () => {},
      keyPress: async () => {},
      scroll: async () => {},
      resetSessionState: async () => {},
      close: async () => {},
    };

    // Tier 1: Plan hit
    const planHit = await resolveElementWaterfall(
      {
        prompt: "Apply",
        route: "/checkout",
        observation: obs,
        deepLocate: false,
        planRect: { left: 10, top: 20, width: 100, height: 40 },
      },
      {
        surface: fakeSurface,
        cache,
        askModel: async () => ({ text: "", estimatedCostUsd: 0, usedVision: false }),
      },
    );
    expect(planHit.hitBy).toBe("plan");

    // Tier 2: Semantic hit
    const semHit = await resolveElementWaterfall(
      {
        prompt: "Apply Coupon",
        route: "/checkout",
        observation: obs,
        deepLocate: false,
        domControls: [
          {
            index: 0,
            role: "button",
            label: "Apply Coupon",
            testId: "apply-btn",
            rect: { left: 20, top: 30, width: 90, height: 34 },
          },
        ],
      },
      {
        surface: fakeSurface,
        cache,
        askModel: async () => ({ text: "", estimatedCostUsd: 0, usedVision: false }),
      },
    );
    expect(semHit.hitBy).toBe("semantic");

    // Tier 3: Cache hit
    cache.saveLocate("/checkout", "Pay Now", { testId: "cached-btn" });
    cache.resetSessionConsumption();
    const cacheHit = await resolveElementWaterfall(
      { prompt: "Pay Now", route: "/checkout", observation: obs, deepLocate: false },
      {
        surface: fakeSurface,
        cache,
        askModel: async () => ({ text: "", estimatedCostUsd: 0, usedVision: false }),
      },
    );
    expect(cacheHit.hitBy).toBe("cache");

    // Semantic retry test
    let calls = 0;
    const retried = await parseJsonWithSemanticRetry(
      { systemPrompt: "sys", userPrompt: "usr" },
      async () => {
        calls += 1;
        return {
          text: calls === 1 ? "not valid json" : '{"ok":true}',
          estimatedCostUsd: 0.001,
          usedVision: false,
        };
      },
      (p) =>
        p && typeof p === "object" && (p as { ok?: unknown }).ok === true ? { ok: true } : null,
    );
    expect(calls).toBe(2);
    expect(retried.data.ok).toBe(true);
  });
});

describe("TicketSynthesizer & LoopController circuit breakers", () => {
  it("keeps unrelated simultaneous failures separate, respects strict verification, and enforces batch cap", () => {
    let tickets = upsertFindingIntoTickets(
      [],
      {
        causalKey: "http:POST:/api/coupon:500",
        title: "Coupon apply returns 500",
        summary: "POST /api/coupon returned 500",
        category: "app_defect",
        severity: "blocker",
        confidence: "confirmed",
        expected: "Discount applied",
        actual: "HTTP 500",
        routeOrScreen: "/checkout",
        reproSteps: ["Click Apply"],
      },
      { runId: "run-1", loopIndex: 1, surfaceKind: "web", dismissedFingerprints: new Set() },
    );

    tickets = upsertFindingIntoTickets(
      tickets,
      {
        causalKey: "overflow:/checkout:mobile",
        title: "Mobile horizontal overflow",
        summary: "430px content in 390px viewport",
        category: "app_defect",
        severity: "high",
        confidence: "confirmed",
        expected: "Fits 390px",
        actual: "Overflows by 40px",
        routeOrScreen: "/checkout",
        reproSteps: ["Resize to 390px"],
      },
      { runId: "run-1", loopIndex: 1, surfaceKind: "mobile-web", dismissedFingerprints: new Set() },
    );

    tickets = upsertFindingIntoTickets(
      tickets,
      {
        causalKey: "setup:ECONNREFUSED",
        title: "Server unreachable",
        summary: "ECONNREFUSED",
        category: "setup_flake",
        severity: "blocker",
        confidence: "suspected",
        expected: "Server reachable",
        actual: "ECONNREFUSED",
        routeOrScreen: "/",
        reproSteps: [],
      },
      { runId: "run-1", loopIndex: 1, surfaceKind: "web", dismissedFingerprints: new Set() },
    );

    expect(tickets).toHaveLength(3);

    // Auto batch cap = 1: selects top blocker app_defect, queues high app_defect, ignores setup_flake!
    const batch = selectAutoHandoffBatch(tickets, "auto-confirmed", 1);
    expect(batch.selectedIds).toHaveLength(1);
    expect(batch.queuedIds).toHaveLength(1);
    expect(batch.updatedTickets.find((t) => t.category === "setup_flake")?.queuedForNextLoop).toBe(
      false,
    );

    // Blocked Loop 2 re-test MUST NOT mark tickets fixed (leaves them open + unverified)
    const blockedRec = reconcileTicketsAfterLoop({
      priorTickets: tickets,
      currentLoopFindings: new Set(),
      loopIndex: 2,
      checksExecuted: false,
      blockedOrIncompleteReason: "Dev server timed out",
    });
    expect(blockedRec.fixedCount).toBe(0);
    expect(blockedRec.unverifiedCount).toBeGreaterThan(0);

    // Clean Loop 2 re-test where coupon bug did NOT reproduce -> marks coupon fixed!
    const overflowFp = tickets.find((t) => t.title.includes("overflow"))!.fingerprint;
    const cleanRec = reconcileTicketsAfterLoop({
      priorTickets: tickets,
      currentLoopFindings: new Set([overflowFp]),
      loopIndex: 2,
      checksExecuted: true,
      blockedOrIncompleteReason: null,
    });
    expect(cleanRec.tickets.find((t) => t.title.includes("Coupon"))?.status).toBe("fixed");
    expect(cleanRec.tickets.find((t) => t.title.includes("overflow"))?.status).toBe("open");

    // Loop Memory digest includes fixed tickets and prior touched files
    const digest = buildFailureDigest({
      runId: "run-1",
      loopIndex: 2,
      targetUrl: "http://localhost:3000",
      providerLabel: "Vision AI",
      selectedTickets: cleanRec.tickets.filter((t) => t.status === "open"),
      fixedTickets: cleanRec.tickets.filter((t) => t.status === "fixed"),
      regressedTickets: [],
      priorAuthoredPaths: ["src/checkout.tsx"],
    });
    expect(digest).toContain("Loop Memory");
    expect(digest).toContain("Coupon apply returns 500");
    expect(digest).toContain("src/checkout.tsx");
  });

  it("halts on stagnation, A<->B oscillation, and regression spikes", () => {
    const setup = { ...createDefaultTesterSetup(), maxLoops: 5, autoPauseOnRegressions: true };
    const mkTicket = (
      fp: string,
      status: "open" | "regressed",
      consecutiveOpenLoops: number,
      lastSeenLoop: number,
    ) => ({
      id: "t_" + fp,
      fingerprint: fp,
      title: fp,
      summary: fp,
      category: "app_defect" as const,
      severity: "high" as const,
      confidence: "confirmed" as const,
      status,
      verificationOutcome: "reproduced" as const,
      unverifiedReason: null,
      firstSeenLoop: 1,
      lastSeenLoop,
      consecutiveOpenLoops,
      reproSteps: [],
      expected: "",
      actual: "",
      surfaceKind: "web" as const,
      routeOrScreen: "/",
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
    });

    // Stagnation
    const stag = evaluateCircuitBreakers({
      loopIndex: 3,
      setup,
      tickets: [mkTicket("fp_a", "open", 3, 3)],
      loops: [],
      historyByLoop: [],
    });
    expect(stag.shouldHalt).toBe(true);
    expect(stag.kind).toBe("stagnation");

    // Oscillation
    const osc = evaluateCircuitBreakers({
      loopIndex: 3,
      setup,
      tickets: [mkTicket("fp_a", "regressed", 1, 3)],
      loops: [],
      historyByLoop: [
        { fixedFingerprints: new Set(["fp_a"]), regressedFingerprints: new Set(["fp_b"]) },
        { fixedFingerprints: new Set(["fp_b"]), regressedFingerprints: new Set(["fp_a"]) },
      ],
    });
    expect(osc.shouldHalt).toBe(true);
    expect(osc.kind).toBe("oscillation");

    // Regression spike (>=2)
    const spike = evaluateCircuitBreakers({
      loopIndex: 2,
      setup,
      tickets: [mkTicket("fp_1", "regressed", 1, 2), mkTicket("fp_2", "regressed", 1, 2)],
      loops: [],
      historyByLoop: [],
    });
    expect(spike.shouldHalt).toBe(true);
    expect(spike.kind).toBe("regression_spike");
  });
});

describe("UndoEngine (isolated checkpoint + shared-worktree 3-way inverse merge)", () => {
  it("preserves unrelated user edits via 3-way inverse merge and flags overlapping hunks for review", () => {
    const preFix =
      ["line 1", "const buggy = true;", "line 3", "line 4", "const userArea = 1;"].join("\n") +
      "\n";
    const postFix =
      ["line 1", "const buggy = false;", "line 3", "line 4", "const userArea = 1;"].join("\n") +
      "\n";
    const laterUserEdit =
      ["line 1", "const buggy = false;", "line 3", "line 4", "const userArea = 999;"].join("\n") +
      "\n";

    // Non-overlapping edit -> clean inverse preserving userArea = 999!
    const cleanMerge = threeWayInverseMerge(postFix, laterUserEdit, preFix);
    expect(cleanMerge.clean).toBe(true);
    expect(cleanMerge.merged).toContain("const buggy = true;");
    expect(cleanMerge.merged).toContain("const userArea = 999;");

    // Overlapping edit on line 2 -> conflict!
    const overlapEdit =
      ["line 1", "const buggy = 'custom';", "line 3", "line 4", "const userArea = 1;"].join("\n") +
      "\n";
    const conflictMerge = threeWayInverseMerge(postFix, overlapEdit, preFix);
    expect(conflictMerge.clean).toBe(false);
    expect(conflictMerge.conflictDiff).toContain("const buggy");
  });

  it("applies safe shared-worktree undo, preserves later edits, and guards repeat-click", async () => {
    const dir = mkdtempSync(join(tmpdir(), "omnitrix-undo-"));
    try {
      const file = join(dir, "app.ts");
      const createdFile = join(dir, "helper.ts");
      const pre = "const a = 1;\nconst b = 2;\nconst c = 3;\n";
      const post = "const a = 100;\nconst b = 2;\nconst c = 3;\n";
      const current = "const a = 100;\nconst b = 2;\nconst c = 300;\n";
      writeFileSync(file, current, "utf8");
      writeFileSync(createdFile, "export const helper = true;\n", "utf8");

      const first = await executeSafeUndoFix({
        cwd: dir,
        delta: {
          loopIndex: 1,
          isIsolatedWorktree: false,
          preFixCheckpointRef: null,
          postFixCheckpointRef: null,
          preFixFiles: [
            { path: "app.ts", existed: true, content: pre },
            { path: "helper.ts", existed: false, content: null },
          ],
          postFixFiles: [
            { path: "app.ts", existed: true, content: post },
            { path: "helper.ts", existed: true, content: "export const helper = true;\n" },
          ],
          appliedUndoAt: null,
        },
        restoreCheckpoint: async () => false,
      });

      expect(first.undoState.status).toBe("applied");
      expect(readFileSync(file, "utf8")).toBe("const a = 1;\nconst b = 2;\nconst c = 300;\n");
      expect(existsSync(createdFile)).toBe(false);

      // Repeat click must be idempotent and never double-apply
      const repeat = await executeSafeUndoFix({
        cwd: dir,
        delta: first.updatedDelta,
        restoreCheckpoint: async () => false,
      });
      expect(repeat.undoState.status).toBe("applied");
      expect(repeat.undoState.summary).toContain("already undone");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("RegressionExporter (Playwright, Vision YAML, Maestro)", () => {
  it("exports verified tickets into Playwright, Vision YAML, and Maestro formats", () => {
    const setup = createDefaultTesterSetup("http://localhost:4173");
    const tickets = upsertFindingIntoTickets(
      [],
      {
        causalKey: "http:POST:/api/coupon:500",
        title: "Apply coupon succeeds",
        summary: "Coupon fixed",
        category: "app_defect",
        severity: "blocker",
        confidence: "confirmed",
        expected: 'Visible text "20% off"',
        actual: "HTTP 500",
        routeOrScreen: "/checkout",
        reproSteps: ["Click Apply Coupon"],
        verificationRecipe: {
          routeOrScreen: "/checkout",
          viewportPreset: "mobile-web",
          steps: [
            {
              intent: "Click Apply Coupon",
              action: "click",
              semanticLocator: {
                playwrightLocator: "getByRole('button', { name: 'Apply Coupon' })",
              },
            },
          ],
          expectedAssertion: 'Visible text "20% off"',
          expectedAbsentSignals: ["http:POST:/api/coupon:500"],
        },
      },
      { runId: "r1", loopIndex: 1, surfaceKind: "mobile-web", dismissedFingerprints: new Set() },
    );

    const pw = playwrightExporterAdapter.exportTickets(tickets, setup);
    expect(pw.content).toContain("getByRole('button', { name: 'Apply Coupon' })");
    expect(pw.content).toContain("setViewportSize({ width: 390, height: 844 })");
    expect(pw.content).toContain("20% off");

    const yaml = visionYamlExporterAdapter.exportTickets(tickets, setup);
    expect(yaml.content).toContain("version: 2");
    expect(yaml.content).toContain("/checkout");

    const maestro = maestroExporterAdapter.exportTickets(tickets, setup);
    expect(maestro.content).toContain("- tapOn:");
    expect(maestro.content).toContain("- assertVisible:");
  });
});
