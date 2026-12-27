import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launch } from './launch.js';

let browser, bundle;
before(async () => {
  const result = await build({
    stdin: {
      contents: `
        export {mountStep} from './src/step-ui.js';
        export {History} from './src/history.js';
        export {createProject} from './src/model.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'studio', write: false,
  });
  bundle = result.outputFiles[0].text;
  browser = await launch();
});
after(async () => browser?.close());

async function fixture(t, width = 960) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><style>*{box-sizing:border-box}main{padding:22px}</style><main></main>');
  await page.addStyleTag({ path: 'src/step-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const history = new studio.History(studio.createProject());
    window.api = {
      get project() { return history.project; },
      get canUndo() { return history.canUndo; },
      get canRedo() { return history.canRedo; },
      track: 5, step: 0, patternIndex: 0, playing: false, previews: [],
      edit(fn, group) { history.edit(fn, group); editor.update(); },
      undo() { history.undo(); editor.update(); },
      redo() { history.redo(); editor.update(); },
      select(track, step) { Object.assign(this, {track, step}); editor.update(); },
      preview(track, hit) { this.previews.push([track, hit.note]); },
      play() { this.playing = !this.playing; editor.update(); },
      closeModal() { editor.destroy(); },
    };
    window.editor = studio.mountStep(document.querySelector('main'), api);
    window.hits = () => api.project.patterns[0].lanes[api.track];
  });
  return page;
}

async function drag(page, from, to, button = 'left') {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down({ button });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.up({ button });
}

test('fast strokes interpolate pitches, preserve other parameters and undo as a unit', async t => {
  const page = await fixture(t);
  const cells = n => page.locator(`[data-index="${n}"] .pfr-cell`);
  await drag(page, cells(0).last(), cells(4).nth(8));
  const pitches = () => page.evaluate(() => hits().filter(Boolean).map(s => s.note));
  assert.deepEqual(await pitches(), [60, 61, 62, 63, 64]);
  await page.locator('[data-act=undo]').click();
  assert.deepEqual(await pitches(), []);
  await page.locator('[data-act=redo]').click();
  for (const [label, key] of [['力度','Home'], ['触发概率','Home'], ['时值','End'], ['连击','End']]) {
    await page.getByRole('slider', { name: label }).press(key);
  }
  await cells(4).first().click();
  assert.deepEqual(await page.evaluate(() => hits()[4]), {
    note: 72, velocity: 0.01, length: 16, chance: 0, ratchet: 4,
  });
  assert.match(await page.locator('.pfr-sounding').textContent(), /C5 · D#5 · G5/);
  await drag(page, cells(4).first(), cells(1).first(), 'right');
  assert.deepEqual(await pitches(), [60]);
  await page.locator('[data-act=undo]').click();
  assert.deepEqual(await pitches(), [60, 61, 62, 63, 72]);
});

test('keyboard entry navigates octaves, selects steps and edits the selected track only', async t => {
  const page = await fixture(t);
  assert.equal(await page.getByRole('button', { name: '选择第 01 步' }).count(), 1);
  await page.locator('[data-index="0"] .pfr-cell').first().click();
  for (const key of ['ArrowUp', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
  assert.equal(await page.evaluate(() => hits()[1]?.note), 73);
  await page.keyboard.press('Delete');
  assert.equal(await page.evaluate(() => hits()[1]), null);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => hits()[1]?.note), 73);
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await page.evaluate(() => hits()[1]), null);
  await page.locator('[data-act=prev]').click();
  await page.locator('[data-act=solo]').click();
  await page.locator('[data-act=preview]').click();
  assert.deepEqual(await page.evaluate(() => [api.previews.at(-1), api.project.tracks[4].solo]), [[4, 36], true]);
  await page.locator('[data-act=next]').click();
  assert.equal(await page.evaluate(() => hits()[0].note), 72);
  await page.evaluate(() => api.edit(p => { p.tracks[5].tune = -2; }));
  await page.locator('[data-index="0"] .pfr-step').click();
  assert.match(await page.locator('.pfr-sounding').textContent(), /A#4 · C#5 · F5/);
});

test('touch pages keep eight steps visible and velocity creates a drum trigger', async t => {
  const page = await fixture(t, 360);
  await page.locator('.pfr-track').selectOption('0');
  assert.equal(await page.getByRole('slider').count(), 3);
  assert.equal(await page.locator('.pfr-col:visible').count(), 8);
  await page.getByText('09–16').tap();
  await page.locator('[data-index="15"] .pfr-velocity').tap();
  assert.deepEqual(await page.evaluate(() => [api.step, hits()[15]?.velocity]), [15, 0.5]);
  await page.locator('[data-act=delete]').tap();
  assert.equal(await page.evaluate(() => hits()[15]), null);
  await page.locator('[data-act=done]').tap();
  assert.equal(await page.locator('.pfr').count(), 0);
});
