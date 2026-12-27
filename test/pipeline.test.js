import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep } from '../src/model.js';
import { generatePattern } from '../src/generate.js';
import { formatScore, parseScore } from '../src/score.js';
import { serializeProject, parseProject } from '../src/storage.js';
import { eventsForStep } from '../src/events.js';
import { encodeMidi, decodeMidiWithInfo } from '../src/midi.js';
import { Transport } from '../src/transport.js';
import { wavInfo } from '../src/render.js';

// Compare the performance in song order. Import can renumber patterns and
// bake probability and transposition into the notes that actually sounded.
function attacks(project, bar, step) {
  return eventsForStep(project, project.chain[bar], step, bar).map(hit => [
    hit.track, hit.note + project.tracks[hit.track].tune,
    Math.round(hit.velocity * 127), hit.offset, hit.length,
  ]);
}

function assertPerformance(source, restored) {
  for (const key of ['bpm', 'swing', 'root', 'scale', 'title']) {
    assert.equal(restored[key], source[key], key);
  }
  assert.equal(restored.chain.length, source.chain.length);
  for (let bar = 0; bar < source.chain.length; bar++) {
    for (let step = 0; step < 16; step++) {
      assert.deepEqual(attacks(restored, bar, step), attacks(source, bar, step),
        `bar ${bar + 1}, step ${step + 1}`);
    }
  }
}

for (const [style, seed, bpm, swing, scale] of [
  ['trap', 641, 40, 70, 'pentatonic'],
  ['breaks', 127, 240, 1, 'dorian'],
  ['house', 907, 137, 37, 'major'],
]) {
  test(`${style} at ${bpm} BPM survives score, JSON and MIDI conversion`, () => {
    const project = Object.assign(createProject(), {
      title: '星轨 🪐', root: 11, scale, bpm, swing, chain: [7, 0, 2, 7, 5, 0, 3, 6],
    });
    project.tracks[3].mute = true;
    project.tracks[4].tune = -12;
    project.patterns = project.patterns.map((_, i) =>
      generatePattern(project, i, { style, seed: seed + i, density: 1, variation: 0.9 }));
    const patterns = project.patterns.map(pattern => parseScore(formatScore(pattern)));
    const copy = parseProject(serializeProject({ ...project, patterns }));
    assert.deepEqual(copy, project);
    const { project: restored, warnings } = decodeMidiWithInfo(encodeMidi(copy, 0, 'song'));
    assert.deepEqual(warnings, []);
    assertPerformance(project, restored);
  });
}

// Run the scheduler on an uneven virtual timer without waiting for real audio.
async function playThrough(project, endBar) {
  const ctx = { state: 'running', currentTime: 0, async close() {} };
  const hits = [];
  let next, ended = false;
  const player = new Transport({
    getState: () => ({ project, mode: 'song', patternIndex: 0, endBar }),
    onStep() {}, onStop() {}, onEnd() { ended = true; }, onError(error) { throw error; },
  }, {
    open: () => ctx,
    createMix: () => ({ inputs: project.tracks, dispose() {} }),
    trigger(ctx, output, project, hit, when) { hits.push({ ...hit, when }); },
    defer(fn, ms) { next = { fn, ms }; return 1; },
    cancel() { next = null; },
  });
  await player.play();
  for (let tick = 0; next; tick++) {
    assert.ok(tick < 100_000, 'transport failed to stop');
    const { fn, ms } = next;
    next = null;
    ctx.currentTime += (ms + (tick * 17) % 31) / 1000;
    fn();
  }
  player.destroy();
  assert.ok(ended);
  return hits;
}

test('512 bars of swung rolls stay on the WAV sample clock and MIDI keeps the first pass', async () => {
  const project = createProject();
  project.bpm = 239;
  project.swing = 70;
  project.chain = Array.from({ length: 64 }, (_, i) => (5 * i + Math.floor(i / 8) + 3) % 8);
  project.patterns.forEach(({ lanes }, i) => {
    lanes[0][0] = createStep(0);
    lanes[7][15] = createStep(7, { note: 60 + i, ratchet: 4 });
  });
  const loops = 8, sampleRate = 32000;
  const bars = project.chain.length * loops;
  const hits = await playThrough(project, bars);
  assert.equal(hits.length, bars * 5);
  const start = hits[0].when;
  const barTime = 240 / project.bpm;
  const rollSpacing = (1 - project.swing / 100) * 15 / project.bpm / 4;
  for (let bar = 0; bar < bars; bar++) {
    const pattern = project.chain[bar % project.chain.length];
    for (let i = 0; i < 5; i++) {
      const hit = hits[bar * 5 + i];
      const expected = i ? (bar + 1) * barTime - (5 - i) * rollSpacing : bar * barTime;
      assert.equal(hit.track, i ? 7 : 0);
      if (i) assert.equal(hit.note, 60 + pattern);
      assert.ok(Math.abs(hit.when - start - expected) * sampleRate < 0.5, `bar ${bar + 1}, hit ${i}`);
    }
  }
  const last = hits.at(-1);
  const wav = wavInfo(project, 0, 'song', { loops, sampleRate });
  assert.equal(wav.frames, Math.round((last.when - start + last.length) * sampleRate));
  const { project: restored, warnings } = decodeMidiWithInfo(encodeMidi(project, 0, 'song', { loops }));
  assert.ok(warnings.some(text => text.includes('64')));
  assertPerformance(project, restored);
});
