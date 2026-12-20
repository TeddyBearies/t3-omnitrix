// @effect-diagnostics nodeBuiltinImport:off
import * as childProcess from "node:child_process";

/** What the notch overlay needs to know about the display it sits on. */
export interface NotchHardwareMetrics {
  readonly isMacNotch: boolean;
  readonly notchHeight: number;
  readonly cameraWidth: number;
  /** Global x of the camera's centre, or null to centre on the chosen display. */
  readonly notchCenterX: number | null;
  /** Frame of the notched screen in global points, so the window lands on that screen. */
  readonly screenX: number | null;
  readonly screenWidth: number | null;
}

export const NO_NOTCH: NotchHardwareMetrics = {
  isMacNotch: false,
  notchHeight: 34,
  cameraWidth: 0,
  notchCenterX: null,
  screenX: null,
  screenWidth: null,
};

/**
 * Lists every screen (not just `mainScreen`, which follows the key window) with its safe-area top
 * inset and the gap between the two auxiliary top areas, which is the camera housing.
 */
export const NOTCH_PROBE_JXA =
  'ObjC.import("AppKit");JSON.stringify($.NSScreen.screens.js.map(function(s){var sa=s.safeAreaInsets;var f=s.frame;var tl=s.auxiliaryTopLeftArea;var tr=s.auxiliaryTopRightArea;return {top:sa.top,x:f.origin.x,w:f.size.width,tlx:tl.origin.x,tlw:tl.size.width,trx:tr.origin.x};}));';

interface ProbedScreen {
  readonly top?: unknown;
  readonly x?: unknown;
  readonly w?: unknown;
  readonly tlx?: unknown;
  readonly tlw?: unknown;
  readonly trx?: unknown;
}

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * Reads the probe output. Returns NO_NOTCH when no screen has a camera housing, and null when the
 * output is unusable (so the caller can fall back to a heuristic).
 */
export function parseNotchProbe(stdout: string): NotchHardwareMetrics | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  for (const screen of parsed as ProbedScreen[]) {
    const top = num(screen?.top);
    const x = num(screen?.x);
    const w = num(screen?.w);
    const tlx = num(screen?.tlx);
    const tlw = num(screen?.tlw);
    const trx = num(screen?.trx);
    if (top === null || top < 24 || x === null || w === null || w <= 0) continue;
    if (tlx === null || tlw === null || trx === null) continue;
    const camera = trx - (tlx + tlw);
    if (camera < 120 || camera > 280) continue;
    // MacBook notches are centred on their screen.
    return {
      isMacNotch: true,
      notchHeight: Math.round(top),
      cameraWidth: Math.round(camera),
      notchCenterX: x + w / 2,
      screenX: x,
      screenWidth: w,
    };
  }
  return NO_NOTCH;
}

export interface NotchDisplayLike {
  readonly id?: number;
  readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly workArea: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly internal?: boolean;
}

/** Stable cache key for the current set of displays (ids + geometry/menu-bar top). */
export function displayTopologyKey(displays: ReadonlyArray<NotchDisplayLike>): string {
  return displays
    .map(
      (d) =>
        `${d.id ?? "x"}:${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}:${d.workArea.y - d.bounds.y}`,
    )
    .toSorted()
    .join("|");
}

/** The display the notch belongs on: the notched screen when known, else the primary display. */
export function chooseNotchDisplay<D extends NotchDisplayLike>(
  displays: ReadonlyArray<D>,
  primary: D,
  metrics: NotchHardwareMetrics,
): D {
  if (metrics.screenX !== null && metrics.screenWidth !== null) {
    const match = displays.find(
      (d) =>
        Math.abs(d.bounds.x - (metrics.screenX ?? 0)) < 2 &&
        Math.abs(d.bounds.width - (metrics.screenWidth ?? 0)) < 2,
    );
    if (match) return match;
  }
  return primary;
}

/** Window rectangle centred under the camera (or the display's centre) at the top edge. */
export function notchWindowBounds(
  display: NotchDisplayLike,
  metrics: NotchHardwareMetrics,
  size: { readonly width: number; readonly height: number },
): { x: number; y: number; width: number; height: number } {
  const onThisDisplay =
    metrics.notchCenterX !== null &&
    metrics.notchCenterX >= display.bounds.x &&
    metrics.notchCenterX <= display.bounds.x + display.bounds.width;
  const centerX = onThisDisplay
    ? (metrics.notchCenterX as number)
    : display.bounds.x + display.bounds.width / 2;
  return {
    x: Math.round(centerX - size.width / 2),
    y: display.bounds.y,
    width: size.width,
    height: size.height,
  };
}

/** Menu-bar heuristic for when the probe can't run: notched Macs have a ≥32pt menu bar. */
export function metricsFromMenuBar(primary: NotchDisplayLike): NotchHardwareMetrics {
  const menuBarH = Math.max(0, primary.workArea.y - primary.bounds.y);
  if (menuBarH < 32) return NO_NOTCH;
  return {
    isMacNotch: true,
    notchHeight: Math.max(32, menuBarH - 1),
    cameraWidth: 185,
    notchCenterX: null,
    screenX: primary.bounds.x,
    screenWidth: primary.bounds.width,
  };
}

export function probeNotchHardware(getPrimary: () => NotchDisplayLike): NotchHardwareMetrics {
  if (process.platform !== "darwin") return NO_NOTCH;
  try {
    const res = childProcess.spawnSync("osascript", ["-l", "JavaScript", "-e", NOTCH_PROBE_JXA], {
      encoding: "utf8",
      timeout: 800,
    });
    if (res.status === 0 && res.stdout) {
      const parsed = parseNotchProbe(res.stdout);
      if (parsed) return parsed;
    }
  } catch {}
  try {
    return metricsFromMenuBar(getPrimary());
  } catch {
    return NO_NOTCH;
  }
}

export interface AsyncNotchProbeOptions {
  readonly cacheKey?: string | undefined;
  readonly cache?: Map<string, NotchHardwareMetrics> | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly runProbe?: (() => Promise<string | null>) | undefined;
}

function execNotchProbeJxa(): Promise<string | null> {
  return new Promise((resolve) => {
    childProcess.execFile(
      "osascript",
      ["-l", "JavaScript", "-e", NOTCH_PROBE_JXA],
      { encoding: "utf8", timeout: 800 },
      (error, stdout) => {
        if (error || !stdout) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/**
 * Non-blocking notch detection with per-display-topology caching so the Electron main thread
 * never stalls on `osascript`.
 */
export async function probeNotchHardwareAsync(
  getPrimary: () => NotchDisplayLike,
  options: AsyncNotchProbeOptions = {},
): Promise<NotchHardwareMetrics> {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") return NO_NOTCH;
  if (options.cacheKey && options.cache?.has(options.cacheKey)) {
    return options.cache.get(options.cacheKey)!;
  }

  let resolved: NotchHardwareMetrics | null = null;
  try {
    const stdout = await (options.runProbe ?? execNotchProbeJxa)();
    if (stdout) {
      resolved = parseNotchProbe(stdout);
    }
  } catch {
    resolved = null;
  }

  if (!resolved) {
    try {
      resolved = metricsFromMenuBar(getPrimary());
    } catch {
      resolved = NO_NOTCH;
    }
  }

  if (options.cacheKey && options.cache) {
    options.cache.set(options.cacheKey, resolved);
  }
  return resolved;
}
