import { describe, expect, it, vi } from "vite-plus/test";

import {
  NO_NOTCH,
  chooseNotchDisplay,
  displayTopologyKey,
  metricsFromMenuBar,
  notchWindowBounds,
  parseNotchProbe,
  probeNotchHardwareAsync,
  type NotchHardwareMetrics,
} from "./notchHardware.ts";

const display = (x: number, width: number, menuBar = 25, internal = false) => ({
  bounds: { x, y: 0, width, height: 900 },
  workArea: { x, y: menuBar, width, height: 900 - menuBar },
  internal,
});

describe("notch hardware", () => {
  it("finds the notched screen among several", () => {
    const out = JSON.stringify([
      { top: 0, x: 0, w: 2560, tlx: 0, tlw: 0, trx: 0 },
      { top: 32, x: 2560, w: 1512, tlx: 2560, tlw: 663.5, trx: 3408.5 },
    ]);
    expect(parseNotchProbe(out)).toEqual({
      isMacNotch: true,
      notchHeight: 32,
      cameraWidth: 185,
      notchCenterX: 2560 + 756,
      screenX: 2560,
      screenWidth: 1512,
    });
  });

  it("reports no notch when no screen has a camera housing", () => {
    expect(parseNotchProbe(JSON.stringify([{ top: 0, x: 0, w: 1440, tlx: 0, tlw: 0, trx: 0 }]))).toEqual(
      NO_NOTCH,
    );
    expect(parseNotchProbe("[]")).toEqual(NO_NOTCH);
  });

  it("returns null for unusable output", () => {
    expect(parseNotchProbe("not json")).toBeNull();
    expect(parseNotchProbe('{"top":32}')).toBeNull();
  });

  it("places the window on the notched display, not the primary", () => {
    const external = display(0, 2560);
    const builtIn = display(2560, 1512, 37, true);
    const metrics = parseNotchProbe(
      JSON.stringify([{ top: 32, x: 2560, w: 1512, tlx: 2560, tlw: 663.5, trx: 3408.5 }]),
    )!;
    const chosen = chooseNotchDisplay([external, builtIn], external, metrics);
    expect(chosen).toBe(builtIn);
    expect(notchWindowBounds(chosen, metrics, { width: 400, height: 40 })).toEqual({
      x: 2560 + 756 - 200,
      y: 0,
      width: 400,
      height: 40,
    });
  });

  it("centres the pill on the primary display without a notch", () => {
    const primary = display(0, 1440);
    const chosen = chooseNotchDisplay([primary], primary, NO_NOTCH);
    expect(notchWindowBounds(chosen, NO_NOTCH, { width: 300, height: 40 }).x).toBe(570);
  });

  it("falls back to the menu bar height heuristic", () => {
    expect(metricsFromMenuBar(display(0, 1440, 25)).isMacNotch).toBe(false);
    const notched = metricsFromMenuBar(display(0, 1512, 37));
    expect(notched.isMacNotch).toBe(true);
    expect(notched.notchHeight).toBe(36);
  });

  it("caches async notch probe results per display topology key", async () => {
    const cache = new Map<string, NotchHardwareMetrics>();
    const runProbe = vi.fn(async () =>
      JSON.stringify([{ top: 32, x: 0, w: 1512, tlx: 0, tlw: 663.5, trx: 848.5 }]),
    );
    const builtIn = { id: 1, ...display(0, 1512, 37, true) };
    const key1 = displayTopologyKey([builtIn]);

    const first = await probeNotchHardwareAsync(() => builtIn, {
      platform: "darwin",
      cacheKey: key1,
      cache,
      runProbe,
    });
    const second = await probeNotchHardwareAsync(() => builtIn, {
      platform: "darwin",
      cacheKey: key1,
      cache,
      runProbe,
    });

    expect(first.isMacNotch).toBe(true);
    expect(second).toEqual(first);
    expect(runProbe).toHaveBeenCalledTimes(1);

    // Different display topology triggers a fresh probe.
    const external = { id: 2, ...display(1512, 2560, 25, false) };
    const key2 = displayTopologyKey([builtIn, external]);
    expect(key2).not.toBe(key1);
    await probeNotchHardwareAsync(() => builtIn, {
      platform: "darwin",
      cacheKey: key2,
      cache,
      runProbe,
    });
    expect(runProbe).toHaveBeenCalledTimes(2);
  });
});
