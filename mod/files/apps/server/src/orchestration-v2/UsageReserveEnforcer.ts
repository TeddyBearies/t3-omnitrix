import { CommandId, type OrchestrationV2Run, type RunId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as UsageReserveGate from "../usage/UsageReserveGate.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/**
 * The start gate only looks at quota when a turn begins, so a long turn could run well past the
 * floor. While a turn is running this re-reads the quota about once a minute and interrupts the
 * turn as soon as a reading is at or below the floor.
 */
export const ENFORCE_INTERVAL = Duration.seconds(60);
/** A reading older than this is re-read before it is trusted. Just under one interval. */
export const ENFORCE_MAX_AGE_MS = 55_000;
/** Interrupts that did not take (an unresponsive provider) are retried this many times. */
export const MAX_STOP_ATTEMPTS = 3;

/** Only a turn that is working uses quota. A queued or waiting one is held by the start gate. */
export const usesQuota = (run: Pick<OrchestrationV2Run, "status">) =>
  run.status === "starting" || run.status === "running";

export const stopReason = (label: string, minimum: number) =>
  `Stopped by your usage limit: ${label} reached the ${minimum}% reserve. Open Usage → Limits to change or remove the limit, then continue.`;

const makeEnforcer = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const gate = yield* UsageReserveGate.UsageReserveGate;
  const active = new Map<RunId, OrchestrationV2Run>();
  const attempts = new Map<RunId, number>();

  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      Effect.sync(() => {
        if (event.type !== "run.created" && event.type !== "run.updated") return;
        const run = event.payload;
        if (usesQuota(run)) {
          active.set(run.id, run);
        } else {
          active.delete(run.id);
          attempts.delete(run.id);
        }
      }),
    ),
  );

  const stop = Effect.fn("UsageReserveEnforcer.stop")(function* (
    run: OrchestrationV2Run,
    reason: string,
  ) {
    const attempt = (attempts.get(run.id) ?? 0) + 1;
    if (attempt > MAX_STOP_ATTEMPTS) return;
    attempts.set(run.id, attempt);
    yield* threads
      .dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`usage-reserve-stop:${run.id}:${attempt}`),
        threadId: run.threadId,
        runId: run.id,
        reason,
        // Queued follow-ups wait for you instead of failing one by one against the same floor.
        holdQueue: true,
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.usage-reserve.interrupt-failed", {
            threadId: run.threadId,
            runId: run.id,
            attempt,
            cause,
          }),
        ),
      );
  });

  const sweep = Effect.fn("UsageReserveEnforcer.sweep")(function* () {
    for (const run of [...active.values()]) {
      // `waiting` means the reading is stale or unavailable. That never stops a turn: only a
      // fresh reading at or below the floor does.
      const verdict = yield* Effect.result(
        gate.check(run.modelSelection, true, ENFORCE_MAX_AGE_MS),
      );
      if (verdict._tag === "Failure" && !verdict.failure.waiting) {
        yield* stop(run, stopReason(verdict.failure.label, verdict.failure.minimum));
      }
    }
  });

  return sweep;
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeEnforcer;
    yield* forkParked(
      Effect.forever(
        Effect.sleep(ENFORCE_INTERVAL).pipe(
          Effect.andThen(sweep()),
          Effect.catchCause((cause) =>
            Effect.logWarning("orchestration-v2.usage-reserve.sweep-failed", { cause }),
          ),
        ),
      ),
    );
  }),
);
