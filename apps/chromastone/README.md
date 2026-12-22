# Chromastone — an Omnitrix for your browser

<img src="docs/preview.png" width="300" align="right" alt="The Chromastone popup: Goop offering to reshape your tabs into groups" />

**Chromastone** is a Chrome extension built like an Omnitrix: each *form* is a power for your browser. The first one,
**Goop**, is a tab fixer: it reads your window, then groups, names and cleans up your tabs.

## Why "Chromastone"?

In Ben 10, **Chromastone** is a Crystalsapien from Petropia that absorbs energy and sends it back out stronger. The name
also starts with *Chrome*, the browser this lives in, and Chrome's tab groups are colour-coded.
The first form is **Goop**, the slime from Viscosia who comes apart and reshapes himself: exactly what a tab
fixer does to your tabs. To rename the whole thing, change `"name"` in `manifest.json` and the header in `src/popup/popup.html`.

## Install

### From T3 Omnitrix

Open **Settings → Omnitrix → Connections → Chromastone for Chrome**.

1. **Set up Chromastone** copies the extension to `~/.t3/omnitrix/extensions/chromastone`, opens Chrome's extensions
   page and shows the folder in Finder. Nothing is downloaded.
2. In Chrome, switch on **Developer mode**, then drag that folder onto the page. (The folder is hidden from Chrome's file
   picker: in **Load unpacked**, press ⌘⇧G and paste the path instead.)
3. Pin the icon and click it.

To update, press **Update** in the app, then the round arrow on Chromastone's card in Chrome.

The app carries its own copy of these files. After changing the extension, regenerate it:
`node tools/omnitrix-bundle.mjs <app source>/apps/desktop/src/omnitrix/chromastoneBundle.generated.ts`.

### From this folder

1. Open `chrome://extensions` and switch on **Developer mode**.
2. **Load unpacked** and choose this folder (`apps/chromastone`).
3. Pin the icon. Click it, or press **Alt+Shift+U**.

Shortcuts can be changed at `chrome://extensions/shortcuts`. No build step. It needs Chrome 121 or newer.

## Using Goop

Open the popup. It scans right away and shows what it *would* do, before touching anything:

- Each proposed group has a checkbox, an editable name, a reason, and a list of the tabs inside (▾).
- **Fixes** appear as rows under the groups, each with its own box: close duplicate tabs, close blank tabs, name unnamed groups.
- **Goop it** (or press Enter) applies it. **Undo** puts everything back: groups, tab order, and any tabs it closed.
- **Alt+Shift+G** does a one-key tidy of the current window with no preview. It never closes tabs unless you set duplicates to "Close".
- Turn on **Auto-tidy** in settings (⚙) to have new tabs quietly filed into the group they belong to. Tabs you drag out of a group are remembered and left alone.

### How it decides

Everything runs on your machine; nothing is sent anywhere. For each tab it works out the site, the kind of site (a built-in
list of 450+ sites plus keyword fallbacks for unknown ones), what the page is *about* (title, URL path, search query), and
how it was opened. Then, in order:

1. **Your groups first.** A loose tab that clearly matches a group you already made joins it. A group named after a site
   only takes that site; a group named "Dev" takes any dev tab; a group named "Lisbon trip" takes tabs mentioning Lisbon.
2. **GitHub / GitLab projects** with three or more tabs open become one group named after the repo.
3. **Search sessions**: a search plus the tabs you opened from its results, named after the query.
4. **One subject across different sites**: a "Tokyo" group made of a Google Doc, a hotel search, a YouTube video and a
   Reddit thread. Shared words must be distinctive; two tabs need two independent shared terms, so one coincidental word
   ("I *built* a…" / "*Built*-in functions") never makes a group.
5. **Categories** (Dev, Watch, Shop, News, Social, ...). A big category splits into per-site groups when that gives a cleaner result.
6. **Related leftovers pool**: a lone Gmail and a lone Slack become "Comms".
7. **Anything without a partner stays loose.** One tab is never a group.

Names are short, never repeat within a window, and colors are unique per window. (Emoji in names is opt-in; see Settings.)

### Safety

- Pinned tabs are never grouped or closed. The tab you are looking at is never closed or collapsed away.
- Undo is a full snapshot taken before the first change.
- Duplicates are detected on a normalized URL (tracking parameters, `www`, fragments and trailing slashes ignored; YouTube
  timestamps and Google result parameters ignored). Playing tabs are never closed.
- Only verifiably empty blank tabs are closed. An `about:blank` tab with a title is left alone.
- **Big Chill** (off until you switch it on in Settings) puts tabs you haven't looked at for an hour to sleep, to free their memory. They
  stay where they are and reload when clicked. The tab you are on, pinned tabs, tabs playing sound and meeting sites stay awake.
  Something typed into a page but not sent can be lost when it reloads, so pin a tab you are halfway through.
- Permissions are the minimum: `tabs` (read each tab's URL and title), `tabGroups`, `storage`, `alarms` (Big Chill's timer), and `favicon` (the popup asks Chrome for each
  site's logo, the same icon your tab strip shows). No host permissions and no content scripts; the extension itself never makes a network request.

## Settings

Join groups you already have · Re-sort tabs already in groups (off by default, so your own groups stay as they are) ·
Smallest group (2 or 3) · Emoji in names · Collapse afterwards · Big Chill · Duplicates (Ask / Close / Ignore) · Close blank tabs ·
Name unnamed groups · Park stale tabs (collapse tabs untouched for 3/7/14 days) · Auto-tidy.

## The look

Two pieces of supplied artwork, used as they are, live in `src/art/`:

- `chromastone.svg` is the logo (toolbar icons, header, the Omnitrix card). The popup's shell takes its armour violets,
  crystal pink and cut corners from it.
- `goop.svg` gives Goop his outline and face. The popup draws him rising out of the slime as one piece with it, under the
  animated saucer (drawn in `art.js` in place of the file's projector).

Goop's part stays green: under him is one blob of slime (drawn in `src/popup/art.js`) with a flame-shaped spike, lumpy
flanks and uneven finger drips, then the group ticks and **Goop it**. Type follows the T3 Omnitrix app.

- **It moves like slime.** The saucer flies in, grips him and drags him about; he is on a spring under it, so he stretches, leans
  and wobbles after it. Drag the saucer yourself and he follows. Press **Goop it** and the pool braces, catches droplets in
  your group colours and springs back. The saucer's lights take the colour of the group you point at.
- **The run shows itself.** Afterwards the goo grows and holds one chip per group it made.
- **The goo meter** shows every tab as a slice, in the colour Chrome will give its group. Hover a row and its slice lights up.
- **Costs next to nothing to leave open.** No animation runs forever once your tabs are read, gestures stop after 20 seconds
  without you, and reduced motion turns all of it off.

<img src="docs/preview.png" width="250" alt="Reviewing a plan" /> <img src="docs/done.png" width="250" alt="After reshaping" /> <img src="docs/preview-light.png" width="250" alt="Light mode" />

<img src="docs/scanning.png" width="250" alt="Goop reading the tabs" /> <img src="docs/settings.png" width="250" alt="Settings" />

Chrome tab-group titles are plain text, so they carry **no emoji by default**. If you like a glyph on collapsed groups, turn on
**Settings → Emoji in group names**.

How it would plug into the app (a card under **Settings → Omnitrix → Connections**, how it is downloaded, controlled and
published to the Chrome Web Store) is planned in [docs/OMNITRIX-INTEGRATION-PLAN.md](docs/OMNITRIX-INTEGRATION-PLAN.md).

## Development

```sh
pnpm install       # from the repo root; only needed for tests and icon generation
npm test           # 50 unit tests incl. a 200-session fuzz run and a 1,500-tab performance check
npm run e2e        # loads the real extension into an isolated Chromium and drives it (17 scenarios, then one that puts real tabs to sleep)
E2E_SCHEME=light npm run e2e   # the same run with the OS in light mode (the popup follows it)
npm run icons      # regenerate icons/ from src/art/chromastone.svg
npm run pack       # dist/chromastone-<version>.zip, ready for the Chrome Web Store or an Omnitrix release
node tools/demo-plan.mjs trip   # print what Goop would do for a sample session
```

```
manifest.json
src/background.js          service worker: scan / apply / undo, shortcut, auto-tidy
src/core/plan.js           the planner (pure, no chrome.* calls)
src/core/{analyze,taxonomy,topics,text,url}.js
src/core/apply.js          the only code that changes tabs: snapshot, apply, undo
src/popup/                 the goo and Goop (art.js), how they move (motion.js), goo meter data, site logos, icons
src/art/                   chromastone.svg and goop.svg, the artwork as supplied
test/                      unit tests, fixtures, and test/e2e
```

The planner is pure on purpose: it takes tabs and groups and returns a JSON plan, so it is testable in Node without a browser.

The e2e test needs a Chromium that accepts `--load-extension`. Branded Google Chrome 137+ ignores that flag, so the test
uses Playwright's Chromium / Chrome for Testing (`CHROME_BIN` overrides the auto-detected binary). It runs in a throwaway profile and never touches your real Chrome.

## A note on the names

This is a fan project for personal use. *Ben 10*, the Omnitrix and the alien names belong to Cartoon Network / Warner Bros.
Discovery. If you ever publish it (for example to the Chrome Web Store), rebrand the name, icon and character names first.
