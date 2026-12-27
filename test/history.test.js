import assert from 'node:assert/strict';
import test from 'node:test';
import { History } from '../src/history.js';
import { createProject, createStep } from '../src/model.js';

test('history owns immutable snapshots and reuses untouched branches', () => {
  const project = createProject();
  const history = new History(project);
  const initial = history.project;
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo(), false);
  assert.equal(history.redo(), false);
  project.bpm = 200;
  assert.equal(initial.bpm, 116);
  const step = createStep(6);
  let retainedDraft;
  const changed = history.edit(draft => {
    retainedDraft = draft;
    draft.patterns[1].lanes[6][5] = step;
    return createProject(); // Returning an object must not replace the draft.
  });
  assert.equal(changed, true);
  const edited = history.project;
  assert.equal(edited.tracks, initial.tracks);
  assert.equal(edited.patterns[0], initial.patterns[0]);
  assert.notEqual(edited.patterns[1], initial.patterns[1]);
  assert.equal(initial.patterns[1].lanes[6][5], null);
  step.note = 12;
  retainedDraft.patterns[1].lanes[6][5] = null;
  assert.equal(edited.patterns[1].lanes[6][5].note, 67);
  assert.throws(() => { edited.patterns[1].lanes[6][5].note = 74; }, TypeError);
  assert.throws(() => edited.chain.push(4), TypeError);
  assert.equal(history.undo(), true);
  assert.equal(history.project, initial);
  assert.equal(history.redo(), true);
  assert.equal(history.project, edited);
});

test('no-op and invalid edits preserve the redo branch, real edits fork it', () => {
  const history = new History(createProject());
  history.edit(draft => { draft.bpm = 100; });
  history.undo();
  const original = history.project;
  assert.equal(history.edit(() => {}), false);
  assert.equal(history.edit(draft => { draft.bpm = 116; }), false);
  assert.equal(history.edit(draft => { draft.selection = 5; }), false);
  assert.throws(() => history.edit(draft => {
    draft.bpm = 180;
    throw new Error('test failure');
  }), /test failure/);
  assert.throws(() => history.edit(draft => { draft.bpm = 241; }), /速度/);
  assert.throws(() => history.reset({}), /版本/);
  assert.equal(history.project, original);
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, true);
  history.edit(draft => { draft.bpm = 190; });
  assert.equal(history.canRedo, false);
  assert.equal(history.project.bpm, 190);
});

test('continuous edits undo as one, with boundaries at ungrouped edits and history navigation', () => {
  const history = new History(createProject());
  const change = (bpm, group) => history.edit(draft => { draft.bpm = bpm; }, group);
  change(100, 'speed');
  change(101, 'speed');
  change(102, 'speed');
  change(103);
  change(104);
  change(105, 'speed');
  change(106, 'speed');
  for (const bpm of [104, 103, 102, 116]) {
    assert.ok(history.undo());
    assert.equal(history.project.bpm, bpm);
  }
  assert.equal(history.undo(), false);
  history.redo();
  change(110, 'speed');
  history.undo();
  assert.equal(history.project.bpm, 102);
  history.undo();
  assert.equal(history.project.bpm, 116);
});

test('returning a grouped edit to its original state removes the empty undo entry', () => {
  const history = new History(createProject());
  history.edit(d => { d.patterns[7].lanes[6][5] = createStep(6); });
  const original = history.project;
  const group = Symbol('drag');
  history.edit(d => { d.patterns[7].lanes[6][5].velocity = 0.1; }, group);
  history.edit(d => { d.patterns[7].lanes[6][5].velocity = 0.85; }, group);
  assert.equal(history.project, original);
  assert.ok(history.undo());
  assert.equal(history.project.patterns[7].lanes[6][5], null);
  assert.equal(history.canUndo, false);
});

test('shortening arrays is an edit even when the remaining prefix is unchanged', () => {
  const history = new History(createProject());
  assert.equal(history.edit(d => d.chain.pop()), true);
  assert.deepEqual(history.project.chain, [0, 1, 2]);
  history.undo();
  assert.deepEqual(history.project.chain, [0, 1, 2, 3]);
});

test('history is bounded at 100 edits and reset drops both stacks', () => {
  const history = new History(createProject());
  for (let i = 1; i <= 105; i++) history.edit(draft => { draft.title = String(i); });
  for (let i = 0; i < 100; i++) assert.ok(history.undo());
  assert.equal(history.project.title, '5');
  assert.equal(history.canUndo, false);
  history.redo();
  assert.ok(history.canUndo && history.canRedo);
  const next = createProject();
  next.title = '新作品';
  history.reset(next);
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.project.title, '新作品');
});
