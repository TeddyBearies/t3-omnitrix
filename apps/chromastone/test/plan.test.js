import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildPlan, displayTitle } from '../src/core/plan.js';
import { normalizeUrl, registrableDomain } from '../src/core/url.js';
import { classifyUrl } from '../src/core/taxonomy.js';
import { tab, resetIds, devSession, tripSession, shoppingSession, messySession } from './fixtures.js';

const labels = (plan) => plan.groups.map((g) => g.label).sort();
const groupOf = (plan, label) => plan.groups.find((g) => g.label === label);
const titlesIn = (plan, g) => g.tabIds.map((id) => plan.tabs[id].title);

/* ---------------------------------------------------------------- urls */

test('normalizeUrl: drops tracking, www, fragments, trailing slashes; keeps meaningful params', () => {
  assert.equal(normalizeUrl('https://www.example.com/a/?utm_source=x&b=2&a=1#section'), 'example.com/a?a=1&b=2');
  assert.equal(normalizeUrl('http://example.com/a'), normalizeUrl('https://www.example.com/a/'));
  assert.equal(normalizeUrl('https://www.youtube.com/watch?v=abc&t=33s&si=zzz'), 'youtube.com/watch?v=abc');
  assert.equal(normalizeUrl('https://youtu.be/abc?si=zzz'), 'youtu.be/abc');
  assert.equal(normalizeUrl('https://www.google.com/search?q=cats&sxsrf=1&ved=2'), 'google.com/search?q=cats');
  assert.notEqual(normalizeUrl('https://example.com/a?id=1'), normalizeUrl('https://example.com/a?id=2'));
  assert.ok(normalizeUrl('https://app.example.com/#/inbox').endsWith('#/inbox'), 'SPA hash routes are kept');
});

test('registrableDomain handles country TLDs and hosted subdomains', () => {
  assert.equal(registrableDomain('news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(registrableDomain('docs.github.com'), 'github.com');
  assert.equal(registrableDomain('alice.github.io'), 'alice.github.io');
  assert.equal(registrableDomain('myapp.vercel.app'), 'myapp.vercel.app');
  assert.equal(registrableDomain('localhost'), 'localhost');
});

/* ------------------------------------------------------------ taxonomy */

test('classifyUrl: known sites, subproducts, and unknowns', () => {
  assert.deepEqual(pick(classifyUrl('https://github.com/a/b')), { cat: 'dev', site: 'GitHub' });
  assert.deepEqual(pick(classifyUrl('https://docs.google.com/spreadsheets/d/1/edit')), { cat: 'work', site: 'Google Sheets' });
  assert.deepEqual(pick(classifyUrl('https://www.amazon.co.uk/dp/123')), { cat: 'shopping', site: 'Amazon' });
  assert.deepEqual(pick(classifyUrl('https://en.wikipedia.org/wiki/Tokyo')), { cat: 'reference', site: 'Wikipedia' });
  assert.deepEqual(pick(classifyUrl('https://www.google.com/maps/place/x')), { cat: 'travel', site: 'Google Maps' });
  assert.equal(classifyUrl('http://localhost:3000/').kind, 'local');
  assert.equal(classifyUrl('chrome://newtab/').kind, 'blank');
  assert.equal(classifyUrl('chrome://extensions/').cat, 'browser');
  assert.equal(classifyUrl('https://some-random-site.xyz/', 'Cheap flights and hotels itinerary').cat, 'travel');
  assert.equal(classifyUrl('https://some-random-site.xyz/', 'My cat').cat, 'unknown');
});

function pick(c) {
  return { cat: c.cat, site: c.site };
}

/* ------------------------------------------------------------- grouping */

test('dev session: repo cluster, then the rest as Dev; nothing left loose', () => {
  const plan = buildPlan({ tabs: devSession() });
  assert.deepEqual(labels(plan), ['Dev', 'react']);
  assert.equal(groupOf(plan, 'react').tabIds.length, 4);
  assert.equal(groupOf(plan, 'Dev').tabIds.length, 5);
  assert.equal(plan.stats.loose, 0);
});

test('trip session: one subject across six different sites becomes one named group', () => {
  const plan = buildPlan({ tabs: tripSession() });
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].label, 'Tokyo');
  assert.equal(plan.groups[0].tabIds.length, 6);
  assert.equal(plan.groups[0].emoji, '✈️', 'borrows the travel emoji from the majority category');
});

test('shopping session: tabs opened from a search are grouped under the search topic', () => {
  const plan = buildPlan({ tabs: shoppingSession() });
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].kind, 'research');
  assert.equal(plan.groups[0].label, 'Mechanical Keyboard');
  assert.equal(plan.groups[0].tabIds.length, 4);
});

test('messy session: categories, a site group, pinned tabs untouched', () => {
  const tabs = messySession();
  const plan = buildPlan({ tabs });
  assert.deepEqual(labels(plan), ['AI', 'News', 'Social', 'YouTube']);
  const gmail = tabs.find((t) => t.pinned);
  assert.ok(!plan.groups.some((g) => g.tabIds.includes(gmail.id)), 'pinned tabs are never grouped');
  assert.equal(groupOf(plan, 'News').tabIds.length, 2, 'two news sites form News, not a "World" topic');
  // the calendar tab and the unknown blog have no partner, so they stay loose
  assert.equal(plan.stats.loose, 2);
});

test('group colors are unique within a window and valid Chrome colors', () => {
  const plan = buildPlan({ tabs: messySession() });
  const valid = new Set(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);
  const colors = plan.groups.map((g) => g.color);
  assert.ok(colors.every((c) => valid.has(c)));
  assert.equal(new Set(colors).size, colors.length);
});

test('group names are unique and short', () => {
  const plan = buildPlan({ tabs: [...devSession(), ...tripSession(), ...messySession()].map((t, i) => ({ ...t, id: i + 1 })) });
  const names = plan.groups.map((g) => g.label.toLowerCase());
  assert.equal(new Set(names).size, names.length);
  assert.ok(plan.groups.every((g) => g.label.length <= 24));
});

test('minGroupSize 3 refuses pairs', () => {
  const plan = buildPlan({ tabs: messySession(), settings: { minGroupSize: 3 } });
  assert.deepEqual(labels(plan), ['YouTube']);
});

test('emoji can be switched off', () => {
  const plan = buildPlan({ tabs: tripSession() });
  assert.equal(displayTitle(plan.groups[0], true), '✈️ Tokyo');
  assert.equal(displayTitle(plan.groups[0], false), 'Tokyo');
});

test('tabs in different windows are planned separately', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b', { windowId: 1 }),
    tab('https://github.com/a/c', 'a/c', { windowId: 2 }),
  ];
  const plan = buildPlan({ tabs });
  assert.equal(plan.groups.length, 0, 'one GitHub tab in each window is not a pair');
});

/* ---------------------------------------------------------------- fixes */

test('dedupe: keeps one tab, ignores tracking params, never closes active, pinned or audible tabs', () => {
  const plan = buildPlan({ tabs: messySession() });
  const fix = plan.fixes.find((f) => f.kind === 'dedupe');
  assert.equal(fix.tabIds.length, 1);

  resetIds();
  const tabs = [
    tab('https://example.com/a', 'A', { active: true }),
    tab('https://example.com/a?utm_source=x', 'A'),
    tab('https://example.org/b', 'B', { audible: true }),
    tab('https://example.org/b', 'B'),
    tab('https://example.net/c', 'C', { pinned: true }),
    tab('https://example.net/c', 'C'),
  ];
  const p2 = buildPlan({ tabs });
  const closed = p2.fixes.filter((f) => f.kind === 'dedupe').flatMap((f) => f.tabIds);
  for (const id of closed) {
    const t = tabs.find((x) => x.id === id);
    assert.ok(!t.active && !t.audible && !t.pinned, 'protected tab selected for closing');
  }
  assert.equal(closed.length, 3);
});

test('dedupe: quick runs and auto runs only close tabs if the user opted into "always"', () => {
  const tabs = messySession();
  const quick = buildPlan({ tabs, mode: 'quick' });
  assert.equal(quick.fixes.find((f) => f.kind === 'dedupe').enabled, false);
  const always = buildPlan({ tabs, mode: 'quick', settings: { dedupe: 'always' } });
  assert.equal(always.fixes.find((f) => f.kind === 'dedupe').enabled, true);
  const auto = buildPlan({ tabs, mode: 'auto' });
  assert.equal(auto.fixes.length, 0);
  const off = buildPlan({ tabs, settings: { dedupe: 'off' } });
  assert.equal(off.fixes.filter((f) => f.kind === 'dedupe').length, 0);
});

test('blank tabs: extra new-tab pages are closed, the active one never is', () => {
  resetIds();
  const tabs = [
    tab('chrome://newtab/', 'New Tab', { active: true }),
    tab('chrome://newtab/', 'New Tab'),
    tab('chrome://newtab/', 'New Tab'),
    tab('https://example.com/', 'Example'),
  ];
  const plan = buildPlan({ tabs });
  const fix = plan.fixes.find((f) => f.kind === 'blank');
  assert.equal(fix.tabIds.length, 2);
  assert.ok(!fix.tabIds.includes(tabs[0].id));
});

test('blank tabs: an about:blank tab that has a title, or is playing audio, is left alone', () => {
  resetIds();
  const tabs = [
    tab('https://example.com/', 'Example', { active: true }),
    tab('about:blank', 'Payment window'),
    tab('about:blank', '', { audible: true }),
    tab('about:blank', ''),
  ];
  const fix = buildPlan({ tabs }).fixes.find((f) => f.kind === 'blank');
  assert.deepEqual(fix.tabIds, [tabs[3].id]);
});

test('a tab navigating away from the new-tab page is not a blank tab', () => {
  resetIds();
  const tabs = [tab('chrome://newtab/', 'New Tab', { pendingUrl: 'https://github.com/a/b', status: 'loading' })];
  assert.equal(buildPlan({ tabs }).fixes.length, 0);
});

test('duplicates are not grouped, only their keeper is', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b'),
    tab('https://github.com/a/b', 'a/b'),
    tab('https://stackoverflow.com/q/1', 'Q - Stack Overflow'),
  ];
  const plan = buildPlan({ tabs });
  const closing = plan.fixes.find((f) => f.kind === 'dedupe').tabIds;
  for (const g of plan.groups) for (const id of g.tabIds) assert.ok(!closing.includes(id));
});

/* ------------------------------------------------------ existing groups */

test('a loose tab joins the group you already have for that site', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b', { groupId: 10 }),
    tab('https://github.com/a/c', 'a/c', { groupId: 10 }),
    tab('https://github.com/x/y/issues', 'Issues · x/y'),
    tab('https://example.com/', 'Unrelated'),
  ];
  const groups = [{ id: 10, windowId: 1, title: 'GitHub', color: 'blue', collapsed: false }];
  const plan = buildPlan({ tabs, groups });
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].joinGroupId, 10);
  assert.deepEqual(plan.groups[0].tabIds, [tabs[2].id]);
});

test('a site-named group does not swallow other sites in the same category', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b', { groupId: 10 }),
    tab('https://github.com/a/c', 'a/c', { groupId: 10 }),
    tab('https://stackoverflow.com/q/1', 'Q - Stack Overflow'),
  ];
  const groups = [{ id: 10, windowId: 1, title: 'GitHub', color: 'blue', collapsed: false }];
  assert.equal(buildPlan({ tabs, groups }).groups.length, 0);
});

test('a category-named group does accept other sites of that category', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b', { groupId: 10 }),
    tab('https://stackoverflow.com/q/2', 'Other - Stack Overflow', { groupId: 10 }),
    tab('https://developer.mozilla.org/en-US/docs/Web/CSS', 'CSS | MDN'),
  ];
  const groups = [{ id: 10, windowId: 1, title: '💻 Dev', color: 'blue', collapsed: false }];
  const plan = buildPlan({ tabs, groups });
  assert.equal(plan.groups[0]?.joinGroupId, 10);
});

test('a group you named with a topic word attracts tabs about that topic', () => {
  resetIds();
  const tabs = [
    tab('https://docs.google.com/document/d/1/edit', 'Budget plan - Google Docs', { groupId: 7 }),
    tab('https://example.com/a', 'Cheap flights to Lisbon', { groupId: 7 }),
    tab('https://another.example.org/x', 'Lisbon neighborhoods guide'),
  ];
  const groups = [{ id: 7, windowId: 1, title: 'Lisbon trip', color: 'cyan', collapsed: false }];
  const plan = buildPlan({ tabs, groups });
  assert.equal(plan.groups[0]?.joinGroupId, 7);
});

test('an unnamed group gets a name; a named group is left alone', () => {
  resetIds();
  const tabs = [
    tab('https://youtube.com/watch?v=1', 'One - YouTube', { groupId: 5 }),
    tab('https://youtube.com/watch?v=2', 'Two - YouTube', { groupId: 5 }),
    tab('https://github.com/a/b', 'a/b', { groupId: 6 }),
    tab('https://github.com/a/c', 'a/c', { groupId: 6 }),
  ];
  const groups = [
    { id: 5, windowId: 1, title: '', color: 'grey', collapsed: false },
    { id: 6, windowId: 1, title: 'my stuff', color: 'blue', collapsed: false },
  ];
  const plan = buildPlan({ tabs, groups });
  const names = plan.fixes.filter((f) => f.kind === 'name');
  assert.equal(names.length, 1);
  assert.equal(names[0].groupId, 5);
  assert.equal(names[0].label, 'YouTube');
});

test('includeGrouped re-sorts tabs that were already in groups', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b', { groupId: 10 }),
    tab('https://github.com/a/c', 'a/c', { groupId: 11 }),
  ];
  const groups = [
    { id: 10, windowId: 1, title: 'x', color: 'blue', collapsed: false },
    { id: 11, windowId: 1, title: 'y', color: 'red', collapsed: false },
  ];
  assert.equal(buildPlan({ tabs, groups }).groups.length, 0);
  const plan = buildPlan({ tabs, groups, settings: { includeGrouped: true } });
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].tabIds.length, 2);
});

test('a new group will not reuse the color or name of an existing group', () => {
  resetIds();
  const tabs = [
    tab('https://www.youtube.com/watch?v=1', 'One - YouTube'),
    tab('https://www.youtube.com/watch?v=2', 'Two - YouTube'),
    tab('https://example.com/a', 'In a group', { groupId: 5 }),
  ];
  const groups = [{ id: 5, windowId: 1, title: 'Misc', color: 'red', collapsed: false }];
  const plan = buildPlan({ tabs, groups });
  assert.notEqual(plan.groups[0].color, 'red');
});

/* ------------------------------------------------------------- auto mode */

test('auto mode: never closes tabs, skips the active tab, ignores tabs you pulled out of a group', () => {
  resetIds();
  const tabs = [
    tab('https://www.youtube.com/watch?v=1', 'One - YouTube'),
    tab('https://www.youtube.com/watch?v=2', 'Two - YouTube'),
    tab('https://www.youtube.com/watch?v=3', 'Three - YouTube', { active: true }),
    tab('https://www.youtube.com/watch?v=4', 'Four - YouTube'),
  ];
  const plan = buildPlan({ tabs, mode: 'auto', optedOut: [tabs[0].id] });
  assert.equal(plan.fixes.length, 0);
  // active and opted-out are skipped, leaving 2 YouTube tabs: not enough for a brand-new auto group
  assert.equal(plan.groups.length, 0);

  const all = buildPlan({ tabs, mode: 'auto' });
  assert.equal(all.groups.length, 1);
  assert.ok(!all.groups[0].tabIds.includes(tabs[2].id));
});

test('auto mode: joining an existing group needs no minimum size', () => {
  resetIds();
  const tabs = [
    tab('https://github.com/a/b', 'a/b', { groupId: 10 }),
    tab('https://github.com/a/c', 'a/c', { groupId: 10 }),
    tab('https://github.com/a/d', 'a/d'),
  ];
  const groups = [{ id: 10, windowId: 1, title: 'GitHub', color: 'blue', collapsed: false }];
  const plan = buildPlan({ tabs, groups, mode: 'auto' });
  assert.equal(plan.groups[0].joinGroupId, 10);
});

/* ------------------------------------------------------------------ stale */

test('stale tabs gather in a collapsed Stale group when enabled', () => {
  resetIds();
  const now = Date.now();
  const old = now - 10 * 864e5;
  const tabs = [
    tab('https://example.com/1', 'One', { lastAccessed: old }),
    tab('https://example.org/2', 'Two', { lastAccessed: old }),
    tab('https://example.net/3', 'Three', { lastAccessed: now }),
  ];
  assert.equal(buildPlan({ tabs, now }).groups.length, 0);
  const plan = buildPlan({ tabs, now, settings: { staleDays: 7 } });
  assert.equal(plan.groups[0].label, 'Stale');
  assert.equal(plan.groups[0].collapse, true);
  assert.equal(plan.groups[0].tabIds.length, 2);
});

/* --------------------------------------------------------------- hygiene */

test('plan is JSON-serializable (it crosses the popup/service-worker boundary)', () => {
  const plan = buildPlan({ tabs: messySession() });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(plan)));
});

test('empty and degenerate inputs do not throw', () => {
  assert.doesNotThrow(() => buildPlan({ tabs: [] }));
  resetIds();
  assert.doesNotThrow(() => buildPlan({ tabs: [tab('', ''), tab('not a url', 'x'), tab('chrome-extension://abc/x.html', 'Ext')] }));
});
