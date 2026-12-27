import { join } from "node:path";
import type { Page } from "playwright-core";
import type {
  BugTicket,
  LogicalPoint,
  LogicalRect,
  OracleSignal,
  VerificationRecipe,
} from "@t3tools/contracts";
import { sleepAbortable } from "../LoopController.ts";
import { OracleSidecar } from "../OracleSidecar.ts";
import { extractAllowedOrigin, redactText } from "../secretMask.ts";
import { StaleScreenError } from "../surfaces/WebSurface.ts";
import { SurfaceBlockedError } from "../types.ts";
import type {
  AtomicObservation,
  ProviderRunOutcome,
  TargetSurface,
  TesterRunContext,
} from "../types.ts";
import { drawsItsOwnScreen, seesInPicture } from "./pictureCheck.ts";
import { readScreenText, showsText } from "./screenText.ts";
import { computeFrameSampleSignature, computeVisualDelta, rectCenter } from "./imagePreprocess.ts";
import { ModelReplyError, resolveElementWaterfall } from "./locateProtocol.ts";
import {
  LOOK_ONLY_BLOCKED,
  planNextAction,
  synthesizeRunFlows,
  shortTitle,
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
/** How many times in a row it may miss before a check gives up. */
const MAX_MISSES = 3;
/** Long enough to see where the pointer is going before it clicks. */
const POINTER_TRAVEL_MS = 350;
const RETRY_NAVIGATION_MS = 1_000;
/** How long a check's result stays on screen before the next one starts. */
const RESULT_HOLD_MS = 700;

/** Lost connections that a dev server causes while it restarts. */
const CONNECTION_HICCUP =
  /net::ERR_(CONNECTION_RESET|SOCKET_NOT_CONNECTED|NETWORK_CHANGED|EMPTY_RESPONSE)/;

/** Nothing on the page can be tried again once its browser is gone. */
function isBrowserGone(error: unknown): boolean {
  return error instanceof Error && /has been closed|Target closed|crashed/i.test(error.message);
}

function sameControl(a: VisibleControlInfo, b: VisibleControlInfo): boolean {
  return a.role === b.role && a.label === b.label && a.testId === b.testId;
}

/** The one control that is still the same after the page changed, or null when that's a guess. */
function findAgain(
  before: ReadonlyArray<VisibleControlInfo>,
  now: ReadonlyArray<VisibleControlInfo>,
  aim: LogicalPoint,
): VisibleControlInfo | null {
  const target = before.find(
    ({ rect }) =>
      aim.x >= rect.left &&
      aim.x <= rect.left + rect.width &&
      aim.y >= rect.top &&
      aim.y <= rect.top + rect.height,
  );
  if (!target) return null;
  const matches = now.filter((control) => sameControl(control, target));
  return matches.length === 1 ? matches[0]! : null;
}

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
        .map((el: any) =>
          String(el.innerText || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 100),
        )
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
          const piece = String(node.textContent || "")
            .trim()
            .replace(/\s+/g, " ");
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
        const testId =
          el.getAttribute("data-testid") || el.getAttribute("data-test-id") || undefined;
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

function spendingLimitMessage(ctx: TesterRunContext): string {
  return `Stopped at your $${ctx.setup.maxCostUsd.toFixed(2)} spending limit.`;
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
    ctx.setChecks(flows);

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
          await ctx.requestTakeover("user_requested", "You're in control of the app.", false);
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
          incompleteReason = spendingLimitMessage(ctx);
          blockedChecks += 1;
          break;
        }

        ctx.setPhaseDetail(flow.title);
        ctx.setCheckResult(flow.id, "running");
        const reportStopped = (reason: string) => {
          incompleteReason ??= reason;
          const step = ctx.recordStep({
            loopIndex: ctx.loopIndex,
            attemptId: ctx.attemptId,
            flowId: flow.id,
            flowTitle: flow.title,
            phase: "notice",
            status: "skipped",
            title: "This check didn't finish",
            actionSummary: reason,
            routeOrScreen: safeRoute(ctx.setup.url),
          });
          currentStepSeq = step.seq;
        };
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
          else {
            blockedChecks += 1;
            reportStopped(
              `Used all ${ctx.setup.stepLimit} steps before finishing "${flow.title}".`,
            );
          }
          ctx.setCheckResult(flow.id, outcome);
          if (outcome !== "blocked") await sleepAbortable(RESULT_HOLD_MS, ctx.signal);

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
          const isConnectivity = /ECONNREFUSED|net::ERR_|page\.goto.*timeout/i.test(msg);
          ctx.setCheckResult(flow.id, "blocked");
          reportStopped(
            isConnectivity
              ? `${ctx.setup.url} isn't responding.`
              : redactText(msg, { maxLength: 300 }),
          );
          // The app being down, or a spending limit, ends every remaining check too.
          if (!ctx.setup.continueOnError || isConnectivity || ctx.isCostBudgetExceeded()) break;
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
    if (
      ctx.loopIndex >= 2 &&
      (ctx.priorOpenTickets.length > 0 || ctx.priorFixedTickets.length > 0)
    ) {
      const flows: PlannedFlow[] = [];
      const expectedText =
        (ctx.setup.checks?.length ?? 0) <= 1 ? ctx.setup.expectedText.trim() : "";
      for (const ticket of ctx.priorOpenTickets.slice(0, 6)) {
        const viewports = ticket.viewports ?? [
          ticket.verificationRecipe?.viewportPreset ??
            (ctx.setup.viewport === "mobile-web" ? "mobile-web" : "desktop"),
        ];
        const flow = {
          retests: ticket.fingerprint,
          title: `Is it fixed? ${shortTitle(ticket.title)}`,
          goal: ticket.verificationRecipe
            ? `Re-test fixed bug "${ticket.title}" on ${ticket.verificationRecipe.routeOrScreen}. Steps: ${ticket.verificationRecipe.steps.map((s) => s.intent).join(" -> ")}. Confirm: ${ticket.verificationRecipe.expectedAssertion}`
            : `Re-verify previously reported issue "${ticket.title}" on ${ticket.routeOrScreen}. Expected: ${ticket.expected}`,
          expectedAssertion: ticket.verificationRecipe?.expectedAssertion ?? ticket.expected,
          requiresAction: true,
          expectedText,
        };
        for (const viewport of viewports) {
          const both = viewports.length > 1;
          flows.push({
            ...flow,
            id: `verify:${ticket.fingerprint}${both ? `:${viewport}` : ""}`,
            title: both
              ? `${flow.title} (${viewport === "desktop" ? "desktop" : "phone"})`
              : flow.title,
            viewport,
          });
        }
      }
      // Regression guard on previously fixed tickets
      for (const fixed of ctx.priorFixedTickets.slice(0, 4)) {
        flows.push({
          id: `regress:${fixed.fingerprint}`,
          retests: fixed.fingerprint,
          title: `Still fixed? ${shortTitle(fixed.title)}`,
          goal: `Confirm previously fixed issue "${fixed.title}" remains fixed on ${fixed.routeOrScreen}.`,
          expectedAssertion: fixed.verificationRecipe?.expectedAssertion ?? fixed.expected,
          requiresAction: true,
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
        const open = () => surface.navigate!(targetUrl);
        await open().catch(async (error: unknown) => {
          if (!CONNECTION_HICCUP.test(String(error))) throw error;
          await sleepAbortable(RETRY_NAVIGATION_MS, ctx.signal);
          await open();
        });
      }
    });

    const history: string[] = [];
    const recipeSteps: Array<VerificationRecipe["steps"][number]> = [];
    let prevSig: Uint8Array | null = null;
    let stuckCount = 0;
    let flowFailed = false;
    // Set when the app broke under this flow's own action: a missed goal after that is that bug.
    let crash: { readonly causalKey: string; readonly route: string } | null = null;
    let misses = 0;
    const maxSteps = Math.max(1, ctx.setup.stepLimit);
    /** Notes a miss for the model and looks again, until it has missed too often in a row. */
    const lookAgain = (error: unknown, note: string) => {
      ctx.signal.throwIfAborted();
      misses += 1;
      if (misses > MAX_MISSES || isBrowserGone(error) || error instanceof SurfaceBlockedError) {
        throw error;
      }
      history.push(note);
    };

    for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
      ctx.signal.throwIfAborted();
      if (ctx.isCostBudgetExceeded()) {
        throw new Error(spendingLimitMessage(ctx));
      }

      const signalStartIdx = oracle.getSignals().length;
      const obsStart = Date.now();
      ctx.setActivity("looking", "Looking at the page");
      const beforeObs: AtomicObservation = await runWithTakeoverGuard(() =>
        surface.observe({ includeFrame: true }),
      );
      // A browser tab and a phone are watched live. Anything else is watched in pictures.
      const onPhone = ctx.setup.surfaceKind === "ios" || ctx.setup.surfaceKind === "android";
      if (!surface.tabId && !onPhone && beforeObs.screenshotBase64) {
        ctx.showPicture?.(beforeObs.screenshotBase64);
      }

      // Guard allowed origin
      const currentOrigin = extractAllowedOrigin(beforeObs.urlOrScreen);
      if (currentOrigin && allowedOrigins.size > 0 && !allowedOrigins.has(currentOrigin)) {
        throw new Error(
          `The app went to ${currentOrigin}, which the tester may not visit. Add it under Sites it may visit.`,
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
          title: "Screenshots paused while a password is visible",
          actionSummary:
            beforeObs.capturePausedReason ?? "Paused observation while sensitive field is visible.",
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          logicalSize: beforeObs.logicalSize,
          capturePausedReason: beforeObs.capturePausedReason ?? "Sensitive field visible",
        });
        onStepSeq(step.seq);
        await ctx.requestTakeover(
          "sensitive_input",
          "A password field is on screen, so screenshots are paused. Fill it in yourself, then give control back.",
          true,
        );
        oracle.setPausedForSensitive(false);
        await surface.invalidateRefs?.();
        continue;
      }

      const page = surface.getPage?.();
      // Kept for the checks below: the screen may change by itself while the model is thinking.
      const judgedText = await readScreenText(surface);
      const a11ySnapshot = await surface.captureA11ySnapshot?.().catch(() => null);
      if (page) {
        await oracle.auditPage(page);
      }

      // The text may already be on the page at the start, so with a goal it only counts after an action.
      const expectedText = flow.expectedText ?? "";
      const canRead = page !== null && page !== undefined ? true : surface.hasText !== undefined;
      if (expectedText && canRead && (recipeSteps.length > 0 || !flow.requiresAction)) {
        const seen = await (
          page
            ? page.getByText(expectedText, { exact: false }).first().isVisible({ timeout: 400 })
            : surface.hasText!(expectedText)
        ).catch(() => false);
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
            actionSummary: `Verified "${expectedText}" on ${safeRoute(beforeObs.urlOrScreen)}`,
            routeOrScreen: safeRoute(beforeObs.urlOrScreen),
            durationMs: Date.now() - obsStart,
            logicalSize: beforeObs.logicalSize,
            afterFrame: bufferFromBase64(beforeObs.screenshotBase64),
            a11ySnapshot,
            oracleSignalIds: newSignals.map((s) => s.id),
          });
          onStepSeq(step.seq);
          return flowFailed || newSignals.some((s) => s.severity === "blocker")
            ? "failed"
            : "passed";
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
              "Nothing changed after three actions. Take control, or give it a tip.",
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
        : ((await surface.readScreen?.()) ?? { headings: [], visibleText: "", controls: [] });

      // If no goal & smoke check only (step 0 with no configured model needed for basic audit)
      const isInitialSmokeOnly =
        ctx.setup.runMode === "diff-sweep" &&
        !flow.requiresAction &&
        !expectedText &&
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

      if (stepIdx === 0 && ctx.setup.textOnly && (await drawsItsOwnScreen(page, surface))) {
        throw new Error(
          "This screen draws its own picture, with no text to read. Choose a model that can see pictures.",
        );
      }

      const userHint = ctx.consumeTakeoverHint();
      ctx.setActivity("thinking", "Deciding what to do next", { size: beforeObs.logicalSize });
      const planned = await planNextAction({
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
      }).catch((error: unknown) => {
        if (!(error instanceof ModelReplyError)) throw error;
        lookAgain(error, "Your last reply couldn't be read. Reply with one JSON object only.");
        return null;
      });
      if (!planned) continue;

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
        if (!flowFailed) ctx.setActivity("passed", "Check passed");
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
        await ctx.requestTakeover(
          action.reason,
          action.message,
          action.reason === "sensitive_input",
        );
        await surface.invalidateRefs?.();
        continue;
      }

      if (action.type === "report_defect") {
        flowFailed = true;
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        // Judged from a picture alone, a missed goal is worth a look, not proven.
        const proven =
          newSignals.length > 0 ||
          (flow.statedByUser === true &&
            action.failsGoal &&
            !(await drawsItsOwnScreen(page, surface)));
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
        const missedGoal = action.failsGoal && flow.statedByUser === true;
        const cause = missedGoal && !flow.retests ? crash : null;
        ctx.recordFinding({
          causalKey:
            cause?.causalKey ??
            (missedGoal
              ? `goal:${flow.goal}`
              : `defect:${safeRoute(beforeObs.urlOrScreen)}:${action.title}`),
          fingerprint: action.failsGoal ? flow.retests : undefined,
          title: action.title,
          summary: action.actual,
          category: proven ? "app_defect" : "visual_ux",
          severity: action.severity,
          confidence: proven ? "confirmed" : "suspected",
          expected: action.expected,
          actual: action.actual,
          routeOrScreen: cause?.route ?? safeRoute(beforeObs.urlOrScreen),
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
        const expected = expectedText || action.expectedText || "";
        ctx.setActivity("checking", shortTitle(`Checking: ${action.assertion}`, 80));
        let verified = true;
        // Seen if it was there when the model looked. Otherwise it gets a moment to appear.
        if (expected && !showsText(judgedText, expected)) {
          if (page) {
            verified = await page
              .getByText(expected, { exact: false })
              .first()
              .waitFor({ state: "visible", timeout: 3_500 })
              .then(
                () => true,
                () => false,
              );
          } else if (surface.hasText) {
            verified = await surface.hasText(expected);
          }
        }
        // A game or canvas paints its own text, so a miss is looked for in the picture too.
        const fromPicture = !verified && (await drawsItsOwnScreen(page, surface));
        let shown = beforeObs;
        if (fromPicture) {
          const look = async (observation: AtomicObservation) => {
            if (ctx.setup.textOnly || !observation.screenshotBase64) {
              throw new Error(
                `Couldn't check for "${expected}": this screen draws its own text, and there's no picture to read it from.`,
              );
            }
            const looked = await seesInPicture({
              text: expected,
              observation,
              askModel: (req) => ctx.askModel(req),
            });
            actionCost += looked.costUsd;
            return looked.visible;
          };
          // The picture the model judged first, then a new one for text that came late.
          verified = await look(beforeObs);
          if (!verified) {
            const later = await runWithTakeoverGuard(() => surface.observe({ includeFrame: true }));
            if (later.screenshotBase64 !== beforeObs.screenshotBase64) {
              shown = later;
              verified = await look(later);
            }
          }
        }
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "assert",
          status: verified ? "passed" : "failed",
          title: verified
            ? `Verified: ${action.assertion}`
            : `Assertion failed: ${action.assertion}`,
          actionSummary: expected
            ? verified
              ? fromPicture
                ? `Saw "${expected}" in the picture; this screen draws its own text`
                : `Confirmed visible text "${expected}"`
              : `Expected text "${expected}" not visible`
            : action.assertion,
          rationale: action.rationale,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          durationMs: Date.now() - obsStart,
          logicalSize: beforeObs.logicalSize,
          afterFrame: bufferFromBase64(shown.screenshotBase64),
          a11ySnapshot,
          tokenCostUsd: actionCost,
          oracleSignalIds: newSignals.map((s) => s.id),
        });
        onStepSeq(step.seq);
        if (!verified) {
          flowFailed = true;
          const cause = flow.statedByUser && !flow.retests ? crash : null;
          ctx.recordFinding({
            causalKey:
              cause?.causalKey ??
              `assert:${safeRoute(beforeObs.urlOrScreen)}:${
                flow.statedByUser ? expected || flow.goal : action.assertion
              }`,
            fingerprint: flow.retests,
            title: `Assertion failed: ${action.assertion}`,
            summary: expected
              ? `Expected "${expected}" to be visible on ${safeRoute(beforeObs.urlOrScreen)}.`
              : action.assertion,
            category: fromPicture ? "visual_ux" : "app_defect",
            severity: "high",
            confidence: fromPicture ? "suspected" : "confirmed",
            expected: expected ? `Visible text "${expected}"` : action.assertion,
            actual: expected ? `"${expected}" did not appear.` : "Assertion did not hold.",
            routeOrScreen: cause?.route ?? safeRoute(beforeObs.urlOrScreen),
            reproSteps: [...history.slice(-6), `Assert: ${action.assertion}`],
            stepSeq: step.seq,
            stepId: step.stepId,
            frame: bufferFromBase64(shown.screenshotBase64),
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
        if (!flowFailed) ctx.setActivity("passed", shortTitle(`Passed: ${action.assertion}`, 80));
        return flowFailed ? "failed" : "passed";
      }

      // Enforced here, not only asked for in the prompt: look only means nothing on the page changes.
      if (ctx.setup.observationOnly && LOOK_ONLY_BLOCKED.has(action.type)) {
        const refused = `Didn't ${action.type}: this test may only look`;
        const step = ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          flowId: flow.id,
          flowTitle: flow.title,
          phase: "notice",
          status: "skipped",
          title: refused,
          actionSummary: refused,
          rationale: action.rationale,
          routeOrScreen: safeRoute(beforeObs.urlOrScreen),
          tokenCostUsd: actionCost,
        });
        onStepSeq(step.seq);
        history.push(`${refused}. Use scroll, verify, report_defect or done.`);
        continue;
      }

      // Execute interactive actions (`click`, `type`, `press`, `scroll`) with 4-tier Locate waterfall
      if (action.type === "click" || action.type === "type") {
        const doing =
          action.type === "click"
            ? `Clicking ${action.targetPrompt}`
            : `Typing into ${action.targetPrompt}`;
        const located = await resolveElementWaterfall(
          {
            prompt: action.targetPrompt,
            route: safeRoute(beforeObs.urlOrScreen),
            observation: beforeObs,
            deepLocate: ctx.setup.deepLocate,
            planRect: action.type === "click" ? (action.targetRect ?? null) : null,
            semanticHint: action.targetPrompt,
            domControls: domState.controls,
          },
          {
            surface,
            cache: this.cache,
            askModel: (req) => ctx.askModel({ ...req, role: "locate" }),
          },
        ).catch((error: unknown) => {
          if (!(error instanceof ModelReplyError)) throw error;
          lookAgain(error, `Couldn't find "${action.targetPrompt}" on screen. Try something else.`);
          return null;
        });
        if (!located) continue;
        actionCost += located.estimatedCostUsd;

        ctx.setPhaseDetail(
          action.type === "click"
            ? `Click ${action.targetPrompt}`
            : `Type into ${action.targetPrompt}`,
        );

        const pointAt = async (point: LogicalPoint) => {
          ctx.setActivity(action.type === "click" ? "clicking" : "typing", doing, {
            point,
            size: beforeObs.logicalSize,
          });
          await sleepAbortable(POINTER_TRAVEL_MS, ctx.signal);
        };
        const act = (point: LogicalPoint, locator: string | undefined, generation: number) =>
          runWithTakeoverGuard(async () => {
            const aimed = { expectedGeneration: generation };
            if (locator && surface.clickSemantic) {
              await surface.clickSemantic(locator, aimed).catch(() => surface.click(point, aimed));
            } else {
              await surface.click(point, aimed);
            }
            if (action.type === "type") await surface.type(action.text, { clear: action.clear });
          });

        try {
          await pointAt(located.point);
          await act(
            located.point,
            located.semanticLocator?.playwrightLocator,
            beforeObs.generation,
          ).catch(async (error: unknown) => {
            if (!(error instanceof StaleScreenError) || !page) throw error;
            // Thinking takes long enough for a page to reload. The same control may just have moved.
            const generation = surface.getGeneration();
            const now = await readVisibleControls(page, allowedOrigins);
            const again = findAgain(domState.controls, now.controls, located.point);
            if (!again) throw error;
            const point = rectCenter(again.rect);
            await pointAt(point);
            await act(point, undefined, generation);
          });
          misses = 0;
        } catch (error) {
          lookAgain(
            error,
            error instanceof StaleScreenError
              ? `The page changed before "${action.targetPrompt}" could be used. This is how it looks now.`
              : `Couldn't use "${action.targetPrompt}". It may be covered or gone. Try another way.`,
          );
          // The page moved, not the test, so this doesn't use up one of its steps.
          if (error instanceof StaleScreenError) stepIdx -= 1;
          continue;
        }

        // Allow brief settle for network/render signals
        if (page) {
          await page.waitForLoadState("networkidle", { timeout: 1_500 }).catch(() => {});
          await oracle.auditPage(page);
        }
        const afterObs = await runWithTakeoverGuard(() => surface.observe({ includeFrame: true }));
        const afterA11y = await surface.captureA11ySnapshot?.().catch(() => null);
        const newSignals = oracle.getSignalsSince(signalStartIdx);
        const hasSevereSignal = newSignals.some(
          (s) => s.severity === "blocker" || s.severity === "high",
        );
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
          const first = newSignals[0];
          if (first) crash = { causalKey: first.causalKey, route: safeRoute(afterObs.urlOrScreen) };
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
        const middle = {
          x: Math.round(beforeObs.logicalSize.width / 2),
          y: Math.round(beforeObs.logicalSize.height / 2),
        };
        if (action.type === "press") ctx.setActivity("pressing", `Pressing ${action.key}`);
        else {
          ctx.setActivity("scrolling", `Scrolling ${action.direction}`, {
            point: middle,
            size: beforeObs.logicalSize,
          });
        }
        await runWithTakeoverGuard(async () => {
          if (action.type === "press") {
            await surface.keyPress(action.key);
          } else {
            await surface.scroll(middle, {
              dx: 0,
              dy: action.direction === "up" ? -action.amountPx : action.amountPx,
            });
          }
        });
        const afterObs = await runWithTakeoverGuard(() => surface.observe({ includeFrame: true }));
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
        misses = 0;
        history.push(label);
      }
    }

    // Out of steps without a verdict. That is unfinished, not a pass.
    return flowFailed ? "failed" : "blocked";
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

  private promoteOracleSignals(ctx: TesterRunContext, signals: ReadonlyArray<OracleSignal>): void {
    for (const sig of signals) {
      if (
        sig.severity !== "blocker" &&
        sig.severity !== "high" &&
        sig.kind !== "layout_overflow" &&
        sig.kind !== "broken_image"
      ) {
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
