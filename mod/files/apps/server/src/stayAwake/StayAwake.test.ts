import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { updateOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as Settings from "../serverSettings.ts";
import { NO_SIGNALS, type StayAwakeSignals } from "./decide.ts";
import type { LidControl } from "./lid.ts";
import * as StayAwake from "./StayAwake.ts";

it.effect("holds for a call or a session, keeps lid sleep in step, and obeys let it sleep", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    updateOmnitrixServerConfig(
      { modules: { stayAwake: { enabled: true, lidClosed: true } } },
      config.stateDir,
    );
    let signals: StayAwakeSignals = { ...NO_SIGNALS, onPower: false, batteryPercent: 90 };
    let lidOff = false;
    const lid: LidControl = {
      ready: () => true,
      active: () => lidOff,
      blocked: () => false,
      set: async (value) => {
        lidOff = value;
      },
      releaseSync: () => {
        lidOff = false;
      },
      setUp: async () => {},
      remove: async () => {},
    };
    const service = yield* StayAwake.make({
      platform: "mac",
      read: async () => ({ signals, conflict: false }),
      lid,
      lidClosed: async () => false,
      sleepDisplay: async () => {},
    });
    const busy = yield* Queue.unbounded<boolean>();
    const held = yield* Queue.unbounded<boolean>();
    yield* service.wanted(Stream.fromQueue(busy)).pipe(
      Stream.changes,
      Stream.runForEach((value) => Queue.offer(held, value)),
      Effect.forkScoped,
    );

    yield* Queue.offer(busy, false);
    expect(yield* Queue.take(held)).toBe(false);

    signals = { ...signals, call: true };
    yield* service.refresh;
    expect(yield* Queue.take(held)).toBe(true);
    expect(lidOff).toBe(true);

    expect(yield* service.act({ type: "sleep" })).toMatchObject({ awake: false, paused: "you" });
    expect(yield* Queue.take(held)).toBe(false);
    expect(lidOff).toBe(false);

    expect(yield* service.act({ type: "start", minutes: 30 })).toMatchObject({
      awake: true,
      reasons: ["timer", "call"],
    });
    expect(yield* Queue.take(held)).toBe(true);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Settings.layerTest().pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "stay-awake-" })),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);
