<div align="center">
  <img src="./assets/omnitrix-logo.png" alt="" width="88" />
  <h1>T3 Omnitrix</h1>
  <p><strong>A desktop edition of T3 Code for macOS and Windows.</strong><br />
  See what your agents are doing, handle approvals, and reply from the watch or notch drawer.</p>
  <p>
    <a href="https://github.com/TeddyBearies/t3-omnitrix/releases/latest">
      <img src="https://img.shields.io/github/v/release/TeddyBearies/t3-omnitrix?label=Download%20Omnitrix&amp;style=for-the-badge&amp;color=087F5B" alt="Download the latest published Omnitrix release" />
    </a>
  </p>
  <p><a href="#install">Install</a> · <a href="#try-it">Try it</a> · <a href="#jetray-for-raycast">Raycast</a> · <a href="#develop-locally">Build from source</a></p>
  <img src="./assets/omnitrix-hero.png" alt="Omnitrix artwork with a faceted emerald hourglass between a notch and a chat bar" width="760" />
</div>

## Install

| Your computer | What to use | What you'll need |
| --- | --- | --- |
| **Apple Silicon Mac** | arm64 disk image (`.dmg`) | The DMG includes the app and its runtime |
| **Intel Mac or Windows** | Terminal or PowerShell installer | Node.js 20+ and a compatible T3 Code installation |

Omnitrix has its own release version. For the compatible **T3 Code** version, check `t3Version` in `omnitrix-manifest.json` under **Assets**. [Release and assets](https://github.com/TeddyBearies/t3-omnitrix/releases/latest)

### Apple Silicon Mac

1. Download the `-arm64.dmg` asset and open it. [Latest release](https://github.com/TeddyBearies/t3-omnitrix/releases/latest)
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

## Try it

1. **Pick a setup.** Go to **Settings → Omnitrix → Overview**. **Essentials** gives you the watch and workspace tools, **Everything** adds the notch and Quick Chat, and **Plain T3** turns off Omnitrix extras.
2. **Keep an eye on a run.** Start a thread and watch the dial. Green means an agent is running, amber means approval is pending, and violet means the agent asked a question. Click the watch for quick actions.
3. **Bring in existing chats.** Go to **Settings → Providers → Import from coding agents**. Pick a detected agent and review the projects and chats before importing.

## What you can do

| When you want to… | Use |
| --- | --- |
| Check threads, approvals, pull requests, and usage without switching apps | Open the **Notch** drawer. **Quick Chat** lets you reply or start a thread from there. |
| Bring up controls from another app | Enable **System-wide shortcuts** under **Settings → Omnitrix → Hotkeys**. |
| Keep files, links, and text handy | Drop them on the watch or notch to save them to **Clips**. Clipboard history is opt-in. |
| Find a project or inspect its output | Switch projects from the **Projects rail** and open files with Quick Look in the **Artifacts browser**. |
| Inspect a preview or iterate on a design | Pick elements and export SVG or PNG in **Preview Studio**. Use **Open Design** for live design previews in chat. |
| Tune an agent run | Refine its prompt, check model credit tiers, or follow streaming reasoning and media in chat. |
| Manage quota | See limits across accounts of the same provider and set usage reserves for later. |

## Update or uninstall

- **Update** from **Settings → Omnitrix → Updates and about**. On Apple Silicon, you can also replace the existing app with the latest DMG. On Intel Mac or Windows, rerun the installer for your platform. [Latest release](https://github.com/TeddyBearies/t3-omnitrix/releases/latest)
- **Uninstall** by quitting Omnitrix and moving **T3 Omnitrix.app** to the Trash on macOS. On Windows, run the PowerShell command below. Your saved data stays on disk.

```powershell
node "$HOME\.t3\omnitrix-repacker\omnitrix-repack.mjs" uninstall
```

## Develop locally

This branch contains the shared packages, repackager CLI, and Jetray Raycast extension:

| Path | Contents |
| --- | --- |
| [`packages/omnitrix-config/`](./packages/omnitrix-config/) | Shared module catalog, presets, and config helpers |
| [`packages/t3-core/`](./packages/t3-core/) | Shared T3 HTTP and WebSocket RPC client |
| [`packages/repackager/`](./packages/repackager/) | Cross-platform installer, updater, and repackager CLI |
| [`apps/jetray-raycast/`](./apps/jetray-raycast/) | Optional Jetray Raycast extension |

Build, type-check, and run the test suite (same checks as the [CI workflow](./.github/workflows/ci-verify.yml)):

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

## Jetray for Raycast

Triage threads, send captures, or start a T3 session from Raycast. With Raycast installed, run the commands below and choose **Link Raycast** in **Settings → Omnitrix → Connections → Jetray for Raycast**. [Extension source](./apps/jetray-raycast/)

```bash
git clone https://github.com/TeddyBearies/t3-omnitrix.git
cd t3-omnitrix
pnpm install
pnpm build
pnpm dev:jetray
```
