// URL helpers. Pure functions, no chrome.* calls, so they are unit-testable in Node.

const TRACKING_PARAM =
  /^(utm_.*|fbclid|gclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|igsh|_ga|_gl|yclid|dclid|twclid|ttclid|ref_src|spm|si|pp|feature|sxsrf|ved|ei|sca_esv)$/i;

// Hosts where the subdomain is a different owner, so "registrable domain" needs one more label.
const PRIVATE_SUFFIXES = [
  'github.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com',
  'web.app', 'firebaseapp.com', 'onrender.com', 'fly.dev', 'blogspot.com', 'wordpress.com',
  'substack.com', 'notion.site', 'atlassian.net', 'sharepoint.com', 'myshopify.com',
  'azurewebsites.net', 'appspot.com', 'readthedocs.io', 'gitbook.io', 'webflow.io',
  'glitch.me', 'repl.co', 'replit.app', 'framer.website', 'framer.app', 'lovable.app',
];

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob']);

export function parseUrl(raw) {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function isWeb(u) {
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
}

export function hostOf(u) {
  return u.hostname.toLowerCase().replace(/^www\./, '');
}

export function isIp(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

export function isLocalHost(host) {
  return host === 'localhost' || host.endsWith('.localhost') || isIp(host) || host.endsWith('.local');
}

export function registrableDomain(host) {
  if (!host || isLocalHost(host)) return host;
  for (const s of PRIVATE_SUFFIXES) {
    if (host === s) return host;
    if (host.endsWith('.' + s)) {
      const rest = host.slice(0, -(s.length + 1)).split('.');
      return rest[rest.length - 1] + '.' + s;
    }
  }
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const tld = parts[parts.length - 1];
  const sld = parts[parts.length - 2];
  if (tld.length === 2 && SECOND_LEVEL.has(sld)) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

/**
 * A canonical form of a URL for duplicate detection.
 * Drops protocol, www, tracking params, fragments (except SPA routes like #/path), trailing slashes,
 * and sorts the remaining query params. YouTube and Google Search keep only the params that matter.
 */
export function normalizeUrl(raw) {
  const u = parseUrl(raw);
  if (!u || !isWeb(u)) return raw || '';
  const host = hostOf(u);
  let path = u.pathname.replace(/\/+$/, '');

  let entries = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAM.test(k));

  if (/(^|\.)youtube\.com$/.test(host) && path === '/watch') {
    entries = entries.filter(([k]) => k === 'v' || k === 'list');
  } else if (host === 'youtu.be') {
    entries = [];
  } else if (/^google\.[a-z.]+$/.test(host) && path === '/search') {
    entries = entries.filter(([k]) => k === 'q' || k === 'tbm');
  }

  entries.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const qs = entries.map(([k, v]) => `${k}=${v}`).join('&');
  const hash = /^#[/!]/.test(u.hash) ? u.hash : '';
  const port = u.port ? ':' + u.port : '';
  return `${host}${port}${path}${qs ? '?' + qs : ''}${hash}`;
}

export function pathSegments(u) {
  return u.pathname.split('/').filter(Boolean);
}
