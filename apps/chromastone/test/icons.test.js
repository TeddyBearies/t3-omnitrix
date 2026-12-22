import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../src/core/plan.js';

test('Chrome group titles carry no emoji unless the user opts in', () => {
  assert.equal(DEFAULTS.emoji, false);
});
