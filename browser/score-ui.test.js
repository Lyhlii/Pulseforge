import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { formatScore, parseScore, EXAMPLE_SCORE } from '../src/score.js';
import { launch } from './launch.js';

let browser, bundle;
before(async () => {
  browser = await launch();
  const result = await build({
    stdin: {
      contents: `
        export {mountScore} from './src/score-ui.js';
        export {History} from './src/history.js';
        export {createProject, createStep} from './src/model.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'studio', write: false,
  });
  bundle = result.outputFiles[0].text;
});
after(async () => browser?.close());

async function fixture(t) {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.setContent('<dialog id="dialog" style="--width:900px"><div id="modal-body"></div></dialog>');
  for (const file of ['00-theme', 'score-ui', 'zz-layout']) {
    await page.addStyleTag({ path: `src/${file}.css` });
  }
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const project = studio.createProject();
    project.patterns[0].lanes[0][0] = studio.createStep(0);
    project.patterns[2].lanes[5][4] = studio.createStep(5, { note: 55 });
    window.edits = new studio.History(project);
    document.querySelector('#dialog').showModal();
    const instance = studio.mountScore(document.querySelector('#modal-body'), {
      patternIndex: 2,
      get project() { return edits.project; },
      edit(fn) { edits.edit(fn); instance.update(); },
      closeModal() { instance.destroy(); },
      toast(message) { window.message = message; },
    });
  });
  return page;
}

test('score copy, native paste and one undoable full-pattern replacement on a narrow screen', async t => {
  const page = await fixture(t);
  const field = page.getByLabel('片段乐谱');
  const original = await page.evaluate(() => edits.project);
  const initial = formatScore(original.patterns[2]);
  assert.equal(await field.inputValue(), initial);
  assert.ok(await page.locator('#dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText(text) { window.copied = text; } },
    });
  });
  await page.locator('[data-copy]').click();
  assert.equal(await page.evaluate(() => copied), initial);
  await page.locator('[data-paste]').click();
  assert.ok(await field.evaluate(el => el === document.activeElement &&
    el.selectionStart === 0 && el.selectionEnd === el.value.length));
  const text = '# <img src=bad>\nkick X... x... X... x...\nhat x... .... ..xx ....';
  await page.keyboard.insertText(text);
  assert.equal(await field.inputValue(), text);
  assert.equal(await page.locator('img').count(), 0);
  assert.match(await page.getByRole('status').innerText(), /6 \/ 16.*7 个音符格/);
  assert.equal(await page.evaluate(() => edits.canUndo), false);
  await page.getByRole('button', { name: '应用到 C' }).click();
  const expected = structuredClone(original);
  expected.patterns[2] = parseScore(text);
  assert.deepEqual(await page.evaluate(() => edits.project), expected);
  assert.deepEqual(await page.evaluate(() => { edits.undo(); return edits.project; }), original);
  assert.equal(await page.evaluate(() => edits.canUndo), false);
});

test('audition stops on invalid edits, pinpoints errors and discards cancelled text', async t => {
  const page = await fixture(t);
  const field = page.getByLabel('片段乐谱');
  const listen = page.locator('[data-listen]');
  const apply = page.locator('[data-apply]');
  const initial = await field.inputValue();
  await page.getByRole('button', { name: '示例' }).click();
  assert.equal(await field.inputValue(), EXAMPLE_SCORE);
  await listen.click();
  await page.locator('.score-current').waitFor();
  await field.fill('# 注释\n'.repeat(30) + 'kick X..');
  assert.match(await page.getByRole('status').innerText(), /^第 31 行/);
  assert.equal(await listen.getAttribute('aria-pressed'), 'false');
  assert.ok(await listen.isDisabled());
  assert.ok(await apply.isDisabled());
  await page.getByRole('button', { name: '定位错误' }).click();
  assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'kick X..');
  assert.equal(await page.locator('mark').innerText(), '31');
  await field.fill('kick .... .... .... ....');
  assert.ok(await listen.isDisabled());
  assert.ok(await apply.isEnabled());
  await page.getByRole('button', { name: '还原当前' }).click();
  assert.equal(await field.inputValue(), initial);
  await listen.click();
  await page.locator('.score-current').waitFor();
  await page.getByRole('button', { name: '取消' }).click();
  assert.equal(await page.locator('.pf-score').count(), 0);
  assert.equal(await page.evaluate(() => edits.canUndo), false);
});
