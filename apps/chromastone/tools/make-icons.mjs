// Renders icons/icon{16,32,48,128}.png from src/art/chromastone.svg using a local Chromium.
//   node tools/make-icons.mjs
// Set CHROME_BIN to point at a Chromium / Chrome for Testing binary if auto-detection fails.

import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { findChrome } from './chrome.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The logo as supplied. Only its viewBox is changed here, to crop the empty canvas around the artwork.
const art = readFileSync(join(root, 'src', 'art', 'chromastone.svg'), 'utf8');
const CROP = { x: 297, y: 126, side: 808 };

// `pad` is the clear margin in pixels. The pale rim is added around the artwork, not into it, so the dark armour still
// reads on a dark toolbar.
const SIZES = [
  { size: 16, pad: 0.5, rim: 0.6 },
  { size: 32, pad: 1, rim: 0.8 },
  { size: 48, pad: 2, rim: 1 },
  { size: 128, pad: 10, rim: 1.5 },
];

const page64 = ({ size, pad, rim }) => {
  const cropped = art.replace(/viewBox="[^"]*"/, `viewBox="${CROP.x} ${CROP.y} ${CROP.side} ${CROP.side}"`);
  const glow = [[rim, 0], [-rim, 0], [0, rim], [0, -rim]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 #d9d3f5)`).join(' ');
  const inner = size - pad * 2;
  return `<style>html,body{margin:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden}
img{display:block;margin:${pad}px;width:${inner}px;height:${inner}px;filter:${glow}}</style>
<img src="data:image/svg+xml;base64,${Buffer.from(cropped).toString('base64')}">`;
};

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
mkdirSync(join(root, 'icons'), { recursive: true });
for (const spec of SIZES) {
  const { size } = spec;
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(page64(spec), { waitUntil: 'load' });
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  writeFileSync(join(root, 'icons', `icon${size}.png`), png);
  await page.close();
}
await browser.close();
console.log('icons written');
