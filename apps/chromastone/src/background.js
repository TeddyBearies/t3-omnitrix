// Service worker: the only place the popup and shortcuts reach the browser through.

import { buildPlan } from './core/plan.js';
import { applyPlan, undoLast, getLastRun, isBusy } from './core/apply.js';
import { sleepIdleTabs } from './core/chill.js';
import { loadSettings } from './core/settings.js';

/* ------------------------------------------------------------- collecting */

async function windowIdsFor(scope) {
  if (scope === 'all') {
    const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
    return wins.map((w) => w.id);
  }
  const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
  return [w.id];
}

async function collect(windowIds) {
  const tabs = [];
  for (const windowId of windowIds) tabs.push(...(await chrome.tabs.query({ windowId })));
  const groups = (await chrome.tabGroups.query({})).filter((g) => windowIds.includes(g.windowId));
  return { tabs, groups };
}

async function getOptedOut() {
  const { optedOut } = await chrome.storage.session.get('optedOut');
  return optedOut || [];
}

/* ------------------------------------------------------------------ badge */

let badgeTimer = null;
function flashBadge(text, color = '#2ee66b') {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => chrome.action.setBadgeText({ text: '' }), 3000);
}

/* ------------------------------------------------------------------- runs */

async function scan(scope) {
  const settings = await loadSettings();
  const windowIds = await windowIdsFor(scope || settings.scope);
  const { tabs, groups } = await collect(windowIds);
  const plan = buildPlan({ tabs, groups, settings, mode: 'manual', optedOut: await getOptedOut() });
  return { plan, settings, last: await getLastRun(), asleep: tabs.filter((t) => t.discarded).length };
}

async function quickRun() {
  const settings = await loadSettings();
  const windowIds = await windowIdsFor('current');
  const { tabs, groups } = await collect(windowIds);
  const plan = buildPlan({ tabs, groups, settings, mode: 'quick', optedOut: await getOptedOut() });
  const nothing = !plan.groups.length && !plan.fixes.some((f) => f.enabled);
  if (nothing) return flashBadge('✓');
  const res = await applyPlan(plan, settings);
  flashBadge(String(res.created + (res.joined ? 1 : 0) || '✓'));
}

/* -------------------------------------------------------------- auto-tidy */

const autoTimers = new Map();

// Tab events arrive constantly, so the switch is read once and again only after settings change.
let autoTidy;
const autoTidyOn = async () => (autoTidy ??= (await loadSettings()).autoTidy);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) autoTidy = undefined;
});

function scheduleAuto(windowId) {
  clearTimeout(autoTimers.get(windowId));
  autoTimers.set(
    windowId,
    setTimeout(() => {
      autoTimers.delete(windowId);
      runAuto(windowId).catch((e) => console.warn('[Chromastone] auto-tidy failed', e));
    }, 2500),
  );
}

async function runAuto(windowId) {
  const settings = await loadSettings();
  if (!settings.autoTidy) return;
  if (isBusy()) return scheduleAuto(windowId);
  const { tabs, groups } = await collect([windowId]);
  const plan = buildPlan({ tabs, groups, settings, mode: 'auto', optedOut: await getOptedOut() });
  if (!plan.groups.length) return;
  await applyPlan(plan, { ...settings, collapseAfter: false });
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // If you drag a tab out of a group, remember it: auto-tidy must not put it back.
  if (changeInfo.groupId === -1 && !isBusy()) {
    const optedOut = await getOptedOut();
    if (!optedOut.includes(tabId)) await chrome.storage.session.set({ optedOut: [...optedOut, tabId].slice(-500) });
    return;
  }
  // Always schedule, even while we are busy: runAuto waits out our own changes, and a tab you open
  // in that moment must not be forgotten.
  if (changeInfo.status === 'complete' || changeInfo.title) {
    autoTidyOn().then((on) => on && scheduleAuto(tab.windowId));
  }
});

chrome.tabs.onActivated.addListener(({ windowId }) => {
  autoTidyOn().then((on) => on && scheduleAuto(windowId));
});

/* -------------------------------------------------------------- big chill */

const CHILL = 'big-chill';

/** The alarm exists exactly while the switch is on. Alarms can be dropped when Chrome restarts, so this is also run then. */
async function syncChill() {
  if (!(await loadSettings()).chill) return chrome.alarms.clear(CHILL);
  if (!(await chrome.alarms.get(CHILL))) await chrome.alarms.create(CHILL, { periodInMinutes: 5 });
}
syncChill();
chrome.runtime.onStartup.addListener(syncChill);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) syncChill();
});

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name === CHILL && (await loadSettings()).chill) await sleepIdleTabs();
});

/* -------------------------------------------------------------- messaging */

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case 'scan':
        return scan(msg.scope);
      case 'apply': {
        const settings = await loadSettings();
        const res = await applyPlan(msg.plan, settings);
        return { result: res, last: await getLastRun() };
      }
      case 'undo':
        return { result: await undoLast(), last: await getLastRun() };
      case 'status':
        return { last: await getLastRun() };
      case 'chill':
        return { slept: (await loadSettings()).chill ? await sleepIdleTabs() : 0 };
      case 'quick':
        await quickRun(); // same path as the keyboard shortcut
        return { ok: true };
      default:
        return { error: 'unknown message' };
    }
  })().then(sendResponse, (err) => sendResponse({ error: String(err?.message || err) }));
  return true; // async response
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'organize-now') quickRun().catch((e) => console.warn('[Chromastone] quick run failed', e));
});
