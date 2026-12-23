# Brainstorm

Brainstorm is a pop-up board in Omnitrix where a whole idea lives. **Notes** holds what you are making and why. **Design** is MagicPath, shown full size inside the board, where you and the AI decide how it looks and moves. **Build it** turns both into code in your project. None of this has to happen in order.

## Open it

Click the **Brainstorm** button at the top right of a chat. You can also:

- choose **Brainstorm** on a project in the sidebar, or in the right panel's `+` menu,
- use the Command Palette (**Toggle Brainstorm**), the Omnitrix Watch (**Tools → Brainstorm**), or `Cmd+Alt+M` (`Ctrl+Alt+M` on Windows and Linux),
- click **Send to Brainstorm** on an artifact, or **Brainstorm** on a Watch Clip.

Press `Esc` or the close button to put it away. Brainstorm can be turned off under **Settings → Omnitrix**.

## The first time

The board opens with a short guide beside it: what the three parts are for, how to connect MagicPath, a few first designs to try, and how **Build it** works. Its steps tick themselves and lock nothing. Close it whenever you like; the **?** at the top brings it back.

## Connect MagicPath

MagicPath needs two sign-ins:

1. **You, on the page.** Sign in inside the board on the Design side and open a project. A free account works. **Import login** under **Settings → Omnitrix → Connections** can copy a sign-in from a browser profile you already use.
2. **Your AI.** Click **Sign in so the AI can draw** at the top of the board, or **Connect** in the guide. It signs in with OAuth in your browser. No API key is created.

The header then shows **AI can draw**, and **AI is drawing** while an agent is working. Without it the AI still works, but cannot read or draw on MagicPath. Some MagicPath plans limit how much an outside AI can do each week.

Agents from **Antigravity**, **Codex**, **Claude Code**, **OpenCode**, **Cursor**, **Grok** and other ACP providers get the MagicPath tools per chat, without changes to your local CLI config. Choose which accounts receive them under **Settings → Omnitrix → Connections**, where **Disconnect** removes access from all of them.

## Design

The desktop app shows MagicPath right in the board, with back, forward, reload, the page address, **Snapshot** and **Files**. The browser version cannot embed it, so it opens MagicPath in a browser tab.

- **Tabs.** The **⋯** menu at the top adds another MagicPath board and opens the page in your browser. Double-click a tab to rename it.
- **Other pages.** You can type any web address, or a port such as `5173` for something running on your computer. The AI cannot see those pages, so the drawing shortcuts are replaced by a note saying so. **Snapshot** them onto Notes instead.
- **Snapshot** saves a picture to the project's artifacts (`artifacts/brainstorm/<project or chat>/`), adds it to Notes, or attaches it to the chat.
- **Files** lists the project's artifacts and your Watch Clips. **Drop on page** pastes a picture into MagicPath, **To notes** puts it on Notes, and **Ask about it** or **To chat** adds it to the chat's message box without sending. It opens on the chat's own files; **Whole project** shows everything. Your clipboard is never synced.

## Notes

Notes is a free-form board for the thinking: notes, headings, groups, arrows, drawing, pictures, links and files. Your AI reads it when you ask it something, and **Build it** works from it.

- Double-click for a note. Paste or drop pictures and links.
- With a note selected, `Enter` edits it and `Tab` adds a connected note beside it. `Tab` also works while typing, so you can grow a chain of ideas without the mouse.
- Drag a dot onto another thing to connect them, or let go on empty board to make a new note there.
- Keys: `V` select, `H` hand, `N` note, `T` heading, `G` group, `P` pen, `Cmd+Z` undo.
- The AI adds notes in titled groups you can move, edit or delete. It never removes what you starred, drew or dropped in.
- A MagicPath board you have opened a project on also appears as a card. **Open design** goes to it.

## Ask the AI

The bar at the bottom talks to the board's chat. Type anything, or use a shortcut: **Draw screens**, **3 directions**, **Map the flow** and **Make a plan** on Design; **Add ideas**, **Sort it out**, **Poke holes** and **Make a plan** on Notes. **Make a plan** puts the chat in plan mode, so nothing is built yet. What you have typed goes along with a shortcut.

**Chat** opens the full chat beside the board, with the project's files, any model and the usual permissions.

## Build it, and hand-offs

**Build it** hands your design to the chat's agent and has it built. It first says what it will work from and asks you to confirm. It takes the selected MagicPath screens (all of them if none are selected) into one folder, `design-handoff/<board>/`, then builds from it:

- `context.md`: your notes and their connections, the project's notes, and the board links. Omnitrix writes this itself.
- `code/` and `assets/`: the screens' real source, including animation code, and every image, SVG, font and animation file they use.
- `pictures/`: the pictures from your notes.
- `HANDOFF.md`: what you are building, the decisions and why, the storyboard screen by screen, each animation's trigger and timing, how it fits the project, what to do in order, and open questions.

The agent is told to start from that code, not to imitate the design, and to stop and say so if it cannot read something. Anything you typed goes along, so "just the mascot animation" narrows it. It needs the AI's MagicPath sign-in. MagicPath code is React and TypeScript, so in other projects it is a reference.

**Hand off** writes the same folder without building, so you can read it first. **Build in a new chat** then opens a chat with the message filled in, so you can pick a different model before sending.

## Project and chats

A project has a **Project board**, and each chat can have its own. The header reads `project › board`, and the board's name opens a menu to switch.

- A chat without a MagicPath board of its own shows the project's and offers **Start a board for this chat**.
- **Drag** things on Notes onto the drop targets to copy or move them to the project or to your last chat. **Send to** does the same for any board, and on Design it adds or moves the MagicPath board on screen. The message after a move has **Undo**. A MagicPath board is the same live design wherever it is added.
- A link mark on **Chat** means the chat's agent is told about the board. The **⋯** menu has a switch for it, and **Ask the project chat about this project**.

Boards are saved in the project folder under `.omnitrix/brainstorm/`, which is kept out of git. Pictures on Notes are in `.omnitrix/brainstorm/assets/`.

## Sessions and privacy

The embedded page uses its own browser profile, apart from your other browsing, Browser Preview and the `preview_*` automation tools. That includes any other address you type into a MagicPath tab. Sign out from **Settings → Omnitrix → Connections**. The phone app does not have Brainstorm.
