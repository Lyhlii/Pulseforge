import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launch } from './launch.js';

let browser, page;
before(async () => {
  browser = await launch();
  page = await browser.newPage();
  const bundle = await build({
    stdin: {
      contents: `
        export { createProject, createStep } from './src/model.js';
        export { renderWav, wavInfo } from './src/render.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'bounce', write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
});
after(async () => browser?.close());

test('offline WAV preserves swing, song order and notes across render checkpoints', { timeout: 20000 }, async () => {
  const result = await page.evaluate(async () => {
    const p = bounce.createProject();
    Object.assign(p, { bpm: 120, swing: 60, delay: 0, reverb: 0, chain: [1, 0] });
    p.patterns[1].lanes[0][12] = bounce.createStep(0); // 1.5 s, exactly at a checkpoint
    p.patterns[0].lanes[0][1] = bounce.createStep(0); // 2.2 s, swung
    const progress = [];
    const options = { loops: 2, sampleRate: 48000, onProgress: v => progress.push(v) };
    const info = bounce.wavInfo(p, 0, 'song', options);
    const blob = await bounce.renderWav(p, 0, 'song', options);
    const decoder = new OfflineAudioContext(2, 128, options.sampleRate);
    const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
    const data = buffer.getChannelData(0);
    let active = false;
    const onsets = [];
    let lastLoud = -Infinity;
    let energy = 0;
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      peak = Math.max(peak, Math.abs(data[i]));
      energy += data[i] * data[i];
      if (Math.abs(data[i]) > 0.02) {
        if (!active) onsets.push(i / buffer.sampleRate);
        active = true;
        lastLoud = i;
      } else if (i - lastLoud > 0.05 * buffer.sampleRate) {
        active = false;
      }
    }
    return {
      onsets, progress, peak, rms: Math.sqrt(energy / data.length), channels: buffer.numberOfChannels,
      size: blob.size, expected: info.bytes, rate: buffer.sampleRate, frames: buffer.length,
    };
  });
  assert.equal(result.size, result.expected);
  assert.equal(result.rate, 48000);
  assert.equal(result.frames, 8 * result.rate);
  assert.equal(result.channels, 2);
  assert.ok(result.peak > 0.1 && result.peak < 1);
  assert.ok(result.rms > 0.01);
  assert.equal(result.onsets.length, 4);
  for (const [i, expected] of [1.5, 2.2, 5.5, 6.2].entries()) {
    assert.ok(Math.abs(result.onsets[i] - expected) < 0.002, JSON.stringify(result.onsets));
  }
  assert.equal(result.progress[0], 0);
  assert.equal(result.progress.at(-1), 1);
  assert.ok(result.progress.length >= 8);
  assert.deepEqual(result.progress, result.progress.toSorted((a, b) => a - b));
});

test('overlapping bounces are blocked and cancellation releases the render lock', { timeout: 20000 }, async () => {
  const result = await page.evaluate(async () => {
    const p = bounce.createProject();
    p.patterns[0].lanes[7][15] = bounce.createStep(7);
    const abort = new AbortController();
    const first = bounce.renderWav(p, 0, 'song', {
      signal: abort.signal,
      onProgress(v) { if (v > 0.1) abort.abort(); },
    }).then(() => 'unexpected success', err => err.name);
    const second = await bounce.renderWav(p, 0, 'pattern')
      .then(() => 'unexpected success', err => err.message);
    const cancelled = await first;
    const options = { tail: true };
    const info = bounce.wavInfo(p, 0, 'pattern', options);
    const wav = await bounce.renderWav(p, 0, 'pattern', options);
    const pcm = new Int16Array(await wav.arrayBuffer(), 44);
    const afterBar = Math.floor(240 / p.bpm * info.sampleRate) * 2;
    return {
      cancelled, second, bytes: wav.size, expected: info.bytes,
      hasTail: pcm.subarray(afterBar).some(value => Math.abs(value) > 100),
      end: [pcm.at(-2), pcm.at(-1)],
    };
  });
  assert.equal(result.cancelled, 'AbortError');
  assert.match(result.second, /正在渲染/);
  assert.equal(result.bytes, result.expected);
  assert.equal(result.hasTail, true);
  assert.deepEqual(result.end, [0, 0]);
});
