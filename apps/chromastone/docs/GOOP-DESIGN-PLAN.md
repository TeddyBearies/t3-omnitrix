# Goop design pass 2

## What it is now

No character in the popup. The header is one chunky blob of goo, shaped and shaded after Goop, with his saucer over it as
the scanner, pulling the goo up like a magnet. The saucer follows the show's: slate dome and tilted brim, amber ports in a
dark ring, a funnel and a nozzle. Under it, plain surfaces in the T3 Omnitrix app's type: groups and fixes as rows in one card, one
main button, and a three-section settings page. The Forms page and its locked entries are gone.

## Design rules

- **Uneven on purpose.** One spike leaning in, lumpy flanks, a bead on a neck, drips of different lengths with long sags
  between. Nothing is mirrored.
- **Tied to the saucer.** Ferrofluid spikes, floating beads and two dotted field lines under the nozzle. The spikes are
  their own layer, on the same clock as the saucer: it climbs, they stretch.
- **Lit from one side.** A lime crescent top-left and a shadow crescent bottom-right, both cut from the outline itself.
- **One loud thing.** Green belongs to the goo and the main button. Everything else is quiet.
- **Type follows the app.** San Francisco on macOS (Inter elsewhere), weights 500 to 700, no novelty lettering.

## Motion

| Moment | Motion |
|---|---|
| Popup opens | Goo pours up with a wobble, saucer flies in, the goo jumps up to it, one scan pass |
| Reading tabs | Ports travel round, spinner ring turns, beam sweeps, the spikes tug |
| Resting | The odd saucer bob (spikes follow), turn of the ports, drip or ripple, for 20 seconds, then still |
| Pointing at a group | Saucer ports and beam take its colour |
| Goop it | Droplets fly into the goo, it braces, springs back and grows |
| Result | One chip per new group pops in |

Reduced motion turns all of it off.

## Measured, old popup and new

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

- The toolbar icon is still the earlier Goop face.
- Not yet tried in a real (non-test) Chrome.
