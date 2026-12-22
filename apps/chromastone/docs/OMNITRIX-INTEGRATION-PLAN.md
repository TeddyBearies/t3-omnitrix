# Chromastone in T3 Omnitrix: integration plan

Status (2026-12-22): the Connections card with install and walkthrough (tier 0) is built. It bundles the extension in
the app rather than downloading a release zip. Linking and control (tier 1) and the Web Store are not built.

## 1. The one decision that shapes everything

**Chromastone controls your real Chrome. It cannot run inside Omnitrix's own browser.**
Electron "does not support arbitrary Chrome extensions", loads only unpacked folders, and its supported-API list has no
`chrome.tabGroups` and only a partial `chrome.tabs` ([Electron docs](https://www.electronjs.org/docs/latest/api/extensions)).
The extension's whole job (Chrome tab groups) needs a real Chrome. So the app's role is **ship it, install it, link it,
control it, update it**, the same shape as the existing Jetray (Raycast) connection.

## 2. Where it lives in the app

**Settings → Omnitrix → Connections**, a new card under "Jetray for Raycast":
"Optional apps Omnitrix can work with. Nothing here is needed for the watch or the notch." fits it exactly.

```
┌ Chromastone for Chrome                                   [Linked] ┐
│ Group, name and clean up your Chrome tabs. Goop is the first form.
│ ───────────────────────────────────────────────────────────────── │
│  1 Get the extension      [ Install ]        v0.1.0  (update ↑)
│  2 Add it to Chrome       Open chrome://extensions → Developer mode → Load unpacked
│  3 Link to Omnitrix       [ Link Chrome ]     (phase 2)
│ ───────────────────────────────────────────────────────────────── │
│  Auto-tidy new tabs        ○──        (mirrors the popup, phase 2)
│  Duplicate tabs            Ask | Close | Ignore
│  [ Tidy my tabs now ]                                   Unlink     │
└────────────────────────────────────────────────────────────────────┘
```

States: **Not installed** (steps 1-2) → **Installed, not linked** → **Linked** (green badge, same as Jetray's "Linked").
The popup wears the logo's colours around Goop's green (see `src/popup/popup.css`). The card in the app stays in the app's
own style, with the Chromastone logo as its picture and the same pink for its border and step numbers.

## 3. How a user gets it

### A. Local, works today (no store, no account)
1. In the app: **Install** copies the extension to a stable folder (`~/.t3/omnitrix/extensions/chromastone`) and reveals it.
   Stable path matters: Chrome derives an unpacked extension's ID from its path unless the manifest has a `key`.
2. In Chrome: `chrome://extensions` → switch on **Developer mode** → **Load unpacked** → pick that folder → pin the icon.
3. To update: the app overwrites the folder, then the user clicks the reload arrow on the extension card.

Limits, verified in Chrome's docs: on macOS Chrome will not install from a local `.crx`; external installs there must come from
the Web Store ([alternative installation](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions)).
Branded Chrome 137+ also ignores `--load-extension`, so the app **cannot silently load it**. A guided 2-step flow is the ceiling.
Enterprise-policy self-hosting needs a managed Mac; not worth it for a personal machine.

### B. Chrome Web Store (recommended end state: **Unlisted** first)
Facts from the [publish](https://developer.chrome.com/docs/webstore/publish), [prepare](https://developer.chrome.com/docs/webstore/prepare),
[distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) and [review](https://developer.chrome.com/docs/webstore/review-process) docs:

| Step | What to do |
| --- | --- |
| Account | Register a developer account at the dashboard and pay the **one-time registration fee** (the register page does not state the amount; it has historically been $5, confirm at sign-up). The developer email cannot be changed afterwards. |
| Package | ZIP with `manifest.json` **at the ZIP root**; `description` ≤ 132 chars; every upload needs a higher `version`. Add `npm run pack` for this. |
| Listing assets | 128×128 icon (required), ≥1 screenshot at 1280×800 or 640×400 (up to 5; `docs/*.png` are a start), optional 440×280 small promo tile. |
| Privacy tab | **Single purpose:** "Group and tidy your open tabs." Justify each permission: `tabs` (read each tab's URL and title to group by site and topic; nothing leaves the device), `tabGroups` (create and name groups), `storage` (save your settings, undo history), `favicon` (show each tab's site logo in the popup; the extension sends nothing anywhere). Declare no remote code, no data collected. |
| Distribution | **Unlisted** = anyone with the URL can install, no search listing. The in-app **Install** button then simply opens that URL. **Private** = named testers only. Same review either way. |
| Review | "A few days, up to a few weeks." `tabs` is on Google's slower-review list, so expect the longer end. |
| Stable ID | Upload a draft without publishing → **Package** tab → *View public key* → paste it into `manifest.json` as `"key"`. Then the ID you develop with equals the store ID ([manifest key](https://developer.chrome.com/docs/extensions/reference/manifest/key)). Do this **before** writing native-messaging `allowed_origins`. |

**Blocker for a *public* listing: naming and IP.** Ben 10, Omnitrix and the alien names belong to Cartoon Network / WBD. I did not
read the store's Branding Guidelines or policies (not fetched). Safe path: keep it Unlisted for personal use, and rebrand before any
public listing. The names are single constants (`BRAND`, `FORMS`, manifest `name`).

## 4. How the app controls it

Three tiers. Ship tier 0, then add tier 1 only if the control is worth the extra permission.

| Tier | What it gives | Cost |
| --- | --- | --- |
| 0. Standalone | Card shows install steps, version, "Open Chrome". The extension keeps its own settings in `chrome.storage`. | No new extension permission. |
| 1. Linked (Native Messaging) | App shows real status ("Connected", last run), mirrors Auto-tidy / Duplicates / Emoji, and can trigger **Tidy now** from the watch, the notch or a system-wide hotkey. | Adds the `nativeMessaging` permission and a small host. |
| 2. Optional | Popup follows the app's theme; app shows a group summary. | Small. |

### Tier 1 design
- **Transport:** Chrome Native Messaging. The extension calls `chrome.runtime.connectNative('com.t3omnitrix.chromastone')`.
  Chrome launches the host and speaks UTF-8 JSON with a 32-bit length prefix; host→Chrome messages are capped at 1 MB
  ([native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)).
- **Link button** (like Jetray's `linkJetray`): the app writes the host manifest to
  `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.t3omnitrix.chromastone.json` with an **absolute** `path`,
  `"type": "stdio"` and `allowed_origins` listing the extension's ID(s). **No wildcards allowed**, so list the dev ID and the store ID
  (or pin one via `key`, §3B). **Unlink** deletes the file.
- **Host:** a tiny Node script run through the app's own runtime (Chrome starts it with a minimal environment, so don't rely on `PATH`).
  It relays messages to the local Omnitrix server.
- **Token:** do **not** reuse Jetray's token file for this. Mint a dedicated token with the narrowest scopes the server offers, store it
  `0600` like `jetray-link.json`, and never send it to the extension: only the host holds it.
- **Messages:** app→ext `settings.patch`, `quick` (the existing one-key tidy), `status`; ext→app `status` (version, last run, counts).
  Tab titles and URLs **never** leave Chrome unless the user opts in; status carries counts only.
- **Open question to check on a real machine:** whether Chrome shows an install-time warning for `nativeMessaging` (the docs page does not say).

### Settings map
| Setting | Where the user sets it | Stored in |
| --- | --- | --- |
| Install / update / version | Settings → Omnitrix → Connections → Chromastone card | App (copy of the folder) |
| Link / unlink | same card | App (host manifest + token file) |
| Auto-tidy, duplicates, emoji, group size | same card **and** the popup (gear) | `chrome.storage.local.settings` (app pushes patches over the link) |
| "Tidy my tabs now" | card button, a watch/notch wheel slot, optional global hotkey under **Settings → Omnitrix → Hotkeys** | Omnitrix dial/hotkey prefs |
| Chrome shortcuts (Alt+Shift+U / G) | `chrome://extensions/shortcuts` | Chrome |

## 5. Phased implementation (file-level)

Follow the repo's own rules: edit inside `.work/t3code`, then `pnpm mod:diff` → `pnpm mod:sync` → `pnpm mod:verify`. New UI goes in **new
small files** and old files get a **one-line** edit, because `check:changed` reports every pre-existing lint violation in a touched file.

### Phase 0: extension side (this repo; no app change)
- Add `"key"` to `manifest.json` after the draft-upload step; add `npm run pack` (zip with `manifest.json` at root, excludes `node_modules`, `test`, `docs`).
- Decide the final public name (see §3B) before the first upload.
- Done when: `npm test` 48/48, `npm run e2e` 15/15 (dark and light), the zip loads unpacked with the same ID.

### Phase 1: app card, tier 0
New files:
- `apps/chromastone-chrome/` (a copy of this project, sibling of `apps/jetray-raycast/`).
- `apps/web/src/components/settings/omnitrix/OmnitrixChromastoneSection.tsx` (the card body: steps, status, buttons).
- `apps/desktop/src/omnitrix/chromastoneInstaller.ts` (copy to the stable folder, reveal in Finder, open Chrome; pure path logic unit-tested).

One-line edits:
- `omnitrixFeatures.ts`: add `| "chromastone"` to the id union (next to `| "jetray"`, ~L278) and one registry entry after Jetray's (~L844), with `control: null` ("turned on by an action"), keywords `chrome, tabs, extension`.
- `OmnitrixSettingsPanel.tsx` `ConnectionsPage` (~L601): render `<FeatureCard feature={chromastone}>…` after the Jetray card.
- `apps/desktop/src/ipc/channels.ts` + `preload.ts`: `OMNITRIX_CHROMASTONE_INSTALL_CHANNEL`; register the handler with one line from `OmnitrixOverlayManager.ts`.
- `.github/workflows/release-omnitrix.yml`: also `gh release upload "$TAG" chromastone-chrome-<version>.zip`.

How the files reach the user's Mac: **download the zip from the GitHub release on click** (the app already depends on Releases). Bundling into
`Resources/` the way `open-design-headless` is (`packages/repackager/src/index.ts:626`) is possible but changes the repacker and its
`OMNITRIX_FEATURE_SPECS` markers, so leave it for later.

Tests: extend `omnitrixFeatures.test.ts` (registry shape), add a case to `OmnitrixSettingsPanel.browser.test.tsx` (card renders in all three states), unit-test the installer's path logic.

### Phase 2: link and control, tier 1
- Extension: add `nativeMessaging`, a `src/link.js` that connects lazily and routes `settings.patch` / `quick` / `status` to existing handlers (`saveSettings`, `quickRun`). The planner stays pure.
- App: `chromastoneLink.ts` (write/remove the host manifest, mint/remove the dedicated token, `isLinkedOnDisk()` like `isJetrayLinkedOnDisk`, ~L97), host script, `linkChromastone` / `unlinkChromastone` IPC mirroring Jetray's (~L1475), card toggles bound through the feature registry's `server`/`dial` bindings.
- Add a wheel slot `"tidy-browser-tabs"` to `OmnitrixSlotGlyphId` (and its loadout) and an optional entry on the Hotkeys page.
- Tests: host framing round-trip, host-manifest contents (`allowed_origins` exact, no wildcard), unlink removes the file and the token, extension-side `link.js` with a fake port.

### Phase 3: Web Store
Register, upload the draft to get the `key`, finish the Privacy tab, submit **Unlisted**, then point the card's **Install** at the store URL (keep the zip as the offline fallback).

## 6. Shipping it without breaking your running app
From your own notes: never quit or repack Omnitrix from a thread. Build and typecheck in a worktree, run `check:changed` with the `my-features` ref (recipe in memory),
then `update-omnitrix.sh --prepare` (safe from a thread), and **you** run `Install Omnitrix Update.command` to swap the app. Check that the repacker's
feature markers still match after the edit.

## 7. Risks and open questions
| Risk | Mitigation |
| --- | --- |
| IP on a public listing | Unlisted only, or rebrand first (§3B). |
| Chrome only | Brave, Edge and Arc use other native-messaging folders and stores; add per-browser paths later. |
| Detecting "installed" without a link | Only reliable via the link. Reading Chrome's profile `Preferences` is a fragile heuristic; show "Not detected" instead. |
| Multiple Chrome profiles | The extension is per profile; the host manifest is per Chrome install. Show which profile is linked. |
| `nativeMessaging` review friction | Tier 0 ships without it; the link is opt-in. |
| Host process environment | Run the host via the app's runtime with absolute paths; test with a clean `env -i`. |
