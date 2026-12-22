import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { TesterTargetDescriptor } from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  SurfaceAvailability,
  SurfaceCapabilities,
  SurfaceOpenOptions,
  TargetSurface,
  TargetSurfaceAdapter,
  TesterHostBridge,
} from "../types.ts";
import { webSurfaceAdapter } from "./WebSurface.ts";

interface TauriConfigSummary {
  readonly configPath: string;
  readonly productName: string;
  readonly devUrl: string | null;
}

export function detectTauriConfig(cwd: string): TauriConfigSummary | null {
  const candidates = [
    join(cwd, "src-tauri", "tauri.conf.json"),
    join(cwd, "apps", "desktop", "src-tauri", "tauri.conf.json"),
    join(cwd, "tauri.conf.json"),
  ];
  for (const configPath of candidates) {
    if (!existsSync(configPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
        productName?: string;
        package?: { productName?: string };
        build?: { devUrl?: string; devPath?: string };
      };
      return {
        configPath,
        productName: parsed.productName || parsed.package?.productName || "Tauri App",
        devUrl: parsed.build?.devUrl || parsed.build?.devPath || null,
      };
    } catch {
      return { configPath, productName: "Tauri App", devUrl: null };
    }
  }
  return null;
}

function commandAvailable(cmd: string): boolean {
  const probe = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(probe, [cmd], { stdio: "ignore", windowsHide: true });
  return result.status === 0;
}

const TAURI_CAPABILITIES: SurfaceCapabilities = {
  supportsLiveStream: true,
  supportsTakeover: true,
  supportsVisionOverlay: true,
  supportsSemanticLocators: true,
  supportsMultiTab: false,
  supportsAuthProfiles: false,
  supportsA11yTree: true,
};

/**
 * Tauri v1 target adapter.
 *
 * - Windows: validates WebView2 / `tauri-driver` + `msedgedriver` availability and
 *   connects to the owned app build or configured devUrl.
 * - macOS: supports WKWebView app-scoped attachment and dev-host capture with explicit
 *   setup guidance when Accessibility / Screen Recording permissions or Tauri host bridge
 *   are not yet configured.
 */
export const tauriSurfaceAdapter: TargetSurfaceAdapter = {
  id: "tauri",
  version: "1.0.0",
  displayName: "Tauri Desktop App",
  description:
    "Test an owned Tauri app build on macOS (app-scoped host) or Windows (WebView2 / tauri-driver).",
  capabilities: TAURI_CAPABILITIES,

  async checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability> {
    const tauri = detectTauriConfig(ctx.cwd);
    if (!tauri) {
      return {
        available: false,
        reason: "No src-tauri/tauri.conf.json detected in this workspace.",
        setupAction: "Select a Web target or open a workspace containing a Tauri project.",
      };
    }
    if (ctx.platform === "win32") {
      const hasDriver = commandAvailable("tauri-driver") && commandAvailable("msedgedriver");
      if (!hasDriver && !tauri.devUrl) {
        return {
          available: false,
          reason: "Windows Tauri WebView2 testing requires tauri-driver and msedgedriver on PATH.",
          setupAction:
            "Install via `cargo install tauri-driver` and Edge WebDriver, or start `tauri dev`.",
        };
      }
      return { available: true, reason: null };
    }
    if (ctx.platform === "darwin" && !ctx.desktopLiveAvailable && !tauri.devUrl) {
      return {
        available: false,
        reason: "macOS WKWebView app-window attachment requires the T3 Omnitrix desktop host.",
        setupAction:
          "Open Omnitrix Desktop or configure build.devUrl in src-tauri/tauri.conf.json.",
      };
    }
    return { available: true, reason: null };
  },

  async discoverTargets(ctx: AdapterProbeContext): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    const tauri = detectTauriConfig(ctx.cwd);
    if (!tauri) return [];
    const availability = await this.checkAvailability(ctx);
    const targetUrl = tauri.devUrl ?? ctx.discoveredPorts[0]?.url ?? "http://localhost:1420";
    return [
      {
        id: `tauri:${tauri.productName}`,
        kind: "tauri",
        label: `${tauri.productName} (Tauri)`,
        urlOrRef: targetUrl,
        source: "tauri-app",
        available: availability.available,
        detail:
          ctx.platform === "win32"
            ? "Windows WebView2 / tauri-driver target"
            : "macOS app-scoped WKWebView target",
        ...(availability.setupAction ? { setupHint: availability.setupAction } : {}),
      },
    ];
  },

  async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
    const tauri = detectTauriConfig(host.cwd);
    const resolvedUrl = options.setup.url || tauri?.devUrl || "http://localhost:1420";

    // Attach to the Tauri dev/WebView endpoint through T3's live streamed browser surface
    // while preserving the `tauri` surface kind so diagnostics and UI identify the Tauri target.
    const inner = await webSurfaceAdapter.open(
      {
        ...options,
        setup: {
          ...options.setup,
          url: resolvedUrl,
        },
      },
      host,
    );

    return {
      ...inner,
      id: `tauri:${inner.tabId ?? options.runId}`,
      kind: "tauri",
      observe: (opts) => inner.observe(opts),
      ...(inner.captureA11ySnapshot
        ? { captureA11ySnapshot: () => inner.captureA11ySnapshot!() }
        : {}),
      ...(inner.resolveSemanticLocatorAt
        ? { resolveSemanticLocatorAt: (pt) => inner.resolveSemanticLocatorAt!(pt) }
        : {}),
      ...(inner.resolveRectForCachedFeature
        ? { resolveRectForCachedFeature: (f) => inner.resolveRectForCachedFeature!(f) }
        : {}),
      ...(inner.actOnPage ? { actOnPage: (w) => inner.actOnPage!(w) } : {}),
      ...(inner.getPage ? { getPage: () => inner.getPage!() } : {}),
      getGeneration: () => inner.getGeneration(),
      click: (pt, opts) => inner.click(pt, opts),
      ...(inner.clickSemantic
        ? { clickSemantic: (loc, opts) => inner.clickSemantic!(loc, opts) }
        : {}),
      type: (text, opts) => inner.type(text, opts),
      keyPress: (key) => inner.keyPress(key),
      scroll: (pt, delta) => inner.scroll(pt, delta),
      navigate: inner.navigate ? (url) => inner.navigate!(url) : undefined,
      setViewport: inner.setViewport ? (w, h) => inner.setViewport!(w, h) : undefined,
      invalidateRefs: inner.invalidateRefs ? () => inner.invalidateRefs!() : undefined,
      resetSessionState: (authId) => inner.resetSessionState(authId),
      close: () => inner.close(),
    };
  },
};
