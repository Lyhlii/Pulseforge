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
        export {mountArrange} from './src/arrange-ui.js';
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

async function fixture(t, width = 1024) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.setContent('<style>*{box-sizing:border-box}button{display:inline-flex}main{padding:22px}</style><main></main>');
  await page.addStyleTag({ path: 'src/arrange-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const edits = new studio.History({ ...studio.createProject(), bpm: 120 });
    const api = window.api = {
      get project() { return edits.project; },
      get canUndo() { return edits.canUndo; },
      get canRedo() { return edits.canRedo; },
      edit(fn) { edits.edit(fn); modal.update(); },
      undo() { edits.undo(); modal.update(); },
      redo() { edits.redo(); modal.update(); },
      mode: 'pattern', playing: false, position: null,
      setMode(mode) { this.mode = mode; this.stop(); },
      setPattern(i) { this.patternIndex = i; this.setMode('pattern'); },
      play() { this.playing = !this.playing; modal.update(); },
      stop() { this.playing = false; this.position = null; modal.update(); },
      closeModal() { modal.destroy(); },
    };
    const modal = window.modal = studio.mountArrange(document.querySelector('main'), api);
  });
  return {
    page,
    chain: () => page.evaluate(() => api.project.chain),
    bar: i => page.locator(`[data-bar="${i}"]`),
    action: op => page.locator(`[data-op="${op}"]`),
  };
}

test('append, reorder by drag or keys, duplicate, delete and undo bar edits', async t => {
  const { page, bar, action, chain } = await fixture(t);
  assert.equal(await bar(0).getAttribute('aria-label'), '01A · 第 1 小节，片段 A');
  await page.locator('[data-add="7"]').click();
  assert.deepEqual(await chain(), [0, 1, 2, 3, 7]);
  await bar(4).dragTo(bar(1));
  assert.deepEqual(await chain(), [0, 7, 1, 2, 3]);
  assert.equal(await bar(1).getAttribute('aria-label'), '02H · 第 2 小节，片段 H');
  await bar(1).press('Alt+ArrowLeft');
  assert.deepEqual(await chain(), [7, 0, 1, 2, 3]);
  await action('right').click();
  await action('copy').click();
  assert.deepEqual(await chain(), [0, 7, 7, 1, 2, 3]);
  await bar(2).press('Delete');
  assert.deepEqual(await chain(), [0, 7, 1, 2, 3]);
  await action('undo').click();
  assert.deepEqual(await chain(), [0, 7, 7, 1, 2, 3]);
  await action('redo').click();
  assert.deepEqual(await chain(), [0, 7, 1, 2, 3]);
});

test('minimum and maximum length guards and focus retention on a narrow screen', async t => {
  const { page, bar, action, chain } = await fixture(t, 360);
  await page.evaluate(() => api.edit(d => { d.chain = [5]; }));
  assert.equal(await action('remove').isDisabled(), true);
  await bar(0).press('Backspace');
  assert.deepEqual(await chain(), [5]);
  await page.evaluate(() => api.edit(d => { d.chain = Array(64).fill(0); }));
  assert.equal(await action('copy').isDisabled(), true);
  assert.equal(await page.locator('[data-add]:disabled').count(), 8);
  await bar(0).press('End');
  await page.keyboard.press('Delete');
  assert.equal((await chain()).length, 63);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.bar), '62');
  assert.equal(await page.locator('[data-add]:disabled').count(), 0);
  assert.ok(await page.locator('.arr-bank button').evaluateAll(cards =>
    cards.every(card => card.scrollWidth <= card.clientWidth)));
});

test('duration, song playback, active bar, stop and opening a pattern', async t => {
  const { page, bar, action } = await fixture(t);
  assert.equal(await page.locator('.arr-time').textContent(), '00:08.0');
  await action('play').click();
  assert.equal(await page.evaluate(() => api.mode), 'song');
  await page.evaluate(() => {
    api.position = { chainIndex: 2, stepIndex: 7 };
    modal.onStep(api.position);
  });
  assert.equal(await bar(2).getAttribute('aria-current'), 'step');
  await action('play').click();
  assert.equal(await page.evaluate(() => api.playing), false);
  await action('stop').click();
  assert.equal(await page.locator('[aria-current]').count(), 0);
  await bar(3).click();
  await action('edit').click();
  assert.equal(await page.evaluate(() => api.patternIndex), 3);
  assert.equal(await page.locator('.arranger').count(), 0);
});
