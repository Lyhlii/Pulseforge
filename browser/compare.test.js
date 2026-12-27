import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { createStep } from '../src/model.js';
import { PRESETS } from '../src/presets.js';
import { launch } from './launch.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => browser?.close());

async function openCompare(t, incoming) {
  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(12_000);
  await page.goto(new URL('../dist/Pulseforge.html', import.meta.url).href);
  await page.locator('#library').click();
  if (incoming) {
    await page.getByRole('tab', { name: '导入文件' }).click();
    await page.locator('#pf-lib-import input[type=file]').setInputFiles({
      name: 'edits.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(incoming)),
    });
    await page.getByRole('button', { name: '打开工程', exact: true }).waitFor();
  }
  await page.getByRole('button', { name: '对比合并' }).click();
  const dialog = page.locator('#dialog[data-modal=compare][open]');
  await dialog.waitFor();
  const control = key => dialog.locator(`[data-cmp="${key}"]`);
  const cell = (t, p) => dialog.locator(`.cmp-cell[data-t="${t}"][data-p="${p}"]`);
  const source = await control('source').locator('option:checked').textContent();
  assert.ok(source.includes(incoming?.title ?? PRESETS[1].title), source);
  return { page, dialog, control, cell };
}

// Inspect the whole exported project, including mix, chain and off-screen patterns.
async function snapshot(page) {
  await page.locator('[data-open=export]').click();
  await page.getByRole('radio', { name: /JSON/ }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.locator('.pf-export [type=submit]').click(),
  ]);
  await page.locator('#close').click();
  return JSON.parse(await readFile(await file.path(), 'utf8'));
}

test('A/B audition plays a preset comparison without modifying the draft or history', async t => {
  const { page, dialog, control } = await openCompare(t);
  await control('all').click();
  await control('before').click();
  await control('play').click();
  await dialog.locator('.cmp-live').waitFor();
  assert.equal(await control('play').getAttribute('aria-pressed'), 'true');
  assert.equal(await control('before').getAttribute('aria-pressed'), 'true');
  await control('after').click();
  assert.equal(await control('after').getAttribute('aria-pressed'), 'true');
  await control('play').click();
  assert.equal(await control('play').getAttribute('aria-pressed'), 'false');
  await control('play').click();
  await dialog.locator('.cmp-live').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#undo').isDisabled());
  assert.equal(await page.locator('#play').getAttribute('aria-label'), '播放');
  assert.deepEqual(await snapshot(page), PRESETS[0].create());
});

test('drums from an import preview merge across eight patterns as one undoable edit', async t => {
  const incoming = PRESETS[0].create();
  Object.assign(incoming, { title: '鼓组修订', bpm: 151, master: 0.4, chain: [7, 0] });
  incoming.tracks[0].volume = 0.25;
  for (const { lanes } of incoming.patterns) {
    lanes.forEach((lane, i) => { lane[i] = lane[i] ? null : createStep(i); });
  }
  incoming.patterns[0].lanes[0][1] = createStep(0, { ratchet: 3 });
  const { page, control, cell } = await openCompare(t, incoming);
  assert.equal(await cell(0, 0).textContent(), '2');
  await control('drums').click();
  assert.equal(await cell(3, 7).getAttribute('aria-pressed'), 'true');
  assert.equal(await cell(4, 7).getAttribute('aria-pressed'), 'false');
  assert.equal(await cell(0, 8).getAttribute('aria-pressed'), 'false');
  await control('apply').click();
  const expected = PRESETS[0].create();
  expected.patterns.forEach(({ lanes }, i) => {
    lanes.splice(0, 4, ...incoming.patterns[i].lanes.slice(0, 4));
  });
  assert.deepEqual(await snapshot(page), expected);
  await page.keyboard.press('Control+z');
  assert.ok(await page.locator('#undo').isDisabled());
  assert.deepEqual(await snapshot(page), PRESETS[0].create());
});

test('changing sources resets selection and a single cell can be excluded from a full merge', async t => {
  const { page, control, cell } = await openCompare(t);
  await control('all').click();
  await control('none').click();
  assert.ok(await control('apply').isDisabled());
  await cell(0, 0).click();
  assert.equal(await cell(0, 0).getAttribute('aria-pressed'), 'true');
  await control('source').selectOption({ index: 2 });
  assert.ok(await control('apply').isDisabled());
  assert.equal(await cell(0, 0).getAttribute('aria-pressed'), 'false');
  await control('all').click();
  await cell(0, 0).click();
  assert.equal(await cell(0, 0).getAttribute('aria-pressed'), 'false');
  await control('apply').click();
  const expected = PRESETS[2].create();
  expected.patterns[0].lanes[0] = PRESETS[0].create().patterns[0].lanes[0];
  assert.deepEqual(await snapshot(page), expected);
});
