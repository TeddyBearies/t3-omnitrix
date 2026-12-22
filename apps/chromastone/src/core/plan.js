// The brain of Goop. Takes the tabs and groups of a browser, returns a plan.
// Pure: no chrome.* calls. The plan is plain JSON; apply.js is what touches the browser.

import { analyzeTab } from './analyze.js';
import { DEFAULTS } from './defaults.js';
import { CATEGORIES } from './taxonomy.js';
import { clusterByTerms, topicLabel } from './topics.js';
import { tokenize, stem, isStop, truncate, findBoilerplate } from './text.js';
import { classifyUrl } from './taxonomy.js';

export { DEFAULTS };

export const TOPIC_EMOJI = '🧭';

// Leftovers from related categories can still make one group between them (a lone Gmail + a lone Slack).
const FAMILIES = [
  { cats: ['mail', 'chat'], label: 'Comms', cat: 'chat' },
  { cats: ['video', 'music'], label: 'Media', cat: 'video' },
  { cats: ['news', 'reference'], label: 'Reading', cat: 'news' },
];
const COLOR_ORDER = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];
const MAX_LABEL = 24;

export function stripLabel(title) {
  return (title || '').replace(/[\p{Extended_Pictographic}\uFE0F\u200d]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function groupBy(arr, fn) {
  const m = new Map();
  for (const x of arr) {
    const k = fn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

/* ------------------------------------------------------------------ fixes */

function rankKeep(a, b) {
  return (
    Number(b.pinned) - Number(a.pinned) ||
    Number(b.active) - Number(a.active) ||
    Number(b.audible) - Number(a.audible) ||
    Number(b.groupId !== -1) - Number(a.groupId !== -1) ||
    (b.lastAccessed || 0) - (a.lastAccessed || 0) ||
    a.index - b.index
  );
}

function findDuplicates(all) {
  const fixes = [];
  const byNorm = groupBy(
    all.filter((a) => a.kind !== 'blank' && a.url),
    (a) => a.norm,
  );
  for (const list of byNorm.values()) {
    if (list.length < 2) continue;
    const ranked = [...list].sort(rankKeep);
    const keep = ranked[0];
    const close = ranked.slice(1).filter((a) => !a.pinned && !a.active && !a.audible);
    if (!close.length) continue;
    fixes.push({
      kind: 'dedupe',
      keepTabId: keep.id,
      tabIds: close.map((a) => a.id),
      title: keep.rawTitle || keep.url,
      windowId: keep.windowId,
    });
  }
  return fixes;
}

/* --------------------------------------------------------------- existing */

function profileOf(g, list) {
  const members = list.filter((a) => a.groupId === g.id);
  const sites = new Map();
  const cats = new Map();
  for (const m of members) {
    sites.set(m.key, (sites.get(m.key) || 0) + 1);
    if (m.cat !== 'unknown') cats.set(m.cat, (cats.get(m.cat) || 0) + 1);
  }
  const [domCat, domCount] = [...cats.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  const label = stripLabel(g.title);
  const siteNames = new Set(members.map((m) => m.site.toLowerCase()));
  const labelStems = new Set(
    tokenize(label)
      .filter((t) => !isStop(t.lower) && t.lower.length >= 4)
      .map((t) => stem(t.lower)),
  );
  const catMeta = domCat ? CATEGORIES[domCat] : null;
  return {
    id: g.id,
    title: g.title,
    label,
    members,
    sites,
    domCat,
    domShare: members.length ? domCount / members.length : 0,
    isSiteNamed: !!label && siteNames.has(label),
    isCatNamed: !!catMeta && (label === catMeta.label.toLowerCase() || catMeta.syn.includes(label)),
    labelStems,
  };
}

function adoptScore(a, p) {
  if (!p.members.length || !p.label) return 0;
  let s = 0;
  const siteCount = p.sites.get(a.key) || 0;
  const share = siteCount / p.members.length;
  if (siteCount && (share >= 0.4 || p.isSiteNamed)) s += 3 + share;
  if (!p.isSiteNamed && a.cat !== 'unknown' && p.domCat === a.cat) {
    if (p.isCatNamed && p.domShare >= 0.6) s += 3;
    else if (p.domShare >= 0.8 && p.members.length >= 3) s += 3;
  }
  for (const w of p.labelStems) {
    if (a.terms.has(w)) {
      s += 3;
      break;
    }
  }
  return s;
}

/* ---------------------------------------------------------------- naming */

function majorityCat(members) {
  const counts = new Map();
  for (const m of members) if (m.cat !== 'unknown') counts.set(m.cat, (counts.get(m.cat) || 0) + 1);
  const [cat, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  return { cat, share: members.length ? n / members.length : 0 };
}

/** Name for an arbitrary set of tabs (used for groups you made but never named). */
export function describeTabs(members) {
  const sites = new Set(members.map((m) => m.key));
  if (sites.size === 1 && members[0].site) return { label: members[0].site, cat: members[0].cat, kind: 'site' };
  const { cat, share } = majorityCat(members);
  const topic = topicLabel(members);
  if (topic && share < 0.8) return { label: topic, cat: share >= 0.5 ? cat : 'unknown', kind: 'topic' };
  if (cat && share >= 0.5) return { label: CATEGORIES[cat].label, cat, kind: 'category' };
  return { label: topic || 'Group', cat: 'unknown', kind: 'topic' };
}

/* ------------------------------------------------------------- per window */

function planWindow({ windowId, list, existing, S, mode, opted, closing, now, mkGroup }) {
  const out = [];

  const eligible = list.filter((a) => {
    if (closing.has(a.id) || a.pinned || a.kind === 'blank') return false;
    if (!S.includeGrouped && a.groupId !== -1) return false;
    if (mode === 'auto' && (a.active || a.loading || !a.url || opted.has(a.id))) return false;
    return true;
  });

  let pool = [...eligible];
  const take = (tabs) => {
    const gone = new Set(tabs.map((t) => t.id));
    pool = pool.filter((t) => !gone.has(t.id));
  };
  const emit = (g) => {
    out.push(mkGroup({ windowId, ...g }));
    take(g.tabs);
  };

  // 0. Stale tabs: untouched for a long time.
  if (S.staleDays > 0 && mode !== 'auto') {
    const cutoff = now - S.staleDays * 864e5;
    const stale = pool.filter((a) => a.lastAccessed && a.lastAccessed < cutoff && !a.active && !a.audible);
    if (stale.length >= Math.max(2, S.minGroupSize)) {
      emit({
        kind: 'stale',
        label: CATEGORIES.stale.label,
        cat: 'stale',
        tabs: stale,
        collapse: true,
        reason: `Untouched for ${S.staleDays}+ days`,
      });
    }
  }

  // 1. Loose tabs that clearly belong to a group you already have.
  if (S.adoptIntoExisting && !S.includeGrouped && existing.length) {
    const profiles = existing.map((g) => profileOf(g, list));
    const joins = new Map();
    for (const a of pool) {
      let best = null;
      for (const p of profiles) {
        const s = adoptScore(a, p);
        if (s >= 3 && (!best || s > best.s)) best = { p, s };
      }
      if (best) {
        if (!joins.has(best.p.id)) joins.set(best.p.id, { p: best.p, tabs: [] });
        joins.get(best.p.id).tabs.push(a);
      }
    }
    for (const { p, tabs } of joins.values()) {
      emit({
        kind: 'join',
        label: p.title,
        cat: p.domCat || 'unknown',
        tabs,
        joinGroupId: p.id,
        reason: `Matches your group “${truncate(p.title.trim() || 'Untitled', 20)}”`,
      });
    }
  }

  // 2. A GitHub / GitLab project with several tabs open.
  const repoTabs = groupBy(
    pool.filter((a) => a.repo),
    (a) => a.repo,
  );
  for (const [repo, tabs] of repoTabs) {
    if (tabs.length < Math.max(3, S.minGroupSize)) continue;
    emit({ kind: 'repo', label: repo.split('/')[1], cat: 'dev', tabs, reason: `Project ${repo}` });
  }

  // 3. A search and the tabs you opened from its results.
  for (const s of pool.filter((a) => a.query)) {
    if (!pool.includes(s)) continue;
    const kids = pool.filter((a) => a.openerTabId === s.id);
    if (kids.length < 2) continue;
    const members = [s, ...kids];
    const label = topicLabel(members) || truncate(s.query, MAX_LABEL);
    const { cat, share } = majorityCat(kids);
    emit({
      kind: 'research',
      label,
      cat: share >= 0.5 ? cat : 'unknown',
      tabs: members,
      reason: `Opened from the search “${truncate(s.query, 40)}”`,
    });
  }

  // 4. The same subject across different sites.
  const webPool = () => pool.filter((a) => a.kind === 'web' && a.terms.size);
  // A topic that just re-describes a whole category ("world" across two news sites) is not a topic:
  // the category pass names it better. A sub-topic inside a bigger category is worth keeping.
  const restatesCategory = (ids) => {
    const members = pool.filter((a) => ids.includes(a.id));
    const { cat, share } = majorityCat(members);
    if (!cat || share < 0.8) return false;
    return pool.filter((a) => a.cat === cat).length <= members.length;
  };
  for (const c of clusterByTerms(webPool(), {
    crossSite: true,
    minSize: 3,
    strongMin: S.minGroupSize,
    accept: (ids) => !restatesCategory(ids),
  })) {
    const tabs = pool.filter((a) => c.ids.includes(a.id));
    if (tabs.length < S.minGroupSize) continue;
    const label = topicLabel(tabs, c.seed);
    if (!label) continue;
    const { cat, share } = majorityCat(tabs);
    emit({
      kind: 'topic',
      label,
      cat: share >= 0.5 ? cat : 'unknown',
      tabs,
      reason: `Shared topic across ${new Set(tabs.map((t) => t.key)).size} sites`,
    });
  }

  // 5. Categories. A big category splits into per-site groups when that leaves a clean result.
  const byCat = groupBy(
    pool.filter((a) => a.cat !== 'unknown'),
    (a) => a.cat,
  );
  for (const [cat, arr] of byCat) {
    const meta = CATEGORIES[cat];
    const min = meta.weak ? Math.max(3, S.minGroupSize) : S.minGroupSize;
    if (arr.length < min) continue;

    let rest = arr;
    if (arr.length >= S.splitAt) {
      const bySite = [...groupBy(arr, (a) => a.key).values()].filter((v) => v.length >= S.siteMin);
      const used = new Set(bySite.flat().map((a) => a.id));
      const left = arr.filter((a) => !used.has(a.id));
      if (bySite.length && (left.length === 0 || left.length >= min)) {
        for (const v of bySite) {
          emit({ kind: 'site', label: v[0].site, cat, tabs: v, reason: `${v.length} ${v[0].site} tabs` });
        }
        rest = left;
      }
    }
    if (rest.length >= min) {
      const oneSite = new Set(rest.map((a) => a.key)).size === 1;
      emit({
        kind: oneSite ? 'site' : 'category',
        label: oneSite ? rest[0].site : meta.label,
        cat,
        tabs: rest,
        reason: oneSite ? `${rest.length} ${rest[0].site} tabs` : `${rest.length} ${meta.label.toLowerCase()} tabs`,
      });
    }
  }

  // 5b. Related categories pool what is left over.
  for (const fam of FAMILIES) {
    const arr = pool.filter((a) => fam.cats.includes(a.cat));
    if (arr.length >= S.minGroupSize && new Set(arr.map((a) => a.cat)).size > 1) {
      emit({ kind: 'category', label: fam.label, cat: fam.cat, tabs: arr, reason: `${arr.length} ${fam.label.toLowerCase()} tabs` });
    }
  }

  // 6. Sites we do not recognise, grouped by domain when there are several.
  for (const [key, tabs] of groupBy(
    pool.filter((a) => a.cat === 'unknown' && a.kind === 'web'),
    (a) => a.key,
  )) {
    if (tabs.length < S.minGroupSize) continue;
    emit({ kind: 'site', label: tabs[0].site, cat: 'unknown', tabs, reason: `${tabs.length} tabs on ${key}` });
  }

  // 7. Whatever is left: look for a shared subject even within one site.
  for (const c of clusterByTerms(webPool(), { crossSite: false, minSize: 3, strongMin: S.minGroupSize })) {
    const tabs = pool.filter((a) => c.ids.includes(a.id));
    if (tabs.length < S.minGroupSize) continue;
    const label = topicLabel(tabs, c.seed);
    if (!label) continue;
    const { cat, share } = majorityCat(tabs);
    emit({ kind: 'topic', label, cat: share >= 0.5 ? cat : 'unknown', tabs, reason: 'Shared topic' });
  }

  return { groups: out, loose: pool };
}

/* ------------------------------------------------------------------ main */

/**
 * @param input.tabs      chrome tabs in scope
 * @param input.groups    chrome tab groups in scope ({id,title,color,collapsed,windowId})
 * @param input.settings  see DEFAULTS
 * @param input.mode      'manual' (popup) | 'quick' (shortcut) | 'auto' (background tidy)
 * @param input.optedOut  tab ids the user pulled out of a group; auto mode leaves them alone
 */
export function buildPlan({ tabs, groups = [], settings = {}, mode = 'manual', now = Date.now(), optedOut = [] }) {
  const S = { ...DEFAULTS, ...settings };
  if (mode === 'auto') S.includeGrouped = false;
  const opted = new Set(optedOut);
  const boilerplate = findBoilerplate(
    tabs.map((t) => ({ domain: classifyUrl(t.url || t.pendingUrl || '', t.title || '').domain, title: t.title || '' })),
  );
  const all = tabs.map((t) => analyzeTab(t, { boilerplate }));
  const plan = { mode, createdAt: now, groups: [], fixes: [], tabs: {}, windows: [], stats: {} };

  for (const a of all) {
    plan.tabs[a.id] = {
      title: a.rawTitle || a.url,
      url: a.url,
      favIconUrl: a.favIconUrl,
      site: a.site,
      windowId: a.windowId,
      groupId: a.groupId,
      pinned: a.pinned,
    };
  }

  let gseq = 0;
  let fseq = 0;
  const addFix = (f) => plan.fixes.push({ id: `f${++fseq}`, enabled: true, ...f });

  // Fixes that close tabs. They happen first, so the rest of the plan ignores those tabs.
  const closing = new Set();
  if (mode !== 'auto') {
    if (S.dedupe !== 'off') {
      for (const f of findDuplicates(all)) {
        const enabled = mode === 'manual' || S.dedupe === 'always';
        addFix({ ...f, enabled });
        if (enabled) f.tabIds.forEach((id) => closing.add(id));
      }
    }
    if (S.closeBlanks) {
      // Only pages that are verifiably empty: the real new-tab page, or about:blank with no title.
      // (An about:blank tab with a title may be a web app's scratch window; leave it alone.)
      const emptyBlank = (a) => /^(chrome|edge|brave):\/\/(newtab|new-tab-page)/i.test(a.url) || !a.rawTitle || a.rawTitle === 'about:blank';
      const blanks = all.filter(
        (a) => a.kind === 'blank' && emptyBlank(a) && !a.active && !a.pinned && !a.audible && !a.loading && a.groupId === -1,
      );
      for (const [windowId, tabsInWindow] of groupBy(blanks, (a) => a.windowId)) {
        addFix({ kind: 'blank', windowId, tabIds: tabsInWindow.map((a) => a.id), enabled: true });
        tabsInWindow.forEach((a) => closing.add(a.id));
      }
    }
  }

  const mkGroup = ({ windowId, kind, label, cat, tabs, collapse = false, joinGroupId = null, reason = '' }) => {
    const meta = CATEGORIES[cat] || CATEGORIES.unknown;
    const isTopic = kind === 'topic' || kind === 'research';
    const emoji = cat === 'unknown' ? (isTopic ? TOPIC_EMOJI : meta.emoji) : meta.emoji;
    const ordered = [...tabs].sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index);
    return {
      id: `g${++gseq}`,
      windowId,
      kind,
      label: truncate(label, MAX_LABEL),
      emoji,
      cat,
      color: cat === 'unknown' ? null : meta.color,
      tabIds: ordered.map((t) => t.id),
      joinGroupId,
      collapse,
      reason,
      enabled: true,
    };
  };

  const byWindow = groupBy(all, (a) => a.windowId);
  let loose = 0;
  for (const [windowId, list] of byWindow) {
    const existing = groups.filter((g) => g.windowId === windowId);
    plan.windows.push({ windowId, tabCount: list.length });

    const { groups: made, loose: left } = planWindow({
      windowId,
      list,
      existing,
      S,
      mode,
      opted,
      closing,
      now,
      mkGroup,
    });
    loose += left.length;

    // Auto mode is conservative: join existing groups, or form clear new ones.
    const kept = mode === 'auto' ? made.filter((g) => g.joinGroupId !== null || g.tabIds.length >= S.autoMinNew) : made;

    // A new group whose name matches one you already have just joins it.
    if (!S.includeGrouped) {
      const byLabel = new Map(existing.map((g) => [stripLabel(g.title), g]));
      for (const g of kept) {
        if (g.joinGroupId !== null) continue;
        const hit = byLabel.get(g.label.toLowerCase());
        if (hit) {
          g.joinGroupId = hit.id;
          g.kind = 'join';
          g.label = hit.title;
          g.reason = `Matches your group “${truncate(hit.title.trim() || 'Untitled', 20)}”`;
        }
      }
    }

    // Unique names and colors within the window.
    const usedColors = new Set(S.includeGrouped ? [] : existing.map((g) => g.color));
    const usedNames = new Set(S.includeGrouped ? [] : existing.map((g) => stripLabel(g.title)));
    for (const g of [...kept].sort((a, b) => b.tabIds.length - a.tabIds.length)) {
      if (g.joinGroupId !== null) continue;
      let name = g.label;
      for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = `${g.label} ${n}`;
      g.label = name;
      usedNames.add(name.toLowerCase());

      const want = g.color || COLOR_ORDER[hash(g.label) % (COLOR_ORDER.length - 1)];
      g.color = usedColors.has(want) ? COLOR_ORDER.find((c) => !usedColors.has(c)) || want : want;
      usedColors.add(g.color);
    }
    plan.groups.push(...kept);

    // Fixes on groups you already have.
    if (!S.includeGrouped && mode !== 'auto') {
      for (const g of existing) {
        const members = list.filter((a) => a.groupId === g.id && !closing.has(a.id));
        if (!members.length) continue;
        if (S.nameUnnamed && !(g.title || '').trim()) {
          const d = describeTabs(members);
          const meta = CATEGORIES[d.cat] || CATEGORIES.unknown;
          addFix({
            kind: 'name',
            windowId,
            groupId: g.id,
            label: truncate(d.label, MAX_LABEL),
            emoji: d.cat === 'unknown' ? TOPIC_EMOJI : meta.emoji,
            tabIds: members.map((m) => m.id),
          });
        } else if (S.ungroupSingles && members.length === 1) {
          addFix({ kind: 'single', windowId, groupId: g.id, tabIds: [members[0].id], title: g.title });
        }
      }
    }
  }

  const grouped = plan.groups.reduce((n, g) => n + g.tabIds.length, 0);
  plan.stats = {
    tabs: all.length,
    pinned: all.filter((a) => a.pinned).length,
    groups: plan.groups.length,
    newGroups: plan.groups.filter((g) => g.joinGroupId === null).length,
    tabsGrouped: grouped,
    loose,
    duplicates: plan.fixes.filter((f) => f.kind === 'dedupe').reduce((n, f) => n + f.tabIds.length, 0),
    blanks: plan.fixes.filter((f) => f.kind === 'blank').reduce((n, f) => n + f.tabIds.length, 0),
    renames: plan.fixes.filter((f) => f.kind === 'name').length,
  };
  return plan;
}

/** The title Chrome will show for a group in a plan. */
export function displayTitle(group, useEmoji = false) {
  return useEmoji && group.emoji ? `${group.emoji} ${group.label}` : group.label;
}
