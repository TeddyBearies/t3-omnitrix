// Renders icons/icon{16,32,48,128}.png from one SVG using a local Chromium.
//   node tools/make-icons.mjs
// Set CHROME_BIN to point at a Chromium / Chrome for Testing binary if auto-detection fails.

import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { findChrome } from './chrome.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Goop's face: the flame-shaped head with its spikes, big slanted eyes, a lime rim around green slime, dripping at the
// bottom. Transparent background so it reads on light and dark toolbars. The 16px size drops the gloss and drips' detail.
const HEAD =
  'M64 3C67 22 74 34 86 43C95 40 103 33 111 21C114 42 110 57 102 68C108 77 116 84 116 96C116 111 103 120 88 119C86 128 76 129 73 120C68 121 61 121 56 120C54 129 43 129 41 119C24 117 12 109 12 96C12 84 20 77 26 68C18 57 14 42 17 21C25 33 33 40 42 43C54 34 61 22 64 3Z';

const svg = (small) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 0 120 130" width="100%" height="100%">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2=".3" y2="1">
      <stop offset="0" stop-color="#8cf02a"/><stop offset=".55" stop-color="#43c01b"/><stop offset="1" stop-color="#1f8b17"/>
    </linearGradient>
    <clipPath id="c"><path d="${HEAD}"/></clipPath>
  </defs>
  <path d="${HEAD}" fill="url(#g)"/>
  <g clip-path="url(#c)"><path d="${HEAD}" fill="none" stroke="#b6f53a" stroke-width="${small ? 10 : 12}"/></g>
  <path d="${HEAD}" fill="none" stroke="#0d4410" stroke-width="${small ? 3 : 4}" stroke-linejoin="round"/>
  ${
    small
      ? '<path d="M22 56C47 54 61 68 62 93C40 95 24 82 22 56ZM106 56C81 54 67 68 66 93C88 95 104 82 106 56Z" fill="#06180a"/>'
      : '<g fill="#08200a" stroke="#08200a" stroke-width="2" stroke-linejoin="round"><path d="M27 60C45 58 58 68 60 87C43 90 30 79 27 60Z"/><path d="M101 60C83 58 70 68 68 87C85 90 98 79 101 60Z"/></g><g fill="#eaff6b"><path d="M36 67C46 68 53 74 55 83C45 83 38 77 36 67Z"/><path d="M92 67C82 68 75 74 73 83C83 83 90 77 92 67Z"/></g>'
  }
  ${small ? '' : '<path d="M28 98c2 7 8 11 17 13" fill="none" stroke="#f4ffd8" stroke-width="6" stroke-linecap="round" opacity=".8"/><circle cx="27" cy="88" r="3.4" fill="#f4ffd8" opacity=".85"/>'}
</svg>`;

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
mkdirSync(join(root, 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<style>html,body{margin:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden}svg{display:block}</style>${svg(size <= 16)}`);
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  writeFileSync(join(root, 'icons', `icon${size}.png`), png);
  await page.close();
}
await browser.close();
console.log('icons written');
