import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_STAY_AWAKE_PREFS, type StayAwakePrefs } from "@t3tools/contracts";

import {
  decide,
  INITIAL_MEMORY,
  NO_SIGNALS,
  type StayAwakeMemory,
  type StayAwakeSignals,
} from "./decide.ts";

const on: StayAwakePrefs = { ...DEFAULT_STAY_AWAKE_PREFS, enabled: true };
const unplugged = { onPower: false, batteryPercent: 80 } as const;

/** Runs a timeline of readings, carrying memory from one to the next. */
function timeline(prefs: StayAwakePrefs, start: StayAwakeMemory = INITIAL_MEMORY) {
  let memory = start;
  return (now: number, signals: Partial<StayAwakeSignals> = {}, agentsBusy = false) => {
    const result = decide({
      prefs,
      signals: { ...NO_SIGNALS, ...unplugged, ...signals },
      memory,
      agentsEnabled: true,
      agentsBusy,
      now,
    });
    memory = result.memory;
    return result;
  };
}

describe("decide", () => {
  it("switched off, holds only for Omnitrix's own agents, with a short grace and no pauses", () => {
    const at = timeline(DEFAULT_STAY_AWAKE_PREFS);
    expect(at(0, { onPower: true, call: true, outsideAgent: true }).hold).toBe(false);
    expect(at(1_000, { batteryPercent: 3 }, true)).toMatchObject({ hold: true, paused: null });
    expect(at(2_000).hold).toBe(true);
    expect(at(61_000).hold).toBe(true);
    expect(at(62_001).hold).toBe(false);
  });

  it("names every reason that applies and ignores the ones switched off", () => {
    const all = {
      onPower: true,
      externalDisplay: true,
      remoteSession: true,
      call: true,
      outsideAgent: true,
    };
    expect(timeline(on)(0, all).reasons).toEqual(["agents", "power", "display", "remote", "call"]);
    expect(timeline({ ...on, onPower: false, calls: false })(0, all).reasons).toEqual([
      "agents",
      "display",
      "remote",
    ]);
  });

  it("lets it sleep when asked until the automatic reasons have cleared", () => {
    const at = timeline(on, { ...INITIAL_MEMORY, dismissed: true });
    expect(at(0, { call: true })).toMatchObject({ hold: false, paused: "you" });
    expect(at(1, {})).toMatchObject({ hold: false, paused: null });
    expect(at(2, { call: true }).hold).toBe(true);
  });

  it("pauses at the battery floor, not flapping around it, and resumes on power", () => {
    const at = timeline(on);
    expect(at(0, { call: true, batteryPercent: 21 }).hold).toBe(true);
    expect(at(1, { call: true, batteryPercent: 20 })).toMatchObject({
      hold: false,
      paused: "battery",
    });
    expect(at(2, { call: true, batteryPercent: 24 }).paused).toBe("battery");
    expect(at(3, { call: true, batteryPercent: 24, onPower: true }).paused).toBe(null);
    expect(at(4, { call: true, batteryPercent: 24 }).paused).toBe(null);
  });

  it("pauses only for sustained heat and waits for it to cool", () => {
    const at = timeline(on);
    const hot = { call: true, thermalLevel: 2 };
    const cool = { call: true, thermalLevel: 0 };
    expect(at(0, hot).hold).toBe(true);
    expect(at(20_000, cool).hold).toBe(true);
    expect(at(40_000, hot).hold).toBe(true);
    expect(at(70_000, hot)).toMatchObject({ hold: false, paused: "heat" });
    expect(at(80_000, cool).paused).toBe("heat");
    expect(at(139_000, cool).paused).toBe("heat");
    expect(at(140_000, cool)).toMatchObject({ hold: true, paused: null });
  });

  it("ends a timed session on time", () => {
    const at = timeline(on, { ...INITIAL_MEMORY, session: { endsAt: 60_000 } });
    expect(at(59_999)).toMatchObject({ hold: true, reasons: ["timer"] });
    expect(at(60_000)).toMatchObject({ hold: false, reasons: [] });
  });
});
