import test from 'node:test';
import assert from 'node:assert/strict';
import { tabModel, GROUP_HEX } from '../src/popup/tab-model.js';
import { faviconSources, siteStack } from '../src/popup/favicon.js';

const plan = (over = {}) => ({
  stats: { tabs: 17, pinned: 1 },
  groups: [
    { id: 'a', color: 'blue', label: 'Dev', tabIds: [1, 2, 3, 4, 5], enabled: true },
    { id: 'b', color: 'red', label: 'YouTube', tabIds: [6, 7, 8], enabled: true },
    { id: 'c', color: 'green', label: 'News', tabIds: [9, 10], enabled: true },
  ],
  fixes: [
    { kind: 'dedupe', enabled: true, tabIds: [11] },
    { kind: 'blank', enabled: true, tabIds: [12] },
    { kind: 'name', enabled: true, tabIds: [] },
  ],
  tabs: {},
  ...over,
});

test('tab model: every tab lands in exactly one segment and the legend adds up', () => {
  const m = tabModel(plan());
  assert.equal(m.total, 17);
  assert.deepEqual(m.counts, { group: 10, pinned: 1, closing: 2, rest: 4 });
  assert.equal(m.counts.group + m.counts.pinned + m.counts.closing + m.counts.rest, m.total);
  assert.equal(m.used, m.total, 'segments cover the whole meter');
  assert.deepEqual(m.segments.map((s) => s.id), ['a', 'b', 'c', 'pinned', 'closing', 'rest']);
});

test('tab model: segments use the colour Chrome will give each group', () => {
  const m = tabModel(plan());
  assert.equal(m.segments[0].color, GROUP_HEX.blue);
  assert.equal(m.segments[1].color, GROUP_HEX.red);
});

test('tab model: a switched-off group is drawn faint and its tabs are not counted as grouped', () => {
  const p = plan();
  p.groups[0].enabled = false;
  const m = tabModel(p);
  assert.equal(m.segments[0].on, false);
  assert.equal(m.counts.group, 5);
  assert.equal(m.counts.rest, 9, 'the 5 tabs of the disabled group stay as they are');
  assert.equal(m.used, m.total, 'but its segment is still drawn');
});

test('tab model: fixes that are switched off do not count as closing', () => {
  const p = plan();
  p.fixes[0].enabled = false;
  const m = tabModel(p);
  assert.equal(m.counts.closing, 1);
  assert.ok(!m.segments.some((s) => s.id === 'closing' && s.count === 2));
});

test('tab model: no plan yet gives an empty meter, and one with no work is one grey segment', () => {
  assert.deepEqual(tabModel(null).segments, []);
  const m = tabModel({ stats: { tabs: 3, pinned: 0 }, groups: [], fixes: [], tabs: {} });
  assert.deepEqual(m.segments.map((s) => s.id), ['rest']);
  assert.equal(m.segments[0].count, 3);
});

test('site stack: one logo per distinct site, capped, with the overflow counted', () => {
  const tabs = ['github.com', 'github.com', 'mdn.org', 'so.com', 'x.com', 'nyt.com'].map((site, i) => ({ site, url: `https://${site}/${i}` }));
  const { shown, more } = siteStack(tabs, 3);
  assert.deepEqual(shown.map((t) => t.site), ['github.com', 'mdn.org', 'so.com']);
  assert.equal(more, 2);
  assert.equal(siteStack([{ site: 'a.com' }, { site: 'a.com' }]).shown.length, 1);
});

test('favicon sources: Chrome favicon endpoint first for web pages, the tab\u2019s own icon second, nothing for internal pages', () => {
  globalThis.chrome = { runtime: { getURL: (p) => `chrome-extension://abc${p}` } };
  const s = faviconSources({ url: 'https://github.com/a/b', favIconUrl: 'https://github.com/favicon.svg' }, 32);
  assert.equal(s.length, 2);
  assert.ok(s[0].startsWith('chrome-extension://abc/_favicon/?pageUrl=https%3A%2F%2Fgithub.com%2Fa%2Fb&size=32'));
  assert.equal(s[1], 'https://github.com/favicon.svg');
  assert.deepEqual(faviconSources({ url: 'chrome://settings' }), []);
  delete globalThis.chrome;
});
