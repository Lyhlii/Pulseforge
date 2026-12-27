import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch } from './launch.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => browser?.close());

async function openStudio(t, mobile = false) {
  const page = await browser.newPage({
    viewport: { width: mobile ? 320 : 1440, height: 860 },
    isMobile: mobile, hasTouch: mobile, offline: true,
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(12_000);
  await page.goto(new URL('../dist/Pulseforge.html', import.meta.url).href);
  return page;
}

// Use the public export path so hidden patterns, the mix and the arrangement
// all take part in the comparison.
async function project(page) {
  await page.locator('[data-open=export]').click();
  await page.getByRole('radio', { name: /JSON/ }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.pf-export [type=submit]').click(),
  ]);
  const json = JSON.parse(await readFile(await file.path(), 'utf8'));
  await page.keyboard.press('Escape');
  return json;
}

const entry = page => page.locator('[data-open=lesson]:visible').first();
const part = (page, index) => page.locator(`.ls-step[data-part="${index}"]`);
const missing = '.ls-pad.suggested[aria-pressed=false]';

test('phone practice keeps tapped notes across chapters and discards them on close', async t => {
  const page = await openStudio(t, true);
  const original = await project(page);
  await entry(page).tap();
  assert.ok(await page.locator('#dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  const notes = page.locator('.ls-pad[aria-pressed=true]');
  assert.deepEqual(await notes.evaluateAll(pads => pads.map(p => [+p.dataset.track, +p.dataset.step])),
    [[0, 0], [0, 4], [0, 8], [0, 12]]);
  const snare = page.locator('.ls-pad[data-track="1"][data-step="4"]');
  assert.equal(await page.locator(missing).count(), 6);
  await snare.tap();
  assert.equal(await page.locator(missing).count(), 5);
  await part(page, 1).tap();
  await part(page, 0).tap();
  assert.equal(await snare.getAttribute('aria-pressed'), 'true');
  await page.locator('[data-ls=listen]').tap();
  await page.locator('.ls-pad.ls-now').first().waitFor();
  await page.locator('[data-ls=demo]').tap();
  assert.equal(await page.locator('[data-ls=listen]').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('[data-ls=demo]').getAttribute('aria-pressed'), 'true');
  await page.locator('.ls-pad.ls-now').first().waitFor();
  await page.locator('#close').tap();
  assert.ok(await page.locator('#undo').isDisabled());
  assert.deepEqual(await project(page), original);
});

test('all four lessons produce the example after confirmation and undo as a single edit', async t => {
  const page = await openStudio(t);
  await page.locator('#clear').click();
  const draft = await project(page);
  await entry(page).click();
  for (let i = 0; i < 4; i++) {
    await part(page, i).click();
    await page.locator('[data-ls=fill]').click();
    assert.equal(await page.locator(missing).count(), 0);
  }
  await page.locator('[data-ls=song]').click();
  await page.locator('.ls-bars .ls-now').first().waitFor();
  const apply = page.locator('[data-ls=apply]');
  const prompts = [];
  page.on('dialog', dialog => {
    prompts.push(dialog.type());
    return prompts.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  await apply.click();
  assert.deepEqual(prompts, ['confirm']);
  assert.ok(await apply.isVisible());
  await apply.click();
  assert.deepEqual(prompts, ['confirm', 'confirm']);
  assert.equal(await page.locator('#song').getAttribute('aria-pressed'), 'true');
  const example = new URL('../examples/night-train.json', import.meta.url);
  assert.deepEqual(await project(page), JSON.parse(await readFile(example, 'utf8')));
  await page.locator('#undo').click();
  assert.deepEqual(await project(page), draft);
  assert.ok(await page.locator('#undo').isEnabled(), 'the earlier clear must remain in history');
});

test('a custom groove carries drums and bass forward without changing the ending', async t => {
  const page = await openStudio(t);
  await entry(page).click();
  const kick = page.locator('.ls-pad[data-track="0"][data-step="1"]');
  await kick.click();
  await page.locator('[data-ls=next]').click();
  await page.locator('.ls-pad[data-track="4"][data-step="6"]').click();
  await part(page, 3).click();
  assert.equal(await kick.getAttribute('aria-pressed'), 'false');
  await page.locator('[data-ls=fill]').click();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-ls=apply]').click();
  const { patterns } = await project(page);
  const hits = (track, step) => patterns.slice(0, 4).map(p => !!p.lanes[track][step]);
  assert.deepEqual(hits(0, 1), [true, true, true, false]);
  assert.deepEqual(hits(4, 6), [false, true, true, false]);
  assert.deepEqual(hits(7, 0), [false, false, false, true]);
});
