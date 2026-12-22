import { join } from "node:path";
import type { Page } from "playwright-core";
import type {
  BugTicket,
  LogicalRect,
  OracleSignal,
  VerificationRecipe,
} from "@t3tools/contracts";
import { OracleSidecar } from "../OracleSidecar.ts";
import { extractAllowedOrigin, redactText } from "../secretMask.ts";
import type {
  AtomicObservation,
  ProviderRunOutcome,
  TargetSurface,
  TesterRunContext,
} from "../types.ts";
import { computeFrameSampleSignature, computeVisualDelta } from "./imagePreprocess.ts";
import { resolveElementWaterfall } from "./locateProtocol.ts";
import {
  planNextAction,
  synthesizeRunFlows,
  truncateActionOutput,
  type PlannedFlow,
} from "./planningProtocol.ts";
import { TaskCache } from "./taskCache.ts";

interface VisibleControlInfo {
  readonly index: number;
  readonly role: string;
  readonly label: string;
  readonly value?: string;
  readonly testId?: string;
  readonly href?: string | null;
  readonly rect: LogicalRect;
}

const INTERACTIVE_CONTROL_SELECTOR =
  'a[href],button,[role="button"],[role="tab"],[role="link"],[role="menuitem"],input:not([type="hidden"]),textarea,select,summary';

const STUCK_DELTA_THRESHOLD = 0.02;
const STUCK_CONSECUTIVE_LIMIT = 3;

async function readVisibleControls(
  page: Page,
  allowedOrigins: ReadonlySet<string>,
): Promise<{
  readonly headings: string[];
  readonly visibleText: string;
  readonly controls: VisibleControlInfo[];
}> {
  const raw = await page
    .evaluate((selector) => {
      const g = globalThis as any;
      const doc = g.document;
      const win = g.window;
      const isVisible = (el: any) => {
        const rects = el.getClientRects();
        if (!rects || rects.length === 0) return false;
        const style = g.getComputedStyle(el);
        return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
      };
      const headings = Array.from(doc.querySelectorAll("h1,h2,h3") as any[])
        .filter((el: any) => isVisible(el) && !el.closest("[data-private],[data-sensitive]"))
        .slice(0, 12)
        .map((el: any) => String(el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 100))
        .filter(Boolean);

      const textChunks: string[] = [];
      const walker = doc.createTreeWalker(doc.body, g.NodeFilter?.SHOW_TEXT ?? 4);
      let node = walker.nextNode();
      let charCount = 0;
      while (node && charCount < 1200) {
        const parent = node.parentElement;
        if (
          parent &&
          isVisible(parent) &&
          !parent.closest("script,style,noscript,[data-private],[data-sensitive]")
        ) {
          const piece = String(node.textContent || "").trim().replace(/\s+/g, " ");
          if (piece) {
            textChunks.push(piece);
            charCount += piece.length + 1;
          }
        }
        node = walker.nextNode();
      }
      const visibleText = textChunks.join(" ").slice(0, 1200);

      const controls: Array<{
        index: number;
        role: string;
        label: string;
        value?: string;
        testId?: string;
        href?: string | null;
        rect: { left: number; top: number; width: number; height: number };
      }> = [];

      const els = Array.from(doc.querySelectorAll(selector) as any[]).slice(0, 260);
      for (const el of els) {
        if (!isVisible(el)) continue;
        if (el.closest("[data-private],[data-sensitive]")) continue;
        if (el.matches(":disabled,[aria-disabled=true]")) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) continue;
        if (rect.bottom < 0 || rect.top > Number(win.innerHeight || 800) + 60) continue;

        const tag = String(el.tagName || "").toLowerCase();
        const type = String(el.getAttribute("type") || "").toLowerCase();
        if (tag === "input" && type === "password") continue;

        const role =
          el.getAttribute("role") ||
          (tag === "button"
            ? "button"
            : tag === "a"
              ? "link"
              : tag === "input" || tag === "textarea"
                ? "textbox"
                : tag === "select"
                  ? "combobox"
                  : tag);
        const label = String(
          el.getAttribute("aria-label") ||
          el.getAttribute("placeholder") ||
          el.getAttribute("title") ||
          el.innerText ||
          el.getAttribute("name") ||
          "",
        )
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 100);
        if (!label) continue;

        const value =
          tag === "input" || tag === "textarea" || tag === "select"
            ? String(el.value ?? "").slice(0, 80)
            : undefined;
        const testId = el.getAttribute("data-testid") || el.getAttribute("data-test-id") || undefined;
        const href = tag === "a" && typeof el.href === "string" ? el.href : null;

        controls.push({
          index: controls.length,
          role,
          label,
          ...(value ? { value } : {}),
          ...(testId ? { testId } : {}),
          href,
          rect: {
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        });
        if (controls.length >= 45) break;
      }
      return { headings, visibleText, controls };
    }, INTERACTIVE_CONTROL_SELECTOR)
    .catch(() => ({ headings: [], visibleText: "", controls: [] }));

  const filteredControls = raw.controls.filter((c) => {
    if (!c.href || allowedOrigins.size === 0) return true;
    const origin = extractAllowedOrigin(c.href);
    return !origin || allowedOrigins.has(origin);
  });

  return {
    headings: raw.headings,
    visibleText: redactText(raw.visibleText, { maxLength: 1200 }),
    controls: filteredControls,
  };
}

function bufferFromBase64(b64: string | null): Buffer | null {
  return b64 ? Buffer.from(b64, "base64") : null;
}

function safeRoute(urlOrScreen: string): string {
  try {
    return new URL(urlOrScreen).pathname || "/";
  } catch {
    return urlOrScreen || "/";
  }
}

function isBrowserControlInterrupted(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { _tag?: string; reason?: string; message?: string };
  return (
    e._tag === "BrowserControlInterrupted" ||
    e.reason === "humanControl" ||
    e.reason === "interrupted" ||
    /human controls this tab/i.test(e.message ?? "")
  );
}

/**
 * Native Effect-TS / TypeScript Omnitrix Vision Agent.
 *
 * Implements:
 * - Multi-flow Diff-Guided Sweeps (`continueOnError: true`) & Exploratory Bug Hunt
 * - Loop >= 2 verification mode (re-runs open ticket VerificationRecipes + regression guard)
 * - 4-tier resolution waterfall (`Plan -> Semantic -> Cache -> AI Locate + sectionLocate`)
 * - Multi-signal `OracleSidecar` passive diagnostics & visual/layout audits
 * - Native `SessionControl` takeover pause/resume with `invalidateRefs()` & user hint
 * - Perceptual visual-delta stuck-screen detection (`< 2%` across 3 consecutive steps)
 */
export class OmnitrixVisionAgent {
  private readonly cache: TaskCache;

  constructor(cacheDir?: string) {
    this.cache = new TaskCache(cacheDir ? join(cacheDir, "vision-task-cache.json") : undefined);
  }

  async execute(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    this.cache.resetSessionConsumption();
    const allowedOrigins = new Set<string>();
    const primaryOrigin = extractAllowedOrigin(ctx.setup.url);
    if (primaryOrigin) allowedOrigins.add(primaryOrigin);
    for (const origin of ctx.setup.allowedOrigins) {
      const parsed = extractAllowedOrigin(origin);
      if (parsed) allowedOrigins.add(parsed);
    }

    const flows = this.buildFlowsForLoop(ctx);
    ctx.setKnownStepTotal(null);

    let completedChecks = 0;
    let passedChecks = 0;
    let failedChecks = 0;
    let blockedChecks = 0;
    let skippedChecks = 0;
    let currentStepSeq: number | null = null;
    let incompleteReason: string | null = null;

    const surface = await ctx.openSurface({ viewportOverride: flows[0]?.viewport });
    const oracle = new OracleSidecar({
      cwd: ctx.cwd,
      allowedOrigins,
      knownSecrets: ctx.knownSecrets,
      getStepSeq: () => currentStepSeq,
      onSignal: (signal) => ctx.recordSignal(signal),
    });

    const onAbort = () => {
      void surface.close().catch(() => {});
    };
    ctx.signal.addEventListener("abort", onAbort, { once: true });

    const runWithTakeoverGuard = async <T>(work: () => Promise<T>): Promise<T> => {
      for (;;) {
        await ctx.checkpoint();
        try {
          return await work();
        } catch (error) {
          if (!isBrowserControlInterrupted(error)) throw error;
          await ctx.requestTakeover(
            "user_requested",
            "You have control — interact directly with the app, then click Hand Back.",
            false,
          );
          await surface.invalidateRefs?.();
        }
      }
    };

    try {
      ctx.signal.throwIfAborted();
      ctx.attachTab(surface.tabId);
      const page = surface.getPage?.();
      if (page) oracle.attach(page);

      for (const flow of flows) {
        if (ctx.signal.aborted) break;
        if (ctx.isCostBudgetExceeded()) {
          incompleteReason = `Cost budget cap ($${ctx.setup.maxCostUsd.toFixed(2)}) reached.`;
          blockedChecks += 1;
          break;
        }

        ctx.setPhaseDetail(flow.title);
        try {
          const outcome = await this.runSingleFlow({
            ctx,
            flow,
            surface,
            oracle,
            allowedOrigins,
            runWithTakeoverGuard,
            onStepSeq: (seq) => {
              currentStepSeq = seq;
            },
          });
          completedChecks += 1;
          if (outcome === "passed") passedChecks += 1;
          else if (outcome === "failed") failedChecks += 1;
          else blockedChecks += 1;

          if (outcome === "failed" && !ctx.setup.continueOnError) {
            skippedChecks += flows.length - completedChecks;
            break;
          }
          if (flows.length > 1) {
            await runWithTakeoverGuard(() => surface.resetSessionState(ctx.setup.authProfileId));
          }
        } catch (error) {
          if (ctx.signal.aborted) break;
          blockedChecks += 1;
          const msg = error instanceof Error ? error.message : String(error);
          const isConnectivity = /ECONNREFUSED|ERR_CONNECTION_REFUSED|net::ERR_|timeout/i.test(msg);
          const step = ctx.recordStep({
            loopIndex: ctx.loopIndex,
            attemptId: ctx.attemptId,
            flowId: flow.id,
            flowTitle: flow.title,
            phase: "notice",
            status: "failed",
            title: isConnectivity ? "Target unavailable" : "Flow interrupted",
            actionSummary: msg,
            routeOrScreen: safeRoute(ctx.setup.url),
          });
          currentStepSeq = step.seq;
          ctx.recordFinding({
            causalKey: `${isConnectivity ? "setup" : "flow"}:${flow.id}:${msg.slice(0, 80)}`,
            title: isConnectivity ? `Cannot reach ${ctx.setup.url}` : `${flow.title} blocked`,
            summary: msg,
            category: isConnectivity ? "setup_flake" : "app_defect",
            severity: isConnectivity ? "high" : "high",
            confidence: isConnectivity ? "suspected" : "confirmed",
            expected: flow.expectedAssertion,
            actual: msg,
            routeOrScreen: safeRoute(ctx.setup.url),
            reproSteps: [`Open ${ctx.setup.url}`, `Run flow: ${flow.title}`],
            stepSeq: step.seq,
            stepId: step.stepId,
          });
          if (!ctx.setup.continueOnError) {
            incompleteReason = msg;
            break;
          }
        }
      }

      await oracle.drain(2000);
      await oracle.runProjectStateChecks(safeRoute(ctx.setup.url));

      // Promote any remaining ungrouped high/blocker oracle signals into concrete tickets
      this.promoteOracleSignals(ctx, oracle.getSignals());

      const summary =
        failedChecks > 0
          ? `${failedChecks} check(s) failed · ${passedChecks} passed`
          : blockedChecks > 0
            ? `${blockedChecks} check(s) blocked · ${passedChecks} passed`
            : passedChecks > 0
              ? `${passedChecks} check(s) passed`
              : "Inspection complete";

      return {
        completedChecks,
        passedChecks,
        failedChecks,
        blockedChecks,
        skippedChecks,
        summary,
        incompleteReason,
      };
    } finally {
      oracle.close();
      ctx.signal.removeEventListener("abort", onAbort);
      await surface.close().catch(() => {});
    }
  }

  private buildFlowsForLoop(ctx: TesterRunContext): PlannedFlow[] {
    if (ctx.loopIndex >= 2 && (ctx.priorOpenTickets.length > 0 || ctx.priorFixedTickets.length > 0)) {
      const flows: PlannedFlow[] = [];
      for (const ticket of ctx.priorOpenTickets.slice(0, 6)) {
        flows.push({
          id: `verify:${ticket.fingerprint}`,
          title: `Re-verify: ${ticket.title.slice(0, 80)}`,
          goal: ticket.verificationRecipe
            ? `Re-test fixed bug "${ticket.title}" on ${ticket.verificationRecipe.routeOrScreen}. Steps: ${ticket.verificationRecipe.steps.map((s) => s.intent).join(" -> ")}. Confirm: ${ticket.verificationRecipe.expectedAssertion}`
            : `Re-verify previously reported issue "${ticket.title}" on ${ticket.routeOrScreen}. Expected: ${ticket.expected}`,
          expectedAssertion: ticket.verificationRecipe?.expectedAssertion ?? ticket.expected,
          viewport: ticket.verificationRecipe?.viewportPreset ?? (ctx.setup.viewport === "mobile-web" ? "mobile-web" : "desktop"),
        });
      }
      // Regression guard on previously fixed tickets
      for (const fixed of ctx.priorFixedTickets.slice(0, 4)) {
        flows.push({
          id: `regress:${fixed.fingerprint}`,
          title: `Regression guard: ${fixed.title.slice(0, 70)}`,
          goal: `Confirm previously fixed issue "${fixed.title}" remains fixed on ${fixed.routeOrScreen}.`,
          expectedAssertion: fixed.verificationRecipe?.expectedAssertion ?? fixed.expected,
          viewport: fixed.verificationRecipe?.viewportPreset ?? "desktop",
        });
      }
      return flows;
    }
    return synthesizeRunFlows(ctx.setup);
  }

  private async runSingleFlow(input: {
    readonly ctx: TesterRunContext;
    readonly flow: PlannedFlow;
    readonly surface: TargetSurface;
    readonly oracle: OracleSidecar;
    readonly allowedOrigins: ReadonlySet<string>;
    readonly runWithTakeoverGuard: <T>(work: () => Promise<T>) => Promise<T>;
    readonly onStepSeq: (seq: number) => void;
  }): Promise<"passed" | "failed" | "blocked"> {
    const { ctx, flow, surface, oracle, allowedOrigins, runWithTakeoverGuard, onStepSeq } = input;
    const targetUrl = ctx.setup.url;
    const isDesktop = flow.viewport === "desktop";

    await runWithTakeoverGuard(async () => {
      if (surface.setViewport) {
        await surface.setViewport(isDesktop ? 1280 : 390, isDesktop ? 800 : 844);
      }
      if (surface.navigate && targetUrl) {
        await surface.navigate(targetUrl);
      }
    });

    const history: string[] = [];
    const recipeSteps: Array<VerificationRecipe["steps"][number]> = [];
    let prevSig: Uint8Array | null = null;
    let stuckCount = 0;
    let flowFailed = false;
    const maxSteps = Math.max(1, ctx.setup.stepLimit);

    for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
      ctx.signal.throwIfAborted();
      if (ctx.isCostBudgetExceeded()) {
        throw new Error(`Cost cap ($${ctx.setup.maxCostUsd.toFixed(2)}) reached during ${flow.title}.`);
      }

      const signalStartIdx = oracle.getSignals().length;
      const obsStart = Date.now();
      const beforeObs: AtomicObservation = await runWithTakeoverGuard(() =>
        surface.observe({ includeFrame: ctx.setup.saveFrames }),
      );

      // Guard allowed origin
      const currentOrigin = extractAllowedOrigin(beforeObs.urlOrScreen);
      if (currentOrigin && allowedOrigins.size > 0 && !allowedOrigins.has(currentOrigin)) {
        throw new Error(
          `App navigated outside allowed origin (${currentOrigin}). Add it to Allowed Origins in Run settings to continue.`,
        );
      }

      // Pause capture & request human takeover if a sensitive/password field is visible
      if (beforeObs.sensitiveVisible) {
        oracle.setPausedForSensitive(true);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "notice",
          status: "running",
          title: "Capture paused — sensitive input visible",
          actionSummary: beforeObs.capturePausedReason ?? "Paused observation while sensitive field is visible.",
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          logicalSize: beforeObs.logicalSize,
          capturePausedReason: beforeObs.capturePausedReason ?? "Sensitive field visible",
        });
        onStepSeq(step.seq);
        await ctx.requestTakeover(
          "sensitive_input",
          "Sensitive form detected. Complete login or private entry yourself, then click Hand Back.",
          true,
        );
        oracle.setPausedForSensitive(false);
        await surface.invalidateRefs?.();
        continue;
      }

      const page = surface.getPage?.();
      const a11ySnapshot = await surface.captureA11ySnapshot?.().catch(() => null);
      if (page) {
        await oracle.auditPage(page);
      }

      // Check explicit expectedText short-circuit
      if (ctx.setup.expectedText && page) {
        const seen = await page
          .getByText(ctx.setup.expectedText, { exact: false })
          .first()
          .isVisible({ timeout: 400 })
          .catch(() => false);
        if (seen) {
          const newSignals = oracle.getSignalsSince(signalStartIdx);
          const step = ctx.recordStep({
            loopIndex: ctx.loopIndex,
            attemptId: ctx.attemptId,
            flowId: flow.id,
            flowTitle: flow.title,
            phase: "assert",
            status: "passed",
            title: "Expected text visible",
            actionSummary: `Verified "${ctx.setup.expectedText}" on ${safeRoute(beforeObs.urlOrScreen)}`,
            routeOrScreen: safeRoute(beforeObs.urlOrScreen),
            durationMs: Date.now() - obsStart,
            logicalSize: beforeObs.logicalSize,
            afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
            a11ySnapshot,
            oracleSignalIds: newSignals.map((s) => s.id),
          });
          onStepSeq(step.seq);
          return flowFailed || newSignals.some((s) => s.severity === "blocker") ? "failed" : "passed";
        }
      }

      // Stuck-screen visual delta check
      const curSig = computeFrameSampleSignature(beforeObs.screenshotBase64);
      if (prevSig && curSig && history.length > 0) {
        const delta = computeVisualDelta(prevSig, curSig);
        if (delta < STUCK_DELTA_THRESHOLD) {
          stuckCount += 1;
          if (stuckCount >= STUCK_CONSECUTIVE_LIMIT) {
            stuckCount = 0;
            await ctx.requestTakeover(
              "stuck_screen",
              "Screen changed <2% across 3 actions. Take control to unblock or provide a hint.",
              false,
            );
            await surface.invalidateRefs?.();
            continue;
          }
        } else {
          stuckCount = 0;
        }
      }
      prevSig = curSig;

      // Read visible interactive controls for hybrid Semantic + Vision grounding
      const domState = page
        ? await readVisibleControls(page, allowedOrigins)
        : { headings: [], visibleText: "", controls: [] };

      // If no goal & smoke check only (step 0 with no configured model needed for basic audit)
      const isInitialSmokeOnly =
        ctx.setup.runMode === "diff-sweep" &&
        !ctx.setup.goal.trim() &&
        !ctx.setup.expectedText.trim() &&
        domState.controls.length === 0;

      if (isInitialSmokeOnly) {
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "assert",
          status: newSignals.length > 0 ? "failed" : "passed",
          title: beforeObs.title || "Page integrity check",
          actionSummary: `Audited ${safeRoute(beforeObs.urlOrScreen)} (${beforeObs.logicalSize.width}×${beforeObs.logicalSize.height})`,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
          a11ySnapshot,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);
        return newSignals.some((s) => s.severity === "blocker" || s.severity === "high")
          ? "failed"
          : "passed";
      }

      // Plan next step via T3 configured model (with graceful fallback to smoke inspection if no LLM available)
      const userHint = ctx.consumeTakeoverHint();
      let planned;
      try {
        planned = await planNextAction({
          flow,
          setup: ctx.setup,
          route: safeRoute(beforeObs.urlOrScreen),
          title: beforeObs.title,
          headings: domState.headings,
          visibleText: domState.visibleText,
          controls: domState.controls,
          history,
          userHint,
          imageBase64: beforeObs.screenshotBase64,
          imageMime: beforeObs.mime,
          askModel: (req) => ctx.askModel(req),
        });
      } catch (planErr) {
        // Record initial page audit cleanly if model is unavailable during a pure smoke/expected-text check
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        if (stepIdx === 0 && !ctx.setup.goal.trim()) {
          const hasExpectedFailure = Boolean(ctx.setup.expectedText.trim());
          const step = ctx.recordStep({
            loopIndex: ctx.loopIndex,
            attemptId: ctx.attemptId,
            flowId: flow.id,
            flowTitle: flow.title,
            phase: "assert",
            status: hasExpectedFailure || newSignals.length > 0 ? "failed" : "passed",
            title: beforeObs.title || "Page audit",
            actionSummary: hasExpectedFailure
              ? `Expected text "${ctx.setup.expectedText}" was not visible on ${safeRoute(beforeObs.urlOrScreen)}.`
              : `Audited ${safeRoute(beforeObs.urlOrScreen)} (${domState.controls.length} controls, ${newSignals.length} signal(s))`,
            routeOrScreen: safeRoute(beforeObs.urlOrScreen),
            durationMs: Date.now() - obsStart,
            logicalSize: beforeObs.logicalSize,
            afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
            a11ySnapshot,
            oracleSignalIds: newSignals.map((s) => s.id),
          });
          onStepSeq(step.seq);
          if (hasExpectedFailure) {
            ctx.recordFinding({
              causalKey: `expected:${ctx.setup.expectedText}`,
              title: `Expected text missing: "${ctx.setup.expectedText}"`,
              summary: `The page at ${safeRoute(beforeObs.urlOrScreen)} did not display "${ctx.setup.expectedText}".`,
              category: "app_defect",
              severity: "high",
              confidence: "confirmed",
              expected: `Visible text "${ctx.setup.expectedText}"`,
              actual: `Text "${ctx.setup.expectedText}" not found on ${safeRoute(beforeObs.urlOrScreen)}`,
              routeOrScreen: safeRoute(beforeObs.urlOrScreen),
              reproSteps: [`Navigate to ${targetUrl}`, `Look for "${ctx.setup.expectedText}"`],
              stepSeq: step.seq,
              stepId: step.stepId,
              frame: bufferFromBase64(beforeObs.screenshotBase64),
              signals: newSignals,
              verificationRecipe: {
                routeOrScreen: safeRoute(beforeObs.urlOrScreen),
                viewportPreset: flow.viewport,
                steps: [],
                expectedAssertion: `Visible text "${ctx.setup.expectedText}"`,
                expectedAbsentSignals: newSignals.map((s) => s.causalKey),
              },
            });
            return "failed";
          }
          return newSignals.some((s) => s.severity === "blocker" || s.severity === "high")
            ? "failed"
            : "passed";
        }
        throw planErr;
      }

      const action = planned.action;
      let actionCost = planned.costUsd;

      if (action.type === "done") {
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "assert",
          status: flowFailed ? "failed" : "passed",
          title: action.summary || "Flow complete",
          actionSummary: action.summary,
          rationale: action.rationale,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
          a11ySnapshot,
          tokenCostUsd: actionCost,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);
        return flowFailed ? "failed" : "passed";
      }

      if (action.type === "takeover") {
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "notice",
          status: "running",
          title: "Human input requested",
          actionSummary: action.message,
          rationale: action.rationale,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          logicalSize: beforeObs.logicalSize,
          capturePausedReason: action.reason === "sensitive_input" ? action.message : null,
          tokenCostUsd: actionCost,
        });
        onStepSeq(step.seq);
        await ctx.requestTakeover(action.reason, action.message, action.reason === "sensitive_input");
        await surface.invalidateRefs?.();
        continue;
      }

      if (action.type === "report_defect") {
        flowFailed = true;
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "assert",
          status: "failed",
          title: action.title,
          actionSummary: action.actual,
          rationale: action.rationale,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
          a11ySnapshot,
          tokenCostUsd: actionCost,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);
        ctx.recordFinding({
          causalKey: `defect:${safeRoute(beforeObs.urlOrScreen)}:${action.title}`,
          title: action.title,
          summary: action.actual,
          category: newSignals.length > 0 ? "app_defect" : "visual_ux",
          severity: action.severity,
          confidence: newSignals.length > 0 ? "confirmed" : "suspected",
          expected: action.expected,
          actual: action.actual,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          reproSteps: [...history.slice(-6), `Observed: ${action.actual}`],
          stepSeq: step.seq,
          stepId: step.stepId,
          frame: bufferFromBase64(beforeObs.screenshotBase64),
          signals: newSignals,
          verificationRecipe: {
            routeOrScreen: safeRoute(beforeObs.urlOrScreen),
            viewportPreset: flow.viewport,
            steps: [...recipeSteps],
            expectedAssertion: action.expected,
            expectedAbsentSignals: newSignals.map((s) => s.causalKey),
          },
        });
        history.push(`Defect reported: ${action.title}`);
        if (!ctx.setup.continueOnError) return "failed";
        continue;
      }

      if (action.type === "verify") {
        const expected = ctx.setup.expectedText.trim() || action.expectedText || "";
        let verified = true;
        if (expected && page) {
          verified = await page
            .getByText(expected, { exact: false })
            .first()
            .waitFor({ state: "visible", timeout: 3_500 })
            .then(() => true, () => false);
        }
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "assert",
          status: verified ? "passed" : "failed",
          title: verified ? `Verified: ${action.assertion}` : `Assertion failed: ${action.assertion}`,
          actionSummary: expected
            ? verified
              ? `Confirmed visible text "${expected}"`
              : `Expected text "${expected}" not visible`
            : action.assertion,
          rationale: action.rationale,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
          a11ySnapshot,
          tokenCostUsd: actionCost,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);
        if (!verified) {
          flowFailed = true;
          ctx.recordFinding({
            causalKey: `assert:${safeRoute(beforeObs.urlOrScreen)}:${action.assertion}`,
            title: `Assertion failed: ${action.assertion}`,
            summary: expected
              ? `Expected "${expected}" to be visible on ${safeRoute(beforeObs.urlOrScreen)}.`
              : action.assertion,
            category: "app_defect",
            severity: "high",
            confidence: "confirmed",
            expected: expected ? `Visible text "${expected}"` : action.assertion,
            actual: expected ? `"${expected}" did not appear.` : "Assertion did not hold.",
            routeOrScreen: safeRoute(beforeObs.urlOrScreen),
            reproSteps: [...history.slice(-6), `Assert: ${action.assertion}`],
            stepSeq: step.seq,
            stepId: step.stepId,
            frame: bufferFromBase64(beforeObs.screenshotBase64),
            signals: newSignals,
            verificationRecipe: {
              routeOrScreen: safeRoute(beforeObs.urlOrScreen),
              viewportPreset: flow.viewport,
              steps: [...recipeSteps],
              expectedAssertion: expected || action.assertion,
              expectedAbsentSignals: newSignals.map((s) => s.causalKey),
            },
          });
          return "failed";
        }
        return flowFailed ? "failed" : "passed";
      }

      // Execute interactive actions (`click`, `type`, `press`, `scroll`) with 4-tier Locate waterfall
      if (action.type === "click" || action.type === "type") {
        if (ctx.setup.observationOnly && action.type === "type") {
          history.push(`Skipped typing in observation-only mode (${action.targetPrompt})`);
          continue;
        }
        const located = await resolveElementWaterfall(
          {
            prompt: action.targetPrompt,
            route: safeRoute(beforeObs.urlOrScreen),
            observation: beforeObs,
            deepLocate: ctx.setup.deepLocate,
            planRect: action.type === "click" ? action.targetRect ?? null : null,
            semanticHint: action.targetPrompt,
            domControls: domState.controls,
          },
          {
            surface,
            cache: this.cache,
            askModel: (req) => ctx.askModel(req),
          },
        );
        actionCost += located.estimatedCostUsd;

        ctx.setPhaseDetail(
          action.type === "click" ? `Click ${action.targetPrompt}` : `Type into ${action.targetPrompt}`,
        );

        await runWithTakeoverGuard(async () => {
          if (located.semanticLocator?.playwrightLocator && surface.clickSemantic) {
            await surface
              .clickSemantic(located.semanticLocator.playwrightLocator, {
                expectedGeneration: beforeObs.generation,
              })
              .catch(() =>
                surface.click(located.point, { expectedGeneration: beforeObs.generation }),
              );
          } else {
            await surface.click(located.point, { expectedGeneration: beforeObs.generation });
          }
          if (action.type === "type") {
            await surface.type(action.text, { clear: action.clear });
          }
        });

        // Allow brief settle for network/render signals
        if (page) {
          await page.waitForLoadState("networkidle", { timeout: 1_500 }).catch(() => {});
          await oracle.auditPage(page);
        }
        const afterObs = await runWithTakeoverGuard(() =>
          surface.observe({ includeFrame: ctx.setup.saveFrames }),
        );
        const afterA11y = await surface.captureA11ySnapshot?.().catch(() => null);
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const hasSevereSignal = newSignals.some((s) => s.severity === "blocker" || s.severity === "high");
        if (hasSevereSignal) flowFailed = true;

        const actionLabel =
          action.type === "click"
            ? `Click "${action.targetPrompt}"`
            : `Type "${redactText(action.text, { maxLength: 40 })}" into "${action.targetPrompt}"`;

        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "act",
          status: hasSevereSignal ? "failed" : "passed",
          hitBy: located.hitBy,
          title: actionLabel,
          actionSummary: `${actionLabel} via ${located.hitBy}${located.semanticLocator?.playwrightLocator ? ` (${located.semanticLocator.playwrightLocator})` : ""}`,
          rationale: action.rationale,
          routeOrScreen: safeRoute(afterObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          logicalPoint: located.point,
          searchAreaRect: located.searchAreaRect,
          targetRect: located.targetRect,
          semanticLocator: located.semanticLocator,
          beforeFrame: bufferFromBase64(beforeObs.screenshotBase64),
          afterFrame: bufferFromBase64(afterObs.screenshotBase64),
          a11ySnapshot: afterA11y ?? a11ySnapshot,
          tokenCostUsd: actionCost,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);

        recipeSteps.push({
          intent: actionLabel,
          action: action.type,
          ...(located.semanticLocator ? { semanticLocator: located.semanticLocator } : {}),
          logicalPoint: located.point,
        });
        history.push(truncateActionOutput(`${actionLabel} -> ${safeRoute(afterObs.urlOrScreen)}`));

        if (hasSevereSignal) {
          this.recordCausalFailure(ctx, {
            flow,
            actionLabel,
            stepSeq: step.seq,
            stepId: step.stepId,
            route: safeRoute(afterObs.urlOrScreen),
            signals: newSignals,
            frame: bufferFromBase64(afterObs.screenshotBase64),
            locatorContext: located.semanticLocator,
            reproSteps: [...history],
            recipeSteps: [...recipeSteps],
          });
        }
        continue;
      }

      if (action.type === "press" || action.type === "scroll") {
        await runWithTakeoverGuard(async () => {
          if (action.type === "press") {
            await surface.keyPress(action.key);
          } else {
            await surface.scroll(
              {
                x: Math.round(beforeObs.logicalSize.width / 2),
                y: Math.round(beforeObs.logicalSize.height / 2),
              },
              { dx: 0, dy: action.direction === "up" ? -action.amountPx : action.amountPx },
            );
          }
        });
        const afterObs = await runWithTakeoverGuard(() =>
          surface.observe({ includeFrame: ctx.setup.saveFrames }),
        );
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const label =
          action.type === "press"
            ? `Press ${action.key}`
            : `Scroll ${action.direction} ${action.amountPx}px`;
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "act",
          status: newSignals.some((s) => s.severity === "blocker") ? "failed" : "passed",
          hitBy: "plan",
          title: label,
          actionSummary: label,
          rationale: action.rationale,
          routeOrScreen: safeRoute(afterObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          beforeFrame: bufferFromBase64(beforeObs.screenshotBase64),
          afterFrame: bufferFromBase64(afterObs.screenshotBase64),
          tokenCostUsd: actionCost,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);
        history.push(label);
      }
    }

    return flowFailed ? "failed" : "passed";
  }

  private recordCausalFailure(
    ctx: TesterRunContext,
    input: {
      readonly flow: PlannedFlow;
      readonly actionLabel: string;
      readonly stepSeq: number;
      readonly stepId: string;
      readonly route: string;
      readonly signals: ReadonlyArray<OracleSignal>;
      readonly frame: Buffer | null;
      readonly locatorContext: BugTicket["locatorContext"];
      readonly reproSteps: ReadonlyArray<string>;
      readonly recipeSteps: VerificationRecipe["steps"];
    },
  ): void {
    const primary = input.signals[0];
    if (!primary) return;
    ctx.recordFinding({
      causalKey: primary.causalKey,
      title: `${input.actionLabel}: ${primary.message}`,
      summary: primary.detail,
      category: "app_defect",
      severity: primary.severity,
      confidence: "confirmed",
      expected: input.flow.expectedAssertion,
      actual: primary.message,
      routeOrScreen: input.route,
      reproSteps: input.reproSteps,
      stepSeq: input.stepSeq,
      stepId: input.stepId,
      frame: input.frame,
      signals: input.signals,
      locatorContext: input.locatorContext,
      verificationRecipe: {
        routeOrScreen: input.route,
        viewportPreset: input.flow.viewport,
        steps: input.recipeSteps,
        expectedAssertion: input.flow.expectedAssertion,
        expectedAbsentSignals: input.signals.map((s) => s.causalKey),
      },
    });
  }

  private promoteOracleSignals(
    ctx: TesterRunContext,
    signals: ReadonlyArray<OracleSignal>,
  ): void {
    for (const sig of signals) {
      if (sig.severity !== "blocker" && sig.severity !== "high" && sig.kind !== "layout_overflow" && sig.kind !== "broken_image") {
        continue;
      }
      ctx.recordFinding({
        causalKey: sig.causalKey,
        title: sig.message,
        summary: sig.detail,
        category: "app_defect",
        severity: sig.severity,
        confidence: "confirmed",
        expected: "Page renders and executes without errors or broken layout.",
        actual: sig.message,
        routeOrScreen: sig.routeOrScreen,
        reproSteps: [`Open ${ctx.setup.url}`, `Navigate to ${sig.routeOrScreen}`],
        stepSeq: sig.stepSeq,
        signals: [sig],
        verificationRecipe: {
          routeOrScreen: sig.routeOrScreen,
          viewportPreset: ctx.setup.viewport === "mobile-web" ? "mobile-web" : "desktop",
          steps: [],
          expectedAssertion: `No ${sig.kind} on ${sig.routeOrScreen}`,
          expectedAbsentSignals: [sig.causalKey],
        },
      });
    }
  }
}
