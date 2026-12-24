/**
 * Whether the Mac should stay awake right now. Pure: the service feeds it readings and keeps the
 * memory it returns.
 */
import type { StayAwakePause, StayAwakePrefs, StayAwakeReason } from "@t3tools/contracts";

export interface StayAwakeSignals {
  readonly onPower: boolean;
  readonly batteryPercent: number | null;
  /** 0 nominal, 1 moderate, 2 heavy, 3 and up critical. */
  readonly thermalLevel: number;
  readonly externalDisplay: boolean;
  readonly remoteSession: boolean;
  readonly call: boolean;
  /** An agent outside Omnitrix showed activity recently. */
  readonly outsideAgent: boolean;
}

export const NO_SIGNALS: StayAwakeSignals = {
  onPower: true,
  batteryPercent: null,
  thermalLevel: 0,
  externalDisplay: false,
  remoteSession: false,
  call: false,
  outsideAgent: false,
};

export interface StayAwakeMemory {
  readonly agentsBusy: boolean;
  /** When Omnitrix's own agents last went idle. */
  readonly agentsIdleSince: number | null;
  readonly session: { readonly endsAt: number | null } | null;
  /** "Let it sleep": ignore the automatic reasons until none is left. */
  readonly dismissed: boolean;
  readonly batteryPaused: boolean;
  readonly heatPaused: boolean;
  /** Since when the Mac has been hot (or, while paused, cool again). */
  readonly heatSince: number | null;
}

export const INITIAL_MEMORY: StayAwakeMemory = {
  agentsBusy: false,
  agentsIdleSince: null,
  session: null,
  dismissed: false,
  batteryPaused: false,
  heatPaused: false,
  heatSince: null,
};

// Bridges back-to-back runs, the same gap the plain "while agents work" hold allows.
export const AGENT_GRACE_MS = 60_000;
export const HOT_AFTER_MS = 30_000;
export const COOL_AFTER_MS = 60_000;
// Stops a battery hovering at the floor from switching the hold on and off.
const BATTERY_HYSTERESIS = 5;

export interface StayAwakeDecision {
  readonly memory: StayAwakeMemory;
  readonly hold: boolean;
  readonly reasons: ReadonlyArray<StayAwakeReason>;
  readonly paused: StayAwakePause | null;
}

function decideBatteryPause(
  prefs: StayAwakePrefs,
  signals: StayAwakeSignals,
  wasPaused: boolean,
): boolean {
  const percent = signals.batteryPercent;
  if (prefs.batteryFloor <= 0 || signals.onPower || percent === null) return false;
  if (percent <= prefs.batteryFloor) return true;
  return wasPaused && percent <= prefs.batteryFloor + BATTERY_HYSTERESIS;
}

function decideHeatPause(
  prefs: StayAwakePrefs,
  signals: StayAwakeSignals,
  memory: StayAwakeMemory,
  now: number,
): Pick<StayAwakeMemory, "heatPaused" | "heatSince"> {
  if (!prefs.pauseWhenHot) return { heatPaused: false, heatSince: null };
  const changing = memory.heatPaused ? signals.thermalLevel < 2 : signals.thermalLevel >= 2;
  if (!changing) return { heatPaused: memory.heatPaused, heatSince: null };
  const since = memory.heatSince ?? now;
  const after = memory.heatPaused ? COOL_AFTER_MS : HOT_AFTER_MS;
  return now - since >= after
    ? { heatPaused: !memory.heatPaused, heatSince: null }
    : { heatPaused: memory.heatPaused, heatSince: since };
}

export function decide(input: {
  readonly prefs: StayAwakePrefs;
  readonly signals: StayAwakeSignals;
  readonly memory: StayAwakeMemory;
  /** The General setting "Keep awake while agents work". */
  readonly agentsEnabled: boolean;
  /** Omnitrix has a run in progress. */
  readonly agentsBusy: boolean;
  readonly now: number;
}): StayAwakeDecision {
  const { prefs, signals, memory, now } = input;
  const agentsIdleSince = input.agentsBusy
    ? null
    : memory.agentsBusy
      ? now
      : memory.agentsIdleSince;
  const ownAgents =
    input.agentsBusy || (agentsIdleSince !== null && now - agentsIdleSince < AGENT_GRACE_MS);
  const agentMemory = { agentsBusy: input.agentsBusy, agentsIdleSince };

  // Switched off, this is exactly the plain "while agents work" hold: no extra reasons, no pauses.
  if (!prefs.enabled) {
    const hold = input.agentsEnabled && ownAgents;
    return {
      memory: { ...INITIAL_MEMORY, ...agentMemory },
      hold,
      reasons: hold ? ["agents"] : [],
      paused: null,
    };
  }

  const session =
    memory.session && memory.session.endsAt !== null && now >= memory.session.endsAt
      ? null
      : memory.session;

  const automatic: Array<StayAwakeReason> = [];
  if (input.agentsEnabled && (ownAgents || signals.outsideAgent)) automatic.push("agents");
  if (prefs.onPower && signals.onPower) automatic.push("power");
  if (prefs.externalDisplay && signals.externalDisplay) automatic.push("display");
  if (prefs.remoteSession && signals.remoteSession) automatic.push("remote");
  if (prefs.calls && signals.call) automatic.push("call");

  const dismissed = memory.dismissed && automatic.length > 0 && session === null;
  const reasons: Array<StayAwakeReason> = [
    ...(session ? [session.endsAt === null ? ("manual" as const) : ("timer" as const)] : []),
    ...automatic,
  ];

  const batteryPaused = decideBatteryPause(prefs, signals, memory.batteryPaused);
  const heat = decideHeatPause(prefs, signals, memory, now);
  const paused: StayAwakePause | null =
    reasons.length === 0
      ? null
      : heat.heatPaused
        ? "heat"
        : batteryPaused
          ? "battery"
          : dismissed
            ? "you"
            : null;

  return {
    memory: { ...agentMemory, ...heat, session, dismissed, batteryPaused },
    hold: reasons.length > 0 && paused === null,
    reasons,
    paused,
  };
}
