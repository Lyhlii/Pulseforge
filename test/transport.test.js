import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep } from '../src/model.js';
import { eventsForStep, stepTime } from '../src/events.js';
import { Transport } from '../src/transport.js';

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `expected ${expected}, received ${actual}`);
}

// Split audio time from event-loop scheduling so a test can simulate a
// throttled tab without actually waiting, creating devices, or using globals.
function rig(onEnd) {
  const project = createProject();
  project.bpm = 120;
  const state = { project, patternIndex: 0, mode: 'pattern' };
  const ctx = {
    state: 'running', currentTime: 0,
    async close() { this.state = 'closed'; },
  };
  const timers = new Map();
  let serial = 0;
  const sounds = [];
  const steps = [];
  const errors = [];
  const stats = { opened: 0, created: 0, disposed: 0, updated: 0, stops: 0 };
  const engine = {
    open() { stats.opened++; return ctx; },
    createMix() {
      stats.created++;
      return {
        inputs: project.tracks.map((_, i) => i),
        analyser: { serial: stats.created },
        dispose() { stats.disposed++; },
        update() { stats.updated++; },
      };
    },
    trigger(context, output, doc, event, when) {
      assert.equal(context, ctx);
      assert.equal(doc, state.project);
      assert.equal(output, event.track);
      const sound = { event, when, scheduled: ctx.currentTime };
      sounds.push(sound);
      return (fade = 0) => { sound.cancelled = true; sound.fade = fade; };
    },
    defer(fn, ms) {
      timers.set(++serial, { fn, at: ctx.currentTime + ms / 1000 });
      return serial;
    },
    cancel(id) { timers.delete(id); },
  };
  const transport = new Transport({
    getState: () => state,
    onStep: pos => steps.push(pos),
    onStop: () => stats.stops++,
    onEnd,
    onError: error => errors.push(error),
  }, engine);
  function advance(to, stall = false) {
    assert.ok(to >= ctx.currentTime);
    if (stall) ctx.currentTime = to;
    while (timers.size) {
      assert.equal(timers.size, 1, 'only one scheduler may run');
      const [id, timer] = timers.entries().next().value;
      if (timer.at > to + 1e-10) break;
      timers.delete(id);
      ctx.currentTime = Math.max(timer.at, ctx.currentTime);
      timer.fn();
    }
    ctx.currentTime = to;
  }
  return { transport, ctx, project, state, sounds, steps, timers, errors, stats, engine, advance };
}

test('lazy start, single clock, hard stop, restart and teardown', async () => {
  const { transport: t, project, stats, ctx, steps, timers, sounds, advance, errors } = rig();
  project.patterns[0].lanes[0][0] = createStep(0);
  assert.equal(stats.opened, 0);
  assert.equal(t.analyser, null);
  await Promise.all([t.play(), t.play()]);
  assert.equal(t.playing, true);
  assert.equal(t.analyser.serial, 1);
  assert.equal(stats.opened, 1);
  assert.equal(sounds.length, 1);
  assert.equal(steps.length, 0);
  advance(0.35);
  assert.deepEqual(steps.map(s => s.stepIndex), [0, 1, 2]);
  t.stop();
  assert.equal(sounds[0].fade, 0.01);
  assert.equal(t.playing, false);
  assert.equal(t.analyser, null);
  assert.equal(stats.stops, 1);
  assert.equal(timers.size, 0);
  await t.play();
  advance(0.41);
  assert.equal(steps.at(-1).stepIndex, 0);
  assert.equal(stats.opened, 1);
  assert.equal(stats.created, 2);
  t.destroy();
  t.destroy();
  await t.play();
  assert.equal(stats.disposed, 2);
  assert.equal(ctx.state, 'closed');
  assert.equal(timers.size, 0);
  assert.deepEqual(errors, []);
});

test('a looping song matches offline events, including swing, chance and rapid ratchets', async () => {
  const { transport: t, state, project, advance, sounds, steps, errors } = rig();
  state.mode = 'song';
  project.chain = [4, 2];
  project.bpm = 240;
  project.swing = 70;
  for (const p of project.chain) {
    const { lanes } = project.patterns[p];
    lanes[2].fill(createStep(2, { ratchet: 4 }));
    lanes[6].fill(createStep(6, { note: 60 + p, chance: 0.6, ratchet: 3 }));
  }
  await t.play();
  const start = sounds[0].when;
  advance(start + 3.02);
  const played = sounds.filter(s => s.when < start + 3 - 1e-8);
  let n = 0;
  for (let i = 0; i < 48; i++) {
    const barIndex = Math.floor(i / 16);
    const chainIndex = barIndex % 2;
    const patternIndex = project.chain[chainIndex];
    const stepIndex = i % 16;
    assert.deepEqual(steps[i], { barIndex, chainIndex, patternIndex, stepIndex });
    for (const event of eventsForStep(project, patternIndex, stepIndex, barIndex)) {
      const sound = played[n++];
      near(sound.when, start + stepTime(i, project.bpm, project.swing) + event.offset);
      assert.ok(sound.scheduled < sound.when);
      assert.deepEqual(sound.event, event);
    }
  }
  assert.equal(n, played.length);
  assert.deepEqual(errors, []);
});

test('playhead accounts for output latency', async () => {
  const { transport: t, ctx, advance, steps } = rig();
  ctx.getOutputTimestamp = () => ({ contextTime: Math.max(0, ctx.currentTime - 0.1) });
  ctx.outputLatency = 0.1;
  await t.play();
  advance(0.105);
  assert.equal(steps.length, 0);
  advance(0.17);
  assert.equal(steps.length, 1);
});

test('live edits cancel pending attacks while preserving running notes and previews', async () => {
  const { transport: t, project, advance, sounds, stats, errors } = rig();
  const lane = project.patterns[0].lanes[6];
  lane.fill(createStep(6, { note: 64 }));
  await t.play();
  advance(sounds[0].when + 0.06);
  assert.equal(sounds.length, 2);
  lane[1] = createStep(6, { note: 71 });
  await t.preview(6, createStep(6, { note: 73 }));
  t.sync();
  advance(0.16);
  assert.equal(stats.updated, 1);
  assert.equal(sounds[1].cancelled, true);
  const kept = sounds.filter(s => !s.cancelled);
  assert.deepEqual(kept.map(s => s.event.note), [64, 73, 71]);
  near(kept[2].when, sounds[1].when);
  assert.deepEqual(errors, []);
});

test('mixer sweeps preserve scheduled voices and a timbre edit replaces just its track', async () => {
  const { transport: t, project, state, sounds, advance } = rig();
  for (const track of [1, 3]) project.patterns[0].lanes[track][1] = createStep(track);
  await t.play();
  advance(0.09);
  assert.equal(sounds.length, 2);
  state.project = structuredClone(project);
  state.project.master = 0.7;
  state.project.tracks[1].pan = -0.5;
  t.sync();
  advance(0.115);
  assert.equal(sounds.length, 2);
  state.project.tracks[3].tone = 0.3;
  t.sync();
  advance(0.15);
  assert.equal(sounds.length, 3);
  assert.equal(sounds[1].cancelled, true);
  assert.equal(sounds[2].event.track, 3);
  near(sounds[1].when, sounds[2].when);
});

test('live tempo and swing edits preserve phase and the next swung pair', async () => {
  const { transport: t, project, sounds, advance, steps } = rig();
  project.patterns[0].lanes[2].fill(createStep(2));
  await t.play();
  advance(sounds[0].when + 0.055);
  project.bpm = 60;
  project.swing = 50;
  t.sync();
  advance(0.50);
  const attacks = sounds.filter(s => !s.cancelled);
  assert.equal(sounds[1].cancelled, true);
  // The change took effect somewhere in the first sixteenth. Half-speed
  // with 50% swing now makes the second sixteenth exactly 125 ms.
  assert.ok(attacks[1].when > 0.15 && attacks[1].when < 0.40);
  near(attacks[2].when - attacks[1].when, 0.125);
  assert.deepEqual(steps.map(s => s.stepIndex), [0, 1, 2]);
});

test('pause retains fractional progress across a tempo change and preview', async () => {
  const { transport: t, project, sounds, advance, steps, stats } = rig();
  project.patterns[0].lanes[2].fill(createStep(2));
  await t.play();
  const leadIn = sounds[0].when;
  advance(leadIn + 0.125 * 1.5);
  t.pause();
  assert.equal(stats.stops, 0);
  assert.equal(t.playing, false);
  advance(10);
  await t.preview(3, createStep(3, { ratchet: 4, chance: 0 }));
  assert.equal(sounds.filter(s => s.event.track === 3).length, 1);
  project.bpm = 60;
  t.sync();
  await t.play();
  t.pause(); // Pausing during the startup delay must not rewind the beat.
  await t.play();
  advance(10.2);
  near(sounds.at(-1).when, 10 + leadIn + 0.125);
  assert.deepEqual(steps.map(s => s.stepIndex), [0, 1, 2]);
});

test('idle seeks move the cursor without a device and paused seeks replace the resume point', async () => {
  const { transport: t, state, project, sounds, advance, steps, stats, timers } = rig();
  state.patternIndex = 5;
  project.patterns[5].lanes[2].fill(createStep(2));
  await t.seek(15);
  assert.deepEqual(steps, [{ stepIndex: 15, barIndex: 0, chainIndex: 0, patternIndex: 5 }]);
  assert.equal(stats.opened, 0);
  assert.equal(t.playing, false);
  assert.equal(timers.size, 0);
  await assert.rejects(t.seek(16), RangeError);
  await t.play();
  assert.deepEqual(sounds[0].event, eventsForStep(project, 5, 15, 0)[0]);
  advance(0.19);
  assert.deepEqual(steps.map(s => s.stepIndex), [15, 0]);
  t.pause();
  await t.seek(8);
  assert.equal(t.playing, false);
  assert.equal(t.analyser, null);
  assert.equal(steps.at(-1).stepIndex, 8);
  await t.play();
  t.pause(); // Before the new attack reaches the device.
  await t.play();
  assert.deepEqual(sounds.at(-1).event, eventsForStep(project, 5, 8, 0)[0]);
  t.stop();
  await t.play();
  assert.deepEqual(sounds.at(-1).event, eventsForStep(project, 5, 0, 0)[0]);
});

test('live seeks cancel old attacks, tails and previews and keep one clock in either direction', async () => {
  const { transport: t, state, project, sounds, advance, steps, stats, timers, errors } = rig();
  state.mode = 'song';
  project.chain = [4, 2, 7];
  for (const p of project.chain) project.patterns[p].lanes[6].fill(createStep(6, { ratchet: 2 }));
  await t.play();
  advance(0.1);
  await t.preview(3, createStep(3));
  const old = sounds.slice();
  await t.seek(20);
  assert.ok(old.every(sound => sound.fade === 0.01));
  assert.equal(stats.disposed, 1);
  assert.equal(stats.opened, 1);
  assert.equal(t.playing, true);
  assert.deepEqual(steps.at(-1), { stepIndex: 4, barIndex: 1, chainIndex: 1, patternIndex: 2 });
  assert.deepEqual(sounds[old.length].event, eventsForStep(project, 2, 4, 1)[0]);
  advance(0.3);
  assert.deepEqual(steps.map(s => s.stepIndex), [0, 4, 5]);
  await t.seek(1);
  assert.deepEqual(steps.at(-1), { stepIndex: 1, barIndex: 0, chainIndex: 0, patternIndex: 4 });
  const mix = t.analyser;
  for (const invalid of [-1, 48, 1.5, '4', NaN]) await assert.rejects(t.seek(invalid), RangeError);
  assert.equal(t.analyser, mix);
  assert.equal(stats.stops, 0);
  assert.equal(timers.size, 1);
  assert.deepEqual(errors, []);
});

test('a late swung seek schedules only the final ratchet group and ends once after stop', async () => {
  const endings = [];
  const { transport: t, state, project, advance, sounds, steps, timers, stats } = rig(() => {
    endings.push({ stops: stats.stops, playing: t.playing, analyser: t.analyser });
  });
  state.mode = 'song';
  project.chain = Array(64).fill(3);
  state.endBar = project.chain.length;
  project.bpm = 239;
  project.swing = 69;
  project.patterns[3].lanes[2].fill(createStep(2, { ratchet: 4 }));
  await t.seek(1023);
  await t.play();
  advance(1);
  assert.deepEqual(steps, [{ stepIndex: 15, barIndex: 63, chainIndex: 63, patternIndex: 3 }]);
  assert.deepEqual(sounds.map(s => s.event), eventsForStep(project, 3, 15, 63));
  assert.equal(timers.size, 0);
  assert.deepEqual(endings, [{ stops: 1, playing: false, analyser: null }]);
  await t.play();
  assert.deepEqual(sounds[4].event, eventsForStep(project, 3, 0, 0)[0]);
  t.stop();
  assert.equal(endings.length, 1);
});

test('only the latest seek can resume a suspended device and update the cursor', async () => {
  const { transport: t, ctx, project, sounds, timers, steps, stats } = rig();
  const resume = Promise.withResolvers();
  ctx.state = 'suspended';
  let gestures = 0;
  ctx.resume = () => { gestures++; return resume.promise; };
  project.patterns[0].lanes[0].fill(createStep(0));
  const actions = [t.play(), t.seek(3), t.seek(7)];
  assert.equal(gestures, 3);
  ctx.state = 'running';
  resume.resolve();
  await Promise.all(actions);
  assert.equal(timers.size, 1);
  assert.equal(stats.created, 1);
  assert.deepEqual(steps.map(s => s.stepIndex), [7]);
  assert.deepEqual(sounds.map(s => s.event), eventsForStep(project, 0, 7));
  const stale = t.seek(12);
  t.stop();
  await stale;
  assert.deepEqual(steps.map(s => s.stepIndex), [7]);
  assert.equal(timers.size, 0);
});

test('a long main-thread stall skips missed steps without replaying a burst', async () => {
  const { transport: t, project, advance, sounds, steps } = rig();
  project.patterns[0].lanes[2].fill(createStep(2));
  await t.play();
  advance(3600.1, true);
  assert.equal(sounds.length, 2);
  near(sounds[1].when, sounds[0].when + 3600.125);
  assert.deepEqual(steps, [{ stepIndex: 0, barIndex: 1800, chainIndex: 0, patternIndex: 0 }]);
});

test('stopping while resume is pending cannot start a stale scheduler or preview', async () => {
  const { transport: t, ctx, sounds, timers, stats, errors } = rig();
  const resume = Promise.withResolvers();
  ctx.state = 'suspended';
  ctx.resume = () => resume.promise;
  const actions = [t.play(), t.preview(0, createStep(0))];
  t.stop();
  ctx.state = 'running';
  resume.resolve();
  await Promise.all(actions);
  assert.equal(t.playing, false);
  assert.equal(stats.created, 0);
  assert.equal(sounds.length, 0);
  assert.equal(timers.size, 0);
  assert.deepEqual(errors, []);
});

test('a device interruption pauses the clock once and allows a gesture to resume', async () => {
  const { transport: t, ctx, advance, timers, errors } = rig();
  await t.play();
  ctx.state = 'interrupted';
  advance(1);
  assert.equal(t.playing, false);
  assert.equal(timers.size, 0);
  assert.equal(errors.length, 1);
  ctx.resume = async () => { ctx.state = 'running'; };
  await t.play();
  assert.equal(t.playing, true);
  assert.equal(timers.size, 1);
});

test('device and synthesis failures report an error and leave no clock running', async () => {
  const { transport: t, engine, project, timers, errors, stats } = rig();
  const open = engine.open;
  engine.open = () => { throw new Error('device'); };
  await t.play();
  engine.open = open;
  project.patterns[0].lanes[0][0] = createStep(0);
  engine.trigger = () => { throw new Error('voice'); };
  await t.play();
  assert.deepEqual(errors.map(e => e.message), ['device', 'voice']);
  assert.equal(stats.disposed, 1);
  assert.equal(timers.size, 0);
  assert.equal(t.playing, false);
});
