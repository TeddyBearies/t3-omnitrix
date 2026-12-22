// Goop's look: the popup's header is one big blob of his slime, shaped after him (the flame of his head, shoulder spikes,
// finger-like drips) and shaded like him (lime rim, deeper pools, wet streaks), drawn here. Goop himself, under his
// anti-gravity projector, is src/art/goop.svg as supplied: it is loaded, never redrawn.

const NS = 'http://www.w3.org/2000/svg';

const INK = '#0f4d10'; // outline
const CORE = '#35b01a';
const SHADE = '#1c8412';
const LIME = '#a6ee2b';
const GLOSS = '#f3ffd6';

export const GOO_WIDTH = 380; // the popup is a fixed width, so the goo is drawn at 1:1

const DEPTH = 36; // room under the body for the drips to hang

// Goo never hangs evenly: clumps of fingers, then a long sag. [x, sag, length, half width, lean], right to left.
const DRIPS = [
  [336, 0, 11, 9, 1],
  [308, 1, 30, 14, -3],
  [282, -1, 13, 9, 1],
  [182, 5, 27, 11, 2],
  [148, 2, 9, 13, -2],
  [103, 0, 17, 9, -1],
  [81, 2, 30, 11, -4],
  [59, -2, 12, 8, -2],
  [30, 1, 19, 10, -2],
];
const HANG = DRIPS[3]; // the one that lets go of a drop now and then

// A drip drawn right to left from (x + w, y): a thin neck that swells into a bead.
const drip = ([x, sag, len, w, lean], b) => {
  const y = b + sag;
  return (
    `C${x + w * 0.4 + lean * 0.3} ${y + 1} ${x + w * 0.24 + lean * 0.6} ${y + len * 0.45} ${x + w * 0.42 + lean} ${y + len * 0.68}` +
    `C${x + w * 0.68 + lean} ${y + len * 1.08} ${x - w * 0.68 + lean} ${y + len * 1.08} ${x - w * 0.42 + lean} ${y + len * 0.68}` +
    `C${x - w * 0.24 + lean * 0.6} ${y + len * 0.45} ${x - w * 0.4 + lean * 0.3} ${y + 1} ${x - w} ${y}`
  );
};

/** The outline of the blob, clockwise. `b` is where its body ends, drips below; the flanks stretch to reach it. */
function outline(b) {
  const n = (v) => Math.round(v * 10) / 10;
  const left = (f) => n(50 + f * (b - 66)); // from the foot of the flame down to the bottom corner
  const right = (f) => n(82 + f * (b - 82)); // from the right shoulder down
  const tall = Math.max(0, (b - 146) / 126); // the taller pour pinches in at the middle, or it reads as a box
  const x = (compact, extra) => n(compact + extra * tall);
  let d =
    `M14 ${b - 16}C4 ${left(0.82)} 6 ${left(0.62)} ${x(16, 14)} ${left(0.5)}C${x(22, 22)} ${left(0.42)} ${x(20, 4)} ${left(0.33)} 15 ${left(0.25)}C9 ${left(0.15)} 14 ${left(0.02)} 24 50` + // a lumpy flank
    'C36 46 46 30 60 4C57 24 61 36 72 42C80 46 87 38 93 28C94 42 99 52 113 55' + // a flame leaning in, a lick beside it
    'C132 59 141 44 159 44C177 44 184 60 206 61C214 62 222 62 230 62' + // a low swell
    'C260 62 290 62 320 62' + // level under Goop, where he comes out of it
    'C324 60 327 54 326 45C317 42 318 24 331 24C344 23 347 40 336 45C333 54 339 60 348 60' + // a bead flung off on its neck
    `C356 60 362 55 368 61C376 69 372 76 368 82C364 ${right(0.16)} 376 ${right(0.28)} ${x(374, -6)} ${right(0.46)}C${x(372, -30)} ${right(0.66)} ${x(366, 14)} ${right(0.82)} 356 ${b}`;
  let [fromX, fromY] = [356, b];
  for (const dr of DRIPS) {
    const [x, sag, , w] = dr;
    const toX = x + w;
    const gap = fromX - toX;
    const belly = Math.min(7, gap / 12); // the longer the stretch, the more it sags
    d += `C${n(fromX - gap / 3)} ${n(fromY + belly)} ${n(toX + gap / 3)} ${n(b + sag + belly)} ${toX} ${b + sag}${drip(dr, b)}`;
    [fromX, fromY] = [x - w, b + sag];
  }
  return `${d}C14 ${b - 1} 12 ${b - 8} 14 ${b - 16}Z`;
}

/** The same path moved over. Laid over the original with even-odd fill, what is left is a crescent along one side. */
const shifted = (d, dx, dy) => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${+x + dx} ${+y + dy}`);

const line = (d, color, width, extra = '') => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;

function node(markup) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}
const svg = (cls, view, inner, extra = '') => node(`<svg xmlns="${NS}" class="${cls}" viewBox="${view}" aria-hidden="true"${extra}>${inner}</svg>`);

const div = (className, ...kids) => {
  const el = document.createElement('div');
  el.className = className;
  el.append(...kids);
  return el;
};

// Bubbles trapped in the slime, in uneven clusters kept clear of the words: [x, y (from the bottom if negative), r].
const BUBBLES = [[27, 86, 4.6], [33, 74, 2.2], [24, 100, 1.8], [345, -42, 6.5], [354, -27, 2.6], [332, -31, 1.7], [128, -8, 3], [117, -14, 1.6], [250, -7, 2]];

const gooFill = (id, b) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${GOO_WIDTH * 0.3}" y2="${b}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#55d626"/><stop offset=".5" stop-color="${CORE}"/><stop offset="1" stop-color="#23910f"/></linearGradient>`;

/** One size of the goo: the drawing, a window clipped to its shape for the scan line, and a drop that can fall. */
export function gooPanel(name, b) {
  const d = outline(b);
  const height = b + DEPTH;
  const id = `goo-${name}`;
  const bubbles = BUBBLES.map(([x, y, r]) => {
    const cy = y < 0 ? b + y : y;
    return `<circle cx="${x}" cy="${cy}" r="${r}" fill="${GLOSS}" fill-opacity=".16" stroke="${GLOSS}" stroke-opacity=".6" stroke-width="1.2"/><circle cx="${x - r * 0.32}" cy="${cy - r * 0.34}" r="${r * 0.28}" fill="${GLOSS}"/>`;
  }).join('');
  const [hx, hsag, hlen, , hlean] = HANG;
  const tipX = hx + hlean;
  const tipY = b + hsag + hlen;
  const drawing = svg(
    'goo-art',
    `0 0 ${GOO_WIDTH} ${height}`,
    `${gooFill(`${id}-fill`, b)}
    <clipPath id="${id}"><path d="${d}"/></clipPath>
    <path d="${d}" fill="url(#${id}-fill)"/>
    <g clip-path="url(#${id})">
      <path d="${d}${shifted(d, -11, -13)}" fill="${SHADE}" fill-rule="evenodd" opacity=".85"/>
      <g fill="${SHADE}" opacity=".8">
        <path d="M322 66c7-3 13 1 12 7s-9 9-14 5-4-10 2-12z"/><circle cx="340" cy="86" r="3.4"/><circle cx="317" cy="90" r="2"/><circle cx="219" cy="74" r="2.8"/>
        <path d="M28 ${b - 36}c6-2 11 3 9 9s-10 8-12 2 0-10 3-11z"/><circle cx="46" cy="${b - 12}" r="3"/>
      </g>
      <path d="${d}${shifted(d, 8, 9)}" fill="${LIME}" fill-rule="evenodd"/>
      ${line(d, LIME, 7)}
      ${line('M19 82C17 72 18 62 27 57C40 50 46 38 54 22', GLOSS, 4.5)}<circle cx="14" cy="97" r="3" fill="${GLOSS}"/>
      ${line('M98 58C106 63 117 64 127 61', GLOSS, 4)}<circle cx="139" cy="56" r="2.4" fill="${GLOSS}"/>
      ${line('M323 33C325 29 329 28 332 30', GLOSS, 3)}${line('M365 102C368 109 367 118 364 125', GLOSS, 3.5)}
      ${line(`M17 ${b - 30}C18 ${b - 19} 22 ${b - 11} 31 ${b - 7}`, GLOSS, 4)}
      ${line(`M${tipX - 4} ${tipY - 12}C${tipX - 4} ${tipY - 7} ${tipX - 2} ${tipY - 4} ${tipX + 2} ${tipY - 3}`, GLOSS, 2.6)}
      ${line(`M200 ${b - 6}C228 ${b - 2} 248 ${b - 5} 268 ${b - 11}`, GLOSS, 6, ' stroke-opacity=".22"')}
      <g fill="${GLOSS}" opacity=".42"><ellipse cx="355" cy="77" rx="6" ry="10" transform="rotate(-30 355 77)"/><circle cx="350" cy="96" r="3"/></g>
      ${bubbles}
    </g>
    ${line(d, INK, 3)}
    <g fill="${LIME}" stroke="${INK}" stroke-width="2"><circle cx="362" cy="32" r="3.6"/><circle cx="80" cy="12" r="2.4"/><path d="M232 ${b + 17}s-3.5 4.5-3.5 7a3.5 3.5 0 0 0 7 0c0-2.5-3.5-7-3.5-7z"/></g>`,
    ` width="${GOO_WIDTH}" height="${height}"`,
  );
  const scanline = document.createElement('i');
  scanline.className = 'scanline';
  const window = div('scan-clip', scanline);
  window.style.cssText = `height:${height}px;clip-path:path('${d}')`;
  const drop = document.createElement('i');
  drop.className = 'goo-drop';
  drop.style.cssText = `left:${tipX - 6}px;top:${tipY - 4}px`;
  return div(`goo-size ${name}`, drawing, window, drop);
}

// The part of goop.svg's canvas that he fills, so he can be sized by his own edges.
const GOOP_VIEW = '410 190 592 768';

/** Goop from the supplied file, inline so that his projector, its lights and his slime can each be moved. */
export async function goopArt() {
  const response = await fetch(new URL('../art/goop.svg', import.meta.url));
  const art = node(await response.text());
  art.querySelector('title')?.remove();
  art.removeAttribute('role');
  art.removeAttribute('aria-labelledby');
  art.setAttribute('class', 'goop-art');
  art.setAttribute('viewBox', GOOP_VIEW);
  art.setAttribute('aria-hidden', 'true');
  return art;
}
