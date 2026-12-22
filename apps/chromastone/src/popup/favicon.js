// Real site logos for the preview.
//
// Chrome's own favicon endpoint (needs the "favicon" permission) is tried first: it answers for any page URL, so tabs
// that are asleep or still loading get their icon too. If it fails we fall back to the icon the tab itself reported, and
// last to a letter tile. Nothing here talks to a server of ours; there isn't one.

/** chrome-extension://<id>/_favicon/?pageUrl=<url>&size=<n> */
export function faviconUrl(pageUrl, size = 32) {
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', String(size));
  return u.toString();
}

const letterOf = (tab) => ((tab.site || tab.title || '?').trim().charAt(0) || '?').toUpperCase();

/** Ordered image sources to try for a tab. */
export function faviconSources(tab, size = 32) {
  const out = [];
  if (tab.url && /^(https?|file|ftp):/i.test(tab.url)) out.push(faviconUrl(tab.url, size));
  if (tab.favIconUrl) out.push(tab.favIconUrl);
  return out;
}

/** The first N distinct sites in a group, one representative tab each, plus how many sites were left out. */
export function siteStack(tabs, max = 3) {
  const seen = new Map();
  for (const t of tabs) {
    const key = t.site || (() => {
      try {
        return new URL(t.url).hostname;
      } catch {
        return t.url;
      }
    })();
    if (!seen.has(key)) seen.set(key, t);
  }
  const reps = [...seen.values()];
  return { shown: reps.slice(0, max), more: Math.max(0, reps.length - max) };
}

let pen; // the one canvas logos are read through
const verdicts = new Map(); // src -> mostly light ink?

/**
 * True when a logo is mostly light ink on transparency (GitHub and X serve a white icon to a dark browser), which would
 * vanish on a light tile. Reads pixels back, which only works for same-origin images, i.e. Chrome's own /_favicon/ answers;
 * anything else is treated as dark ink on the default light tile.
 */
export function inkIsLight(img) {
  let light = verdicts.get(img.src);
  if (light !== undefined) return light;
  try {
    const n = 16;
    pen ||= Object.assign(document.createElement('canvas'), { width: n, height: n }).getContext('2d', { willReadFrequently: true });
    pen.clearRect(0, 0, n, n);
    pen.drawImage(img, 0, 0, n, n);
    const { data } = pen.getImageData(0, 0, n, n);
    let sum = 0;
    let weight = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      if (a < 0.2) continue;
      sum += ((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255) * a;
      weight += a;
    }
    light = weight > 0 && sum / weight > 0.78;
  } catch {
    light = false;
  }
  verdicts.set(img.src, light);
  return light;
}

/**
 * A favicon <img> that walks its fallback chain, ending in a letter tile.
 * Inside a `.fav-tile`, a light-ink logo flips the tile dark so it stays visible.
 */
export function faviconNode(tab, { size = 32, className = 'fav' } = {}) {
  const letter = () => {
    const s = document.createElement('span');
    s.className = `${className} letter`;
    s.textContent = letterOf(tab);
    return s;
  };
  const sources = faviconSources(tab, size);
  if (!sources.length) return letter();
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.decoding = 'async';
  let i = 0;
  img.addEventListener('load', () => img.closest('.fav-tile')?.classList.toggle('dark', inkIsLight(img)));
  img.addEventListener('error', () => {
    i += 1;
    if (i < sources.length) img.src = sources[i];
    else img.replaceWith(letter());
  });
  img.src = sources[0];
  return img;
}
