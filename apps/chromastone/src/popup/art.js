// Goop's look, without the character: the popup's header is one big blob of his slime, shaped after him (the flame of his
// head, shoulder spikes, finger-like drips) and shaded like him (lime rim, deeper pools, wet streaks), with his
// anti-gravity saucer over it as the scanner, pulling the slime up like a magnet. Cel shading, all drawn here; no images.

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
    'C260 62 290 62 320 62' + // level under the saucer: what it pulls up is a layer of its own, see pull()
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

// What the saucer's magnet draws up: a cluster of spikes of uneven height, like ferrofluid, with beads already in the
// air. It sits on the level stretch of the outline (y = 62) and reaches just under it, hiding the line there, so the two
// read as one body.
const PULL_BOX = [228, 8, 94, 68]; // x, y, width, height in the goo's own space
const SPIKES =
  'M230 62C238 62 242 58 244.5 52C245.5 49 248 49 249 52C250.5 56 251.5 58 254 58' +
  'C258 57 259 50 260.5 43.5C261 39.5 264.5 39.5 265 43.5C265.5 49 266.5 51 268.5 51' +
  'C272 49 272.5 38 273 29C273.5 24 278.5 24 279 29C279.5 39 280 49 283 50' + // the one that almost reaches
  'C286 51 287.5 46 288.5 42C289 38.5 292 38.5 292.5 42C293.5 50 294.5 55 297 56C300 57 301.5 55 302.5 52C303 49 306 49 306.5 52C308 59 312 62 320 62';
const SPIKE_BODY = `${SPIKES}L320 71L230 71Z`;

/** Its own drawing, so it can stretch with the saucer without redrawing the blob. */
function pull(id, b) {
  const [x, y, width, height] = PULL_BOX;
  return svg(
    'goo-pull',
    PULL_BOX.join(' '),
    `${gooFill(`${id}-pull-fill`, b)}<clipPath id="${id}-pull"><path d="${SPIKE_BODY}"/></clipPath>
    <path d="${SPIKE_BODY}" fill="url(#${id}-pull-fill)"/>
    <g clip-path="url(#${id}-pull)"><path d="${SPIKE_BODY}${shifted(SPIKE_BODY, 8, 9)}" fill="${LIME}" fill-rule="evenodd"/>${line(SPIKES, LIME, 7)}</g>
    ${line(SPIKES, INK, 3)}${line('M270 48C274 44 274.5 37 275 30', GLOSS, 2.4)}${line('M259 53C261.5 50 262 47 262.5 44.5', GLOSS, 1.8)}
    ${line('M263 16C247 21 235 34 233 52', LIME, 1.8, ' class="goo-field" stroke-dasharray="1 6" stroke-opacity=".7"')}${line('M288 16C304 21 316 34 318 52', LIME, 1.8, ' class="goo-field" stroke-dasharray="1 6" stroke-opacity=".7"')}
    <g fill="${LIME}" stroke="${INK}" stroke-width="1.8"><circle cx="276" cy="19.5" r="3.2"/><circle cx="274.5" cy="13.5" r="1.8"/></g>`,
    ` width="${width}" height="${height}" style="left:${x}px;top:${y}px"`,
  );
}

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
  return div(`goo-size ${name}`, drawing, window, drop, pull(id, b));
}

const HULL = '#5b5f6c';
const SHINE = '#a9afbd';
const EDGE = '#07090c';
const AMBER = '#f7da6a';
const PORT_RING = 'M29.3 36.2C36 29.5 47 27.2 58.5 27.8C72 28.6 84 34 91.5 41.6C90 45 87.5 46 85 46C80 43 76 41.5 70 40.5C65 39.5 62 39 58 39C52 39.5 48 41 45 41.2C40 41.5 32 39 29.3 36.2Z';

/**
 * His saucer, the scanner. The ports are one dashed line along the dark ring under the brim, clipped to the ring: move
 * the dashes and they travel round, so it spins. One whole turn of the pattern is LIGHT_STEP. The orbit ring is lit only
 * while it reads.
 */
export const LIGHT_STEP = 36;
export const ufo = () =>
  svg(
    'ufo-art',
    '-2 -2 124 86',
    `<radialGradient id="ufo-glow"><stop offset="0" stop-color="#fff7b8"/><stop offset=".35" stop-color="#d6ff55" stop-opacity=".75"/><stop offset="1" stop-color="#c9ff52" stop-opacity="0"/></radialGradient>
    <clipPath id="ufo-ring"><path d="${PORT_RING}"/></clipPath>
    <circle cx="57" cy="76" r="12" fill="url(#ufo-glow)"/>
    <g fill="${HULL}" stroke="${EDGE}" stroke-width="1.6" stroke-linejoin="round">
      <path d="M36 39C46 43.5 50.4 50 50.4 62H64.3C65 52 70.5 45.5 85 43Z"/>
      <path d="M49.8 61.5H65L64 69C60 70.6 54.6 70.6 50.6 69Z" fill="${EDGE}"/>
      <path d="M50.8 69.3C54.5 70.6 60 70.6 63.6 69.3C63 75.5 60.5 81 57 81S51.4 75.5 50.8 69.3Z" fill="${AMBER}"/>
      <path d="M0 25.5C.5 20.5 8 17.4 18 15.9C28 14.4 40 13.6 60 14.6S96 21 108 28C116 32.6 121 35 119.6 38.4C117.4 43.8 104 46.6 91 45.6C70 44 45 41 29 36.6C13 32.2 -.4 30 0 25.5Z"/>
      <path d="M34.8 15.5C38 9 47 5.6 54 3C59 .8 63 -.4 67 .6C73 2 79 7.6 84.5 13.6C87.5 16.6 89.5 18 90.8 19.8C76 23 50 21.4 34.8 15.5Z"/>
    </g>
    ${line('M37.6 12.2C52 17 70 18.4 86 15.6', EDGE, 1.1)}
    <g fill="${SHINE}">
      <path d="M68 2.6C73 5 79 10 82.6 14L78.6 14.3C75.6 10 72 5.8 68 2.6Z"/>
      <path d="M90 21.6C101 25.8 112 32 117 35.6C120 38 117.6 41.6 111.6 43.2C115.4 40.2 114.8 37.8 111.2 35.6C104 31 98 25.8 90 21.6Z"/>
      <path d="M73 42.4C66.8 48 63.6 53.6 63 60.6H59.8C60.4 52 65.2 45.6 73 42.4Z"/>
    </g>
    <path d="${PORT_RING}" fill="${EDGE}"/>
    <g clip-path="url(#ufo-ring)"><path class="ufo-lights" d="M28 37C38 32.8 48 32.4 60 33S82 39 90 45.5" pathLength="100" fill="none" stroke="${AMBER}" stroke-width="7.4" stroke-dasharray="0 8 16 12"/></g>
    <ellipse class="ufo-orbit" cx="60" cy="35" rx="67" ry="19" pathLength="100" fill="none" stroke="#f6ffd0" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="20 30"/>`,
  );
