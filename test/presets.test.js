import assert from 'node:assert/strict';
import test from 'node:test';
import { PRESETS } from '../src/presets.js';
import { SCALES, noteName, validateProject } from '../src/model.js';

test('factory songs have unique identifiers and independent working copies', () => {
  assert.equal(new Set(PRESETS.map(p => p.id)).size, PRESETS.length);
  for (const preset of PRESETS) {
    assert.match(preset.id, /^[a-z0-9-]+$/);
    assert.ok(preset.genre.length && preset.description.length);
    const first = preset.create();
    const second = preset.create();
    first.chain.pop();
    first.tracks[0].volume = 0;
    first.patterns[0].lanes[4].find(Boolean).note = 12;
    assert.deepEqual(second, preset.create());
    assert.notDeepEqual(first, second);
  }
});

test('the opening loop has four kicks, a two/four backbeat and all voices represented', () => {
  const project = PRESETS[0].create();
  assert.equal(project.title, 'Neon Drift');
  assert.equal(project.bpm, 112);
  assert.equal(project.root, 0);
  assert.equal(project.scale, 'minor');
  const { lanes } = project.patterns[0];
  const onsets = lane => lane.flatMap((step, i) => step ? [i] : []);
  assert.deepEqual(onsets(lanes[0]), [0, 4, 8, 12]);
  assert.deepEqual(onsets(lanes[1]), [4, 12]);
  assert.ok(lanes.every(lane => lane.some(step => step?.chance === 1)));
});

test('score notation preserves ties across beats, dynamics, accidentals and drum rolls', () => {
  const { patterns } = PRESETS[0].create();
  const lead = patterns[0].lanes[6];
  assert.deepEqual(lead[3], { note: 75, length: 3, velocity: 0.94, chance: 1, ratchet: 1 });
  assert.deepEqual(lead.slice(4, 6), [null, null]);
  assert.equal(lead[15].velocity, 0.66);
  assert.equal(patterns[1].lanes[1][10].chance, 0.65);
  assert.equal(patterns[3].lanes[1][15].ratchet, 2);
  const red = PRESETS.find(p => p.id === 'redshift').create();
  assert.equal(red.patterns[1].lanes[2][14].ratchet, 3);
  assert.equal(red.patterns[3].lanes[6][0].note, 66);
});

for (const preset of PRESETS) {
  test(`${preset.title} has eight distinct, playable bars in the stated key`, () => {
    const project = preset.create();
    assert.deepEqual(validateProject(project), project);
    assert.equal(project.title, preset.title);
    assert.equal(project.bpm, preset.bpm);
    assert.equal(new Set(project.chain).size, 8);
    assert.equal(new Set(project.patterns.map(p => JSON.stringify(p))).size, 8);
    const scale = SCALES[project.scale];
    for (const { lanes } of project.patterns) {
      assert.ok(lanes[4].some(Boolean) && lanes[5].some(Boolean));
      for (const lane of lanes.slice(4)) {
        let next = 0;
        lane.forEach((step, col) => {
          if (!step) return;
          assert.ok(col >= next, 'overlapping sustained notes');
          next = col + step.length;
          assert.ok(next <= 16, 'note crosses the bar line');
          assert.ok(scale.includes((step.note - project.root) % 12), noteName(step.note));
        });
      }
    }
  });
}
