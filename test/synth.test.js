import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/model.js';
import { trigger } from '../src/synth.js';

// Capture the PCM handed to a drum source. Oscillators and gain automation
// have separate integration coverage in browser/synth.test.js.
function sampler(rate = 44100) {
  const project = createProject();
  const source = { connect() {}, start() {}, stop() {} };
  const ctx = {
    sampleRate: rate,
    createGain: () => ({ gain: {}, connect() {} }),
    createBufferSource: () => source,
    createBuffer(channels, length, sampleRate) {
      assert.equal(channels, 1);
      assert.equal(sampleRate, rate);
      const pcm = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => pcm };
    },
  };
  return function sample(track, seed = 0, settings = {}) {
    Object.assign(project.tracks[track], settings);
    trigger(ctx, null, project, { track, velocity: 1, seed }, 0);
    return source.buffer.getChannelData(0);
  };
}

test('percussion is repeatable across contexts and cache misses', () => {
  const live = sampler();
  const bounce = sampler();
  for (let track = 0; track < 4; track++) {
    const first = live(track);
    assert.equal(first, live(track));
    assert.notEqual(first, bounce(track));
    assert.deepEqual(first, bounce(track));
    assert.notDeepEqual(first, live(track, 1));
    assert.notDeepEqual(first, live(track, 0, { tone: 1 }));
    assert.notDeepEqual(first, live(track, 0, { tone: 0.5, tune: 3 }));
  }
});

test('percussion caches are bounded under continuous tone edits', () => {
  const sample = sampler(8000);
  const original = sample(1, 0, { tone: 0 });
  for (let i = 1; i <= 64; i++) sample(1, 0, { tone: i / 64 });
  const recreated = sample(1, 0, { tone: 0 });
  assert.notEqual(original, recreated);
  assert.deepEqual(original, recreated);
});

test('percussion decay extends an isolated hit and both boundaries fade to silence', () => {
  for (const rate of [8000, 96000]) {
    const sample = sampler(rate);
    for (let track = 0; track < 4; track++) {
      const short = sample(track, 0, { decay: 0, tone: 1, tune: 12 });
      const long = sample(track, 0, { decay: 1, tone: 0, tune: -12 });
      assert.ok(long.length > short.length);
      for (const data of [short, long]) {
        assert.equal(Math.abs(data[0]), 0);
        assert.equal(Math.abs(data.at(-1)), 0);
        const peak = data.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
        assert.ok(peak >= 0.3 && peak < 0.8);
      }
    }
  }
});
