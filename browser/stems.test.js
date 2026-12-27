import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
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
        export { renderStems, stemsInfo } from './src/stems.js';
        export { renderWav } from './src/render.js';
        export { unzipSync } from 'fflate';
        export { parseProject } from './src/storage.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'stems', write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
});
after(async () => browser?.close());

test('stem archives are reproducible, frame-aligned and preserve the original project', { timeout: 30000 }, async () => {
  const result = await page.evaluate(async () => {
    const p = stems.createProject();
    Object.assign(p, { title: '节拍 / 🪩', bpm: 240, chain: [0, 1], cutoff: 0.1, delay: 0.7 });
    p.patterns[0].lanes[0][0] = stems.createStep(0);
    p.patterns[1].lanes[6][15] = stems.createStep(6);
    p.patterns[0].lanes[3][0] = stems.createStep(3);
    p.tracks[3].mute = true;
    const options = { dry: true, tail: true, sampleRate: 24000 };
    const progress = [];
    const info = stems.stemsInfo(p, 0, 'song', options);
    const blob = await stems.renderStems(p, 0, 'song', { ...options, onProgress: value => progress.push(value) });
    const first = new Uint8Array(await blob.arrayBuffer());
    const second = new Uint8Array(await (await stems.renderStems(p, 0, 'song', options)).arrayBuffer());
    const files = stems.unzipSync(first);
    const text = new TextDecoder();
    const manifest = JSON.parse(text.decode(files['manifest.json']));
    const original = stems.parseProject(text.decode(files['project.json']));
    const wavs = manifest.tracks.map(({ file }) => {
      const data = files[file];
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      let firstFrame = -1;
      let lastFrame = -1;
      for (let i = 44; i < data.length; i += 4) {
        if (view.getInt16(i, true) || view.getInt16(i + 2, true)) {
          if (firstFrame < 0) firstFrame = (i - 44) / 4;
          lastFrame = (i - 44) / 4;
        }
      }
      return {
        file, firstFrame, lastFrame, bytes: data.length, frames: view.getUint32(40, true) / 4,
        riffSize: view.getUint32(4, true), rate: view.getUint32(24, true), channels: view.getUint16(22, true),
      };
    });
    return {
      info, manifest, wavs, progress, size: blob.size, type: blob.type,
      same: first.length === second.length && first.every((v, i) => v === second[i]),
      pristine: JSON.stringify(original) === JSON.stringify(p),
    };
  });
  assert.equal(result.type, 'application/zip');
  assert.equal(result.size, result.info.bytes);
  assert.equal(result.info.trackCount, 2);
  assert.equal(result.manifest.title, '节拍 / 🪩');
  assert.equal(result.manifest.dry, true);
  assert.deepEqual(result.manifest.sequence, [0, 1]);
  assert.equal(result.same, true);
  assert.equal(result.pristine, true);
  assert.equal(result.progress[0], 0);
  assert.equal(result.progress.at(-1), 1);
  assert.deepEqual(result.progress, result.progress.toSorted((a, b) => a - b));
  for (const wav of result.wavs) {
    assert.equal(wav.channels, 2);
    assert.equal(wav.rate, 24000);
    assert.equal(wav.frames, result.manifest.frames);
    assert.equal(wav.bytes, wav.frames * 4 + 44);
    assert.equal(wav.riffSize, wav.bytes - 8);
  }
  const [kick, lead] = result.wavs;
  assert.equal(kick.file, '01-kick.wav');
  assert.equal(lead.file, '07-lead.wav');
  assert.ok(kick.firstFrame >= 0 && kick.firstFrame < 128 && kick.lastFrame < 24000);
  assert.ok(lead.firstFrame >= 46500 && lead.firstFrame < 46628 && lead.lastFrame > 48000);
});

test('cancelled export releases the lock and wet stems match the isolated mix', { timeout: 30000 }, async () => {
  const result = await page.evaluate(async () => {
    const p = stems.createProject();
    p.bpm = 240;
    p.patterns[0].lanes[2][0] = stems.createStep(2);
    p.patterns[0].lanes[1][8] = stems.createStep(1);
    p.tracks[2].send = 0.85;
    p.tracks[1].volume = 1e-10; // Below the PCM quantization threshold.
    const controller = new AbortController();
    const cancelled = await stems.renderStems(p, 0, 'pattern', {
      signal: controller.signal, onProgress(v) { if (v > 0) controller.abort(); },
    }).then(() => null, err => err.name);
    const blob = await stems.renderStems(p, 0, 'pattern');
    const files = stems.unzipSync(new Uint8Array(await blob.arrayBuffer()));
    p.tracks[1].mute = true;
    const mix = new Uint8Array(await (await stems.renderWav(p, 0, 'pattern')).arrayBuffer());
    const hat = files['03-hat.wav'];
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
    const ref = new DataView(mix.buffer);
    const data = new DataView(hat.buffer, hat.byteOffset, hat.byteLength);
    let delta = 0;
    for (let i = 44; i < mix.length; i += 2) {
      const error = Math.abs(ref.getInt16(i, true) - data.getInt16(i, true));
      delta = Math.max(delta, error);
    }
    return {
      cancelled, dry: manifest.dry, count: manifest.tracks.length, files: Object.keys(files),
      sameLength: mix.length === hat.length, delta,
    };
  });
  assert.equal(result.cancelled, 'AbortError');
  assert.equal(result.dry, false);
  assert.equal(result.count, 1);
  assert.deepEqual(result.files, ['03-hat.wav', 'project.json', 'manifest.json']);
  assert.equal(result.sameLength, true);
  // Browser graph summation order can move a sample by one PCM unit.
  assert.ok(result.delta <= 1, JSON.stringify(result));
});
