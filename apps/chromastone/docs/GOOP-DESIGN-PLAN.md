# Goop design pass 2

## What it is now

The header is one chunky blob of goo, shaped and shaded after Goop, with `src/art/goop.svg` over it: Goop under his
projector, loaded as supplied and never redrawn. Under it, plain surfaces in the T3 Omnitrix app's type: groups and fixes
as rows in one card, one main button, and a three-section settings page. The Forms page and its locked entries are gone.

## Design rules

- **Two colour families.** The shell (background, surfaces, header, toggles, focus rings) takes armour violets, crystal
  pink and cut corners from `src/art/chromastone.svg`. Green belongs to Goop: the goo, the ticks and the main button.
- **Uneven on purpose.** One spike leaning in, lumpy flanks, a bead on a neck, drips of different lengths with long sags
  between. Nothing is mirrored.
- **Lit from one side.** A lime crescent top-left and a shadow crescent bottom-right, both cut from the outline itself.
- **Type follows the app.** San Francisco on macOS (Inter elsewhere), weights 500 to 700, no novelty lettering.

## Motion

Only whole parts of the artwork move: its projector lights, its slime and the picture itself.

| Moment | Motion |
|---|---|
| Popup opens | Goo pours up with a wobble, Goop flies in and settles, one scan pass |
| Reading tabs | The three lights run, the beam sweeps, his slime is tugged upwards |
| Resting | The odd bob and stretch, run of the lights, drip or ripple, for 20 seconds, then still |
| Pointing at a group | Projector lights and beam take its colour |
| Goop it | Droplets fly into the goo, it braces, springs back and grows |
| Result | One chip per new group pops in |

Reduced motion turns all of it off.

## Measured, old popup and new

Figures from the design pass before the supplied artwork; not measured again since.

CPU is one core = 100%, popup open and untouched, headless Chrome for Testing on this Mac.

| | Before | After |
|---|---|---|
| Idle CPU, first 30 s | about 12%, never stops | about 2 to 4% |
| Idle CPU after 30 s | about 12% | about 0.3% (same as motion off) |
| Animations running forever | 15 | 0 |
| JavaScript the popup loads | 108 KB, 14 files | 50 KB, 9 files |
| Stylesheet | 23 KB | 18 KB |
| Undo, 150 tabs | about 620 ms | about 500 ms |
| Apply, 150 tabs | about 320 ms | about 310 ms (Chrome moving the tabs) |
| Tick a box | 2.3 ms, lost keyboard focus | 0.9 ms, keeps it |

## Left for later

- Not yet tried in a real (non-test) Chrome.
