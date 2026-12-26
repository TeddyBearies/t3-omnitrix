# Brainstorm: the pop-up board is MagicPath

> **Superseded 2026-12-23** by [brainstorm-final-plan.md](brainstorm-final-plan.md) for what comes next.

Status: plan, written before implementation. Supersedes `brainstorm-popup-board.md` where they disagree (that plan made our own whiteboard the board; this one makes MagicPath the board).

## 1. What happened

The original brief asked for **Brainstorm = MagicPath, embedded in a native Chromium view (not an iframe)**, with the MagicPath MCP so agents draw on it live, an Artifacts/Clips bridge, and the chat alongside. Slices 1 to 3 (`8074bab`, `40df1ad`, `42c5f83`) built that in the right panel.

Then it drifted:

1. "Make it a proper app" led to a full-screen studio whose main tab was our own Ideas mind map. MagicPath became a second tab.
2. "Too guided, I wanted a pop-up board where everything lives" led to a free-form whiteboard of our own (React Flow) as the pop-up's only surface. MagicPath became a card behind `+ → Design board`.

Causes: MagicPath's limits (desktop only, needs sign-in) were treated as something to design around; each redesign answered the latest message without being checked against the original brief; the pop-up was only tested in a browser, where MagicPath cannot embed.

Rule from here: every change is checked against the traceability table in section 2.

## 2. Requirements, traced

| # | From the brief or later messages | Where it lives in this plan |
|---|---|---|
| R1 | Native embed, not an iframe, full canvas performance | 4. MagicPath is the board |
| R2 | MagicPath sign-in persists; last board URL remembered per project | 4 (existing store, kept) |
| R3 | MagicPath MCP for agents, status badge, live selection | 4 and 5 |
| R4 | Works for anyone who installs Omnitrix, set up under Connections | 4 (sign-in inside the pop-up, Connections unchanged) |
| R5 | Artifacts and Clips in, snapshots out, "Send to Brainstorm" | 5.3 |
| R6 | Chat, project and per-chat context, any model | 5 |
| R7 | A pop-up board where everything lives | 3 |
| R8 | Guided by steps, never by workflow; user keeps freedom | 6 |
| R9 | Ben 10 Brainstorm touch (amber and spark), original art only | 3 (kept) |
| R10 | Technical and non-technical users | 4.3 and 6 |

## 3. The pop-up

One overlay (`fixed inset-0 z-40`), opened from the sidebar footer, a project's menu, the command palette, the Watch, `Cmd+Alt+M` or a chat. Unchanged entry points.

```
+--------------------------------------------------------------------------+
| ⚡ Project board ▾   [ Board | Notes ]    MagicPath ●   Tips 2/5  Chat ⋯ ✕ |
+--------------------------------------------------------------------------+
|                                                          |               |
|   Board = MagicPath, full size (native view)             |  Chat drawer  |
|   with its own bar: back, forward, address, board tabs,  |  (optional)   |
|   From project tray, snapshot                            |               |
|                                                          |               |
+--------------------------------------------------------------------------+
| [Draw screens] [3 directions] [Map the flow] [Plan]  Ask the AI...   ➤   |
+--------------------------------------------------------------------------+
```

- **Board** is the default, and the one the pop-up opens on. It is MagicPath.
- **Notes** is the free-form scratch board built earlier (notes, text, groups, arrows, pen, pictures, links). It stays because it works without MagicPath, in the browser build and before sign-in. It is a second surface of the same pop-up, not the main one.
- Everything of a brainstorm lives in this pop-up: the MagicPath board(s), the notes, the chat, and the artifacts tray. Nothing sends you to another page.
- Layout rule: a native view is always above page content in its own rectangle. So nothing may float over the Board. The prompt bar is a dock under the surface, the tips are a header popover, and the chat is a drawer beside it. Menus and dialogs (z 50) still appear over it.
- Escape peels one layer: menu, tray, chat drawer, then the pop-up.

## 4. MagicPath is the board

### 4.1 Embedding

- The Board surface mounts the existing `BrainstormPanel` (standalone) at layer 45, using the existing `BrainstormBrowserHost` pool (max 3 live views, persistent partition `brainstorm:magicpath`, last URL per board saved). No iframe, no new embedding code.
- The panel keeps its bar: back and forward, address, board tabs (MagicPath, Local Canvas, Web Boards such as Excalidraw, FigJam, tldraw), snapshot to Artifacts, snap to chat, the Artifacts and Clips tray, the MCP badge with the "AI is drawing" pulse.
- A project always has a MagicPath board (existing rule). A chat has its own boards only when started; until then it shows the project's and says so.

### 4.2 Two sign-ins, said plainly

MagicPath needs two separate things, as before, and the pop-up now explains both where you need them:

1. **You in the board** (cookie session in the dedicated partition). Done inside the embedded page, optionally with "Import login" under Connections.
2. **The AI on the board** (MCP OAuth). One button, "Let AI draw", in the header chip and the banner. No API key is created anywhere; sign-in is OAuth in your browser.

The header chip shows one of: `AI can draw`, `Sign in so the AI can draw`, `Signing in…`, `Drawing…` (pulses while an agent tool call is in flight).

### 4.3 States

| Situation | Board surface shows |
|---|---|
| Desktop, signed in both ways | MagicPath live, AI can draw |
| Desktop, AI not connected | MagicPath live, slim banner with "Sign in to MagicPath" (dismissible) |
| Browser build or no native view | A clear card: "MagicPath opens in a browser tab here", Open MagicPath, Let AI draw, and a button to the Notes surface. The pop-up opens on Notes the next time if that is what you used last |
| Agent allowed MCP but provider not linked | Existing in-canvas "Connect <provider>" strip is kept |

The surface used last is remembered per browser profile; first run is Board.

## 5. Chat, project and artifacts: one connection model

### 5.1 Scopes

Two levels, as before, now stated as rules:

| | Project scope | Chat scope |
|---|---|---|
| Opened from | Sidebar footer, project menu, palette with no chat | A chat (toolbar, palette, `Cmd+Alt+M`) |
| MagicPath boards | Always at least one | Its own when started, otherwise borrows the project's (labelled) |
| Notes | One project notes board | One per chat |
| Connected chat | The project brainstorm chat (created on first ask) | That chat itself |

The header title switches scope: Project, This chat, other chats that have a board, other projects.

### 5.2 Chat to board and back

- Every message sent from the prompt bar, the drawer or the chat itself carries a short **board note**: the scope, which MagicPath board is on screen (title and URL), and an outline of the notes. So "tighten this screen" and "add this to my notes" refer to something. (Server `canvasNote`, extended with the board on screen.)
- Agents draw with the MagicPath tools (live selection stays MagicPath's) and write to the notes with `brainstorm_ideas`. They never remove what you starred, drew or dropped in.
- Opening the pop-up from a chat connects that chat (existing `attached` rule, with a visible "Brainstorm: this chat" composer chip that disconnects).
- The prompt bar and drawer always talk to the connected chat. If none exists, the first ask creates it with the model you pick.

### 5.3 Artifacts, both directions

| Direction | What | How |
|---|---|---|
| In | Project artifacts and files | From project tray: **Drop on board** (pastes the image into the MagicPath view), **Ideate** (puts `@path` and a starter in the connected chat's draft), **Add to notes** |
| In | Clips (Watch) | Tray Clips tab: same three actions; text clips go to the chat draft or a note |
| In | From elsewhere | "Send to Brainstorm" from Artifacts and Clips opens the pop-up and runs the action. Today this needs a chat; it must work with the pop-up's scope chat |
| Out | Board snapshot | **Save to Artifacts** writes `artifacts/brainstorm/<scope>/<name>.png` |
| Out | To the chat | **Snap to chat** attaches the snapshot to the connected chat's draft, from the pop-up too |
| Chat artifacts | What the chat got from the board | The tray has a **This board** filter: files under `artifacts/brainstorm/<scope>/` (snapshots for this scope) |

Not covered (stated so it is not assumed): files an agent writes in a chat are not tracked per chat. They show up in the project tray only when they are in an artifacts-style folder, as today.

## 6. Guidance by steps, not by workflow

- No stages, no meter, no starting categories, no locked order. Every tool, surface and move is available at all times.
- **Tips** is a header button with a count ("Tips 2/5"). It opens a popover of five optional steps. Each ticks itself the first time you do it, anywhere. Progress is kept on the device, not per board.
  1. Sign in so the AI can draw (ticks when connected)
  2. Ask the AI to draw something (ticks on the first ask from a Board surface)
  3. Bring something in from the project (tray drop, ideate, or add to notes)
  4. Jot a note (first note on any Notes board)
  5. Keep it (first snapshot saved or sent to chat)
- Each tip has a "Try" button that does it for you; none are required. Hide the button from the header menu.
- Prompt-bar moves are shortcuts and change with the surface (Board: Draw screens, 3 directions, Map the flow, Plan from this; Notes: Add ideas, Sort it out, Poke holes, Make a plan). The input accepts anything.

## 7. Code changes

All in the Brainstorm worktree (`t3-omnitrix-brainstorm`), under `.work/t3code`, then `mod:sync`.

1. `BrainstormPopup.tsx`: add the surface switch (`board` | `notes`), make the Board surface the default, mount `BrainstormPanel` as the main body instead of an overlay, move tips into a header popover, move the prompt bar into a dock under the surface, drop the "Back to the board" overlay, route Escape in order.
2. `BrainstormPanel.tsx`: new `chatRef` prop (the connected chat) used for drafts, snap to chat and pending actions, separate from `threadRef` (which only picks the scope). Reuse in standalone mode. Hide the scope bar in standalone (the pop-up header owns scope). Snapshots go to `artifacts/brainstorm/<scope>/`.
3. `BoardPromptBar.tsx` and `boardPrompts.ts`: moves per surface, design rule text ("draw it on the open MagicPath board with the MagicPath tools"), and a "sign in so AI can draw" state.
4. `boardSteps.ts` and `brainstormStore.ts`: persisted `stepsDone` and `markStep`; the five new steps; drop the per-board ticking.
5. `BrainstormArtifactsTray.tsx`: "This board" filter and "Add to notes" action.
6. Server `canvasNote` (`BrainstormStore.ts`): include the MagicPath board on screen. The client already syncs which board is active per scope.
7. Entry points: "Send to Brainstorm" goes through the pop-up store so it works without a chat.
8. Docs and Connections copy: Brainstorm is MagicPath in a pop-up, plus Notes.

No contract or RPC changes are expected. The notes data model and tools stay as they are.

## 8. Limits and workarounds

| Limit | Workaround |
|---|---|
| A native view cannot be scaled with, or layered under, page content | The Board owns its rectangle; all our UI sits beside or under it. Notes is a separate surface, not an overlay |
| Embedding needs the desktop app | Clear fallback card in the browser build, with Notes one click away |
| MagicPath needs your account, and signs in twice | Say so in the header chip and banner; import login under Connections |
| MagicPath changes its site or MCP | Address bar and "Open in browser" always work; the MCP status badge shows breakage |
| I cannot sign in to your MagicPath account | Drawing is verified only to the point of the embedded page loading and the sign-in state; it is reported as untested |

## 9. Verification

1. Typecheck, lint of changed files, unit tests (store steps, scope and prompt helpers, server note), as before.
2. Desktop run: launch the dev Electron app, open the pop-up, confirm the MagicPath page loads inside the Board surface (view rectangle matches the slot, above the overlay, chat drawer beside it, menus above), switch to Notes and back, Escape order, narrow window.
3. Check the tray actions that work without an account (Drop on board needs a live view; Ideate and snap to chat need the connected chat).
4. `pnpm mod:hydrate` (the worktree had no `.work/t3code`), `pnpm mod:sync`, then `pnpm mod:verify`, and report the results as they are.
5. Report plainly what was not verified (MagicPath account sign-in, the AI actually drawing, packaged app).

## 10. Order of work

1. Panel: `chatRef`, standalone cleanup, snapshot folder.
2. Pop-up restructure: surface switch, Board as main body, dock, tips popover, Escape.
3. Prompt bar per surface; steps store and steps.
4. Tray filter and "Add to notes"; "Send to Brainstorm" via the pop-up.
5. Server board note.
6. Docs, i18n, tests, desktop run, mod sync and verify.

## 11. As built (differences from the plan)

- One sign-in prompt, not four: the header chip owns it. The panel's own "Let AI draw" chip and banner are hidden inside the pop-up, and the prompt bar has no sign-in hint.
- Text typed in the prompt bar on the Board goes as written. The turn's board note (server) already tells the model MagicPath is the main board, so the chat shows only the user's words. The four Board shortcuts carry their own instructions.
- The browser build opens on Board by default like the desktop build; a strip offers Notes there.
- "Send to Brainstorm" switches the pop-up to Board so the action can run; it still needs a chat to be the target.
- Verified in the desktop dev app: the embedded MagicPath page fills the Board slot, sits above the overlay, popovers and menus sit above it, the chat drawer sits beside it, Notes and Board switch cleanly, a snapshot saves under `artifacts/brainstorm/project/`, "This board" filters to it, "To notes" and snap to chat work, an AI turn reaches the connected chat and the model sees MagicPath as the board.
- Not verified: signing in to MagicPath (both sign-ins) and the AI actually drawing, "Start a board for this chat", narrow desktop window, the packaged app, Windows and Linux.

## 12. Cleaner project and chat management (second pass)

Problem found after the first build: the scope bar that held "Move to project", "Add to this chat", "Ask about this project" and the connect toggle was hidden inside the pop-up, so project and chat boards could be seen and switched but not managed. Notes could not move between scopes at all. The header also read "Project board" with the project name trailing, which does not say where you are.

### Principles

1. **Say where you are.** The header is a breadcrumb: `project › Project board ▾` or `project › <chat title> ▾`. The menu under it is grouped: Project, Chats with boards, New board, Other projects.
2. **Say what is connected.** The Chat button carries a link mark when the agent hears about the board. In a chat's board the **⋯** menu has one switch for it.
3. **One place for moving things, in plain words, acting on what is on screen.** The **⋯** menu has a "Project and chats" group. Its items follow the surface: on Board they act on the MagicPath board shown; on Notes they act on the selected notes, or all notes if none are selected.
4. **Copy first, move second.** Every transfer has "Add to…" (keeps the original) and, from a chat to the project, "Move to…". A toast says what happened and links to where it went. Designs are never duplicated: a MagicPath board is the same live design in both places.
5. **Nothing is required.** Every item is optional; hiding or ignoring them changes nothing else.

### What each scope offers

| You are in | Board surface | Notes surface | Also |
|---|---|---|---|
| A chat's board | Add this MagicPath board to the project; Move it to the project (not shown while the chat is using the project's board) | Add selected (or all) notes to the project; Move them to the project | Tell this chat's agent about the board (switch); Ask the project chat about this project |
| The project board, having come from a chat | Add this MagicPath board to «that chat» | Add selected (or all) notes to «that chat» | |
| The project board, from the sidebar | none (there is no chat to name; open a chat's board from the title menu) | none | |

"That chat" is the last chat board you were on in this pop-up, or the chat it was opened from.

### Other additions

- **Snapshot to notes**: a button beside the snapshot button on the Board puts a picture of the MagicPath board on the Notes board.
- **Ask about this project** goes to the Project board and opens the chat drawer.
- Notes are copied with their pictures, links and connections; design cards are skipped (they follow the design boards).

### As built (second pass)

Built and checked in the desktop dev app: the breadcrumb and grouped title menu; the "Project and chats" group in **⋯** (copy and move of notes in both directions, MagicPath board copy to the project, the connection switch, "Ask the project chat"); the link mark on the Chat button; snapshot to notes. Notes copy and move kept layout and counts (chat 2 notes → project 1 design card + 2 notes, then move left the chat empty). Not tried: copying a MagicPath board *down* from the project to a chat with a signed-in account, and both MagicPath sign-ins.

## 13. Third pass: chat files, direct moving, fixes

**Chat files.** No new tracker: the list comes from the chat's turn checkpoints plus its file tool calls (`chatFiles.ts`), intersected with the artifact listing, and reads the chat's worktree when it has one. Limit: checkpoints diff the whole workspace, so chats working in one folder at the same time can see each other's files.

**Direct moving.** Dragging on Notes shows copy and move drop targets; a shared **Send to** menu sits in the header and the selection toolbar; moves offer Undo; a dragged MagicPath card carries its board. The transfer items that were in **⋯** are gone, replaced by these.

**Found and fixed while testing.** Quick-action chips ignored typed text. Below about 900px the chat drawer was painted over by the MagicPath view. Unnamed chat boards all read "Untitled board". "Move" was offered for the project's only MagicPath board.

**Checked in the desktop dev app:** this-chat filter after an agent wrote a file; drag copy, move and Undo; Send to menu; chat beside MagicPath at 860px; "Make a plan" then "Build it" (starts the agent building). MagicPath's sign-in server answers and offers OAuth.
**Not checked:** a MagicPath sign-in and the AI drawing; the worktree-chat path; chip-with-typed-text in the running app (unit test only); packaged app; Windows and Linux.

## 14. Hand-off

**Build it** (always in the bar) hands the design off and builds it in one turn. **Hand off** writes the same folder without building; once `HANDOFF.md` exists the pop-up offers **Build in a new chat**, a draft that is filled in and not sent.

The folder is `design-handoff/<board>/`: `context.md` (written by Omnitrix from the notes and design links), then `code/`, `assets/`, `pictures/` and `HANDOFF.md` (goal, decisions, storyboard, motion and assets, fit, steps, open questions), written by the chat's agent. This replaces the short-lived "Pull the code" chip. The copying of code and assets is an instruction to the agent; Omnitrix does not download from MagicPath itself.

**Checked in the desktop dev app:** Hand off from Notes wrote `context.md` and `HANDOFF.md`, the ready bar appeared, the MagicPath view resized around it, and Build in a new chat opened the filled draft.
**Not checked:** Build it end to end; anything read from MagicPath (code, assets, animations), which needs a sign-in.

## 15. Next

Pages, automatic hand-off and exact builds are planned in [brainstorm-pages-and-handoff.md](brainstorm-pages-and-handoff.md).
