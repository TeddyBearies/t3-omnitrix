/**
 * The computer's desktop as one shared resource for agents. One thread holds it at a time, from
 * its first action until its turn ends, it releases it, or the user stops it. On a Mac the agent
 * works on its own virtual screen, so the user's screen and Spaces stay as they are. Nothing is
 * captured for the user unless a live view is open, so ordinary runs stay headless.
 */
import { type ThreadId } from "@t3tools/contracts";
import { setDesktopToolSettings } from "@t3tools/provider-core/server/orchestrationInstructions";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";

import * as ServerConfig from "../config.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as PreviewAgentActivity from "../preview/PreviewAgentActivity.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as CuaDriver from "./CuaDriver.ts";
import {
  driverIndex,
  numbering,
  type Numbering,
  parseTree,
  renderChanges,
  renderTree,
  type Row,
} from "./elements.ts";

export const DESKTOP_VIEW_PREFIX = "/desktop-view";
/** A holder whose turn never reported its end loses the desktop after this long without a call. */
const IDLE_TAKEOVER_MS = 5 * 60_000;
const FRAME_INTERVAL_MS = 200;
const ELEMENTS_MAX_CHARS = 8_000;
/** Reads before and after an action use one limit, so the driver can tell what changed. */
const MAX_ELEMENTS = 400;
const MAX_STEPS = 20;
const LOG_LINES = 6;
/** Large enough to read, small enough to be cheap for a model. */
const IMAGE_MAX_DIMENSION = 1280;
const AGENT_SCREEN = { width: 1440, height: 900 };

/** Apps an agent must never drive: this app's own approvals, other drivers, secrets, grants. */
const BLOCKED_APPS = [
  /^t3[ -]?(omnitrix|code)/i,
  /cua[ -]?driver/i,
  /^system (settings|preferences)(\.exe)?$/i,
  /^systemsettings(\.exe)?$/i,
  /^keychain access$/i,
  /^passwords$/i,
  /1password|bitwarden|keepass/i,
  // Permission and security prompts are the user's to answer.
  /^(securityagent|loginwindow|universalaccessauthwarn|usernotificationcenter|coreservicesuiagent)$/i,
  /^(consent|credentialuibroker|securityhealthui|lockapp|logonui|regedit)(\.exe)?$/i,
  /^(privacy & security|windows security|settings|registry editor|credential manager)$/i,
  /immersivecontrolpanel|sechealthui/i,
  /^com\.(t3tools|trycua|1password|agilebits|bitwarden)\./i,
  /^com\.apple\.(systempreferences|keychainaccess|passwords)$/i,
];
const isBlocked = (app: string) => BLOCKED_APPS.some((pattern) => pattern.test(app.trim()));
/** Helpers, on either system, that own windows nobody works in. */
const HELPER_APPS =
  /^((windowmanager|cursoruiviewservice|autofill|open and save panel service|control cent(er|re)|dock|systemuiserver|spotlight|notificationcenter|textinputmenuagent|airplay screen mirroring|camporemoteservice)|(textinputhost|searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|shellhost|nvidia overlay)(\.exe)?|windows input experience)$/i;

export class DesktopError extends Schema.TaggedError<DesktopError>()("DesktopError", {
  message: Schema.String,
}) {}
const fail = (message: string) => Effect.fail(new DesktopError({ message }));

export interface DesktopStep {
  readonly do: "click" | "type" | "press" | "scroll" | "wait";
  readonly element?: number | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly text?: string | undefined;
  readonly key?: string | undefined;
  readonly modifiers?: ReadonlyArray<string> | undefined;
  readonly direction?: string | undefined;
  readonly amount?: number | undefined;
}

export interface DesktopRequest {
  readonly action: "apps" | "screen" | "open" | "look" | "act" | "preview" | "release";
  readonly app?: string | undefined;
  readonly window?: number | undefined;
  readonly steps?: ReadonlyArray<DesktopStep> | undefined;
  readonly filter?: string | undefined;
  readonly image?: boolean | undefined;
  readonly foreground?: boolean | undefined;
}

export interface DesktopCaller {
  readonly threadId: ThreadId;
  readonly title: string;
}

export interface DesktopWindow {
  readonly window: number;
  readonly app: string;
  readonly title: string;
}

export interface DesktopImage {
  readonly mimeType: "image/png";
  readonly data: string;
  readonly width: number;
  readonly height: number;
}

export interface DesktopResult {
  readonly message: string;
  readonly windows?: ReadonlyArray<DesktopWindow>;
  readonly elements?: string;
  readonly screenshot?: DesktopImage;
}

export interface DesktopView {
  readonly active: boolean;
  readonly stopped: boolean;
  readonly app: string;
  readonly title: string;
  readonly log: ReadonlyArray<string>;
}

export interface DesktopFrame {
  readonly bytes: Uint8Array;
  /** Goes up only when the picture changes. */
  readonly seq: number;
}

interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Target {
  readonly window: number;
  readonly pid: number;
  readonly app: string;
  readonly title: string;
  readonly bounds: Bounds;
  /** On the user's screen right now: not on another Space, hidden or in Stage Manager's strip. */
  readonly visible: boolean;
}

interface Read {
  /** The driver's id for the read; an element is pressed by naming it and the row. */
  readonly snapshot: string;
  readonly rows: ReadonlyArray<Row>;
  readonly numbers: Numbering;
}

interface Holder {
  readonly threadId: ThreadId;
  readonly session: string;
  readonly title: string;
  lastUsed: number;
  readonly log: Array<string>;
  target: Target | null;
  /** Per window, its last read and the numbers the agent knows its rows by. */
  readonly reads: Map<number, Read>;
  /** The agent's own screen, once it needed one. */
  screen: { readonly id: number; readonly x: number; readonly y: number } | null;
  /** Windows moved there, with where to put them back. */
  readonly moved: Map<number, { readonly pid: number; readonly bounds: Bounds }>;
  frame: (DesktopFrame & { readonly at: number }) | null;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const list = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.map(record) : [];
const text = (value: unknown) => (typeof value === "string" ? value : "");
const number = (value: unknown) => (typeof value === "number" ? value : 0);

const toWindow = (raw: Record<string, unknown>): Target | null => {
  const bounds = record(raw["bounds"]);
  const window = raw["window_id"];
  const pid = raw["pid"];
  if (typeof window !== "number" || typeof pid !== "number") return null;
  // Normal windows, and the alerts and save panels on layer 8. Not menu extras or overlays.
  const layer = raw["layer"] ?? 0;
  if (layer !== 0 && layer !== 8) return null;
  const title = text(raw["title"]);
  const owner = text(raw["app_name"]);
  // Windows runs every Store app's window in one host process, so the title names the app.
  const app = /^applicationframehost(\.exe)?$/i.test(owner) && title !== "" ? title : owner;
  // Stage Manager lists a real window at thumbnail size, so only untitled scraps are judged by size.
  const small = number(bounds["width"]) <= 60 || number(bounds["height"]) <= 60;
  if (small && title === "") return null;
  return {
    window,
    pid,
    app,
    title,
    bounds: {
      x: number(bounds["x"]),
      y: number(bounds["y"]),
      width: number(bounds["width"]),
      height: number(bounds["height"]),
    },
    visible: raw["on_current_space"] !== false && raw["is_on_screen"] !== false,
  };
};

/** The driver refuses a session once it has ended, so every hold of the desktop gets its own. */
const sessionName = (threadId: ThreadId, unique: string) =>
  `omnitrix-${threadId.replaceAll(/[^A-Za-z0-9-]/g, "-")}-${unique}`;

/** The live view looks under its own name, so it never competes with the agent's calls. */
const viewSession = (held: Holder) => `${held.session}-view`;

/** Drops helper windows and repeats of an app's untitled ones; the user's desktop comes first. */
const listable = (found: ReadonlyArray<Target>): ReadonlyArray<Target> => {
  const untitled = new Set<number>();
  return found
    .filter((entry) => {
      if (HELPER_APPS.test(entry.app)) return false;
      // Windows gives the desktop behind every window to Explorer.
      if (entry.title === "Program Manager" && /^explorer(\.exe)?$/i.test(entry.app)) return false;
      if (entry.title !== "") return true;
      if (untitled.has(entry.pid)) return false;
      untitled.add(entry.pid);
      return true;
    })
    .toSorted(
      (a, b) =>
        Number(b.title !== "") - Number(a.title !== "") || Number(b.visible) - Number(a.visible),
    );
};

const describeWindows = (found: ReadonlyArray<Target>): ReadonlyArray<DesktopWindow> =>
  found.slice(0, 30).map(({ window, app, title }) => ({ window, app, title }));

/** The driver's refusals in this tool's words: what the agent can do about each. */
const explain = (error: CuaDriver.CuaDriverError, args: Readonly<Record<string, unknown>>) => {
  if (args["delivery_mode"] !== "background") return error.message;
  if (error.code === "background_uipi_blocked") {
    return "That app runs as administrator, so Windows blocks control from a normal app. Ask the user to do this step, or to reopen the app without administrator rights.";
  }
  if (error.code === "background_unavailable" || error.code === "background_occluded") {
    return "This app doesn't take that in the background. Try pressing an element instead. Otherwise ask the user to let you have the window for a moment, then call act again with foreground: true.";
  }
  return error.message;
};

/** To the Windows driver "cmd" is the Windows key and "option" is no key; agents mean ctrl and alt. */
const windowsKeys: Readonly<Record<string, string | undefined>> = {
  cmd: "ctrl",
  option: "alt",
  fn: undefined,
};

const capped = (elements: string) =>
  elements.length > ELEMENTS_MAX_CHARS
    ? `${elements.slice(0, ELEMENTS_MAX_CHARS)}\n… cut off. Pass filter to narrow it.`
    : elements;

export class DesktopControl extends Context.Service<
  DesktopControl,
  {
    readonly perform: (
      caller: DesktopCaller,
      request: DesktopRequest,
    ) => Effect.Effect<DesktopResult, DesktopError>;
    readonly status: (threadId: ThreadId) => Effect.Effect<DesktopResult>;
    /** What a live view token shows. `None` when the token is unknown. */
    readonly view: (token: string) => Effect.Effect<Option.Option<DesktopView>>;
    readonly frame: (token: string) => Effect.Effect<Option.Option<DesktopFrame>>;
    /** The user's stop button: releases the desktop and refuses the thread until its next turn. */
    readonly stop: (token: string) => Effect.Effect<boolean>;
    /** Settings: what the driver needs, and doing it. */
    readonly driverState: Effect.Effect<CuaDriver.DriverState>;
    readonly setup: (action: "install" | "grant") => Effect.Effect<void, DesktopError>;
    /** Gives the desktop back at once if the user just switched it off. */
    readonly settingsChanged: Effect.Effect<void>;
  }
>()("t3/desktop/DesktopControl") {}

export const make = Effect.gen(function* () {
  const driver = yield* CuaDriver.CuaDriver;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const previews = yield* PreviewManager.PreviewManager;
  const activity = yield* PreviewAgentActivity.PreviewAgentActivity;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* Effect.serviceOption(HttpServer.HttpServer);
  const lock = yield* Semaphore.make(1);
  const framing = yield* Semaphore.make(1);

  let holder: Holder | null = null;
  // A screen macOS refuses to set up can stay behind as a ghost, so it is asked for only once.
  let screenRefused = false;
  const stopped = new Set<ThreadId>();
  const viewers = new Map<string, { readonly threadId: ThreadId; tabId: string }>();

  const settings = () => readOmnitrixServerConfig(config.stateDir).modules.desktopControl;
  // Tool lists, agent instructions and provider settings all read the switch from here.
  setDesktopToolSettings(() => {
    const { enabled, replaceProviderTools } = settings();
    return { enabled, replacesProviderTools: enabled && replaceProviderTools };
  });

  const driverCall = (tool: string, args: Readonly<Record<string, unknown>>) =>
    driver
      .call(tool, args)
      .pipe(Effect.mapError((error) => new DesktopError({ message: explain(error, args) })));

  /** Takes the desktop from its holder at once. `tidy` then puts back what was borrowed. */
  const detach = (threadId: ThreadId) =>
    Effect.sync(() => {
      if (holder?.threadId !== threadId) return undefined;
      const held = holder;
      holder = null;
      return held;
    });

  const tidy = Effect.fnUntraced(function* (held: Holder) {
    // Windows go back before their screen goes away.
    for (const [window, { pid, bounds }] of held.moved) {
      yield* driver
        .call("set_window_frame", { pid, window_id: window, session: held.session, ...bounds })
        .pipe(Effect.ignore);
    }
    if (held.screen !== null) {
      yield* driver
        .call("agent_display", {
          action: "remove",
          display_id: held.screen.id,
          session: held.session,
        })
        .pipe(Effect.ignore);
    }
    yield* driver.call("end_session", { session: held.session }).pipe(Effect.ignore);
    if (held.frame !== null) {
      yield* driver.peek("end_session", { session: viewSession(held) }).pipe(Effect.ignore);
    }
  });

  /**
   * For releases from outside a desktop call. The holder loses the desktop now; tidying waits
   * for the call in flight, so nothing it was still moving or creating is left behind.
   */
  const release = (threadId: ThreadId) =>
    detach(threadId).pipe(
      Effect.flatMap((held) => (held ? lock.withPermits(1)(tidy(held)) : Effect.void)),
    );

  const refuseIfOff = Effect.fnUntraced(function* (threadId: ThreadId) {
    if (!settings().enabled) {
      return yield* fail(
        "Desktop control is off. Only the user can turn it on: Settings → Omnitrix → Features → Desktop control. Do not work around it.",
      );
    }
    if (stopped.has(threadId)) {
      return yield* fail(
        "The user stopped desktop control. Do not retry or work around it; tell them what is left.",
      );
    }
  });

  const claim = Effect.fn("DesktopControl.claim")(function* (caller: DesktopCaller) {
    const now = yield* Clock.currentTimeMillis;
    if (
      holder !== null &&
      holder.threadId !== caller.threadId &&
      now - holder.lastUsed < IDLE_TAKEOVER_MS
    ) {
      return yield* fail(
        `The desktop is in use by another chat, "${holder.title}". Do not wait in a loop; tell the user, or continue with work that does not need it.`,
      );
    }
    if (holder?.threadId !== caller.threadId) {
      // An idle holder's driver session ends before the desktop changes hands.
      const idle = holder === null ? undefined : yield* detach(holder.threadId);
      if (idle) yield* tidy(idle);
      const unique = Buffer.from(yield* random.randomBytes(6).pipe(Effect.orDie)).toString("hex");
      holder = {
        threadId: caller.threadId,
        session: sessionName(caller.threadId, unique),
        title: caller.title,
        lastUsed: now,
        log: [],
        target: null,
        reads: new Map(),
        screen: null,
        moved: new Map(),
        frame: null,
      };
    }
    holder.lastUsed = now;
    return holder;
  });

  const note = (held: Holder, line: string) => {
    held.log.push(line);
    if (held.log.length > LOG_LINES) held.log.shift();
  };

  const tempImage = Effect.gen(function* () {
    const directory = path.join(config.stateDir, "desktop");
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    const name = Buffer.from(yield* random.randomBytes(9)).toString("base64url");
    return path.join(directory, `${name}.img`);
  }).pipe(Effect.mapError(() => new DesktopError({ message: "Could not prepare a screenshot." })));

  const takeImage = (file: string) =>
    fileSystem.readFile(file).pipe(
      Effect.mapError(() => new DesktopError({ message: "Cua Driver saved no screenshot." })),
      Effect.ensuring(fileSystem.remove(file, { force: true }).pipe(Effect.ignore)),
    );

  const toImage = (bytes: Uint8Array): DesktopImage => {
    // A PNG's width and height are the first two fields of its header.
    const header = Buffer.from(bytes.subarray(0, 24));
    return {
      mimeType: "image/png",
      data: Buffer.from(bytes).toString("base64"),
      width: header.length === 24 ? header.readUInt32BE(16) : 0,
      height: header.length === 24 ? header.readUInt32BE(20) : 0,
    };
  };

  const capture = Effect.fn("DesktopControl.capture")(function* (held: Holder, target: Target) {
    const file = yield* tempImage;
    yield* driverCall("get_window_state", {
      pid: target.pid,
      window_id: target.window,
      session: held.session,
      include_accessibility_tree: false,
      max_image_dimension: IMAGE_MAX_DIMENSION,
      screenshot_out_file: file,
    });
    return toImage(yield* takeImage(file));
  });

  /** Which process each window seen so far belongs to. */
  const owners = new Map<number, number>();
  const parseWindows = (found: unknown) =>
    list(found).flatMap((raw) => {
      const window = toWindow(raw);
      if (window === null || isBlocked(window.app)) return [];
      owners.set(window.window, window.pid);
      return [window];
    });
  /** Listing one app takes milliseconds; listing everything does not. */
  const windows = (only: { readonly pid?: number; readonly app?: string } = {}) =>
    driverCall("list_windows", only).pipe(Effect.map(({ data }) => parseWindows(data["windows"])));

  const requireWindow = Effect.fn("DesktopControl.requireWindow")(function* (
    held: Holder,
    wanted: number | undefined,
  ) {
    const window = wanted ?? held.target?.window;
    if (window === undefined) return yield* fail("Pass window: a number from apps or open.");
    const matches = (entry: Target) => entry.window === window;
    const pid = owners.get(window);
    let found = pid === undefined ? undefined : (yield* windows({ pid })).find(matches);
    found ??= (yield* windows()).find(matches);
    if (found === undefined) {
      return yield* fail(`Window ${window} is not available. Call apps for the current windows.`);
    }
    return found;
  });

  /**
   * The window's own size and place. Accessibility has it even while the window server shows only
   * a Stage Manager thumbnail.
   */
  const frameOf = (held: Holder, target: Target) =>
    driverCall("get_window_state", {
      pid: target.pid,
      window_id: target.window,
      session: held.session,
      tree_format: "elements",
      include_screenshot: false,
      max_elements: 10,
    }).pipe(
      Effect.map(({ data }) => {
        const found = list(data["elements"]).find((entry) => entry["role"] === "AXWindow");
        const frame = record(found?.["frame"]);
        const bounds = {
          x: number(frame["x"]),
          y: number(frame["y"]),
          width: number(frame["w"]),
          height: number(frame["h"]),
        };
        return bounds.width > 0 && bounds.height > 0 ? bounds : target.bounds;
      }),
      Effect.orElseSucceed(() => target.bounds),
    );

  /**
   * Moves a window to the agent's own screen, where it can be read and driven without the user's
   * screen changing. Does nothing where that is off or unavailable.
   */
  const borrow = Effect.fn("DesktopControl.borrow")(function* (held: Holder, target: Target) {
    if (driver.platform !== "darwin" || !settings().ownScreen || held.moved.has(target.window)) {
      return;
    }
    yield* Effect.gen(function* () {
      const bounds = yield* frameOf(held, target);
      // A thumbnail's size would be put back onto the real window, so leave such a window alone.
      if (bounds.width <= 60 || bounds.height <= 60) return;
      if (held.screen === null) {
        if (screenRefused) return;
        const { data } = yield* driverCall("agent_display", {
          action: "create",
          name: "Agent",
          session: held.session,
          ...AGENT_SCREEN,
        }).pipe(Effect.tapError(() => Effect.sync(() => (screenRefused = true))));
        held.screen = {
          id: number(data["display_id"]),
          x: number(data["x"]),
          y: number(data["y"]),
        };
      }
      // Recorded first: a half-done move still has to be undone.
      held.moved.set(target.window, { pid: target.pid, bounds });
      yield* driverCall("set_window_frame", {
        pid: target.pid,
        window_id: target.window,
        session: held.session,
        x: held.screen.x + 20,
        y: held.screen.y + 40,
        width: Math.min(bounds.width, AGENT_SCREEN.width - 40),
        height: Math.min(bounds.height, AGENT_SCREEN.height - 80),
      }).pipe(
        // A screen that just appeared takes a moment before a window can be put on it.
        Effect.retry({ times: 4, schedule: Schedule.spaced("250 millis") }),
        Effect.tapError(() => Effect.sync(() => held.moved.delete(target.window))),
      );
      yield* Effect.sleep("250 millis");
    }).pipe(
      // The window stays where it is, and the read says what cannot be done there.
      Effect.catch((error) => Effect.logWarning("Desktop: no agent screen", error.message)),
    );
  });

  const remember = (
    held: Holder,
    window: number,
    data: Record<string, unknown>,
    listing: string,
  ) => {
    const read: Read = {
      snapshot: text(data["snapshot_id"]),
      rows: parseTree(listing),
      numbers: held.reads.get(window)?.numbers ?? numbering(),
    };
    held.reads.set(window, read);
    return read;
  };

  /** Reads a window in full. The picture is added when asked, or when nothing else can be read. */
  const read = Effect.fn("DesktopControl.read")(function* (
    held: Holder,
    target: Target,
    options: { readonly filter?: string | undefined; readonly image?: boolean | undefined },
  ) {
    const file = options.image === true ? yield* tempImage : undefined;
    const { data, text: raw } = yield* driverCall("get_window_state", {
      pid: target.pid,
      window_id: target.window,
      session: held.session,
      max_elements: MAX_ELEMENTS,
      include_screenshot: file !== undefined,
      ...(file === undefined
        ? {}
        : { screenshot_out_file: file, max_image_dimension: IMAGE_MAX_DIMENSION }),
    });
    held.target = target;
    const seen = remember(held, target.window, data, raw);
    const count = number(data["element_count"]);
    const unreadable = count === 0;
    const image =
      file !== undefined
        ? toImage(yield* takeImage(file))
        : unreadable
          ? yield* capture(held, target)
          : undefined;
    // Filtered here: a filtered read from the driver would not number the rows the same way.
    const elements = renderTree(seen.rows, seen.numbers, options.filter);
    return {
      unreadable,
      count,
      ...(unreadable || !elements ? {} : { elements: capped(elements) }),
      ...(image === undefined ? {} : { screenshot: image }),
    };
  });

  const unreadableNote = (app: string) =>
    `${app}: the controls can't be listed, so read the picture. Act by x and y on it, or ask the user to bring the window forward.`;

  const open = Effect.fn("DesktopControl.open")(function* (held: Holder, request: DesktopRequest) {
    const name = request.app?.trim();
    if (!name) return yield* fail("Pass app: its name or bundle id.");
    if (isBlocked(name)) return yield* fail(`Agents may not control ${name}.`);
    const bundle = /^[A-Za-z0-9-]+(\.[A-Za-z0-9_-]+){2,}$/.test(name);
    const plain = (app: string) => app.toLowerCase().replace(/\.exe$/, "");
    // The driver matches part of a name, so "Code" would also find Xcode.
    const before = listable(yield* windows({ app: name })).filter(
      (entry) => bundle || plain(entry.app) === plain(name),
    );
    let resolved = before[0]?.app ?? name;
    // An app that already shows a window needs no launch, which takes a second or more.
    let found: ReadonlyArray<Target> = before[0]?.title ? before : [];
    if (found.length === 0) {
      const { data } = yield* driverCall("launch_app", {
        session: held.session,
        ...(bundle ? { bundle_id: name } : { name }),
      });
      resolved = text(data["name"]) || name;
      if (isBlocked(resolved) || isBlocked(text(data["bundle_id"]))) {
        return yield* fail(`Agents may not control ${resolved}.`);
      }
      const pid = data["pid"];
      if (typeof pid !== "number") return yield* fail(`${resolved} did not start.`);
      // Windows lists a launched app's windows without saying whose they are.
      const launched = list(data["windows"]).map((entry) => ({
        pid,
        app_name: resolved,
        ...entry,
      }));
      found = listable(parseWindows(launched)).filter((entry) => entry.pid === pid);
      // A freshly launched app draws its window a moment after the process starts. `app_pid`
      // means the pid is a host shared with other apps, whose windows are not this one's.
      const shared = data["app_pid"] !== undefined;
      for (let attempt = 0; attempt < 12 && found.length === 0 && !shared; attempt++) {
        yield* Effect.sleep("250 millis");
        found = listable(yield* windows({ pid }));
      }
    }
    note(held, `Opened ${resolved}`);
    const first = found[0];
    if (first === undefined) {
      return {
        message: `${resolved} is running but shows no window yet. Call apps again.`,
      } satisfies DesktopResult;
    }
    // What the user can see stays where it is; everything else is worked on out of their way.
    if (before.length === 0 || !first.visible) yield* borrow(held, first);
    const { unreadable, count, ...shown } = yield* read(held, first, request);
    return {
      message: unreadable
        ? unreadableNote(resolved)
        : `${resolved} is open in the background: window ${first.window}, ${count} elements.`,
      ...(found.length > 1 ? { windows: describeWindows(found) } : {}),
      ...shown,
    } satisfies DesktopResult;
  });

  const look = Effect.fn("DesktopControl.look")(function* (held: Holder, request: DesktopRequest) {
    let target = yield* requireWindow(held, request.window);
    if (!target.visible) {
      yield* borrow(held, target);
      target = yield* requireWindow(held, target.window);
    }
    note(held, `Looked at ${target.app}`);
    const { unreadable, count, ...shown } = yield* read(held, target, request);
    return {
      message: unreadable
        ? unreadableNote(target.app)
        : `${target.app} "${target.title}": ${count} elements.`,
      ...shown,
    } satisfies DesktopResult;
  });

  /** One driver call for one step, and what the live view says about it. */
  const prepare = Effect.fnUntraced(function* (
    held: Holder,
    target: Target,
    step: DesktopStep,
    foreground: boolean,
  ) {
    let token: string | undefined;
    if (step.element !== undefined) {
      const read = held.reads.get(target.window);
      if (read === undefined) {
        return yield* fail("Call look on this window first; element numbers come from it.");
      }
      const index = driverIndex(read.rows, read.numbers, step.element);
      if (index === undefined) {
        return yield* fail(`Element ${step.element} is not there any more. Call look.`);
      }
      token = `${read.snapshot}:${index}`;
    }
    const point = step.x !== undefined && step.y !== undefined ? { x: step.x, y: step.y } : {};
    const base = {
      pid: target.pid,
      window_id: target.window,
      session: held.session,
      delivery_mode: foreground ? "foreground" : "background",
    };
    const at = token === undefined ? point : { element_token: token };
    switch (step.do) {
      case "click":
        if (token === undefined && step.x === undefined) {
          return yield* fail("A click needs element, or x and y from a picture.");
        }
        return { tool: "click", args: { ...base, ...at }, done: `Clicked in ${target.app}` };
      case "type":
        if (!step.text) return yield* fail("A type step needs text.");
        // The text itself may be private, so the live view only says that typing happened.
        return {
          tool: "type_text",
          args: { ...base, ...at, text: step.text },
          done: `Typed in ${target.app}`,
        };
      case "press": {
        if (!step.key) return yield* fail("A press step needs key, such as return or tab.");
        const modifiers = (step.modifiers ?? []).flatMap((key) => {
          if (driver.platform !== "win32" || !(key in windowsKeys)) return [key];
          return windowsKeys[key] ?? [];
        });
        const done = `Pressed ${[...modifiers, step.key].join("+")} in ${target.app}`;
        return modifiers.length > 0
          ? { tool: "hotkey", args: { ...base, ...at, keys: [...modifiers, step.key] }, done }
          : { tool: "press_key", args: { ...base, ...at, key: step.key }, done };
      }
      default:
        if (!step.direction) return yield* fail("A scroll step needs direction.");
        return {
          tool: "scroll",
          args: {
            ...base,
            ...at,
            direction: step.direction,
            ...(step.amount === undefined ? {} : { amount: step.amount }),
          },
          done: `Scrolled ${step.direction} in ${target.app}`,
        };
    }
  });

  const act = Effect.fn("DesktopControl.act")(function* (held: Holder, request: DesktopRequest) {
    const steps = request.steps ?? [];
    if (steps.length === 0) return yield* fail("Pass steps: what to do, in order.");
    if (steps.length > MAX_STEPS) return yield* fail(`At most ${MAX_STEPS} steps a call.`);
    const foreground = request.foreground === true;
    // Not moved here: that would make the element numbers the agent is about to use stale.
    const target = yield* requireWindow(held, request.window);
    held.target = target;
    const before = held.reads.get(target.window)?.rows;

    let failure: string | null = null;
    let done = 0;
    for (const [index, step] of steps.entries()) {
      // Stop, the switch and a release all take effect between steps.
      yield* refuseIfOff(held.threadId);
      if (holder !== held) return yield* fail("The desktop was released. Stop here.");
      // Nothing has to appear before a click on an element already read, so don't wait for it.
      // Only the Mac driver takes this; the others refuse it as unknown.
      const next = steps[index + 1];
      const hurry =
        driver.platform === "darwin" && next?.do === "click" && next.element !== undefined;
      const run =
        step.do === "wait"
          ? Effect.sleep(`${Math.min(step.amount ?? 500, 5_000)} millis`)
          : prepare(held, target, step, foreground).pipe(
              Effect.flatMap(({ tool, args, done }) =>
                driverCall(tool, hurry ? { ...args, post_action_wait: "none" } : args).pipe(
                  Effect.andThen(Effect.sync(() => note(held, done))),
                ),
              ),
            );
      failure = yield* run.pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(error.message)),
      );
      if (failure !== null) break;
      done += 1;
    }
    if (failure !== null && done === 0) return yield* fail(failure);

    const outcome =
      failure === null
        ? `${done} step${done === 1 ? "" : "s"} done.`
        : `Stopped at step ${done + 1} of ${steps.length}: ${failure}`;
    // Reading back what changed spares the agent a second call.
    const readBack = driverCall("get_window_state", {
      pid: target.pid,
      window_id: target.window,
      session: held.session,
      max_elements: MAX_ELEMENTS,
      include_screenshot: false,
    }).pipe(
      Effect.map(({ data, text: listing }) => {
        const read = remember(held, target.window, data, listing);
        return before === undefined
          ? renderTree(read.rows, read.numbers)
          : renderChanges(before, read.rows, read.numbers);
      }),
      Effect.option,
    );
    yield* Effect.sleep("150 millis");
    let after = yield* readBack;
    // Some apps redraw after a moment, such as a result that slides into place.
    if (Option.isSome(after) && after.value === null && failure === null) {
      yield* Effect.sleep("500 millis");
      after = yield* readBack;
    }
    if (Option.isNone(after)) {
      // The step may well have closed the window.
      return {
        message: `${outcome} The window can't be read now. Call apps to see what is open.`,
      } satisfies DesktopResult;
    }
    const changes = after.value;
    return {
      message: changes === null ? `${outcome} Nothing visible changed.` : `${outcome} Changes:`,
      ...(changes === null ? {} : { elements: capped(changes) }),
      ...(request.image === true ? { screenshot: yield* capture(held, target) } : {}),
    } satisfies DesktopResult;
  });

  const screen = Effect.gen(function* () {
    const file = yield* tempImage;
    yield* driverCall("get_desktop_state", {
      screenshot_out_file: file,
      max_image_dimension: 1400,
    });
    return {
      message: "The screen as the user sees it now. This picture cannot be used for click x and y.",
      screenshot: toImage(yield* takeImage(file)),
    } satisfies DesktopResult;
  });

  const origin = () => {
    if (Option.isNone(http) || !NetAddress.isInetAddress(http.value.address)) return undefined;
    const { address, port } = http.value.address;
    const host = NetAddress.isUnspecified(address)
      ? "127.0.0.1"
      : NetAddress.formatUrlHostString(NetAddress.formatIp(address));
    return `http://${host}:${port}`;
  };

  const preview = Effect.fn("DesktopControl.preview")(
    function* (threadId: ThreadId) {
      const base = origin();
      if (base === undefined) return yield* fail("This server has no address for the live view.");
      let entry = [...viewers].find(([, viewer]) => viewer.threadId === threadId);
      const { sessions } = yield* previews.list({ threadId });
      if (entry !== undefined && !sessions.some((open) => open.tabId === entry![1].tabId)) {
        // The user closed the view; this is a new request for it.
        viewers.delete(entry[0]);
        entry = undefined;
      }
      if (entry === undefined) {
        const token = Buffer.from(yield* random.randomBytes(24)).toString("base64url");
        viewers.set(token, { threadId, tabId: "" });
        const tab = yield* previews.open({
          threadId,
          url: `${base}${DESKTOP_VIEW_PREFIX}/${token}`,
          runtime: "server",
          // Opened unrevealed, then revealed, so it floats over the chat.
          reveal: false,
        });
        viewers.get(token)!.tabId = tab.tabId;
        entry = [token, viewers.get(token)!];
      }
      yield* previews.requestReveal({ threadId, tabId: entry[1].tabId, force: true });
      return { message: "The live view is open beside the chat." } satisfies DesktopResult;
    },
    Effect.mapError((error) =>
      error._tag === "DesktopError"
        ? error
        : new DesktopError({ message: "The live view could not be opened." }),
    ),
  );

  const perform = Effect.fn("DesktopControl.perform")(function* (
    caller: DesktopCaller,
    request: DesktopRequest,
  ) {
    if (request.action === "release") {
      yield* release(caller.threadId);
      return { message: "The desktop is released." } satisfies DesktopResult;
    }
    yield* refuseIfOff(caller.threadId);
    if (request.action === "preview") return yield* preview(caller.threadId);
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        // Stop or the switch may have changed while this call waited its turn.
        yield* refuseIfOff(caller.threadId);
        if (request.action === "apps") {
          const found = listable(yield* windows());
          return { message: `${found.length} windows.`, windows: describeWindows(found) };
        }
        if (request.action === "screen") return yield* screen;
        const held = yield* claim(caller);
        if (request.action === "open") return yield* open(held, request);
        if (request.action === "look") return yield* look(held, request);
        return yield* act(held, request);
      }).pipe(
        // Stop takes effect as soon as the call in flight returns, whatever it returned.
        Effect.tap(() => refuseIfOff(caller.threadId)),
      ),
    );
  });

  const status = Effect.fn("DesktopControl.status")(function* (threadId: ThreadId) {
    const who =
      holder === null
        ? "Nobody is using the desktop."
        : holder.threadId === threadId
          ? "This chat holds the desktop."
          : `Another chat, "${holder.title}", holds the desktop.`;
    const state = settings().enabled ? yield* driver.state : null;
    const ready =
      state === null
        ? "Desktop control is off in Settings → Omnitrix."
        : state.kind === "ready"
          ? "Cua Driver is ready."
          : "Cua Driver needs setting up in Settings → Omnitrix → Features → Desktop control.";
    return {
      message: [ready, who, stopped.has(threadId) ? "The user stopped this chat." : ""]
        .filter(Boolean)
        .join(" "),
    };
  });

  const view = (token: string) =>
    Effect.sync(() => {
      const viewer = viewers.get(token);
      if (viewer === undefined) return Option.none<DesktopView>();
      const held = holder?.threadId === viewer.threadId ? holder : null;
      return Option.some<DesktopView>({
        active: held !== null,
        stopped: stopped.has(viewer.threadId),
        app: held?.target?.app ?? "",
        title: held?.target?.title ?? "",
        log: held?.log ?? [],
      });
    });

  const frame = Effect.fn("DesktopControl.frame")(function* (token: string) {
    const viewer = viewers.get(token);
    const held = holder;
    if (viewer === undefined || held === null || held.threadId !== viewer.threadId) {
      return Option.none<DesktopFrame>();
    }
    const target = held.target;
    if (target === null || !settings().enabled) return Option.none<DesktopFrame>();
    // A read for display only, over its own connection, so it runs beside actions.
    yield* framing.withPermitsIfAvailable(1)(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (held.frame !== null && now - held.frame.at < FRAME_INTERVAL_MS) return;
        const file = yield* tempImage;
        yield* driver.peek("get_window_state", {
          pid: target.pid,
          window_id: target.window,
          session: viewSession(held),
          include_accessibility_tree: false,
          display_only: true,
          max_image_dimension: 1100,
          screenshot_format: "jpeg",
          screenshot_quality: 70,
          screenshot_out_file: file,
        });
        const bytes = yield* takeImage(file);
        const same = held.frame !== null && Buffer.from(bytes).equals(held.frame.bytes);
        held.frame = {
          bytes,
          at: now,
          seq: (held.frame?.seq ?? 0) + (same ? 0 : 1),
        };
      }).pipe(Effect.ignore),
    );
    return Option.fromNullishOr<DesktopFrame | null>(held.frame);
  });

  const stop = Effect.fn("DesktopControl.stop")(function* (token: string) {
    const viewer = viewers.get(token);
    if (viewer === undefined) return false;
    stopped.add(viewer.threadId);
    yield* release(viewer.threadId);
    return true;
  });

  const setup = (action: "install" | "grant") =>
    (action === "install" ? driver.install : driver.grant).pipe(
      Effect.mapError((error) => new DesktopError({ message: error.message })),
    );

  const settingsChanged = Effect.suspend(() =>
    holder !== null && !settings().enabled ? release(holder.threadId) : Effect.void,
  );

  const turns = yield* activity.changes;
  yield* Stream.fromSubscription(turns).pipe(
    Stream.runForEach((change) =>
      change.active
        ? Effect.sync(() => void stopped.delete(change.threadId))
        : release(change.threadId),
    ),
    Effect.forkScoped,
  );
  // A server that shuts down mid-task still puts borrowed windows back.
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => (holder === null ? Effect.void : tidy(holder))),
  );

  return DesktopControl.of({
    perform,
    status,
    view,
    frame,
    stop,
    driverState: driver.state,
    setup,
    settingsChanged,
  });
});

export const layer = Layer.effect(DesktopControl, make).pipe(Layer.provide(CuaDriver.layer));
