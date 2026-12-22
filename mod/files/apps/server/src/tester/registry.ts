import {
  createDefaultTesterSetup,
  type ResolvedRunCapabilities,
  type TesterAdapterDescriptor,
  type TesterExportFormat,
  type TesterProviderId,
  type TesterSetup,
  type TesterSurfaceKind,
  type TesterTargetDescriptor,
} from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  RegressionExporterAdapter,
  TargetSurfaceAdapter,
  TesterProviderAdapter,
} from "./types.ts";

function unavailable(
  targetLabel: string,
  providerLabel: string,
  setupReason: string,
): ResolvedRunCapabilities {
  return {
    ready: false,
    targetLabel,
    providerLabel,
    executionMode: "unavailable",
    setupReason,
    setupAction: "Choose another tester.",
    mediaMode: "status",
    controls: [],
    evidenceKinds: [],
    exportFormats: [],
    supportsVisionOverlay: false,
    supportsKnownStepTotal: false,
  };
}

/**
 * Pluggable module registry for Omnitrix Tester.
 *
 * Targets (`TargetSurfaceAdapter`), providers (`TesterProviderAdapter`), and
 * exporters (`RegressionExporterAdapter`) register under stable IDs and declare
 * availability + capabilities so the UI renders every adapter uniformly with
 * zero provider-specific panels.
 */
export class TesterAdapterRegistry {
  private readonly surfaces = new Map<TesterSurfaceKind, TargetSurfaceAdapter>();
  private readonly providers = new Map<TesterProviderId, TesterProviderAdapter>();
  private readonly exporters = new Map<TesterExportFormat, RegressionExporterAdapter>();

  registerSurface(adapter: TargetSurfaceAdapter): this {
    this.surfaces.set(adapter.id, adapter);
    return this;
  }

  registerProvider(adapter: TesterProviderAdapter): this {
    this.providers.set(adapter.id, adapter);
    return this;
  }

  registerExporter(adapter: RegressionExporterAdapter): this {
    this.exporters.set(adapter.id, adapter);
    return this;
  }

  getSurface(kind: TesterSurfaceKind): TargetSurfaceAdapter | undefined {
    return this.surfaces.get(kind);
  }

  getProvider(id: TesterProviderId): TesterProviderAdapter | undefined {
    return this.providers.get(id);
  }

  getExporter(id: TesterExportFormat): RegressionExporterAdapter | undefined {
    return this.exporters.get(id);
  }

  listSurfaces(): ReadonlyArray<TargetSurfaceAdapter> {
    return [...this.surfaces.values()];
  }

  listProviders(): ReadonlyArray<TesterProviderAdapter> {
    return [...this.providers.values()];
  }

  listExporters(): ReadonlyArray<RegressionExporterAdapter> {
    return [...this.exporters.values()];
  }

  async discoverTargets(
    probe: AdapterProbeContext,
  ): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    const groups = await Promise.all(
      this.listSurfaces().map((surface) =>
        surface.discoverTargets(probe).catch(() => [] as ReadonlyArray<TesterTargetDescriptor>),
      ),
    );
    return groups.flat();
  }

  async describeAdapters(
    probe: AdapterProbeContext,
  ): Promise<ReadonlyArray<TesterAdapterDescriptor>> {
    const out: TesterAdapterDescriptor[] = [];

    for (const surface of this.listSurfaces()) {
      const status = await surface.checkAvailability(probe).catch((err) => ({
        available: false,
        reason: err instanceof Error ? err.message : "Surface probe failed.",
      }));
      out.push({
        id: surface.id,
        kind: "surface",
        version: surface.version,
        displayName: surface.displayName,
        description: surface.description,
        available: status.available,
        unavailableReason: status.reason,
        supportedSurfaces: [surface.id],
        supportsLiveView: surface.capabilities.supportsLiveStream,
        supportsTakeover: surface.capabilities.supportsTakeover,
        supportsAI: true,
      });
    }

    for (const provider of this.listProviders()) {
      const defaultSetup: TesterSetup = {
        ...createDefaultTesterSetup(probe.discoveredPorts[0]?.url),
        surfaceKind: provider.supportedSurfaces[0] ?? "web",
        provider: provider.id,
      };
      const caps = await provider.preflight(defaultSetup, probe).catch((err) => ({
        ready: false,
        setupReason: err instanceof Error ? err.message : "Provider unavailable.",
        setupAction: null,
      }));
      const { notFinished, ...card } = provider.card ?? {};
      const ready = caps.ready && !notFinished;
      out.push({
        id: provider.id,
        kind: "provider",
        version: provider.version,
        displayName: provider.displayName,
        description: provider.description,
        available: ready,
        unavailableReason: notFinished ?? (caps.ready ? null : caps.setupReason),
        supportedSurfaces: [...provider.supportedSurfaces],
        supportsLiveView: provider.supportsLiveView,
        supportsTakeover: provider.supportsTakeover,
        supportsAI: provider.supportsAI,
        ...card,
        status: notFinished ? "coming-next" : ready ? "ready" : "needs-setup",
        setupAction: notFinished || ready ? null : caps.setupAction,
      });
    }

    for (const exporter of this.listExporters()) {
      out.push({
        id: exporter.id,
        kind: "exporter",
        version: exporter.version,
        displayName: exporter.displayName,
        description: exporter.description,
        available: true,
        unavailableReason: null,
        supportedSurfaces:
          exporter.id === "maestro"
            ? ["ios", "android"]
            : ["web", "mobile-web", "electron", "tauri"],
        supportsLiveView: false,
        supportsTakeover: false,
        supportsAI: false,
      });
    }

    return out;
  }

  /**
   * Resolves concrete capabilities for a chosen setup once during preflight so the UI
   * always represents the session accurately and explains any missing setup clearly.
   */
  async resolveCapabilities(
    setup: TesterSetup,
    probe: AdapterProbeContext,
  ): Promise<ResolvedRunCapabilities> {
    const surface = this.getSurface(setup.surfaceKind);
    const provider = this.getProvider(setup.provider);

    if (!surface) {
      return {
        ready: false,
        targetLabel: setup.surfaceKind,
        providerLabel: provider?.displayName ?? setup.provider,
        executionMode: "unsupported",
        setupReason: `Target surface "${setup.surfaceKind}" is not registered.`,
        setupAction: "Choose a supported target surface in Run settings.",
        mediaMode: "status",
        controls: [],
        evidenceKinds: [],
        exportFormats: [],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: false,
      };
    }

    if (!provider) {
      return {
        ready: false,
        targetLabel: surface.displayName,
        providerLabel: setup.provider,
        executionMode: "unsupported",
        setupReason: `Testing provider "${setup.provider}" is not registered.`,
        setupAction: "Choose another tester.",
        mediaMode: "status",
        controls: [],
        evidenceKinds: [],
        exportFormats: [],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: false,
      };
    }

    if (provider.card?.notFinished) {
      return unavailable(surface.displayName, provider.displayName, provider.card.notFinished);
    }

    if (!provider.supportedSurfaces.includes(setup.surfaceKind)) {
      return {
        ready: false,
        targetLabel: surface.displayName,
        providerLabel: provider.displayName,
        executionMode: "incompatible",
        setupReason: `${provider.displayName} can't test this kind of app.`,
        setupAction: "Choose another tester or another app.",
        mediaMode: "status",
        controls: [],
        evidenceKinds: [],
        exportFormats: [],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: false,
      };
    }

    const surfaceAvail = await surface.checkAvailability(probe);
    if (!surfaceAvail.available) {
      return {
        ready: false,
        targetLabel: surface.displayName,
        providerLabel: provider.displayName,
        executionMode: "surface-unavailable",
        blockedBy: "app",
        setupReason: surfaceAvail.reason ?? `${surface.displayName} is unavailable.`,
        setupAction: surfaceAvail.setupAction ?? "Start or connect the selected target first.",
        mediaMode: "status",
        controls: [],
        evidenceKinds: [],
        exportFormats: [],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: false,
      };
    }

    return provider.preflight(setup, probe);
  }
}
