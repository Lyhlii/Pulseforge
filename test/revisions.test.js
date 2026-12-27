import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, createStep, validateProject } from '../src/model.js';
import { applyChanges, compareProjects, mergeProjects } from '../src/revisions.js';

const paths = (base, next) => compareProjects(base, next).map(change => change.path);
const lane = project => project.patterns[2].lanes[0];

test('comparison reports detached atoms and numeric coordinates in stable model order', () => {
  const base = createProject();
  lane(base)[10] = createStep(0);
  lane(base)[9] = createStep(0);
  const next = structuredClone(base);
  next.chain.reverse();
  lane(next)[10] = null;
  lane(next)[9].velocity = 0.1;
  lane(next)[9].ratchet = 4;
  lane(next)[4] = createStep(0, { chance: 0 });
  next.tracks[2].tone = 0;
  next.bpm = 240;
  next.title = '夜班车 🎹';
  const changes = compareProjects(base, next);
  assert.deepEqual(changes, [
    { kind: 'setting', path: '/title', field: 'title', before: base.title, after: next.title },
    { kind: 'setting', path: '/bpm', field: 'bpm', before: 116, after: 240 },
    { kind: 'track', path: '/tracks/2/tone', track: 2, field: 'tone', before: 0.5, after: 0 },
    { kind: 'step', path: '/patterns/2/lanes/0/4', pattern: 2, track: 0, step: 4,
      before: null, after: lane(next)[4] },
    { kind: 'step', path: '/patterns/2/lanes/0/9', pattern: 2, track: 0, step: 9,
      before: lane(base)[9], after: lane(next)[9] },
    { kind: 'step', path: '/patterns/2/lanes/0/10', pattern: 2, track: 0, step: 10,
      before: lane(base)[10], after: null },
    { kind: 'chain', path: '/chain', before: [0, 1, 2, 3], after: [3, 2, 1, 0] },
  ]);
  changes[4].before.note++;
  changes[4].after.note++;
  changes.at(-1).before.pop();
  changes.at(-1).after.pop();
  assert.equal(lane(base)[9].note, 36);
  assert.equal(lane(next)[9].note, 36);
  assert.equal(base.chain.length, 4);
  assert.equal(next.chain.length, 4);
});

test('every v1 field and all 1,024 cells can be applied and reversed', () => {
  const base = createProject();
  const next = createProject();
  Object.assign(next, {
    cutoff: 0, reverb: 1, delay: 0, master: 0, scale: 'major', root: 11,
    swing: 70, bpm: 40, title: 'Allegro', chain: Array(64).fill(7),
  });
  for (const track of next.tracks) {
    Object.assign(track, { volume: 0, pan: -1, mute: true, solo: true, tune: 12, decay: 0, tone: 1, send: 0 });
  }
  for (const pattern of next.patterns) {
    pattern.lanes.forEach((row, i) => row.fill(createStep(i, { length: 16 })));
  }
  const all = paths(base, next);
  assert.equal(all.length, 9 + 8 * 8 + 1024 + 1);
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.at(-2), '/patterns/7/lanes/7/15');
  assert.deepEqual(paths(next, base), all);
  const applied = applyChanges(base, next, new Set(all));
  assert.deepEqual(applied, next);
  assert.notEqual(lane(applied)[0], lane(applied)[1]);
  assert.deepEqual(applyChanges(next, base, all.reverse()), base);
});

test('selection accepts one-shot iterables and duplicates without retaining input aliases', () => {
  const base = createProject();
  lane(base)[5] = createStep(0);
  const next = structuredClone(base);
  next.title = 'Not selected';
  next.delay = 1;
  next.tracks[1].solo = true;
  next.tracks[1].mute = true;
  lane(next)[5] = null;
  lane(next)[7] = createStep(0);
  next.chain = [7];
  const expected = createProject();
  expected.delay = 1;
  expected.tracks[1].solo = true;
  expected.chain = [7];
  const selected = ['/chain', '/delay', '/patterns/2/lanes/0/5', '/tracks/1/solo', '/chain'];
  const result = applyChanges(base, next, selected.values());
  assert.deepEqual(result, expected);
  result.chain.push(5);
  result.tracks[1].solo = false;
  assert.deepEqual(next.chain, [7]);
  assert.equal(next.tracks[1].solo, true);
  assert.ok(lane(base)[5]);
  const unchanged = applyChanges(base, next, []);
  assert.deepEqual(unchanged, base);
  assert.notEqual(lane(unchanged)[5], lane(base)[5]);
});

test('only exact changed pointers can be selected, even after a valid selection', () => {
  const base = createProject();
  const next = createProject();
  next.swing = 25;
  lane(next)[4] = createStep(0);
  for (const path of [
    '', '/', 'swing', '/swing/', '/version', '/bpm', '/tracks/2/volume', '/chain/0',
    '/patterns/2/lanes/0/04', '/patterns/2/lanes/0/4/note', '/patterns/8/lanes/0/4',
    '/__proto__/polluted', '/tracks/0/constructor/prototype/x', 'toString',
  ]) {
    assert.throws(() => applyChanges(base, next, ['/swing', path]), RangeError);
  }
  for (const invalid of [undefined, null, '', '/swing', {}, 42, [null], [Symbol()], [['/swing']]]) {
    assert.throws(() => applyChanges(base, next, invalid), TypeError);
  }
  assert.deepEqual(base, createProject());
});

test('merge combines independent steps and track fields, deduplicating equal changes', () => {
  const base = createProject();
  lane(base)[0] = createStep(0);
  const ours = structuredClone(base);
  const theirs = structuredClone(base);
  for (const project of [ours, theirs]) {
    project.title = 'Duet';
    project.tracks[4].mute = true;
    project.chain = [3, 1, 3];
    lane(project)[0] = null;
    lane(project)[1] = createStep(0);
  }
  ours.tracks[4].tone = 0;
  lane(ours)[2] = createStep(0);
  theirs.tracks[4].pan = -1;
  lane(theirs)[3] = createStep(0);
  const expected = structuredClone(ours);
  expected.tracks[4].pan = -1;
  lane(expected)[3] = createStep(0);
  const result = mergeProjects(base, ours, theirs);
  assert.deepEqual(result, { project: expected, conflicts: [] });
  assert.deepEqual(mergeProjects(base, theirs, ours), result);
  lane(result.project)[2].chance = 0;
  lane(result.project)[3].chance = 0;
  result.project.chain.length = 0;
  assert.equal(lane(ours)[2].chance, 1);
  assert.equal(lane(theirs)[3].chance, 1);
  assert.equal(lane(ours)[3], null);
  assert.deepEqual(ours.chain, [3, 1, 3]);
});

test('merge reports all conflicting atoms without returning a partial project', () => {
  const base = createProject();
  lane(base)[4] = createStep(0);
  lane(base)[5] = createStep(0);
  const ours = structuredClone(base);
  const theirs = structuredClone(base);
  ours.title = 'Left';
  theirs.title = 'Right';
  ours.tracks[3].volume = 0;
  theirs.tracks[3].volume = 1;
  lane(ours)[4].velocity = 0.2;
  lane(theirs)[4].length = 2; // Different attributes on one step still conflict.
  lane(ours)[5] = null;
  lane(theirs)[5].note++;
  lane(ours)[6] = createStep(0);
  lane(theirs)[6] = createStep(0, { chance: 0 });
  ours.chain[0] = 7;
  theirs.chain[3] = 2;
  const expected = compareProjects(base, theirs).map((change, i) => ({
    ...change, ours: [ours.title, 0, lane(ours)[4], null, lane(ours)[6], ours.chain][i],
    theirs: change.after,
  }));
  theirs.root = 5; // Independent incoming edits do not appear in the conflicts.
  const result = mergeProjects(base, ours, theirs);
  assert.deepEqual(result, { project: null, conflicts: expected });
  assert.equal(result.conflicts.length, 6);
  assert.equal(mergeProjects(base, theirs, ours).conflicts[3].theirs, null);
  result.conflicts[2].before.velocity = 1;
  result.conflicts[2].ours.velocity = 1;
  result.conflicts[2].theirs.velocity = 1;
  assert.equal(lane(base)[4].velocity, 0.85);
  assert.equal(lane(ours)[4].velocity, 0.2);
  assert.equal(lane(theirs)[4].velocity, 0.85);
  assert.equal(ours.root, 0);
});

test('all inputs are normalized, including empty diffs and unselected invalid data', () => {
  const base = createProject();
  lane(base)[0] = createStep(0);
  const extra = Object.fromEntries(Object.entries(base).reverse());
  extra.cache = true;
  extra.patterns = structuredClone(base.patterns);
  lane(extra)[0].label = 'local';
  assert.deepEqual(compareProjects(base, extra), []);
  assert.deepEqual(applyChanges(extra, extra, []), base);
  assert.deepEqual(mergeProjects(extra, extra, extra), { project: base, conflicts: [] });
  const bad = validateProject(base);
  bad.patterns[7].lanes[7][15] = createStep(7, { chance: 2 });
  for (const call of [
    () => compareProjects(bad, base), () => compareProjects(base, bad),
    () => applyChanges(bad, base, []), () => applyChanges(base, bad, []),
    () => mergeProjects(bad, base, base), () => mergeProjects(base, bad, base),
    () => mergeProjects(base, base, bad),
  ]) assert.throws(call, /片段 H 第 8 轨 第 16 步/);
});
