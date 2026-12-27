import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launch } from './launch.js';

test('real audio clock follows edits, preview, pause, resume, seeking and natural completion', async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  const result = await build({
    stdin: {
      contents: `
        import { Transport } from './src/transport.js';
        import { createProject, createStep } from './src/model.js';
        const project = createProject();
        project.bpm = 216;
        project.chain = [0, 1];
        for (const pattern of project.patterns.slice(0, 2)) {
          pattern.lanes[0].fill(createStep(0));
          pattern.lanes[4].fill(createStep(4, { ratchet: 2 }));
          pattern.lanes[5][0] = createStep(5, { length: 8 });
        }
        const state = { project, patternIndex: 0, mode: 'song' };
        const log = { steps: [], errors: [], peak: 0, stops: 0, endings: [] };
        const player = new Transport({
          getState: () => state,
          onStep(pos) {
            log.steps.push(pos);
            if (!player.analyser) return;
            const samples = new Float32Array(player.analyser.fftSize);
            player.analyser.getFloatTimeDomainData(samples);
            log.peak = Math.max(log.peak, ...samples);
          },
          onStop: () => { log.steps = []; log.stops++; },
          onEnd: () => log.endings.push({ stops: log.stops, playing: player.playing }),
          onError: error => log.errors.push(error.message),
        });
        document.querySelector('button').onclick = () => player.play();
        export { player, state, project, log, createStep };
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'audioTest', write: false,
  });
  await page.setContent('<button>Play</button>');
  await page.addScriptTag({ content: result.outputFiles[0].text });
  await page.getByRole('button').click();
  await page.waitForFunction(() => audioTest.log.peak > 0.001);
  await page.evaluate(() => {
    const { player, project } = audioTest;
    project.bpm = 240;
    project.swing = 54;
    project.tracks[0].tone = 0.15;
    player.sync();
  });
  await page.waitForFunction(() => audioTest.log.steps.some(s => s.patternIndex === 1));
  const paused = await page.evaluate(async () => {
    const { player, createStep, log } = audioTest;
    player.pause();
    const disconnected = player.analyser === null;
    await player.preview(6, createStep(6));
    return { disconnected, preview: !!player.analyser, playing: player.playing, count: log.steps.length };
  });
  assert.ok(paused.disconnected && paused.preview && !paused.playing);
  await page.getByRole('button').click();
  await page.waitForFunction(n => audioTest.log.steps.length > n, paused.count);
  const jumped = await page.evaluate(async () => {
    const { player, log } = audioTest;
    const previous = player.analyser;
    log.peak = 0;
    await player.seek(5);
    return {
      playing: player.playing, replaced: previous !== player.analyser,
      cursor: log.steps.at(-1), count: log.steps.length,
    };
  });
  assert.ok(jumped.playing && jumped.replaced);
  assert.deepEqual(jumped.cursor, { stepIndex: 5, barIndex: 0, chainIndex: 0, patternIndex: 0 });
  await page.waitForFunction(n => audioTest.log.peak > 0.001 && audioTest.log.steps.length > n, jumped.count);
  const cued = await page.evaluate(async () => {
    const { player, state, log } = audioTest;
    player.pause();
    state.endBar = state.project.chain.length;
    await player.seek(30);
    return { playing: player.playing, disconnected: player.analyser === null, cursor: log.steps.at(-1) };
  });
  assert.ok(!cued.playing && cued.disconnected);
  assert.deepEqual(cued.cursor, { stepIndex: 14, barIndex: 1, chainIndex: 1, patternIndex: 1 });
  await page.getByRole('button').click();
  await page.waitForFunction(() => audioTest.log.endings.length);
  assert.deepEqual(await page.evaluate(() => audioTest.log.endings), [{ stops: 1, playing: false }]);
  const errors = await page.evaluate(() => {
    audioTest.player.stop();
    audioTest.player.destroy();
    return audioTest.log.errors;
  });
  assert.deepEqual([...failures, ...errors], []);
});
