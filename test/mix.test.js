import test from 'node:test';
import assert from 'node:assert/strict';
import { cutoffHz } from '../src/mix.js';

test('filter sweep covers 110 Hz to 20 kHz with equal ratios per knob step', () => {
  const sweep = Array.from({ length: 11 }, (_, i) => cutoffHz(i / 10));
  assert.equal(sweep[0], 110);
  assert.equal(sweep[10], 20000);
  const ratio = sweep[1] / sweep[0];
  for (let i = 1; i < sweep.length; i++) {
    assert.ok(Math.abs(sweep[i] / sweep[i - 1] - ratio) < 1e-10);
  }
});

test('cutoff stays below Nyquist at lower export rates', () => {
  for (const rate of [8000, 16000, 22050, 32000, 44100, 48000, 96000]) {
    assert.equal(cutoffHz(0, rate), 110);
    assert.ok(cutoffHz(1, rate) < rate / 2);
    assert.ok(cutoffHz(1, rate) <= 20000);
  }
});
