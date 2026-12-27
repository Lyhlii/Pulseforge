import { strict as assert } from 'node:assert';
import test from 'node:test';
import { SCALES, createProject, createStep } from '../src/model.js';
import { arrangement, chordNotes, eventsForStep, patternSeconds, stepTime } from '../src/events.js';

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`);
}

test('swing delays only offbeats and never changes bar length', () => {
  near(stepTime(1, 120), 0.125);
  near(stepTime(1, 120, 60), 0.2);
  near(stepTime(2, 120, 60), 0.25);
  for (const bpm of [40, 87, 112, 137, 240]) {
    const bar = patternSeconds({ bpm });
    near(bar, 240 / bpm);
    for (const swing of [0, 1, 35, 67, 70]) {
      for (let index = 0; index < 64; index++) {
        const time = stepTime(index, bpm, swing);
        assert.ok(stepTime(index + 1, bpm, swing) > time);
        if (index % 2 === 0) near(time, stepTime(index, bpm, 0));
        near(stepTime(index + 16, bpm, swing), time + bar);
      }
      near(stepTime(16 * 1024, bpm, swing), 1024 * bar);
    }
  }
});

test('arrangement snapshots repeated song entries or the selected pattern', () => {
  const project = createProject();
  project.chain = [7, 0, 7, 7, 1];
  const bars = arrangement(project, 2, 'song');
  assert.deepEqual(bars, [7, 0, 7, 7, 1]);
  bars.reverse();
  assert.deepEqual(project.chain, [7, 0, 7, 7, 1]);
  assert.deepEqual(arrangement(project, 2, 'pattern'), [2]);
});

test('diatonic chords stack scale degrees across octaves in all twelve keys', () => {
  for (const scale of ['major', 'minor', 'dorian']) {
    const degrees = SCALES[scale];
    for (let root = 0; root < 12; root++) {
      const pitch = (i) => 48 + root + degrees[i % 7] + 12 * Math.floor(i / 7);
      for (let i = 0; i < 7; i++) {
        assert.deepEqual(chordNotes({ root, scale }, pitch(i)),
          [pitch(i), pitch(i + 2), pitch(i + 4)]);
      }
    }
  }
});

test('pentatonic voicings use suspensions when thirds are absent', () => {
  const key = { root: 0, scale: 'pentatonic' };
  assert.deepEqual(chordNotes(key, 60), [60, 63, 67]);
  assert.deepEqual(chordNotes(key, 65), [65, 70, 72]);
  assert.deepEqual(chordNotes(key, 67), [67, 70, 75]);
});

test('every valid input note is preserved with two higher in-key MIDI pitches', () => {
  for (const [scale, degrees] of Object.entries(SCALES)) {
    for (let root = 0; root < 12; root++) {
      for (let note = 12; note <= 108; note++) {
        const [bass, third, fifth] = chordNotes({ root, scale }, note);
        assert.equal(bass, note);
        assert.ok(bass < third && third < fifth && fifth <= 127);
        assert.ok(degrees.includes((third - root) % 12));
        assert.ok(degrees.includes((fifth - root) % 12));
      }
    }
  }
});

test('event expansion reads the requested pattern and keeps raw velocity and pitch', () => {
  const project = createProject();
  project.tracks[6].tune = -12;
  project.tracks[6].volume = 0.4;
  project.patterns[5].lanes[6][13] = createStep(6, { note: 94, velocity: 0.65, length: 4 });
  const snapshot = structuredClone(project);
  assert.deepEqual(eventsForStep(project, 4, 13), []);
  assert.deepEqual(eventsForStep(project, 5, 12), []);
  const hits = eventsForStep(project, 5, 13);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].track, 6);
  assert.equal(hits[0].note, 94);
  assert.equal(hits[0].velocity, 0.65);
  assert.equal(hits[0].offset, 0);
  near(hits[0].length, 60 / project.bpm);
  assert.deepEqual(project, snapshot);
});

test('mute wins over solo and simultaneous solos remain audible', () => {
  const project = createProject();
  const play = () => eventsForStep(project, 0, 0).map((event) => event.track);
  for (let track = 0; track < 4; track++) {
    project.patterns[0].lanes[track][0] = createStep(track);
  }
  assert.deepEqual(play(), [0, 1, 2, 3]);
  project.tracks[3].mute = true;
  assert.deepEqual(play(), [0, 1, 2]);
  project.tracks[1].solo = true;
  project.tracks[2].solo = true;
  assert.deepEqual(play(), [1, 2]);
  project.tracks[1].mute = true;
  assert.deepEqual(play(), [2]);
});

test('different repeat rates interleave by time then lane, with no offset drift', () => {
  const project = createProject();
  project.bpm = 120;
  project.swing = 60;
  const lanes = project.patterns[0].lanes;
  lanes[0][0] = createStep(0, { ratchet: 3 });
  lanes[1][0] = createStep(1, { ratchet: 4 });
  lanes[2][0] = createStep(2, { ratchet: 2 });
  const hits = eventsForStep(project, 0, 0);
  assert.deepEqual(hits.map((hit) => hit.track), [0, 1, 2, 1, 0, 1, 2, 0, 1]);
  const offsets = [0, 0, 0, 1 / 4, 1 / 3, 1 / 2, 1 / 2, 2 / 3, 3 / 4];
  hits.forEach((hit, i) => near(hit.offset, 0.2 * offsets[i]));
});

test('repeats stay inside the swung step, with only the final gate sustained', () => {
  const project = createProject();
  for (const swing of [0, 37, 70]) {
    project.swing = swing;
    for (const index of [0, 1, 14, 15]) {
      const time = (delta) => stepTime(index + delta, project.bpm, swing);
      for (const length of [1, 2, 5, 16]) {
        for (const ratchet of [1, 2, 3, 4]) {
          project.patterns[0].lanes[5][index] = createStep(5, { length, ratchet });
          const hits = eventsForStep(project, 0, index);
          assert.equal(hits.length, ratchet);
          const span = time(1) - time(0);
          hits.forEach((hit, i) => {
            assert.ok(hit.length > 0 && hit.offset < span);
            near(hit.offset, (span * i) / ratchet);
            const end = hits[i + 1]?.offset ?? time(length) - time(0);
            near(hit.offset + hit.length, end);
          });
        }
      }
    }
  }
});

test('probability is deterministic, monotone and applied once per group of repeats', () => {
  const project = createProject();
  const step = createStep(0, { ratchet: 4 });
  project.patterns[0].lanes[0][0] = step;
  let accepted = 0;
  for (let bar = 0; bar < 1024; bar++) {
    step.chance = 0;
    assert.deepEqual(eventsForStep(project, 0, 0, bar), []);
    step.chance = 0.5;
    const hits = eventsForStep(project, 0, 0, bar);
    assert.ok(hits.length === 0 || hits.length === 4);
    if (hits.length) accepted++;
    step.chance = 1;
    const certain = eventsForStep(project, 0, 0, bar);
    assert.equal(certain.length, 4);
    if (hits.length) assert.deepEqual(hits, certain);
  }
  assert.ok(accepted > 450 && accepted < 574);
});

test('a saved v1 pattern has a reproducible fingerprint, even when seeking', () => {
  const project = createProject();
  const step = createStep(5, { ratchet: 3, chance: 0.5 });
  project.patterns[2].lanes[5][13] = step;
  const play = (bar) => eventsForStep(project, 2, 13, bar);
  const order = [13, 0, 7, 6, 14, 8, 0, 13];
  assert.deepEqual(order.map((bar) => play(bar).length), [3, 0, 3, 0, 3, 0, 0, 3]);
  step.chance = 1;
  assert.deepEqual(play(0).map((hit) => hit.seed), [3965661909, 2493757335, 3283635039]);
});

test('sound seeds are unsigned, stable across editing other lanes and unique within a bar', () => {
  const project = createProject();
  const lanes = project.patterns[7].lanes;
  for (let track = 0; track < lanes.length; track++) {
    lanes[track].fill(createStep(track, { ratchet: 4 }));
  }
  const seeds = new Set();
  for (let i = 0; i < 16; i++) {
    for (const { seed } of eventsForStep(project, 7, i)) {
      assert.equal(seed, seed >>> 0);
      seeds.add(seed);
    }
  }
  assert.equal(seeds.size, 8 * 16 * 4);
  const last = (bar) => eventsForStep(project, 7, 15, bar).filter((hit) => hit.track === 7);
  const snapshot = last(0);
  assert.notDeepEqual(last(1), snapshot);
  project.tracks[3].mute = true;
  lanes[1][15] = null;
  project.bpm = project.bpm + 1;
  assert.deepEqual(last().map((hit) => hit.seed), snapshot.map((hit) => hit.seed));
});
