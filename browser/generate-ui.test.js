import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { generatePattern } from '../src/generate.js';
import { launch } from './launch.js';

let browser, bundle;
before(async () => {
  browser = await launch();
  const result = await build({
    stdin: {
      contents: `
        export {mountGenerate} from './src/generate-ui.js';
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
  const page = await browser.newPage({ viewport: { width: 360, height: 720 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.setContent('<main style="width:292px"></main>');
  await page.addStyleTag({ path: 'src/generate-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const project = studio.createProject();
    project.patterns[1].lanes[0][15] = studio.createStep(0);
    window.edits = new studio.History(project);
    window.openGenerator = () => {
      const instance = studio.mountGenerate(document.querySelector('main'), {
        patternIndex: 1,
        get project() { return edits.project; },
        edit(fn) { edits.edit(fn); instance.update(); },
        closeModal() { instance.destroy(); },
        toast() {},
      });
    };
    openGenerator();
  });
  return page;
}

test('a custom selection applies exactly one reproducible, undoable pattern', async t => {
  const page = await fixture(t);
  const original = await page.evaluate(() => edits.project);
  await page.getByLabel('种子').fill('4242');
  await page.getByRole('button', { name: '深邃浩室' }).click();
  await page.getByRole('button', { name: '旋律' }).click();
  await page.getByLabel('生成和弦轨道').press('Space');
  await page.getByLabel('密度').press('End');
  await page.getByLabel('变奏').press('ArrowRight');
  assert.equal(await page.locator('input:checked').count(), 3);
  assert.equal(await page.evaluate(() => edits.canUndo), false);
  await page.getByRole('button', { name: '应用到 B' }).click();
  const expected = structuredClone(original);
  expected.patterns[1] = generatePattern(original, 1, {
    style: 'house', seed: 4242, tracks: [4, 6, 7], density: 1, variation: 0.01,
  });
  assert.deepEqual(await page.evaluate(() => edits.project), expected);
  assert.deepEqual(await page.evaluate(() => { edits.undo(); return edits.project; }), original);
  assert.equal(await page.evaluate(() => edits.canUndo), false);
  await page.evaluate(() => openGenerator());
  assert.equal(await page.getByLabel('种子').inputValue(), '4242');
  assert.equal(await page.locator('input:checked').count(), 3);
});

test('validation, reroll and live audition never commit an abandoned draft', async t => {
  const page = await fixture(t);
  const seed = page.getByLabel('种子');
  const apply = page.locator('[data-apply]');
  const listen = page.locator('[data-listen]');
  await seed.fill('1234567');
  assert.equal(await apply.isDisabled(), true);
  assert.equal(await listen.isDisabled(), true);
  await page.getByRole('button', { name: '换一组' }).click();
  assert.match(await seed.inputValue(), /^\d{1,6}$/);
  await page.getByRole('button', { name: '鼓组' }).click();
  for (const checkbox of (await page.getByRole('checkbox').all()).slice(0, 4)) {
    await checkbox.uncheck();
  }
  assert.equal(await apply.isDisabled(), true);
  await page.getByRole('button', { name: '全部' }).click();
  await listen.click();
  await page.locator('.gen-current').first().waitFor();
  await page.getByRole('button', { name: '换一组' }).click();
  assert.equal(await listen.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '取消' }).click();
  assert.equal(await page.locator('.gen-panel').count(), 0);
  assert.equal(await page.evaluate(() => edits.canUndo), false);
});
