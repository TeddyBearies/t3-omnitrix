// What the goo meter shows: your tabs, split by what Goop is about to do with them.
// Pure data (no DOM) so it can be unit-tested; popup.js draws it.

/* Chrome's own tab-group palette (dark theme), so the preview matches what you will see. */
export const GROUP_HEX = {
  grey: '#bdc1c6', blue: '#8ab4f8', red: '#f28b82', yellow: '#fdd663', green: '#81c995',
  pink: '#ff8bcb', purple: '#d7aefb', cyan: '#78d9ec', orange: '#fcad70',
};

export const SEG_COLOR = {
  pinned: '#9ba7a1', // satin titanium, the app's bracket metal
  closing: '#f87171',
  rest: '#8b949e',
};

const CLOSING_KINDS = new Set(['dedupe', 'blank']);

/**
 * Splits a plan's tabs into meter segments, in drawing order:
 * one per proposed group (a group switched off is drawn faint), then pinned, to-close and untouched tabs.
 *
 * `counts` is what the legend reports and only counts what will actually happen with the current toggles.
 */
export function tabModel(plan) {
  const counts = { group: 0, pinned: 0, closing: 0, rest: 0 };
  if (!plan) return { total: 0, used: 0, segments: [], counts };

  const total = plan.stats?.tabs ?? Object.keys(plan.tabs || {}).length;
  const pinned = plan.stats?.pinned ?? 0;
  const closing = new Set();
  for (const f of plan.fixes || []) if (f.enabled && CLOSING_KINDS.has(f.kind)) f.tabIds.forEach((id) => closing.add(id));

  const segments = [];
  let allGroupTabs = 0;
  for (const g of plan.groups || []) {
    const count = g.tabIds.length;
    allGroupTabs += count;
    if (g.enabled) counts.group += count;
    segments.push({ id: g.id, kind: 'group', count, color: GROUP_HEX[g.color] || GROUP_HEX.grey, on: !!g.enabled, label: g.label });
  }
  counts.pinned = pinned;
  counts.closing = closing.size;
  // Tabs we leave alone: loose ones, tabs in groups you made, and tabs in groups you switched off.
  counts.rest = Math.max(0, total - counts.group - counts.pinned - counts.closing);

  if (pinned) segments.push({ id: 'pinned', kind: 'pinned', count: pinned, color: SEG_COLOR.pinned, on: true, label: 'Pinned' });
  if (closing.size) segments.push({ id: 'closing', kind: 'closing', count: closing.size, color: SEG_COLOR.closing, on: true, label: 'To close' });
  const restDrawn = Math.max(0, total - allGroupTabs - pinned - closing.size);
  if (restDrawn) segments.push({ id: 'rest', kind: 'rest', count: restDrawn, color: SEG_COLOR.rest, on: true, label: 'Left as is' });

  const used = segments.reduce((n, s) => n + s.count, 0);
  return { total, used, segments, counts };
}
