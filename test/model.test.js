import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ROOTS, SCALES, TRACKS, createProject, createStep, isAudible, noteName, validateProject,
} from '../src/model.js';

test('track order, pitch names and scale intervals are stable', () => {
  assert.deepEqual(TRACKS.map(t => t.id), ['kick', 'snare', 'hat', 'perc', 'bass', 'chord', 'lead', 'bell']);
  assert.deepEqual(TRACKS.map(t => t.base), [36, 38, 42, 45, 36, 60, 67, 72]);
  assert.deepEqual([0, 12, 59, 60, 61, 108, 127].map(noteName),
    ['C-1', 'C0', 'B3', 'C4', 'C#4', 'C8', 'G9']);
  assert.equal(ROOTS.length, 12);
  assert.deepEqual(SCALES.pentatonic, [0, 3, 5, 7, 10]);
  assert.throws(() => { TRACKS[1].base = 10; }, TypeError);
  assert.throws(() => SCALES.major.push(11), TypeError);
});

test('a project starts with independent 8 × 8 × 16 empty grids and independent tracks', () => {
  const project = createProject();
  assert.deepEqual(validateProject(project), project);
  assert.equal(project.version, 1);
  assert.equal(project.bpm, 116);
  assert.equal(project.patterns.length, 8);
  assert.equal(new Set(project.tracks).size, 8);
  const lanes = project.patterns.flatMap(p => p.lanes);
  assert.equal(new Set(lanes).size, 64);
  assert.ok(lanes.every(lane => lane.length === 16 && lane.every(cell => cell === null)));
  project.patterns[0].lanes[0][0] = createStep(0);
  project.tracks[0].mute = true;
  project.chain.push(7);
  const another = createProject();
  assert.equal(another.patterns[0].lanes[0][0], null);
  assert.equal(another.tracks[0].mute, false);
  assert.deepEqual(another.chain, [0, 1, 2, 3]);
});

test('createStep applies per-track defaults and preserves explicit zero chance', () => {
  TRACKS.forEach((track, i) => assert.deepEqual(createStep(i), {
    note: track.base, velocity: 0.85, length: 1, chance: 1, ratchet: 1,
  }));
  assert.deepEqual(createStep(6, { note: 73, chance: 0, length: 2, ratchet: 3 }), {
    note: 73, velocity: 0.85, length: 2, chance: 0, ratchet: 3,
  });
  for (const index of [-1, 8, 0.5, '2', 'constructor']) assert.throws(() => createStep(index), RangeError);
});

test('mute wins over solo, including simultaneous solos', () => {
  const p = createProject();
  const audible = () => p.tracks.flatMap((_, i) => isAudible(p, i) ? [i] : []);
  assert.deepEqual(audible(), [0, 1, 2, 3, 4, 5, 6, 7]);
  p.tracks[0].mute = true;
  assert.deepEqual(audible(), [1, 2, 3, 4, 5, 6, 7]);
  p.tracks[0].solo = true;
  assert.deepEqual(audible(), []);
  p.tracks[3].solo = p.tracks[6].solo = true;
  assert.deepEqual(audible(), [3, 6]);
});

test('validation deep copies all levels, strips unknown fields and does not retain aliases', () => {
  const p = createProject();
  const step = createStep(1);
  p.patterns[1].lanes[1][1] = p.patterns[1].lanes[1][2] = step;
  const expected = structuredClone(p);
  p.ui = { selectedStep: 1 };
  p.tracks[0].constructor = 'unknown';
  p.patterns[2].cache = [];
  Object.defineProperty(step, '__proto__', { value: { polluted: true }, enumerable: true });
  const copy = validateProject(p);
  assert.deepEqual(copy, expected);
  assert.notEqual(copy.patterns[1].lanes[1][1], copy.patterns[1].lanes[1][2]);
  copy.patterns[1].lanes[1][1].velocity = 0.3;
  copy.tracks[0].volume = 0.4;
  copy.chain.pop();
  assert.equal(step.velocity, 0.85);
  assert.equal(p.tracks[0].volume, 0.8);
  assert.equal(p.chain.length, 4);
});

test('validation accepts the inclusive limits and every scale', () => {
  const p = createProject();
  p.title = '🎵'.repeat(48);
  p.chain = Array.from({ length: 64 }, (_, i) => i % 8);
  Object.assign(p, { bpm: 40, swing: 70, root: 11, master: 0, delay: 1, reverb: 0, cutoff: 1 });
  Object.assign(p.tracks[0], { pan: -1, tune: -12, volume: 0, decay: 1, tone: 1, send: 1 });
  Object.assign(p.tracks[1], { pan: 1, tune: 12, volume: 1, decay: 0, tone: 0, send: 0 });
  p.patterns[7].lanes[7][14] = createStep(7, { note: 12, velocity: 0.01, chance: 0 });
  p.patterns[7].lanes[7][15] = createStep(7, { note: 108, velocity: 1, length: 16, ratchet: 4 });
  for (p.scale of Object.keys(SCALES)) {
    assert.deepEqual(validateProject(p), p);
    p.bpm = 240;
  }
});

test('malformed scalar fields fail validation without coercion', () => {
  const p = createProject();
  const invalid = (target, fields, message) => {
    for (const [field, values] of Object.entries(fields)) {
      const original = target[field];
      for (const value of [...values, undefined, null]) {
        target[field] = value;
        assert.throws(() => validateProject(p), message, `${field} = ${String(value)}`);
      }
      target[field] = original;
    }
  };
  invalid(p, {
    version: [0, 2, '1'], title: [0, '', '  ', 'a'.repeat(49), '🎵'.repeat(49)],
    scale: ['__proto__', 'constructor', 'toString', [], {}], root: [-1, 12, 0.5],
    bpm: [39, 241, 120.5, '120', Infinity, NaN], swing: [-1, 71, 0.1],
    master: [false, -0.01], delay: [1.01], reverb: [NaN], cutoff: [Infinity],
    chain: [[], [8], [-1], [1.1], ['0'], Array(65).fill(0)],
  }, /[\u4e00-\u9fff]/u);
  invalid(p.tracks[2], {
    volume: [1.1], pan: [-1.1, 1.1], mute: [0], solo: ['true'], tune: [-13, 13, 0.5],
    decay: [-1], tone: [2], send: [false],
  }, /第 3 轨/);
  p.patterns[3].lanes[4][8] = createStep(4);
  invalid(p.patterns[3].lanes[4][8], {
    note: [11, 109, 60.5], velocity: [0, 0.009, 1.1], length: [0, 17, 1.5],
    chance: [-0.1, 1.1], ratchet: [0, 5, 1.1],
  }, /片段 D 第 5 轨 第 9 步/);
});

test('rejects missing containers, wrong dimensions, sparse arrays and implicit rests', () => {
  for (const raw of [null, true, 1, 'data', [], Object.create(createProject())]) {
    assert.throws(() => validateProject(raw), /工程/);
  }
  const edits = [
    p => p.tracks.pop(),
    p => { p.tracks[1] = []; },
    p => { p.patterns = {}; },
    p => { delete p.patterns[2]; },
    p => { p.patterns[2] = null; },
    p => p.patterns[0].lanes.push([]),
    p => { p.patterns[0].lanes[0] = Array(16); },
    p => { p.patterns[0].lanes[0][1] = undefined; },
    p => { p.patterns[0].lanes[0][1] = false; },
    p => p.patterns[0].lanes[0].pop(),
    p => { p.chain = Array(1); },
  ];
  for (const edit of edits) {
    const p = createProject();
    edit(p);
    assert.throws(() => validateProject(p), /[\u4e00-\u9fff]/u);
  }
});
