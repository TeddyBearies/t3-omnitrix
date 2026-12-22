import type { DesktopOmnitrixDialVisibility } from "@t3tools/contracts";

import type { OmnitrixAlertState } from "./OmnitrixGlyphs";
import type { WatchAnchorCenter } from "./createLocalStore";

/**
 * Pure helpers for the in-app floating watch. The anchor is the core's centre measured from the
 * window's right and bottom edges, so the watch stays in its corner when the window resizes.
 */

/** Closed: the 56px core keeps this far from every edge. */
export const WATCH_CLOSED_MARGIN = 42;
/** Open: room for the wheel + bezel satellites (sides/above) and slim capsule (below). */
export const WATCH_OPEN_MARGIN = { side: 196, top: 172, bottom: 222 } as const;
/** Pointer travel (px) before a press becomes a drag; trackpad taps jitter a little. */
export const WATCH_DRAG_SLOP = 8;
/** The click that follows the opening pointerup lands within this window and must be ignored. */
export const WATCH_OPEN_CLICK_GUARD_MS = 350;

export interface WatchViewport {
  readonly w: number;
  readonly h: number;
}

function clampAxis(value: number, min: number, max: number): number {
  if (max < min) return Math.round((min + max) / 2);
  return Math.max(min, Math.min(max, value));
}

/** Where the core is drawn. Open, it moves inward so the wheel and dock fit the window. */
export function clampWatchAnchor(
  anchor: WatchAnchorCenter,
  viewport: WatchViewport,
  open: boolean,
): WatchAnchorCenter {
  if (open) {
    return {
      right: clampAxis(anchor.right, WATCH_OPEN_MARGIN.side, viewport.w - WATCH_OPEN_MARGIN.side),
      bottom: clampAxis(
        anchor.bottom,
        WATCH_OPEN_MARGIN.bottom,
        viewport.h - WATCH_OPEN_MARGIN.top,
      ),
    };
  }
  return {
    right: clampAxis(anchor.right, WATCH_CLOSED_MARGIN, viewport.w - WATCH_CLOSED_MARGIN),
    bottom: clampAxis(anchor.bottom, WATCH_CLOSED_MARGIN, viewport.h - WATCH_CLOSED_MARGIN),
  };
}

/** A bar of buttons, in client pixels. */
export interface WatchKeepClear {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Lifts the closed core above any bar it would cover. Its saved place doesn't change. */
export function liftWatchAnchor(
  anchor: WatchAnchorCenter,
  viewport: WatchViewport,
  bars: ReadonlyArray<WatchKeepClear>,
): WatchAnchorCenter {
  const x = viewport.w - anchor.right;
  const y = viewport.h - anchor.bottom;
  const covered = bars.filter(
    (bar) =>
      x + WATCH_CLOSED_MARGIN > bar.left &&
      x - WATCH_CLOSED_MARGIN < bar.right &&
      y + WATCH_CLOSED_MARGIN > bar.top &&
      y - WATCH_CLOSED_MARGIN < bar.bottom,
  );
  if (covered.length === 0) return anchor;
  const top = Math.min(...covered.map((bar) => bar.top));
  return clampWatchAnchor(
    { right: anchor.right, bottom: viewport.h - top + WATCH_CLOSED_MARGIN },
    viewport,
    false,
  );
}

/** Anchor after dragging by (dx, dy) client pixels from where the press started. */
export function dragWatchAnchor(
  start: WatchAnchorCenter,
  dx: number,
  dy: number,
  viewport: WatchViewport,
): WatchAnchorCenter {
  return clampWatchAnchor({ right: start.right - dx, bottom: start.bottom - dy }, viewport, false);
}

/** "Dock to nearest edge": the closer left or right side, same height. */
export function dockWatchAnchor(
  anchor: WatchAnchorCenter,
  viewport: WatchViewport,
): WatchAnchorCenter {
  const toRight = anchor.right < viewport.w / 2;
  return clampWatchAnchor(
    {
      right: toRight ? WATCH_CLOSED_MARGIN : viewport.w - WATCH_CLOSED_MARGIN,
      bottom: anchor.bottom,
    },
    viewport,
    false,
  );
}

/**
 * Ring colour: amber when an approval waits, violet when only questions wait, emerald while
 * something runs. No counters anywhere.
 */
export function resolveWatchAlertState(counts: {
  readonly waitingCount: number;
  readonly questionCount: number;
  readonly activeCount: number;
  readonly activityStale?: boolean;
  readonly unseenResultCount?: number;
}): OmnitrixAlertState {
  if (counts.activityStale) return "stale";
  if (counts.waitingCount > counts.questionCount) return "waiting";
  if (counts.questionCount > 0) return "question";
  if (counts.activeCount > 0) return "running";
  return (counts.unseenResultCount ?? 0) > 0 ? "results" : "idle";
}

/** Short hover hint for the closed core: a state, never a number. */
export function watchHoverHint(alert: OmnitrixAlertState): string {
  switch (alert) {
    case "waiting":
      return "Needs your approval · Click to open";
    case "question":
      return "Asked you a question · Click to open";
    case "running":
      return "Agent running · Click to open";
    case "results":
      return "New results · Click to open";
    case "stale":
      return "Activity unavailable · Click to open";
    default:
      return "Omnitrix · Click to open, drag to move";
  }
}

/**
 * What the in-app watch shows when the desktop (system) watch owns the dial:
 * - "pinned": a chip "Watch is pinned to the desktop · Unpin";
 * - "summon": the desktop watch may be hidden right now, so a chip offers to show it;
 * - "none": the desktop watch is always visible, nothing to explain.
 */
export function yieldedWatchChip(prefs: {
  readonly dialPinned: boolean;
  readonly dialVisibility: DesktopOmnitrixDialVisibility;
}): "pinned" | "summon" | "none" {
  if (prefs.dialPinned) return "pinned";
  if (prefs.dialVisibility === "hotkey-only" || prefs.dialVisibility === "when-needed") {
    return "summon";
  }
  return "none";
}

/** True when a click arrives so soon after opening that it is the opening click itself. */
export function isOpeningClick(openedAt: number, now: number): boolean {
  return openedAt > 0 && now - openedAt >= 0 && now - openedAt < WATCH_OPEN_CLICK_GUARD_MS;
}
