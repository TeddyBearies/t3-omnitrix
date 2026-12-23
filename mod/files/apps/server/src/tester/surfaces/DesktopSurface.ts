import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { LogicalPoint, TesterTargetDescriptor } from "@t3tools/contracts";
import type { DesktopResult } from "../../desktop/DesktopControl.ts";
import { SurfaceBlockedError } from "../types.ts";
import type {
  AdapterProbeContext,
  AtomicObservation,
  DesktopDriver,
  SurfaceAvailability,
  SurfaceCapabilities,
  SurfaceOpenOptions,
  TargetSurface,
  TargetSurfaceAdapter,
  TesterHostBridge,
} from "../types.ts";
import { detectTauriConfig } from "./TauriSurface.ts";

const DESKTOP_CAPABILITIES: SurfaceCapabilities = {
  supportsLiveStream: false,
  supportsTakeover: true,
  supportsVisionOverlay: true,
  supportsSemanticLocators: false,
  supportsMultiTab: false,
  supportsAuthProfiles: false,
  supportsA11yTree: true,
};

const ENABLE = "Turn it on in Settings → Omnitrix → Features → Desktop control.";

/** The desktop app this project builds, by the name its window goes under. Never a guess. */
export function projectDesktopApp(cwd: string, platform: NodeJS.Platform): string | null {
  if (platform !== "darwin" && platform !== "win32") return null;
  const tauri = detectTauriConfig(cwd);
  if (tauri) return tauri.productName === "Tauri App" ? null : tauri.productName;
  if (platform !== "darwin") return null;
  for (const root of ["", "macos"]) {
    try {
      const folder = NodePath.join(cwd, root);
      const project = NodeFS.readdirSync(folder).find((name) => name.endsWith(".xcodeproj"));
      if (!project) continue;
      const settings = NodeFS.readFileSync(
        NodePath.join(folder, project, "project.pbxproj"),
        "utf8",
      );
      if (/SDKROOT = macosx;/.test(settings)) return project.slice(0, -".xcodeproj".length);
    } catch {
      // No such folder or project.
    }
  }
  return null;
}

const KEYS: Readonly<Record<string, string>> = {
  enter: "return",
  backspace: "delete",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
};

/** One app window, read and driven through the same desktop tool agents use. */
export async function openDesktopSurface(
  app: string,
  driver: DesktopDriver,
): Promise<TargetSurface> {
  let generation = 1;
  let elements = "";
  let lastSize = { width: 1280, height: 800 };

  const plain = (name: string) => name.toLowerCase().replace(/\.exe$/, "");
  const findWindow = async () =>
    (await driver.request({ action: "apps" })).windows?.find(
      (entry) => plain(entry.app) === plain(app),
    )?.window;
  let window: number;
  try {
    await driver.request({ action: "open", app });
    const found = await findWindow();
    if (found === undefined) throw new Error(`${app} shows no window. Start it, then try again.`);
    window = found;
  } catch (error) {
    await driver.request({ action: "release" }).catch(() => {});
    throw error;
  }

  const look = async (image: boolean): Promise<DesktopResult> => {
    const seen = await driver.request({ action: "look", window, image });
    elements = seen.elements ?? "";
    return seen;
  };
  const visibleText = () => elements.replace(/\[\d+\] /g, "");
  const act = async (steps: NonNullable<Parameters<DesktopDriver["request"]>[0]["steps"]>) => {
    await driver.request({ action: "act", window, steps }).catch((error: unknown) => {
      if (!/screen_locked/.test(error instanceof Error ? error.message : "")) throw error;
      throw new SurfaceBlockedError(
        "The screen is locked, so nothing can be clicked. Unlock it, then test again.",
      );
    });
    generation += 1;
  };
  const at = (point: LogicalPoint) => ({ x: Math.round(point.x), y: Math.round(point.y) });

  return {
    id: `desktop:${app}`,
    kind: "desktop",
    tabId: null,
    capabilities: DESKTOP_CAPABILITIES,
    getGeneration: () => generation,

    async observe(): Promise<AtomicObservation> {
      const seen = await look(true);
      // A picture of a password field never reaches the model.
      const sensitive = /SecureTextField/.test(elements);
      const shot = seen.screenshot;
      if (shot?.width && shot.height) lastSize = { width: shot.width, height: shot.height };
      return {
        observationId: `desktop_${generation}`,
        targetId: `desktop:${app}`,
        generation,
        screenshotBase64: sensitive ? null : (shot?.data ?? null),
        mime: "image/png",
        shotSize: lastSize,
        logicalSize: lastSize,
        devicePixelRatio: 1,
        zoom: 1,
        orientation: lastSize.width >= lastSize.height ? "landscape" : "portrait",
        urlOrScreen: app,
        title: app,
        sensitiveVisible: sensitive,
        capturePausedReason: sensitive ? "A password field is on screen." : null,
        capturedAt: Date.now(),
      };
    },

    readScreen: async () => ({ headings: [], visibleText: visibleText(), controls: [] }),
    hasText: async (text) => {
      await look(false);
      return visibleText().toLowerCase().includes(text.toLowerCase());
    },
    captureA11ySnapshot: async () =>
      /SecureTextField/.test(elements) ? null : elements.slice(0, 16_000),

    async click(point) {
      await act([{ do: "click", ...at(point) }]);
    },
    async type(text, opts) {
      const selectAll = { do: "press" as const, key: "a", modifiers: ["cmd"] };
      await act([...(opts?.clear ? [selectAll] : []), { do: "type", text }]);
    },
    async keyPress(key) {
      const name = key.toLowerCase();
      await act([{ do: "press", key: KEYS[name] ?? name }]);
    },
    async scroll(point, delta) {
      await act([{ do: "scroll", ...at(point), direction: delta.dy >= 0 ? "down" : "up" }]);
    },
    // A native app keeps its own state; checks carry on from wherever it is.
    async resetSessionState() {
      generation += 1;
    },
    async close() {
      await driver.request({ action: "release" }).catch(() => {});
    },
  };
}

export const desktopSurfaceAdapter: TargetSurfaceAdapter = {
  id: "desktop",
  version: "2.0.0",
  displayName: "Desktop app",
  description: "Tests an app's real window through Desktop control.",
  capabilities: DESKTOP_CAPABILITIES,

  async checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability> {
    if (ctx.platform !== "darwin" && ctx.platform !== "win32") {
      return { available: false, reason: "Desktop apps can be tested on Mac and Windows." };
    }
    return ctx.desktopControl
      ? { available: true, reason: null }
      : { available: false, reason: "Desktop control is off.", setupAction: ENABLE };
  },

  async discoverTargets(ctx: AdapterProbeContext): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    const app = projectDesktopApp(ctx.cwd, ctx.platform);
    if (!app) return [];
    const availability = await this.checkAvailability(ctx);
    return [
      {
        id: `desktop:${app}`,
        kind: "desktop",
        label: `${app} (its own window)`,
        urlOrRef: app,
        source: "desktop-host",
        available: availability.available,
        detail: "Start the app first. It's used in the background.",
        ...(availability.setupAction ? { setupHint: availability.setupAction } : {}),
      },
    ];
  },

  async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
    if (!host.openDesktop) throw new Error("Testing desktop apps isn't available here.");
    return openDesktopSurface(options.setup.url, host.openDesktop());
  },
};
