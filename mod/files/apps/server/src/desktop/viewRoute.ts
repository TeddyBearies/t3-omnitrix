/**
 * The live view of the Mac desktop: a small page that opens in T3's own preview, so it floats and
 * pops out like any browser tab. The random token in its address is the only credential. Frames
 * are captured only while a visible page asks for them, and sent only when they change.
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as DesktopControl from "./DesktopControl.ts";

const HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const encodeView = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const PAGE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Desktop live view</title>
<style>
  /* The floating card shows this page scaled down, so text grows with the page to stay readable. */
  body { margin: 0; height: 100vh; display: flex; flex-direction: column; background: #111;
    color: #eee; font: clamp(13px, 3.6vw, 48px) system-ui, sans-serif; }
  header { display: flex; gap: .6em; align-items: center; padding: .6em .8em; }
  p { margin: 0; flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  button { font: inherit; font-weight: 600; border: 0; border-radius: .45em; padding: .45em 1em;
    background: #dc2626; color: #fff; cursor: pointer; }
  button:disabled { opacity: .35; cursor: default; }
  main { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
  img { max-width: 100%; max-height: 100%; }
  ol { list-style: none; margin: 0; padding: .5em .8em; color: #9ca3af; font-size: .9em; }
  li:nth-last-child(n + 4) { display: none; }
  li:last-child { color: #eee; }
</style>
<header><p id="status">Connecting…</p><button id="stop" disabled>Stop agent</button></header>
<main><img id="screen" alt="The window the agent is using" hidden></main>
<ol id="log" aria-label="What the agent did"></ol>
<script>
  const base = location.pathname.replace(/\\/$/, "");
  const status = document.getElementById("status");
  const stop = document.getElementById("stop");
  const screen = document.getElementById("screen");
  const log = document.getElementById("log");
  let seen = 0, logged = "";
  async function tick() {
    let wait = 1000;
    try {
      if (!document.hidden) {
        const response = await fetch(base + "/state");
        if (!response.ok) { status.textContent = "This live view has ended."; stop.disabled = true; return; }
        const view = await response.json();
        stop.disabled = !view.active;
        status.textContent = view.stopped ? "You stopped the agent."
          : !view.active ? "The agent is not using the desktop."
          : [view.app, view.title !== view.app && view.title].filter(Boolean).join(" · ")
            || "The agent has the desktop.";
        const lines = view.log.join("\\n");
        if (lines !== logged) {
          logged = lines;
          log.replaceChildren(...view.log.map((line) => {
            const item = document.createElement("li");
            item.textContent = line;
            return item;
          }));
        }
        if (view.active) {
          wait = 250;
          const frame = await fetch(base + "/frame", { headers: { "x-seen": String(seen) } });
          if (frame.status === 200) {
            seen = Number(frame.headers.get("x-frame"));
            const old = screen.src;
            screen.src = URL.createObjectURL(await frame.blob());
            screen.hidden = false;
            if (old) URL.revokeObjectURL(old);
          }
        } else {
          seen = 0;
        }
      }
    } catch { status.textContent = "Lost the connection to T3."; }
    setTimeout(tick, wait);
  }
  stop.onclick = async () => {
    stop.disabled = true;
    await fetch(base + "/stop", { method: "POST" });
  };
  tick();
</script>
`;

const notFound = HttpServerResponse.empty({ status: 404, headers: HEADERS });
const token = HttpRouter.params.pipe(Effect.map((params) => params["token"] ?? ""));

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const desktop = yield* DesktopControl.DesktopControl;
    const route = `${DesktopControl.DESKTOP_VIEW_PREFIX}/:token` as const;

    yield* router.add(
      "GET",
      route,
      Effect.gen(function* () {
        const view = yield* desktop.view(yield* token);
        return Option.isNone(view)
          ? notFound
          : HttpServerResponse.text(PAGE, {
              contentType: "text/html; charset=utf-8",
              headers: HEADERS,
            });
      }),
    );
    yield* router.add(
      "GET",
      `${route}/state`,
      Effect.gen(function* () {
        const view = yield* desktop.view(yield* token);
        return Option.isNone(view)
          ? notFound
          : HttpServerResponse.text(encodeView(view.value), {
              contentType: "application/json",
              headers: HEADERS,
            });
      }),
    );
    yield* router.add(
      "GET",
      `${route}/frame`,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const frame = yield* desktop.frame(yield* token);
        // Nothing to send when the page already shows this picture.
        return Option.isNone(frame) || request.headers["x-seen"] === String(frame.value.seq)
          ? HttpServerResponse.empty({ status: 204, headers: HEADERS })
          : HttpServerResponse.uint8Array(frame.value.bytes, {
              contentType: "image/jpeg",
              headers: { ...HEADERS, "x-frame": String(frame.value.seq) },
            });
      }),
    );
    yield* router.add(
      "POST",
      `${route}/stop`,
      Effect.gen(function* () {
        const stopped = yield* desktop.stop(yield* token);
        return stopped ? HttpServerResponse.empty({ status: 204, headers: HEADERS }) : notFound;
      }),
    );
  }),
);
