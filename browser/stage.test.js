import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { launch } from './launch.js';

test('performance scenes react to audio, print a full-size cover, and stop on teardown', async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { createProject, createStep } from './src/model.js';
        import { mountStage } from './src/stage-ui.js';
        document.querySelector('dialog').showModal();
        window.reads = 0;
        const project = createProject();
        project.title = '夜/色';
        project.patterns[1].lanes[0][7] = createStep(0);
        const api = {
          playing: false, project, patternIndex: 0,
          analyser: {
            frequencyBinCount: 1024, fftSize: 2048, context: { sampleRate: 48000 },
            getByteFrequencyData(bytes) { bytes.fill(230); window.reads++; },
          },
          play() {
            this.playing = !this.playing;
            this.position = { patternIndex: 1, stepIndex: 7, barIndex: 0 };
            window.stage.update();
            window.stage.onStep(this.position);
          },
        };
        window.stage = mountStage(document.querySelector('dialog'), api);
      `,
    },
    bundle: true, write: false,
  });
  await page.setContent('<!doctype html><style>*{box-sizing:border-box}dialog{width:calc(100vw - 24px);padding:22px}</style><dialog></dialog>');
  await page.addStyleTag({ path: 'src/stage-ui.css' });
  await page.addScriptTag({ content: result.outputFiles[0].text });
  const button = name => page.getByRole('button', { name });
  assert.equal(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), true);

  const scenes = new Set();
  for (const name of ['航线', '星轨', '潮汐']) {
    await button(name).click();
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
    scenes.add(await page.locator('canvas').evaluate(el => el.toDataURL()));
  }
  assert.equal(scenes.size, 3);

  const download = page.waitForEvent('download');
  await button('保存 PNG').click();
  const file = await download;
  assert.equal(file.suggestedFilename(), '夜_色-潮汐.png');
  const bytes = await readFile(await file.path());
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
  assert.equal(bytes.readUInt32BE(16), 1920);
  assert.equal(bytes.readUInt32BE(20), 1080);

  const readsNextFrames = () => page.evaluate(async () => {
    const initial = window.reads;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return window.reads - initial;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('播放').click();
  assert.equal(await page.locator('.pf-stage-count').textContent(), 'B · 08/16');
  assert.equal(await readsNextFrames(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.reads >= 2);
  await button('暂停').click();
  assert.equal(await readsNextFrames(), 0);
  await button('播放').click();
  await page.evaluate(() => window.stage.destroy());
  assert.equal(await readsNextFrames(), 0);
  assert.deepEqual(errors, []);
});

test('stage records actual VP8/VP9 video and audio without interrupting playback', async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { createProject, createStep } from './src/model.js';
        import { mountStage } from './src/stage-ui.js';
        import { Transport } from './src/transport.js';
        const project = createProject();
        project.title = 'Night';
        project.patterns[0].lanes[4].fill(createStep(4));
        const api = {
          project, patternIndex: 0, mode: 'pattern',
          get playing() { return transport.playing; },
          get analyser() { return transport.analyser; },
          async play() {
            if (this.playing) transport.pause();
            else await transport.play();
            stage.update();
          },
        };
        const transport = window.transport = new Transport({
          getState: () => api, onError(error) { throw error; },
          onStep(p) { api.position = p; stage.onStep(p); }, onStop() {},
        });
        const stage = window.stage = mountStage(document.body, api);
      `,
    },
    bundle: true, write: false,
  });
  await page.setContent('<!doctype html><style>*{box-sizing:border-box}</style>');
  await page.evaluate(() => {
    if (!window.MediaRecorder) return;
    // Wait for actual encoded frames, not a wall-clock delay. A busy runner
    // may emit an empty first slice or a one-byte container prefix.
    window.MediaRecorder = class extends window.MediaRecorder {
      constructor(...args) {
        super(...args);
        window.chunkBytes = 0;
        this.addEventListener('dataavailable', event => { window.chunkBytes += event.data.size; });
      }
    };
  });
  await page.addStyleTag({ path: 'src/stage-ui.css' });
  await page.addScriptTag({ content: result.outputFiles[0].text });
  const button = name => page.getByRole('button', { name });
  if (await page.locator('.pf-stage-record').isHidden()) return t.skip('WebM recording unavailable');
  await button('录制 WebM').click();
  await button('结束录制').waitFor();
  await page.waitForFunction(() => window.chunkBytes >= 4096);
  const download = page.waitForEvent('download');
  await button('结束录制').click();
  const file = await download;
  assert.equal(file.suggestedFilename(), 'Night-现场.webm');
  const bytes = await readFile(await file.path());
  assert.ok(bytes.includes('V_VP8') || bytes.includes('V_VP9'));
  assert.ok(bytes.includes('A_OPUS'));
  const info = await page.evaluate(async () => {
    const url = document.querySelector('.pf-stage-status a').href;
    const video = document.createElement('video');
    video.muted = true;
    video.src = url;
    await video.play();
    const wave = await window.transport.analyser.context.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const audible = wave.getChannelData(0).some(x => Math.abs(x) > 0.02);
    return [video.videoWidth, video.videoHeight, audible, window.transport.playing];
  });
  assert.deepEqual(info, [1280, 720, true, true]);
  // Closing a recording from the modal should also flush it to a download.
  await button('录制 WebM').click();
  await button('结束录制').waitFor();
  await page.waitForFunction(() => window.chunkBytes >= 4096);
  const second = page.waitForEvent('download');
  await page.evaluate(() => window.stage.destroy());
  assert.equal((await second).suggestedFilename(), 'Night-现场.webm');
  await page.evaluate(() => window.transport.destroy());
  assert.deepEqual(errors, []);
});
