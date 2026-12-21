<div align="center">
  <img src="./assets/omnitrix-logo.png" alt="T3 Omnitrix Logo" width="116" />

  <h1>T3 Omnitrix</h1>

  <p>
    <strong>The modular super-suite built directly into T3 Code — for macOS &amp; Windows.</strong><br />
    Flying Omnitrix Watch · Dynamic Notch HUD · Floating Quick-Chat · 12 Live Toggles · One App.
  </p>

  <p>
    <a href="https://github.com/TeddyBearies/t3-omnitrix/releases/latest">
      <img src="https://img.shields.io/badge/release-v0.3.1-10B981?style=for-the-badge" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-181C1A?style=for-the-badge" alt="macOS & Windows" />
    <img src="https://img.shields.io/badge/modules-12%20Toggleable-10B981?style=for-the-badge" alt="12 Toggleable Modules" />
    <a href="https://github.com/TeddyBearies/t3-omnitrix/actions/workflows/ci-verify.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/TeddyBearies/t3-omnitrix/ci-verify.yml?branch=main&style=for-the-badge&label=CI" alt="CI Status" />
    </a>
  </p>

  <br />

  <img src="./assets/omnitrix-hero.png" alt="T3 Omnitrix Hero Preview — Dynamic Notch HUD, Omnitrix Dial, and Floating Quick-Chat" width="880" />
</div>

<br />

## Install in 10 Seconds

> **Safe & non-destructive:** T3 Omnitrix creates a side-by-side **T3 Omnitrix** app from your official T3 Code install. Your official **T3 Code** app, chats, and projects are **never modified**.

> **No project chats:** if you already used "No project" in T3 Code, T3 Omnitrix finds those chats through a link from `~/.t3/omnitrix/scratch` to `~/.t3/scratch`, so nothing moves. New No project chats started in T3 Omnitrix save their folders in the same place. Delete the link to undo it; your files stay where they are.

### Step 1 — Install Official T3 Code
Make sure you already have official **T3 Code** installed on your Mac or Windows PC (and Node.js 20+).

### Step 2 — Run One Command

**macOS** *(Terminal)*
```bash
curl -fsSL https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.sh | bash
```

**Windows** *(PowerShell)*
```powershell
irm https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.ps1 | iex
```

### Step 3 — Open **T3 Omnitrix**
- Launch **T3 Omnitrix** from `~/Applications/T3 Omnitrix.app` (macOS) or `%LOCALAPPDATA%\Programs\T3 Omnitrix` (Windows).
- Everything works immediately using your existing T3 session — **no second app, no extra login, no token pasting**.
- Open **`Settings → Omnitrix`** inside T3 anytime to toggle any feature ON or OFF live.

<div align="center">
  <br />
  <img src="./assets/how-it-works.svg" alt="How T3 Omnitrix Works: 1. Official T3 Code -> 2. Paste 1 Command -> 3. Open T3 Omnitrix" width="880" />
</div>

---

## Why One App?

You shouldn't have to leave T3 to use T3. Every Omnitrix overlay, watch dial, and workspace upgrade runs **inside T3 Omnitrix itself** and is controlled from one native tab: **`Settings → Omnitrix`**.

| Feature | What it does |
| :--- | :--- |
| **Flying Omnitrix Watch** | Draggable, interactive Omnitrix dial hovering inside T3. Glows **emerald** while agents run and **amber** when a thread needs your input. Click to jump between threads, open Quick-Chat, or flip module toggles on the fly. |
| **Dynamic Notch HUD *(macOS)* & Top-Bezel Pill *(Windows)*** | Native frameless overlay hugging your MacBook hardware notch (or floating cleanly at the top edge on Windows). Expands on hover/click, shrinks so transparent areas never block clicks, auto-hides in fullscreen, and supports **Screen-Share Stealth** (invisible on Zoom/Meet/OBS). |
| **Floating Quick-Chat (`⌥Space` / `Alt+Space`)** | Summon a translucent T3 chat popout from **any app** on your Mac or PC. Read live transcripts, reply directly into running threads, launch new threads, pin on top, or jump straight into T3 with 1 click. |
| **Dedicated `Settings → Omnitrix`** | First-class sidebar section inside T3 Settings with 3 starter presets (**Omnitrix Full**, **Essentials**, **Vanilla T3**) and individual switches for all 12 modules. |

---

## All 12 Toggleable Modules

Every upgrade can be turned **ON** or **OFF** live inside **`Settings → Omnitrix`** (no repacking required):

| Category | Module | What it adds |
| :--- | :--- | :--- |
| **Overlays & Watch** | **Flying Omnitrix Watch** | Draggable in-T3 radial watch dial with live status & quick toggles |
| **Overlays & Watch** | **Dynamic Notch HUD / Top-Bezel Pill** | Live hardware notch / top-bezel status shell + Screen-Share Stealth |
| **Overlays & Watch** | **Floating Quick-Chat** | Global `⌥Space` / `Alt+Space` floating live chat overlay |
| **Workspace** | **Projects Sidebar Rail & Smart Icons** | Resizable/collapsible icon rail + automatic smart project icons |
| **Workspace** | **Finder-Style Artifacts Browser** | Folder tree filtering, sorting, grid/list views & split Quick Look |
| **Workspace** | **Open Design Studio** | Native design workbench & headless engine *(old threads stay readable when off)* |
| **AI & Composer** | **Prompt Enhancer** | 1-click context-aware prompt upgrading (Flash / custom model) |
| **AI & Composer** | **Upgraded Model Picker** | Credit tier badges, engine icons & 1-click live catalog refresh |
| **AI & Composer** | **Pooled Usage Dashboard** | Unified quota & limit tracking across pooled provider accounts |
| **Chat & Previews** | **Interactive Preview Studio** | Code, Split, Inspect, Element Picker & SVG/PNG export in chat previews |
| **Chat & Previews** | **Inline Media & Live Reasoning** | Rich inline media previews & live reasoning streams inside chat |
| **Core** | **Omnitrix Control Center** | Always-on `Settings → Omnitrix` hub & upstream sync tools |

---

## <img src="./assets/jetray-logo.svg" alt="Jetray Logo" width="26" align="absmiddle" /> Optional: Jetray for Raycast

Want to control T3 directly from **Raycast** (macOS & Windows)? **Jetray** is our optional Raycast extension built specifically for T3 Omnitrix — including waiting-thread triage, instant prompt launching, menu bar status, and `@jetray` AI tools.

```bash
git clone https://github.com/TeddyBearies/t3-omnitrix.git
cd t3-omnitrix
pnpm install
pnpm dev:jetray
```

---

## Updating & Uninstalling

**Update T3 Omnitrix** *(after official T3 Code updates or a new Omnitrix release)*:
- **macOS:** `curl -fsSL https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.sh | bash -s -- update`
- **Windows:** `node "$HOME\.t3\omnitrix-repacker\omnitrix-repack.mjs" update`

**Uninstall completely** *(removes `T3 Omnitrix` only — official T3 Code & all your chats stay untouched)*:
- **macOS:** `node ~/.t3/omnitrix-repacker/omnitrix-repack.mjs uninstall`
- **Windows:** `node "$HOME\.t3\omnitrix-repacker\omnitrix-repack.mjs" uninstall`

---

<details>
<summary><strong>For Developers: Unified Mod-Layer Architecture &amp; Local Source Builds</strong></summary>

<br />

This repository contains **only the T3 Omnitrix layer** (mod patches, new Omnitrix files, installer, repackager, and Jetray extension) — never a full vendored copy of upstream T3 Code.

| Path | Description |
| :--- | :--- |
| `mod/upstream.json` | Pinned upstream `pingdotgg/t3code` version &amp; base commit |
| `mod/files/` | Purely added Omnitrix source files (Watch, Notch, Clips, Artifacts, Open Design, Provider Import, Usage Reserves) |
| `mod/patches/` | Clean scoped diffs (`01-desktop.patch`..`05-packages.patch`) + SHA-256 `manifest.json` |
| `scripts/mod-{hydrate,sync,diff,verify}.mjs` | Hydrate ephemeral `.work/t3code/` (on a clean `omnitrix-base` commit, auto-reusing local worktree caches), inspect feature-only diffs, sync edits back to `mod/`, and verify integrity |
| `scripts/prepare-local-build.sh` | Portable local build &amp; codesigned staging script |
| `packages/omnitrix-config` | Shared 12-module catalog, dial/notch prefs, presets &amp; atomic JSON config helpers |
| `packages/t3-core` | Shared T3 HTTP &amp; WebSocket RPC v2 client (used by Jetray &amp; CLI tools) |
| `packages/repackager` | Cross-platform repackager (`omnitrix-repack.mjs`) for macOS &amp; Windows |
| `apps/jetray-raycast` | Optional **Jetray** Raycast extension (`@jetray` AI tools) |

```bash
# 1. Install, build, test, and verify the Omnitrix layer
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm mod:verify

# 2. Hydrate an ephemeral local T3 Code workspace (.work/t3code, gitignored)
#    Creates a clean `omnitrix-base` commit so new feature work has an isolated git diff.
#    In linked git worktrees, automatically reuses the main checkout's cache offline.
pnpm mod:hydrate -- --install

# 3. Inspect only your new feature changes, then export them back into mod/files + mod/patches
pnpm mod:diff
pnpm mod:sync
pnpm mod:verify

# 4. Build & repack locally (stages a signed T3 Omnitrix.app without touching official T3 Code)
./scripts/prepare-local-build.sh --prepare
```

</details>
