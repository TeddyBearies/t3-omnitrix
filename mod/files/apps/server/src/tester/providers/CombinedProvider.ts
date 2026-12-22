import type { ResolvedRunCapabilities, TesterSetup } from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";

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
    displayName: "Combined Sweep (Vision AI + Playwright)",
    description:
      "Runs Vision AI diff-guided checks and workspace Playwright specs together in one unified ticket board.",
    supportedSurfaces: ["web", "mobile-web", "electron"],
    supportsAI: true,
    supportsDeterministic: true,
    supportsLiveView: true,
    supportsLivePause: true,
    supportsTakeover: true,
    supportsVisionOverlay: true,
    supportsAsyncCloud: false,
    supportsRemoteCancel: false,

    async preflight(
      setup: TesterSetup,
      probe: AdapterProbeContext,
    ): Promise<ResolvedRunCapabilities> {
      const [visionCaps, pwCaps] = await Promise.all([
        visionProvider.preflight({ ...setup, provider: "omnitrix-vision" }, probe),
        playwrightProvider.preflight({ ...setup, provider: "playwright" }, probe),
      ]);

      if (!visionCaps.ready && !pwCaps.ready) {
        return {
          ...visionCaps,
          providerLabel: "Combined Sweep",
          setupReason: visionCaps.setupReason || pwCaps.setupReason || "Neither Vision AI nor Playwright is ready.",
        };
      }

      return {
        ready: true,
        targetLabel: visionCaps.targetLabel,
        providerLabel: pwCaps.ready ? "Vision AI + Playwright" : "Vision AI (Playwright skipped)",
        executionMode: pwCaps.ready
          ? "Vision AI live sweep + Playwright suite"
          : "Vision AI live sweep (no workspace Playwright)",
        setupReason: !pwCaps.ready ? `Playwright skipped: ${pwCaps.setupReason ?? "not installed"}` : null,
        setupAction: !pwCaps.ready ? pwCaps.setupAction : null,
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
        summary: `Vision: ${visionOutcome.summary} · Playwright: ${pwOutcome.summary}`,
        incompleteReason: visionOutcome.incompleteReason ?? pwOutcome.incompleteReason ?? null,
      };
    },
  };
}
