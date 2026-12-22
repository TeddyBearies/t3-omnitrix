// Regression tests for grouping quality, from a realistic mixed session, plus invariants that must always hold.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildPlan } from '../src/core/plan.js';
import { cleanTitle, findBoilerplate } from '../src/core/text.js';
import { tab, resetIds, bigSession, devSession, tripSession, messySession, shoppingSession } from './fixtures.js';

const byLabel = (plan, label) => plan.groups.find((g) => g.label === label);
const titles = (plan, g) => g.tabIds.map((id) => plan.tabs[id].title);

test('a study session across five sites becomes one "Python" group, docs included', () => {
  const plan = buildPlan({ tabs: bigSession() });
  const g = byLabel(plan, 'Python');
  assert.ok(g, `groups: ${plan.groups.map((x) => x.label).join(', ')}`);
  assert.equal(g.tabIds.length, 5);
  assert.ok(titles(plan, g).some((t) => t.includes('Python 3.13 documentation')), 'the docs tab is included');
});

test('two tabs that share one ordinary word are not a topic ("I built..." / "Built-in")', () => {
  const plan = buildPlan({ tabs: bigSession() });
  assert.ok(!plan.groups.some((g) => /built/i.test(g.label)));
});

test('three tax tabs on three sites cluster even though the shared word is short', () => {
  const plan = buildPlan({ tabs: bigSession() });
  const g = byLabel(plan, 'Taxes') || byLabel(plan, 'Tax');
  assert.ok(g, `groups: ${plan.groups.map((x) => x.label).join(', ')}`);
  assert.equal(g.tabIds.length, 3);
});

test('a lone mail tab and a lone chat tab pool into Comms', () => {
  const plan = buildPlan({ tabs: bigSession() });
  const g = byLabel(plan, 'Comms');
  assert.ok(g);
  assert.deepEqual(titles(plan, g).sort(), ['Inbox (4) - Gmail', 'acme-eng | Slack']);
});

test('laptop shopping research gathers its Amazon, Apple, review and video tabs', () => {
  const plan = buildPlan({ tabs: bigSession() });
  const g = byLabel(plan, 'MacBook Air');
  assert.equal(g.tabIds.length, 4);
});

test('lone tabs with no partner stay loose instead of being forced into groups', () => {
  const plan = buildPlan({ tabs: bigSession() });
  const grouped = new Set(plan.groups.flatMap((g) => g.tabIds));
  const loose = Object.entries(plan.tabs).filter(([id]) => !grouped.has(+id)).map(([, t]) => t.title);
  assert.ok(loose.includes('Pricing - Some Cool Tool'));
  assert.ok(loose.includes('Deep Focus - Spotify'));
  assert.ok(plan.stats.loose <= 4);
});

test('title cleaning: branding goes, content stays', () => {
  assert.equal(cleanTitle('Fix CORS errors - Stack Overflow', 'Stack Overflow', 'stackoverflow.com'), 'Fix CORS errors');
  assert.equal(cleanTitle('best keyboards - Google Search', 'Google Search', 'google.com'), 'best keyboards');
  assert.equal(
    cleanTitle('Built-in Functions — Python 3.13 documentation', 'Python', 'docs.python.org'),
    'Built-in Functions Python 3.13 documentation',
  );
});

test('boilerplate: a segment repeated across a domain is branding; one-offs are content', () => {
  const items = [
    { domain: 'nytimes.com', title: 'Story one - The New York Times' },
    { domain: 'nytimes.com', title: 'Story two - The New York Times' },
    { domain: 'example.com', title: 'Alpha - Beta' },
    { domain: 'example.com', title: 'Gamma - Delta' },
  ];
  const b = findBoilerplate(items);
  assert.ok(b.get('nytimes.com').has('the new york times'));
  assert.equal(b.get('example.com'), undefined);
  assert.equal(cleanTitle('Story one - The New York Times', 'NYT', 'nytimes.com', b.get('nytimes.com')), 'Story one');
});

/* ------------------------------------------------------------ invariants */

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

function randomSession(seed, n) {
  const r = rng(seed);
  const pool = [...devSession(), ...tripSession(), ...messySession(), ...shoppingSession(), ...bigSession()];
  const out = [];
  for (let i = 0; i < n; i++) {
    const base = pool[Math.floor(r() * pool.length)];
    out.push({
      ...base,
      id: i + 1,
      index: i,
      windowId: 1 + Math.floor(r() * 3),
      pinned: r() < 0.08,
      active: r() < 0.05,
      audible: r() < 0.03,
      groupId: r() < 0.15 ? 100 + Math.floor(r() * 4) : -1,
      openerTabId: r() < 0.1 ? 1 + Math.floor(r() * n) : undefined,
    });
  }
  return out;
}

test('invariants hold across 200 random sessions', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const tabs = randomSession(seed, 10 + (seed % 60));
    const groups = [100, 101, 102, 103].flatMap((id) =>
      [1, 2, 3].map((w) => ({ id: id * 10 + w, windowId: w, title: id % 2 ? 'Dev' : '', color: 'blue', collapsed: false })),
    );
    // make the tabs' groupIds refer to groups in their own window
    for (const t of tabs) if (t.groupId !== -1) t.groupId = t.groupId * 10 + t.windowId;
    const settings = { includeGrouped: seed % 4 === 0, minGroupSize: 2 + (seed % 2), staleDays: seed % 5 === 0 ? 3 : 0 };
    const plan = buildPlan({ tabs, groups, settings, mode: seed % 7 === 0 ? 'auto' : 'manual' });
    const byId = new Map(tabs.map((t) => [t.id, t]));
    const seen = new Set();
    const closing = new Set(plan.fixes.filter((f) => f.enabled && (f.kind === 'dedupe' || f.kind === 'blank')).flatMap((f) => f.tabIds));

    for (const g of plan.groups) {
      assert.ok(g.tabIds.length >= 1, `seed ${seed}: empty group`);
      assert.ok(g.joinGroupId !== null || g.tabIds.length >= Math.min(settings.minGroupSize, 2), `seed ${seed}: group "${g.label}" too small`);
      assert.ok(g.label.length > 0 && g.label.length <= 24, `seed ${seed}: bad label "${g.label}"`);
      for (const id of g.tabIds) {
        const t = byId.get(id);
        assert.ok(t, `seed ${seed}: unknown tab`);
        assert.ok(!t.pinned, `seed ${seed}: pinned tab ${id} grouped`);
        assert.ok(!seen.has(id), `seed ${seed}: tab ${id} in two groups`);
        assert.ok(!closing.has(id), `seed ${seed}: tab ${id} grouped and closed`);
        assert.equal(t.windowId, g.windowId, `seed ${seed}: group spans windows`);
        seen.add(id);
      }
    }
    for (const f of plan.fixes.filter((x) => x.kind === 'dedupe' || x.kind === 'blank')) {
      for (const id of f.tabIds) {
        const t = byId.get(id);
        assert.ok(!t.pinned && !t.active && !t.audible, `seed ${seed}: protected tab ${id} slated for closing`);
      }
    }
    // names unique within each window
    for (const w of [1, 2, 3]) {
      const names = plan.groups.filter((g) => g.windowId === w && g.joinGroupId === null).map((g) => g.label.toLowerCase());
      assert.equal(new Set(names).size, names.length, `seed ${seed}: duplicate names in window ${w}`);
    }
    assert.doesNotThrow(() => JSON.stringify(plan));
  }
});

test('performance: 1,500 tabs plan in well under two seconds', () => {
  resetIds();
  const pool = [...devSession(), ...tripSession(), ...messySession(), ...bigSession()];
  const tabs = [];
  for (let i = 0; i < 1500; i++) {
    const base = pool[i % pool.length];
    tabs.push({ ...base, id: i + 1, index: i, url: `${base.url}${base.url.includes('?') ? '&' : '?'}n=${i}`, windowId: 1 });
  }
  const t0 = performance.now();
  const plan = buildPlan({ tabs });
  const ms = performance.now() - t0;
  assert.ok(plan.groups.length > 0);
  assert.ok(ms < 2000, `took ${Math.round(ms)}ms`);
  console.log(`      (1500 tabs planned in ${Math.round(ms)}ms)`);
});
