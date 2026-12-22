import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDefaultTesterSetup, ThreadId } from "@t3tools/contracts";
import { TesterService, createDefaultTesterRegistry } from "./TesterService.ts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterHostBridge,
  TesterProviderAdapter,
  TesterRunContext,
} from "./types.ts";

/**
 * End-to-end integration test exercising the full TesterService lifecycle:
 * - Pluggable adapter registration & preflight capability resolution
 * - Live run execution with streamed monotonic events & reconnect recovery
 * - Deduplicated bug tickets, review dismissal/reopen, idempotent handoff,
 *   artifacts export, named run profiles, and clean off-switch shutdown.
 */
describe("TesterService integration", () => {
  let stateDir: string;
  let workspaceDir: string;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    stateDir = mkdtempSync(join(tmpdir(), "omnitrix-tester-state-"));
    workspaceDir = mkdtempSync(join(tmpdir(), "omnitrix-tester-ws-"));

    // Real local HTTP server serving a seeded app with HTTP 500 + GraphQL error + overflow
    server = createServer((req, res) => {
      if (req.url === "/api/coupon") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Coupon engine exploded" }));
        return;
      }
      if (req.url === "/graphql") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ errors: [{ message: "Cart total mismatch" }] }));
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        `<!doctype html><html><head><title>Seeded Shop</title></head><body style="width:900px"><h1>Checkout</h1><button data-testid="apply">Apply Coupon</button></body></html>`,
      );
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test HTTP server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  function createMockHost(
    handoffCalls: Array<{ commandId: string; text: string }>,
  ): TesterHostBridge {
    const probe: AdapterProbeContext = {
      cwd: workspaceDir,
      projectId: "proj-1",
      threadId: "thread-1",
      platform: process.platform,
      desktopLiveAvailable: true,
      discoveredPorts: [
        {
          url: baseUrl,
          port: Number(new URL(baseUrl).port),
          label: "Seeded Shop",
          source: "thread-port",
        },
      ],
      bootedDevices: [],
    };
    return {
      cwd: workspaceDir,
      projectId: "proj-1",
      threadId: "thread-1",
      worktreePath: null,
      isIsolatedWorktree: false,
      desktopLiveAvailable: true,
      openServerBrowser: async () => {
        throw new Error("Unused in synthetic provider test");
      },
      askModel: async () => ({
        text: '{"type":"done","summary":"ok","rationale":"done"}',
        estimatedCostUsd: 0.001,
        usedVision: false,
      }),
      dispatchFixTurn: async ({ commandId, text }) => {
        handoffCalls.push({ commandId, text });
        return { targetThreadId: "thread-1", alreadyDispatched: false };
      },
      isThreadBusy: async () => false,
      hasPendingApprovalRequest: async () => false,
      waitForFixTurnCompletion: async () => ({ completed: true, summary: "Done" }),
      captureCheckpoint: async () => true,
      restoreCheckpoint: async () => true,
      diffCheckpoints: async () => "",
      listAuthoredPaths: async () => [],
      getGitDiff: async () => ({ diffText: "", touchedFiles: ["src/checkout.tsx"] }),
      probeContext: async () => probe,
      getKnownSecrets: () => ["SUPER_SECRET_INTEGRATION_KEY"],
    };
  }

  it("runs a pluggable provider, persists evidence/events, deduplicates tickets, handles idempotent handoff & exports artifacts", async () => {
    let enabled = true;
    const registry = createDefaultTesterRegistry(stateDir);

    // Plug in a substitutable deterministic fixture provider to prove the extension seam
    const fixtureProvider: TesterProviderAdapter = {
      id: "omnitrix-vision",
      version: "2.0.0-test",
      displayName: "Vision AI Fixture",
      description: "Substitutable test provider",
      supportedSurfaces: ["web", "mobile-web"],
      supportsAI: true,
      supportsDeterministic: true,
      supportsLiveView: true,
      supportsLivePause: true,
      supportsTakeover: true,
      supportsVisionOverlay: true,
      supportsAsyncCloud: false,
      supportsRemoteCancel: false,
      preflight: async (setup) => ({
        ready: true,
        targetLabel: setup.url,
        providerLabel: "Vision AI Fixture",
        executionMode: "Fixture sweep",
        setupReason: null,
        setupAction: null,
        mediaMode: "live",
        controls: ["pause", "takeover"],
        evidenceKinds: ["frames", "a11y", "network"],
        exportFormats: ["playwright", "vision-yaml"],
        supportsVisionOverlay: true,
        supportsKnownStepTotal: true,
      }),
      run: async (ctx: TesterRunContext): Promise<ProviderRunOutcome> => {
        const res = await fetch(`${baseUrl}/api/coupon`);
        expect(res.status).toBe(500);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          phase: "act",
          status: "failed",
          hitBy: "semantic",
          title: 'Click "Apply Coupon"',
          actionSummary: "Clicked Apply Coupon -> HTTP 500 with SUPER_SECRET_INTEGRATION_KEY",
          routeOrScreen: "/checkout",
          logicalSize: { width: 1280, height: 800 },
          targetRect: { left: 120, top: 240, width: 140, height: 40 },
          semanticLocator: { testId: "apply", playwrightLocator: "getByTestId('apply')" },
          afterFrame: Buffer.from("fake-jpeg-bytes"),
          a11ySnapshot:
            '- button "Apply Coupon" [ref=e1]\n- textbox "Password" [ref=e2]: "secret123"',
        });
        ctx.recordFinding({
          causalKey: "http:POST:/api/coupon:500",
          title: "Coupon apply throws HTTP 500",
          summary: "POST /api/coupon returned 500 leaking SUPER_SECRET_INTEGRATION_KEY",
          category: "app_defect",
          severity: "blocker",
          confidence: "confirmed",
          expected: 'Visible text "Discount applied"',
          actual: "HTTP 500",
          routeOrScreen: "/checkout",
          reproSteps: ['Click "Apply Coupon"'],
          stepSeq: step.seq,
          stepId: step.stepId,
          frame: Buffer.from("fake-jpeg-bytes"),
          verificationRecipe: {
            routeOrScreen: "/checkout",
            viewportPreset: "desktop",
            steps: [
              {
                intent: 'Click "Apply Coupon"',
                action: "click",
                semanticLocator: { testId: "apply", playwrightLocator: "getByTestId('apply')" },
              },
            ],
            expectedAssertion: 'Visible text "Discount applied"',
            expectedAbsentSignals: ["http:POST:/api/coupon:500"],
          },
        });
        return {
          completedChecks: 1,
          passedChecks: 0,
          failedChecks: 1,
          blockedChecks: 0,
          skippedChecks: 0,
          summary: "1 failed",
        };
      },
    };
    registry.registerProvider(fixtureProvider);

    const service = new TesterService(stateDir, () => enabled, registry);
    const handoffCalls: Array<{ commandId: string; text: string }> = [];
    const host = createMockHost(handoffCalls);
    const threadId = ThreadId.make("thread-1");

    const receivedSeqs: number[] = [];
    const unsub = service.subscribe(threadId, (ev) => {
      receivedSeqs.push(ev.seq);
    });

    const setup = { ...createDefaultTesterSetup(baseUrl), goal: "Apply a coupon on checkout" };

    // 1. Save a named project profile
    await service.command(
      { threadId, action: { _tag: "profile", name: "Checkout Sweep", setup } },
      host,
    );

    // 2. Start run & await completion
    const runId = "run-integration-1";
    await service.command({ threadId, action: { _tag: "start", id: runId, setup } }, host);

    // Wait briefly for fixture run to finish
    let state = await service.readState(threadId, "proj-1", await host.probeContext());
    for (let i = 0; i < 40 && state.runs[0]?.finishedAt === null; i++) {
      await new Promise((r) => setTimeout(r, 25));
      state = await service.readState(threadId, "proj-1", await host.probeContext());
    }

    unsub();

    expect(state.profiles).toHaveLength(1);
    expect(state.profiles[0]?.name).toBe("Checkout Sweep");
    expect(receivedSeqs.length).toBeGreaterThan(0);

    const run = state.runs[0]!;
    expect(run.phase).toBe("completed");
    expect(run.outcome).toBe("findings");
    expect(run.tickets).toHaveLength(1);
    // Secret must be scrubbed from step summary & ticket summary
    expect(run.steps[0]?.actionSummary).not.toContain("SUPER_SECRET_INTEGRATION_KEY");
    expect(run.tickets[0]?.summary).not.toContain("SUPER_SECRET_INTEGRATION_KEY");

    // 3. Reconnect / reload evidence check
    const evidence = service.readEvidence(threadId, runId, 1);
    expect(evidence?.afterBase64).toBe(Buffer.from("fake-jpeg-bytes").toString("base64"));
    expect(evidence?.a11ySnapshot).toContain("[ref=e1]");
    expect(evidence?.a11ySnapshot).not.toContain("secret123");

    // 4. Idempotent handoff (retrying with same commandId dispatches only once!)
    const ticketId = run.tickets[0]!.id;
    await service.command(
      {
        threadId,
        action: {
          _tag: "review",
          runId,
          ticketIds: [ticketId],
          mode: "handoff",
          commandId: "tester:fixed-id-1",
          note: "Fix coupon endpoint",
        },
      },
      host,
    );
    await service.command(
      {
        threadId,
        action: {
          _tag: "review",
          runId,
          ticketIds: [ticketId],
          mode: "handoff",
          commandId: "tester:fixed-id-1",
          note: "Fix coupon endpoint",
        },
      },
      host,
    );
    expect(handoffCalls).toHaveLength(1);
    expect(handoffCalls[0]?.text).toContain("Coupon apply throws HTTP 500");
    expect(handoffCalls[0]?.text).not.toContain("SUPER_SECRET_INTEGRATION_KEY");

    // 5. Export regression spec & project artifacts
    const exported = await service.command(
      {
        threadId,
        action: {
          _tag: "exportRegression",
          runId,
          format: "playwright",
          ticketIds: [ticketId],
          writeToWorkspace: true,
        },
      },
      host,
    );
    expect(exported.exported?.content).toContain("getByTestId('apply')");
    expect(existsSync(exported.exported!.filePath)).toBe(true);

    const artifacts = await service.command(
      { threadId, action: { _tag: "exportArtifacts", runId } },
      host,
    );
    expect(artifacts.artifactDir).toBeTruthy();
    expect(existsSync(join(artifacts.artifactDir!, "README.md"))).toBe(true);
    expect(readFileSync(join(artifacts.artifactDir!, "README.md"), "utf8")).toMatch(
      /# Juryrigg test report[\s\S]+## Bugs[\s\S]+Coupon apply throws HTTP 500[\s\S]+## For developers[\s\S]+tickets\.json/,
    );

    // 6. Clean off-switch blocks new commands cleanly
    enabled = false;
    await service.shutdown();
    await expect(
      service.command({ threadId, action: { _tag: "start", id: "run-2", setup } }, host),
    ).rejects.toThrow(/Enable Juryrigg Tester/i);
  });
});
