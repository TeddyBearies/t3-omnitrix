<div align="center">
  <img src="./assets/omnitrix-logo.png" alt="T3 Omnitrix logo" width="116" />
  <h1>T3 Omnitrix</h1>
  <p>A desktop edition of T3 Code with an interactive watch, a notch drawer, and tools for managing agent threads, projects, and artifacts.</p>
  <p>
    <a href="https://github.com/TeddyBearies/t3-omnitrix/releases/latest">
      <img src="https://img.shields.io/github/v/release/TeddyBearies/t3-omnitrix?style=for-the-badge&amp;color=10B981" alt="Latest published release" />
    </a>
    <a href="https://github.com/TeddyBearies/t3-omnitrix/actions/workflows/ci-verify.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/TeddyBearies/t3-omnitrix/ci-verify.yml?branch=main&amp;style=for-the-badge&amp;label=CI" alt="CI status" />
    </a>
  </p>
  <img src="./assets/omnitrix-hero.png" alt="T3 Omnitrix showing the watch, notch drawer, and Quick Chat" width="880" />
</div>

## Install

### Apple Silicon Mac

1. Open **Assets** on the latest release and download `T3-Omnitrix-<version>-arm64.dmg`. [Latest release](https://github.com/TeddyBearies/t3-omnitrix/releases/latest)
2. Open the disk image and copy **T3 Omnitrix.app** to `~/Applications`, the Applications folder in your home directory. If you already have Omnitrix installed, replace the existing copy in its current folder.
3. Open T3 Omnitrix and go to **Settings → Omnitrix**.

The disk image bundles the app and its runtime for a standalone install.

### Intel Mac and Windows

The release repacker uses prebuilt bundles and requires Node.js 20 or later and an official T3 Code installation. Use the T3 Code version listed in the release notes or in `omnitrix-manifest.json` under **Assets**. [Latest release](https://github.com/TeddyBearies/t3-omnitrix/releases/latest)

On an Intel Mac, run this in Terminal and open `~/Applications/T3 Omnitrix.app`.

```bash
curl -fsSL https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.sh | bash
```

On Windows, run this in PowerShell and open T3 Omnitrix from `%LOCALAPPDATA%\Programs\T3 Omnitrix`.

```powershell
irm https://raw.githubusercontent.com/TeddyBearies/t3-omnitrix/main/install.ps1 | iex
```

## Features

Open **Settings → Omnitrix → Overview** to choose **Essentials**, **Everything**, or **Plain T3**. Use **Watch**, **Notch**, **Features**, and **Connections** to configure individual features. Turn on **System-wide shortcuts** under **Hotkeys** to use them outside the app.

| Feature | What it does |
| --- | --- |
| **Omnitrix watch** | Shows agent activity and requests for input, switches threads, and opens quick actions from a draggable dial. |
| **Notch and Quick Chat** | See threads, approvals, usage, and pull requests at the top of the desktop. Reply or start a thread from the drawer. |
| **Clips** | Save dropped files, links, and text for reuse from the watch or notch. Clipboard history is opt-in. |
| **Projects rail and Artifacts browser** | Switch projects from a collapsible icon rail and browse project files with Quick Look. |
| **Preview Studio and chat** | Inspect HTML previews, export elements as SVG or PNG, and view inline media and streaming model reasoning. |
| **Prompt and model tools** | Refine prompts, see model credit tiers, and refresh the model catalog. |
| **Pooled usage and reserves** | View quota across accounts of the same provider and set aside usage for later. |
| **Open Design** | Work on designs with live previews and design systems in chat. |

To bring in existing threads, open **Settings → Providers → Import from coding agents**. Choose a detected agent and review the projects and chats before importing.

## Update or uninstall

- **Update** in **Settings → Omnitrix → Updates and about**. On Apple Silicon you can also replace the installed app with the latest DMG. On Intel Mac and Windows you can rerun the installer above. [Latest release](https://github.com/TeddyBearies/t3-omnitrix/releases/latest)
- **Uninstall** by quitting Omnitrix and moving **T3 Omnitrix.app** to the Trash on macOS. On Windows, run `node "$HOME\.t3\omnitrix-repacker\omnitrix-repack.mjs" uninstall` in PowerShell. These steps remove the app and keep its saved data.

## Develop locally

This repository stores the Omnitrix source and patches. The tooling applies them to the T3 Code revision in `mod/upstream.json` and creates a gitignored checkout at `.work/t3code`.

| Path | Contents |
| --- | --- |
| [`mod/upstream.json`](./mod/upstream.json) | Upstream T3 Code version and exact base commit |
| [`mod/files/`](./mod/files/) | Files added by Omnitrix |
| [`mod/patches/`](./mod/patches/) | Changes to upstream files and the manifest used by `mod:verify` |
| [`packages/omnitrix-config/`](./packages/omnitrix-config/) | Shared settings types, presets, and storage |
| [`packages/repackager/`](./packages/repackager/) | Installer, updater, and mod-pack tooling |
| [`packages/t3-core/`](./packages/t3-core/) | Shared T3 HTTP and WebSocket client |

Install the repository's dependencies and hydrate the T3 Code checkout. Use the pnpm version in the root `package.json` for the outer repo and the Node.js and package manager versions declared by T3 Code when building the hydrated app.

```bash
pnpm install
pnpm mod:hydrate --install
```

Edit the app inside `.work/t3code`. Review your changes against the `omnitrix-base` tag, then sync them into `mod/` and verify the generated layer.

```bash
pnpm mod:diff
pnpm mod:sync
pnpm mod:verify
```

The repository's CI also runs `pnpm build`, `pnpm typecheck`, and `pnpm test`. [CI workflow](./.github/workflows/ci-verify.yml)

## Jetray for Raycast

Jetray adds Raycast commands for triaging threads, sending captures, and starting T3 sessions. With Raycast installed, run the commands below. In Omnitrix, open **Settings → Omnitrix → Connections → Jetray for Raycast** and choose **Link Raycast**. [Extension source](./apps/jetray-raycast/)

```bash
git clone https://github.com/TeddyBearies/t3-omnitrix.git
cd t3-omnitrix
pnpm install
pnpm build
pnpm dev:jetray
```

## Stage a local macOS build

With official T3 Code installed in `/Applications`, run the following to build and stage a signed Omnitrix app. The script prints the staged app path.

```bash
./scripts/prepare-local-build.sh --prepare
```
