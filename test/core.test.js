import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as core from 'pulseforge-studio';

test('the public ESM entry and its declarations expose the same runtime API', async () => {
  assert.equal(core, await import('../src/core.js'));
  const expected = [
    'ROOTS', 'SCALES', 'TRACKS', 'createProject', 'createStep', 'isAudible', 'noteName', 'validateProject',
    'arrangement', 'chordNotes', 'eventsForStep', 'patternSeconds', 'stepTime',
    'generatePattern', 'STYLES', 'parseScore', 'formatScore', 'EXAMPLE_SCORE',
    'encodeMidi', 'decodeMidi', 'decodeMidiWithInfo', 'PRESETS',
  ].sort();
  assert.deepEqual(Object.keys(core).sort(), expected);
  const declarations = await readFile(new URL('../src/core.d.ts', import.meta.url), 'utf8');
  const names = [...declarations.matchAll(/^export (?:function|const) (\w+)/gm)].map(match => match[1]);
  assert.deepEqual(names.sort(), expected);
});

test('a text beat can be arranged, accompanied, encoded and imported using just the public entry', () => {
  const p = core.createProject();
  p.title = '夜行';
  p.bpm = 112;
  p.patterns[0] = core.parseScore('kick X... x... X... x...\nsnare .... X... .... X...');
  const initial = structuredClone(p.patterns[0]);
  const opts = { style: 'house', seed: 'night', tracks: [4, 5, 6] };
  const result = core.generatePattern(p, 0, opts);
  assert.deepEqual(p.patterns[0], initial);
  assert.deepEqual(result.lanes[0], initial.lanes[0]);
  assert.ok(result.lanes[4].some(Boolean));
  p.patterns[0] = result;
  p.patterns[1] = core.parseScore(core.EXAMPLE_SCORE);
  p.chain = [0, 0, 1, 0];
  assert.deepEqual(core.parseScore(core.formatScore(result)), result);
  const checked = core.validateProject(p);
  const bytes = core.encodeMidi(checked, 0, 'song', { loops: 2 });
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.buffer instanceof ArrayBuffer);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'MThd');
  const { project, warnings } = core.decodeMidiWithInfo(bytes);
  assert.equal(project.title, p.title);
  assert.equal(project.chain.length, 8);
  assert.deepEqual(warnings, []);
  assert.deepEqual(core.decodeMidi(bytes), project);
});

test('events describe relative seconds, raw pitch and ratchets on a swung grid', () => {
  const p = core.createProject();
  p.bpm = 120;
  p.swing = 20;
  p.tracks[5].tune = 7;
  p.patterns[2].lanes[5][1] = core.createStep(5, { length: 2, ratchet: 2 });
  assert.deepEqual(core.arrangement(p, 2, 'pattern'), [2]);
  assert.deepEqual(core.arrangement(p, 2, 'song'), p.chain);
  assert.equal(core.patternSeconds(p), 2);
  const hits = core.eventsForStep(p, 2, 1, 4);
  assert.equal(hits.length, 2);
  assert.equal(core.noteName(hits[0].note), 'C4');
  assert.deepEqual(core.chordNotes(p, hits[0].note), [60, 63, 67]);
  const start = core.stepTime(4 * 16 + 1, p.bpm, p.swing);
  assert.ok(Math.abs(start + hits[1].offset - 8.2) < 1e-10);
  assert.ok(Math.abs(hits[1].length - 0.2) < 1e-10);
  assert.equal(core.isAudible(p, 5), true);
  p.tracks[5].mute = true;
  assert.deepEqual(core.eventsForStep(p, 2, 1, 4), []);
});

test('preset factories are independent and every listed style can extend them', () => {
  const preset = core.PRESETS.find(item => item.id === 'neon-drift');
  const p = preset.create();
  assert.equal(p.bpm, preset.bpm);
  assert.ok(core.ROOTS[p.root]);
  assert.ok(core.SCALES[p.scale].includes(0));
  assert.equal(p.tracks.length, core.TRACKS.length);
  for (const { id } of core.STYLES) {
    p.patterns[0] = core.generatePattern(p, 0, { style: id, seed: 33 });
    assert.deepEqual(core.validateProject(p), p);
  }
  p.title = 'Edited';
  assert.equal(preset.create().title, preset.title);
});

test('the MIDI warning API distinguishes lossy but valid imports from malformed data', () => {
  const p = core.createProject();
  p.patterns[0].lanes[0][0] = core.createStep(0);
  p.chain = Array(33).fill(0);
  const bytes = core.encodeMidi(p, 0, 'song', { loops: 2 });
  const { project, warnings } = core.decodeMidiWithInfo(bytes);
  assert.equal(project.chain.length, 64);
  assert.ok(warnings.some(message => message.includes('64')));
  assert.throws(() => core.decodeMidi(bytes.subarray(0, 8)), /MIDI/);
});
