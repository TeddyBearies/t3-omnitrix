# Juryrigg Tester

**Juryrigg** is the Omnitrix's app tester. It adds a **Juryrigg Tester** panel beside your active T3 thread so you can watch AI or Playwright test your app live, take control at any time, triage deduplicated **Bug Tickets**, and run an automated or reviewed **Bug → Coding Agent Fix → Re-test → Undo or Save as Regression Test** cycle.

## Quick Start

1. Enable **Juryrigg Tester** in **Settings → Omnitrix → Features** _(enabled automatically in the **Full** preset; off in **Essentials** and **Vanilla**)_.
2. Open any thread with a running dev server and click the **Juryrigg Tester** mask icon in the thread toolbar (or press `⌘⌥Y` / `Ctrl+Alt+Y`).
3. Go around the dial. Its five questions (App, Goal, Tester, AI, Rules) already hold a suggested answer, and you can open them in any order. Whatever still needs you is marked **Next**. **Use recommended for the rest** accepts everything else.
4. Click **Start test** and watch the app live. Juryrigg's red pointer shows where it is and what it's doing.

The panel opens right away and keeps looking for running apps in the background. Each chat keeps its own place, so you can switch to another chat and come back, also while a test runs.

## Engines & Target Surfaces

Juryrigg uses a modular adapter registry so every engine and target shares the same live stage, step stream, diagnostics drawer, and ticket board:

- **Vision AI (`omnitrix-vision`, default):** Native hybrid Vision + Semantic AI engine using your thread's configured T3 model (no separate API key). Features a 4-tier locator waterfall (`Plan → Semantic → Cache → AI Locate`), optional 2-stage Deep Locate overlays (teal search area + orange target box), and passive multi-signal diagnostics.
- **Playwright Suite (`playwright`):**
  - **Workspace mode:** Preserves your workspace `playwright.config.*`, fixtures, projects, and retries while streaming test steps, failure screenshots, and traces into the Ticket Board.
  - **Watch live mode:** Runs single-worker cooperative Chromium testing bound to T3's live stage with pause and takeover support.
- **Combined Sweep (`combined`):** Runs Vision AI exploration alongside your workspace Playwright suite into one unified ticket board.
- **Targets:** Desktop Web (`1280×800`), Mobile Web (`390×844` with overflow/clipped-control checks), Electron CDP (`--remote-debugging-port=9222`), owned Tauri apps (macOS app-scoped host & Windows WebView2 / `tauri-driver`), Native iOS Simulator & Android Emulator via T3 `DeviceService` + Maestro, and Native Desktop / external MCP, Stagehand, Firebase App Testing, and Android Studio Journeys adapters.

## Live Control, Auth & Privacy

- **Take Control / Hand Back:** Click **Take Control** anytime to interact directly on the live canvas (for 2FA, CAPTCHAs, or edge cases). Add an optional hint and click **Hand Back** to resume cleanly with refreshed element refs.
- **Saved Auth Profiles:** Choose **Run settings → Log in manually…** to sign in directly on T3's isolated browser profile. Credentials never leave T3 or pass through a model.
- **Automatic Redaction:** Visible password, OTP, `-webkit-text-security`, and `[data-private]` fields pause frame capture and model observation automatically. Known secrets, tokens, emails, and URL query strings are scrubbed from logs, ARIA trees, and Failure Digests.

## Review Mode, Auto Mode, Multi-Loop Fixing & Safe Undo

- **Review Mode (default):** Findings are deduplicated by causal fingerprint into **Confirmed defects** (pre-checked), **Visual / UX suggestions**, **Setup / Flake** (never auto-dispatched), and **Fixed**. Click **Fix Selected** or **Fix & Re-test** to preview the exact tickets and destination thread before dispatching.
- **Auto Mode & `N`-Loop Convergence:** Choose **Auto-fix (Confirmed)** and a loop limit (`1–5`). Each loop shows an interruptible **5-second countdown**, respects your per-loop batch cap (labeling overflow _Queued for next loop_), waits for dev-server/HMR readiness (bouncing compile errors without burning a UI loop), and halts automatically on stagnation, oscillation, or regression spikes.
- **Safe Undo Fix:**
  - **Isolated worktrees:** Restores the exact pre-fix `CheckpointStore` snapshot.
  - **Shared worktrees:** Applies a checked 3-way inverse merge that reverses only the fix turn's attributable changes while preserving later user edits and staging. Overlapping edits open **Review changes to undo**.
- **Save as Regression Tests:** Export verified `OPEN → FIXED` checks directly into semantic **Playwright (`.spec.ts`)**, **Omnitrix Vision YAML**, or **Maestro Mobile YAML** files.
