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
    displayName: "AI tester",
    description:
      "Hybrid Vision + Semantic AI tester with 4-tier locator caching, live overlays, multi-signal oracle, and human takeover.",
    // Phones and native desktop apps join once their screens reach the model.
    supportedSurfaces: ["web", "mobile-web", "electron", "tauri"],
    supportsAI: true,
    supportsDeterministic: false,
    supportsLiveView: true,
    supportsLivePause: true,
    supportsTakeover: true,
    supportsVisionOverlay: true,
    supportsAsyncCloud: false,
    supportsRemoteCancel: false,
    card: {
      summary: "Uses the app like a person and tells you what broke",
      needsModel: true,
      watchMode: "live",
      goals: ["diff-sweep", "goal", "exploratory"],
      limits: ["steps", "cost"],
    },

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
            providerLabel: "AI tester",
            executionMode: setup.runMode,
            setupReason: "Enter the address of a running app, such as http://localhost:3000.",
            setupAction: "Choose an app or enter its address.",
            blockedBy: "app",
            mediaMode: "live",
            controls: ["pause", "takeover"],
            evidenceKinds: ["frames", "a11y", "console", "network"],
            exportFormats: ["playwright", "vision-yaml"],
            supportsVisionOverlay: true,
            supportsKnownStepTotal: false,
          };
        }
        if (
          !isLoopbackOrigin(origin) &&
          !setup.allowedOrigins.includes(origin) &&
          !setup.observationOnly
        ) {
          return {
            ready: false,
            targetLabel: origin,
            providerLabel: "AI tester",
            executionMode: setup.runMode,
            setupReason: `${origin} isn't on this computer, so you need to allow it first.`,
            setupAction: "Allow testing on this site, or choose Look only.",
            blockedBy: "app",
            mediaMode: "live",
            controls: ["pause", "takeover"],
            evidenceKinds: ["frames", "a11y", "console", "network"],
            exportFormats: ["playwright", "vision-yaml"],
            supportsVisionOverlay: true,
            supportsKnownStepTotal: false,
          };
        }
      }

      const phone = setup.surfaceKind === "ios" || setup.surfaceKind === "android";
      if (phone && !setup.appId?.trim()) {
        return {
          ready: false,
          targetLabel: setup.deviceId || setup.surfaceKind,
          providerLabel: "AI tester",
          executionMode: setup.runMode,
          setupReason: "Say which app on the phone to test.",
          setupAction: null,
          blockedBy: "app",
          mediaMode: "live",
          controls: ["pause", "takeover"],
          evidenceKinds: ["frames", "a11y"],
          exportFormats: [],
          supportsVisionOverlay: true,
          supportsKnownStepTotal: false,
        };
      }

      return {
        ready: true,
        targetLabel: setup.url || setup.deviceId || setup.surfaceKind,
        providerLabel: "AI tester",
        executionMode:
          setup.runMode === "diff-sweep"
            ? "Recent changes"
            : setup.runMode === "exploratory"
              ? "Looking around"
              : "Your goal",
        setupReason: null,
        setupAction: null,
        mediaMode: "live",
        controls: ["pause", "takeover"],
        evidenceKinds: ["frames", "a11y", "console", "network", "dom-audit"],
        exportFormats: ["playwright", "vision-yaml"],
        supportsVisionOverlay: true,
        supportsKnownStepTotal: false,
      };
    },

    async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
      return agent.execute(ctx);
    },
  };
}
