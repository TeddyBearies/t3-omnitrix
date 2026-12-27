import type { LogicalPoint, TesterSurfaceKind, TesterTargetDescriptor } from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  AtomicObservation,
  PhoneDriver,
  SurfaceAvailability,
  SurfaceCapabilities,
  SurfaceOpenOptions,
  TargetSurface,
  TargetSurfaceAdapter,
  TesterHostBridge,
} from "../types.ts";
import { suggestPhoneApp } from "./phoneApps.ts";
import { parsePhoneNodes, readPhoneScreen, type PhoneScreen } from "./phoneScreen.ts";

const MOBILE_CAPABILITIES: SurfaceCapabilities = {
  supportsLiveStream: true,
  supportsTakeover: true,
  supportsVisionOverlay: true,
  supportsSemanticLocators: false,
  supportsMultiTab: false,
  supportsAuthProfiles: false,
  supportsA11yTree: true,
};

/** Width and height from a PNG's header, so a screen with no readable tree still has a size. */
function pngSize(png: Uint8Array) {
  if (png.length < 24) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function openPhoneSurface(
  platform: "ios" | "android",
  driver: PhoneDriver,
  input: { readonly appId: string; readonly buildCommand: string },
): Promise<TargetSurface> {
  let generation = 1;
  let screen: PhoneScreen | null = null;
  let lastPoint: LogicalPoint | null = null;

  const run = async (args: ReadonlyArray<string>, failure: string) => {
    const result = await driver.run(args);
    if (!result.ok) throw new Error(`${failure} ${result.stderr.trim()}`.trim());
    return result.stdout;
  };
  const act = async (args: ReadonlyArray<string>, failure: string) => {
    await run(args, failure);
    generation += 1;
  };
  const launch = () =>
    run(["open", input.appId, "--relaunch"], `Couldn't open ${input.appId} on ${driver.name}.`);
  const readScreen = async () => {
    const nodes = parsePhoneNodes(
      await run(["snapshot", "--json"], `Couldn't read ${driver.name}'s screen.`),
    );
    if (!nodes) throw new Error(`Couldn't read ${driver.name}'s screen.`);
    screen = readPhoneScreen(nodes);
    return screen;
  };
  const at = (point: LogicalPoint) => [String(Math.round(point.x)), String(Math.round(point.y))];

  try {
    // Before every test and re-test, so a fix is checked against the new build.
    if (input.buildCommand) await driver.build(input.buildCommand);
    await launch();
  } catch (error) {
    await driver.close();
    throw error;
  }

  return {
    id: `${platform}:${driver.deviceId}`,
    kind: platform,
    tabId: null,
    capabilities: MOBILE_CAPABILITIES,
    getGeneration: () => generation,

    async observe(): Promise<AtomicObservation> {
      const read = await readScreen();
      // Checked before the picture is taken, so a password screen is never captured.
      const png = read.sensitive ? null : await driver.screenshot();
      const shot = png ? pngSize(png) : null;
      const logical = read.size ?? shot ?? { width: 1, height: 1 };
      return {
        observationId: `phone_${generation}`,
        targetId: `${platform}:${driver.deviceId}`,
        generation,
        screenshotBase64: png ? Buffer.from(png).toString("base64") : null,
        mime: "image/png",
        shotSize: shot ?? logical,
        logicalSize: logical,
        devicePixelRatio: shot ? shot.width / logical.width : 1,
        zoom: 1,
        orientation: logical.width > logical.height ? "landscape" : "portrait",
        urlOrScreen: input.appId,
        title: driver.name,
        sensitiveVisible: read.sensitive,
        capturePausedReason: read.sensitive ? "A password field is on screen." : null,
        capturedAt: Date.now(),
      };
    },

    readScreen: async () => screen ?? readScreen(),
    hasText: async (text) =>
      (await readScreen()).visibleText.toLowerCase().includes(text.toLowerCase()),
    captureA11ySnapshot: async () => {
      const result = await driver.run(["snapshot"]);
      return result.ok && !screen?.sensitive ? result.stdout.slice(0, 16_000) : null;
    },

    async click(point) {
      await act(["press", ...at(point)], `Tap failed on ${driver.name}.`);
      lastPoint = point;
    },
    async type(text, opts) {
      // `fill` replaces what's there; `type` adds to the focused field.
      const args = opts?.clear && lastPoint ? ["fill", ...at(lastPoint), text] : ["type", text];
      await act(args, `Typing failed on ${driver.name}.`);
    },
    async keyPress(key) {
      const name = key.toLowerCase();
      const args =
        name === "enter" || name === "return"
          ? ["keyboard", "enter"]
          : name === "escape"
            ? ["keyboard", "dismiss"]
            : name === "back"
              ? ["back"]
              : null;
      if (!args) throw new Error(`Phones have no ${key} key.`);
      await act(args, `Couldn't press ${key} on ${driver.name}.`);
    },
    async scroll(_point, delta) {
      await act(["scroll", delta.dy >= 0 ? "down" : "up"], `Scrolling failed on ${driver.name}.`);
    },
    async dismissKeyboard() {
      await driver.run(["keyboard", "dismiss"]);
    },
    async handleSystemAlert(action) {
      await act(["alert", action], `Couldn't answer the alert on ${driver.name}.`);
    },
    async resetSessionState() {
      await launch();
      screen = null;
      generation += 1;
    },
    close: () => driver.close(),
  };
}

function createMobileSurfaceAdapter(platform: "ios" | "android"): TargetSurfaceAdapter {
  const label = platform === "ios" ? "iOS Simulator" : "Android Emulator";
  return {
    id: platform,
    version: "3.0.0",
    displayName: label,
    description: `Tests an app on an ${label} through T3's device tools.`,
    capabilities: MOBILE_CAPABILITIES,

    async checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability> {
      if (ctx.bootedDevices.some((d) => d.platform === platform)) {
        return { available: true, reason: null };
      }
      return {
        available: false,
        reason: `No ${label} is running.`,
        setupAction: `Start one in the Device panel.`,
      };
    },

    async discoverTargets(
      ctx: AdapterProbeContext,
    ): Promise<ReadonlyArray<TesterTargetDescriptor>> {
      const suggestion = suggestPhoneApp(ctx.cwd, platform);
      return ctx.bootedDevices
        .filter((d) => d.platform === platform)
        .map((device) => ({
          id: `${platform}:${device.hostId}:${device.deviceId}`,
          kind: platform as TesterSurfaceKind,
          label: `${device.name} (${label})`,
          urlOrRef: device.deviceId,
          source: "device-service" as const,
          available: true,
          detail: device.state,
          deviceHostId: device.hostId,
          deviceId: device.deviceId,
          ...suggestion,
        }));
    },

    async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
      const { deviceId, deviceHostId, appId, buildCommand } = options.setup;
      if (!deviceId) throw new Error(`Pick a running ${label} first.`);
      if (!appId?.trim()) throw new Error("Say which app on the phone to test.");
      if (!host.openPhone) throw new Error("Testing phone apps isn't available here.");
      const driver = await host.openPhone({ platform, deviceId, hostId: deviceHostId });
      return openPhoneSurface(platform, driver, {
        appId: appId.trim(),
        buildCommand: buildCommand?.trim() ?? "",
      });
    },
  };
}

export const iosSurfaceAdapter: TargetSurfaceAdapter = createMobileSurfaceAdapter("ios");
export const androidSurfaceAdapter: TargetSurfaceAdapter = createMobileSurfaceAdapter("android");
