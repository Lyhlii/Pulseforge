import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, createStep } from '../src/model.js';
import { stemsInfo, renderStems } from '../src/stems.js';

test('stem estimates count audible notes within the selected scope only', () => {
  const p = createProject();
  p.bpm = 120;
  p.chain = [2, 0];
  for (let i = 0; i < 6; i++) p.patterns[0].lanes[i][0] = createStep(i);
  p.patterns[0].lanes[0][0].chance = 0;
  p.tracks[1].volume = 0;
  p.tracks[2].mute = true;
  p.patterns[1].lanes[6][0] = createStep(6);
  p.patterns[2].lanes[7][0] = createStep(7);
  const before = structuredClone(p);
  const options = { loops: 2, sampleRate: 48000, dry: true };
  assert.equal(stemsInfo(p, 0, 'pattern', options).trackCount, 3);
  assert.equal(stemsInfo(p, 1, 'pattern', options).trackCount, 1);
  const info = stemsInfo(p, 1, 'song', options);
  assert.equal(info.trackCount, 4);
  assert.equal(info.seconds, 8);
  assert.ok(info.bytes > 4 * (44 + 8 * 48000 * 4));
  assert.deepEqual(p, before);
  p.tracks[5].solo = true;
  assert.equal(stemsInfo(p, 0, 'song').trackCount, 1);
  p.tracks[5].mute = true;
  assert.throws(() => stemsInfo(p, 0, 'song'), /可听音轨/);
});

test('dry stems remove FX tails and retain note releases', () => {
  const p = createProject();
  p.bpm = 120;
  p.patterns[0].lanes[6][15] = createStep(6);
  const info = options => stemsInfo(p, 0, 'pattern', { sampleRate: 48000, ...options });
  assert.equal(info({}).seconds, 2);
  assert.equal(info({ tail: true, dry: true }).seconds, 4);
  assert.equal(info({ tail: true }).seconds, 6.625);
  assert.throws(() => info({ dry: 1 }), /干声/);
  p.master = 0;
  assert.throws(() => info({}), /可听音轨/);
});

test('ZIP budget and pre-aborted requests reject before starting any audio context', async () => {
  const p = createProject();
  p.bpm = 40;
  p.chain = Array(16).fill(0);
  p.patterns[0].lanes.forEach((lane, i) => { lane[0] = createStep(i); });
  assert.throws(() => stemsInfo(p, 0, 'song'), /96 MiB/);
  await assert.rejects(renderStems(p, 0, 'song'), /96 MiB/);
  await assert.rejects(renderStems(p, 0, 'pattern', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(renderStems(p, 0, 'pattern', { onProgress: true }), /进度/);
});
