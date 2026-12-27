/**
 * Long-lived MCP connections to Cua Driver. It takes one call at a time per connection, so calls
 * queue and the live view uses its own. On macOS it is a separate signed app on a private socket.
 */
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as DriverInstall from "./driverInstall.ts";

export class CuaDriverError extends Schema.TaggedError<CuaDriverError>()("CuaDriverError", {
  message: Schema.String,
  /** The driver's own name for a refusal, such as `background_unavailable`. */
  code: Schema.optional(Schema.String),
}) {}
const fail = (message: string, code?: string) =>
  Effect.fail(new CuaDriverError({ message, ...(code === undefined ? {} : { code }) }));

export interface DriverReply {
  readonly data: Record<string, unknown>;
  readonly text: string;
}

export type DriverState =
  | { readonly kind: "unsupported" }
  | { readonly kind: "missing" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "needs_permission"; readonly version: string; readonly missing: string }
  | { readonly kind: "ready"; readonly version: string };

export class CuaDriver extends Context.Service<
  CuaDriver,
  {
    readonly platform: NodeJS.Platform;
    readonly call: (
      tool: string,
      args: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<DriverReply, CuaDriverError>;
    /** The same, beside whatever `call` is doing. Only for looking, under its own session. */
    readonly peek: (
      tool: string,
      args: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<DriverReply, CuaDriverError>;
    readonly state: Effect.Effect<DriverState>;
    readonly install: Effect.Effect<void, CuaDriverError>;
    /** macOS: walks the user through the two permission switches. */
    readonly grant: Effect.Effect<void, CuaDriverError>;
  }
>()("t3/desktop/CuaDriver") {}

// The driver reports usage by default; what an agent does on this computer stays on it.
const ENV = { CUA_DRIVER_RS_TELEMETRY_ENABLED: "0" };
/** Both mean the call was not taken. */
const BUSY = /^(A call is in progress|Previous call still stopping)/;
const INSTALL_HINT =
  "Cua Driver is not set up. The user can set it up in Settings → Omnitrix → Features → Desktop control.";

const Reply = Schema.Struct({
  id: Schema.Number,
  result: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  error: Schema.optional(Schema.Struct({ message: Schema.String })),
});
const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(Reply));
const encodeMessage = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** What a tool call answered: the driver reports failures in several shapes. */
export const readResult = (
  result: Record<string, unknown>,
): Effect.Effect<DriverReply, CuaDriverError> => {
  const content = Array.isArray(result["content"]) ? result["content"].map(record) : [];
  const text = content
    .flatMap((part) => (typeof part["text"] === "string" ? [part["text"]] : []))
    .join("\n");
  const data = record(result["structuredContent"]);
  const refused = data["effect"] === "refused" || typeof data["refusal"] === "object";
  if (result["isError"] !== true && !refused) return Effect.succeed({ data, text });
  const reason = [record(data["refusal"])["reason"], data["reason"]].find(
    (part): part is string => typeof part === "string",
  );
  const code = typeof data["code"] === "string" ? data["code"] : undefined;
  return fail((text || reason || "Cua Driver refused that.").slice(0, 600), code);
};

interface Connection {
  readonly binary: string;
  readonly request: (
    method: string,
    params: unknown,
  ) => Effect.Effect<typeof Reply.Type, CuaDriverError>;
  readonly alive: () => boolean;
  readonly close: Effect.Effect<void>;
}

export const make = Effect.gen(function* () {
  const processes = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const driver = yield* DriverInstall.make(config.stateDir);
  const starting = yield* Semaphore.make(1);

  // A Unix socket path is limited to about 100 characters, so it cannot live beside the data.
  const socket = yield* digest
    .digest(Digest.sha256, new TextEncoder().encode(config.stateDir))
    .pipe(
      Effect.map((hash) =>
        Array.from(hash.subarray(0, 4), (byte) => byte.toString(16).padStart(2, "0")).join(""),
      ),
      Effect.map(
        (id) => `${(environment["TMPDIR"] ?? "/tmp").replace(/\/+$/, "")}/omnitrix-cua-${id}.sock`,
      ),
      Effect.orDie,
    );

  const run = (command: string, args: ReadonlyArray<string>) =>
    processes
      .run({ command, args, env: ENV, timeout: "30 seconds", maxOutputBytes: 64 * 1024 })
      .pipe(Effect.mapError(() => new CuaDriverError({ message: "Cua Driver did not run." })));

  const isRunning = (binary: string) =>
    run(binary, ["status", "--socket", socket]).pipe(Effect.map((output) => output.code === 0));

  const stopDaemon = (binary: string) =>
    run(binary, ["stop", "--socket", socket]).pipe(Effect.ignore);

  /** macOS only: the app must be launched by the system for its own permissions to apply. */
  const ensureDaemon = Effect.fnUntraced(function* (installed: DriverInstall.InstalledDriver) {
    if (installed.app === null || (yield* isRunning(installed.binary))) return;
    yield* run("/usr/bin/open", [
      "-n",
      "-g",
      "--env",
      "CUA_DRIVER_RS_TELEMETRY_ENABLED=0",
      "-a",
      installed.app,
      "--args",
      "serve",
      "--socket",
      socket,
      "--no-permissions-gate",
    ]);
    yield* isRunning(installed.binary).pipe(
      Effect.filterOrFail(
        (running) => running,
        () => new CuaDriverError({ message: "Cua Driver's background service did not start." }),
      ),
      Effect.retry({ times: 30, schedule: Schedule.spaced("200 millis") }),
    );
  });

  const open = Effect.fnUntraced(function* (installed: DriverInstall.InstalledDriver) {
    yield* starting.withPermits(1)(ensureDaemon(installed));
    const scope = yield* Scope.make();
    const input = yield* Queue.unbounded<Uint8Array>();
    const pending = new Map<number, Deferred.Deferred<typeof Reply.Type, CuaDriverError>>();
    let alive = true;
    let next = 0;
    // `--embedded` makes the proxy report a missing service instead of launching whichever
    // CuaDriver the system finds by name.
    const args =
      installed.app === null ? ["mcp", "--legacy-mcp"] : ["mcp", "--embedded", "--socket", socket];
    const child = yield* spawner
      .spawn(
        ChildProcess.make(installed.binary, args, {
          env: ENV,
          extendEnv: true,
          stdin: { stream: Stream.fromQueue(input) },
          stdout: "pipe",
          stderr: "ignore",
        }),
      )
      .pipe(
        Scope.provide(scope),
        Effect.mapError(() => new CuaDriverError({ message: "Cua Driver did not start." })),
      );

    const stopped = Effect.suspend(() => {
      alive = false;
      const error = new CuaDriverError({
        message: "Cua Driver stopped while doing that. Look before trying it again.",
      });
      return Effect.forEach([...pending.values()], (waiting) => Deferred.fail(waiting, error), {
        discard: true,
      });
    });

    yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => {
        const reply = decodeReply(line);
        if (Option.isNone(reply)) return Effect.void;
        const waiting = pending.get(reply.value.id);
        return waiting ? Deferred.succeed(waiting, reply.value) : Effect.void;
      }),
      Effect.ignore,
      Effect.ensuring(stopped),
      Effect.forkIn(scope),
    );

    const send = (message: unknown) =>
      Queue.offer(input, new TextEncoder().encode(`${encodeMessage(message)}\n`));

    const request: Connection["request"] = Effect.fnUntraced(function* (method, params) {
      const id = ++next;
      const waiting = yield* Deferred.make<typeof Reply.Type, CuaDriverError>();
      pending.set(id, waiting);
      yield* send({ jsonrpc: "2.0", id, method, params });
      return yield* Deferred.await(waiting).pipe(
        Effect.timeoutOrElse({
          duration: "60 seconds",
          orElse: () => fail("Cua Driver took too long. Look before trying it again."),
        }),
        Effect.ensuring(Effect.sync(() => pending.delete(id))),
      );
    });

    yield* request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "omnitrix", version: "1" },
    });
    yield* send({ jsonrpc: "2.0", method: "notifications/initialized" });

    return {
      binary: installed.binary,
      request,
      alive: () => alive,
      close: Scope.close(scope, Exit.void),
    } satisfies Connection;
  });

  const locate = driver.locate.pipe(
    Effect.filterOrElse(
      (installed) => installed !== undefined,
      () => fail(INSTALL_HINT),
    ),
  );

  /** One connection, opened when first needed and again if its process has gone. */
  const makeChannel = Effect.fnUntraced(function* () {
    const connecting = yield* Semaphore.make(1);
    const turn = yield* Semaphore.make(1);
    let connection: Connection | null = null;

    const drop = Effect.suspend(() => {
      const current = connection;
      connection = null;
      return current?.close ?? Effect.void;
    });

    const connected = connecting.withPermits(1)(
      Effect.gen(function* () {
        const installed = yield* locate;
        if (connection?.alive() && connection.binary === installed.binary) return connection;
        yield* drop;
        connection = yield* open(installed);
        return connection;
      }),
    );

    const send = Effect.fnUntraced(function* (
      tool: string,
      args: Readonly<Record<string, unknown>>,
    ) {
      const ask = connected.pipe(
        Effect.flatMap((live) => live.request("tools/call", { name: tool, arguments: args })),
      );
      let reply = yield* ask;
      // A call that was given up on can still be winding down; the driver queued nothing.
      for (let waited = 0; waited < 20 && BUSY.test(reply.error?.message ?? ""); waited++) {
        yield* Effect.sleep("100 millis");
        reply = yield* ask;
      }
      // The proxy says this when the service is gone or is another version. Nothing was
      // delivered, so restarting ours and asking again is safe.
      if (reply.error?.message.startsWith("reconnecting to daemon")) {
        const installed = yield* locate;
        yield* drop;
        yield* stopDaemon(installed.binary);
        reply = yield* ask;
      }
      if (reply.error !== undefined) return yield* fail(reply.error.message.slice(0, 600));
      return yield* readResult(reply.result ?? {});
    });

    return {
      call: (tool: string, args: Readonly<Record<string, unknown>>) =>
        turn.withPermits(1)(send(tool, args)),
      drop,
      binary: () => connection?.binary,
    };
  });

  const main = yield* makeChannel();
  const viewer = yield* makeChannel();
  const dropAll = Effect.andThen(main.drop, viewer.drop);
  const call = Effect.fn("CuaDriver.call")(main.call);
  const peek = Effect.fn("CuaDriver.peek")(viewer.call);

  const state: Effect.Effect<DriverState> = Effect.gen(function* () {
    if (!driver.supported) return { kind: "unsupported" } satisfies DriverState;
    const installed = yield* driver.locate;
    if (installed === undefined) return { kind: "missing" } satisfies DriverState;
    const { version } = installed;
    if (installed.app === null) return { kind: "ready", version } satisfies DriverState;
    return yield* call("check_permissions", {}).pipe(
      Effect.map(({ data }): DriverState => {
        const missing = [
          data["accessibility"] === true ? "" : "Accessibility",
          data["screen_recording"] === true ? "" : "Screen Recording",
        ].filter(Boolean);
        return missing.length === 0
          ? { kind: "ready", version }
          : { kind: "needs_permission", version, missing: missing.join(" and ") };
      }),
      Effect.catch((error) =>
        Effect.succeed<DriverState>({ kind: "failed", message: error.message }),
      ),
    );
  });

  const grant = Effect.gen(function* () {
    const installed = yield* locate;
    if (installed.app === null) return;
    // The walkthrough waits for the user, so it outlives the request that started it.
    yield* processes
      .run({
        command: installed.binary,
        args: ["permissions", "grant"],
        env: ENV,
        timeout: "10 minutes",
        maxOutputBytes: 64 * 1024,
        outputMode: "truncate",
      })
      .pipe(
        // The driver reads its grants when it starts.
        Effect.andThen(stopDaemon(installed.binary)),
        Effect.andThen(dropAll),
        Effect.ignore,
        Effect.forkDetach,
      );
  });

  // The service's own socket and virtual screen go with it.
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      const binary = main.binary() ?? viewer.binary();
      if (binary === undefined) return Effect.void;
      return dropAll.pipe(Effect.andThen(platform === "darwin" ? stopDaemon(binary) : Effect.void));
    }),
  );

  return CuaDriver.of({
    platform,
    call,
    peek,
    state,
    install: driver.install.pipe(
      Effect.mapError((error) => new CuaDriverError({ message: error.message })),
      Effect.andThen(dropAll),
    ),
    grant,
  });
});

export const layer = Layer.effect(CuaDriver, make);
