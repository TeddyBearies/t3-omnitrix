// Executes a plan against the real browser, and can take it back.
// Everything that mutates tabs lives here, so the safety rules live in one place:
//   - a snapshot is saved before the first change (Undo restores groups, order and closed tabs)
//   - pinned tabs are never grouped; the active tab is never closed or collapsed away
//   - tabs that disappeared between "scan" and "apply" are skipped, not errors

import { displayTitle } from './plan.js';

let busyUntil = 0;
let depth = 0;

/** True while we are changing tabs ourselves (and briefly after), so listeners can ignore our own events. */
export function isBusy() {
  return depth > 0 || Date.now() < busyUntil;
}

async function withBusy(fn) {
  depth++;
  try {
    return await fn();
  } finally {
    depth--;
    busyUntil = Date.now() + 800;
  }
}

const groupExists = (id) => chrome.tabGroups.get(id).then(() => true, () => false);

/** Every open tab by id, from one call. Asking for them one at a time is what made big windows slow. */
const openTabs = async () => new Map((await chrome.tabs.query({})).map((t) => [t.id, t]));

/** The ones that still exist, in the order asked for. */
async function liveTabs(ids) {
  const open = await openTabs();
  return ids.map((id) => open.get(id)).filter(Boolean);
}

async function snapshotFor(tabIds, groupIds, closeIds) {
  const tabs = [];
  const closed = [];
  const gids = new Set(groupIds);
  for (const t of await liveTabs(tabIds)) {
    const entry = { id: t.id, windowId: t.windowId, index: t.index, groupId: t.groupId ?? -1, pinned: t.pinned };
    tabs.push(entry);
    if (entry.groupId !== -1) gids.add(entry.groupId);
    if (closeIds.has(t.id)) closed.push({ ...entry, url: t.url || t.pendingUrl || '', title: t.title || '' });
  }
  const groups = {};
  for (const gid of gids) {
    try {
      const g = await chrome.tabGroups.get(gid);
      groups[gid] = { title: g.title, color: g.color, collapsed: g.collapsed, windowId: g.windowId };
    } catch {
      /* group already gone */
    }
  }
  return { tabs, closed, groups };
}

async function orderGroup(groupId, plannedIds) {
  try {
    const members = (await chrome.tabs.query({ groupId })).sort((a, b) => a.index - b.index);
    if (members.length < 2) return;
    const start = members[0].index;
    const want = plannedIds.filter((id) => members.some((m) => m.id === id));
    const have = members.map((m) => m.id).filter((id) => want.includes(id));
    if (want.join() === have.join()) return;
    await chrome.tabs.move(want, { index: start });
  } catch {
    /* ordering is a nicety; never fail a run over it */
  }
}

function summarize(r) {
  const parts = [];
  if (r.created) parts.push(`${r.created} new group${r.created === 1 ? '' : 's'}`);
  if (r.joined) parts.push(`${r.joined} tab${r.joined === 1 ? '' : 's'} joined existing groups`);
  if (r.closed) parts.push(`closed ${r.closed} tab${r.closed === 1 ? '' : 's'}`);
  if (r.renamed) parts.push(`named ${r.renamed} group${r.renamed === 1 ? '' : 's'}`);
  if (r.ungrouped) parts.push(`ungrouped ${r.ungrouped}`);
  return parts.length ? parts.join(' · ') : 'Nothing to change';
}

/**
 * @param plan     output of buildPlan, possibly edited by the user (labels, enabled flags)
 * @param opts     { emoji, collapseAfter }
 */
export async function applyPlan(plan, opts = {}) {
  const useEmoji = opts.emoji !== false;
  const groups = plan.groups.filter((g) => g.enabled !== false && g.tabIds.length);
  const fixes = plan.fixes.filter((f) => f.enabled !== false);

  const closeIds = new Set(fixes.filter((f) => f.kind === 'dedupe' || f.kind === 'blank').flatMap((f) => f.tabIds));
  const touched = new Set([...closeIds]);
  for (const g of groups) g.tabIds.forEach((id) => touched.add(id));
  for (const f of fixes.filter((x) => x.kind === 'single')) f.tabIds.forEach((id) => touched.add(id));

  const refGroups = [
    ...groups.map((g) => g.joinGroupId).filter((x) => x != null),
    ...fixes.filter((f) => f.kind === 'name' || f.kind === 'single').map((f) => f.groupId),
  ];
  const snapshot = await snapshotFor([...touched], refGroups, closeIds);

  const result = { created: 0, joined: 0, closed: 0, renamed: 0, ungrouped: 0, touchedGroups: [] };

  await withBusy(async () => {
    // 1. Close duplicates and blank pages. The active tab is protected even if a plan says otherwise.
    if (closeIds.size) {
      const doomed = (await liveTabs([...closeIds])).filter((t) => !t.active && !t.pinned).map((t) => t.id);
      if (doomed.length) {
        await chrome.tabs.remove(doomed);
        result.closed = doomed.length;
      }
    }

    // 2. Fixes on groups you already have.
    for (const f of fixes) {
      try {
        if (f.kind === 'single') {
          const ids = (await liveTabs(f.tabIds)).map((t) => t.id);
          if (ids.length) {
            await chrome.tabs.ungroup(ids);
            result.ungrouped += ids.length;
          }
        } else if (f.kind === 'name' && (await groupExists(f.groupId))) {
          await chrome.tabGroups.update(f.groupId, { title: displayTitle(f, useEmoji) });
          result.renamed++;
        }
      } catch {
        /* one failed fix should not stop the rest */
      }
    }

    // 3. Groups.
    for (const g of groups) {
      const tabs = (await liveTabs(g.tabIds)).filter((t) => !t.pinned && t.windowId === g.windowId);
      if (!tabs.length) continue;
      const tabIds = tabs.map((t) => t.id);
      try {
        let gid;
        if (g.joinGroupId != null && (await groupExists(g.joinGroupId))) {
          gid = await chrome.tabs.group({ tabIds, groupId: g.joinGroupId });
          result.joined += tabIds.length;
        } else {
          gid = await chrome.tabs.group({ tabIds, createProperties: { windowId: g.windowId } });
          await chrome.tabGroups.update(gid, { title: displayTitle(g, useEmoji), color: g.color || 'grey', collapsed: false });
          await orderGroup(gid, g.tabIds);
          result.created++;
        }
        result.touchedGroups.push({ id: gid, collapse: !!g.collapse, windowId: g.windowId });
      } catch (err) {
        console.warn('[Chromastone] could not apply group', g.label, err);
      }
    }

    // 4. Collapse, but never the group you are looking at.
    for (const tg of result.touchedGroups) {
      if (!(tg.collapse || opts.collapseAfter)) continue;
      try {
        const [active] = await chrome.tabs.query({ windowId: tg.windowId, active: true });
        if (active && active.groupId === tg.id) continue;
        await chrome.tabGroups.update(tg.id, { collapsed: true });
      } catch {
        /* ignore */
      }
    }
  });

  const summary = summarize(result);
  const last = { at: Date.now(), kind: plan.mode, summary, snapshot };
  await chrome.storage.session.set({ lastRun: last });
  return { ...result, touchedGroups: undefined, summary };
}

export async function getLastRun() {
  const { lastRun } = await chrome.storage.session.get('lastRun');
  if (!lastRun) return null;
  return { at: lastRun.at, kind: lastRun.kind, summary: lastRun.summary };
}

/** Put groups, order and closed tabs back the way the last run found them. */
export async function undoLast() {
  const { lastRun } = await chrome.storage.session.get('lastRun');
  if (!lastRun?.snapshot) return { ok: false, summary: 'Nothing to undo' };
  const snap = lastRun.snapshot;

  await withBusy(async () => {
    // 1. Reopen what we closed.
    const idMap = new Map();
    for (const c of [...snap.closed].sort((a, b) => a.index - b.index)) {
      const base = { index: c.index, active: false };
      const url = c.url && !/^chrome:\/\/(newtab|new-tab-page)/.test(c.url) ? { url: c.url } : {};
      try {
        const t = await chrome.tabs.create({ ...base, ...url, windowId: c.windowId });
        idMap.set(c.id, t.id);
      } catch {
        try {
          const t = await chrome.tabs.create({ ...base, ...url });
          idMap.set(c.id, t.id);
        } catch {
          /* e.g. a chrome:// page the extension is not allowed to open */
        }
      }
    }

    // 2. Everything we touched that still exists, under its current id.
    const open = await openTabs();
    const entries = snap.tabs.map((e) => ({ ...e, id: idMap.get(e.id) ?? e.id })).filter((e) => open.has(e.id));

    // 3. Pull them out of the groups we made, then put them back where they were, a run of neighbours at a time.
    const grouped = entries.filter((e) => (open.get(e.id).groupId ?? -1) !== -1).map((e) => e.id);
    if (grouped.length) await chrome.tabs.ungroup(grouped).catch(() => {});

    const order = entries.filter((e) => !e.pinned).sort((a, b) => a.windowId - b.windowId || a.index - b.index);
    for (let i = 0, end = 1; i < order.length; i = end, end = i + 1) {
      while (end < order.length && order[end].windowId === order[i].windowId && order[end].index === order[end - 1].index + 1) end++;
      const run = order.slice(i, end).map((e) => e.id);
      await chrome.tabs.move(run, { index: order[i].index, windowId: order[i].windowId }).catch(() => {});
    }

    // 4. Regroup what used to be grouped, re-creating groups that vanished.
    const byOld = new Map();
    for (const e of entries) {
      if (e.groupId === -1 || e.pinned) continue;
      if (!byOld.has(e.groupId)) byOld.set(e.groupId, []);
      byOld.get(e.groupId).push(e);
    }
    for (const [oldGid, members] of byOld) {
      const tabIds = members.map((m) => m.id);
      try {
        if (await groupExists(oldGid)) {
          await chrome.tabs.group({ tabIds, groupId: oldGid });
        } else {
          const meta = snap.groups[oldGid] || {};
          const gid = await chrome.tabs.group({ tabIds, createProperties: { windowId: members[0].windowId } });
          await chrome.tabGroups.update(gid, {
            title: meta.title || '',
            color: meta.color || 'grey',
            collapsed: !!meta.collapsed,
          });
        }
      } catch (err) {
        console.warn('[Chromastone] undo could not regroup', err);
      }
    }

    // 5. Names and collapsed state of groups that survived (undoes "name unnamed groups").
    for (const [gid, meta] of Object.entries(snap.groups)) {
      if (await groupExists(+gid)) {
        await chrome.tabGroups.update(+gid, { title: meta.title, collapsed: meta.collapsed }).catch(() => {});
      }
    }
  });

  await chrome.storage.session.remove('lastRun');
  return { ok: true, summary: 'Undone' };
}
