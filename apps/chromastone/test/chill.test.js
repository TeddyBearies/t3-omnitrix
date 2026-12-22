import test from 'node:test';
import assert from 'node:assert/strict';
import { canSleep, IDLE_MS } from '../src/core/chill.js';

const now = 1_000_000_000;
const tab = (over = {}) => ({ url: 'https://example.com/a', lastAccessed: now - IDLE_MS - 1, active: false, pinned: false, audible: false, discarded: false, status: 'complete', ...over });

test('a web page left alone for an hour can sleep', () => {
  assert.equal(canSleep(tab(), now), true);
});

test('anything in use, protected or unknown stays awake', () => {
  const awake = {
    'you are looking at it': { active: true },
    pinned: { pinned: true },
    'playing sound': { audible: true },
    'already asleep': { discarded: true },
    'the page asked Chrome not to': { autoDiscardable: false },
    'still loading': { status: 'loading' },
    'used a minute ago': { lastAccessed: now - 60_000 },
    'no record of use': { lastAccessed: undefined },
    'a Chrome page': { url: 'chrome://settings' },
    'a local file': { url: 'file:///tmp/a.html' },
    'a Meet call': { url: 'https://meet.google.com/abc-defg-hij' },
    'a Zoom call': { url: 'https://us05web.zoom.us/j/1' },
    'a bad address': { url: '' },
  };
  for (const [why, over] of Object.entries(awake)) assert.equal(canSleep(tab(over), now), false, why);
});

test('a lookalike of a meeting address is just a web page', () => {
  assert.equal(canSleep(tab({ url: 'https://notzoom.us.example.com/' }), now), true);
});
