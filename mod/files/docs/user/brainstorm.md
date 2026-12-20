# Brainstorm

Brainstorm puts a live **MagicPath** visual ideation canvas side-by-side with your chat thread, shares one MagicPath OAuth connection across your coding agents, and supports multi-board tabs for local canvases and third-party web boards.

## Getting started

1. Open **Settings → Omnitrix → Connections → Brainstorm (MagicPath)**.
2. Click **Sign in to MagicPath** and approve access in your browser.
3. Open **Brainstorm** from the right panel's `+` menu, the left sidebar, the Omnitrix Watch (**Tools → Brainstorm**), the Command Palette (**Toggle Brainstorm**), or press `Cmd+Alt+M` (`Ctrl+Alt+M` on Windows/Linux).

## Multi-Board Canvases

- Every project starts with a dedicated **MagicPath** board with zero extra tab-bar clutter.
- Click `+` in the Brainstorm header to add extra boards for the current project:
  - **MagicPath** — AI visual ideation boards with live MagicPath MCP sync.
  - **Local Canvas** — localhost boards (Unity, Aseprite, Vite, Storybook, custom tools); type a bare port like `5173` or `localhost:4173/board` in the address bar.
  - **Web Boards** — **Excalidraw**, **FigJam**, **tldraw**, or any `https://` canvas URL.
- Double-click any board tab title to rename it. Up to 3 live native webviews stay mounted across projects/boards (older boards reload seamlessly from their saved URL when revisited).

## Working with Artifacts, Clips & Chat

- **Artifacts & Clips Tray:** Click the layers button in the Brainstorm header to browse workspace artifacts and Watch Clips without leaving the canvas.
  - **Drop on Canvas:** Paste an image artifact or image clip directly onto the active board (your system clipboard is saved and restored automatically). On macOS/Windows local workspaces, you can also drag image artifacts straight from the tray onto the canvas.
  - **Ideate:** Insert an `@<path>` reference and starter prompt into your active chat draft (never auto-submitted).
  - **Clips privacy:** Clips are strictly explicit per-item drops — Omnitrix never auto-syncs your clipboard to MagicPath.
- **Snapshot to Artifacts:** Capture the current Brainstorm viewport into `<project>/artifacts/brainstorm-<slug>-<timestamp>.png` and jump straight to Artifacts Explorer.
- **Snap to Chat:** Attach the current Brainstorm viewport screenshot straight to your active chat draft.
- **Quick Prompts (`⚡`):** Insert starter prompts for implementing the selected frame, turning a sketch into UI screens, exploring 3 visual directions, or mapping workspace artifacts into a user flow.
- **From Artifacts Explorer & Watch Clips:** Click **Send to Brainstorm** on any artifact (or **Brainstorm** in Watch Clip actions) to jump straight onto the canvas.

## How agent access works

- T3 Omnitrix uses OAuth 2.1 with PKCE and delivers MagicPath MCP tools per chat session to **Antigravity**, **Codex**, **Claude Code**, **OpenCode**, **Cursor**, **Grok**, and other ACP agents without modifying local CLI config files.
- Use the per-agent switches in **Settings → Omnitrix → Connections** to choose which accounts receive MagicPath tools.
- Click **Disconnect** at any time to revoke the token and remove MagicPath access from every agent immediately.

## Canvas sessions

- On desktop, each Brainstorm board kind uses its own persistent browser partition by default (`brainstorm:magicpath`, `brainstorm:local`, `brainstorm:web`), keeping MagicPath cookies isolated from third-party boards, local dev servers, Browser Preview, and `preview_*` browser automation tools.
- Use **Import login** in **Settings → Omnitrix → Connections** to copy only `magicpath.ai` cookies from an existing desktop browser profile into the dedicated MagicPath Brainstorm session.
- You can also switch to your Default Browser Profile or sign out of all dedicated Brainstorm sessions from **Settings → Omnitrix → Connections**.
- Each project remembers all of its board tabs and last-visited URLs.
