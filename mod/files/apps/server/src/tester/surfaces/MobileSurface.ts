import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import type { LogicalPoint, TesterSurfaceKind, TesterTargetDescriptor } from "@t3tools/contracts";
import type {
  AdapterProbeContext,
  AtomicObservation,
  SurfaceAvailability,
  SurfaceCapabilities,
  SurfaceOpenOptions,
  TargetSurface,
  TargetSurfaceAdapter,
  TesterHostBridge,
} from "../types.ts";

const MOBILE_CAPABILITIES: SurfaceCapabilities = {
  supportsLiveStream: true,
  supportsTakeover: true,
  supportsVisionOverlay: true,
  supportsSemanticLocators: true,
  supportsMultiTab: false,
  supportsAuthProfiles: false,
  supportsA11yTree: true,
};

function runAgentDevice(
  args: ReadonlyArray<string>,
  cwd: string,
): { ok: boolean; stdout: string; stderr: string } {
  const res = spawnSync("npx", ["--no-install", "agent-device", ...args], {
    cwd,
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
  });
  return {
    ok: res.status === 0,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function createMobileSurfaceAdapter(platform: "ios" | "android"): TargetSurfaceAdapter {
  const label = platform === "ios" ? "iOS Simulator" : "Android Emulator";
  return {
    id: platform,
    version: "2.0.0",
    displayName: label,
    description: `Native ${label} surface backed by T3 DeviceService and bundled agent-device.`,
    capabilities: MOBILE_CAPABILITIES,

    async checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability> {
      const devices = ctx.bootedDevices.filter((d) => d.platform === platform);
      if (devices.length === 0) {
        return {
          available: false,
          reason: `No booted ${label} detected in T3 DeviceService.`,
          setupAction: `Open the Device panel to boot an ${label}, then select it as your target.`,
        };
      }
      return { available: true, reason: null };
    },

    async discoverTargets(
      ctx: AdapterProbeContext,
    ): Promise<ReadonlyArray<TesterTargetDescriptor>> {
      return ctx.bootedDevices
        .filter((d) => d.platform === platform)
        .map((device) => ({
          id: `${platform}:${device.hostId}:${device.deviceId}`,
          kind: platform as TesterSurfaceKind,
          label: `${device.name} (${label})`,
          urlOrRef: device.deviceId,
          source: "device-service" as const,
          available:
            device.state.toLowerCase() === "booted" || device.state.toLowerCase() === "online",
          detail: `${device.hostId} · ${device.state}`,
          deviceHostId: device.hostId,
          deviceId: device.deviceId,
        }));
    },

    async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
      const deviceId = options.setup.deviceId || options.setup.url;
      if (!deviceId) {
        throw new Error(`Select a booted ${label} target before starting a mobile run.`);
      }
      let generation = 1;
      const scopeFlags =
        platform === "android"
          ? ["--platform", "android", "--device", deviceId]
          : ["--platform", "ios", "--device", deviceId];

      return {
        id: `${platform}:${deviceId}`,
        kind: platform,
        tabId: null,
        capabilities: MOBILE_CAPABILITIES,
        getGeneration: () => generation,

        async observe(): Promise<AtomicObservation> {
          const snap = runAgentDevice(["snapshot", "--json", ...scopeFlags], host.cwd);
          const logicalSize =
            platform === "ios" ? { width: 393, height: 852 } : { width: 412, height: 915 };
          return {
            observationId: `mob_${randomUUID().slice(0, 12)}`,
            targetId: `${platform}:${deviceId}`,
            generation,
            screenshotBase64: null,
            mime: "image/jpeg",
            shotSize: logicalSize,
            logicalSize,
            devicePixelRatio: 3,
            zoom: 1,
            orientation: "portrait",
            urlOrScreen: snap.ok
              ? `${platform}://${deviceId}`
              : `${platform}://${deviceId} (unattached)`,
            title: `${label} · ${deviceId}`,
            sensitiveVisible: false,
            capturePausedReason: null,
            capturedAt: Date.now(),
          };
        },

        async captureA11ySnapshot(): Promise<string | null> {
          const snap = runAgentDevice(["snapshot", ...scopeFlags], host.cwd);
          return snap.ok ? snap.stdout.slice(0, 16_000) : null;
        },

        async click(point: LogicalPoint): Promise<void> {
          const res = runAgentDevice(
            ["tap", String(Math.round(point.x)), String(Math.round(point.y)), ...scopeFlags],
            host.cwd,
          );
          if (!res.ok) throw new Error(res.stderr.trim() || `Tap failed on ${label}.`);
          generation += 1;
        },

        async type(text: string): Promise<void> {
          const res = runAgentDevice(["type", text, ...scopeFlags], host.cwd);
          if (!res.ok) throw new Error(res.stderr.trim() || `Type failed on ${label}.`);
          generation += 1;
        },

        async keyPress(key: string): Promise<void> {
          const res = runAgentDevice(["press", key, ...scopeFlags], host.cwd);
          if (!res.ok) throw new Error(res.stderr.trim() || `Key press failed on ${label}.`);
          generation += 1;
        },

        async scroll(
          point: LogicalPoint,
          delta: { readonly dx: number; readonly dy: number },
        ): Promise<void> {
          const dir = delta.dy >= 0 ? "down" : "up";
          runAgentDevice(
            [
              "scroll",
              dir,
              String(Math.round(point.x)),
              String(Math.round(point.y)),
              ...scopeFlags,
            ],
            host.cwd,
          );
          generation += 1;
        },

        async dismissKeyboard(): Promise<void> {
          runAgentDevice(["press", "Escape", ...scopeFlags], host.cwd);
        },

        async handleSystemAlert(action: "accept" | "dismiss"): Promise<void> {
          runAgentDevice(["alert", action, ...scopeFlags], host.cwd);
        },

        async resetSessionState(): Promise<void> {
          generation += 1;
        },

        async close(): Promise<void> {
          // Daemon session cleanup is managed by DeviceService
        },
      };
    },
  };
}

export const iosSurfaceAdapter: TargetSurfaceAdapter = createMobileSurfaceAdapter("ios");
export const androidSurfaceAdapter: TargetSurfaceAdapter = createMobileSurfaceAdapter("android");
