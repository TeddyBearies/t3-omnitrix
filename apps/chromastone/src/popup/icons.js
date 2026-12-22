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
