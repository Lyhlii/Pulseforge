import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProject } from '../src/storage.js';
import { generatePattern, parseScore, encodeMidi, decodeMidi } from '../src/core.js';
import { compareProjects, applyChanges, mergeProjects } from '../src/revisions.js';

test('Tidal Letter keeps independent drum and lead takes on the same repeated pattern', () => {
  const file = new URL('../examples/tidal-letter.json', import.meta.url);
  const base = parseProject(readFileSync(file, 'utf8'));
  const index = base.chain[0];
  const drums = structuredClone(base);
  const percussion = [0, 1, 2, 3];
  drums.patterns[index] = generatePattern(base, index, {
    style: 'breaks', seed: 'tidal', tracks: percussion,
  });
  drums.tracks[2].pan = 0.3;

  const melody = structuredClone(base);
  const lead = parseScore('lead F#4:2 . A4 . | B4 . C#5 . | E5:3 . . . | C#5 . A4 .').lanes[6];
  melody.patterns[index].lanes[6] = lead;
  melody.tracks[6].send = 0.32;

  const expected = structuredClone(drums);
  expected.patterns[index].lanes[6] = lead;
  expected.tracks[6] = melody.tracks[6];
  const merged = mergeProjects(base, drums, melody);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(mergeProjects(base, melody, drums), merged);
  assert.deepEqual(merged.project, expected);

  // A reviewer can accept either musician's notes and mix in isolation.
  const changes = compareProjects(base, merged.project);
  for (const [tracks, take] of [[percussion, drums], [[6], melody]]) {
    const paths = changes.filter(c => tracks.includes(c.track)).map(c => c.path);
    assert.deepEqual(applyChanges(base, merged.project, paths), take);
  }

  const playback = decodeMidi(encodeMidi(merged.project, 0, 'song'));
  assert.equal(playback.chain.length, base.chain.length);
  const pitches = lane => lane.map(step => step?.note);
  for (const [bar, pattern] of base.chain.entries()) {
    if (pattern === index) {
      assert.deepEqual(pitches(playback.patterns[playback.chain[bar]].lanes[6]), pitches(lead));
    }
  }
});
