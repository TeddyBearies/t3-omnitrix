# Brainstorm: the final plan

Written 2026-12-23, last updated 2026-12-24. This replaces the four earlier Brainstorm plans. Nothing here is built unless it says **built**.

**Decided:** the Notes board is removed. Syncing follows your MagicPath plan. Chats can share a canvas, new canvases start connected, and a shared screen is edited in place. Tests on MagicPath run only when you say; local tests run freely. **Step 1 and parts of steps 2 to 4 are built and waiting for you to try them. Nothing has run against real MagicPath yet** (see section 11).
Pictures of the screens: [brainstorm-mockups.html](brainstorm-mockups.html).

## 1. The idea in one paragraph

Brainstorm is where you see a thing before it gets built. **MagicPath is the canvas.** Your T3 project is one MagicPath project. Shared design lives on the **project canvas**, each piece of work has its own **canvas** that one or more chats share, and you can always see whether the two connect and how. You draw, circle and comment; your AI reads it back and changes the designs; **Build it** turns exactly those designs into code.

## 2. Promises

Every screen and feature has to keep these.

1. **You always know where you are.** Project, canvas and connection are in the header.
2. **Nothing surprising.** The AI says what it understood before it acts. Nothing is deleted. Anything that costs MagicPath calls says so.
3. **Free where it can be free.** Looking, writing the brief, hand edits and reading what is already saved cost nothing. On a free plan, Omnitrix never spends a call without your click.
4. **Steps, not a workflow.** Anything can be done at any time, in any order.
5. **What you designed is what gets built.** Files are copied, not retyped.
6. **We do not rebuild MagicPath.** If its canvas already does it, we use it.

## 3. What we know now

| Fact | How we know | What it means here |
|---|---|---|
| Frames, sticky notes in frames and labelled arrows can be made and read back | Tried 2026-12-23 | Canvases, comments and connections work |
| Arrows have start and end points but no attachment to a frame | Tried; tool definitions | A card in the frame is the record; the arrow is a picture of it |
| MagicPath has no pages | Handbook, tools | One frame per canvas |
| MagicPath keeps every version of a design and lets you go back | Handbook | A change to a shared screen can be undone there |
| One canvas read lists every design with the revision it shows | Tool definition | Finding what changed costs one call |
| Omnitrix already signs in to MagicPath and lists its tools itself | Our server code | It can read and write the canvas with **no AI turn**, so sync is exact and uses no model tokens. Calling a tool this way is not yet tried |
| Free accounts get 50 outside-AI calls a week (the FAQ says 125); $10 a month removes the limit | Handbook | Sync on Build, count calls, never poll |
| MagicPath's own chat uses design credits, not those calls; hand edits use neither | Handbook | Free routes are part of the design |
| Designs are live React apps; animation is code | Handbook | Check behaviour in the canvas; no rigging or video export |
| **The AI cannot choose where a new design lands.** Starting a design takes a name and size, not a position or frame | Tool definition | Omnitrix keeps track of which canvas a design belongs to, and moves it there |
| Design code is React, TypeScript and Tailwind 4, with its images hosted online | Tool definition | Omnitrix downloads the images; older projects get a rewrite |
| Chats with no project all share one T3 project (29 of yours today) | Your T3 data | They share one MagicPath project, **Sketches** (4.2) |
| The page sign-in and the AI sign-in are separate, so they can be different accounts | How it is built | Checked when you connect |
| The AI cannot undo, rename or delete designs, or generate images there | Handbook, tools | We never delete, and keep old text before editing |
| Nothing of ours can float over the embedded page | Our build | Every panel sits **beside** the canvas |

## 4. How it fits together

```
T3 project  ───────────────  one MagicPath project
                              ├─ frame "Project canvas"   look, rules, shared screens
chats "Design sign-in" ─────  ├─ frame "Sign-in"          card: connected, adds sign-in before Home
  and "Build sign-in"         │
chat "Weekly email" ────────  └─ frame "Weekly email"     card: connected, adds to the project

your project folder/.omnitrix/brainstorm/   what Omnitrix remembers (brief, connections, what was built)
```

| Thing | What it is | Who writes it |
|---|---|---|
| Project canvas | The frame every connected canvas builds on | You and your AI |
| Canvas | One frame for one piece of work, such as a feature | You and the chats on it |
| Connection | Connected with a line saying how, or not connected | You, from Omnitrix, MagicPath or chat |
| Comment | A short thread on a connecting line or on a canvas | You; your AI replies when asked |
| Mark | A drawing, circle, arrow or note on or beside a screen | You |
| Brief | What, who, must have, avoid, open questions, files. One for the project, one per canvas | You; the AI can draft it |

**Canvases and chats**

- A chat gets a canvas the first time it needs one: **Start a new one** or **Join one**.
- A new canvas is named from the chat's title. You can change it first, because the name is stored on MagicPath.
- Several chats can share a canvas. Its brief, comments, marks and screens are the same for all of them.
- A chat works on one canvas at a time and can switch from the header.
- **Build in a new chat** puts that chat on the same canvas.
- **A new canvas starts connected**, as "adds to the project". Change the line, or make it not connected, with one click. Connecting copies nothing.
- **A shared screen is one screen.** A chat that changes a screen on the project canvas changes it for everyone. Your AI says which canvases use it and then carries on. Omnitrix notes who changed it, and MagicPath keeps the earlier version.

### 4.1 Which canvas a design belongs to

The frame is how it looks on MagicPath. It is not the record, because a new design lands wherever MagicPath puts it. Omnitrix decides like this:

1. The canvas of the chat that made it. Omnitrix already passes each chat's MagicPath calls through, so it can note the design they created.
2. Otherwise, the frame it sits in.
3. Otherwise it appears under **Unsorted** in the map, and you assign it with one click.

Omnitrix then moves the design into its canvas's area: by itself on a paid plan, with **Tidy canvas** on a free one. Connecting an existing MagicPath project puts its designs under Unsorted until you sort them.

After you accept a build, Omnitrix asks: **Move the new screens to the project canvas?** Nothing moves unless you say so. Screens already there were changed in place. If a moved screen has the same name as one there, the older one is set aside in an "Older versions" area, never deleted. If the build is on a separate branch that is not merged, the question says so and offers **Ask me after it's merged**.

### 4.2 Chats with no project

They all share one MagicPath project called **Sketches**: a canvas per chat, joining works the same way, no project canvas and nothing to connect. Moving a canvas itself into a real project would mean copying each design, which costs calls and loses its history, so it is not in the first version.

**Build it** on a sketch asks where the code goes: **one of your projects** (a new chat opens there with the hand-off) or **this chat's own folder** as a prototype. The sketch stays in Sketches, and its screens read "built into <project>".

## 5. The window

One pop-up, opened from the top-right button (**built**), `Cmd+Alt+M`, the command palette, the Watch, a project's menu, or "Send to Brainstorm".

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ⚡ habit-tracker › Sign-in ▾  ● Connected           [Design|Canvases]   38 left  Brief  Chat  ?  ⋯  ✕ │
├──────────────────────────────────────────────────────────┬───────────────────┤
│                                                          │  Side panel       │
│   MagicPath, full size                                   │  one at a time:   │
│                                                          │  Brief · Chat ·   │
│                                                          │  Review · Build · │
│                                                          │  Guide            │
├──────────────────────────────────────────────────────────┤                   │
│ [Draw screens][3 directions][Map the flow] [Review 3][Build it]  Ask…    ➤   │
└──────────────────────────────────────────────────────────┴───────────────────┘
```

- **Header.** The title switches between the project and its canvases. The state chip opens the connection editor. "38 left" appears only when a number is known.
- **Design** is MagicPath. **Canvases** is the map of how everything connects.
- **Side panel**, 360 px, resizable. In a narrow window it takes the whole area with a back arrow.
- **Prompt bar.** Shortcuts plus free text. **Review** shows the number of open marks. **Build it** is the one filled button.
- **⋯** Make a plan, Hand off without building, Show my current screens, Open in browser, Disconnect this project, Settings.

### 5.1 Canvases: the map

Where you manage the project, its canvases and their chats. It draws from what is saved, so it opens instantly and free.

```
 ┌ Project canvas ─────────────────────────────────────────┐
 │ habit-tracker · 3 screens · look and rules    [Open]    │
 └──┬──────────────────────────────────────────────────────┘
    │ adds sign-in before Home  (1 comment)
    ├── ● Sign-in              2 screens · 1 changed since built
    │      chats: Design sign-in, Build sign-in      [+ Add a chat]
    │      [Open chat ▾] [Review] [Build]
    │ reuses the card style
    ├── ● Weekly summary       1 screen · built ✓
    ╎
    └╌╌ ○ Just exploring       4 screens · not connected   [Connect…]

 Unsorted · 2 designs  “Card”, “Toast”                  [Put in a canvas…]
                                             Updated 2 h ago  [Refresh · 1 call]
```

- A solid line is connected, dashed is not. The words on the line are the "how".
- Click the line or chip to edit: **Connected / Not connected**, **How** (one line, with suggestions: adds, replaces, reuses, explores).
- Edits save here at once. If MagicPath does not have them yet, a dot says so and **Update MagicPath · 1 call** sends them.
- A canvas stays when its chats are deleted. Another chat can join it.

#### Comments

Click a line to talk about how two canvases connect, or a canvas to talk about it. The thread opens in the side panel.

```
 Sign-in → Project canvas · adds sign-in before Home

 You   Does this replace the old Home?
 AI    No, it goes before Home. Home is unchanged.

 Reply…                              [Ask my AI]  [Done]
```

- The map shows how many are open. **Done** folds a thread away and **Reopen** brings it back. Only you mark one done.
- **Ask my AI** sends the thread to the canvas's chat, and the answer appears under your comment.
- Open comments on a line are also told to the project chat, so both ends know.
- Writing, replying and Done are free. Omnitrix keeps the thread; MagicPath only gets a copy.
- **Update MagicPath** copies open comments into the canvas's frame as sticky notes and removes the copies of finished ones.
- A note you write on MagicPath inside a frame, away from its screens, joins that canvas's thread on **Refresh**. A note on or beside a screen is a mark (5.3).
- A comment cannot be pinned to a spot on a screen. For that, draw on MagicPath and press **Review**.

### 5.2 Brief

```
 Brief · Sign-in                                 [Draft from this chat]
 What we're making   Email and Google sign-in before Home
 Who it's for        Students on a phone
 Must have           One-tap Google · works offline after
 Avoid               Long forms
 Open questions      Do we need a guest mode?
 Files               login-sketch.png  ·  spec.md   [+ From project] [+ Clip]
 From the project ▸  (the project's brief, read-only here)
```

One per canvas, shared by its chats. Saves as you type. Costs nothing. Sent to your AI with each request and included in every hand-off. It replaces the Notes board.

### 5.3 Review my marks

Draw on MagicPath with its pen, circle things, add sticky notes. Then press **Review**.

```
 Review · 3 marks on 2 screens
 [picture of Home with boxes numbered 1 and 2 where you drew]
 1  Home, top          “make this smaller”     → Shrink the header          ✓ ✎
 2  Home, bottom right  circle, no note        → What should change here? [ ]
 3  Sign in            “tap goes to settings”  → Link “Settings” button     ✓ ✎
 [Make these changes]
```

1. Omnitrix reads the canvas and works out, by position, which screen each mark is on and where.
2. It draws numbered boxes onto a picture of that screen, so the AI sees exactly what you circled.
3. The AI says what it understood. You fix any line, then confirm.
4. It changes the designs. Your marks stay on the canvas exactly as they are; Omnitrix remembers they are answered.

Review lists only new marks. Handled ones sit under **Done**, and an old note you edit counts as new again. If something is selected on the canvas, only that is reviewed. **Mark as done** closes a mark you already dealt with, for example in MagicPath's own chat. Drawings on empty canvas count as a comment on that canvas.

**Built so far:** a **Mark up** button that draws on the board inside Omnitrix and puts the whole page, with numbered marks, in the chat's message box. It uses no MagicPath calls. Marks drawn with MagicPath's own tools are still handled by the **Review marks** request to your AI; the numbered pictures and Done list above are not built for those.

### 5.4 Build it

```
 Build it                          Progress                        Result
 ☑ Home (changed)                  ✓ Read 2 screens                Sign in
 ☑ Sign in (new)                   ✓ Saved code and assets         [design]  [built]
 ☐ Settings (built)                ● Wiring into your app          ✓ design files unchanged
 ☐ Tab bar (changed by Weekly)     ○ Checking files                 1 declared change ▸
 Brief ✓  Connection ✓             ○ Showing you the result        [Accept] [Send back]
 Build in (•) this chat ( ) new
 About 5 calls · 38 left
 [Build]  [Hand off only]
```

After **Accept**:

```
 Move Home and Sign in to the project canvas?        [Move]  [Keep here]
```

Each screen then reads **not built**, **built**, **differs** or **changed since built**.

**A shared screen someone else changed** (another canvas, or you by hand) is listed unticked, with who changed it. Unticked means your app keeps the last built version. Tick it to take the change. Building from the project canvas ticks every changed screen.

Omnitrix's record lives in the project's main folder, so chats working in a worktree see the same canvases. Built files go into the folder the building chat is working in.

### 5.5 Connect a project

```
 Connect habit-tracker to MagicPath
 (•) Use the project I have open below
 ( ) Create a new one called habit-tracker
 ( ) Paste a project link
 Canvas names are stored on MagicPath.
 [Connect · 2 calls]
```

Connecting also offers **Put my app's look on the canvas**: one button, and your AI reads the app's colours and fonts and draws a style screen on the project canvas, so new designs match it. It uses a few calls.

After connecting, Omnitrix looks the project up with the AI's sign-in. If it is not found, you see "Your AI is signed in to a different MagicPath account", with a button to sign in again.

### 5.6 Settings → Omnitrix → Connections

MagicPath card: both sign-ins with their state, **Test**, your plan, calls left, sync, which AI providers may draw, and the list of connected projects with **Disconnect**. Disconnecting removes nothing on MagicPath.

### 5.7 Your plan decides how syncing works

```
 Free plan                                 Paid plan
 Sync   ● When I build                     Sync   ● After every change (on)
        ○ After every change (paid)               ○ Only when I build
 12 of 50 calls left · back Monday          No call limit      [Check again]
```

| | Free | Paid |
|---|---|---|
| Default | When you build | After every change |
| Can change it | No | Yes, down to "only when I build" |
| "After every change" means | | After the AI draws, when you leave Design, and before a build. No timers |

Paid mode is built and tested against a fake server, and marked untested until a paid account exists.

**Finding the plan.** Omnitrix asks MagicPath for its usage report when you connect and when you press **Check again**, never on its own. A free account spends one call per check. If the answer is unclear, you are treated as free. If a paid plan ends, the first limit error switches automatic sync off and tells you. The report is for the account your AI is signed in with, not for one project.

## 6. Journeys

**First time.** Open Brainstorm → the guide (**built**, to be updated) → sign in on the page → **Let your AI draw** → connect the project → pick a starter or **Show my current screens** → watch it draw → circle something → **Review**.

**An app that already exists.** Connect → **Show my current screens** → the AI rebuilds them on the project canvas → compare with the real app → mark up → **Build it** puts the changes back.

**A new feature.** In a chat, open Brainstorm → **Start a canvas** → write two lines of brief → **Draw screens** → change the connection line to "adds sign-in before Home" → review rounds → **Build it** → accept → move the screens to the project canvas.

**Design in one chat, build in another.** Design in the first chat → open the second → **Join** the canvas → **Build it**. Or choose **new** under "Build in".

**Just exploring.** Start a canvas and make it **not connected**. Its hand-off carries only its own screens. Connect it later from the map if it earns a place.

**A UI flow.** **Map the flow** lays screens left to right with labelled arrows, including loading, empty, error and mobile. A clickable version is one design with several screens inside it.

**Out of calls.** A calm panel says when they come back and what still works: looking around, hand edits, MagicPath's own chat, the brief, downloading code by hand from MagicPath.

**No MagicPath account.** The brief and chat work. Design explains that it needs a free account, with one button to make it.

## 7. States and what they say

| When | What you see | Words | Button |
|---|---|---|---|
| Not signed in on the page | MagicPath's own sign-in | | |
| AI not allowed to draw | Strip above the canvas | "You can draw. Your AI can't yet." | Let your AI draw |
| Project not connected | Strip above the canvas | "Connect this project so its canvases stay together." | Connect |
| Chat has no canvas | Strip | "This chat is looking at the project canvas." | Start a canvas · Join one |
| Two chats drawing on one canvas | Strip | "Build sign-in is drawing here too." | Open that chat |
| A shared screen changed | Chip on the screen and the map | "Home was changed by Sign-in." | See it |
| Map is empty | Illustration of one card and a spark | "Only the project canvas so far. A chat can start one when it draws." | New canvas |
| AI drawing | Soft amber pulse on the chip | "Drawing…" | Stop |
| No marks | Review panel | "Nothing waiting on you. Circle something and come back." | |
| Nothing to build | Build it greyed out | "Draw a screen first." | |
| Under 10 calls | Count turns amber | "8 calls left until Monday." | Ways to save |
| MagicPath down or slow | Strip | "MagicPath isn't answering. Your brief and map still work." | Try again |
| Sync failed part way | Build panel | "Saved 1 of 2 screens. Nothing was changed in your app." | Try again |
| Browser build | Card instead of the canvas | "The canvas opens in a browser tab here." | Open MagicPath |

## 8. Look, feel and ease

- **Brainstorm character:** amber spark on the theme's own colours, the brain icon, original art only.
- **Moments worth a little light:** connecting a canvas draws its line into the project; the last open mark fades to "nothing waiting"; a passed build gives one soft pulse. All off with reduced motion.
- **Words:** short, warm, plain. "Your AI", not "agent". "Calls left", not "quota".
- **Keyboard:** `Esc` closes one layer at a time. `1` Design, `2` Canvases, `B` brief, `C` chat, `R` review. Keys typed inside the MagicPath page stay with MagicPath.
- **Access:** every control labelled and reachable by keyboard, state never shown by colour alone (solid or dashed line, ● or ○), progress announced to screen readers.

## 9. Under the hood

### 9.1 What Omnitrix saves

`.omnitrix/brainstorm/design.json`, out of git (page links stay in `project.json` beside it). Step 1 writes the MagicPath project, call count and briefs; canvases come in step 2:

```json
{
  "version": 2,
  "magicpath": { "projectId": "…", "connectedAt": "…" },
  "plan": { "paid": false, "checkedAt": "…" },
  "sync": "on-build",
  "canvases": [{
    "id": "…", "title": "Sign-in", "frameShapeId": "…",
    "brief": { "what": "", "who": "", "must": "", "avoid": "", "questions": "", "files": [] },
    "connection": { "connected": true, "how": "adds sign-in before Home",
                    "cardShapeId": "…", "arrowShapeId": "…", "lastWritten": "…" },
    "chats": ["…"],
    "screens": [{ "componentId": "…", "name": "Sign in", "revisionId": "…", "builtRevisionId": "…", "madeBy": "…", "changedBy": "…" }],
    "comments": [{ "id": "…", "on": "line", "done": false, "shapeId": "…",
                   "messages": [{ "by": "you", "text": "…", "at": "…" }] }],
    "answeredMarks": ["…"]
  }],
  "quota": { "left": 38, "resetsAt": "…", "readAt": "…" },
  "lastReadAt": "…"
}
```

### 9.2 Talking to MagicPath

A small client in the server, built on the sign-in and request code we already have, adding `tools/call`. One queue per account. It counts calls, stops at zero, never retries a write blindly and never polls.

| Action | Who does it | Calls (estimate) |
|---|---|---|
| Connect, including one plan check | Omnitrix | 2 |
| Start a canvas (frame, then card and arrow) | Omnitrix | 2 |
| Join a canvas | Omnitrix | 0 |
| Move built screens to the project canvas | Omnitrix | 1 per batch |
| Change a connection | Omnitrix | 1 to 2 |
| Write, reply to or finish a comment | Omnitrix | 0 |
| Copy comments to the canvas | Omnitrix | 1 to 2 |
| Refresh the map | Omnitrix | 1 |
| Sync for a build | Omnitrix | 1, plus 2 per changed screen |
| Check the plan | Omnitrix | 1 on free |
| Tidy a canvas | Omnitrix | 1 per batch of up to 50 |
| Review | Omnitrix, then the AI | 1, plus 1 per marked screen, plus its edits |
| Draw or change a design | The AI | several |

A busy week can pass 50. The guide says so plainly and points to the free routes.

### 9.3 Keeping Omnitrix and MagicPath in step

For each connection card, compare three things: what Omnitrix last wrote, what it has now, and what the canvas says.

| Canvas changed | Omnitrix changed | Result |
|---|---|---|
| no | yes | Write to the canvas |
| yes | no | Take the canvas version |
| yes | yes | Show both and ask |

A missing frame is reported, never silently remade. Comments are not merged this way: Omnitrix's thread is the record, and new notes from the canvas are only added to it.

### 9.4 Building exactly

1. **Freeze** the revision of each chosen screen.
2. **Omnitrix copies** code byte for byte into `.omnitrix/brainstorm/builds/<hand-off>/` and downloads the images and fonts it links to. That folder and its list are the **reference copy**. The AI copies the files into your app from there, and the check catches anything it skips or alters. **Built.** Not built: Omnitrix placing the files in your app itself, preview pictures, and the project canvas going along with a connected one.
3. **The AI wires them in** (imports, routes, data) and writes `HANDOFF.md`: storyboard, decisions, steps, open questions.
4. **Changes are declared.** An edited design file must be listed with a reason.
5. **Check:** every design file and asset is in the app, used, and identical to its reference copy or declared. A change a formatter would make (quote marks, semicolons) passes and is said. Declared changes are shown, never counted as a clean pass. It tests only against the saved list.
6. **Show:** the running app beside the design, and each animation with its timing from the source. Your eye decides look and motion.

Exact copying needs React, TypeScript and Tailwind 4. Otherwise it is a rewrite, and the panel says so before you press Build. Without a runnable app, step 6 shows the design only. To undo a build, use the chat's checkpoint.

### 9.5 What your AI is told

With each message: the MagicPath project, **which canvas this chat is working on and its screens**, the connection, a short brief, open comments, open marks, and any shared screen another canvas has changed. The project chat also gets the open comments on every line. The AI is not asked to place designs; Omnitrix does that. Tools: `brainstorm_context` (all of that), `brainstorm_brief` (update it), `brainstorm_canvas` (start or join one), `brainstorm_connect`, `brainstorm_sync`, `brainstorm_comment` (read and reply; it cannot mark one done). `brainstorm_ideas` goes; ideas are answered in chat or drawn on the canvas.

### 9.6 Safety and privacy

- Sign-in only in your browser. No API keys. A MagicPath clone key is only created if you approve it.
- What leaves your machine: frame names (your chat titles), cards, comments and design requests. Comments reach MagicPath only when you update it. The brief goes only as part of a request.
- New MagicPath projects are private (seen when creating one). Omnitrix never turns on sharing or the public gallery.
- Omnitrix deletes only what it drew itself: its arrows and comment copies. It never deletes your shapes, designs or projects.

## 10. What changes in the code

| | Parts |
|---|---|
| **Keep** | Embedded page and its host, chat drawer, artifacts and clips tray, header button (**built**), pop-up store, sign-in hook |
| **Change** | `BrainstormPopup.tsx` (split into header, views and side panel), prompt bar actions, guide, hand-off writer, turn note, server store and contracts (version 2), Connections card, user docs |
| **New, server** | MagicPath client, canvas sync, design writer, mark geometry, migration |
| **New, web** | Canvases view, comment panel, brief panel, review panel, build panel, connect panel |
| **Remove** | `BoardCanvas`, `BoardNodes`, send-to menu, board transfer, Notes prompts, `brainstorm_ideas`, the `@xyflow/react` package |

Nothing you could do before is lost:

| Before, on Notes | Now |
|---|---|
| Notes, headings, groups, arrows, pen, pictures | MagicPath canvas |
| Project files, artifacts, clips on the board | Brief files, or drop onto the page |
| AI adds ideas and risks | Chat answer, or drawn on the canvas |
| Send or copy between project and chat | Connect on the map; drag between frames on MagicPath |
| Star what matters | "Must have" in the brief |

**Moving over.** On first open, note text becomes the brief ("From your notes"), pictures become brief files, and an existing MagicPath project link connects the project. Old files stay where they are, so an older build still opens them.

## 11. Order of work

Each step is usable on its own, and I stop after each one for you to try it.

| Step | Work | Done when |
|---|---|---|
| 0. Prove (**only when you say**) | Call a tool from the server; read one design's code and linked images; match a preview picture to canvas positions; move a design into a frame and drag the frame; try a link that jumps to a frame; see what the usage report says about the plan, and whether the server sees what you selected | Each answer is written into this plan. About 12 calls and one test design |
| 1. Foundations | Version 2 data and migration, MagicPath client with call counting, connect panel, offer the app's look, brief panel, remove Notes | A project stays connected after restart; old notes appear in the brief |
| 2. Canvases | Frames, cards, arrows, start and join, the map, comment threads, Sketches, new turn note | Two chats draw on their own canvases, a third joins one, the connections show on MagicPath, and your AI answers a comment on a line that you then mark done |
| 3. Review | Mark reading, numbered pictures, read-back, answered marks. First in chat, then the panel | You circle a header, the AI names it correctly and changes it |
| 4. Build | Sync, design folder, hand-off, checks, result view, statuses, move to project canvas | An animated screen is built; a deliberately changed asset fails the check |
| 5. Delight | Updated guide, Show my current screens, Start from, share for feedback, side-by-side compare, the light touches, docs | A new person connects, draws, reviews and builds without help |

### Where it stands (2026-12-24)

Nothing is committed. Everything below was checked with local tests and a stand-in MagicPath, not the real one.

| Step | Built | Not built |
|---|---|---|
| 1 | All of it | |
| 2 | The map, connections, comment threads, drawing the map on MagicPath, free and paid updating, switching projects | Several chats joining one canvas; **Sketches** for chats with no project |
| 3 | **Mark up** in Omnitrix with numbered pictures; **Review marks** as a request to your AI | Reading MagicPath's marks into numbered pictures; the Done list |
| 4 | Picking screens; Omnitrix fetching and saving them itself; the colour question; design folder and hand-off; a check against the saved list (files used, colours, pictures, animations) | Screen statuses (built, changed since built); **Accept**; moving built screens to the project canvas; the side-by-side look (9.4 step 6) |
| 5 | Guide and user notes updated | The rest |

Not proven: a signed-in real MagicPath drawing and build, the paid plan, and you using it.

## 12. Testing

- **Without using calls:** a fake MagicPath server (the current tests already point the server at one) for the client, sync, merge table and call counting; unit tests for mark geometry and migration; browser tests for every state in section 7.
- **In the app:** each step is clicked through in a desktop development copy with screenshots, at wide and narrow widths, light and dark, keyboard only.
- **With MagicPath:** a short written checklist per step, with its call cost, run only when you say so.

## 13. Risks

| Risk | What we do |
|---|---|
| The call limit makes it feel stingy | Count honestly, never poll, free routes, sync on Build |
| Preview pictures don't line up with canvas positions (long or scrolled screens) | Prove in step 0; fall back to naming the screen and area in words |
| New designs land wherever MagicPath puts them | Omnitrix records who made each one and moves it; Unsorted catches the rest |
| A moved design may not become part of its frame | Prove in step 0; fall back to titled areas instead of real frames |
| Paid-plan detection cannot be tried without a paid account | Treat unclear as free; confirm with the first paid account |
| Linked images or fonts cannot be downloaded | Say which; offer the project zip (with your approval) or manual download |
| No way to jump to a frame | Frames carry the chat's title; the map says which to look for |
| MagicPath changes its tools | One client module; a Test button that lists what it offers |
| A change to a shared screen surprises another chat | Say who uses it, record who changed it, tell the other canvases; MagicPath keeps the earlier version |

## 14. Everything you asked for

| Asked | Where |
|---|---|
| MagicPath embedded in the app, not an iframe; AI draws live; works for anyone, set up under Connections | Built; 5.6 |
| Artifacts and Clips in and out; chat beside it with any model and full context | Built; 5.2, 9.5 |
| A proper pop-up where everything lives, not a side bar; Ben 10 Brainstorm touch | 5, 8 |
| Guided by steps, never a forced workflow; easy for technical and non-technical people | Promises 4, sections 6 and 7 |
| Project and chat boards: manage, connect, comment on how, or stay separate | 4, 5.1 (comment threads) |
| Keep capabilities; fix tracking and moving things between project and chat | 10, 5.1 |
| One MagicPath project per project, chats like pages | 4 (chats on the same work share a page) |
| Hand-off with code, what to do, storyboard and context; automatic like Stitch | 5.4, 9.4 (one press; automatic on paid plans, with a switch) |
| Build it hands everything over, including character animation, built exactly | 9.4 (animation as code) |
| First-time walkthrough that feels helpful and free; top-right button; fix dead button; tidy what was unclear | Built |
| Notes: what is it for | Removed (your decision), replaced by the brief and the map |
| Mark-up board like the one in the xQc video | 5.3 |
| UI flows | 6 |
| Use the handbook: what to build and watch for | 3, 6, 9, 11 |

## 15. Decided and still open

**Decided**

- Remove Notes; use the brief and the map.
- Free plan: sync when you build. Paid plan: detected, syncs after every change, with a switch back to "only when I build".
- Paid mode is built now and tested on a paid account later.
- Several chats can share one canvas.
- A new canvas starts connected.
- A chat changes a shared screen itself, not a copy.
- Chats with no project share one MagicPath project, Sketches. **Build it** there lets you choose a project or the chat's own folder.
- After an accepted build, ask before moving screens to the project canvas.
- A build is an ordinary chat turn, so it shows wherever finished turns already do.
- A build leaves another canvas's unbuilt change out unless you tick it.
- Your AI says who uses a shared screen, then changes it without waiting.
- Your marks stay on the canvas as they are.
- Comments are threads kept in Omnitrix, with replies and Done. Only you mark one done.
- You try each step before the next one starts.
- No MagicPath tests until you say. Local tests and type checks run as the work goes.
- Offer to put your app's look on the project canvas when you connect it.
- You update your own app to try each step.
- When a design's colours or fonts differ from the app's, **Build it** asks each time: keep the design's on those screens, change the whole app, or use the app's.
- Formatter-only changes pass the check, and it says so.

**Open [Q]:** nothing right now. New ones are asked as they come up.

**Not covered:** bringing later code changes back into the designs (only **Show my current screens**), sharing designs between two T3 projects, moving a sketch's canvas into a real project, and the mobile app.
