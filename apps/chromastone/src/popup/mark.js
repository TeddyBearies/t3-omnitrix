// The Omnitrix mark, drawn with the same geometry as the T3 Omnitrix app's own logo (OmnitrixLogoCore, 64x64 grid):
// open satin-titanium brackets `(   )` and a bell-shaped hourglass with a glass highlight and a waist seam.
// Colour comes from CSS custom properties: --mk-main / --mk-bright / --mk-deep for the hourglass, --mk-arc-* for the metal.

const NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}, kids = []) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const k of kids) n.append(k);
  return n;
}

const stop = (offset, cssVar, opacity) =>
  el('stop', { offset, style: `stop-color: var(${cssVar})${opacity != null ? `; stop-opacity: ${opacity}` : ''}` });

/** The mark as an <svg>, sized for the header: brackets and hourglass, which is what stays legible that small. */
export function markSvg(size) {
  const uid = 'mk';
  const svg = el('svg', { viewBox: '0 0 64 64', width: String(size), height: String(size), class: 'mk', 'aria-hidden': 'true' });
  svg.append(
    el('defs', {}, [
      el('linearGradient', { id: `${uid}-arc`, x1: '12', y1: '8', x2: '52', y2: '56', gradientUnits: 'userSpaceOnUse' }, [
        stop('0%', '--mk-arc-a'),
        stop('50%', '--mk-arc-b'),
        stop('100%', '--mk-arc-c'),
      ]),
      el('linearGradient', { id: `${uid}-prism`, x1: '20', y1: '14', x2: '44', y2: '50', gradientUnits: 'userSpaceOnUse' }, [
        stop('0%', '--mk-bright'),
        stop('52%', '--mk-main'),
        stop('100%', '--mk-deep'),
      ]),
    ]),
    el('g', { fill: 'none', 'stroke-linecap': 'round', stroke: `url(#${uid}-arc)`, 'stroke-width': '4.4' }, [
      el('path', { d: 'M23.2 10.6A22.8 22.8 0 0 0 23.2 53.4' }),
      el('path', { d: 'M40.8 10.6A22.8 22.8 0 0 1 40.8 53.4' }),
    ]),
    el('path', { d: 'M20.2 17.6A18.5 18.5 0 0 1 43.8 17.6L35.4 30.5H28.6L20.2 17.6Z', fill: `url(#${uid}-prism)` }),
    el('path', { d: 'M28.6 33.5H35.4L43.8 46.4A18.5 18.5 0 0 1 20.2 46.4L28.6 33.5Z', fill: `url(#${uid}-prism)` }),
    el('path', { d: 'M24.6 16.4A16 16 0 0 1 39.4 16.4L33.8 29.4H30.2L24.6 16.4Z', fill: '#fff', 'fill-opacity': '0.24' }),
    el('line', { class: 'mk-seam', x1: '27.4', y1: '32', x2: '36.6', y2: '32', 'stroke-width': '0.9', 'stroke-opacity': '0.7' }),
  );
  return svg;
}
