import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { DeviceHostId, DeviceId, type ThreadId } from "@t3tools/contracts";
import { agentDeviceTargetArgs } from "../device/AgentDeviceTarget.ts";
import type * as DeviceService from "../device/DeviceService.ts";
import type { PhoneDriver } from "./types.ts";

const COMMAND_TIMEOUT_MS = 90_000;
const BUILD_TIMEOUT_MS = 15 * 60_000;

function runBuild(command: string, cwd: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    // A shell, because this is a command the person typed, such as `cd android && ./gradlew x`.
    const child = NodeChildProcess.spawn(command, {
      cwd,
      shell: true,
      signal,
      timeout: BUILD_TIMEOUT_MS,
    });
    let tail = "";
    const keep = (chunk: Buffer) => (tail = (tail + chunk.toString("utf8")).slice(-4000));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`The build command failed.\n${tail.trim()}`)),
    );
  });
}

/** Claims a phone for a run, the same way the coding agent's `device_open` does. */
export async function openPhoneDriver(input: {
  readonly deviceService: DeviceService.DeviceService["Service"];
  readonly runEffect: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly platform: "ios" | "android";
  readonly deviceId: string;
  readonly hostId?: string | undefined;
}): Promise<PhoneDriver> {
  const devices = input.deviceService;
  const { command, name, deviceId, hostId } = await input.runEffect(
    Effect.gen(function* () {
      const wanted = {
        hostId: input.hostId ? DeviceHostId.make(input.hostId) : undefined,
        deviceId: DeviceId.make(input.deviceId),
      };
      if (!(yield* devices.agentReadinessIfSupported(wanted.hostId))) {
        return yield* Effect.die(
          new Error("Turn on device support and agent access in the Device panel."),
        );
      }
      const session = yield* devices.open(
        { threadId: input.threadId, ...wanted, platform: input.platform },
        { workspaceRoot: input.cwd },
      );
      const state = yield* devices.state;
      const device = state.devices.find(
        (d) => d.hostId === session.hostId && d.id === session.deviceId,
      );
      if (!device) return yield* Effect.die(new Error("The phone closed while it was opening."));
      const opened = {
        threadId: input.threadId,
        hostId: session.hostId,
        deviceId: session.deviceId,
      };
      const agent = yield* devices.agentTarget(opened);
      const launcher = yield* devices.agentLauncher({
        ...opened,
        targetArgs: [
          ...(agent.agentDeviceId === null
            ? []
            : agentDeviceTargetArgs({ ...device, id: agent.agentDeviceId })),
          ...agent.args,
        ],
      });
      if (Option.isNone(launcher)) {
        return yield* Effect.die(new Error("The phone closed while it was opening."));
      }
      return {
        command: launcher.value,
        name: device.name,
        deviceId: session.deviceId,
        hostId: session.hostId,
      };
    }),
  );

  // Windows can't execute the .cmd wrapper without a shell, which would mangle typed text.
  const windows = command.endsWith(".cmd");
  const file = windows ? process.execPath : command;
  const prefix = windows
    ? [NodePath.join(NodePath.dirname(command), "agent-device-launcher.mjs")]
    : [];
  const env = windows ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env;
  const run = (args: ReadonlyArray<string>) =>
    new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
      NodeChildProcess.execFile(
        file,
        [...prefix, ...args],
        { cwd: input.cwd, env, timeout: COMMAND_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
        (error, stdout, stderr) =>
          resolve({ ok: !error, stdout, stderr: stderr || error?.message || "" }),
      );
    });
  const closing = new AbortController();

  return {
    deviceId,
    name,
    run,
    screenshot: () =>
      input.runEffect(
        devices.screenshot({ hostId, deviceId }).pipe(Effect.map((shot) => shot.png)),
      ),
    build: (buildCommand) => runBuild(buildCommand, input.cwd, closing.signal),
    async close() {
      closing.abort();
      // Releases the phone for the coding agent; the Device panel keeps showing it.
      await run(["close"]);
    },
  };
}
