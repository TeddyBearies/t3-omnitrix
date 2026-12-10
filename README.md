# T3 Omnitrix

**T3 Omnitrix** is an open-source, modular edition of **T3 Code** (macOS & Windows) — one single app that embeds every custom feature, overlay, and toggle directly inside T3 Code so you never have to leave T3 or juggle a separate companion app.

Lightly inspired by Ben 10's Omnitrix (obsidian + luminous emerald `#10B981` dial motif), with an optional Raycast extension named **Jetray**.

---

## Core Design Principle: One App, Zero Leaving T3

Just like Antigravity wraps VS Code, **T3 Omnitrix wraps and repackages T3 Code itself** (`~/Applications/T3 Omnitrix.app` on macOS, `%LOCALAPPDATA%\Programs\T3 Omnitrix` on Windows) without ever modifying your official T3 Code install.

- **Dedicated `T3 Code → Settings → Omnitrix` Section** — First-class sidebar tab in T3 Settings with starter presets (`Omnitrix Full`, `Essentials`, `Vanilla T3`) and live switches for every module.
- **Flying Omnitrix Watch (Toggleable)** — A draggable, interactive Omnitrix dial hovering right inside T3 with emerald/amber live agent rings, 1-click thread switching, Pop-Out Quick Chat, and instant module toggles.
- **Built-in Dynamic Notch HUD (macOS) & Top-Bezel Pill (Windows)** — Owned directly by T3 Omnitrix's Electron main process. Hugs the MacBook hardware notch with concave shoulders (or floats cleanly at the top bezel on Windows), resizes dynamically on hover/expand so transparent areas never steal clicks, and supports Screen-Share Stealth (`setContentProtection`).
- **Built-in Floating Quick-Chat (`⌥Space` / `Alt+Space`)** — Summon a translucent dark-glass quick-chat popout from any app to continue live T3 threads or launch new ones using your active T3 session (zero separate login or token pasting).
- **8 Modular Workspace Upgrades (All Toggleable Live):**
  - Projects Sidebar Rail & Smart Icon Generator
  - Finder-Style Project Artifacts Browser & Quick Look
  - Open Design Studio & Embedded Headless Engine
  - Prompt Enhancer (Flash / Custom Model)
  - Upgraded Model Picker & Credit Tier Badges
  - Multi-Account Pooled Usage Dashboard
  - Interactive Chat Preview Studio (Code / Split / Inspect / Export)
  - Inline Chat Media Previews & Live Reasoning Stream
- **Jetray (`apps/jetray-raycast`) — Optional Raycast Extension** — The only piece outside T3, built specifically for Raycast (`title: "Jetray"`, `@jetray` AI tools, macOS & Windows).

---

## Monorepo Layout

| Package / App | Purpose |
| --- | --- |
| `packages/omnitrix-config` | Shared module catalog, presets, and atomic JSON config helpers (`omnitrix-server-config.json`) |
| `packages/t3-core` | Shared T3 HTTP & WebSocket RPC client with strict loopback/HTTPS/Tailscale origin checks |
| `packages/repackager` | Portable cross-platform repackager (`omnitrix-repack.mjs`) that builds & repacks `apps/web`, `apps/server`, and `apps/desktop/dist-electron` into `T3 Omnitrix` while keeping official T3 Code untouched |
| `apps/jetray-raycast` | Optional **Jetray** Raycast Extension (`@jetray` AI tools, triage waiting threads, launch prompts, menu bar) |

---

## Quick Start

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

### Build & Repack T3 Omnitrix (Side-by-Side)

```bash
node packages/repackager/dist/omnitrix-repack.mjs build-repack --repo /path/to/t3code
```

### Run Optional Jetray Extension in Raycast

```bash
pnpm dev:jetray
```
