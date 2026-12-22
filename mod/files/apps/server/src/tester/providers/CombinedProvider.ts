import type { ResolvedRunCapabilities, TesterSetup } from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";
import { PLAYWRIGHT_MODE_FIELD } from "./PlaywrightProvider.ts";

/**
 * Combined Diff Sweep provider: composes Vision AI exploration/verification and
 * workspace Playwright specs in a single session with separate attempt IDs and
 * one unified deduplicated ticket board.
 */
export function createCombinedProvider(
  visionProvider: TesterProviderAdapter,
  playwrightProvider: TesterProviderAdapter,
): TesterProviderAdapter {
  return {
    id: "combined",
    version: "2.0.0",
    displayName: "AI tester and Playwright",
    description: "Runs the AI tester on what changed, then this project's Playwright specs.",
    supportedSurfaces: ["web", "mobile-web", "electron"],
    supportsAI: true,
    supportsDeterministic: true,
    supportsLiveView: true,
    supportsLivePause: true,
    supportsTakeover: true,
    supportsVisionOverlay: true,
    supportsAsyncCloud: false,
    supportsRemoteCancel: false,
    card: {
      summary: "The AI explores, then your Playwright tests run. One bug list",
      needsModel: true,
      watchMode: "live",
      goals: ["diff-sweep", "goal", "exploratory", "regression-suite"],
      limits: ["steps", "cost"],
      setupFields: [PLAYWRIGHT_MODE_FIELD],
    },

    async preflight(
      setup: TesterSetup,
      probe: AdapterProbeContext,
    ): Promise<ResolvedRunCapabilities> {
      const [visionCaps, pwCaps] = await Promise.all([
        visionProvider.preflight({ ...setup, provider: "omnitrix-vision" }, probe),
        playwrightProvider.preflight({ ...setup, provider: "playwright" }, probe),
      ]);

      if (!visionCaps.ready || !pwCaps.ready) {
        return {
          ...visionCaps,
          ready: false,
          providerLabel: "AI tester and Playwright",
          setupReason: visionCaps.setupReason ?? pwCaps.setupReason,
          setupAction: visionCaps.setupAction ?? pwCaps.setupAction,
        };
      }

      return {
        ready: true,
        targetLabel: visionCaps.targetLabel,
        providerLabel: "AI tester and Playwright",
        executionMode: "AI tester, then Playwright",
        setupReason: null,
        setupAction: null,
        mediaMode: "live",
        controls: ["pause", "takeover"],
        evidenceKinds: ["frames", "a11y", "console", "network", "screenshots", "trace"],
        exportFormats: ["playwright", "vision-yaml"],
        supportsVisionOverlay: true,
        supportsKnownStepTotal: false,
      };
    },

    async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
      const visionCtx: TesterRunContext = {
        ...ctx,
        attemptId: `${ctx.attemptId}:vision`,
        setup: { ...ctx.setup, provider: "omnitrix-vision" },
      };
      const visionOutcome = await visionProvider.run(visionCtx);

      if (ctx.signal.aborted) return visionOutcome;

      // Run workspace Playwright if available in this project
      let pwOutcome: ProviderRunOutcome | null = null;
      try {
        const pwCtx: TesterRunContext = {
          ...ctx,
          attemptId: `${ctx.attemptId}:playwright`,
          setup: { ...ctx.setup, provider: "playwright" },
        };
        pwOutcome = await playwrightProvider.run(pwCtx);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/not installed|Install @playwright\/test/i.test(msg)) {
          ctx.recordStep({
            loopIndex: ctx.loopIndex,
            attemptId: `${ctx.attemptId}:playwright`,
            phase: "notice",
            status: "skipped",
            title: "Playwright part skipped",
            actionSummary: msg,
          });
        }
      }

      if (!pwOutcome) return visionOutcome;

      return {
        completedChecks: visionOutcome.completedChecks + pwOutcome.completedChecks,
        passedChecks: visionOutcome.passedChecks + pwOutcome.passedChecks,
        failedChecks: visionOutcome.failedChecks + pwOutcome.failedChecks,
        blockedChecks: visionOutcome.blockedChecks + pwOutcome.blockedChecks,
        skippedChecks: visionOutcome.skippedChecks + pwOutcome.skippedChecks,
        summary: `AI tester: ${visionOutcome.summary}. Playwright: ${pwOutcome.summary}`,
        incompleteReason: visionOutcome.incompleteReason ?? pwOutcome.incompleteReason ?? null,
      };
    },
  };
}
