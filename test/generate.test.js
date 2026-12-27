import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep, TRACKS, SCALES, validateProject } from '../src/model.js';
import { chordNotes } from '../src/events.js';
import { generatePattern, STYLES } from '../src/generate.js';

const mask = lane => lane.map(s => s ? 'x' : '.').join('');
const count = pattern => pattern.lanes.flat().filter(Boolean).length;

test('default generation is stable even when other patterns are generated in between', () => {
  const project = createProject();
  const first = generatePattern(project, 0);
  generatePattern(project, 7, { seed: '另一首歌', style: 'ambient' });
  assert.deepEqual(first, generatePattern(project, 0, {
    seed: 1, style: 'electro', density: 0.5, variation: 0,
  }));
  assert.notDeepEqual(first, generatePattern(project, 0, { seed: 2 }));
  assert.ok(first.lanes.every(lane => lane.some(Boolean)));
  assert.equal(first.lanes[4][0].note, 36);
  assert.equal(first.lanes[5][0].note, 60);
});

test('styles have distinct rhythmic skeletons and characteristic accents', () => {
  const project = createProject();
  const skeletons = STYLES.map(({ id }) =>
    generatePattern(project, 0, { style: id, density: 0 }).lanes.map(mask));
  assert.ok(STYLES.length >= 5);
  assert.equal(new Set(skeletons.map(rows => rows.join('/'))).size, STYLES.length);
  const house = generatePattern(project, 0, { style: 'house', density: 0 });
  assert.equal(mask(house.lanes[0]), 'x...x...x...x...');
  assert.equal(mask(house.lanes[2]), '..x...x...x...x.');
  const trap = generatePattern(project, 0, { style: 'trap' });
  assert.ok(trap.lanes[1][8]);
  assert.ok(trap.lanes[2].some(s => s?.ratchet > 1));
  const ambient = generatePattern(project, 0, { style: 'ambient' });
  assert.ok(count(ambient) < count(trap));
});

test('every scale, root and style produces legal pitches and non-overlapping gates', () => {
  const project = createProject();
  for (const { id } of STYLES) {
    for (const [scale, degrees] of Object.entries(SCALES)) {
      project.scale = scale;
      for (let root = 0; root < 12; root++) {
        project.root = root;
        const index = root % 8;
        const pattern = generatePattern(project, index, {
          style: id, density: root % 3 / 2, variation: root / 11, seed: root - 6,
        });
        project.patterns[index] = pattern;
        validateProject(project);
        for (const [track, lane] of pattern.lanes.entries()) {
          let previousEnd = 0;
          lane.forEach((s, col) => {
            if (!s) return;
            assert.ok(previousEnd <= col);
            previousEnd = col + s.length;
            assert.ok(previousEnd <= 16);
            if (track < 4) {
              assert.equal(s.note, TRACKS[track].base);
            } else {
              assert.ok(degrees.includes((s.note - root) % 12));
            }
          });
        }
      }
    }
  }
});

test('increasing density adds attacks without relocating existing ones', () => {
  const project = createProject();
  for (const { id: style } of STYLES) {
    for (const variation of [0, 0.45, 1]) {
      let prev = generatePattern(project, 4, { style, density: 0, variation });
      for (const density of [0.25, 0.5, 0.75, 1]) {
        const current = generatePattern(project, 4, { style, density, variation });
        assert.ok(count(current) >= count(prev));
        prev.lanes.forEach((lane, i) => lane.forEach((s, j) => {
          if (s) assert.equal(current.lanes[i][j]?.note, s.note);
        }));
        prev = current;
      }
      assert.ok(count(prev) > count(generatePattern(project, 4, { style, density: 0, variation })));
    }
  }
});

test('mutations preserve rhythmic anchors, change embellishments and repeat exactly', () => {
  const project = createProject();
  for (const { id: style } of STYLES) {
    const anchors = generatePattern(project, 0, { style, density: 0 });
    const base = generatePattern(project, 0, { style });
    const changed = generatePattern(project, 0, { style, variation: 1 });
    assert.notDeepEqual(changed, base);
    assert.deepEqual(changed, generatePattern(project, 0, { style, variation: 1 }));
    anchors.lanes.forEach((lane, i) => lane.forEach((s, j) => {
      if (s) assert.ok(changed.lanes[i][j]);
    }));
  }
});

test('editing selected lanes leaves the source untouched and returns fully detached copies', () => {
  const project = createProject();
  project.patterns[1].lanes[0][9] = createStep(0, { velocity: 0.2 });
  const snapshot = structuredClone(project);
  const full = generatePattern(project, 1, { seed: 0 });
  const some = generatePattern(project, 1, { seed: 0, tracks: [7, 1, 1, 4] });
  for (const i of [1, 4, 7]) assert.deepEqual(some.lanes[i], full.lanes[i]);
  for (const i of [0, 2, 3, 5, 6]) assert.deepEqual(some.lanes[i], project.patterns[1].lanes[i]);
  some.lanes[0][9].note = 80;
  assert.deepEqual(project, snapshot);
  const empty = generatePattern(project, 1, { tracks: [] });
  assert.deepEqual(empty, snapshot.patterns[1]);
  assert.notEqual(empty.lanes[0][9], project.patterns[1].lanes[0][9]);
});

test('locked chords are followed across changes and the loop seam', () => {
  const project = createProject();
  const chords = project.patterns[0].lanes[5];
  chords[2] = createStep(5, { note: 65 });
  chords[10] = createStep(5, { note: 67 });
  const { lanes } = generatePattern(project, 0, { tracks: [4, 6, 7], density: 1 });
  assert.deepEqual(lanes[5], chords);
  assert.equal(lanes[4][0].note % 12, 7);
  assert.equal(lanes[4][8].note % 12, 5);
  for (const lane of [lanes[4], lanes[6], lanes[7]]) {
    lane.forEach((s, i) => {
      if (!s) return;
      const chord = chordNotes(project, i >= 2 && i < 10 ? 65 : 67);
      assert.ok(chord.some(n => n % 12 === s.note % 12));
    });
  }
});

test('a chromatic guide is quantized for the new voices only and held gates stop at chord changes', () => {
  const project = createProject();
  const original = project.patterns[0].lanes[5];
  original[0] = createStep(5, { note: 61 });
  original[3] = createStep(5, { note: 67 });
  const { lanes } = generatePattern(project, 0, {
    style: 'ambient', density: 0, tracks: [4, 6, 7],
  });
  assert.equal(lanes[4][0].note % 12, 2);
  assert.equal(lanes[4][0].length, 3);
  assert.equal(lanes[5][0].note, 61);
});

test('the documented 31415 recipe gives Cm, Ab, Eb, Bb in both four-bar phrases', () => {
  const project = createProject();
  const rootPitch = i => generatePattern(project, i, { seed: 31415 }).lanes[5][0].note % 12;
  const first = [0, 1, 2, 3].map(rootPitch);
  assert.deepEqual(first, [0, 8, 3, 10]);
  assert.deepEqual(first, [4, 5, 6, 7].map(rootPitch));
});

test('bad options are rejected before composing', () => {
  const project = createProject();
  assert.throws(() => generatePattern(project, -1), RangeError);
  assert.throws(() => generatePattern(project, 8), RangeError);
  for (const options of [
    { tracks: [8] }, { tracks: ['0'] }, { tracks: null }, { seed: NaN }, { seed: '' },
    { style: '__proto__' }, { style: 'constructor' }, { density: -0.01 }, { variation: Infinity },
  ]) assert.throws(() => generatePattern(project, 0, options));
});
