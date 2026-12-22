// Line icons on a 24px grid. Paths are adapted from Lucide (ISC licence), the same set the T3 Omnitrix app uses,
// so the popup's icons match the app's. Each entry is a list of primitives: a string is a path `d`,
// {c:[cx,cy,r]} a circle.

const ICONS = {
  alert: [{ c: [12, 12, 10] }, 'M12 8v4', 'M12 16h.01'],
  refresh: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  down: ['m6 9 6 6 6-6'],
  up: ['m18 15-6-6-6 6'],
  left: ['m15 18-6-6 6-6'],
  bolt: ['M13 2 3 14h9l-1 8 10-12h-9l1-8Z'],
  fold: ['m7 20 5-5 5 5', 'm7 4 5 5 5-5'],
  merge: ['m8 6 4-4 4 4', 'M12 2v10.3a4 4 0 0 1-1.17 2.87L4 22', 'm20 22-5-5'],
  shuffle: ['m18 14 4 4-4 4', 'm18 2 4 4-4 4', 'M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22', 'M2 6h1.9c1.5 0 2.9.9 3.6 2.2', 'M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8'],
  layers: ['M12 2 2 7l10 5 10-5-10-5Z', 'm2 17 10 5 10-5', 'm2 12 10 5 10-5'],
  smile: [{ c: [12, 12, 10] }, 'M8 14s1.5 2 4 2 4-2 4-2', 'M9 9h.01', 'M15 9h.01'],
  copy: ['M9 9h12v12H9z', 'M5 15H3V3h12v2'],
  blank: ['M14 2H5v20h14V7Z', 'M14 2v5h5'],
  tag: ['M12 2H2v10l10 10 10-10Z', 'M7 7h.01'],
  snow: ['M2 12h20', 'M12 2v20', 'm20 16-4-4 4-4', 'm4 8 4 4-4 4', 'm16 4-4 4-4-4', 'm8 20 4-4 4 4'],
  moon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v8H3V6h8'],
  sliders: ['M4 7h10M18 7h2M4 17h2M10 17h10', { c: [16, 7, 2.2] }, { c: [8, 17, 2.2] }],
};

const NS = 'http://www.w3.org/2000/svg';

/** Appends the icon's primitives to an svg. */
function drawIcon(parent, name) {
  const parts = ICONS[name];
  if (!parts) throw new Error(`Unknown icon: ${name}`);
  for (const p of parts) {
    let node;
    if (typeof p === 'string') {
      node = document.createElementNS(NS, 'path');
      node.setAttribute('d', p);
    } else {
      node = document.createElementNS(NS, 'circle');
      node.setAttribute('cx', p.c[0]);
      node.setAttribute('cy', p.c[1]);
      node.setAttribute('r', p.c[2]);
    }
    parent.append(node);
  }
  return parent;
}

/** A standalone 24px-grid <svg class="ico"> sized by CSS; colour follows currentColor. */
export function icon(name) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  return drawIcon(svg, name);
}
