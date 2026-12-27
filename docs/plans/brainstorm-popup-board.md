# Brainstorm: one pop-up board where everything lives

> **Superseded 2026-12-23** by [brainstorm-final-plan.md](brainstorm-final-plan.md) for what comes next.

Plan, 2026-12-21. Replaces the full-screen "guided app" built earlier the same day.

## What was wrong

- It was a **workflow**: pick one of six categories, then move through Spark, Explore, Pick and Build.
- The board **laid itself out**, so you could not put things where you wanted.
- It was a **page you navigate to**, split into tabs (Ideas, Designs), with things living in different places.

## What it becomes

A large **pop-up board** that opens over whatever you are doing, and closes back to exactly where you were.
Everything in a brainstorm is an object on one free canvas. Nothing is required and nothing is ordered.

```
┌ Board name ▾                                      Chat   ⋯   ✕ ┐
│ ┌──┐                                                           │
│ │↖ │   ┌ Group: Pricing ─────┐        ┌──────────┐             │
│ │✋│   │ [note] [note] [note]│──────▶ │  image   │             │
│ │▭ │   └─────────────────────┘        └──────────┘             │
│ │T │                                                           │
│ │▢ │      [note]      [link]      [design board ↗]             │
│ │✎ │                                                           │
│ │⊕ │   ┌ How to use ┐                                   - 100% +│
│ └──┘   └────────────┘   ┌ Ask AI about this board…   model ➤┐  │
└─────────────────────────┴─────────────────────────────────────┴┘
```

## Guidance: steps, not a workflow

A small "How to use this" card with five steps. Each ticks itself when you have done it, in any order.
Each has a button that does it for you once. It never hides or disables anything, and you can close it.

1. Put a thought down (double-click the board).
2. Drop something in (image, link, file or design board).
3. Ask the AI (bar at the bottom).
4. Connect or group related things.
5. Star the keepers, select them and make a plan.

No starting categories. No stages. No charge meter.

## What can live on the board

| Object | How it gets there |
| --- | --- |
| Note (coloured, can be starred) | Double-click, `N`, or the AI |
| Plain text / heading | `T` |
| Group (titled box; moving it moves what is inside) | `G`, "Group" on a selection, or the AI |
| Connector (optional label) | Drag from one object's dot to another |
| Freehand drawing | Pen, `P` |
| Image | Paste, drop, or pick from project artifacts and clips |
| Link | Paste a URL |
| File | Pick from project artifacts |
| Design board (MagicPath, local app, web canvas) | Add from the toolbar, or the agent saves one |

Design boards open **inside the pop-up** and go back to the canvas.

## Freedom to do things

Select, box-select, move, resize, copy, paste, duplicate, delete, undo and redo, pan, zoom, fit all.
Select any set of things and ask the AI about exactly those.

## The AI

- A **prompt bar** on the board talks to this board's chat: any model, project files and context, usual permissions.
- **Chat** opens the full thread in a drawer for long answers, approvals and history.
- Agents read the whole board (`brainstorm_context`) and add, reword, group and connect (`brainstorm_ideas`).
  They never remove a starred note or anything you drew or dropped in.
- Images are saved as files in the project, so an agent can actually open them.

## Where it opens from

Sidebar button, `Cmd+Alt+M`, command palette, a project's menu, the chat's `+` menu, the composer chip,
the Omnitrix Watch and "Send to Brainstorm". All open the same pop-up.
From a chat you get that chat's board. From a project you get the project board.
The header switches board, renames it, and starts a new empty one.

## Limitations and workarounds

| Limitation | Workaround |
| --- | --- |
| Embedded design pages cannot be zoomed with the canvas | They are cards on the board that open full-size inside the pop-up |
| Embedded pages need the desktop app | In a browser the card opens the link in a new tab |
| A chat view underneath would react to the same keys | The thread behind the pop-up stands down while it is open |
| Two writers (you and an agent) | Changes are saved per object, never as a whole board |
| Images would bloat the live sync | Stored as separate files, loaded on demand, downscaled on the way in |
| Phone app | No Brainstorm there |

## How it is built

- **Canvas:** `@xyflow/react` (MIT, the mature 12 line) for pan, zoom, selection, drag, resize and connectors.
  Freehand, groups and undo are ours.
- **Data:** `packages/contracts/src/brainstorm.ts` gets a board of `items` and `links`, changed by operations.
  `packages/shared/src/brainstormBoard.ts` applies operations; the server and the UI (instant feedback) share it.
  Saved in `.omnitrix/brainstorm/boards/`, images in `.omnitrix/brainstorm/assets/`.
- **Pop-up:** one component mounted at the app root, opened by a small store. Not a route.
- **Removed:** the full-screen routes, the starting-point screen, the stage meter, the auto-layout map,
  the Ideas/Designs tabs and the side panel board. The earlier Idea Board was never released, so no migration.
- **Kept:** project and chat scoping, design boards and sign-in, artifacts and clips, the chat dock,
  agent tools, the composer chip.

## Order of work

1. Data model, shared operations, server storage, assets, agent tools, tests.
2. Canvas: objects, editing, selection, undo.
3. Pop-up shell, header, board switching, every entry point.
4. Prompt bar, chat drawer, selection actions, design boards inside.
5. Steps card, styling (amber accent and spark from the Brainstorm alien, no character art).
6. Run it for real in the browser and desktop, then docs and mod files.
