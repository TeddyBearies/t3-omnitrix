import {
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type UsageReserve,
} from "@t3tools/contracts";
import {
  matchingUsageReserve,
  USAGE_RESERVE_GRACE_MS,
  USAGE_RESERVE_REFRESH_MS,
  usageReserveAccount,
  usageReserveStatus,
} from "@t3tools/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

export class UsageReserveBlocked extends Schema.TaggedError<UsageReserveBlocked>()(
  "UsageReserveBlocked",
  { label: Schema.String, minimum: Schema.Number, waiting: Schema.Boolean },
) {
  override get message() {
    return this.waiting
      ? `Waiting for a fresh ${this.label} quota reading. Open Usage → Limits to refresh or manage the limit.`
      : `${this.label} is at your ${this.minimum}% reserve. Open Usage → Limits to manage the limit, then retry.`;
  }
}

export class UsageReserveGate extends Context.Reference<{
  /**
   * `maxAgeMs` is how old a reading may be before a refresh is attempted (default: 5 minutes). A
   * caller watching a turn already in progress passes a short one so the floor is noticed fast.
   */
  readonly check: (
    model: ModelSelection,
    refresh?: boolean,
    maxAgeMs?: number,
  ) => Effect.Effect<void, UsageReserveBlocked>;
  readonly admit: <A, E, R>(
    model: ModelSelection,
    operation: Effect.Effect<A, E, R>,
    guardedOperation?: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | UsageReserveBlocked, R>;
}>("t3/usage/UsageReserveGate", {
  defaultValue: () => ({ check: () => Effect.void, admit: (_, operation) => operation }),
}) {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const locks = new Map<string, Semaphore.Semaphore>();
  const probeAfter = new Map<ProviderInstanceId, number>();
  let savedRules: ReadonlyArray<UsageReserve> = [];

  const read = Effect.fn("UsageReserveGate.read")(function* (model: ModelSelection) {
    const latest = yield* Effect.option(settings.getSettings);
    if (latest._tag === "Some") savedRules = Object.values(latest.value.usageReserves);
    if (savedRules.length === 0)
      return { provider: undefined, rules: [], lockKey: model.instanceId };
    const provider = (yield* providers.getProviders).find(
      (row) => row.instanceId === model.instanceId,
    );
    const account = provider && usageReserveAccount(provider);
    // A model can be chosen by alias (Antigravity's "antigravity-default"); a reserve applies to
    // the model the alias resolves to, not to whichever pool the alias happens to name.
    const slug =
      provider?.models.find(
        (candidate) =>
          candidate.slug === model.model || candidate.aliases?.includes(model.model) === true,
      )?.slug ?? model.model;
    const rules = savedRules.filter((rule) =>
      matchingUsageReserve(rule, model.instanceId, account, slug),
    );
    return { provider, rules, lockKey: account ?? model.instanceId };
  });

  const check = Effect.fn("UsageReserveGate.check")(function* (
    model: ModelSelection,
    refresh = true,
    maxAgeMs = USAGE_RESERVE_REFRESH_MS,
  ) {
    let { provider, rules } = yield* read(model);
    if (rules.length === 0) return;
    let now = yield* Clock.currentTimeMillis;
    if (
      refresh &&
      rules.some(
        (rule) => usageReserveStatus(rule, provider, now, { maxAgeMs }).state === "waiting",
      ) &&
      now >= (probeAfter.get(model.instanceId) ?? 0)
    ) {
      probeAfter.set(model.instanceId, now + 30_000);
      const startedAt = now;
      const settled = (rows: ReadonlyArray<ServerProvider>) => {
        const row = rows.find((candidate) => candidate.instanceId === model.instanceId);
        return rules.every(
          (rule) => usageReserveStatus(rule, row, startedAt, { maxAgeMs }).state !== "waiting",
        );
      };
      // Some drivers (Antigravity) publish their quota read after the refresh returns, so also
      // wait, within the same budget, for a published reading. Subscribe before refreshing.
      const published = yield* providers.streamChanges.pipe(
        Stream.filter(settled),
        Stream.runHead,
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      yield* Effect.gen(function* () {
        const rows = yield* providers.refreshInstance(model.instanceId);
        if (!settled(rows) && !settled(yield* providers.getProviders)) yield* Fiber.join(published);
      }).pipe(Effect.timeoutOption("8 seconds"), Effect.ensuring(Fiber.interrupt(published)));
      ({ provider, rules } = yield* read(model));
      now = yield* Clock.currentTimeMillis;
    }
    for (const rule of rules) {
      const status = usageReserveStatus(rule, provider, now);
      if (status.state === "blocked") {
        return yield* new UsageReserveBlocked({
          label: rule.label,
          minimum: rule.minimumRemaining,
          waiting: false,
        });
      }
      if (status.state === "waiting") {
        // When a reading is slightly stale (15–60 min) and a transient refresh timed out, do not
        // lock the user out if their last reading was comfortably (>10%) above the reserve floor.
        const comfortablyAbove =
          !status.expiredReset &&
          typeof status.lastRemaining === "number" &&
          typeof status.checkedAt === "number" &&
          now - status.checkedAt < USAGE_RESERVE_GRACE_MS &&
          status.lastRemaining > rule.minimumRemaining + 10;
        if (comfortablyAbove) continue;
        return yield* new UsageReserveBlocked({
          label: rule.label,
          minimum: rule.minimumRemaining,
          waiting: true,
        });
      }
    }
  });

  const admit = Effect.fn("UsageReserveGate.admit")(function* <A, E, R>(
    model: ModelSelection,
    operation: Effect.Effect<A, E, R>,
    guardedOperation?: Effect.Effect<A, E, R>,
  ) {
    const { rules, lockKey } = yield* read(model);
    if (rules.length === 0) return yield* operation;
    const lock = locks.get(lockKey) ?? Semaphore.makeUnsafe(1);
    locks.set(lockKey, lock);
    return yield* lock.withPermits(1)(Effect.andThen(check(model), guardedOperation ?? operation));
  });
  return { check, admit };
});

export const layer = Layer.effect(UsageReserveGate, make);
