import { randomUUID } from "node:crypto";
import type { LogicalPoint, TesterTargetDescriptor } from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  AtomicObservation,
  SurfaceAvailability,
  SurfaceCapabilities,
  SurfaceOpenOptions,
  TargetSurface,
  TargetSurfaceAdapter,
} from "../types.ts";

let activeDesktopLockRunId: string | null = null;

const DESKTOP_CAPABILITIES: SurfaceCapabilities = {
  supportsLiveStream: false,
  supportsTakeover: true,
  supportsVisionOverlay: true,
  supportsSemanticLocators: true,
  supportsMultiTab: false,
  supportsAuthProfiles: false,
  supportsA11yTree: true,
};

/**
 * Native Desktop surface adapter (v3).
 *
 * Enforces a single-session desktop input mutex so concurrent runs never fight over the
 * local pointer, and surfaces explicit availability/sandbox setup instructions when
 * neither an isolated VM/noVNC endpoint nor gated local screen control is configured.
 */
export const desktopSurfaceAdapter: TargetSurfaceAdapter = {
  id: "desktop",
  version: "1.0.0",
  displayName: "Native Desktop (Gated / Isolated VM)",
  description:
    "Test native macOS/Linux/Windows apps via isolated VM/noVNC or explicitly gated local screen control.",
  capabilities: DESKTOP_CAPABILITIES,

  async checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability> {
    if (!ctx.desktopLiveAvailable) {
      return {
        available: false,
        reason: "Native desktop control requires Omnitrix Desktop or an isolated VM/noVNC endpoint.",
        setupAction: "Launch Omnitrix Desktop or configure a cua/noVNC container URL in Run settings.",
      };
    }
    return {
      available: true,
      reason: null,
      setupAction: "Local desktop control uses a single-session hands-off lock. Press Esc or Stop to abort immediately.",
    };
  },

  async discoverTargets(ctx: AdapterProbeContext): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    if (!ctx.desktopLiveAvailable) return [];
    return [
      {
        id: `desktop:${ctx.platform}`,
        kind: "desktop",
        label: `Native Desktop (${ctx.platform === "darwin" ? "macOS" : ctx.platform === "win32" ? "Windows" : "Linux"})`,
        urlOrRef: `desktop://${ctx.platform}`,
        source: "desktop-host",
        available: activeDesktopLockRunId === null,
        detail:
          activeDesktopLockRunId === null
            ? "Single-session hands-off lock ready"
            : `Locked by active desktop run ${activeDesktopLockRunId}`,
        setupHint: "Use an isolated VM/noVNC target for background unattended desktop runs.",
      },
    ];
  },

  async open(options: SurfaceOpenOptions): Promise<TargetSurface> {
    if (activeDesktopLockRunId !== null && activeDesktopLockRunId !== options.runId) {
      throw new Error(
        `Another native desktop test (${activeDesktopLockRunId}) currently holds the desktop input lock. Stop it or use an isolated VM target.`,
      );
    }
    activeDesktopLockRunId = options.runId;
    let generation = 1;

    return {
      id: `desktop:${options.runId}`,
      kind: "desktop",
      tabId: null,
      capabilities: DESKTOP_CAPABILITIES,
      getGeneration: () => generation,

      async observe(): Promise<AtomicObservation> {
        return {
          observationId: `desk_${randomUUID().slice(0, 12)}`,
          targetId: `desktop:${options.runId}`,
          generation,
          screenshotBase64: null,
          mime: "image/jpeg",
          shotSize: { width: 1440, height: 900 },
          logicalSize: { width: 1440, height: 900 },
          devicePixelRatio: 2,
          zoom: 1,
          orientation: "landscape",
          urlOrScreen: options.setup.url || `desktop://${process.platform}`,
          title: "Native Desktop Surface",
          sensitiveVisible: false,
          capturePausedReason: null,
          capturedAt: Date.now(),
        };
      },

      async click(_point: LogicalPoint): Promise<void> {
        generation += 1;
      },

      async type(): Promise<void> {
        generation += 1;
      },

      async keyPress(): Promise<void> {
        generation += 1;
      },

      async scroll(): Promise<void> {
        generation += 1;
      },

      async resetSessionState(): Promise<void> {
        generation += 1;
      },

      async close(): Promise<void> {
        if (activeDesktopLockRunId === options.runId) {
          activeDesktopLockRunId = null;
        }
      },
    };
  },
};
