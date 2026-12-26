# Brainstorm

Brainstorm is a pop-up board in Omnitrix for taking an idea from a few lines to built code. **MagicPath** fills the board: you and your AI decide there how it looks and moves. The **brief** beside it says what you are making and why. **Build it** turns both into code in your project. None of this has to happen in order.

## Open it

Click the **Brainstorm** button at the top right of a chat. You can also:

- choose **Brainstorm** on a project in the sidebar, or in the right panel's `+` menu,
- use the Command Palette (**Toggle Brainstorm**), the Omnitrix Watch (**Tools → Brainstorm**), or `Cmd+Alt+M` (`Ctrl+Alt+M` on Windows and Linux),
- click **Send to Brainstorm** on an artifact, or **Brainstorm** on a Watch Clip.

Press `Esc` or the close button to put it away. Brainstorm can be turned off under **Settings → Omnitrix**.

## The first time

The board opens with a short guide beside it: how to connect MagicPath, a few first designs to try, and how **Build it** works. Its steps tick themselves and lock nothing. Close it whenever you like; the **?** at the top brings it back.

## Connect MagicPath

MagicPath needs two sign-ins:

1. **You, on the page.** Sign in inside the board. A free account works. **Import login** under **Settings → Omnitrix → Connections** can copy a sign-in from a browser profile you already use.
2. **Your AI.** Click **Sign in so the AI can draw** at the top of the board, or **Connect** in the guide. It signs in with OAuth in your browser. No API key is created.

Use the same MagicPath account for both. The header then shows **AI can draw**, and **AI is drawing** while an agent is working. Without it the AI still works, but cannot read or draw on MagicPath.

Agents from **Antigravity**, **Codex**, **Claude Code**, **OpenCode**, **Cursor**, **Grok** and other ACP providers get the MagicPath tools per chat, without changes to your local CLI config. Choose which accounts receive them under **Settings → Omnitrix → Connections**, where **Disconnect** removes access from all of them.

## Connect your project

Each project connects to one MagicPath project, so every chat finds the app's designs in the same place. Click **Connect project** at the top of the board, then use the project you have open on the page, make a new one, or paste a project link. Omnitrix remembers it.

- **Put my app's look on the canvas** asks your AI to read the app's colours and fonts and draw one style screen there, so later designs match.
- **Your plan** shows whether MagicPath limits what an outside AI can do each week, and how many calls are left as of the last check. **Check again** asks MagicPath.
- **Disconnect this project** removes nothing on MagicPath.

On a free plan, connecting uses two MagicPath calls, and checking the plan uses one. Omnitrix never checks on its own.

## The brief

Click **Brief** to say what you are making, who it is for, what it must have and avoid, and what is still open. Fill in as much or as little as you like. It saves as you type and costs nothing.

- **Draft it from the chat** asks your AI to fill it in from the conversation, keeping what you wrote.
- **Files** lists pictures and documents that go with it: add them from **Files**, from your Watch Clips, or with **Snapshot**.
- Each chat has its own brief, and the project has one too. A chat's brief shows the project's underneath.

The chat's agent is told what the briefs say, and can write to them when you ask it to note something down. Projects that used the earlier Notes board find what was on it in the brief. The old files are left where they were.

## On the board

The desktop app shows MagicPath right in the board, with back, forward, reload, the page address, **Snapshot** and **Files**. The browser version cannot embed it, so it opens MagicPath in a browser tab.

- **Tabs.** The **⋯** menu at the top adds another MagicPath board and opens the page in your browser. Double-click a tab to rename it.
- **Other pages.** You can type any web address, or a port such as `5173` for something running on your computer. The AI cannot see those pages, so the drawing shortcuts are replaced by a note saying so. **Snapshot** them into the brief instead.
- **Snapshot** saves a picture to the project's artifacts (`artifacts/brainstorm/<project or chat>/`), adds it to the brief, or attaches it to the chat.
- **Files** lists the project's artifacts and your Watch Clips. **Drop on page** pastes a picture into MagicPath, **To brief** lists it in the brief, and **Ask about it** or **To chat** adds it to the chat's message box without sending. It opens on the chat's own files; **Whole project** shows everything. Your clipboard is never synced.

## Ask the AI

The bar at the bottom talks to the board's chat. Type anything, or use a shortcut: **Draw screens**, **3 directions**, **Map the flow**, **Review marks** and **Make a plan**. **Make a plan** puts the chat in plan mode, so nothing is built yet. What you have typed goes along with a shortcut.

**Chat** opens the full chat beside the board, with the project's files, any model and the usual permissions.

## Mark up what you see

In the desktop app, **Mark up** lets you draw on the page in front of you. Circle things, box an area or pick a part of the page, say what to change, then press **Attach**. The whole page goes into the chat's message box with your marks numbered, so your AI knows which is which. Press send when you are ready.

Marking up uses no MagicPath calls and changes nothing on MagicPath. `Esc` or **Stop marking** puts the tool away. The button appears once the board's chat has started.

**Review marks** is for drawings and sticky notes you made with MagicPath's own tools. It asks your AI to read them, say what it understood, and wait for your yes. It uses MagicPath calls.

## The map

**Map** shows how each chat's work connects to the project. Switch a connection on or off, write a line saying how it connects, and comment on it. **Ask my AI** sends a comment to that chat; **Done** puts it away, and only you can do that.

With the project connected, **Update MagicPath** draws the map on the canvas as frames, arrows and notes, and says first how many calls it takes. On a free plan it also updates when you build. A paid plan keeps it up to date by itself, with a switch to turn that off.

## Build it, and hand-offs

With the project connected, **Build it** opens a panel with the screens on MagicPath. The ones this chat made are ticked; tick the ones you want and press **Build**. Omnitrix then fetches those screens itself, saves their exact files and keeps the list, before your AI is asked anything. If one screen cannot be fetched, nothing is started. Listing uses one MagicPath call, and saving uses one per screen.

If the screens use colours or fonts your app does not have, you are asked each time: keep the design's on those screens only, change the whole app to them, or use the app's.

Your AI packs everything into one folder, `design-handoff/<board>/`, then builds from it:

- `context.md`: the brief, the project's brief, and the board links. Omnitrix writes this itself.
- `code/` and `assets/`: the screens' real source, including animation code, and every image, SVG, font and animation file they use.
- `files/`: the files listed in the brief.
- `HANDOFF.md`: what you are building, the decisions and why, the storyboard screen by screen, each animation's trigger and timing, how it fits the project, what to do in order, and open questions.

The agent is told to copy that code, not to imitate the design, and to stop and say so if it cannot read something. Anything you typed goes along, so "just the mascot animation" narrows it. MagicPath code is React and TypeScript, so in other projects it is a reference.

**The design check.** After the build, the bar above the prompt compares your app with the saved list. A file counts only if your app loads it. Changes a code formatter makes, such as quote marks, are passed and said. It also checks the colours, fonts and animations the screens use.

- **Design check passed**: everything on the list is there as designed.
- **Passed with changes by the AI**: the AI changed something and wrote down why. **Show** lists it, and **Undo the changes** puts it back.
- **Files differ**: something is changed, missing or copied but not used. **Ask AI to fix** sends the list to the chat.
- **Changed on MagicPath after it was saved**: press **Build it** again. It will not offer to put the old version back.

Without a saved list, for example when you ask for a build in your own words, it can only check what the AI opened, and says so. It compares files, not how the screen looks, so still try the result.

**Hand off** does the same without building, so you can read the folder first. **Build in a new chat** then opens a chat with the message filled in, so you can pick a different model before sending.

## Project and chats

A project has a **Project board**, and each chat can have its own. The header reads `project › board`, and the board's name opens a menu to switch or to start a new chat.

- A chat without a MagicPath board of its own shows the project's. Until the project is connected, it also offers **Start a board for this chat**.
- A link mark on **Chat** means the chat's agent is told about the board. The **⋯** menu has a switch for it, and **Ask the project chat about this project**.

Brainstorm saves its links and briefs in the project folder under `.omnitrix/brainstorm/`, which is kept out of git.

## Sessions and privacy

The embedded page uses its own browser profile, apart from your other browsing, Browser Preview and the `preview_*` automation tools. That includes any other address you type into a MagicPath tab. Sign out from **Settings → Omnitrix → Connections**. The phone app does not have Brainstorm.
