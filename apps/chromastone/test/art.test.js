import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const manifest = JSON.parse(file('manifest.json'));

test('every icon the manifest names is a PNG of that size', () => {
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, path] of Object.entries(icons)) {
      const png = file(path);
      assert.equal(png.subarray(1, 4).toString(), 'PNG', path);
      assert.equal(png.readUInt32BE(16), Number(size), `${path} width`);
      assert.equal(png.readUInt32BE(20), Number(size), `${path} height`);
    }
  }
});

test('Goop can still be moved: the artwork keeps the parts the popup animates', () => {
  const goop = file('src/art/goop.svg').toString();
  for (const id of ['projector', 'projector-lights', 'slime']) assert.ok(goop.includes(`id="${id}"`), id);
});
