# Brainstorm: one MagicPath project, connected canvases, automatic hand-off, exact builds

> **Superseded 2026-12-23** by [brainstorm-final-plan.md](brainstorm-final-plan.md) for what comes next.

Written 2026-12-22, updated 2026-12-23. Status: **step 1 is built, step 0 is partly done, the rest is proposed.** What exists today is in [brainstorm-magicpath-board.md](brainstorm-magicpath-board.md).

## 1. What you asked for

- Each project is connected to one MagicPath project.
- A chat can have its own board, inside that project like a Figma page. It can also start on its own and be connected to a project later.
- You can say whether a chat's canvas connects to the project canvas and how, and comment on it.
- All of it happens in MagicPath and connects directly.
- The hand-off is automatic, learning from how Stitch does it.
- The builder builds what was handed off, exactly.

"Project to project" is read as *T3 project to MagicPath project*. Sharing designs between two T3 projects is not in this plan.

## 2. What exists today

- A board is a link to a MagicPath page, by default the marketing page. Nothing ties it to a MagicPath project.
- **Build it** and **Hand off** ask the chat's agent to copy the code and assets into `design-handoff/<board>/`. Omnitrix only writes `context.md`.
- "Exactly" rests on an instruction to the model. Nothing checks it.
- Never tried with a signed-in MagicPath account.

## 3. One MagicPath project: the project canvas and chat canvases

**Connect** once per project: create a MagicPath project or pick one. The id is saved with the project's boards. The Design view opens `magicpath.ai/files/<id>`.

MagicPath has no pages, so each canvas is a titled frame:

| Canvas | What goes in it |
|---|---|
| Project canvas | The look, rules and screens every chat shares |
| Chat canvas, one per chat | That chat's screens and your comments on them |

### How a chat canvas connects

Each chat frame holds a short card:

```
Connects to project: yes
How: adds the sign-in screens before Home
```

- **Two states:** connected, with a line saying how, or not connected. A new chat canvas starts not connected.
- **Change it** by editing the card in MagicPath (free), from the chat's header in Brainstorm, or by telling the AI.
- **Comment** with a sticky note inside the chat's frame. The AI reads it as belonging to that canvas.
- **Arrows:** Brainstorm draws a labelled arrow from each connected frame to the project canvas. The card is the record and the arrow is only a picture of it, because MagicPath's tools cannot attach an arrow to a frame.
- **What it changes:** a connected chat's hand-off includes the project canvas. A chat that is not connected hands off only its own frame.
- **Project view** lists every chat canvas with its state and how.
- **Connecting later copies nothing:** the frame is already in the project's MagicPath file.
- **Header** reads `project › chat`, followed by the state.

### Reviewing, and the brief (replaces the Notes board)

- **Review on the canvas.** Draw, circle and add sticky notes beside screens, then press **Review my marks**.
- **The brief** is a small panel beside Design: what you are making, who for, what to avoid, and files. It is saved in the project, any model can read it, it costs no MagicPath calls and the hand-off includes it.
- **The Notes board is removed.** Existing note text moves into the brief and saved board files stay on disk. Not done until you say go.

## 4. Hand-off

Stitch's skills keep a `DESIGN.md`, the code and a picture per screen, screen ids with a last-synced time and a ticked site map. Nothing in them runs by itself ([stitch-skills](https://github.com/google-labs-code/stitch-skills), not an officially supported Google product).

Ours is one press of **Build it**, kept in the main project folder under `.omnitrix/design/` (out of git; chats in worktrees are given its full path):

```
DESIGN.md            look and rules, shared by every canvas
SITE.md              canvases, screens, what leads where, build status
metadata.json        MagicPath project, screen and revision ids, file hashes, last sync
canvases/<chat>/
  HANDOFF.md         storyboard, decisions, steps, open questions
  context.md         the brief, the connection and your comments
  screens/<name>/    code/ (as MagicPath returns it), preview.png, assets/
```

- Syncs when you press **Build it** or ask to refresh, not after every turn: free accounts get 50 agent calls a week and every call counts.
- One canvas read shows each screen's current revision, so only changed screens are read again. A screen deleted in MagicPath is removed here.
- Syncing by itself after each change is a switch for paid plans. **Your call:** whether that is wanted.
- The model writes only what needs thought: `DESIGN.md` and `HANDOFF.md`, when Build it is pressed.
- Each screen shows **not built**, **built**, **differs** or **changed since built**.
- Replaces the **Hand off** button. **Build in a new chat** stays.
- Whole-project alternative: MagicPath can give every screen as one zip for a single call, using the project's clone key. A clone key is only created if you approve it. Downloading the zip by hand from the Code tab uses no calls.
- The pop-up can open and read the hand-off.

## 5. Building exactly what was handed off

Instructions are not enough, so the model does not get to retype the design, and Omnitrix checks the result.

1. **Freeze.** Build it pins the revision ids and file hashes it is building. Changes made meanwhile wait for the next build.
2. **Omnitrix places the files.** Design code and assets are copied into the project byte for byte before the agent starts. The agent wires them up: imports, routing, data, state.
3. **Changes are declared.** If a design file must change (an import path, real data instead of sample data), the agent lists it with the reason. Anything changed and not listed fails the check.
4. **Check files.** Every asset and design file is present, used, and either identical or declared.
5. **Check the look.** Each screen is run, captured at the design's size and compared with the MagicPath preview.
6. **Check the motion.** Durations, easings and keyframes in the running app are compared with the source, and frames are captured at set points of each animation.
7. **Fix or show.** A failure goes back to the agent, twice at most. Then you see design and build side by side with what differs, and accept or send it back. Only a pass or your acceptance marks a screen **built**.

Limits:

- Byte-for-byte reuse needs a React and TypeScript project with Tailwind (pasted Figma frames use inline styles). Elsewhere it is a rewrite, and only the look and motion checks apply.
- Animation is code. MagicPath shows no timeline, character rigging or animation file export, so a character is drawn shapes or 3D built in code.
- A picture comparison needs the app to run and needs the same sample data.
- These checks find differences. They cannot prove two animations feel identical, so your eye is the last check.

## 6. Every problem raised, and where it is fixed

| Problem | Fix | Step |
|---|---|---|
| Build it works on an empty board | Greyed out when there is nothing to build; says what it will build first | 1 |
| Design view opens on the marketing page | Opens the connected project | 2 |
| "Start a board for this chat" starts no new design | It makes a chat frame | 3 |
| Too many ways to ask (buttons, lightning menu, two message boxes) | Remove the lightning menu; hide the bottom box while Chat is open | 1 |
| Unlabelled snapshot icons; `+` adds other canvases to MagicPath | One labelled menu for snapshots and other boards | 1 |
| "What I selected" may not reach the agent | Prove it in step 0; otherwise name the screen or use the page | 0 |
| Hand-offs go stale, old files linger, folder shows in git | Synced on every Build it, deletions removed, out of git | 4 |
| Move and Add only move a link | Replaced by connected or not connected, which copies nothing | 3 |
| Board and Notes are separate places | Notes is removed; the brief sits beside Design | 3 |
| No way to say whether or how a chat connects to the project | The connection card | 3 |
| Canvases can drift into different styles | One `DESIGN.md` | 4 |
| A hand-off cannot be read from the pop-up | Reader in the pop-up | 6 |
| A worktree chat writes its own hand-off copy | One folder in the main project | 4 |
| Nothing shows what has been built | Status per screen | 5 |
| Nothing checks the build matches | Section 5 | 5 |
| Code changes never reach the design | Later | 7 |

## 7. Order of work

| Step | Work | Done when |
|---|---|---|
| 0 | **Partly done 2026-12-23** (frames, notes and arrows: section 8). Still to list: selection, source, assets, preview pictures, revisions | The answers are written here and steps 2 to 5 are adjusted |
| 1 | **Done 2026-12-22.** Tidy the pop-up: one message box, Snapshot / Files / More, Board renamed Design, Build it greyed out when empty and asks first | Checked in the desktop dev app, except the greyed-out state (unit test) |
| 2 | Connect a project to MagicPath | The Design view opens that project after a restart |
| 3 | Project and chat frames, connection cards, the brief in place of Notes | Two chats draw in two frames; a connected one hands off with the project canvas and the other without it |
| 4 | Sync on Build it, and the folder | Build it re-reads only the screens that changed |
| 5 | Exact build and checks | An animated character is built, passes, and a deliberately changed asset or timing fails |
| 6 | Read the hand-off in the pop-up | Every canvas's hand-off opens there |
| 7 | Code back to design | Planned separately |

## 8. What is known and what is open

Tried 2026-12-23 in a new private MagicPath project, through the agent connection:

- Named frames can be created.
- A sticky note placed in a frame is read back as that frame's content.
- An arrow can carry a label and is read back with its start and end points. Nothing says which frames it joins, so that has to be worked out from the points.

Still open:

- Whether an arrow stays behind when you drag a frame. Expected, not tried.
- Whether the Design view can jump to one chat's frame.
- Whether designs stay inside a frame after they are rebuilt. MagicPath's tool text says they do.
- Whether the AI can tell what a freehand circle surrounds.
- Whether the connection Omnitrix already has can do what MagicPath's command-line tool documents (`selection`, `active-project`, `inspect`, `list-components`, `image list`). If not, the command-line tool is a second route with its own sign-in.
- Whether Omnitrix can call those tools itself. If it cannot, syncing needs a model turn.
- Whether preview pictures are large enough to compare. If not, capture from the Design view.

## 9. Taken from the handbook

Source: [MagicPath handbook](https://claude.ai/artifact/Jz2CVgXYvske3tQcynCDx8), from their videos and documents. Nothing here was tried unless section 8 says so.

### Build with the steps above

| Addition | Why |
|---|---|
| **Show my current screens**, offered when a project with an app is connected | Their demo puts a screen from a codebase on the canvas, redesigns it and puts it back. The copy is rebuilt, so compare it first |
| Built into the buttons: name every screen and state (loading, empty, error, mobile), the device size, "don't change anything else" when editing, and "this drawing is a sketch" | Their own prompting advice |
| The guide says what is free: hand edits cost nothing, and MagicPath's own chat uses its daily credits (20, up to 120 a month) instead of your agent calls | Stretches the free plan |
| Start a MagicPath theme from the project's `DESIGN.md`, once, in MagicPath | Keeps screens consistent. Agent tools cannot create themes as far as their list shows |
| Show calls left after a hand-off | The limit is the main constraint |
| Put screen links in the chat after drawing | Their own plugin does this |

### Nice later

- **Start from** a screenshot, web address, Figma frame, PDF or sketch.
- **Get feedback:** a share link for one screen. People can view it at three sizes, comment and copy it.
- **Compare:** open the screen's preview link beside the running app, for section 5.
- Send the project's written rules into MagicPath as a skill.
- A library for parts shared between projects.
- Tips on going back to an older version, and on mixing several designs.

### Keep in mind

- **No undo** for canvas changes an agent makes. Brainstorm keeps the old text before it edits a card and never deletes.
- Agents cannot rename, delete or duplicate a design or project, or generate images.
- At most 10 uploads can be open in a project, and they expire after an hour.
- Web capture needs a Chrome extension, so expect it not to work inside the board. Figma paste there is untried.
- A shared project can be listed in MagicPath's community gallery. Any share button must leave that off.
- Never put an API key in a prompt.
- Unsettled: free calls are 50 a week on the pricing page and 125 in the FAQ, and today's model list is unknown.
