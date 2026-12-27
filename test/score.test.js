import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep, TRACKS, validateProject } from '../src/model.js';
import { PRESETS } from '../src/presets.js';
import { EXAMPLE_SCORE, formatScore, parseScore } from '../src/score.js';

const row = (track, first) => `${track} ${first} ${Array(15).fill('.').join(' ')}`;

test('example is a playable full pattern and formatting is idempotent', () => {
  const pattern = parseScore(EXAMPLE_SCORE);
  assert.ok(pattern.lanes.every(lane => lane.some(Boolean)));
  const project = createProject();
  project.patterns[0] = pattern;
  validateProject(project);
  const text = formatScore(pattern);
  assert.equal(text.split('\n').length, 8);
  assert.ok(text.startsWith('kick  X... | x... | X..x | x...'));
  assert.ok(text.includes('G#3:3@0.65'));
  assert.deepEqual(parseScore(text), pattern);
  assert.equal(formatScore(parseScore(text)), text);
});

test('empty patterns and the full preset library round-trip without editing the source', () => {
  for (const project of [createProject(), ...PRESETS.map(p => p.create())]) {
    for (const pattern of project.patterns) {
      const before = structuredClone(pattern);
      assert.deepEqual(parseScore(formatScore(pattern)), before);
      assert.deepEqual(pattern, before);
    }
  }
});

test('every MIDI pitch, nonstandard drum notes and extreme numeric values survive text conversion', () => {
  const project = createProject();
  const pattern = project.patterns[0];
  const chances = [0, -0, 1, 0.1 + 0.2, Number.MIN_VALUE, 1.2345678901234567e-100, 1e-7, 0.9999999999999999];
  const velocities = [0.01, 0.85, 1, 0.1 + 0.2, 0.010000000000000002];
  for (let i = 0; i < 128; i++) {
    const track = Math.floor(i / 16);
    pattern.lanes[track][i % 16] = createStep(track, {
      note: 12 + i % 97,
      velocity: velocities[i % velocities.length],
      chance: chances[i % chances.length],
      length: i % 16 + 1,
      ratchet: i % 4 + 1,
    });
  }
  validateProject(project);
  assert.deepEqual(parseScore(formatScore(pattern)), pattern);
});

test('compact percussion accepts accents, rests, mixed tokens, CRLF comments and optional pipes', () => {
  const score = '\uFEFF# comment\r\n\t# comment 2\r\n\r\n  HAT\t|X...|x.x.|. x*2 . X@.6|....|\r\n';
  const { lanes } = parseScore(score);
  const lane = lanes[2];
  assert.deepEqual(lane[0], createStep(2, { velocity: 1 }));
  assert.deepEqual(lane[4], createStep(2));
  assert.deepEqual(lane[9], createStep(2, { ratchet: 2 }));
  assert.deepEqual(lane[11], createStep(2, { velocity: 0.6 }));
  assert.ok(lanes.every((row, i) => row.length === 16 && (i === 2 || row.every(s => s === null))));
  assert.notEqual(lanes[0], lanes[1]);
  assert.notEqual(lane[4], lane[6]);
  assert.deepEqual(parseScore('snare ................'), createProject().patterns[0]);
});

test('track defaults, enharmonic names, suffix order and zero chance are unambiguous', () => {
  const score = TRACKS.map(({ id }) => row(id, 'x')).reverse().join('\n');
  parseScore(score).lanes.forEach((lane, i) => assert.deepEqual(lane[0], createStep(i)));
  for (const note of ['C#4', 'Db4', 'c#4']) {
    const step = parseScore(row('lead', note + '?0*3@0.7:16')).lanes[6][0];
    assert.deepEqual(step, createStep(6, { note: 61, velocity: 0.7, length: 16, chance: 0, ratchet: 3 }));
  }
  assert.equal(parseScore(row('bell', 'C8')).lanes[7][0].note, 108);
  assert.equal(parseScore(row('kick', 'C0')).lanes[0][0].note, 12);
});

test('line and step numbers point to bad pitches, ranges and malformed modifiers', () => {
  for (const invalid of [
    'C#8', 'Cb0', 'H4', 'C', 'C-1', 'x*0', 'x*5', 'x*1.5', 'x:0', 'x:17', 'x:1.00',
    'x@0', 'x@0.0099', 'x@1.02', 'x?1.02', 'x?-1', 'x?1e-500', 'x@1e1000', 'x@NaN',
    'x@', 'x::1', 'x@.5@.8', 'x?1?1', 'x*1*2', 'x:1:2', '.:2', 'x!4', 'x@0x1',
  ]) {
    assert.throws(() => parseScore('# a\r\n\r\nkick X... | . ' + invalid), /^Error: 第 3 行：第 6 步/);
  }
});

test('unknown or duplicate tracks, wrong step counts and misplaced pipes produce useful errors', () => {
  assert.throws(() => parseScore(' \n# empty'), /第 1 行.*至少/);
  assert.throws(() => parseScore(null), /第 1 行.*文本/);
  assert.throws(() => parseScore('kick X...\n'), /第 1 行.*16 步.*4 步/);
  assert.throws(() => parseScore('kick ................x'), /第 1 行.*超过 16/);
  assert.throws(() => parseScore('bass xxxx xxxx xxxx xxxx'), /第 1 行.*第 1 步/);
  assert.throws(() => parseScore('kick x.|.. .... .... ....'), /第 1 行.*分隔符/);
  assert.throws(() => parseScore('kick x...||.... .... ....'), /第 1 行.*分隔符/);
  assert.throws(() => parseScore('kick ................\rKICK ................'), /第 2 行.*重复/);
  assert.throws(() => parseScore('hat ................\n# skip\nunknown'), /第 3 行.*未知轨道/);
});

test('text has strict grammar and bounded size even for hostile clipboard contents', () => {
  for (const name of ['constructor', '__proto__', 'toString', '<svg>', 'eval()']) {
    assert.throws(() => parseScore(row(name, 'x')), /未知轨道/);
  }
  for (const payload of ['x?alert(1)', 'x@Infinity', 'x@1+2', '<script>', '${1}', 'x;quit()', 'x\0']) {
    assert.throws(() => parseScore(row('lead', payload)), /第 1 行/);
  }
  const prefix = 'kick ................\n#';
  const limit = prefix.padEnd(65536, 'a');
  assert.doesNotThrow(() => parseScore(limit));
  assert.throws(() => parseScore(limit + 'a'), /第 2 行.*65536/);
  assert.throws(() => parseScore('kick x@' + '1'.repeat(10000)), /第 1 行.*过长/);
  assert.throws(() => formatScore({ lanes: [] }), /轨道/);
});
