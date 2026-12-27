import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { updateOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as PreviewAgentActivity from "../preview/PreviewAgentActivity.ts";
import * as CuaDriver from "./CuaDriver.ts";
import * as DesktopControl from "./DesktopControl.ts";

const first = { threadId: ThreadId.make("thread:one"), title: "Fix the invoice" };
const second = { threadId: ThreadId.make("thread:two"), title: "Other work" };

/** A PNG header is all the service reads. */
const PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 3, 132, 0, 0, 1, 244,
]);

const window = (id: number, pid: number, app: string) => ({
  window_id: id,
  pid,
  app_name: app,
  title: app,
  layer: 0,
  on_current_space: true,
  bounds: { x: 30, y: 60, width: 400, height: 500 },
});

/** A driver that records what it was asked, with a Calculator that can be launched. */
const harness = (
  options: {
    readonly running?: boolean;
    readonly unreadable?: boolean;
    /** As Stage Manager lists a window set aside: tiny, and not on screen. */
    readonly thumbnail?: boolean;
    /** As a PC lists things: Store apps in one host process, and no pid on a launch's windows. */
    readonly pc?: boolean;
  } = {},
) => {
  const calculator = {
    ...window(10, 100, "Calculator"),
    ...(options.thumbnail
      ? { is_on_screen: false, bounds: { x: 16, y: 216, width: 39, height: 103 } }
      : {}),
  };
  const calls: Array<{ tool: string; args: Readonly<Record<string, unknown>> }> = [];
  const opened: Array<string> = [];
  const revealed: Array<string> = [];
  const tabs = new Set<string>();
  // Like the real driver, a session that ended is refused from then on.
  const ended = new Set<unknown>();
  let launched = options.running ?? false;
  // The window the fake shows: rows the driver numbers in order.
  const hooks: {
    click: Effect.Effect<unknown>;
    launch: Effect.Effect<unknown>;
    screen: Effect.Effect<unknown, CuaDriver.CuaDriverError>;
    picture: number;
    rows: ReadonlyArray<string>;
  } = {
    click: Effect.void,
    launch: Effect.void,
    screen: Effect.void,
    picture: 0,
    rows: ["AXButton (5) [id=Five actions=[press]]"],
  };
  const reply = (data: Record<string, unknown> = {}, text = "") => ({ data, text });

  const layerDriver = Layer.effect(
    CuaDriver.CuaDriver,
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const call = (tool: string, args: Readonly<Record<string, unknown>>) =>
        Effect.gen(function* () {
          calls.push({ tool, args });
          if (tool === "end_session") ended.add(args["session"]);
          else if (ended.has(args["session"])) {
            return yield* new CuaDriver.CuaDriverError({ message: "session has ended" });
          }
          const file = args["screenshot_out_file"];
          if (typeof file === "string") {
            const bytes = new Uint8Array([...PNG, hooks.picture]);
            yield* fileSystem.writeFile(file, bytes).pipe(Effect.orDie);
          }
          switch (tool) {
            case "list_windows":
              if (options.pc) {
                const framed = (id: number, title: string) => ({
                  ...window(id, 100, "ApplicationFrameHost.exe"),
                  title,
                });
                return reply({
                  windows: [
                    ...(launched ? [framed(10, "Calculator")] : []),
                    framed(16, "Settings"),
                    window(11, 101, "t3code.exe"),
                    window(17, 102, "TextInputHost.exe"),
                    { ...window(18, 103, "explorer.exe"), title: "Program Manager" },
                  ],
                });
              }
              return reply({
                windows: [
                  ...(launched ? [calculator] : []),
                  window(11, 101, "T3 Omnitrix"),
                  window(12, 102, "universalAccessAuthWarn"),
                  window(13, 103, "WindowManager"),
                  { ...window(14, 104, "Windscribe"), title: "" },
                  { ...window(15, 104, "Windscribe"), title: "" },
                ].filter(
                  (entry) =>
                    (args["pid"] === undefined || entry.pid === args["pid"]) &&
                    (args["app"] === undefined || entry.app_name.includes(String(args["app"]))),
                ),
              });
            case "launch_app":
              yield* hooks.launch;
              launched = true;
              if (options.pc) {
                const { bounds, window_id, title } = calculator;
                return reply({
                  name: "Calculator",
                  pid: 100,
                  app_pid: 555,
                  windows: [{ window_id, title, bounds, layer: 0, is_on_screen: true }],
                });
              }
              return reply({ name: "Calculator", pid: 100, bundle_id: "com.apple.calculator" });
            case "agent_display":
              if (args["action"] === "create") yield* hooks.screen;
              return reply({ display_id: 7, x: 2000, y: 0 });
            case "get_window_state":
              if (args["tree_format"] === "elements") {
                return reply({
                  elements: [{ role: "AXWindow", frame: { x: 200, y: 180, w: 230, h: 408 } }],
                });
              }
              return options.unreadable
                ? reply({ snapshot_id: `s${calls.length}`, element_count: 0 })
                : reply(
                    { snapshot_id: `s${calls.length}`, element_count: hooks.rows.length },
                    hooks.rows.map((row, at) => `- [${at + 1}] ${row}`).join("\n"),
                  );
            case "click":
              yield* hooks.click;
              return reply({ effect: "confirmed" });
            case "type_text":
              if (args["text"] === "boom") {
                return yield* new CuaDriver.CuaDriverError({ message: "window_id_not_found" });
              }
              // As a PC's driver refuses input an app would silently drop.
              if (args["text"] === "wpf" || args["text"] === "admin") {
                return yield* new CuaDriver.CuaDriverError({
                  message: 'Retry this action with delivery_mode:"foreground".',
                  code:
                    args["text"] === "wpf" ? "background_unavailable" : "background_uipi_blocked",
                });
              }
              return reply();
            default:
              return reply();
          }
        });
      return CuaDriver.CuaDriver.of({
        platform: options.pc ? "win32" : "darwin",
        state: Effect.succeed({ kind: "ready", version: "0.84.1" }),
        install: Effect.void,
        grant: Effect.void,
        call,
        peek: call,
      });
    }),
  );

  const layer = Layer.effect(DesktopControl.DesktopControl, DesktopControl.make).pipe(
    Layer.provide(layerDriver),
    Layer.provide(
      Layer.mock(PreviewManager.PreviewManager)({
        list: () =>
          Effect.sync(() => ({ sessions: [...tabs].map((tabId) => ({ tabId })) }) as never),
        open: (input) =>
          Effect.sync(() => {
            const tabId = `tab-${opened.push(String(input.url))}`;
            tabs.add(tabId);
            return { tabId } as never;
          }),
        requestReveal: (input) => Effect.sync(() => void revealed.push(String(input.tabId))),
      }),
    ),
    Layer.provide(
      Layer.succeed(HttpServer.HttpServer, {
        address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 3773),
        serve: (() => Effect.void) as never,
      }),
    ),
    Layer.provide(
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size).fill(calls.length + 1)),
      ),
    ),
    Layer.provideMerge(PreviewAgentActivity.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "desktop-control-" })),
    Layer.provideMerge(NodeServices.layer),
  );

  const tools = () => calls.map((call) => call.tool);
  return { layer, calls, tools, opened, revealed, tabs, hooks };
};

const configure = (desktopControl: { enabled?: boolean; ownScreen?: boolean }) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    updateOmnitrixServerConfig({ modules: { desktopControl } }, config.stateDir);
  });
const turnOn = configure({ enabled: true });

const failure = <A>(effect: Effect.Effect<A, DesktopControl.DesktopError>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.message),
  );

/** Lets the service's turn listener run. */
const settle = Effect.forEach(Array.from({ length: 10 }), () => Effect.yieldNow, {
  discard: true,
});

/** Runs a call that waits on the clock, such as settling after a window move. */
const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    yield* settle;
    yield* TestClock.adjust("5 seconds");
    return yield* Fiber.join(fiber);
  });

const open = { action: "open", app: "Calculator" } as const;
const click = { action: "act", steps: [{ do: "click", element: 1 }] } as const;

it.effect("does nothing until the user turns desktop control on", () => {
  const test = harness();
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    expect(yield* failure(desktop.perform(first, { action: "apps" }))).toContain("is off");
    expect(test.calls).toEqual([]);
  }).pipe(Effect.provide(test.layer));
});

it.effect("runs headless: no picture and no preview tab unless asked", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    const opened = yield* timed(desktop.perform(first, open));
    expect(opened.elements).toBe("[1] Button (5)");
    expect(opened.screenshot).toBeUndefined();
    yield* timed(desktop.perform(first, click));

    expect(test.opened).toEqual([]);
    expect(test.revealed).toEqual([]);
    expect(test.calls.filter((call) => "screenshot_out_file" in call.args)).toEqual([]);
    expect(test.calls.find((call) => call.tool === "click")).toMatchObject({
      args: { element_token: expect.stringMatching(/^s\d+:1$/), delivery_mode: "background" },
    });
  }).pipe(Effect.provide(test.layer));
});

it.effect("does several steps in one call and returns only what changed", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    test.calls.length = 0;
    test.hooks.click = Effect.sync(() => {
      test.hooks.rows = ["AXButton (Undo) [actions=[press]]", ...test.hooks.rows.slice(-1)];
    });
    const result = yield* timed(
      desktop.perform(first, {
        action: "act",
        steps: [
          { do: "click", element: 1 },
          { do: "click", x: 4, y: 5 },
          { do: "type", text: "hi" },
          { do: "press", key: "a", modifiers: ["cmd"] },
        ],
      }),
    );
    expect(result).toMatchObject({
      message: "4 steps done. Changes:",
      elements: "+ [2] Button (Undo)",
    });
    expect(test.tools()).toEqual([
      "list_windows",
      "click",
      "click",
      "type_text",
      "hotkey",
      "get_window_state",
    ]);
  }).pipe(Effect.provide(test.layer));
});

it.effect("waits for the app only after the last of several clicks on elements", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    test.calls.length = 0;
    const step = { do: "click", element: 1 } as const;
    yield* timed(desktop.perform(first, { action: "act", steps: [step, step, step] }));
    expect(
      test.calls
        .filter((call) => call.tool === "click")
        .map((call) => call.args["post_action_wait"]),
    ).toEqual(["none", "none", undefined]);
  }).pipe(Effect.provide(test.layer));
});

it.effect("on a PC, keeps to the app's own window and leaves Mac-only options out", () => {
  const test = harness({ pc: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    expect(yield* timed(desktop.perform(first, open))).toMatchObject({
      message: "Calculator is open in the background: window 10, 1 elements.",
    });
    // Settings and Omnitrix itself are never offered.
    expect((yield* desktop.perform(first, { action: "apps" })).windows).toEqual([
      { window: 10, app: "Calculator", title: "Calculator" },
    ]);
    expect(yield* failure(desktop.perform(first, { action: "open", app: "Settings" }))).toContain(
      "may not control",
    );

    test.calls.length = 0;
    const press = { do: "click", element: 1 } as const;
    const copy = { do: "press", key: "c", modifiers: ["cmd"] } as const;
    yield* timed(desktop.perform(first, { action: "act", steps: [press, press, copy] }));
    expect(test.calls.filter((call) => "post_action_wait" in call.args)).toEqual([]);
    expect(test.calls.find((call) => call.tool === "hotkey")?.args["keys"]).toEqual(["ctrl", "c"]);
    expect(test.tools()).not.toContain("agent_display");

    // The driver has no "option" or "fn" key on a PC.
    test.calls.length = 0;
    yield* timed(
      desktop.perform(first, {
        action: "act",
        steps: [
          { do: "press", key: "f4", modifiers: ["option"] },
          { do: "press", key: "f5", modifiers: ["fn"] },
        ],
      }),
    );
    expect(test.calls.find((call) => call.tool === "hotkey")?.args["keys"]).toEqual(["alt", "f4"]);
    expect(test.calls.find((call) => call.tool === "press_key")?.args["key"]).toBe("f5");
  }).pipe(Effect.provide(test.layer));
});

it.effect("says what to do about an app that refuses background input", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    const type = (text: string, foreground?: boolean) =>
      failure(desktop.perform(first, { action: "act", steps: [{ do: "type", text }], foreground }));
    expect(yield* type("wpf")).toContain("call act again with foreground: true");
    expect(yield* type("admin")).toContain("runs as administrator");
    // Already in the foreground, the driver's own reason is all there is to say.
    expect(yield* type("wpf", true)).toContain("delivery_mode");
  }).pipe(Effect.provide(test.layer));
});

it.effect("keeps a button's number when something appears above it", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    // The driver now calls the same button 2, and the new row above it 1.
    test.hooks.rows = ["AXScrollArea [id=Result actions=[]]", ...test.hooks.rows];
    const looked = yield* desktop.perform(first, { action: "look" });
    expect(looked.elements).toBe("[2] ScrollArea #Result\n[1] Button (5)");
    test.calls.length = 0;
    yield* timed(desktop.perform(first, click));
    expect(test.calls.find((call) => call.tool === "click")?.args["element_token"]).toMatch(/:2$/);
    // A row that has gone is refused rather than guessed at.
    test.hooks.rows = ["AXScrollArea [id=Result actions=[]]"];
    yield* desktop.perform(first, { action: "look" });
    expect(yield* failure(desktop.perform(first, click))).toContain("not there any more");
  }).pipe(Effect.provide(test.layer));
});

it.effect("says where a batch stopped and leaves the rest undone", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    test.calls.length = 0;
    const result = yield* timed(
      desktop.perform(first, {
        action: "act",
        steps: [
          { do: "click", element: 1 },
          { do: "type", text: "boom" },
          { do: "click", element: 1 },
        ],
      }),
    );
    expect(result.message).toContain("Stopped at step 2 of 3: window_id_not_found");
    expect(test.tools().filter((tool) => tool === "click")).toHaveLength(1);
    // Failing on the first step is a plain failure.
    expect(
      yield* failure(
        desktop.perform(first, { action: "act", steps: [{ do: "type", text: "boom" }] }),
      ),
    ).toBe("window_id_not_found");
    const next = yield* Effect.exit(timed(desktop.perform(first, { action: "look" })));
    expect(Exit.isSuccess(next)).toBe(true);
  }).pipe(Effect.provide(test.layer));
});

it.effect("works on its own screen for an app it started, and puts the window back", () => {
  const test = harness();
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    expect(test.calls.find((call) => call.tool === "set_window_frame")).toMatchObject({
      args: { window_id: 10, x: 2020, y: 40, width: 230, height: 408 },
    });
    test.calls.length = 0;
    yield* desktop.perform(first, { action: "release" });
    expect(test.tools()).toEqual(["set_window_frame", "agent_display", "end_session"]);
    expect(test.calls[0]).toMatchObject({
      args: { window_id: 10, x: 200, y: 180, width: 230, height: 408 },
    });
    expect(test.calls[1]).toMatchObject({ args: { action: "remove", display_id: 7 } });
  }).pipe(Effect.provide(test.layer));
});

it.effect("uses a window Stage Manager set aside, at its real size", () => {
  const test = harness({ running: true, thumbnail: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    const opened = yield* timed(desktop.perform(first, open));
    expect(opened.elements).toBe("[1] Button (5)");
    expect(test.calls.find((call) => call.tool === "set_window_frame")).toMatchObject({
      args: { width: 230, height: 408 },
    });
    test.calls.length = 0;
    yield* desktop.perform(first, { action: "release" });
    expect(test.calls[0]).toMatchObject({
      tool: "set_window_frame",
      args: { x: 200, y: 180, width: 230, height: 408 },
    });
  }).pipe(Effect.provide(test.layer));
});

it.effect("leaves a window the user can see where it is, without launching again", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    expect(test.tools()).not.toContain("agent_display");
    expect(test.tools()).not.toContain("launch_app");
  }).pipe(Effect.provide(test.layer));
});

it.effect("keeps off the agent's screen when the user turned that off", () => {
  const test = harness();
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* configure({ enabled: true, ownScreen: false });
    yield* timed(desktop.perform(first, open));
    expect(test.tools()).not.toContain("agent_display");
  }).pipe(Effect.provide(test.layer));
});

it.effect("sends a picture when the controls can't be listed", () => {
  const test = harness({ running: true, unreadable: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    const opened = yield* timed(desktop.perform(first, open));
    expect(opened.message).toContain("read the picture");
    expect(opened.screenshot).toMatchObject({ width: 900, height: 500 });
  }).pipe(Effect.provide(test.layer));
});

it.effect("opens the live view on request, and again after the user closed it", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    yield* desktop.perform(first, { action: "preview" });
    yield* desktop.perform(first, { action: "preview" });
    expect(test.opened).toHaveLength(1);
    expect(test.revealed).toEqual(["tab-1", "tab-1"]);

    const url = test.opened[0]!;
    expect(url.startsWith("http://127.0.0.1:3773/desktop-view/")).toBe(true);
    const token = url.split("/").at(-1)!;
    expect(Option.getOrThrow(yield* desktop.view(token))).toMatchObject({
      active: true,
      app: "Calculator",
      log: ["Opened Calculator"],
    });
    // The picture's number only goes up when the picture changes.
    const seq = Effect.map(desktop.frame(token), (frame) => Option.getOrThrow(frame).seq);
    expect(yield* seq).toBe(1);
    yield* TestClock.adjust("1 second");
    expect(yield* seq).toBe(1);
    test.hooks.picture = 1;
    yield* TestClock.adjust("1 second");
    expect(yield* seq).toBe(2);
    expect(Option.isNone(yield* desktop.view("wrong"))).toBe(true);
    expect(Option.isNone(yield* desktop.frame("wrong"))).toBe(true);

    // Closing the view does not stop the work, and nothing reopens it by itself.
    test.tabs.clear();
    yield* timed(desktop.perform(first, click));
    expect(test.opened).toHaveLength(1);
    yield* desktop.perform(first, { action: "preview" });
    expect(test.opened).toHaveLength(2);
  }).pipe(Effect.provide(test.layer));
});

it.effect("lets one chat hold the desktop until it releases, ends its turn or goes idle", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    const activity = yield* PreviewAgentActivity.PreviewAgentActivity;
    yield* turnOn;

    yield* timed(desktop.perform(first, open));
    expect(yield* failure(desktop.perform(second, open))).toContain(first.title);
    expect((yield* desktop.status(second.threadId)).message).toContain(first.title);

    yield* desktop.perform(first, { action: "release" });
    yield* timed(desktop.perform(second, open));
    yield* desktop.perform(second, { action: "release" });

    const endTurn = yield* activity.begin(first.threadId);
    yield* timed(desktop.perform(first, open));
    yield* endTurn;
    yield* settle;
    yield* timed(desktop.perform(second, open));

    yield* TestClock.adjust("6 minutes");
    yield* timed(desktop.perform(first, open));
    expect((yield* desktop.status(first.threadId)).message).toContain("This chat holds");
  }).pipe(Effect.provide(test.layer));
});

it.effect("stops between the steps of a batch, and refuses the chat until its next turn", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    const activity = yield* PreviewAgentActivity.PreviewAgentActivity;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    yield* desktop.perform(first, { action: "preview" });
    const token = test.opened[0]!.split("/").at(-1)!;
    expect(yield* desktop.stop("wrong")).toBe(false);

    test.calls.length = 0;
    // Stop arrives over HTTP, beside the action it interrupts.
    test.hooks.click = Effect.forkDetach(desktop.stop(token)).pipe(Effect.andThen(settle));
    const stopped = yield* failure(
      desktop.perform(first, {
        action: "act",
        steps: [
          { do: "click", element: 1 },
          { do: "click", element: 1 },
        ],
      }),
    );
    expect(stopped).toContain("stopped");
    yield* settle;
    expect(test.tools().filter((tool) => tool === "click")).toHaveLength(1);
    expect(test.tools().at(-1)).toBe("end_session");
    expect(yield* failure(desktop.perform(first, { action: "apps" }))).toContain("stopped");
    // Another chat is not affected.
    yield* desktop.perform(second, { action: "apps" });

    yield* activity.begin(first.threadId).pipe(Effect.asVoid);
    yield* settle;
    yield* desktop.perform(first, { action: "apps" });
  }).pipe(Effect.provide(test.layer));
});

it.effect("leaves no virtual screen behind when stopped while an app is opening", () => {
  const test = harness();
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* desktop.perform(first, { action: "apps" });
    yield* desktop.perform(first, { action: "preview" });
    const token = test.opened[0]!.split("/").at(-1)!;
    test.hooks.launch = Effect.forkDetach(desktop.stop(token)).pipe(Effect.andThen(settle));
    expect(yield* failure(timed(desktop.perform(first, open)))).toContain("stopped");
    yield* settle;
    expect(test.tools().slice(-3)).toEqual(["set_window_frame", "agent_display", "end_session"]);
    expect(test.calls.at(-2)?.args["action"]).toBe("remove");
  }).pipe(Effect.provide(test.layer));
});

it.effect("asks for its own screen only once when the computer refuses one", () => {
  const test = harness();
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    test.hooks.screen = Effect.fail(
      new CuaDriver.CuaDriverError({ message: "complete display configuration failed: 1014" }),
    );
    yield* timed(desktop.perform(first, open));
    yield* timed(desktop.perform(first, { action: "look" }));
    yield* desktop.perform(first, { action: "release" });
    yield* timed(desktop.perform(first, open));
    expect(test.tools().filter((tool) => tool === "agent_display")).toHaveLength(1);
  }).pipe(Effect.provide(test.layer));
});

it.effect("gives the desktop back when the user switches it off", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    yield* timed(desktop.perform(first, open));
    yield* configure({ enabled: false });
    yield* desktop.settingsChanged;
    expect(test.tools().at(-1)).toBe("end_session");
  }).pipe(Effect.provide(test.layer));
});

it.effect("never drives this app, system settings or password managers", () => {
  const test = harness({ running: true });
  return Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    yield* turnOn;
    for (const app of ["System Settings", "T3 Omnitrix", "com.t3tools.t3code", "1Password 7"]) {
      expect(yield* failure(desktop.perform(first, { action: "open", app }))).toContain("may not");
    }
    expect(test.calls).toEqual([]);

    // Helpers and repeated untitled windows are left out, permission prompts always.
    const listed = yield* desktop.perform(first, { action: "apps" });
    expect(listed.windows?.map((entry) => entry.window)).toEqual([10, 14]);
    for (const window of [11, 12]) {
      expect(yield* failure(desktop.perform(first, { ...click, window }))).toContain(
        "not available",
      );
    }
  }).pipe(Effect.provide(test.layer));
});
