import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './launch.js';
import { build } from 'esbuild';

let browser;
let page;
before(async () => {
  browser = await launch();
  page = await browser.newPage();
  const result = await build({
    stdin: {
      contents: "export {createProject, TRACKS} from './src/model.js'; export {trigger} from './src/synth.js';",
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'synth', write: false,
  });
  await page.addScriptTag({ content: result.outputFiles[0].text });
});
after(async () => browser?.close());

// Keep PCM inside the browser. Check both channels independently so that
// a broken stereo bank or an abrupt stop on one side can't hide in the sum.
function measure(track, options = {}) {
  return page.evaluate(async ({
    track, rate = 44100, settings = {}, event = {}, cancelAt = null, fade = 0,
    probeFrequency = null,
  }) => {
    const project = synth.createProject();
    Object.assign(project.tracks[track], settings);
    const hit = { track, note: synth.TRACKS[track].base, velocity: 1, length: 0.4, seed: 1, ...event };
    const start = 0.05;
    const ctx = new OfflineAudioContext(2, Math.ceil(rate * (hit.length + 2.2)), rate);
    const cancel = synth.trigger(ctx, ctx.destination, project, hit, start);
    const paused = cancelAt !== null ? ctx.suspend(cancelAt) : null;
    const rendering = ctx.startRendering();
    if (paused) {
      await paused;
      cancel(fade);
      cancel(); // Repeated cancellations must not override a pending fade.
      await ctx.resume();
    }
    const out = await rendering;
    const left = out.getChannelData(0);
    const right = out.getChannelData(1);
    let stereo = 0;
    for (let i = 0; i < left.length; i++) stereo = Math.max(stereo, Math.abs(left[i] - right[i]));
    const report = [left, right].map(data => {
      let peak = 0, rms = 0, spill = 0, phaseX = 0, phaseY = 0, last = 0;
      for (let i = 0; i < data.length; i++) {
        const t = i / rate;
        const sample = Math.abs(data[i]);
        peak = Math.max(peak, sample);
        if (sample > 1e-6) last = t;
        if (t >= start && t < start + 0.3) rms += sample ** 2;
        if (t < start - 1 / rate || t > start + hit.length + 2) spill = Math.max(spill, sample);
        if (probeFrequency && t > start + 0.04 && t < start + 0.36) {
          const angle = 2 * Math.PI * probeFrequency * t;
          phaseX += data[i] * Math.cos(angle);
          phaseY += data[i] * Math.sin(angle);
        }
      }
      return { peak, rms: Math.sqrt(rms / (0.3 * rate)), spill, last, energy: Math.hypot(phaseX, phaseY) };
    });
    return { stereo, report };
  }, { track, ...options });
}

test('all eight voices play on time, stay in range and self-release', async t => {
  for (let track = 0; track < 8; track++) {
    const { stereo, report } = await measure(track);
    t.diagnostic(`Track ${track + 1} L/R peaks ${report.map(c => c.peak.toFixed(3)).join('/')}, RMS ${report[0].rms.toFixed(3)}`);
    assert.equal(stereo > 1e-5, track >= 5);
    for (const { peak, rms, spill } of report) {
      assert.ok(peak >= 0.09 && peak < 0.95);
      assert.ok(rms > 0.005);
      assert.equal(spill, 0);
    }
  }
});

test('48 kHz, shortest ratchets and extreme knobs remain finite and bounded', async () => {
  for (let track = 0; track < 8; track++) {
    for (const high of [false, true]) {
      const settings = { tone: +high, decay: +high, tune: high ? 12 : -12 };
      const event = { note: high ? 108 : 12, length: 0.0046875, velocity: 0.5 };
      const { report } = await measure(track, { rate: 48000, settings, event });
      for (const { peak, spill } of report) {
        assert.ok(peak > 0 && peak < 0.8, `track ${track}, high ${high}, peak ${peak}`);
        assert.equal(spill, 0);
      }
    }
  }
});

test('tuning the bass one octave raises the fundamental exactly once', async () => {
  const options = { event: { note: 45 }, settings: { tune: 12 } };
  const atRoot = await measure(4, { ...options, probeFrequency: 110 });
  const atOctave = await measure(4, { ...options, probeFrequency: 220 });
  assert.ok(atOctave.report[0].energy > 15 * atRoot.report[0].energy);
});

test('a transport edit can cancel a pending hit or fade a sounding chord', async () => {
  const pending = await measure(0, { cancelAt: 0.02, fade: 0.1 });
  assert.equal(pending.report[0].peak, 0);
  const sounding = await measure(5, { cancelAt: 0.15, fade: 0.03 });
  for (const { last } of sounding.report) assert.ok(last > 0.175 && last < 0.185);
});
