import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launch } from './launch.js';

let browser;
let page;
before(async () => {
  browser = await launch();
  page = await browser.newPage();
  const result = await build({
    stdin: {
      contents: "export {createProject} from './src/model.js'; export {createMix} from './src/mix.js';",
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'mixer', write: false,
  });
  await page.addScriptTag({ content: result.outputFiles[0].text });
});
after(async () => browser?.close());

// Probe the actual Web Audio graph, including the browser's delay lines,
// stereo panning and convolution. Only send measurements back to Node.
function measure(options = {}) {
  return page.evaluate(async ({
    rate = 44100, duration = 0.2, frequency = 500, level = 0.2, pulse = false,
    project = {}, strips = [{}], windows = [[0.04, 0.12]], muteAt = 0,
  }) => {
    const ctx = new OfflineAudioContext(2, Math.ceil(rate * duration), rate);
    const song = Object.assign(mixer.createProject(), { delay: 0, reverb: 0 }, project);
    strips.forEach((settings, i) => Object.assign(song.tracks[i], settings));
    const mix = mixer.createMix(ctx, song);
    const buffer = ctx.createBuffer(1, ctx.length, rate);
    const data = buffer.getChannelData(0);
    if (pulse) {
      data[0] = level;
    } else {
      for (let i = 0; i < data.length; i++) {
        data[i] = level * Math.sin(2 * Math.PI * frequency * i / rate);
      }
    }
    strips.forEach((_, i) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(mix.inputs[i]);
      source.start(0);
    });
    const paused = muteAt ? ctx.suspend(muteAt) : null;
    const rendering = ctx.startRendering();
    if (paused) {
      await paused;
      song.tracks[0].mute = true;
      mix.update(song);
      await ctx.resume();
    }
    const output = await rendering;
    mix.dispose();
    const channels = [output.getChannelData(0), output.getChannelData(1)];
    return windows.map(([start, end]) => channels.map(channel => {
      const samples = channel.subarray(Math.round(start * rate), Math.round(end * rate));
      let sum = 0;
      let peak = 0;
      for (const value of samples) {
        sum += value * value;
        peak = Math.max(peak, Math.abs(value));
      }
      return { peak, rms: Math.sqrt(sum / samples.length) };
    }));
  }, options);
}

test('dry path preserves level, solo, stereo placement and mute priority', async () => {
  const [[center, other]] = await measure();
  assert.ok(center.peak > 0.15 && center.peak < 0.18);
  assert.ok(Math.abs(center.peak - other.peak) < 1e-5);
  const [[left, right]] = await measure({
    strips: [{ pan: -1 }, { solo: true, pan: 1 }, { mute: true, solo: true, pan: -1 }],
  });
  assert.ok(left.peak < 1e-6);
  assert.ok(right.peak > center.peak * 1.4);
  const [[half]] = await measure({ project: { master: 0.4 } });
  assert.ok(Math.abs(half.rms / center.rms - 0.5) < 1e-4);
});

test('master rolls off treble and keeps overloaded sums bounded', async () => {
  const [[dark]] = await measure({ frequency: 8000, project: { cutoff: 0 } });
  assert.ok(dark.peak < 0.001);
  const [[loud]] = await measure({ level: 2, strips: Array(8).fill({ volume: 1 }) });
  assert.ok(loud.peak > 0.9 && loud.peak <= 0.951);
});

test('mute automation fades a playing voice instead of cutting the waveform', async () => {
  const [[before], [ramp], [after]] = await measure({
    muteAt: 0.1, windows: [[0.03, 0.09], [0.101, 0.107], [0.17, 0.19]],
  });
  assert.ok(ramp.rms > 0.1 * before.rms && ramp.rms < 0.9 * before.rms);
  assert.ok(after.peak < 0.0001);
});

test('dotted eighth delay alternates sides and follows tempo', async () => {
  for (const bpm of [100, 160]) {
    const tap = 45 / bpm;
    const [[quiet], [firstL, firstR], [secondL, secondR]] = await measure({
      pulse: true, strips: [{ send: 1 }], project: { bpm, delay: 1 }, duration: tap * 2 + 0.04,
      windows: [[tap - 0.05, tap - 0.01], [tap - 0.001, tap + 0.03], [2 * tap - 0.001, 2 * tap + 0.03]],
    });
    assert.ok(quiet.peak < 0.0001);
    assert.ok(firstL.peak > 0.02 && firstL.peak > 2 * firstR.peak);
    assert.ok(secondR.peak > 2 * secondL.peak && secondR.peak < firstL.peak * 0.5);
  }
});

test('all seven echoes repeat sample-for-sample on fresh audio graphs', async () => {
  const result = await page.evaluate(async () => {
    const song = Object.assign(mixer.createProject(), { bpm: 240, delay: 0.9, reverb: 0 });
    song.tracks[0].send = 1;
    const rate = 44100;
    const frames = Math.round(rate * 1.6);
    async function render() {
      const ctx = new OfflineAudioContext(2, frames, rate);
      const mix = mixer.createMix(ctx, song);
      const source = ctx.createBufferSource();
      const pulse = ctx.createBuffer(1, 2000, rate);
      const samples = pulse.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = 0.3 * Math.sin(i * 0.2);
      source.buffer = pulse;
      source.connect(mix.inputs[0]);
      source.start();
      const output = await ctx.startRendering();
      mix.dispose();
      return [output.getChannelData(0), output.getChannelData(1)];
    }

    const ref = await render();
    const taps = [];
    for (let n = 1; n <= 8; n++) {
      const start = Math.round(rate * n * 45 / song.bpm);
      const side = ref[(n - 1) % 2];
      let peak = 0;
      for (let i = start; i < start + 2000; i++) peak = Math.max(peak, Math.abs(side[i]));
      taps.push(peak);
    }
    for (let run = 1; run < 5; run++) {
      const repeat = await render();
      for (let channel = 0; channel < 2; channel++) {
        const index = repeat[channel].findIndex((value, i) => value !== ref[channel][i]);
        if (index >= 0) return { mismatch: { run, channel, index } };
      }
    }
    return { taps };
  });
  assert.equal(result.mismatch, undefined, JSON.stringify(result));
  assert.ok(result.taps.slice(0, 7).every(peak => peak > 0.0001));
  assert.ok(result.taps[7] < 1e-8);
});

test('seeded room is repeatable, stereo, post-fader and decays naturally', async () => {
  const options = {
    rate: 48000, pulse: true, duration: 1.2, project: { reverb: 1 },
    strips: [{ send: 1 }], windows: [[0.012, 0.016], [0.06, 0.16], [1, 1.1]],
  };
  const [[earlyL, earlyR], [body], [tail]] = await measure(options);
  assert.ok(earlyL.peak > 0.01 && earlyL.peak > 10 * earlyR.peak);
  assert.ok(body.rms > 0.0003 && tail.rms < body.rms * 0.05);
  const [, [again]] = await measure(options);
  assert.ok(Math.abs(body.rms - again.rms) < 1e-7);
  const [, [silent]] = await measure({ ...options, strips: [{ send: 1, volume: 0 }] });
  assert.equal(silent.peak, 0);
});
