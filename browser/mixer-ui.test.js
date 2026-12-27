import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launch } from './launch.js';

let browser, bundle;
before(async () => {
  browser = await launch();
  const result = await build({
    stdin: {
      contents: `
        export {mountMixer} from './src/mixer-ui.js';
        export {History} from './src/history.js';
        export {createProject} from './src/model.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'studio', write: false,
  });
  bundle = result.outputFiles[0].text;
});
after(async () => browser?.close());

async function fixture(t, width = 900) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><style>*{box-sizing:border-box}main{padding:22px}</style><main></main>');
  await page.addStyleTag({ path: 'src/mixer-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const project = studio.createProject();
    project.tracks[0].volume = 0.63;
    const history = new studio.History(project);
    window.api = {
      get project() { return history.project; },
      get canUndo() { return history.canUndo; },
      get canRedo() { return history.canRedo; },
      edit(fn, group) { history.edit(fn, group); desk.update(); },
      undo() { history.undo(); desk.update(); },
      redo() { history.redo(); desk.update(); },
      playing: false,
      play() { this.playing = !this.playing; desk.update(); },
      analyser: null,
    };
    window.desk = studio.mountMixer(document.querySelector('main'), api);
  });
  return page;
}

test('drag, keyboard nudge and double-click reset each take one history entry', async t => {
  const page = await fixture(t);
  const volume = page.getByRole('slider', { name: '底鼓 电平' });
  const undo = page.getByRole('button', { name: '撤销' });
  const { x, y, width, height } = await volume.boundingBox();
  await page.mouse.move(x + width / 2, y + 3);
  await page.mouse.down();
  assert.equal(await volume.inputValue(), '1');
  await page.mouse.move(x + width / 2, y + height - 3, { steps: 10 });
  await page.mouse.up();
  assert.equal(await volume.inputValue(), '0');
  await undo.click();
  assert.equal(await volume.inputValue(), '0.63');
  assert.equal(await undo.isDisabled(), true);
  await volume.press('ArrowUp');
  assert.equal(await volume.inputValue(), '0.64');
  await volume.dblclick({ position: { x: width / 2, y: 3 } });
  assert.equal(await volume.inputValue(), '0.8');
  await undo.click();
  assert.equal(await volume.inputValue(), '0.64');
  await volume.press('Delete');
  assert.equal(await volume.inputValue(), '0.8');
});

test('mute overrides solo, clear is undoable, and mobile overflow stays in the track bank', async t => {
  const page = await fixture(t, 360);
  assert.equal(await page.getByRole('slider').count(), 28);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  const quiet = page.locator('.pfx-quiet');
  const solo = page.getByRole('button', { name: '铃音 独奏' });
  await solo.click();
  assert.equal(await quiet.count(), 7);
  assert.equal(await solo.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '铃音 静音' }).click();
  assert.equal(await quiet.count(), 8);
  await page.getByRole('button', { name: '清除静音与独奏' }).click();
  assert.equal(await quiet.count(), 0);
  await page.getByRole('button', { name: '撤销' }).click();
  assert.equal(await quiet.count(), 8);
  await page.getByRole('button', { name: '重做' }).click();
  assert.equal(await quiet.count(), 0);
  await page.getByRole('slider', { name: '铃音 声像' }).press('Home');
  await page.getByRole('slider', { name: '铃音 发送' }).press('End');
  await page.getByRole('slider', { name: '低通截止' }).press('Home');
  assert.deepEqual(await page.evaluate(() => {
    const bell = api.project.tracks[7];
    return [bell.pan, bell.send, api.project.cutoff];
  }), [-1, 1, 0]);
});

test('peak readout uses live analyser samples and stops reading after unmount', async t => {
  const page = await fixture(t);
  await page.getByRole('button', { name: '播放' }).click();
  await page.getByRole('button', { name: '暂停' }).waitFor();
  await page.evaluate(() => {
    window.reads = 0;
    api.analyser = {
      fftSize: 64,
      getFloatTimeDomainData(samples) { samples[20] = -0.5; reads++; },
    };
  });
  await page.getByText('-6.0 dBFS', { exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => {
    desk.destroy();
    const count = reads;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return reads === count && !document.querySelector('.pfx-desk');
  }), true);
});
