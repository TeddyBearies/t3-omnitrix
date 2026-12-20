import { describe, expect, it } from "vite-plus/test";

import {
  DIAL_CANVAS_H,
  DIAL_CANVAS_W,
  DIAL_COMPACT,
  DIAL_CORE_X,
  DIAL_CORE_Y,
  clampCompactCenter,
  compactBounds,
  defaultDialCenter,
  dialRingState,
  dockToNearestEdge,
  magnetizeToEdge,
  nearestDisplay,
  openCanvasFor,
  parseSavedDialCenters,
  recoverDialCenter,
  resolveDragCenter,
  serializeSavedDialCenters,
  type DialDisplay,
} from "./dialGeometry.ts";

const laptop: DialDisplay = { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } };
const external: DialDisplay = { id: 2, workArea: { x: 1440, y: 0, width: 2560, height: 1415 } };
const above: DialDisplay = { id: 3, workArea: { x: 0, y: -1080, width: 1920, height: 1080 } };

function inside(rect: { x: number; y: number; width: number; height: number }, area = laptop) {
  const wa = area.workArea;
  return (
    rect.x >= wa.x &&
    rect.y >= wa.y &&
    rect.x + rect.width <= wa.x + wa.width &&
    rect.y + rect.height <= wa.y + wa.height
  );
}

describe("clampCompactCenter", () => {
  it("keeps a centre that is already on screen", () => {
    expect(clampCompactCenter({ x: 700, y: 400 }, laptop.workArea)).toEqual({ x: 700, y: 400 });
  });

  it("pulls the whole closed core back inside every edge", () => {
    for (const p of [
      { x: -500, y: 400 },
      { x: 5000, y: 400 },
      { x: 700, y: -90 },
      { x: 700, y: 9000 },
    ]) {
      const c = clampCompactCenter(p, laptop.workArea);
      expect(inside(compactBounds(c))).toBe(true);
    }
  });
});

describe("compactBounds", () => {
  it("centres the compact window on the core", () => {
    expect(compactBounds({ x: 100, y: 200 })).toEqual({
      x: 100 - DIAL_COMPACT / 2,
      y: 200 - DIAL_COMPACT / 2,
      width: DIAL_COMPACT,
      height: DIAL_COMPACT,
    });
  });
});

describe("openCanvasFor", () => {
  it("leaves the core where it is when there is room", () => {
    const home = { x: 700, y: 400 };
    const { bounds, core } = openCanvasFor(home, laptop.workArea);
    expect(core).toEqual(home);
    expect(bounds).toEqual({
      x: home.x - DIAL_CORE_X,
      y: home.y - DIAL_CORE_Y,
      width: DIAL_CANVAS_W,
      height: DIAL_CANVAS_H,
    });
  });

  it("moves inward near the bottom-right corner so the wheel, satellites, and capsule stay on screen", () => {
    const home = defaultDialCenter(laptop.workArea);
    const { bounds, core } = openCanvasFor(home, laptop.workArea);
    const wa = laptop.workArea;
    // Wheel: 296px around the core (+26px bezel satellites on right). Capsule: 36px tall, 14px under wheel.
    expect(core.x + 148 + 26).toBeLessThanOrEqual(wa.x + wa.width + 1);
    expect(core.y + 148 + 50).toBeLessThanOrEqual(wa.y + wa.height + 1);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(wa.y + wa.height + 56);
    expect(core.y - 148).toBeGreaterThanOrEqual(wa.y);
  });

  it("keeps the wheel below the menu bar at the top-left corner", () => {
    const { core } = openCanvasFor({ x: 40, y: 50 }, laptop.workArea);
    expect(core.x - 148).toBeGreaterThanOrEqual(laptop.workArea.x);
    expect(core.y - 148).toBeGreaterThanOrEqual(laptop.workArea.y);
  });
});

describe("resolveDragCenter", () => {
  const displays = [laptop, external, above];

  it("stays on the laptop for a drag inside it", () => {
    const r = resolveDragCenter({ x: 600, y: 500 }, displays);
    expect(r).toEqual({ center: { x: 600, y: 500 }, displayId: 1 });
  });

  it("crosses to the external monitor once the raw centre passes the edge", () => {
    const r = resolveDragCenter({ x: 1500, y: 500 }, displays);
    expect(r.displayId).toBe(2);
    expect(inside(compactBounds(r.center), external)).toBe(true);
  });

  it("stops at the outer edge when there is no monitor beyond it", () => {
    const r = resolveDragCenter({ x: -300, y: 500 }, displays);
    expect(r.displayId).toBe(1);
    expect(inside(compactBounds(r.center), laptop)).toBe(true);
  });

  it("reaches a monitor placed above", () => {
    expect(resolveDragCenter({ x: 500, y: -400 }, displays).displayId).toBe(3);
  });

  it("returns the raw point when no displays are known", () => {
    expect(resolveDragCenter({ x: 5, y: 6 }, [])).toEqual({ center: { x: 5, y: 6 }, displayId: null });
  });
});

describe("edges", () => {
  const edgeOffset = DIAL_COMPACT / 2 + 4;

  it("magnetizes only when close to a side", () => {
    const wa = laptop.workArea;
    expect(magnetizeToEdge({ x: 700, y: 400 }, wa)).toEqual({ x: 700, y: 400 });
    expect(magnetizeToEdge({ x: 60, y: 400 }, wa).x).toBe(edgeOffset);
    expect(magnetizeToEdge({ x: 1400, y: 400 }, wa).x).toBe(1440 - edgeOffset);
  });

  it("docks to the nearer side on request", () => {
    expect(dockToNearestEdge({ x: 300, y: 400 }, laptop.workArea).x).toBe(edgeOffset);
    expect(dockToNearestEdge({ x: 1000, y: 400 }, laptop.workArea).x).toBe(1440 - edgeOffset);
  });
});

describe("saved positions", () => {
  it("reads old canvas-origin files as core centres", () => {
    expect(parseSavedDialCenters({ "1": { x: 100, y: 200 } })).toEqual({
      "1": { x: 100 + DIAL_CORE_X, y: 200 + DIAL_CORE_Y },
    });
  });

  it("round-trips the new format and drops junk", () => {
    const text = serializeSavedDialCenters({ "7": { x: 10, y: 20 } });
    expect(parseSavedDialCenters(JSON.parse(text))).toEqual({ "7": { x: 10, y: 20 } });
    expect(parseSavedDialCenters({ a: null, b: { x: "1", y: 2 }, c: { x: Infinity, y: 0 } })).toEqual(
      {},
    );
    expect(parseSavedDialCenters(null)).toEqual({});
  });
});

describe("recoverDialCenter", () => {
  it("keeps a centre that is still on a display", () => {
    expect(
      recoverDialCenter({ current: { x: 2000, y: 600 }, displays: [laptop, external], saved: {} }),
    ).toEqual({ x: 2000, y: 600 });
  });

  it("moves to the remaining display when the external monitor is unplugged", () => {
    const next = recoverDialCenter({
      current: { x: 3000, y: 600 },
      displays: [laptop],
      saved: {},
    });
    expect(next).not.toBeNull();
    expect(inside(compactBounds(next!))).toBe(true);
  });

  it("prefers the spot saved for that display", () => {
    const next = recoverDialCenter({
      current: { x: 3000, y: 600 },
      displays: [laptop],
      saved: { "1": { x: 200, y: 300 } },
    });
    expect(next).toEqual({ x: 200, y: 300 });
  });

  it("ignores a saved spot that is no longer on screen", () => {
    const next = recoverDialCenter({
      current: null,
      displays: [laptop],
      saved: { "1": { x: 9000, y: 300 } },
      fallbackDisplayId: 1,
    });
    expect(next).toEqual(defaultDialCenter(laptop.workArea));
  });

  it("nearestDisplay picks the closest work area", () => {
    expect(nearestDisplay([laptop, external], { x: 1450, y: 10 })?.id).toBe(2);
    expect(nearestDisplay([laptop, external], { x: -20, y: 10 })?.id).toBe(1);
  });
});

describe("dialRingState", () => {
  it("is plain when nothing happens", () => {
    expect(dialRingState({ activeCount: 0, waitingCount: 0, threads: [] })).toBe("");
    expect(dialRingState({})).toBe("");
  });

  it("is emerald while something runs", () => {
    expect(dialRingState({ activeCount: 2, waitingCount: 0, threads: [{ status: "running" }] })).toBe(
      "running",
    );
  });

  it("is amber when an approval waits, even if a question waits too", () => {
    expect(
      dialRingState({
        activeCount: 1,
        waitingCount: 2,
        threads: [
          { status: "waiting", pendingRequestKind: "approval" },
          { status: "waiting", pendingRequestKind: "user_input" },
        ],
      }),
    ).toBe("waiting");
  });

  it("is violet when every waiting thread only asked a question", () => {
    expect(
      dialRingState({
        activeCount: 1,
        waitingCount: 1,
        threads: [{ status: "waiting", pendingRequestKind: "user_input" }, { status: "running" }],
      }),
    ).toBe("question");
  });

  it("falls back to amber when the waiting thread is not in the list", () => {
    expect(dialRingState({ waitingCount: 1, threads: [] })).toBe("waiting");
  });

  it("still works when its source is inlined into the dial page", () => {
    // oxlint-disable-next-line no-new-func
    const inlined = new Function(`return (${dialRingState.toString()});`)() as typeof dialRingState;
    expect(inlined({ waitingCount: 1, threads: [{ status: "waiting", pendingRequestKind: "user_input" }] })).toBe(
      "question",
    );
  });
});
