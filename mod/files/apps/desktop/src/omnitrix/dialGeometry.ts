/**
 * Pure geometry and state helpers for the always-on-top system dial (no Electron imports, so they
 * can be unit tested). Screen coordinates are DIP, like Electron's `screen` API.
 */

export interface DialRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DialPoint {
  readonly x: number;
  readonly y: number;
}

export interface DialDisplay {
  readonly id: number;
  readonly workArea: DialRect;
}

/** The open canvas, and where the core sits inside it (must match the dial page's CSS). */
export const DIAL_CANVAS_W = 480;
export const DIAL_CANVAS_H = 490;
export const DIAL_CORE_X = Math.round(DIAL_CANVAS_W / 2);
export const DIAL_CORE_Y = 205;
/** The closed window: room for the 56px core (up to 1.15× scale + hover) and its glow without square clipping. */
export const DIAL_COMPACT = 104;
/** How far into the screen the core keeps from a work-area edge when closed. */
const COMPACT_MARGIN = 4;
/**
 * Transparent padding of the open canvas that may go off screen. The wheel (296px), bezel
 * satellites (+26px right), and slim morphing capsule sit inside the canvas with shadow bleed.
 */
const OPEN_SLACK = { left: 60, right: 60, top: 44, bottom: 56 } as const;
/** Drag releases this close to a left or right edge stick to it. */
export const DIAL_EDGE_MAGNET = 40;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return Math.round((min + max) / 2);
  return Math.max(min, Math.min(max, value));
}

export function rectContainsPoint(rect: DialRect, point: DialPoint): boolean {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

function distanceToRect(rect: DialRect, point: DialPoint): number {
  const dx = Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.width));
  const dy = Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.height));
  return Math.hypot(dx, dy);
}

/** The display containing the point, else the closest one (like `screen.getDisplayNearestPoint`). */
export function nearestDisplay<D extends DialDisplay>(
  displays: ReadonlyArray<D>,
  point: DialPoint,
): D | undefined {
  let best: D | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const display of displays) {
    const distance = distanceToRect(display.workArea, point);
    if (distance < bestDistance) {
      best = display;
      bestDistance = distance;
    }
  }
  return best;
}

/** Keeps the closed core fully inside the work area. Returns the core center. */
export function clampCompactCenter(center: DialPoint, workArea: DialRect): DialPoint {
  const half = DIAL_COMPACT / 2 + COMPACT_MARGIN;
  return {
    x: Math.round(clamp(center.x, workArea.x + half, workArea.x + workArea.width - half)),
    y: Math.round(clamp(center.y, workArea.y + half, workArea.y + workArea.height - half)),
  };
}

/** Bounds of the closed window around a core center. */
export function compactBounds(center: DialPoint): DialRect {
  return {
    x: Math.round(center.x - DIAL_COMPACT / 2),
    y: Math.round(center.y - DIAL_COMPACT / 2),
    width: DIAL_COMPACT,
    height: DIAL_COMPACT,
  };
}

/**
 * Bounds of the open canvas for a core at `home`. Near an edge the canvas (and with it the core)
 * moves inward so the wheel and the dock stay on screen; `core` is where the core ends up.
 */
export function openCanvasFor(
  home: DialPoint,
  workArea: DialRect,
): { readonly bounds: DialRect; readonly core: DialPoint } {
  const x = clamp(
    home.x - DIAL_CORE_X,
    workArea.x - OPEN_SLACK.left,
    workArea.x + workArea.width - DIAL_CANVAS_W + OPEN_SLACK.right,
  );
  const y = clamp(
    home.y - DIAL_CORE_Y,
    workArea.y - OPEN_SLACK.top,
    workArea.y + workArea.height - DIAL_CANVAS_H + OPEN_SLACK.bottom,
  );
  const bounds = {
    x: Math.round(x),
    y: Math.round(y),
    width: DIAL_CANVAS_W,
    height: DIAL_CANVAS_H,
  };
  return { bounds, core: { x: bounds.x + DIAL_CORE_X, y: bounds.y + DIAL_CORE_Y } };
}

/**
 * Where the closed core goes while dragging. `rawCenter` is the unclamped center (start plus every
 * pointer delta), so dragging past a screen edge onto the next monitor works: the display nearest
 * to the raw center wins, then the core is kept inside it.
 */
export function resolveDragCenter(
  rawCenter: DialPoint,
  displays: ReadonlyArray<DialDisplay>,
): { readonly center: DialPoint; readonly displayId: number | null } {
  const display = nearestDisplay(displays, rawCenter);
  if (!display) return { center: rawCenter, displayId: null };
  return { center: clampCompactCenter(rawCenter, display.workArea), displayId: display.id };
}

/** On release, a core within `DIAL_EDGE_MAGNET` of a left or right edge sticks to it. */
export function magnetizeToEdge(center: DialPoint, workArea: DialRect): DialPoint {
  const half = DIAL_COMPACT / 2 + COMPACT_MARGIN;
  const leftX = workArea.x + half;
  const rightX = workArea.x + workArea.width - half;
  if (center.x - leftX <= DIAL_EDGE_MAGNET) return { x: leftX, y: center.y };
  if (rightX - center.x <= DIAL_EDGE_MAGNET) return { x: rightX, y: center.y };
  return center;
}

/** Explicit "Dock to nearest edge": always goes to the closer left or right edge. */
export function dockToNearestEdge(center: DialPoint, workArea: DialRect): DialPoint {
  const half = DIAL_COMPACT / 2 + COMPACT_MARGIN;
  const toLeft = center.x < workArea.x + workArea.width / 2;
  return clampCompactCenter(
    { x: toLeft ? workArea.x + half : workArea.x + workArea.width - half, y: center.y },
    workArea,
  );
}

/** Saved positions: core center per display id (older files saved the open canvas origin). */
export type SavedDialCenters = Record<string, { readonly x: number; readonly y: number }>;

export function parseSavedDialCenters(raw: unknown): SavedDialCenters {
  if (!raw || typeof raw !== "object") return {};
  const input = raw as Record<string, unknown>;
  // v2 files: { version: 2, centers: { [displayId]: {x, y} } }. v1 files stored canvas origins.
  const isV2 = input["version"] === 2 && input["centers"] && typeof input["centers"] === "object";
  const entries = isV2 ? (input["centers"] as Record<string, unknown>) : input;
  const out: Record<string, { x: number; y: number }> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (!value || typeof value !== "object") continue;
    const { x, y } = value as { x?: unknown; y?: unknown };
    if (typeof x !== "number" || typeof y !== "number") continue;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[key] = isV2 ? { x, y } : { x: x + DIAL_CORE_X, y: y + DIAL_CORE_Y };
  }
  return out;
}

export function serializeSavedDialCenters(centers: SavedDialCenters): string {
  return JSON.stringify({ version: 2, centers }, null, 2);
}

/** Default spot: bottom-right corner of the work area. */
export function defaultDialCenter(workArea: DialRect): DialPoint {
  return clampCompactCenter(
    { x: workArea.x + workArea.width - 64, y: workArea.y + workArea.height - 64 },
    workArea,
  );
}

/**
 * Where the core should live given the displays that exist now. Keeps `current` when it is still
 * on a display; otherwise (display removed or resized) uses that display's saved spot or the default.
 */
export function recoverDialCenter(input: {
  readonly current: DialPoint | null;
  readonly displays: ReadonlyArray<DialDisplay>;
  readonly saved: SavedDialCenters;
  readonly fallbackDisplayId?: number;
}): DialPoint | null {
  const { current, displays, saved } = input;
  if (displays.length === 0) return current;
  if (current) {
    const host = displays.find((d) => rectContainsPoint(d.workArea, current));
    if (host) return clampCompactCenter(current, host.workArea);
  }
  const target =
    (current ? nearestDisplay(displays, current) : undefined) ??
    displays.find((d) => d.id === input.fallbackDisplayId) ??
    displays[0]!;
  const savedCenter = saved[String(target.id)];
  if (savedCenter && rectContainsPoint(target.workArea, savedCenter)) {
    return clampCompactCenter(savedCenter, target.workArea);
  }
  return defaultDialCenter(target.workArea);
}

export type DialRingState = "" | "running" | "question" | "waiting" | "stale" | "results";

interface RingStateInput {
  readonly activeCount?: number;
  readonly waitingCount?: number;
  readonly questionCount?: number;
  readonly activityStale?: boolean;
  readonly unseenResultCount?: number;
  readonly threads?: ReadonlyArray<{
    readonly status?: string;
    readonly pendingRequestKind?: string | null;
  }>;
}

/**
 * Ring colour of the closed dial. Amber when anything needs an approval, violet when every waiting
 * thread only asked a question, emerald while something runs, plain otherwise. No counters.
 *
 * Self-contained on purpose: its source is inlined into the dial page.
 */
export const dialRingState = function dialRingState(state: RingStateInput): DialRingState {
  if (state.activityStale) return "stale";
  const waiting = (state && state.waitingCount) || 0;
  const active = (state && state.activeCount) || 0;
  const threads = (state && state.threads) || [];
  const waitingThreads = threads.filter((t) => t.status === "waiting");
  if (waiting > 0 || waitingThreads.length > 0) {
    const questionOnly =
      typeof state.questionCount === "number"
        ? waiting > 0 && waiting === state.questionCount
        : waitingThreads.length > 0 &&
          waitingThreads.every((t) => t.pendingRequestKind === "user_input");
    return questionOnly ? "question" : "waiting";
  }
  return active > 0 ? "running" : (state.unseenResultCount ?? 0) > 0 ? "results" : "";
};
