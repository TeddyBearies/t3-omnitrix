import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDefaultTesterSetup, ThreadId } from "@t3tools/contracts";
import { TesterService } from "./TesterService.ts";
import type {
  AdapterProbeContext,
  ServerBrowserTesterHandle,
  TesterHostBridge,
  VlmMessageRequest,
} from "./types.ts";

/**
 * Full-stack small-scale live test exercising:
 * - Real Chromium + real `WebSurface` + real `OmnitrixVisionAgent` + real `OracleSidecar`
 *   against a strict-CSP local web app (no `unsafe-eval` allowed!).
 * - Verifies target list survives live streaming (no target wipe bug).
 * - Exercises Review `handoff-and-retest` advancing the SAME run to Loop 2 and verifying
 *   the bug transitions `new -> fixed (verified_fixed)` once fixed!
 * - Exercises Shared-Worktree `undoFix` on a tracked git file that was clean before the fix,
 *   verifying the file is NOT deleted, the fix hunk is undone, and a later unrelated user edit is preserved!
 */
describe("Full-stack live Omnitrix Tester E2E (Real Chromium + Git + Loop 2 + Safe Undo)", () => {
  let stateDir: string;
  let repoDir: string;
  let server: Server;
  let baseUrl: string;
  let browser: Browser | null = null;
  let couponFixed = false;

  beforeAll(async () => {
    stateDir = mkdtempSync(join(tmpdir(), "omnitrix-e2e-state-"));
    repoDir = mkdtempSync(join(tmpdir(), "omnitrix-e2e-repo-"));

    // Initialize a real git repo with a clean tracked file `checkout.js`
    execFileSync("git", ["init", "-q"], { cwd: repoDir });
    execFileSync("git", ["config", "user.email", "tester@example.com"], { cwd: repoDir });
    execFileSync("git", ["config", "user.name", "Tester"], { cwd: repoDir });
    writeFileSync(
      join(repoDir, "checkout.js"),
      [
        "export function applyCoupon(code) {",
        "  throw new Error('BUG: broken coupon handler');",
        "}",
        "",
        "export function footerLabel() {",
        "  return 'Original footer';",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    execFileSync("git", ["add", "checkout.js"], { cwd: repoDir });
    execFileSync("git", ["commit", "-q", "-m", "initial commit"], { cwd: repoDir });

    // Strict-CSP interactive checkout app (forbids `unsafe-eval` / `new Function`!)
    server = createServer((req, res) => {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'",
      );
      if (req.url === "/api/coupon" && req.method === "POST") {
        if (!couponFixed) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Coupon crashed" }));
        } else {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, discount: "20% off" }));
        }
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html>
        <html>
          <head><title>Strict CSP Shop</title></head>
          <body style="margin:0;padding:16px">
            <h1>Checkout</h1>
            <div id="status">Ready</div>
            <button data-testid="apply-coupon" id="apply-btn">Apply Coupon</button>
            <script>
              document.getElementById("apply-btn").addEventListener("click", async () => {
                const res = await fetch("/api/coupon", { method: "POST" });
                document.getElementById("status").textContent = res.ok ? "Discount Applied: 20% off" : "Coupon Failed";
              });
            </script>
          </body>
        </html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
    baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      browser = null;
    }
  });

  afterAll(async () => {
    await browser?.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  });

  it("runs Vision AI against strict-CSP app, fixes & re-verifies in Loop 2, and safely undoes without deleting tracked files", async () => {
    if (!browser) return;

    const service = new TesterService(stateDir, () => true);
    const threadId = ThreadId.make("thread-live-e2e");
    const openContexts: Array<() => Promise<void>> = [];

    const probe: AdapterProbeContext = {
      cwd: repoDir,
      projectId: "proj-e2e",
      threadId,
      platform: process.platform,
      desktopLiveAvailable: true,
      discoveredPorts: [
        {
          url: baseUrl,
          port: Number(new URL(baseUrl).port),
          label: "Strict CSP Shop",
          source: "thread-port",
        },
      ],
      bootedDevices: [],
    };

    const host: TesterHostBridge = {
      cwd: repoDir,
      projectId: "proj-e2e",
      threadId,
      worktreePath: null,
      isIsolatedWorktree: false,
      desktopLiveAvailable: true,

      async openServerBrowser(opts): Promise<ServerBrowserTesterHandle> {
        const ctx = await browser!.newContext({
          viewport: { width: opts.width, height: opts.height },
        });
        const page = await ctx.newPage();
        const closeFn = async () => {
          await ctx.close().catch(() => {});
        };
        openContexts.push(closeFn);
        return {
          tabId: `live-tab-${Date.now()}`,
          page,
          act: (work) => work(page),
          observe: (work) => work(page),
          releaseAgentOwnership: () => {},
          invalidateRefs: async () => {},
          close: closeFn,
        };
      },

      // Deterministic planner simulating a real model reading visibleText + controls
      async askModel(req: VlmMessageRequest) {
        const payload = JSON.parse(req.userPrompt) as {
          page: { visibleText?: string };
          controls: Array<{ index: number; label: string }>;
        };
        const visibleText = payload.page?.visibleText ?? "";
        if (visibleText.includes("Discount Applied: 20% off")) {
          return {
            text: JSON.stringify({
              type: "verify",
              assertion: "Coupon discount applied cleanly",
              expectedText: "Discount Applied: 20% off",
              rationale: "Visible discount banner confirmed",
            }),
            estimatedCostUsd: 0.001,
            usedVision: Boolean(req.imageBase64),
          };
        }
        if (visibleText.includes("Coupon Failed")) {
          return {
            text: JSON.stringify({
              type: "done",
              summary: "Coupon click triggered an error",
              rationale: "Coupon failed after clicking Apply Coupon",
            }),
            estimatedCostUsd: 0.001,
            usedVision: Boolean(req.imageBase64),
          };
        }
        const btn = payload.controls.find((c) => /Apply Coupon/i.test(c.label));
        return {
          text: JSON.stringify(
            btn
              ? {
                  type: "click",
                  controlIndex: btn.index,
                  targetPrompt: "Apply Coupon",
                  rationale: "Click Apply Coupon to test checkout discount",
                }
              : { type: "done", summary: "No coupon button found", rationale: "done" },
          ),
          estimatedCostUsd: 0.001,
          usedVision: Boolean(req.imageBase64),
        };
      },

      // Simulate coding agent fixing the tracked `checkout.js` file + backend behavior
      async dispatchFixTurn() {
        couponFixed = true;
        writeFileSync(
          join(repoDir, "checkout.js"),
          [
            "export function applyCoupon(code) {",
            "  return { ok: true, discount: '20% off' };",
            "}",
            "",
            "export function footerLabel() {",
            "  return 'Original footer';",
            "}",
            "",
          ].join("\n"),
          "utf8",
        );
        return { targetThreadId: threadId, alreadyDispatched: false };
      },

      isThreadBusy: async () => false,
      hasPendingApprovalRequest: async () => false,
      waitForFixTurnCompletion: async () => ({ completed: true, summary: "Fix applied" }),
      captureCheckpoint: async () => false,
      restoreCheckpoint: async () => false,
      diffCheckpoints: async () => "",
      listAuthoredPaths: async () => ["checkout.js"],
      getGitDiff: async () => ({ diffText: "", touchedFiles: ["checkout.js"] }),
      probeContext: async () => probe,
      getKnownSecrets: () => [],
    };

    try {
      // Seed probe cache via initial readState
      const initial = await service.readState(threadId, "proj-e2e", probe);
      expect(initial.targets.some((t) => t.urlOrRef === baseUrl)).toBe(true);

      // Watch streamed events to confirm `targets` NEVER blanks out during live streaming!
      const streamedTargetCounts: number[] = [];
      const unsub = service.subscribe(threadId, (ev) => {
        if (ev.state) streamedTargetCounts.push(ev.state.targets.length);
      });

      const setup = {
        ...createDefaultTesterSetup(baseUrl),
        runMode: "goal" as const,
        goal: "Click Apply Coupon and confirm 20% off discount appears",
        expectedText: "Discount Applied: 20% off",
        stepLimit: 6,
      };

      // LOOP 1: Start real live Vision AI run against strict-CSP app
      const runId = "run-live-csp-1";
      await service.command({ threadId, action: { _tag: "start", id: runId, setup } }, host);

      let state = await service.readState(threadId, "proj-e2e", probe);
      for (let i = 0; i < 80 && state.runs[0]?.finishedAt === null; i++) {
        await new Promise((r) => setTimeout(r, 100));
        state = await service.readState(threadId, "proj-e2e");
      }

      expect(streamedTargetCounts.length).toBeGreaterThan(0);
      expect(streamedTargetCounts.every((count) => count > 0)).toBe(true);

      const loop1Run = state.runs[0]!;
      expect(loop1Run.phase).toBe("completed");
      expect(loop1Run.outcome).toBe("findings");
      expect(loop1Run.tickets.length).toBeGreaterThanOrEqual(1);
      const couponTicket = loop1Run.tickets.find((t) =>
        t.failedRequests.some((r) => r.status === 500),
      );
      expect(couponTicket).toBeTruthy();

      // Verify real JPEG frame & semantic locator captured in Loop 1
      const actStep = loop1Run.steps.find((s) => s.phase === "act");
      expect(actStep?.semanticLocator?.testId).toBe("apply-coupon");
      expect(actStep?.hasAfterFrame).toBe(true);
      const evData = service.readEvidence(threadId, runId, actStep!.seq);
      expect(evData?.afterBase64).toBeTruthy();

      // REVIEW MODE `handoff-and-retest`: Fixes `checkout.js` AND advances SAME run to Loop 2!
      await service.command(
        {
          threadId,
          action: {
            _tag: "review",
            runId,
            ticketIds: [couponTicket!.id],
            mode: "handoff-and-retest",
            note: "Fix /api/coupon 500 error",
          },
        },
        host,
      );

      // Wait for Loop 2 to finish re-verifying the real browser
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 100));
        state = await service.readState(threadId, "proj-e2e");
        const r = state.runs[0]!;
        if (r.activeLoop >= 2 && r.finishedAt !== null) break;
      }
      unsub();

      const loop2Run = state.runs[0]!;
      expect(loop2Run.activeLoop).toBe(2);
      expect(loop2Run.phase).toBe("completed");
      expect(loop2Run.outcome).toBe("passed");
      const verifiedTicket = loop2Run.tickets.find((t) => t.id === couponTicket!.id);
      expect(verifiedTicket?.status).toBe("fixed");
      expect(verifiedTicket?.verificationOutcome).toBe("verified_fixed");

      // Now simulate a user making an UNRELATED edit at the bottom of `checkout.js` AFTER the fix
      writeFileSync(
        join(repoDir, "checkout.js"),
        [
          "export function applyCoupon(code) {",
          "  return { ok: true, discount: '20% off' };",
          "}",
          "",
          "export function footerLabel() {",
          "  return 'User custom footer edit';",
          "}",
          "",
        ].join("\n"),
        "utf8",
      );

      // Execute SAFE UNDO FIX on Loop 1: must NOT delete `checkout.js`, must undo ONLY the fix hunk,
      // and MUST preserve `'User custom footer edit'`!
      await service.command(
        {
          threadId,
          action: { _tag: "undoFix", runId, loopIndex: 1 },
        },
        host,
      );

      expect(existsSync(join(repoDir, "checkout.js"))).toBe(true);
      const afterUndo = readFileSync(join(repoDir, "checkout.js"), "utf8");
      expect(afterUndo).toContain("throw new Error('BUG: broken coupon handler');");
      expect(afterUndo).toContain("return 'User custom footer edit';");

      const finalState = await service.readState(threadId, "proj-e2e");
      expect(finalState.runs[0]?.loops[0]?.undo.status).toBe("applied");
    } finally {
      await service.shutdown();
      await Promise.allSettled(openContexts.map((c) => c()));
    }
  }, 45_000);
});
