# Brainstorm

Brainstorm is a pop-up board in Omnitrix where everything about an idea lives: notes, text, groups, arrows, drawings, pictures, links, files, design boards and a chat with any model you use. You place things where you want them. Nothing forces an order.

## Open the board

Click **Brainstorm** at the bottom of the sidebar. It opens the board for your most recently used project. You can also:

- choose **Brainstorm** on a project in the sidebar,
- use the Command Palette (**Toggle Brainstorm**), the Omnitrix Watch (**Tools → Brainstorm**), or `Cmd+Alt+M` (`Ctrl+Alt+M` on Windows and Linux) to open the board for the chat you are in,
- choose **Brainstorm** in a chat's toolbar or the right panel's `+` menu.

Press `Esc` or the close button to put the board away. The chat you were in is right where you left it. Brainstorm can be turned off under **Settings → Omnitrix**.

## Put things on the board

- **Notes**: double-click the board, or press `N`. Pick a colour from the bar that appears over a selected note.
- **Text**, **groups** (frames that hold notes and move with them), **drawing** with the pen, and arrows: drag from a dot on one thing onto another. The tool strip on the left has them all. Keys: `V` select, `H` hand, `N` note, `T` text, `G` group, `P` pen.
- **Pictures, links and files**: paste or drop them onto the board, or use `+` in the tool strip. Pictures are saved in the project folder.
- **From this project**: the `+` menu also pulls in artifacts and Watch Clips.
- **Design boards**: MagicPath, local and web canvases (Excalidraw, FigJam, tldraw, any `https://` page) show up as cards. **Open design** shows one full size, and **Back to the board** returns.
- Star the notes you want to keep, undo and redo with `Cmd+Z` and `Cmd+Shift+Z`, copy and paste with `Cmd+C` and `Cmd+V`, and select several things by dragging on empty space.

## Ask the AI

The bar at the bottom of the board talks to the board's own chat. Ask for anything. The AI puts notes on the board in titled groups and tells you in a line what it did. You can move, edit or delete what it adds.

- If you select things first, the AI works on those.
- The optional shortcuts are **Add ideas**, **Sort it out**, **Poke holes** and **Make a plan**. **Make a plan** puts the chat in plan mode, and **Build it** then leaves plan mode and tells the agent to start.
- The AI can reword notes, connect them and add groups. It only removes plain notes you did not star. It never removes what you starred, drew, dropped in or made as a group, picture, link, file or design.

Click **Chat** to open the full chat beside the board. It is an ordinary chat with the project's files and context, any model and the usual permissions. When a chat does not exist yet, the bar lets you choose the model first.

## Tips

**Ways to use this board** is a short list of things to try. Each ticks itself the first time you do it. It never blocks anything, and you can hide it with the tips button in the header.

## Boards

A project has one **Project board**, and each of its chats can have its own board. Use the title in the header to switch, make a **New board**, or jump to a board of another project. **Board options** renames the board, copies it as text or clears it. Clearing keeps the chat and its messages.

Boards are saved in the project folder under `.omnitrix/brainstorm/`, which is kept out of git. Pictures are in `.omnitrix/brainstorm/assets/`. Design boards hold links, not the designs themselves.

## What the agent knows

A board's chat is connected to it. Opening Brainstorm beside any other chat connects that chat too. While connected, each message tells the model what is on the board, so "group these" refers to something. The composer shows **Brainstorm: this chat** or **Brainstorm: project board**; remove it to disconnect. Agents can read the board, including pictures, add notes and connect them.

## Set up MagicPath (for design boards)

1. Open **Settings → Omnitrix → Connections → Brainstorm (MagicPath)**.
2. Click **Sign in to MagicPath** and approve access in your browser.

Embedded design boards show in the desktop app. In the browser version, they open in a browser tab. The phone app does not have Brainstorm.

## Design boards

- Every project canvas starts with a dedicated **MagicPath** board with zero extra tab-bar clutter.
- Click `+` in the design view header to add extra boards to the canvas on screen:
  - **MagicPath** — AI visual ideation boards with live MagicPath MCP sync.
  - **Local Canvas** — localhost boards (Unity, Aseprite, Vite, Storybook, custom tools); type a bare port like `5173` or `localhost:4173/board` in the address bar.
  - **Web Boards** — **Excalidraw**, **FigJam**, **tldraw**, or any `https://` canvas URL.
- Double-click any board tab title to rename it. Up to 3 live native webviews stay mounted across projects/boards (older boards reload seamlessly from their saved URL when revisited).

## Working with Artifacts, Clips & Chat

- **Artifacts & Clips Tray:** Click the layers button in the design view header to browse workspace artifacts and Watch Clips without leaving the canvas.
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
- Each project and chat canvas remembers its board tabs and last-visited URLs.
