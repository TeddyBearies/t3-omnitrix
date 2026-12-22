import { describe, expect, it } from "vite-plus/test";

import {
  WATCH_CLOSED_MARGIN,
  WATCH_OPEN_CLICK_GUARD_MS,
  WATCH_OPEN_MARGIN,
  clampWatchAnchor,
  dockWatchAnchor,
  dragWatchAnchor,
  isOpeningClick,
  liftWatchAnchor,
  resolveWatchAlertState,
  watchHoverHint,
  yieldedWatchChip,
} from "./omnitrixWatchGeometry";

const viewport = { w: 1280, h: 800 };

describe("clampWatchAnchor", () => {
  it("keeps the closed core inside the window", () => {
    expect(clampWatchAnchor({ right: -50, bottom: 9000 }, viewport, false)).toEqual({
      right: WATCH_CLOSED_MARGIN,
      bottom: viewport.h - WATCH_CLOSED_MARGIN,
    });
    expect(clampWatchAnchor({ right: 300, bottom: 300 }, viewport, false)).toEqual({
      right: 300,
      bottom: 300,
    });
  });

  it("moves inward when open so the wheel and dock fit", () => {
    const open = clampWatchAnchor({ right: 52, bottom: 52 }, viewport, true);
    expect(open.right).toBe(WATCH_OPEN_MARGIN.side);
    expect(open.bottom).toBe(WATCH_OPEN_MARGIN.bottom);
  });

  it("centres in a window too small for the open wheel", () => {
    const tiny = { w: 300, h: 300 };
    const open = clampWatchAnchor({ right: 52, bottom: 52 }, tiny, true);
    expect(open.right).toBe(150);
    expect(Number.isFinite(open.bottom)).toBe(true);
  });
});

describe("drag and dock", () => {
  it("drags opposite to right/bottom and clamps", () => {
    expect(dragWatchAnchor({ right: 100, bottom: 100 }, -40, -30, viewport)).toEqual({
      right: 140,
      bottom: 130,
    });
    expect(dragWatchAnchor({ right: 100, bottom: 100 }, 500, 500, viewport)).toEqual({
      right: WATCH_CLOSED_MARGIN,
      bottom: WATCH_CLOSED_MARGIN,
    });
  });

  it("docks to the nearer side", () => {
    expect(dockWatchAnchor({ right: 200, bottom: 300 }, viewport).right).toBe(WATCH_CLOSED_MARGIN);
    expect(dockWatchAnchor({ right: 1000, bottom: 300 }, viewport).right).toBe(
      viewport.w - WATCH_CLOSED_MARGIN,
    );
  });
});

describe("resolveWatchAlertState", () => {
  it("maps counts to one ring state", () => {
    expect(resolveWatchAlertState({ waitingCount: 0, questionCount: 0, activeCount: 0 })).toBe(
      "idle",
    );
    expect(resolveWatchAlertState({ waitingCount: 0, questionCount: 0, activeCount: 3 })).toBe(
      "running",
    );
    expect(resolveWatchAlertState({ waitingCount: 1, questionCount: 1, activeCount: 3 })).toBe(
      "question",
    );
    expect(resolveWatchAlertState({ waitingCount: 2, questionCount: 1, activeCount: 0 })).toBe(
      "waiting",
    );
  });

  it("hover hints never contain numbers", () => {
    for (const s of ["idle", "running", "waiting", "question"] as const) {
      expect(watchHoverHint(s)).not.toMatch(/\d/);
    }
  });
});

describe("yieldedWatchChip", () => {
  it("explains a pinned watch", () => {
    expect(yieldedWatchChip({ dialPinned: true, dialVisibility: "always" })).toBe("pinned");
  });
  it("offers to show a desktop watch that may be hidden", () => {
    expect(yieldedWatchChip({ dialPinned: false, dialVisibility: "hotkey-only" })).toBe("summon");
    expect(yieldedWatchChip({ dialPinned: false, dialVisibility: "when-needed" })).toBe("summon");
  });
  it("stays quiet when the desktop watch is always visible", () => {
    expect(yieldedWatchChip({ dialPinned: false, dialVisibility: "always" })).toBe("none");
  });
});

describe("isOpeningClick", () => {
  it("only swallows the click right after opening", () => {
    expect(isOpeningClick(1000, 1100)).toBe(true);
    expect(isOpeningClick(1000, 1000 + WATCH_OPEN_CLICK_GUARD_MS + 1)).toBe(false);
    expect(isOpeningClick(0, 100)).toBe(false);
    expect(isOpeningClick(1000, 900)).toBe(false);
  });
});

describe("liftWatchAnchor", () => {
  const corner = { right: WATCH_CLOSED_MARGIN, bottom: WATCH_CLOSED_MARGIN };
  const bar = { left: 900, right: 1280, top: 740, bottom: 800 };

  it("sits above a bar of buttons it would cover, and nowhere else", () => {
    expect(liftWatchAnchor(corner, viewport, [bar])).toEqual({
      right: WATCH_CLOSED_MARGIN,
      bottom: 60 + WATCH_CLOSED_MARGIN,
    });
    expect(liftWatchAnchor(corner, viewport, [])).toBe(corner);
    const elsewhere = { right: 1000, bottom: WATCH_CLOSED_MARGIN };
    expect(liftWatchAnchor(elsewhere, viewport, [bar])).toBe(elsewhere);
  });
});
