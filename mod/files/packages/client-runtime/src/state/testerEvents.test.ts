import type { TesterEvent, TesterState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vite-plus/test";

import { accumulateTesterEvents } from "./testerEvents.ts";

const state = { runs: [] } as unknown as TesterState;
const live = (label: string) => ({
  runId: "run-1",
  phaseDetail: label,
  activity: null,
});
const event = (seq: number, body: Partial<TesterEvent>) =>
  ({ seq, kind: body.state ? "session_state" : "activity", ...body }) as TesterEvent;

describe("the Tester's event feed", () => {
  it("keeps the last full state with each newer live update", () => {
    const newer = { runs: [] } as unknown as TesterState;
    const seen = Effect.runSync(
      Stream.fromIterable([
        event(1, { live: live("too early") }),
        event(1, { state }),
        event(1, { live: live("clicking") }),
        event(2, { state: newer }),
      ]).pipe(accumulateTesterEvents, Stream.runCollect),
    );
    expect(Array.from(seen)).toEqual([
      { seq: 1, state, live: null },
      { seq: 1, state, live: live("clicking") },
      { seq: 2, state: newer, live: null },
    ]);
    expect(Array.from(seen)[1]!.state).toBe(state);
  });

  it("keeps the newest picture through the updates that follow it", () => {
    const seen = Effect.runSync(
      Stream.fromIterable([
        event(1, { state }),
        event(1, { live: { ...live("looking"), picture: "one" } }),
        event(1, { live: live("clicking") }),
        event(2, { state }),
      ]).pipe(accumulateTesterEvents, Stream.runCollect),
    );
    expect(Array.from(seen).at(-1)?.picture).toEqual({ runId: "run-1", data: "one" });
  });
});
