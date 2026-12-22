# Brainstorm

Brainstorm is a pop-up in Omnitrix where a whole idea lives. **Design** is MagicPath, shown full size inside the pop-up, so you and the AI design on the same canvas. **Notes** is a free-form notes board beside it. The chat, the project's files and the Artifacts tray are all in the same pop-up. Nothing sends you to another page, and nothing has to be done in a set order.

## Open it

Click **Brainstorm** at the bottom of the sidebar. It opens the project you used most recently. You can also:

- choose **Brainstorm** on a project in the sidebar,
- use the Command Palette (**Toggle Brainstorm**), the Omnitrix Watch (**Tools → Brainstorm**), or `Cmd+Alt+M` (`Ctrl+Alt+M` on Windows and Linux) to open the board for the chat you are in,
- choose **Brainstorm** in a chat's toolbar or the right panel's `+` menu.

Press `Esc` or the close button to put it away. Brainstorm can be turned off under **Settings → Omnitrix**.

## Design: MagicPath

The desktop app shows MagicPath right in the pop-up, with its own bar: back, forward, address, board tabs, **Snapshot**, **Files** (the Artifacts and Clips tray) and **More** (other kinds of board, open in your browser, settings). The browser version cannot embed it, so it opens MagicPath in a browser tab and offers Notes instead.

MagicPath needs two sign-ins, and the pop-up shows both where you need them:

1. **You in the board.** Sign in inside the embedded page. **Import login** under Connections can copy an existing browser sign-in.
2. **The AI on the board.** Use **Sign in so the AI can draw** in the header. It uses OAuth in your browser. No API key is created.

The header shows **AI can draw** once connected, and **AI is drawing** while an agent is working on the board.

The AI keeps working without MagicPath. It just cannot draw there, and says so.

## Ask the AI

Anything you have typed is sent along when you press a quick action.

The bar at the bottom talks to the board's chat. Type anything, or use a shortcut: **Draw screens**, **3 directions**, **Map the flow**, **Make a plan** on Design; **Add ideas**, **Sort it out**, **Poke holes** and **Make a plan** on Notes. **Make a plan** puts the chat in plan mode, so nothing is built yet. While the chat is open beside the board, you type there and the bar keeps only its buttons.

## Build it, and hand-offs

**Build it**, in the bar at the bottom of Design or Notes, hands your design to the chat's agent and has it built. It first says what it will work from and asks you to confirm; it is greyed out while there is nothing designed, written or discussed. It takes the selected MagicPath screens (all of them if none are) into one folder, `design-handoff/<board>/`, then builds from it:

- `context.md`: your notes and their connections, the project's notes, and the MagicPath board links. Omnitrix writes this itself.
- `code/` and `assets/`: the screens' real source, including animation code, and every image, SVG, font and animation file they use.
- `pictures/`: the pictures from your notes.
- `HANDOFF.md`: what you are building, the decisions and why, the storyboard screen by screen, each animation's trigger and timing, how it fits the project, what to do in order, and open questions.

The agent is told to start from that code, not to imitate the design, and to stop and say so if it cannot read something. Anything you typed goes along, so "just the mascot animation" narrows it. It needs the AI's MagicPath sign-in. MagicPath code is React and TypeScript, so in other projects it is a reference.

**Hand off** writes the same folder without building, so you can read it first. When it is ready, **Build in a new chat** opens a chat with the message filled in, so you can pick a different model before sending.

## Chat beside the board

Click **Chat** to open the full chat beside the board. It is an ordinary chat with the project's files and context, any model and the usual permissions. When the chat does not exist yet, the bar lets you choose the model for the first message.

## Notes

Notes is a free-form board for what MagicPath does not hold: notes, text, groups, arrows, drawing, pictures, links and files. Double-click to add a note, paste or drop pictures and links, drag a dot from one thing onto another to connect them. Keys: `V` select, `H` hand, `N` note, `T` text, `G` group, `P` pen, `Cmd+Z` undo. The AI adds notes in titled groups you can move, edit or delete. It never removes what you starred, drew or dropped in. Design boards also show up here as cards; **Open design** goes to Design.

## Tips

**Tips** in the header is a short list of things to try. Each ticks itself the first time you do it, anywhere. It never blocks anything. Hide it from the **⋯** menu.

## Project, chats and artifacts

A project has a **Project board**, and each chat can have its own. The header reads `project › board`, so you always see where you are. The board's title opens a menu to switch (Project, Chats, New board, Other projects).

**Moving things between boards**

- **Drag** notes, pictures, files or the MagicPath card on **Notes**. Two drop targets appear: copy, or move, to the project (from a chat) or to the chat you were last on (from the project).
- **Send to**, in the header and in the selection toolbar, does the same for any board. On **Design** it adds or moves the MagicPath board on screen. The project always keeps its last MagicPath board.
- After a move, the message has **Undo**. A MagicPath board is the same live design wherever it is added.
- A link mark on the **Chat** button means the chat's agent hears about the board. In a chat's board, **⋯** has a switch for it and *Ask the project chat about this project*.
- **Snapshot → Add to the notes** puts a picture of MagicPath on the Notes board.

**Chats and files**

- Opened from a chat, Brainstorm connects that chat. A chat without a MagicPath board of its own shows the project's and offers **Start a board for this chat**.
- Every message you send carries a short note of what is on the boards and which one is on screen, so "tighten this screen" refers to something. The composer shows **Brainstorm: this chat** or **Brainstorm: project board**; remove it to disconnect.
- **From the project in:** **Files** on Design has **Drop on Canvas** (pastes an image into MagicPath), **To notes** and **Ideate** (puts an `@path` and a starter in the connected chat's draft, never sent for you). Watch Clips work the same way. **Send to Brainstorm** in Artifacts and Clips opens the pop-up and runs the action.
- **Out to the project:** **Snapshot → Save to the project's artifacts** saves a picture of the board to `artifacts/brainstorm/<project or chat>/` in the project. **Snapshot → Attach to the chat** puts it in the connected chat's message box.
- **This chat's files:** the tray opens on **This chat** (on the project board, **This board**): the documents, pictures and other artifacts that chat made or changed, plus the board's snapshots. **Whole project** shows everything. This comes from the chat's turn history, so two chats working in the same folder at the same time can each pick up the other's files. Source code is not listed.

Boards are saved in the project folder under `.omnitrix/brainstorm/`, which is kept out of git. Pictures on Notes are in `.omnitrix/brainstorm/assets/`.

## Set up MagicPath (for design boards)

1. Open **Settings → Omnitrix → Connections → Brainstorm (MagicPath)**.
2. Click **Sign in to MagicPath** and approve access in your browser.

Embedded design boards show in the desktop app. In the browser version, they open in a browser tab. The phone app does not have Brainstorm.

## Design boards

- Every project canvas starts with a dedicated **MagicPath** board with zero extra tab-bar clutter.
- Choose **More** in the MagicPath bar to add extra boards (`+` in the tab row once there is more than one):
  - **MagicPath** — AI visual ideation boards with live MagicPath MCP sync.
  - **Local Canvas** — localhost boards (Unity, Aseprite, Vite, Storybook, custom tools); type a bare port like `5173` or `localhost:4173/board` in the address bar.
  - **Web Boards** — **Excalidraw**, **FigJam**, **tldraw**, or any `https://` canvas URL.
- Double-click any board tab title to rename it. Up to 3 live native webviews stay mounted across projects/boards (older boards reload seamlessly from their saved URL when revisited).

## Working with Artifacts, Clips & Chat

- **Artifacts & Clips Tray:** Choose **Files** in the board bar to browse workspace artifacts and Watch Clips without leaving the canvas.
  - **Drop on Canvas:** Paste an image artifact or image clip directly onto the active board (your system clipboard is saved and restored automatically). On macOS/Windows local workspaces, you can also drag image artifacts straight from the tray onto the canvas.
  - **Ideate:** Insert an `@<path>` reference and starter prompt into your active chat draft (never auto-submitted).
  - **Clips privacy:** Clips are strictly explicit per-item drops — Omnitrix never auto-syncs your clipboard to MagicPath.
- **Snapshot to Artifacts:** Capture the current Brainstorm viewport into `<project>/artifacts/brainstorm/<project or chat>/<slug>-<timestamp>.png` and jump straight to Artifacts Explorer.
- **Snap to Chat:** Attach the current Brainstorm viewport screenshot straight to your active chat draft.
- **Quick Prompts (`⚡`, in a chat's right panel):** Insert starter prompts for implementing the selected frame, turning a sketch into UI screens, exploring 3 visual directions, or mapping workspace artifacts into a user flow.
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
