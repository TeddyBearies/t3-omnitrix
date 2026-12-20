import { expect, it } from "@effect/vitest";
import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { usageReserveDraft, usageReserveKey } from "@t3tools/shared/usageLimits";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageReserveGate from "./UsageReserveGate.ts";

const NOW = Date.parse("2026-12-13T09:00:00.000Z");
const instanceId = ProviderInstanceId.make("claude");
const iso = (time: number) => DateTime.formatIso(DateTime.makeUnsafe(time));
const checkedAt = iso(NOW);
const weeklyOpus: ServerProviderUsageWindow = {
  id: "seven_day_opus",
  kind: "weekly",
  label: "Weekly Opus",
  usedPercent: 80,
  resetsAt: iso(NOW + 60_000),
};
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated", email: "account@example.test" },
  checkedAt,
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: { checkedAt, windows: [weeklyOpus] },
};
const opus = { instanceId, model: "claude-opus-4-8" };
const sonnet = { instanceId, model: "claude-sonnet-4-6" };
const id = usageReserveKey(instanceId, weeklyOpus);
const rule = {
  ...usageReserveDraft(provider, weeklyOpus)!,
  minimumRemaining: 20,
  revision: "first",
};

it.effect("keeps the exact threshold closed until a verified refill or removal", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const snapshot = yield* Ref.make(provider);
    const registry = Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Ref.get(snapshot).pipe(Effect.map((current) => [current])),
      refreshInstance: () => Ref.get(snapshot).pipe(Effect.map((current) => [current])),
      streamChanges: Stream.empty,
    });
    yield* Effect.gen(function* () {
      const gate = yield* UsageReserveGate.UsageReserveGate;
      const settings = yield* ServerSettings.ServerSettingsService;
      const starts = yield* Ref.make(0);
      const start = Ref.update(starts, (count) => count + 1);

      yield* gate.admit(sonnet, start);
      for (const failure of yield* Effect.all(
        [Effect.result(gate.admit(opus, start)), Effect.result(gate.admit(opus, start))],
        { concurrency: 2 },
      )) {
        expect(failure).toMatchObject({
          _tag: "Failure",
          failure: { waiting: false, minimum: 20 },
        });
      }
      expect(yield* Ref.get(starts)).toBe(1);

      yield* TestClock.setTime(NOW + 60_000);
      expect(yield* Effect.result(gate.admit(opus, start))).toMatchObject({
        _tag: "Failure",
        failure: { waiting: true },
      });
      const afterReset = iso(NOW + 60_000);
      yield* Ref.set(snapshot, {
        ...provider,
        usageLimits: {
          checkedAt: afterReset,
          windows: [{ ...weeklyOpus, usedPercent: 14, resetsAt: iso(NOW + 120_000) }],
        },
      });
      yield* gate.admit(opus, start);

      yield* Ref.set(snapshot, provider);
      yield* settings.updateSettings({
        usageReserveEdits: { [id]: { expectedRevision: "first", value: null } },
      });
      yield* gate.admit(opus, start);
      expect(yield* Ref.get(starts)).toBe(3);
    }).pipe(
      Effect.provide(
        UsageReserveGate.layer.pipe(
          Layer.provideMerge(
            ServerSettings.ServerSettingsService.layerTest({ usageReserves: { [id]: rule } }),
          ),
          Layer.provide(registry),
        ),
      ),
    );
  }),
);

interface Gate {
  readonly check: (
    model: ModelSelection,
  ) => Effect.Effect<void, UsageReserveGate.UsageReserveBlocked>;
}
const antigravityId = ProviderInstanceId.make("antigravity");
const antigravityWindow = (
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  usedPercent: number,
): ServerProviderUsageWindow => ({
  id,
  kind,
  label: id,
  usedPercent,
  resetsAt: iso(NOW + 3_600_000),
});
const antigravity = (
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  readAt = NOW,
): ServerProvider => ({
  instanceId: antigravityId,
  driver: ProviderDriverKind.make("antigravity"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  // Antigravity reports its sign-in unchecked until a session starts.
  auth: { status: "unknown" },
  checkedAt: iso(readAt),
  models: [
    {
      slug: "gemini-3.8-flash-high",
      name: "Gemini 3.8 Flash (High)",
      isCustom: false,
      aliases: ["antigravity-default"],
      capabilities: null,
    },
    { slug: "claude-opus-5-5", name: "Claude Opus", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
  usageLimits: { checkedAt: iso(readAt), credentialFingerprint: "google-account", windows },
});
const geminiWeekly = antigravityWindow("gemini-weekly", "weekly", 85);
const sharedWeekly = antigravityWindow("3p-weekly", "weekly", 90);
const reserveFor = (current: ServerProvider, window: ServerProviderUsageWindow) => ({
  id: usageReserveKey(antigravityId, window),
  rule: {
    ...usageReserveDraft(current, window)!,
    minimumRemaining: 20,
    revision: "first",
  },
});

it.effect("holds Antigravity turns only for the models a reserved window meters", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const current = antigravity([geminiWeekly, sharedWeekly]);
    const registry = Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([current]),
      refreshInstance: () => Effect.succeed([current]),
      streamChanges: Stream.empty,
    });
    const gemini = reserveFor(current, geminiWeekly);
    const shared = reserveFor(current, sharedWeekly);
    expect(gemini.rule.accountIdentity).toContain("google-account");
    const modelOf = (model: string) => ({ instanceId: antigravityId, model });
    const blocked = (gate: Gate, model: string) => gate.check(modelOf(model)).pipe(Effect.result);
    // Only the Gemini reserve exists: Gemini and the default alias hold; Claude passes.
    yield* Effect.gen(function* () {
      const gate = yield* UsageReserveGate.UsageReserveGate;
      expect((yield* blocked(gate, "gemini-3.8-flash-high"))._tag).toBe("Failure");
      expect((yield* blocked(gate, "antigravity-default"))._tag).toBe("Failure");
      expect((yield* blocked(gate, "claude-opus-5-5"))._tag).toBe("Success");
    }).pipe(
      Effect.provide(
        UsageReserveGate.layer.pipe(
          Layer.provideMerge(
            ServerSettings.ServerSettingsService.layerTest({
              usageReserves: { [gemini.id]: gemini.rule },
            }),
          ),
          Layer.provide(registry),
        ),
      ),
    );
    // Only the shared reserve exists: Claude and GPT hold; Gemini passes.
    yield* Effect.gen(function* () {
      const gate = yield* UsageReserveGate.UsageReserveGate;
      expect((yield* blocked(gate, "claude-opus-5-5"))._tag).toBe("Failure");
      expect((yield* blocked(gate, "gpt-oss-120b-medium"))._tag).toBe("Failure");
      expect((yield* blocked(gate, "gemini-3.8-flash-high"))._tag).toBe("Success");
      expect((yield* blocked(gate, "antigravity-default"))._tag).toBe("Success");
    }).pipe(
      Effect.provide(
        UsageReserveGate.layer.pipe(
          Layer.provideMerge(
            ServerSettings.ServerSettingsService.layerTest({
              usageReserves: { [shared.id]: shared.rule },
            }),
          ),
          Layer.provide(registry),
        ),
      ),
    );
  }),
);

it.effect("waits for the quota reading Antigravity publishes after a refresh", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const stale = antigravity([geminiWeekly], NOW - 10 * 60_000);
    const fresh = antigravity([{ ...geminiWeekly, usedPercent: 50 }]);
    const snapshot = yield* Ref.make(stale);
    // The refresh returns the old reading; the new one arrives on the change stream.
    const registry = Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Ref.get(snapshot).pipe(Effect.map((row) => [row])),
      refreshInstance: () => Ref.get(snapshot).pipe(Effect.map((row) => [row])),
      streamChanges: Stream.fromEffect(Ref.set(snapshot, fresh).pipe(Effect.as([fresh]))),
    });
    const reserve = reserveFor(stale, geminiWeekly);
    yield* Effect.gen(function* () {
      const gate = yield* UsageReserveGate.UsageReserveGate;
      yield* gate.check({ instanceId: antigravityId, model: "gemini-3.8-flash-high" });
    }).pipe(
      Effect.provide(
        UsageReserveGate.layer.pipe(
          Layer.provideMerge(
            ServerSettings.ServerSettingsService.layerTest({
              usageReserves: { [reserve.id]: reserve.rule },
            }),
          ),
          Layer.provide(registry),
        ),
      ),
    );
  }),
);

it.effect("never blocks live turns on orphaned rules or transient timeouts with healthy headroom", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const healthyStale = antigravity(
      [{ ...geminiWeekly, usedPercent: 20 }],
      NOW - 20 * 60_000,
    );
    const registry = Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([healthyStale]),
      refreshInstance: () => Effect.succeed([healthyStale]),
      streamChanges: Stream.empty,
    });
    const staleRule = reserveFor(healthyStale, geminiWeekly);
    const orphanedRule = {
      id: usageReserveKey(antigravityId, { id: "removed-window", kind: "weekly" }),
      rule: {
        ...staleRule.rule,
        windowId: "removed-window",
        label: "Removed",
      },
    };
    yield* Effect.gen(function* () {
      const gate = yield* UsageReserveGate.UsageReserveGate;
      // 80% remaining vs 20% floor -> gracefully passes even if refresh stayed stale (< 60m);
      // orphaned window does not block turns either.
      yield* gate.check({ instanceId: antigravityId, model: "gemini-3.8-flash-high" });
    }).pipe(
      Effect.provide(
        UsageReserveGate.layer.pipe(
          Layer.provideMerge(
            ServerSettings.ServerSettingsService.layerTest({
              usageReserves: {
                [staleRule.id]: staleRule.rule,
                [orphanedRule.id]: orphanedRule.rule,
              },
            }),
          ),
          Layer.provide(registry),
        ),
      ),
    );
  }),
);
