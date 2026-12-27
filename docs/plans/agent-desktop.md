# Agent desktop

One way for every agent in Omnitrix to see and use apps on the computer, without opening anything on screen unless the user asks to watch.

## What was chosen

| Surface | What agents use | Why |
|---|---|---|
| Websites | T3's own `preview_*` browser | Already headless, streams a live view and lets the user take over. |
| iOS and Android | `device_*` | Already in T3. |
| Native apps and the screen | `desktop`, a new tool on [Cua Driver](https://github.com/trycua/cua) | MIT, background input, an agent-only screen, and its own signed app with its own macOS permissions, so grants survive Omnitrix updates. |

Re-checked on 2026-12-23. [agent-desktop](https://github.com/vercel-labs/agent-desktop) and [munim-computer-use](https://github.com/munimtechnologies/munim-computer-use) borrow the calling app's permissions, which an ad-hoc signed app loses at every update. munim reports faster raw reads and clicks in its own benchmark; that was not measured here. `agent-browser` would be a second browser beside T3's with no live view in the chat.

## 1. The shared tool

`desktop` is a toolkit on T3's built-in MCP server, which every provider already connects to.

- Input: `action` (`status`, `apps`, `screen`, `open`, `look`, `act`, `preview`, `release`), plus `app`, `window`, `steps`, `filter`, `image`, `foreground`.
- A step is `click`, `type`, `press`, `scroll` or `wait`, with `element` (or `x` and `y`), `text`, `key`, `modifiers`, `direction`, `amount`. Up to 20 in one call.
- Output: `message`, and as needed `windows`, `elements`, `screenshot`.
- One tool with actions, because many tools would cost more context in every session.
- How an agent chooses it: the tool description and one line in T3's agent instructions. It is for native apps and the screen only; websites, devices, files and commands keep their own tools.
- Codex has its own Computer Use plugin and picks it first, so new T3 chats turn that plugin off while Desktop control is on. A setting switches this back. Codex outside T3 is not changed.

## 2. Headless by default

- A desktop action captures nothing for the user. A picture goes to the agent only when it asks, or when a window's controls cannot be read.
- `preview_open` keeps tabs in the background unless `open=true`.
- Only `desktop` with `action=preview` opens the desktop live view.

## 3. Live view

Reuse T3's preview rather than build an overlay. The server serves a small page at `/desktop-view/<random token>` that opens as a server browser tab, so it floats, expands, pops out, closes like any preview, and should work from a phone the same way (not tried). The cost is a few frames a second and a picture of a picture. A native overlay would be smoother but needs new Electron code and would not work remotely.

The page shows the window the agent is using, what it last did, and **Stop agent**. Its text grows with the page so it stays readable in the small floating card, and the browser's "take control" bar is left out while the viewer already has control.

## 4. Permission and control

- Off by default: Settings → Omnitrix → Features → Desktop control. No preset turns it on; Plain T3 turns it off.
- Full access and outside plan mode. The tool checks this itself, because providers pre-approve T3's tools in other modes.
- One press downloads the pinned driver, checks its hash and signature, and keeps it under Omnitrix's own folder. A driver you installed yourself is not touched. Telemetry is off.
- One chat holds the desktop at a time.
- Agents may not drive Omnitrix, System Settings, password managers, other drivers or permission prompts.
- Stop: **Stop agent** in the live view, the chat's Stop button, or the Settings switch.

These locks prevent accidents. They are not a sandbox: an agent in Full access also has a shell.

## 5. Speed

- The driver stays running behind one kept-open connection, instead of a new process per action.
- `act` does several steps in one call and returns only what changed, so no second look is needed.
- Between clicks on controls already read, the driver does not wait for new windows. Measured on Calculator: about 230 ms → 125 ms a click.
- Element numbers stay the same from one read to the next, so an agent can reuse them. The driver renumbers on every read.
- The live view looks over a connection of its own, so watching does not slow the agent down.
- `preview_snapshot` with `clickable: true` returns only what can be clicked or typed into, from the whole page. On a long test page: 43,400 → 5,042 characters, with the bottom button kept instead of cut off.

## 6. Edge cases

| Case | What happens |
|---|---|
| Live view closed mid-task | Work continues. It is not reopened unless asked. |
| Two chats want the desktop | The second is told which chat holds it. |
| Turn ends | The desktop is released and moved windows go back. |
| Holder never reports the end | Another chat can take it after 5 idle minutes. |
| Stop pressed mid-task | The call in flight and later calls are refused until the chat's next turn. |
| A step fails partway | "Stopped at step N of M" with the reason; later steps are not run. |
| An element is gone | The agent is told to `look` again. Nothing else is clicked in its place. |
| Driver not running | Started once, then a clear error. |
| Window in Stage Manager or on another Space (Mac) | Moved to the agent's own screen and returned afterwards. With that setting off, such a window may only give a picture. |
| Server shuts down mid-task | Windows are returned and the driver is stopped. |

## 7. Windows

Built, not yet run on a PC. What differs from the Mac:

- No hidden screen: the driver has none on Windows. Apps open on the user's screen without taking focus.
- No permission switches. **Set up** downloads the driver and that is all.
- Store apps (Calculator, Settings) share one host process, so their windows are named by title.
- `cmd` in a key step is sent as `ctrl`, `option` as `alt`.
- Some apps drop background input. The agent is told to press an element instead, or to ask before using `foreground`.
- Apps running as administrator can't be driven from a normal app.
- WSL mode runs the server T3 Code bundles for Linux, so no Omnitrix server feature works there.

### Installing Omnitrix on Windows

This was broken for every Omnitrix feature, not only this one, and is fixed in the repackager:

- Packaged Windows runs its server and web app from `resources/server.asar`. The installer only patched `app.asar`, so a PC kept running stock T3 Code's server and interface. It now rewrites `apps/server/dist` inside `server.asar`.
- It looked for official T3 Code in folders the installer doesn't use (it installs to `Programs\t3code`).
- It never read the installed version, so a newer T3 Code would have been patched with an older server. It now refuses, or rebuilds from an Omnitrix already on the right version.
- An in-app update replaced files while the app was running. It now closes the app first and reopens it.

Checked on the official 0.1.11 x64 installer's own files: the install step ran, the 2,367 files outside the server folder were unchanged, the 24 native files stayed unpacked, and our server imports no package the Windows app doesn't ship. The app has not been started on Windows.

**Still open:** Omnitrix is built on T3 Code 0.1.11 and the latest is 0.1.17. A first install on Windows needs 0.1.11 installed; the Mac downloads the matching version itself and Windows does not.

## 8. Verification (2026-12-23)

Automated: desktop tool and driver tests (43), repackager tests (41, including a mock Windows install), mod-layer verify, web build. Of 556 web settings tests one fails, in project icon generation, which this work does not touch. Of 803 server tests across desktop, MCP, preview and agent budget, one failed: `PortScanner.test.ts`, in upstream files this work does not touch.

Real turns on an isolated server built from this branch, on a Mac with Stage Manager on:

| Check | Result |
|---|---|
| Set up button downloads and verifies the driver | Pass, 15 s |
| Claude finds and calls `desktop` unprompted | Pass. 17 s turn, open 2.0 s, 14 steps 2.5 s |
| Codex calls `desktop` unprompted | Pass. 30 s turn, open 1.5 s, 11 steps 3.2 s (before the shorter click wait) |
| OpenCode (Big Pickle) finds and calls `desktop` | Pass. 55 s turn |
| Those turns open no preview | Pass |
| "Show me" opens the floating live view with the window in it | Pass |
| **Stop agent** refuses the call in flight | Pass |
| No virtual screen left behind afterwards | Pass |
| An agent uses the clickable web snapshot | Pass |
| Server shutdown stops the driver | Pass |

Not verified:

- Anything running on Windows: the app, the driver, the in-app update.
- The permission walkthrough on a Mac with no grants yet; this Mac already had them.
- A packaged app. Nothing was installed or released.
