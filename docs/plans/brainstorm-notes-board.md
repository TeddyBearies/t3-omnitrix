# Brainstorm: what the Notes board is for

> **Superseded 2026-12-23** by [brainstorm-final-plan.md](brainstorm-final-plan.md) for what comes next.

Written 2026-12-23.

**Replaced the same day:** the plan is now to remove the Notes board and keep a short brief. See [brainstorm-pages-and-handoff.md](brainstorm-pages-and-handoff.md), section 3.

## Verdict

Keep it, but treat it as **the brief**, not as a second whiteboard. Its job is to hold what you are making and why, in your words, so that the agent and **Build it** work from that instead of guessing.

If it is only ever used to park a few pictures before a build, fold it into a small side panel next to Design.

## Why it exists when MagicPath has a canvas too

MagicPath can also hold sticky notes, pictures and sketches. Notes is different in these ways:

| | Notes | MagicPath canvas |
|---|---|---|
| Needs an account or sign-in | No | Yes, two |
| Counts against MagicPath's outside-AI limits | No | Reading and drawing do, on plans that limit them |
| Where it is saved | In your project, `.omnitrix/brainstorm/` | On MagicPath |
| Who can read it | Any model in T3, through `brainstorm_context` | Agents connected to MagicPath |
| Holds project files, artifacts and Watch Clips | Yes, as cards | Pictures only |
| Goes into the hand-off | Yes, `context.md`, written by Omnitrix | Screens and their code |

So the split is: **Notes is why and what. Design is how it looks and moves.** Do not draw screens on Notes.

## Where it fits

No order is forced. These are the moments it is useful.

| Moment | What you put there | What reads it |
|---|---|---|
| Before designing | Who it is for, the goal, must-haves, things to avoid, references | **Map the flow**, and your own design requests |
| While designing | Open questions, decisions, snapshots of rejected directions | **Poke holes**, the chat |
| At build time | Nothing new. Select notes to narrow the build | **Build it** and **Hand off** |
| After | Notes stay in the project for the next change | The next chat |

The project board holds what is true for the whole project. A chat's board holds one feature. A chat's hand-off includes both.

## What was borrowed

| From | Licence | What | State |
|---|---|---|---|
| [xyflow](https://github.com/xyflow/xyflow) | MIT | The canvas engine (already in use). Its "add node on edge drop" example: let a connector go on empty board to make a linked note | Built |
| xyflow | MIT | Snap to grid, so hand-placed notes line up | Built |
| [mind-elixir](https://github.com/SSShooter/mind-elixir-core) | MIT | `Tab` adds a connected child, including while typing | Built |

The behaviour was adapted to our own item format. No files were copied. The two borrowed functions say where they came from in `BoardCanvas.tsx`.

One choice differs from mind-elixir: there `Enter` adds a sibling. Here `Enter` edits the selected note, as in most whiteboards.

Looked at and not taken:

- [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT). A whole canvas engine of its own. Moving to it would lose our item types, the AI's note format and the hand-off. Its alignment guides are worth copying later.
- [tldraw](https://github.com/tldraw/tldraw). Its own licence, not MIT. Not used.
- React Flow's "Pro" examples, such as helper lines. Paid. Not copied.
- [JSON Canvas](https://github.com/obsidianmd/jsoncanvas) (MIT). A file format, not code to borrow yet. See item 5 below.

## How usable it is today

One real fault was found and fixed while checking this: after a board was reopened, its connectors were saved but not drawn.

Good enough to think on: notes, headings, groups, connectors, drawing, pictures, links and files; undo; paste and drop; the AI adds ideas, groups them and points out risks.

Still weak, in the order I would fix them:

1. **Nothing to start from.** An empty board asks a good question but offers no shape. Add "Start a brief": three notes for who it is for, what done looks like, and what to avoid.
2. **Long text scrolls inside a note** instead of the note growing.
3. **Tidying needs the AI.** A local "line these up" button would cost nothing.
4. **No alignment guides** beyond the grid.
5. **Locked in.** Export to a `.canvas` or Markdown file, so notes can be read outside Omnitrix and committed if you want.
6. **The selection toolbar sits at the top**, away from what is selected.
7. **No search** across boards.

## Not checked

- Tried in a development copy: the empty state, `Tab`, `Enter`, dropping a connector on empty board and on another card, resize, delete, undo, and reopening.
- Not tried: moving a group with cards in it, the pen, and pasting or dropping files.
- How well an agent turns a real brief into a better build has not been measured.
