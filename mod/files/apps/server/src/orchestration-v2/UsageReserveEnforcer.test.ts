import { expect, it } from "@effect/vitest";
import {
  type ModelSelection,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as UsageReserveGate from "../usage/UsageReserveGate.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as UsageReserveEnforcer from "./UsageReserveEnforcer.ts";

const instanceId = ProviderInstanceId.make("antigravity");
const gemini: ModelSelection = { instanceId, model: "gemini-4-neon" };
const threadId = ThreadId.make("thread-1");

const runWith = (id: string, status: OrchestrationV2Run["status"]) =>
  ({ id: RunId.make(id), threadId, modelSelection: gemini, status }) as OrchestrationV2Run;
const runUpdated = (run: OrchestrationV2Run) =>
  ({ type: "run.updated", payload: run }) as unknown as OrchestrationV2DomainEvent;

/**
 * Runs `body` against the enforcer with a gate that answers from `verdict`. `body` publishes domain
 * events, advances the clock, and reads back the commands the enforcer dispatched.
 */
const arrange = <A>(
  verdict: Ref.Ref<"blocked" | "waiting" | "open">,
  body: (control: {
    readonly publish: (run: OrchestrationV2Run) => Effect.Effect<void>;
    readonly tick: Effect.Effect<void>;
    readonly commands: Ref.Ref<ReadonlyArray<OrchestrationV2Command>>;
    readonly checks: Ref.Ref<ReadonlyArray<{ refresh?: boolean; maxAgeMs?: number }>>;
  }) => Effect.Effect<A>,
) =>
  Effect.gen(function* () {
    const events = yield* PubSub.unbounded<OrchestrationV2DomainEvent>();
    const commands = yield* Ref.make<ReadonlyArray<OrchestrationV2Command>>([]);
    const checks = yield* Ref.make<ReadonlyArray<{ refresh?: boolean; maxAgeMs?: number }>>([]);
    const gate = Layer.succeed(UsageReserveGate.UsageReserveGate, {
      check: (_model, refresh, maxAgeMs) =>
        Ref.update(checks, (all) => [
          ...all,
          {
            ...(refresh === undefined ? {} : { refresh }),
            ...(maxAgeMs === undefined ? {} : { maxAgeMs }),
          },
        ]).pipe(
          Effect.andThen(Ref.get(verdict)),
          Effect.flatMap((state) =>
            state === "open"
              ? Effect.void
              : Effect.fail(
                  new UsageReserveGate.UsageReserveBlocked({
                    label: "Gemini · Weekly",
                    minimum: 20,
                    waiting: state === "waiting",
                  }),
                ),
          ),
        ),
      admit: (_model, operation) => operation,
    });
    const layer = UsageReserveEnforcer.layer.pipe(
      Layer.provide(gate),
      Layer.provide(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.fromPubSub(events),
        }),
      ),
      Layer.provide(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          dispatch: ((command: OrchestrationV2Command) =>
            Ref.update(commands, (all) => [...all, command])) as never,
        }),
      ),
    );
    return yield* Effect.gen(function* () {
      // Let the stream subscriber attach before anything is published.
      yield* Effect.yieldNow;
      return yield* body({
        publish: (run) => PubSub.publish(events, runUpdated(run)).pipe(Effect.asVoid),
        tick: TestClock.adjust(UsageReserveEnforcer.ENFORCE_INTERVAL).pipe(
          Effect.andThen(Effect.yieldNow),
        ),
        commands,
        checks,
      });
    }).pipe(Effect.provide(layer), Effect.scoped);
  });

it.effect("interrupts a running turn once a fresh reading is at or below the floor", () =>
  Effect.gen(function* () {
    const verdict = yield* Ref.make<"blocked" | "waiting" | "open">("open");
    yield* arrange(verdict, ({ publish, tick, commands, checks }) =>
      Effect.gen(function* () {
        yield* publish(runWith("run-1", "running"));
        yield* Effect.yieldNow;

        yield* tick;
        expect(yield* Ref.get(commands)).toEqual([]);
        // It re-reads quota that is over a minute old instead of trusting the five-minute cache.
        expect(yield* Ref.get(checks)).toEqual([
          { refresh: true, maxAgeMs: UsageReserveEnforcer.ENFORCE_MAX_AGE_MS },
        ]);

        yield* Ref.set(verdict, "blocked");
        yield* tick;
        expect(yield* Ref.get(commands)).toMatchObject([
          {
            type: "run.interrupt",
            threadId,
            runId: "run-1",
            holdQueue: true,
            reason: UsageReserveEnforcer.stopReason("Gemini · Weekly", 20),
          },
        ]);
      }),
    );
  }),
);

it.effect("never interrupts on a stale or unavailable reading", () =>
  Effect.gen(function* () {
    const verdict = yield* Ref.make<"blocked" | "waiting" | "open">("waiting");
    yield* arrange(verdict, ({ publish, tick, commands }) =>
      Effect.gen(function* () {
        yield* publish(runWith("run-1", "running"));
        yield* Effect.yieldNow;
        yield* tick;
        yield* tick;
        expect(yield* Ref.get(commands)).toEqual([]);
      }),
    );
  }),
);

it.effect("leaves queued, waiting, and finished turns alone", () =>
  Effect.gen(function* () {
    const verdict = yield* Ref.make<"blocked" | "waiting" | "open">("blocked");
    yield* arrange(verdict, ({ publish, tick, commands, checks }) =>
      Effect.gen(function* () {
        yield* publish(runWith("queued", "queued"));
        yield* publish(runWith("asking", "waiting"));
        yield* publish(runWith("done", "running"));
        yield* publish(runWith("done", "completed"));
        yield* Effect.yieldNow;
        yield* tick;
        expect(yield* Ref.get(commands)).toEqual([]);
        expect(yield* Ref.get(checks)).toEqual([]);
      }),
    );
  }),
);

it.effect("retries an interrupt that did not take, then gives up", () =>
  Effect.gen(function* () {
    const verdict = yield* Ref.make<"blocked" | "waiting" | "open">("blocked");
    yield* arrange(verdict, ({ publish, tick, commands }) =>
      Effect.gen(function* () {
        yield* publish(runWith("stuck", "running"));
        yield* Effect.yieldNow;
        for (let index = 0; index < UsageReserveEnforcer.MAX_STOP_ATTEMPTS + 2; index++) {
          yield* tick;
        }
        const sent = yield* Ref.get(commands);
        expect(sent).toHaveLength(UsageReserveEnforcer.MAX_STOP_ATTEMPTS);
        // Each retry is a new command, so a cached receipt cannot swallow it.
        expect(new Set(sent.map((command) => command.commandId)).size).toBe(sent.length);
      }),
    );
  }),
);
