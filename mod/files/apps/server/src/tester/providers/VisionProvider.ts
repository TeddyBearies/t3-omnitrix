import type { ResolvedRunCapabilities, TesterSetup } from "@t3tools/contracts";
import { extractAllowedOrigin, isLoopbackOrigin } from "../secretMask.ts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";
import { OmnitrixVisionAgent } from "../vision/OmnitrixVisionAgent.ts";

export function createVisionProvider(cacheDir?: string): TesterProviderAdapter {
  const agent = new OmnitrixVisionAgent(cacheDir);

  return {
    id: "omnitrix-vision",
    version: "2.0.0",
    displayName: "Vision AI (Omnitrix Native)",
    description:
      "Hybrid Vision + Semantic AI tester with 4-tier locator caching, live overlays, multi-signal oracle, and human takeover.",
    supportedSurfaces: ["web", "mobile-web", "electron", "tauri", "ios", "android", "desktop"],
    supportsAI: true,
    supportsDeterministic: false,
    supportsLiveView: true,
    supportsLivePause: true,
    supportsTakeover: true,
    supportsVisionOverlay: true,
    supportsAsyncCloud: false,
    supportsRemoteCancel: false,

    async preflight(
      setup: TesterSetup,
      _probe: AdapterProbeContext,
    ): Promise<ResolvedRunCapabilities> {
      const needsHttpUrl =
        setup.surfaceKind === "web" ||
        setup.surfaceKind === "mobile-web" ||
        setup.surfaceKind === "electron" ||
        setup.surfaceKind === "tauri";

      if (needsHttpUrl) {
        const origin = extractAllowedOrigin(setup.url);
        if (!origin) {
          return {
            ready: false,
            targetLabel: setup.url || setup.surfaceKind,
            providerLabel: "Vision AI",
            executionMode: setup.runMode,
            setupReason: "Enter a valid http:// or https:// app URL to start testing.",
            setupAction: "Select a detected dev server or type your local preview URL.",
            mediaMode: "live",
            controls: ["pause", "takeover"],
            evidenceKinds: ["frames", "a11y", "console", "network"],
            exportFormats: ["playwright", "vision-yaml"],
            supportsVisionOverlay: true,
            supportsKnownStepTotal: false,
          };
        }
        if (!isLoopbackOrigin(origin) && !setup.allowedOrigins.includes(origin) && !setup.observationOnly) {
          return {
            ready: false,
            targetLabel: origin,
            providerLabel: "Vision AI",
            executionMode: setup.runMode,
            setupReason: `Non-local target (${origin}) requires explicit origin approval or Observation-only mode.`,
            setupAction: "Enable Observation-only mode or add this origin to Allowed Origins in Run settings.",
            mediaMode: "live",
            controls: ["pause", "takeover"],
            evidenceKinds: ["frames", "a11y", "console", "network"],
            exportFormats: ["playwright", "vision-yaml"],
            supportsVisionOverlay: true,
            supportsKnownStepTotal: false,
          };
        }
      }

      const isMobile = setup.surfaceKind === "ios" || setup.surfaceKind === "android";
      return {
        ready: true,
        targetLabel: setup.url || setup.deviceId || setup.surfaceKind,
        providerLabel: "Vision AI",
        executionMode:
          setup.runMode === "diff-sweep"
            ? "Diff-guided sweep"
            : setup.runMode === "exploratory"
              ? "Exploratory bug hunt"
              : "Goal verification",
        setupReason: null,
        setupAction: null,
        mediaMode: "live",
        controls: ["pause", "takeover"],
        evidenceKinds: ["frames", "a11y", "console", "network", "dom-audit"],
        exportFormats: isMobile ? ["maestro", "vision-yaml"] : ["playwright", "vision-yaml"],
        supportsVisionOverlay: true,
        supportsKnownStepTotal: false,
      };
    },

    async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
      return agent.execute(ctx);
    },
  };
}
