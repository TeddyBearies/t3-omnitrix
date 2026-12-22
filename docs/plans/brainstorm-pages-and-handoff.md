# Brainstorm: one MagicPath project, automatic hand-off, exact builds

Written 2026-12-22. Status: **step 1 is built; the rest is proposed.** What exists today is in [brainstorm-magicpath-board.md](brainstorm-magicpath-board.md).

## 1. What you asked for

- Each project is connected to one MagicPath project.
- A chat can have its own board, inside that project like a Figma page. It can also start on its own and be connected to a project later.
- All of it happens in MagicPath and connects directly.
- The hand-off is automatic, learning from how Stitch does it.
- The builder builds what was handed off, exactly.

"Project to project" is read as *T3 project to MagicPath project*. Sharing designs between two T3 projects is not in this plan.

## 2. What exists today

- A board is a link to a MagicPath page, by default the marketing page. Nothing ties it to a MagicPath project.
- **Build it** and **Hand off** ask the chat's agent to copy the code and assets into `design-handoff/<board>/`. Omnitrix only writes `context.md`.
- "Exactly" rests on an instruction to the model. Nothing checks it.
- Never tried with a signed-in MagicPath account.

## 3. Connection and pages

- **Connect** once per project: create a MagicPath project or pick one. The id is saved with the project's boards. The Design view opens `magicpath.ai/files/<id>`.
- **Page per chat.** A titled frame if MagicPath can make one. If not, Omnitrix keeps the list of which screens belong to which chat; pages still work, but MagicPath does not show the separation.
- **Project view** is the whole file, with a shared area for what every page uses.
- **Header** reads `project › page`. **Design** (renamed from Board) and **Notes** are two views of the same page and switch together.
- **A board started on its own** gets its own MagicPath project. **Connect to a project** later brings it in as a page. MagicPath documents no move between projects, so this may mean copying the code across; the screen would then be a new item with no history.
- **Send to** goes away for designs (there is one copy; drag between pages in MagicPath). It stays for Notes.

## 4. Automatic hand-off

Stitch's skills keep a `DESIGN.md`, the code and a picture per screen, screen ids with a last-synced time and a ticked site map. Nothing in them runs by itself ([stitch-skills](https://github.com/google-labs-code/stitch-skills), not an officially supported Google product).

Ours, kept current by Omnitrix with no model turn and no button, in the main project folder under `.omnitrix/design/` (out of git; chats in worktrees are given its full path):

```
DESIGN.md            look and rules, shared by every page
SITE.md              pages, screens, what leads where, build status
metadata.json        MagicPath project, screen and revision ids, file hashes, last sync
pages/<page>/
  HANDOFF.md         storyboard, decisions, steps, open questions
  context.md         notes, pictures, links
  screens/<name>/    code/ (as MagicPath returns it), preview.png, assets/
```

- Syncs after a turn that drew, and on leaving the Design view. Only changed screens are re-read. A screen deleted in MagicPath is removed here.
- The model writes only what needs thought: `DESIGN.md` and `HANDOFF.md`, when Build it is pressed.
- Each screen shows **not built**, **built**, **differs** or **changed since built**.
- Replaces the **Hand off** button. **Build in a new chat** stays.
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

- Byte-for-byte reuse needs a React and TypeScript project. Elsewhere it is a rewrite, and only the look and motion checks apply.
- A picture comparison needs the app to run and needs the same sample data.
- These checks find differences. They cannot prove two animations feel identical, so your eye is the last check.

## 6. Every problem raised, and where it is fixed

| Problem | Fix | Step |
|---|---|---|
| Build it works on an empty board | Greyed out when there is nothing to build; says what it will build first | 1 |
| Design view opens on the marketing page | Opens the connected project | 2 |
| "Start a board for this chat" starts no new design | It makes a page | 3 |
| Too many ways to ask (buttons, lightning menu, two message boxes) | Remove the lightning menu; hide the bottom box while Chat is open | 1 |
| Unlabelled snapshot icons; `+` adds other canvases to MagicPath | One labelled menu for snapshots and other boards | 1 |
| "What I selected" may not reach the agent | Prove it in step 0; otherwise name the screen or use the page | 0 |
| Hand-offs go stale, old files linger, folder shows in git | Synced automatically, deletions removed, out of git | 4 |
| Move and Add only move a link | Removed for designs | 3 |
| Board and Notes are separate places | Two views of one page | 3 |
| Pages can drift into different styles | One `DESIGN.md` | 4 |
| A hand-off cannot be read from the pop-up | Reader in the pop-up | 6 |
| A worktree chat writes its own hand-off copy | One folder in the main project | 4 |
| Nothing shows what has been built | Status per screen | 5 |
| Nothing checks the build matches | Section 5 | 5 |
| Code changes never reach the design | Later | 7 |

## 7. Order of work

| Step | Work | Done when |
|---|---|---|
| 0 | **You sign in.** List what MagicPath's connection offers: create project, frames or groups, selection, source, assets, preview pictures, revisions | The answers are written here and steps 2 to 5 are adjusted |
| 1 | **Done 2026-12-22.** Tidy the pop-up: one message box, Snapshot / Files / More, Board renamed Design, Build it greyed out when empty and asks first | Checked in the desktop dev app, except the greyed-out state (unit test) |
| 2 | Connect a project to MagicPath | The Design view opens that project after a restart |
| 3 | Pages per chat, shared Design and Notes switching | Two chats draw on two pages of one project |
| 4 | Automatic sync and folder | Editing a screen updates its files with no button and no model turn |
| 5 | Exact build and checks | An animated character is built, passes, and a deliberately changed asset or timing fails |
| 6 | Read the hand-off in the pop-up | Every page's hand-off opens there |
| 7 | Code back to design | Planned separately |

## 8. Open until step 0

- Whether the connection Omnitrix already has can do what MagicPath's command-line tool documents (`selection`, `active-project`, `inspect`, `list-components`, `image list`). If not, the command-line tool is a second route with its own sign-in.
- Whether frames exist. A third-party listing says so; MagicPath's documents do not mention them.
- Whether Omnitrix can call those tools itself, which automatic sync depends on. If it cannot, syncing needs a model turn and will not be free or instant.
- Whether preview pictures are large enough to compare. If not, capture from the Design view.
