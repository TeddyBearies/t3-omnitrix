// Goop's look: the popup's header is one big blob of his slime, shaped after him (the flame of his head, shoulder spikes,
// finger-like drips) and shaded like him (lime rim, deeper pools, wet streaks), with his anti-gravity saucer over it.
// Goop rises out of the pool as part of it (goopHead): one ink line runs round both. His outline is the curve of
// src/art/goop.svg down to where he goes under, and his face is loaded from that file.

const NS = 'http://www.w3.org/2000/svg';

const INK = '#0f4d10'; // outline
const SKIN = '#95f400'; // the two greens of goop.svg, so the pool is made of the same stuff as he is
const DEEP = '#37a92b';
const CORE = '#45bd1c';
const SHADE = '#23891a';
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
  `<linearGradient id="${id}" x1="0" y1="0" x2="${GOO_WIDTH * 0.3}" y2="${b}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#6fd612"/><stop offset=".5" stop-color="${CORE}"/><stop offset="1" stop-color="#2a951c"/></linearGradient>`;

// Where his middle meets the pool's surface (y = 62), per layout: see .sunk in popup.css.
const RISE = { compact: 266, tall: 256 };

/** A flat, many-sided ripple hanging from the pool's surface under him: his green, thinning out. */
const ripple = (cx, w, h, opacity) => facet(`${cx - w} 56 ${cx + w} 56 ${cx + w * 0.72} ${62 + h * 0.62} ${cx + w * 0.3} ${62 + h} ${cx - w * 0.36} ${62 + h * 0.94} ${cx - w * 0.76} ${62 + h * 0.56}`, SKIN, opacity);

/** A flat cut face, the way the logo is shaded. */
const facet = (points, color, opacity = 1) => `<path d="M${points}Z" fill="${color}" fill-opacity="${opacity}"/>`;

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
      ${ripple(RISE[name], 112, 46, 0.2)}${ripple(RISE[name], 80, 31, 0.34)}
      <g fill="${SHADE}" opacity=".78">
        <path d="M352 92 358 99 352 108 347 99Z"/>
        <path d="M27 ${b - 34} 38 ${b - 37} 39 ${b - 24} 29 ${b - 17}Z M46 ${b - 16} 51 ${b - 12} 46 ${b - 7} 42 ${b - 12}Z"/>
      </g>
      ${facet(`372 ${b - 48} 332 ${b - 4} 356 ${b + 2}`, DEEP, 0.75)}${facet(`372 ${b - 48} 344 ${b - 30} 332 ${b - 4}`, SKIN, 0.3)}
      ${facet(`14 ${b - 62} 40 ${b - 20} 12 ${b - 12}`, SKIN, 0.22)}${facet(`150 ${b} 196 ${b - 17} 214 ${b + 2}`, DEEP, 0.55)}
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
    <g fill="${LIME}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"><path d="M362 27 366 32 362 37 358 32Z M80 8.5 83 12 80 15.5 77 12Z"/><path d="M232 ${b + 17}s-3.5 4.5-3.5 7a3.5 3.5 0 0 0 7 0c0-2.5-3.5-7-3.5-7z"/></g>`,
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

// Goop, in goop.svg's own coordinates. The pool's surface crosses them at y = 801, where his sides flare out into it.
const GOOP_VIEW = '410 190 592 768';
const SILHOUETTE =
  'M345 801C385 801 407 790 409.5 760C410 742 412 724 416 709C436 640 486 609 539 565C632 508 681 421 723 346' + // the left foot, then goop.svg
  'Q716 443 772 501C814 544 891 552 943 605C989.5 652 990.4 715 973.6 764C966 788 1000 801 1045 801'; // and the right foot

/** His body: the same slime, ink and wet streaks as the pool, fading into it at the bottom. */
export function goopHead() {
  const ink = (d, color, width) => line(d, color, width, ' vector-effect="non-scaling-stroke"');
  const body = `${SILHOUETTE}L1010 862L380 862Z`;
  return svg(
    'goop-art',
    GOOP_VIEW,
    `<linearGradient id="head-fade" x1="0" y1="806" x2="0" y2="862" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
    <mask id="head-mask" maskUnits="userSpaceOnUse" x="300" y="300" width="800" height="580"><rect x="300" y="300" width="800" height="580" fill="url(#head-fade)"/></mask>
    <clipPath id="head-clip"><path d="${body}"/></clipPath>
    <g id="slime">
      <g mask="url(#head-mask)">
        <path d="${body}" fill="${SKIN}"/>
        <g clip-path="url(#head-clip)">
          ${facet('390 742 540 800 330 815', '#c6fb55')}${facet('540 800 694 772 640 862', DEEP, 0.3)}
          ${facet('694 772 850 802 640 862', '#c6fb55', 0.55)}${facet('1000 700 1040 830 850 802', DEEP, 0.55)}
          ${facet('943 605 1000 690 973.6 764 938 690', DEEP, 0.42)}
        </g>
      </g>
      ${ink(SILHOUETTE, INK, 3)}
      ${ink('M437 704C455 660 494 628 540 594', GLOSS, 3.5)}${ink('M652 476C678 446 696 418 710 390', GLOSS, 2.5)}
    </g>`,
  );
}

/** The eyes and spots from the supplied file, laid on the body. Its own body and projector are not used here. */
export async function goopFace() {
  const response = await fetch(new URL('../art/goop.svg', import.meta.url));
  const [, ...face] = node(await response.text()).querySelectorAll('#slime path');
  return face.map((path) => document.importNode(path, true));
}

/* ----------------------------------------------------------------- saucer */

const HULL = '#5b5f6c';
const SHINE = '#a9afbd';
const EDGE = '#07090c';
const AMBER = '#f7da6a';
const PORT_RING = 'M29.3 36.2C36 29.5 47 27.2 58.5 27.8C72 28.6 84 34 91.5 41.6C90 45 87.5 46 85 46C80 43 76 41.5 70 40.5C65 39.5 62 39 58 39C52 39.5 48 41 45 41.2C40 41.5 32 39 29.3 36.2Z';

/**
 * His saucer, the scanner. The ports are one dashed line along the dark ring under the brim, clipped to the ring: move
 * the dashes and they travel round, so it spins. One whole turn of the pattern is LIGHT_STEP.
 */
export const LIGHT_STEP = 36;
export const ufo = () =>
  svg(
    'ufo-art',
    '-2 -2 124 86',
    `<clipPath id="ufo-ring"><path d="${PORT_RING}"/></clipPath>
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
    <g clip-path="url(#ufo-ring)"><path class="ufo-lights" d="M28 37C38 32.8 48 32.4 60 33S82 39 90 45.5" pathLength="100" fill="none" stroke="${AMBER}" stroke-width="7.4" stroke-dasharray="0 8 16 12"/></g>`,
  );
