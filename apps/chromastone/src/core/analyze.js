// Turn a raw chrome tab into an "analysis": what site it is, what kind of thing, and what it is about.

import { classifyUrl, repoOf, searchQueryOf, BRAND_TOKENS } from './taxonomy.js';
import { normalizeUrl, parseUrl, isWeb } from './url.js';
import { tokenize, stem, isStop, cleanTitle, pathWords, looksLikeUrl } from './text.js';

/**
 * @param {chrome.tabs.Tab} tab
 * @returns analysis object used by every planning step
 */
export function analyzeTab(tab, { boilerplate = null } = {}) {
  // A tab navigating away from the new-tab page has url=newtab but pendingUrl=real page: trust the real page.
  const pending = tab.pendingUrl && classifyUrl(tab.pendingUrl).kind !== 'blank' ? tab.pendingUrl : '';
  const url = pending || tab.url || '';
  const cls = classifyUrl(url, tab.title || '');
  const u = parseUrl(url);
  const web = isWeb(u);

  const rawTitle = tab.title || '';
  const titleOk = !looksLikeUrl(rawTitle, url);
  const title = titleOk ? cleanTitle(rawTitle, cls.site, cls.host, boilerplate?.get(cls.domain)) : '';
  const query = web ? searchQueryOf(url, cls.cat) : '';
  const repo = web ? repoOf(url) : null;

  // A tab's own site name is noise when the site is a platform ("GitHub", "YouTube") or an unknown domain
  // ("some-cool-tool.io"), but signal when it names a topic: the Python docs are about Python.
  const brandWords = new Set(
    [cls.site, (cls.host || '').split('.')[0], (cls.domain || '').split('.')[0]]
      .filter(Boolean)
      .flatMap((s) => s.toLowerCase().split(/[^a-z0-9]+/))
      .filter((w) => cls.cat === 'unknown' || BRAND_TOKENS.has(w)),
  );

  // terms = stems of meaningful words, plus adjacent-word pairs from the title
  const terms = new Set();
  const surface = new Map(); // term -> [surface forms]
  const addTerm = (term, surf) => {
    terms.add(term);
    if (!surface.has(term)) surface.set(term, []);
    surface.get(term).push(surf);
  };

  const consume = (text, { pairs }) => {
    const toks = tokenize(text);
    let prev = null;
    for (const t of toks) {
      const keep = !isStop(t.lower) && !brandWords.has(t.lower) && !BRAND_TOKENS.has(t.lower);
      if (!keep) {
        prev = null;
        continue;
      }
      const s = stem(t.lower);
      addTerm(s, t.surface);
      if (pairs && prev) addTerm(`${prev.s} ${s}`, `${prev.surface} ${t.surface}`);
      prev = { s, surface: t.surface };
    }
  };

  consume(title, { pairs: true });
  if (query) consume(query, { pairs: true });
  if (web && u) consume(pathWords(u.pathname), { pairs: false });
  if (repo) consume(repo.split('/')[1].replace(/[-_.]+/g, ' '), { pairs: false });

  return {
    id: tab.id,
    windowId: tab.windowId,
    index: tab.index,
    groupId: tab.groupId ?? -1,
    pinned: !!tab.pinned,
    active: !!tab.active,
    audible: !!tab.audible,
    loading: tab.status === 'loading',
    openerTabId: tab.openerTabId ?? null,
    lastAccessed: tab.lastAccessed ?? null,
    url,
    rawTitle,
    title,
    favIconUrl: tab.favIconUrl || '',
    norm: normalizeUrl(url),
    kind: cls.kind,
    cat: cls.cat,
    site: cls.site,
    key: cls.key,
    domain: cls.domain,
    host: cls.host,
    repo,
    query,
    terms,
    surface,
  };
}
