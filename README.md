<div align="center">

<img src="./assets/readme/banner.svg" width="900" alt="T3 Omnitrix, a desktop edition of T3 Code for macOS and Windows. See what your agents are doing, handle approvals, and reply from the watch or notch drawer." />

<br />
<br />

<a href="https://github.com/TeddyBearies/t3-omnitrix/releases/latest"><img src="./assets/readme/btn-download.svg" height="66" alt="Download Omnitrix" /></a>&nbsp;&nbsp;<a href="#install"><img src="./assets/readme/btn-guide.svg" height="66" alt="Install guide" /></a>

<br />

<a href="https://github.com/TeddyBearies/t3-omnitrix/releases/latest"><img src="https://img.shields.io/github/v/release/TeddyBearies/t3-omnitrix?style=flat-square&amp;label=release&amp;color=10B981&amp;labelColor=0B100E" alt="Latest published release" /></a>&nbsp;<a href="https://github.com/TeddyBearies/t3-omnitrix/releases/latest"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fgithub.com%2FTeddyBearies%2Ft3-omnitrix%2Freleases%2Flatest%2Fdownload%2Fomnitrix-manifest.json&amp;query=%24.t3Version&amp;label=works%20with%20T3%20Code&amp;prefix=v&amp;style=flat-square&amp;color=10B981&amp;labelColor=0B100E" alt="Compatible T3 Code version" /></a>&nbsp;<img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows-10B981?style=flat-square&amp;labelColor=0B100E" alt="Platforms: macOS and Windows" />&nbsp;<a href="https://github.com/TeddyBearies/t3-omnitrix/actions/workflows/ci-verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/TeddyBearies/t3-omnitrix/ci-verify.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=0B100E" alt="CI status" /></a>

<br />
<br />

<b><a href="#stay-in-the-loop">Surfaces</a> · <a href="#install">Install</a> · <a href="#pick-a-setup">Setups</a> · <a href="#everything-inside">Features</a> · <a href="#jetray-for-raycast">Raycast</a> · <a href="#build-from-source">Build from source</a></b>

<br />

<img src="./assets/readme/divider.svg" width="900" alt="" />

</div>

## Stay in the loop

Omnitrix puts your agents one glance away, on three surfaces you can each switch off in **Settings → Omnitrix**.

<p align="center">
  <img src="./assets/readme/surfaces.svg" width="900" alt="Three surfaces. Floating watch: a wheel of quick actions whose ring turns green while agents run, amber when one needs approval and violet when one asks a question. Notch drawer: a drawer from the MacBook notch with your threads, approvals, usage and pull requests. Quick Chat: read and reply to a thread, or start a new one, from inside the notch." />
</p>

<p align="center">
  <img src="./assets/readme/status.svg" width="900" alt="Watch ring colors. Idle: titanium, nothing is running or waiting. Running: green, at least one agent is working. Needs approval: amber, a thread is waiting for your OK. Asked a question: violet, the agent wants you to choose." />
</p>

## Install

<p align="center">
  <img src="./assets/readme/install-flow.svg" width="900" alt="Apple Silicon Mac: download the DMG, copy T3 Omnitrix.app to ~/Applications, open the app. Intel Mac or Windows: run one command, which repacks side by side from your T3 Code, then open T3 Omnitrix. Omnitrix installs side by side and never modifies your official T3 Code." />
</p>

| Your computer | What to use | What you'll need |
| :--- | :--- | :--- |
| **Apple Silicon Mac** | arm64 disk image (`.dmg`) | Nothing else. The DMG includes the app and its runtime. |
| **Intel Mac or Windows** | Terminal or PowerShell installer | Node.js 20+ and a compatible T3 Code installation |

> [!NOTE]
> Omnitrix has its own release version. The **works with T3 Code** badge above shows the T3 Code version the latest release is built for. It comes from `t3Version` in `omnitrix-manifest.json` under **Assets** on the [release page](https://github.com/TeddyBearies/t3-omnitrix/releases/latest).

### Apple Silicon Mac

1. Download the `-arm64.dmg` asset from the [latest release](https://github.com/TeddyBearies/t3-omnitrix/releases/latest) and open it.
2. Copy **T3 Omnitrix.app** into `~/Applications`, the Applications folder in your home directory. If you already have Omnitrix, replace the existing copy in its current folder.
3. Open **T3 Omnitrix → Settings → Omnitrix**.

### Intel Mac

With the matching T3 Code version in `/Applications`, run this in Terminal. It installs Omnitrix in `~/Applications`.

```bash
curl -fsSL https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.sh | bash
```

### Windows

With the matching T3 Code version installed, run this in PowerShell. Open Omnitrix from `%LOCALAPPDATA%\Programs\T3 Omnitrix`.

```powershell
irm https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.ps1 | iex
```

> **No project chats:** if you already used "No project" in T3 Code, T3 Omnitrix finds those chats through a link from `~/.t3/omnitrix/scratch` to `~/.t3/scratch`, so nothing moves. New No project chats started in T3 Omnitrix save their folders in the same place. Delete the link to undo it; your files stay where they are.

## Try it

1. **Pick a setup.** Go to **Settings → Omnitrix → Overview** and choose **Essentials**, **Everything** or **Plain T3**. [Compare them below.](#pick-a-setup)
2. **Keep an eye on a run.** Start a thread and watch the ring. Click the watch for quick actions.
3. **Bring in existing chats.** Go to **Settings → Providers → Import from coding agents**. Pick a detected agent and review the projects and chats before importing.

## Pick a setup

Presets are a starting point. Every feature keeps its own switch in **Settings → Omnitrix**.

- 🟢 **Essentials**: the watch, chat and workspace extras. No overlays at the top of the screen.
- 💎 **Everything**: every feature on, including the notch and Quick Chat.
- ⚪ **Plain T3**: every Omnitrix feature off. Your settings stay saved.

| Feature | Essentials | Everything | Plain T3 |
| :--- | :---: | :---: | :---: |
| Omnitrix watch | ✅ | ✅ | — |
| Notch drawer | — | ✅ ¹ | — |
| Quick Chat | — | ✅ ¹ | — |
| Projects rail | ✅ | ✅ | — |
| Artifacts browser | ✅ | ✅ | — |
| Preview Studio | ✅ | ✅ | — |
| Media & reasoning | ✅ | ✅ | — |
| Prompt enhancer | ✅ | ✅ | — |
| Model picker | ✅ | ✅ | — |
| Pooled usage | — | ✅ | — |
| Open Design | — | ✅ | — |

<sub>¹ On a Mac without a notch, **Everything** leaves the notch and Quick Chat off.</sub>

> [!TIP]
> Presets never touch **Clipboard history** or **System-wide shortcuts**. Clipboard history is off by default and keeps copies in memory only, never on disk. Shortcuts are off by default because common combos like `⌥ Space` already belong to Raycast, Alfred and ChatGPT. Turn either on under **Settings → Omnitrix** when you want it.

## Everything inside

<p align="center">
  <img src="./assets/readme/features.svg" width="900" alt="Twelve features in four groups. Workspace: Projects rail, Artifacts browser, Clips and clipboard (opt-in). Chat and design: Preview Studio, Open Design, Media and reasoning. Models and quota: Prompt enhancer, Model picker, Pooled usage. Setup and control: Import chats, Shortcuts (opt-in), Control Center." />
</p>

<details>
<summary><b>Prefer words? The same features as a task list</b></summary>

<br />

| When you want to… | Use |
| :--- | :--- |
| Check threads, approvals, pull requests, and usage without switching apps | Open the **Notch** drawer. **Quick Chat** lets you reply or start a thread from there. |
| Bring up controls from another app | Enable **System-wide shortcuts** under **Settings → Omnitrix → Hotkeys**. |
| Keep files, links, and text handy | Drop them on the watch or notch to save them to **Clips**. Clipboard history is opt-in. |
| Find a project or inspect its output | Switch projects from the **Projects rail** and open files with Quick Look in the **Artifacts browser**. |
| Inspect a preview or iterate on a design | Pick elements and export SVG or PNG in **Preview Studio**. Use **Open Design** for live design previews in chat. |
| Tune an agent run | Refine its prompt, check model credit tiers, or follow streaming reasoning and media in chat. |
| Manage quota | See limits across accounts of the same provider and set usage reserves for later. |

</details>

## Jetray for Raycast

<p align="center">
  <img src="./assets/readme/jetray.svg" width="900" alt="Jetray for Raycast: triage threads, capture and send, prompt T3, reply, pull requests, menu bar status and @jetray AI tools." />
</p>

Triage threads, send captures, or start a T3 session from Raycast. With Raycast installed, run the commands below and choose **Link Raycast** in **Settings → Omnitrix → Connections → Jetray for Raycast**. [Extension source](./apps/jetray-raycast/)

```bash
git clone https://github.com/TeddyBearies/t3-omnitrix.git
cd t3-omnitrix
pnpm install
pnpm build
pnpm dev:jetray
```

<details>
<summary><b>9 commands and 7 <code>@jetray</code> AI tools</b></summary>

<br />

| Command | What it does |
| :--- | :--- |
| **Triage T3 Threads** | Auto-refreshing inbox with inline Approve and Deny, Reply, Stop, Archive, and a Quick Chat popout |
| **Capture & Send to T3** | Grab a region, window, clipboard image, or Finder files, annotate, and send into any thread |
| **Prompt T3 Code** | Start a session with the real model catalog, Plan mode, attachments, and a worktree shortcut |
| **Reply to T3 Thread** | Send a fast follow-up message or file to any running or waiting thread |
| **Ask T3 About Selection** | Turn highlighted text or clipboard context into a one-line question thread |
| **T3 Pull Requests** | Open pull requests with CI status dots and a jump straight to review |
| **T3 Live Status** | Menu bar counts of running and waiting threads, your top five, and Capture & Send |
| **Wheel & Modules** | Toggle Omnitrix modules and jump to the Omnitrix Control Center |
| **Jetray Setup & Health Check** | Verify auth, server reachability, `t3omnitrix://` deep links, and screen recording permission, with one-click fixes |

**AI tools for `@jetray`:** List Waiting Threads · Launch Thread · Reply to Thread · Approve or Deny Request · Stop Thread Run · Capture Screen (macOS) · Get Thread Summary

</details>

## Update or uninstall

### Update

Open **Settings → Omnitrix → Updates and about**, or update from outside the app. On Apple Silicon, replace the existing app with the latest [DMG](https://github.com/TeddyBearies/t3-omnitrix/releases/latest). On Intel Mac or Windows, rerun the installer for your platform, or update directly:

```bash
# Intel Mac
curl -fsSL https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.sh | bash -s -- update
```

```powershell
# Windows
node "$HOME\.t3\omnitrix-repacker\omnitrix-repack.mjs" update
```

### Uninstall

Quit Omnitrix. On macOS, move **T3 Omnitrix.app** to the Trash. On Windows, run this in PowerShell:

```powershell
node "$HOME\.t3\omnitrix-repacker\omnitrix-repack.mjs" uninstall
```

> [!NOTE]
> Uninstalling removes the app only. Your saved data stays on disk, and your official T3 Code is untouched.

## Build from source

<details>
<summary><b>Repo map, commands, and repacking from a T3 Code checkout</b></summary>

<br />

| Path | Contents |
| :--- | :--- |
| [`packages/omnitrix-config/`](./packages/omnitrix-config/) | Shared module catalog, presets, and config helpers |
| [`packages/t3-core/`](./packages/t3-core/) | Shared T3 HTTP and WebSocket RPC client |
| [`packages/repackager/`](./packages/repackager/) | Cross-platform installer, updater, and repackager CLI |
| [`apps/jetray-raycast/`](./apps/jetray-raycast/) | Optional Jetray Raycast extension |

```mermaid
flowchart LR
    config["omnitrix-config<br/>module catalog and presets"]
    core["t3-core<br/>HTTP and WebSocket RPC client"]
    repack["repackager<br/>install, update and repack CLI"]
    jetray["jetray-raycast<br/>Raycast extension"]
    config --> core
    config --> repack
    config --> jetray
    core --> jetray
```

Build, type-check, and run the test suite (the same checks as the [CI workflow](./.github/workflows/ci-verify.yml)):

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

To repack from a local T3 Code source checkout:

```bash
node packages/repackager/dist/omnitrix-repack.mjs build-repack --repo /path/to/t3code
```

</details>

<div align="center">

<br />

<img src="./assets/readme/divider.svg" width="900" alt="" />

<img src="./assets/omnitrix-logo.svg" width="48" alt="T3 Omnitrix" />

<sub><b>T3 Omnitrix</b> · <a href="https://github.com/TeddyBearies/t3-omnitrix/releases">Releases</a> · <a href="https://github.com/TeddyBearies/t3-omnitrix/issues">Issues</a> · <a href="./apps/jetray-raycast/">Jetray</a></sub>

</div>
