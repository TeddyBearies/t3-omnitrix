// @effect-diagnostics nodeBuiltinImport:off
/**
 * Omnitrix Stay Awake, on macOS and Windows. `KeepAwake` still owns the sleep inhibitor; this
 * decides when it is wanted, handles the closed lid, and tells clients why.
 */
import * as NodePath from "node:path";

import { StayAwakeError, type StayAwakeAction, type StayAwakeStatus } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as Settings from "../serverSettings.ts";
import { decide, INITIAL_MEMORY, NO_SIGNALS, type StayAwakeMemory } from "./decide.ts";
import { exec, makeLidControl, parseLidClosed, type LidControl } from "./lid.ts";
import { makeSignalReader, runCommand, type AgentHomes, type ReadSignals } from "./signals.ts";
import { makeProbe, makeWindowsSignalReader, WINDOWS_PROBE_COMMAND } from "./windows.ts";
import { makeWindowsLidControl } from "./windowsLid.ts";

export class StayAwake extends Context.Service<
  StayAwake,
  {
    /** Turns "Omnitrix has a run in progress" into "hold the computer awake". */
    readonly wanted: <E, R>(
      agentsBusy: Stream.Stream<boolean, E, R>,
    ) => Stream.Stream<boolean, E, R>;
    readonly status: Stream.Stream<StayAwakeStatus>;
    readonly act: (action: StayAwakeAction) => Effect.Effect<StayAwakeStatus, StayAwakeError>;
    /** Re-reads everything now, for example after a setting changed. */
    readonly refresh: Effect.Effect<void>;
  }
>()("t3/stayAwake/StayAwake") {}

const POLL_INTERVAL = "10 seconds";

const IDLE_STATUS: StayAwakeStatus = {
  platform: null,
  enabled: false,
  awake: false,
  reasons: [],
  paused: null,
  session: null,
  batteryPercent: null,
  onPower: true,
  lid: { ready: false, active: false, conflict: false, blocked: false },
};

export interface StayAwakeHost {
  /** `null` where Stay Awake does not run. */
  readonly platform: StayAwakeStatus["platform"];
  readonly read: ReadSignals;
  /** Lets go of anything `read` keeps running. The next `read` starts it again. */
  readonly stopReading?: () => void;
  readonly lid: LidControl;
  readonly lidClosed: () => Promise<boolean>;
  readonly sleepDisplay: () => Promise<unknown>;
}

export const make = Effect.fn("stayAwake.make")(function* (host: StayAwakeHost) {
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* Settings.ServerSettingsService;

  const memory = yield* Ref.make<StayAwakeMemory>(INITIAL_MEMORY);
  const agentsBusy = yield* Ref.make(false);
  const status = yield* SubscriptionRef.make<StayAwakeStatus>(IDLE_STATUS);
  const pokes = yield* Queue.sliding<void>(1);
  // One pass at a time: two could switch the lid setting in opposite directions.
  const lock = yield* Semaphore.make(1);
  let lidWasClosed = false;

  const supported = host.platform !== null;

  // A previous server that was killed may have left lid sleep off.
  if (supported) yield* Effect.promise(() => host.lid.set(false));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      host.lid.releaseSync();
      host.stopReading?.();
    }),
  );

  const pass = Effect.gen(function* () {
    const stored = readOmnitrixServerConfig(config.stateDir).modules.stayAwake;
    const prefs = supported ? stored : { ...stored, enabled: false };
    const agentsEnabled = yield* settings.getSettings.pipe(
      Effect.map((value) => value.keepAwakeWhileAgentsWork),
      Effect.orElseSucceed(() => true),
    );
    const now = yield* Clock.currentTimeMillis;
    if (!prefs.enabled) host.stopReading?.();
    const reading = prefs.enabled
      ? yield* Effect.promise(() => host.read(prefs, agentsEnabled, now))
      : { signals: NO_SIGNALS, conflict: false };
    const busy = yield* Ref.get(agentsBusy);
    const decision = decide({
      prefs,
      signals: reading.signals,
      memory: yield* Ref.get(memory),
      agentsEnabled,
      agentsBusy: busy,
      now,
    });
    yield* Ref.set(memory, decision.memory);

    const lidWanted =
      prefs.enabled && prefs.lidClosed && decision.hold && !reading.conflict && host.lid.ready();
    if (supported) yield* Effect.promise(() => host.lid.set(lidWanted));
    const lidActive = host.lid.active();
    const closed = lidActive && (yield* Effect.promise(() => host.lidClosed()));
    // Lid sleep is off, so nothing else darkens the built-in screen when it shuts.
    if (closed && !lidWasClosed && !reading.signals.externalDisplay) {
      yield* Effect.promise(() => host.sleepDisplay());
    }
    lidWasClosed = closed;

    const next: StayAwakeStatus = {
      platform: host.platform,
      enabled: prefs.enabled,
      awake: decision.hold,
      reasons: decision.reasons,
      paused: decision.paused,
      session: decision.memory.session,
      batteryPercent: reading.signals.batteryPercent,
      onPower: reading.signals.onPower,
      lid: {
        ready: supported && host.lid.ready(),
        active: lidActive,
        conflict: reading.conflict,
        blocked: host.lid.blocked(),
      },
    };
    if (!Equal.equals(yield* SubscriptionRef.get(status), next)) {
      yield* SubscriptionRef.set(status, next);
    }
    return decision.hold;
  }).pipe(lock.withPermits(1));

  const act: StayAwake["Service"]["act"] = Effect.fn("stayAwake.act")(function* (action) {
    if (!supported) {
      return yield* new StayAwakeError({ message: "Stay Awake is not available on this server." });
    }
    const now = yield* Clock.currentTimeMillis;
    if (action.type === "set-up-lid" || action.type === "remove-lid") {
      yield* Effect.tryPromise({
        try: () => (action.type === "set-up-lid" ? host.lid.setUp() : host.lid.remove()),
        catch: (cause) =>
          new StayAwakeError({ message: cause instanceof Error ? cause.message : String(cause) }),
      });
    } else {
      yield* Ref.update(memory, (current) => {
        if (action.type === "start") {
          return {
            ...current,
            dismissed: false,
            session: { endsAt: action.minutes === null ? null : now + action.minutes * 60_000 },
          };
        }
        return action.type === "sleep"
          ? { ...current, dismissed: true, session: null }
          : { ...current, dismissed: false };
      });
    }
    yield* pass;
    // The hold follows on the loop's next turn, which this starts now.
    yield* Queue.offer(pokes, undefined);
    return yield* SubscriptionRef.get(status);
  });

  const wanted: StayAwake["Service"]["wanted"] = (busy) =>
    Stream.mergeAll(
      [
        busy.pipe(Stream.mapEffect((value) => Ref.set(agentsBusy, value))),
        Stream.fromQueue(pokes),
        Stream.tick(POLL_INTERVAL),
      ],
      { concurrency: "unbounded" },
    ).pipe(Stream.mapEffect(() => pass));

  return StayAwake.of({
    wanted,
    status: SubscriptionRef.changes(status),
    act,
    refresh: Queue.offer(pokes, undefined).pipe(Effect.asVoid),
  });
});

function macHost(options: {
  readonly supported: boolean;
  readonly homes: AgentHomes;
  readonly stateDir: string;
  readonly user: string;
}): StayAwakeHost {
  return {
    platform: options.supported ? "mac" : null,
    read: makeSignalReader({ run: runCommand, homes: options.homes }),
    lid: makeLidControl({
      exec,
      stateDir: options.stateDir,
      user: options.user,
      serverPid: process.pid,
    }),
    lidClosed: async () =>
      parseLidClosed(
        await runCommand("/usr/sbin/ioreg", ["-r", "-k", "AppleClamshellState", "-d", "4"]),
      ),
    sleepDisplay: () => runCommand("/usr/bin/pmset", ["displaysleepnow"]),
  };
}

function windowsHost(options: {
  readonly homes: AgentHomes;
  readonly stateDir: string;
}): StayAwakeHost {
  const probe = makeProbe(WINDOWS_PROBE_COMMAND);
  return {
    platform: "windows",
    read: makeWindowsSignalReader({ read: probe.read, homes: options.homes }),
    stopReading: probe.close,
    lid: makeWindowsLidControl({ exec, stateDir: options.stateDir, serverPid: process.pid }),
    // Windows turns the built-in screen off itself when the lid shuts.
    lidClosed: async () => false,
    sleepDisplay: async () => {},
  };
}

export const layer = Layer.effect(
  StayAwake,
  Effect.gen(function* () {
    // A server inside WSL reports Linux, so it keeps the plain hold.
    const platform = yield* HostProcess.Platform;
    const home = yield* HostProcess.HomeDirectory;
    const environment = yield* HostProcess.Environment;
    const user = yield* HostProcess.Username;
    const config = yield* ServerConfig.ServerConfig;
    const homes = {
      claude: environment["CLAUDE_CONFIG_DIR"] ?? NodePath.join(home, ".claude"),
      codex: environment["CODEX_HOME"] ?? NodePath.join(home, ".codex"),
      gemini: NodePath.join(home, ".gemini"),
    };
    return yield* make(
      platform === "win32"
        ? windowsHost({ homes, stateDir: config.stateDir })
        : macHost({
            supported: platform === "darwin",
            homes,
            stateDir: config.stateDir,
            user: user ?? "",
          }),
    );
  }),
);
