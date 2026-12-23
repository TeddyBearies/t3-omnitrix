# Juryrigg Tester

**Juryrigg** is the Omnitrix's app tester. It adds a **Juryrigg Tester** panel beside your active T3 thread so you can watch AI or Playwright test your app live, take control at any time, triage deduplicated **Bug Tickets**, and run an automated or reviewed **Bug → Coding Agent Fix → Re-test → Undo or Save as Regression Test** cycle.

## Quick Start

1. Enable **Juryrigg Tester** in **Settings → Omnitrix → Features** _(enabled automatically in the **Full** preset; off in **Essentials** and **Vanilla**)_.
2. Open any thread with a running dev server and click the **Juryrigg Tester** mask icon in the thread toolbar (or press `⌘⌥Y` / `Ctrl+Alt+Y`).
3. Go around the dial. Its five questions (App, Goal, Tester, AI, Rules) already hold a suggested answer, and you can open them in any order. Whatever still needs you is marked **Next**. **Use recommended for the rest** accepts everything else.
4. Click **Start test** and watch the app live. Juryrigg's pointer shows where it is and what it's doing: blue while it works, green when a check passes, red when it finds a bug, and amber when it's unsure or needs you.

The panel opens right away and keeps looking for running apps in the background. Each chat keeps its own place, so you can switch to another chat and come back, also while a test runs.

## Engines & Target Surfaces

Juryrigg uses a modular adapter registry so every engine and target shares the same live stage, step stream, diagnostics drawer, and ticket board:

- **Vision AI (`omnitrix-vision`, default):** Native hybrid Vision + Semantic AI engine using your thread's configured T3 model (no separate API key). Features a 4-tier locator waterfall (`Plan → Semantic → Cache → AI Locate`), optional 2-stage Deep Locate overlays (teal search area + orange target box), and passive multi-signal diagnostics.
- **Playwright Suite (`playwright`):**
  - **Workspace mode:** Preserves your workspace `playwright.config.*`, fixtures, projects, and retries while streaming test steps, failure screenshots, and traces into the Ticket Board.
  - **Watch live mode:** Runs single-worker cooperative Chromium testing bound to T3's live stage with pause and takeover support.
- **Combined Sweep (`combined`):** Runs Vision AI exploration alongside your workspace Playwright suite into one unified ticket board.
- **Targets:** Desktop Web (`1280×800`), Mobile Web (`390×844` with overflow/clipped-control checks), Electron CDP (`--remote-debugging-port=9222`), and Tauri apps through their dev address. On an iOS Simulator or Android Emulator the AI tester opens your app, taps through it and shows the phone live in Juryrigg. Give it the app's bundle or package name, and a build-and-install command if you want each re-test to use your newest code. It can also run your saved Maestro flows or Android Journeys, or read a Firebase App Testing report. Phones use T3's device support, so turn that on in the Device panel first. Any other test command can run through **Your own command**. Stagehand isn't supported as its own tester yet.

## Desktop apps (early)

When a project builds a desktop app (a Tauri app, or a Mac app with an Xcode project), **App** offers that app's own window. The AI tester reads and clicks it through Desktop control, which has to be on: **Settings → Omnitrix → Features → Desktop control**. Start the app first. The screen has to be unlocked, because nothing can be clicked while it's locked. A re-test looks at the app that's running, so your coding agent is told to rebuild and relaunch it after a fix.

## Phone apps (early)

**App → Phone app** lists what's still missing on this computer: T3's phone tools, then a running emulator or simulator. Juryrigg never installs or accepts anything for you. On Windows and Linux, an iPhone needs your own Mac or Expo's cloud.

## Watching

Browser and device screens are live. Where there's no live tab (Playwright one test at a time, a desktop window) the panel shows fresh pictures instead, and stops while a password field is on screen.

## Your project's own testers

Put a file in `.omnitrix/testers/` to add a card under **Tester**, or use **Add a tester** there:

```json
{ "name": "Checkout smoke test", "command": "npm run smoke", "results": "reports/junit.xml" }
```

`results` is optional. With a JUnit report, each failed test is listed as its own bug. A command that comes from the project's files runs only after you allow it, and asks again if it changes.

## Agents can start tests

A thread's agent can test the app it's building, using the setup you last saved in that thread. Subscription models start right away and use your plan's limits. Models billed to an API account always ask you first. Tests an agent starts only run on apps on this computer, and you can turn this off under **Settings → Omnitrix → Features → Juryrigg Tester**.

## Settings

Under the same card: how long to keep pictures from tests, and what new projects start with (testing AI, who fixes bugs, how thorough).

## Live Control, Auth & Privacy

- **Take Control / Hand Back:** Click **Take Control** anytime to interact directly on the live canvas (for 2FA, CAPTCHAs, or edge cases). Add an optional hint and click **Hand Back** to resume cleanly with refreshed element refs.
- **Saved Auth Profiles:** Under **App**, choose to sign in first and do it directly on T3's isolated browser profile. Credentials never leave T3 or pass through a model.
- **Automatic Redaction:** Visible password, OTP, `-webkit-text-security`, and `[data-private]` fields pause frame capture and model observation automatically. Known secrets, tokens, emails, and URL query strings are scrubbed from logs, ARIA trees, and Failure Digests.

## Review Mode, Auto Mode, Multi-Loop Fixing & Safe Undo

- **Review Mode (default):** Findings are deduplicated by causal fingerprint into **Confirmed defects** (pre-checked), **Visual / UX suggestions**, **Setup / Flake** (never auto-dispatched), and **Fixed**. Click **Fix Selected** or **Fix & Re-test** to preview the exact tickets and destination thread before dispatching.
- **Auto Mode & `N`-Loop Convergence:** Under **Rules**, choose **Fix confirmed bugs and re-test** and how many rounds (`1–10`). Each loop shows an interruptible **5-second countdown**, respects your per-loop batch cap (labeling overflow _Queued for next loop_), waits for dev-server/HMR readiness (bouncing compile errors without burning a UI loop), and halts automatically on stagnation, oscillation, or regression spikes.
- **Who fixes the bugs:** Any coding agent you've connected to T3 can do the fixing, and it doesn't have to be the one that tests or the one in this thread. Pick it under **Rules** for automatic rounds, or on the last page before you send bugs yourself. Every round uses it, and the results say which model each round went to. In a separate thread, your own thread keeps its model; in this thread, the thread switches to the model you picked and stays on it. If a fix didn't work, send the bug again with another model.
- **Safe Undo Fix:**
  - **Isolated worktrees:** Restores the exact pre-fix `CheckpointStore` snapshot.
  - **Shared worktrees:** Applies a checked 3-way inverse merge that reverses only the fix turn's attributable changes while preserving later user edits and staging. Overlapping edits open **Review changes to undo**.
- **Save as Regression Tests:** Export verified `OPEN → FIXED` checks directly into semantic **Playwright (`.spec.ts`)**, **Omnitrix Vision YAML**, or **Maestro Mobile YAML** files.
