// Turning page titles and URLs into comparable "terms". Pure functions.

const STOP = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both but by
  can cannot could did do does doing down during each few for from further had has have having he her here hers him his how
  i if in into is it its just me more most my no nor not now of off on once only or other our out over own same she should
  so some such than that the their them then there these they this those through to too under until up us very was we were
  what when where which while who whom why will with would you your yours
  home homepage page pages official site website www http https com org net html php login log sign signin signup register
  account accounts free online new newest best top get got guide guides tutorial tutorials review reviews video videos watch
  download downloads app apps tool tools vs versus list lists example examples update updates latest today view search
  results result image images blog post posts article articles faq help support docs doc documentation api read more using
  use used via full complete ultimate easy simple quick beginner beginners introduction intro overview getting started step
  steps tips tricks ways thing things need make makes made like untitled loading undefined null
  built build builds building making working works work learn learning explained explain understanding understand difference
  differences basics basic advanced course courses class classes lesson lessons part chapter episode good great pricing price
  prices dashboard settings profile index welcome people person things stuff really going want know make takes take gets
  getting everything something anything nothing first second last next previous`
    .split(/\s+/)
    .filter(Boolean),
);

const SHORT_OK = new Set(['ai', 'js', 'ts', 'ui', 'ux', 'db', 'vr', 'ar', 'ml', 'os', 'pc', 'tv', '3d', '4k']);

export function isStop(w) {
  return STOP.has(w);
}

/** Splits into lowercase word tokens, keeping the original surface form. */
export function tokenize(text) {
  if (!text) return [];
  const clean = String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]s\b/gi, '');
  const out = [];
  for (const raw of clean.split(/[^\p{L}\p{N}+#]+/u)) {
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (/^\d+$/.test(lower)) continue; // pure numbers carry no topic
    if (lower.length < 3 && !SHORT_OK.has(lower)) continue;
    out.push({ lower, surface: raw });
  }
  return out;
}

/** Light stemmer: plural folding only. Matching uses stems, display uses the surface form. */
export function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ches|shes|sses|xes|zes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

export function looksLikeUrl(title, url) {
  if (!title) return true;
  const t = title.trim().toLowerCase();
  return t === (url || '').toLowerCase() || /^(https?:\/\/|www\.)/.test(t) || /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/.test(t);
}

const TITLE_SEP = /\s+[|·•—–-]\s+|\s+::\s+|\s+»\s+|\s+\/\/\s+/;

export function titleSegments(title) {
  return (title || '').split(TITLE_SEP).map((p) => p.trim()).filter(Boolean);
}

/**
 * Titles on one site share branding: "... - Stack Overflow", "... | The New York Times".
 * A first or last segment that repeats across most of a domain's tabs is boilerplate, not content.
 * @param items [{ domain, title }]
 * @returns Map(domain -> Set(lowercased segments))
 */
export function findBoilerplate(items) {
  const byDomain = new Map();
  for (const it of items) {
    if (!it.domain || !it.title) continue;
    if (!byDomain.has(it.domain)) byDomain.set(it.domain, []);
    byDomain.get(it.domain).push(titleSegments(it.title));
  }
  const out = new Map();
  for (const [domain, list] of byDomain) {
    if (list.length < 2) continue;
    const counts = new Map();
    for (const segs of list) {
      if (segs.length < 2) continue;
      for (const seg of new Set([segs[0], segs[segs.length - 1]])) {
        const k = seg.toLowerCase();
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
    const common = new Set([...counts].filter(([, n]) => n >= 2 && n >= list.length * 0.6).map(([k]) => k));
    if (common.size) out.set(domain, common);
  }
  return out;
}

/**
 * Strip the site name out of a page title: "Fix CORS errors - Stack Overflow" -> "Fix CORS errors".
 * A segment is dropped when it is boilerplate for the domain, or is (nearly) just the site's name.
 * "Python 3.13 documentation" survives on docs.python.org: that segment is content.
 */
export function cleanTitle(title, siteName = '', host = '', boilerplate = null) {
  if (!title) return '';
  const parts = titleSegments(title);
  if (parts.length < 2) return title.trim();
  const brands = [siteName, (host || '').split('.')[0]]
    .map((s) => (s || '').toLowerCase().trim())
    .filter((s) => s.length >= 2);
  const isBrand = (p) => {
    const l = p.trim().toLowerCase();
    if (boilerplate && boilerplate.has(l)) return true;
    const words = l.split(/\s+/).length;
    return brands.some((b) => l === b || (words <= 2 && ((b.length >= 3 && l.includes(b)) || (l.length >= 3 && b.includes(l)))));
  };
  const kept = parts.filter((p) => !isBrand(p));
  if (kept.length) return kept.join(' ').trim();
  return parts[0].trim();
}

/** Words from the readable part of a URL path: /how-to-set-up-nginx-proxy -> how to set up nginx proxy. */
export function pathWords(pathname) {
  const words = [];
  for (const seg of pathname.split('/')) {
    if (!seg || seg.length > 90) continue;
    if (/^[0-9a-f-]{16,}$/i.test(seg) || /^\d+$/.test(seg)) continue; // ids
    if (!/[-_]/.test(seg)) continue; // single words like "issues" are routes, not topics
    try {
      words.push(decodeURIComponent(seg).replace(/[-_.]+/g, ' '));
    } catch {
      words.push(seg.replace(/[-_.]+/g, ' '));
    }
  }
  return words.join(' ');
}

export function titleCase(s) {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z0-9+#]{2,5}$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Pick a display form for a word: keep original ALLCAPS acronyms and CamelCase, else Title Case. */
export function displayWord(surfaces) {
  const counts = new Map();
  for (const s of surfaces) counts.set(s, (counts.get(s) || 0) + 1);
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0] || [''];
  if (!best) return '';
  if (/^[A-Z0-9+#]{2,5}$/.test(best)) return best; // AWS, CSS, GPT
  if (/[a-z][A-Z]/.test(best)) return best; // iPhone, TypeScript
  return best.charAt(0).toUpperCase() + best.slice(1).toLowerCase();
}

export function truncate(s, max) {
  if (s.length <= max) return s;
  return s.slice(0, max - 1).trimEnd() + '…';
}
