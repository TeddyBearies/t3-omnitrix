// End-to-end test: loads the real extension into a real (isolated) Chromium and drives it.
//   node test/e2e/run.mjs            (E2E_OUT=<dir> to keep screenshots somewhere specific)
//
// Every hostname is mapped to a local server, so tabs have realistic URLs (github.com, youtube.com...)
// and titles without touching the network. Uses its own throwaway profile, never your real Chrome.

import http from 'node:http';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { findChrome } from '../../tools/chrome.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.E2E_OUT || mkdtempSync(join(tmpdir(), 'chromastone-e2e-out-'));
mkdirSync(OUT, { recursive: true });
const PROFILE = mkdtempSync(join(tmpdir(), 'chromastone-e2e-profile-'));

/* ------------------------------------------------------------ fake web */

const titles = new Map();
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const keyOf = (url) => {
  const u = new URL(url);
  return `${u.host}${u.pathname}${u.search}`;
};
const page = (url, title) => {
  titles.set(keyOf(url), title);
  return url;
};

const hueOf = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const server = http.createServer((req, res) => {
  const host = req.headers.host || '';
  if (req.url === '/favicon.ico') return res.writeHead(404).end();
  const title = titles.get(`${host}${req.url}`) || host;
  const hue = hueOf(host.split(':')[0]);
  const icon = encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' rx='4' fill='hsl(${hue} 70% 50%)'/><text x='8' y='12' font-size='10' font-family='sans-serif' text-anchor='middle' fill='white'>${esc(host[0] || '?').toUpperCase()}</text></svg>`,
  );
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset=utf-8><title>${esc(title)}</title><link rel=icon href="data:image/svg+xml,${icon}"><h1>${esc(title)}</h1>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

/* ------------------------------------------------------------- browser */

const context = await chromium.launchPersistentContext(PROFILE, {
  executablePath: findChrome(),
  headless: true,
  colorScheme: process.env.E2E_SCHEME === 'light' ? 'light' : 'dark', // the popup follows the OS theme
  viewport: { width: 1100, height: 700 },
  deviceScaleFactor: Number(process.env.E2E_SCALE || 1), // 2 for the README's screenshots
  args: [
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    `--host-resolver-rules=MAP * 127.0.0.1:${PORT}`,
    '--no-first-run',
    '--no-default-browser-check',
  ],
});

let failures = 0;
const results = [];
let driver; // the popup page, set once the browser is up
const ONLY = process.env.E2E_ONLY; // e.g. E2E_ONLY=A1 runs just the scenarios whose name starts with it
async function scenario(name, fn) {
  if (ONLY && !name.startsWith(ONLY)) return;
  try {
    await fn();
    results.push(`  ✔ ${name}`);
  } catch (err) {
    failures++;
    // Say what state the browser was in; a hung page looks very different from a wrong answer.
    const probe = await Promise.race([
      driver?.evaluate(() => ({ state: document.readyState, groups: document.querySelectorAll('.group').length, goop: document.querySelector('.goop')?.getAttribute('class') })),
      new Promise((r) => setTimeout(() => r('popup page did not answer within 3s'), 3000)),
    ]).catch((e) => `probe failed: ${e.message}`);
    results.push(`  ✘ ${name}\n      ${String(err.message).split('\n').join('\n      ')}\n      popup: ${JSON.stringify(probe)}; tabs open: ${context.pages().length}`);
  }
}

try {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const POPUP = `chrome-extension://${extId}/src/popup/popup.html`;

  // Chrome may idle the service worker between steps, so drive the chrome.* APIs from the extension page instead.
  const snapshot = () =>
    driver.evaluate(async () => {
      const [tabs, groups] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({})]);
      return {
        tabs: tabs.map((t) => ({ id: t.id, url: t.url, title: t.title, groupId: t.groupId, index: t.index, pinned: t.pinned, active: t.active })),
        groups: groups.map((g) => ({ id: g.id, title: g.title, color: g.color, collapsed: g.collapsed })),
      };
    });

  const call = (fn, ...args) => driver.evaluate(fn, ...args);
  const settled = async (timeout = 10000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const s = await snapshot();
      if (s.tabs.every((t) => t.url)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('tabs never finished loading');
  };

  // Reset: close every tab except the popup driver, forget groups, restore default settings.
  const popup = await context.newPage();
  driver = popup;
  popup.on('pageerror', (e) => console.log('[popup pageerror]', e.message));
  popup.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log(`[popup ${m.type()}]`, m.text()));
  await popup.setViewportSize({ width: 380, height: 600 }); // Chrome's popup cap
  await popup.goto(POPUP);
  // Emoji in Chrome group titles is opt-in in the product, so most scenarios (which assert titles like "💻 Dev") turn it on.
  // Pass `emoji: undefined` through `resetClean()` to get the real defaults.
  async function reset(settings = {}) {
    const pages = context.pages().filter((p) => p !== popup);
    for (const p of pages) await p.close().catch(() => {});
    await call(async (s) => {
      await chrome.storage.local.set({ settings: s });
      await chrome.storage.session.clear();
    }, { emoji: true, ...settings });
  }

  /** Real defaults: no stored settings at all. */
  async function resetClean() {
    await reset();
    await call(() => chrome.storage.local.remove('settings'));
  }

  async function open(list) {
    for (const [url, title] of list) {
      const p = await context.newPage();
      page(url, title);
      await p.goto(url, { waitUntil: 'load' });
    }
  }

  const memberUrls = (snap, groupTitle) => {
    const g = snap.groups.find((x) => x.title === groupTitle);
    assert.ok(g, `group "${groupTitle}" exists (have: ${snap.groups.map((x) => JSON.stringify(x.title)).join(', ') || 'none'})`);
    return snap.tabs.filter((t) => t.groupId === g.id).map((t) => new URL(t.url).host + new URL(t.url).pathname);
  };

  // The ring animates its arcs in; let it settle so screenshots show the finished picture.
  const shot = async (name) => {
    await popup.waitForTimeout(900);
    await popup.screenshot({ path: join(OUT, name) });
  };
  const fits = async (what) => {
    const h = await popup.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(h <= 600, `${what} must fit Chrome's 600px popup (was ${h}px)`);
  };

  async function openPopup() {
    // 'domcontentloaded': logos may still be arriving, and that must never gate the popup being usable.
    await popup.bringToFront(); // as a real popup is; a busy machine can starve a background tab's load
    await popup.goto(POPUP, { waitUntil: 'domcontentloaded' });
    await popup.waitForFunction(() => {
      const p = document.querySelector('#panel');
      return p && p.children.length > 0 && !p.querySelector('.skeleton');
    }, null, { timeout: 10000 });
  }

  /* ------------------------------------------------------ scenario A */

  const DEV = [
    ['http://github.com/facebook/react', 'GitHub - facebook/react: The library for web and native user interfaces'],
    ['http://github.com/facebook/react/issues/28000', 'Bug: useEffect fires twice · Issue #28000 · facebook/react'],
    ['http://github.com/facebook/react/pull/29000', 'Fix hydration warning · Pull Request #29000 · facebook/react'],
    ['http://stackoverflow.com/questions/1/how-to-fix-useeffect-running-twice', 'How to fix useEffect running twice - Stack Overflow'],
    ['http://developer.mozilla.org/en-US/docs/Web/API/AbortController', 'AbortController - Web APIs | MDN'],
    ['http://stackoverflow.com/questions/2/typescript-generic-constraints', 'TypeScript generic constraints - Stack Overflow'],
    ['http://www.youtube.com/watch?v=111', 'Lofi hip hop radio - YouTube'],
    ['http://www.youtube.com/watch?v=222', 'How a CPU works - YouTube'],
    ['http://www.youtube.com/watch?v=333', 'The history of Rome - YouTube'],
    ['http://www.youtube.com/watch?v=111&utm_source=share', 'Lofi hip hop radio - YouTube'],
    ['http://www.nytimes.com/2026/12/10/world/story.html', 'World news - The New York Times'],
    ['http://www.theguardian.com/world/2026/dec/10/story', 'The Guardian world news'],
    ['http://x.com/home', 'Home / X'],
    ['http://www.linkedin.com/feed/', 'Feed | LinkedIn'],
    ['http://mail.google.com/mail/u/0/', 'Inbox (12) - Gmail'],
  ];

  let beforeA;
  await scenario('A1  popup previews a plan for a messy window', async () => {
    await reset();
    await context.newPage(); // an empty tab (about:blank) for the blank-tab fixer to find
    await open(DEV);
    // pin Gmail
    await call(async () => {
      const [t] = await chrome.tabs.query({ url: '*://mail.google.com/*' });
      await chrome.tabs.update(t.id, { pinned: true });
    });
    beforeA = await snapshot();
    await openPopup();
    const names = await popup.$$eval('.group input.name', (els) => els.map((e) => e.value));
    for (const want of ['react', 'Dev', 'YouTube', 'News', 'Social']) assert.ok(names.includes(want), `preview lists "${want}" (got ${names.join(', ')})`);
    const fixText = await popup.$eval('.fixes', (e) => e.textContent);
    assert.match(fixText, /Close 1 duplicate tab/);
    assert.match(fixText, /Close 1 blank tab/); // the browser's initial about:blank
    await fits('plan view');
    const transform = await popup.$eval('#apply', (b) => b.getBoundingClientRect().bottom);
    assert.ok(transform <= 600, `the Transform button is visible without scrolling (bottom at ${Math.round(transform)}px)`);
    await shot('01-preview.png');
  });

  await scenario('A2  Transform applies real Chrome tab groups with names, emoji and colors', async () => {
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    const snap = await snapshot();
    assert.deepEqual(memberUrls(snap, '💻 react').sort(), ['github.com/facebook/react', 'github.com/facebook/react/issues/28000', 'github.com/facebook/react/pull/29000']);
    assert.equal(memberUrls(snap, '💻 Dev').length, 3);
    assert.equal(memberUrls(snap, '🎬 YouTube').length, 3, 'duplicate YouTube tab closed, 3 remain');
    assert.equal(memberUrls(snap, '📰 News').length, 2);
    assert.equal(memberUrls(snap, '👥 Social').length, 2);
    const colors = snap.groups.map((g) => g.color);
    assert.equal(new Set(colors).size, colors.length, 'colors are unique per window');
    const gmail = snap.tabs.find((t) => t.url.includes('mail.google.com'));
    assert.ok(gmail.pinned && gmail.groupId === -1, 'pinned Gmail untouched');
    assert.ok(!snap.tabs.some((t) => t.url === 'about:blank'), 'blank tab closed');
    assert.equal(snap.tabs.filter((t) => t.url.includes('youtube.com')).length, 3);
    await shot('02-applied.png');
  });

  await scenario('A3  tabs of a group sit together, same-site tabs adjacent', async () => {
    const snap = await snapshot();
    for (const g of snap.groups) {
      const idx = snap.tabs.filter((t) => t.groupId === g.id).map((t) => t.index).sort((a, b) => a - b);
      assert.equal(idx[idx.length - 1] - idx[0], idx.length - 1, `group ${g.title} is contiguous`);
    }
    const dev = snap.tabs.filter((t) => snap.groups.find((g) => g.title === '💻 Dev' && g.id === t.groupId)).sort((a, b) => a.index - b.index);
    const hosts = dev.map((t) => new URL(t.url).host);
    assert.equal(hosts.join(), 'developer.mozilla.org,stackoverflow.com,stackoverflow.com', 'same-site tabs were pulled together (SO, MDN, SO -> MDN, SO, SO)');
  });

  await scenario('A4  Undo restores the original groups (none), closed tabs and order', async () => {
    await popup.click('.notice .link-btn:has-text("Undo")');
    await popup.waitForSelector('.group, .notice:not(.ok)', { timeout: 10000 });
    await settled(); // reopened tabs have an empty url until they finish loading
    const after = await snapshot();
    assert.equal(after.groups.length, 0, 'groups gone');
    const urls = (s) => s.tabs.filter((t) => t.url !== POPUP).map((t) => t.url);
    assert.equal(urls(after).length, urls(beforeA).length, 'closed tabs reopened');
    assert.deepEqual(urls(after), urls(beforeA), 'original order restored');
    assert.ok(after.tabs.find((t) => t.url.includes('mail.google.com')).pinned, 'pin kept');
  });

  /* ------------------------------------------------------ scenario B */

  await scenario('B   unnamed groups get a name; named groups are left alone; undo restores', async () => {
    await reset();
    await open([
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
      ['http://github.com/a/b', 'a/b'],
      ['http://github.com/a/c', 'a/c'],
    ]);
    await call(async () => {
      const tabs = await chrome.tabs.query({});
      const yt = tabs.filter((t) => t.url.includes('youtube')).map((t) => t.id);
      const gh = tabs.filter((t) => t.url.includes('github')).map((t) => t.id);
      await chrome.tabs.group({ tabIds: yt }); // no title
      const g = await chrome.tabs.group({ tabIds: gh });
      await chrome.tabGroups.update(g, { title: 'my stuff', color: 'red' });
    });
    await openPopup();
    assert.match(await popup.$eval('.fixes', (e) => e.textContent), /Name 1 unnamed group/);
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    let snap = await snapshot();
    assert.ok(snap.groups.some((g) => g.title === '🎬 YouTube'), 'unnamed group named');
    assert.ok(snap.groups.some((g) => g.title === 'my stuff'), 'user group untouched');
    await popup.click('.notice .link-btn:has-text("Undo")');
    await popup.waitForSelector('.fixes'); // after undo the popup rescans and offers the naming fix again
    snap = await snapshot();
    assert.ok(snap.groups.some((g) => g.title === ''), 'name removed again by undo');
    assert.ok(snap.groups.some((g) => g.title === 'my stuff'));
  });

  /* ------------------------------------------------------ scenario C */

  await scenario('C   a loose tab joins the matching group you already have', async () => {
    await reset();
    await open([
      ['http://github.com/a/b', 'a/b'],
      ['http://github.com/a/c', 'a/c'],
      ['http://github.com/x/y/issues', 'Issues · x/y'],
      ['http://example.com/unrelated', 'Unrelated page'],
    ]);
    await call(async () => {
      const tabs = (await chrome.tabs.query({})).filter((t) => t.url.includes('github.com/a/'));
      const g = await chrome.tabs.group({ tabIds: tabs.map((t) => t.id) });
      await chrome.tabGroups.update(g, { title: 'GitHub', color: 'blue' });
    });
    await openPopup();
    assert.match(await popup.$eval('.group .why', (e) => e.textContent), /Matches your group/);
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    const snap = await snapshot();
    assert.equal(memberUrls(snap, 'GitHub').length, 3);
    assert.equal(snap.groups.length, 1, 'no extra group created');
  });

  /* ------------------------------------------------------ scenario D */

  await scenario('D   editing a name and unchecking a group in the preview is honoured', async () => {
    await reset();
    await open([
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
      ['http://www.nytimes.com/a', 'A - The New York Times'],
      ['http://www.theguardian.com/b', 'B - The Guardian'],
    ]);
    await openPopup();
    const ytCard = popup.locator('.group', { has: popup.locator('input.name[value="YouTube"]') });
    await ytCard.locator('input.name').fill('Chill videos');
    await popup.locator('.group', { has: popup.locator('input.name[value="News"]') }).locator('.check').uncheck();
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    const snap = await snapshot();
    assert.ok(snap.groups.some((g) => g.title === '🎬 Chill videos'), 'renamed group created');
    assert.ok(!snap.groups.some((g) => g.title.includes('News')), 'unchecked group skipped');
  });

  /* ------------------------------------------------------ scenario E */

  await scenario('E   settings: emoji off, min size 3, collapse after', async () => {
    await reset({ emoji: false, minGroupSize: 3, collapseAfter: true });
    await open([
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
      ['http://www.youtube.com/watch?v=3', 'Three - YouTube'],
      ['http://www.nytimes.com/a', 'A - The New York Times'],
      ['http://www.theguardian.com/b', 'B - The Guardian'],
    ]);
    await openPopup();
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    const snap = await snapshot();
    assert.deepEqual(snap.groups.map((g) => g.title), ['YouTube'], 'no emoji, and the 2-tab news pair is below the minimum');
    assert.equal(snap.groups[0].collapsed, true, 'collapsed afterwards');
  });

  /* ------------------------------------------------------ scenario F */

  await scenario('F   auto-tidy files new tabs into your group, and respects tabs you pull out', async () => {
    await reset({ autoTidy: true });
    await open([
      ['http://github.com/a/b', 'a/b'],
      ['http://github.com/a/c', 'a/c'],
    ]);
    await call(async () => {
      const tabs = (await chrome.tabs.query({})).filter((t) => t.url.includes('github.com'));
      const g = await chrome.tabs.group({ tabIds: tabs.map((t) => t.id) });
      await chrome.tabGroups.update(g, { title: 'GitHub', color: 'blue' });
    });
    await open([['http://github.com/a/d', 'a/d']]);
    await popup.bringToFront(); // new tab must not be the active one
    await popup.waitForTimeout(4500);
    let snap = await snapshot();
    const diag = JSON.stringify({
      optedOut: await call(() => chrome.storage.session.get('optedOut')),
      settings: await call(() => chrome.storage.local.get('settings')),
      tabs: snap.tabs.map((t) => [t.id, t.url.replace(/^https?:\/\//, ''), t.groupId, t.active]),
    });
    assert.equal(memberUrls(snap, 'GitHub').length, 3, `new GitHub tab joined automatically ${diag}`);

    // Pull it out; auto-tidy must leave it alone even after it changes.
    const pulled = snap.tabs.find((t) => t.url.endsWith('/a/d'));
    await call((id) => chrome.tabs.ungroup(id), pulled.id);
    await popup.waitForTimeout(300);
    await call((id) => chrome.tabs.reload(id), pulled.id);
    await popup.waitForTimeout(4500);
    snap = await snapshot();
    assert.equal(snap.tabs.find((t) => t.id === pulled.id).groupId, -1, 'stays out');
  });

  /* ------------------------------------------------------ scenario G */

  await scenario('G   quick run (the keyboard shortcut path) groups without closing tabs', async () => {
    await reset();
    await open([
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
      ['http://www.youtube.com/watch?v=2&utm_medium=x', 'Two - YouTube'],
    ]);
    await popup.bringToFront();
    const before = (await snapshot()).tabs.length;
    const res = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'quick' }));
    assert.ok(!res.error, res.error);
    const snap = await snapshot();
    assert.equal(snap.tabs.length, before, 'no tab closed: duplicates are only closed when you opt in');
    assert.equal(memberUrls(snap, '🎬 YouTube').length, 3);
  });

  /* ------------------------------------------------------- visuals */

  await scenario('H   the goo sums up the plan, the meter matches the groups, and nothing keeps animating', async () => {
    await reset();
    await open([
      ['http://github.com/a/b', 'a/b'],
      ['http://github.com/a/c', 'a/c'],
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
      ['http://www.nytimes.com/2026/12/10/world/story.html', 'World news - The New York Times'],
    ]);
    await openPopup();

    assert.ok((await popup.$('.hero .goo-art')) && (await popup.$('.hero .mascot .goop-art #slime')), 'the goo and Goop are on the hero');
    await popup.waitForFunction(() => document.querySelector('.brand .logo')?.naturalWidth > 0); // the logo file loads
    assert.equal(await popup.$eval('.brand .form', (e) => e.textContent), 'Goop');
    // The popup has to cost nothing to leave open: once it has read the tabs, no animation may run forever.
    const forever = () => popup.evaluate(() => document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations === Infinity).map((a) => a.animationName));
    assert.deepEqual(await forever(), []);
    assert.equal(await popup.$eval('#say-big', (e) => e.textContent), '4 tabs');
    assert.equal(await popup.$eval('#say-sub', (e) => e.textContent), 'into 2 groups');

    // The meter is the plan: one slice per proposed group, plus one for what stays loose.
    const slices = await popup.$$eval('.meter .seg', (els) => els.map((e) => e.dataset.seg));
    const groups = await popup.$$eval('.group', (els) => els.map((e) => e.dataset.id));
    for (const id of groups) assert.ok(slices.includes(id), `group ${id} has a slice of the meter`);
    assert.ok(slices.includes('rest'), 'tabs left alone have a slice too');

    // Hover a row -> its slice lights up; hover a slice -> its row lights up.
    const first = groups[0];
    await popup.hover(`.group[data-id="${first}"]`);
    assert.ok(await popup.$eval(`.seg[data-seg="${first}"]`, (e) => e.classList.contains('hl')), 'hovering a row highlights its slice');
    await shot('03a-hover.png');
    await popup.mouse.move(5, 5);
    assert.ok(!(await popup.$eval(`.seg[data-seg="${first}"]`, (e) => e.classList.contains('hl'))), 'highlight clears on leave');
    await popup.hover(`.seg[data-seg="${first}"]`);
    assert.ok(await popup.$eval(`.group[data-id="${first}"]`, (e) => e.classList.contains('hl')), 'hovering a slice highlights its row');
    await popup.mouse.move(5, 5);

    // Unticking a group fades its slice and changes what Goop says he will do.
    await popup.click(`.group[data-id="${first}"] .check`);
    assert.ok(await popup.$eval(`.seg[data-seg="${first}"]`, (e) => e.classList.contains('off')), 'a switched-off group is drawn faint');
    assert.equal(await popup.$eval('#say-sub', (e) => e.textContent), 'into 1 group');
    assert.match(await popup.$eval('#apply', (e) => e.textContent), /group 2 tabs/);
    await popup.click(`.group[data-id="${first}"] .check`);

    // A box ticked from the keyboard keeps the keyboard: the list is updated in place, not rebuilt.
    await popup.focus(`.group[data-id="${first}"] .check`);
    await popup.keyboard.press('Space');
    assert.ok(await popup.$eval(`.group[data-id="${first}"] .check`, (e) => e === document.activeElement && !e.checked));
    await popup.keyboard.press('Space');

    // Enter does the main thing, and the result takes the stage with a happy Goop.
    await popup.evaluate(() => document.activeElement?.blur());
    await popup.keyboard.press('Enter');
    await popup.waitForSelector('.notice.ok');
    assert.ok(await popup.$eval('#app', (e) => e.classList.contains('stage')), 'results take the stage');
    assert.ok(await popup.$eval('.goop', (e) => e.classList.contains('happy')), 'Goop is pleased');
    assert.equal(await popup.$eval('#say-big', (e) => e.textContent), 'Goop’d!');
    assert.deepEqual(await popup.$$eval('.made li span', (els) => els.map((e) => e.textContent).sort()), (await snapshot()).groups.map((g) => g.title.replace(/^\P{L}+/u, '')).sort(), 'the goo shows the groups it made');
    assert.deepEqual(await forever(), []);
    await fits('result stage');
  });

  await scenario('I   settings view opens from true defaults, a toggle persists, and the plan is rebuilt on close', async () => {
    await resetClean();
    await open([
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
    ]);
    await openPopup();
    await popup.click('#btn-settings');
    await popup.waitForSelector('.page-scroll');
    await fits('settings view');
    await shot('04-settings.png');
    await popup.click('label.setting:has-text("Emoji in group names") .switch');
    await popup.click('#btn-settings');
    await popup.waitForSelector('.group');
    const stored = await call(() => chrome.storage.local.get('settings'));
    assert.equal(stored.settings.emoji, true, 'the toggle turned emoji on (it is off by default)');
    assert.ok((await popup.$$eval('.group .emoji', (e) => e.length)) > 0, 'preview reflects the setting');
  });

  await scenario('J   both keyboard shortcuts are registered, with the permissions we need and no more', async () => {
    const info = await call(async () => ({
      commands: await chrome.commands.getAll(),
      manifest: chrome.runtime.getManifest(),
    }));
    const names = info.commands.map((c) => c.name);
    assert.ok(names.includes('organize-now') && names.includes('_execute_action'), `commands: ${names}`);
    assert.deepEqual([...info.manifest.permissions].sort(), ['alarms', 'favicon', 'storage', 'tabGroups', 'tabs']);
    assert.equal(info.manifest.host_permissions, undefined, 'no host permissions: the extension never reads page content');
    assert.equal(info.manifest.content_scripts, undefined);
  });

  await scenario('K   empty, error and expanded-group states render, fit and stay readable', async () => {
    // Empty: one lonely tab, nothing to do.
    await reset();
    await open([['http://github.com/a/b', 'a/b']]);
    await openPopup();
    assert.match(await popup.$eval('#panel', (e) => e.textContent), /Nothing to tidy/);
    assert.equal(await popup.$eval('#say-big', (e) => e.textContent), 'All tidy');
    await fits('empty state');
    await shot('05-empty.png');

    // Error: the worker answers with an error; the popup must say so and offer Retry.
    await popup.addInitScript(() => {
      const real = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (m) => {
        if (m.type === 'scan' && sessionStorage.getItem('slowScan') === '1') await new Promise((r) => setTimeout(r, 2500));
        return m.type === 'scan' && sessionStorage.getItem('forceScanError') === '1' ? { error: 'Could not read your tabs' } : real(m);
      };
    });
    await popup.evaluate(() => sessionStorage.setItem('forceScanError', '1'));
    await popup.goto(POPUP);
    await popup.waitForSelector('.notice.err');
    assert.match(await popup.$eval('.notice.err', (e) => e.textContent), /Could not read your tabs/);
    await fits('error state');
    await shot('06-error.png');
    assert.ok(await popup.$eval('.goop', (e) => e.classList.contains('stuck')), 'Goop looks stuck');
    assert.equal(await popup.$eval('#meter', (e) => e.hidden), true, 'no empty meter on an error');
    await popup.evaluate(() => sessionStorage.removeItem('forceScanError'));

    // Reading: the saucer hunts over him while the tabs are read.
    await popup.evaluate(() => sessionStorage.setItem('slowScan', '1'));
    await popup.goto(POPUP, { waitUntil: 'domcontentloaded' });
    await popup.waitForSelector('.goop.scanning');
    assert.equal(await popup.$eval('#say-big', (e) => e.textContent), 'Sniffing…');
    await shot('10-scanning.png');
    await popup.evaluate(() => sessionStorage.removeItem('slowScan'));
    await popup.waitForSelector('.goop:not(.scanning)');

    // Expanded group with a very long tab title and a long custom name: nothing may overflow sideways.
    await reset();
    await open([
      ['http://www.youtube.com/watch?v=1', 'An extremely long video title that keeps going and going well past the edge of the popup - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Second - YouTube'],
    ]);
    await openPopup();
    await popup.click('.group .expand');
    await popup.waitForSelector('.group .tabs');
    await fits('expanded group');
    const sideways = await popup.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(sideways, false, 'no horizontal overflow');
    await shot('07-expanded.png');
  });

  await scenario('L   by default Chrome group titles have no emoji, and the preview uses real icons', async () => {
    await resetClean();
    await open([
      ['http://github.com/facebook/react', 'GitHub - facebook/react'],
      ['http://github.com/facebook/jest', 'GitHub - facebook/jest'],
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
      ['http://www.nytimes.com/2026/12/10/world/story.html', 'World news - The New York Times'],
      ['http://www.theguardian.com/world/2026/dec/10/story', 'The Guardian world news'],
      ['http://x.com/home', 'Home / X'],
      ['http://www.linkedin.com/feed/', 'Feed | LinkedIn'],
    ]);
    await openPopup();
    assert.equal(await popup.$$eval('.group .emoji', (e) => e.length), 0, 'no emoji in the preview');
    // Every row carries real site logos (images), not category glyphs.
    await popup.waitForFunction(() => [...document.images].length >= 2 && [...document.images].every((i) => i.complete), null, { timeout: 8000 });
    const logos = await popup.$$eval('.group .favs img', (els) => els.map((e) => ({ src: e.src, ok: e.naturalWidth > 0 })));
    assert.ok(logos.length >= 2, `rows show site logos (${logos.length})`);
    assert.ok(logos.every((l) => l.src.includes('/_favicon/') || l.src.startsWith('data:') || l.src.startsWith('http')), 'logos come from Chrome favicons');
    assert.ok(logos.every((l) => l.ok), `every logo actually loaded (${JSON.stringify(logos.map((l) => l.src.slice(0, 60)))})`);
    assert.equal(await popup.$$eval('.group .cat', (e) => e.length), 0, 'no category glyph tiles');

    // A white logo on transparency (what GitHub serves a dark browser) must flip its tile dark, or it would be invisible.
    const ink = await popup.evaluate(async (src) => {
      const { inkIsLight } = await import(chrome.runtime.getURL('src/popup/favicon.js'));
      const load = (fill) => new Promise((res) => {
        const i = new Image();
        i.onload = () => res(inkIsLight(i));
        i.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><circle cx='16' cy='16' r='12' fill='${fill}'/></svg>`)}`;
      });
      return { white: await load('#ffffff'), black: await load('#111111'), yellow: await load('#f7c600') };
    });
    assert.deepEqual(ink, { white: true, black: false, yellow: false }, 'only light-ink logos flip their tile dark');
    await shot('08-clean-preview.png');
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    const snap = await snapshot();
    for (const g of snap.groups) assert.ok(!/\p{Extended_Pictographic}/u.test(g.title), `no emoji in "${g.title}"`);
    assert.ok(snap.groups.length >= 2, 'groups were created');
    await shot('09-clean-applied.png');
  });

  await scenario('M   Rescan answers, keeps your choices and finds new tabs, and the popup never changes height', async () => {
    await resetClean();
    await open([
      ['http://github.com/a/b', 'a/b'],
      ['http://github.com/a/c', 'a/c'],
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
    ]);
    await openPopup();
    const height = () => popup.evaluate(() => document.body.offsetHeight);
    const note = () => popup.$eval('#toast', (e) => e.textContent);
    const answered = () => popup.waitForSelector('.toast.on', { timeout: 10000 });
    const heights = [await height()];

    const first = popup.locator('.group').first();
    await first.locator('.check').click();
    await first.locator('input.name').fill('Mine');
    await popup.click('.btn.square.rescan');
    await popup.waitForSelector('.goop.scanning'); // you can see it working
    await answered();
    assert.match(await note(), /nothing new/);
    assert.equal(await popup.locator('.group').first().locator('input.name').inputValue(), 'Mine', 'a typed name survives a rescan');
    assert.ok(!(await popup.locator('.group').first().locator('.check').isChecked()), 'so does an unticked box');
    await shot('11-rescanned.png');

    await popup.waitForSelector('.toast:not(.on)', { state: 'attached', timeout: 10000 });
    await open([['http://www.nytimes.com/2026/12/10/a.html', 'A - The New York Times'], ['http://www.nytimes.com/2026/12/10/b.html', 'B - The New York Times']]);
    await popup.bringToFront();
    await popup.click('.btn.square.rescan');
    await answered();
    assert.match(await note(), /plan updated/);
    assert.equal(await popup.locator('.group').count(), 3, 'the new tabs made a group');
    heights.push(await height());

    await popup.click('#btn-settings');
    await popup.waitForSelector('.keys kbd');
    heights.push(await height());
    assert.equal(await popup.locator('.keys .key:not(.go)').count(), 2, 'both shortcuts are listed');
    await popup.click('#btn-settings');
    await popup.waitForSelector('.group');
    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    heights.push(await height());
    await popup.click('.result-actions .rescan'); // from the result screen too
    await answered();
    assert.match(await note(), /Checked \d+ tabs/);
    assert.deepEqual(heights, [600, 600, 600, 600]);
  });

  await scenario('N   Big Chill is off until switched on, then picks only idle web tabs', async () => {
    await resetClean();
    await open([
      ['http://github.com/a/b', 'a/b'],
      ['http://github.com/a/c', 'a/c'],
      ['http://www.youtube.com/watch?v=1', 'One - YouTube'],
      ['http://www.youtube.com/watch?v=2', 'Two - YouTube'],
    ]);
    await openPopup();
    const alarm = () => popup.evaluate(async () => !!(await chrome.alarms.get('big-chill')));
    const asleep = () => popup.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.discarded).length);
    assert.equal(await alarm(), false, 'off by default: nothing is scheduled');

    await popup.click('#apply');
    await popup.waitForSelector('.notice.ok');
    await popup.click('#btn-settings');
    await popup.click('label.setting.chill .switch');
    await popup.waitForSelector('.toast.on');
    assert.match(await popup.$eval('#toast', (e) => e.textContent), /nothing idle yet/);
    await popup.waitForFunction(() => chrome.alarms.get('big-chill').then(Boolean));
    assert.equal(await asleep(), 0, 'tabs used a moment ago stay awake');
    await shot('12-big-chill.png');

    // Two hours later. Chrome for Testing crashes if a tab under the test driver's debugger is put to sleep, so here
    // the call is recorded instead; sleep.mjs does it for real.
    const picked = await popup.evaluate(async () => {
      const calls = [];
      const real = chrome.tabs.discard;
      chrome.tabs.discard = async (id) => (calls.push(id), { id });
      const slept = await (await import('/src/core/chill.js')).sleepIdleTabs(Date.now() + 2 * 3600e3);
      chrome.tabs.discard = real;
      const tabs = await chrome.tabs.query({});
      return { slept, urls: calls.map((id) => tabs.find((t) => t.id === id).url).sort() };
    });
    assert.equal(picked.slept, 4);
    assert.ok(picked.urls.every((u) => u.startsWith('http://')), `only web pages, never the popup: ${picked.urls}`);

    await popup.click('label.setting.chill .switch'); // still on Settings: switch it off again
    await popup.waitForFunction(() => chrome.alarms.get('big-chill').then((a) => !a));
  });
} finally {
  await context.close().catch(() => {});
  server.close();
  rmSync(PROFILE, { recursive: true, force: true });
}

console.log('\nChromastone end-to-end\n' + results.join('\n'));
console.log(`\nScreenshots: ${OUT}`);
process.exit(failures ? 1 : 0);
