// Finding tabs that are "about the same thing", and naming that thing.

import { tokenize, stem, isStop } from './text.js';

const isPair = (t) => t.includes(' ');

/** A term is "strong" when two tabs sharing it is already meaningful evidence. */
function isStrong(term, df, n) {
  if (isPair(term)) return true;
  return term.length >= 5 && df <= Math.max(3, 0.4 * n);
}

/** How much independent evidence tabs share: each shared word counts 1, each shared word pair counts 2. */
function evidence(members) {
  let shared = [...members[0].terms];
  for (const m of members.slice(1)) shared = shared.filter((t) => m.terms.has(t));
  return shared.reduce((n, t) => n + (t.length >= 3 ? (isPair(t) ? 2 : 1) : 0), 0);
}

/**
 * Greedy topic clustering. Repeatedly picks the best shared term, forms a cluster of the tabs
 * that contain it, removes them, and repeats on what is left.
 *
 * @param items     analyses (need .id, .key, .terms)
 * @param opts.crossSite  require the shared term to span at least two different sites
 * @param opts.minSize    cluster size for ordinary terms (strong terms may form clusters of 2)
 * @param opts.strongMin  smallest cluster allowed at all (user's "min tabs per group")
 * @returns [{ ids: number[], seed: string }]
 */
export function clusterByTerms(items, { crossSite = true, minSize = 3, strongMin = 2, accept = null } = {}) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const remaining = new Set(byId.keys());
  const clusters = [];
  const banned = new Set(); // seeds the caller refused; their tabs stay available for other clusters

  for (;;) {
    const df = new Map();
    for (const id of remaining) {
      for (const t of byId.get(id).terms) {
        if (!df.has(t)) df.set(t, []);
        df.get(t).push(id);
      }
    }
    const n = remaining.size;
    let best = null;

    for (const [term, ids] of df) {
      if (ids.length < 2 || term.length < 3 || banned.has(term)) continue;
      const sites = new Set(ids.map((id) => byId.get(id).key));
      if (crossSite && sites.size < 2) continue;
      // Three-letter words ("air", "pro", "web") only count with broad support.
      if (term.length === 3 && (ids.length < 3 || sites.size < 3)) continue;
      const strong = isStrong(term, ids.length, n);
      const needed = Math.max(strongMin, strong ? 2 : minSize);
      if (ids.length < needed) continue;
      const score =
        Math.pow(ids.length, 1.2) *
        (1 + Math.min(term.length, 10) / 20) *
        (isPair(term) ? 1.15 : 1) *
        (1 + 0.15 * (sites.size - 1));
      if (!best || score > best.score) best = { term, ids, score };
    }

    if (!best) break;
    // Two tabs sharing a single ordinary word is coincidence ("I built a..." / "Built-in functions").
    // A pair needs two independent shared terms, or a shared word pair.
    if (best.ids.length === 2 && evidence(best.ids.map((id) => byId.get(id))) < 2) {
      banned.add(best.term);
      continue;
    }
    if (accept && !accept(best.ids, best.term)) {
      banned.add(best.term);
      continue;
    }
    clusters.push({ ids: best.ids, seed: best.term });
    for (const id of best.ids) remaining.delete(id);
  }
  return clusters;
}

function displayPhrase(forms) {
  const counts = new Map();
  for (const f of forms) counts.set(f, (counts.get(f) || 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0] || '';
  return best
    .split(/\s+/)
    .map((w) => {
      if (/^[A-Z0-9+#]{2,5}$/.test(w)) return w; // AWS, CSS, GPT
      if (/[a-z][A-Z]/.test(w)) return w; // iPhone, TypeScript
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
}

function formsFor(members, term) {
  const out = [];
  for (const m of members) {
    const s = m.surface.get(term);
    if (s) out.push(...s);
  }
  return out;
}

/**
 * Name a set of tabs by what they share. Returns '' when they share nothing nameable.
 * Preference: a search query the tabs came from, then the most widely shared term(s).
 */
export function topicLabel(members, seed = null) {
  const n = members.length;
  if (!n) return '';

  const cov = new Map();
  for (const m of members) for (const t of m.terms) cov.set(t, (cov.get(t) || 0) + 1);

  // 1. A search query that the cluster is built around makes the best title.
  for (const m of members) {
    if (!m.query) continue;
    const toks = tokenize(m.query).filter((t) => !isStop(t.lower));
    if (!toks.length) continue;
    const stems = new Set(toks.map((t) => stem(t.lower)));
    const hitsSeed = seed ? stems.has(seed) || [...stems].some((s) => seed.includes(s)) : true;
    if (hitsSeed) {
      return toks
        .slice(0, 3)
        .map((t) => displayPhrase([t.surface]))
        .join(' ');
    }
  }

  // 2. Most widely shared terms.
  const need = Math.max(2, Math.ceil(n * 0.5));
  const cands = [...cov.entries()]
    .filter(([t, c]) => c >= need && t.length >= 3)
    .sort((a, b) => b[1] - a[1] || Number(isPair(b[0])) - Number(isPair(a[0])) || b[0].length - a[0].length);
  if (!cands.length) return seed ? displayPhrase(formsFor(members, seed)) : '';

  const [t1, c1] = cands[0];
  if (isPair(t1)) return displayPhrase(formsFor(members, t1));

  const t2 = cands.find(([t, c]) => t !== t1 && !isPair(t) && c >= c1 * 0.75 && !t.includes(t1) && !t1.includes(t));
  if (!t2) return displayPhrase(formsFor(members, t1));

  // keep the order the words appear in the first title that has both
  const probe = members.find((m) => m.terms.has(t1) && m.terms.has(t2[0]));
  const lower = (probe?.title || '').toLowerCase();
  const first = lower.indexOf(t1) <= lower.indexOf(t2[0]) ? [t1, t2[0]] : [t2[0], t1];
  return first.map((t) => displayPhrase(formsFor(members, t))).join(' ');
}
