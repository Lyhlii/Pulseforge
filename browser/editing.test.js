import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './launch.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => browser?.close());

async function openStudio(t, options = { viewport: { width: 1440, height: 980 } }) {
  const page = await browser.newPage(options);
  t.after(() => page.close());
  page.setDefaultTimeout(10_000);
  await page.goto(new URL('../dist/Pulseforge.html', import.meta.url).href);
  return page;
}

test('a stopped song follows its cued bar through removal, undo and redo', async t => {
  const page = await openStudio(t);
  const first = page.locator('#chain button').first();
  const active = page.locator('#patterns [aria-pressed=true]');
  const check = async letter => {
    assert.equal(await first.textContent(), letter);
    assert.equal(await active.textContent(), letter);
    assert.ok(await first.evaluate(el => el.classList.contains('current')));
  };
  await page.locator('#song').click();
  await first.click();
  await check('A');
  await page.locator('[data-open=arrange]').click();
  await page.locator('[data-op=remove]').click();
  await page.locator('[data-op=done]').click();
  await check('B');
  await page.locator('#undo').click();
  await check('A');
  await page.locator('#redo').click();
  await check('B');
  await page.locator('#loop').click();
  assert.equal(await active.textContent(), 'B');
});

test('focused knobs and volume ranges retain undo and playback shortcuts', async t => {
  const page = await openStudio(t);
  for (const control of [page.locator('.knob').first(), page.locator('#track-level')]) {
    const read = () => control.evaluate(el => el.value ?? el.getAttribute('aria-valuenow'));
    const initial = await read();
    await control.press('ArrowUp');
    assert.notEqual(await read(), initial);
    await page.keyboard.press('Control+z');
    assert.equal(await read(), initial);
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#play').getAttribute('aria-label'), '暂停');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#play').getAttribute('aria-label'), '播放');
  }
});

test('a touch tap on the grid commits typed tempo before the draft is saved', async t => {
  const page = await openStudio(t, {
    viewport: { width: 390, height: 840 }, isMobile: true, hasTouch: true,
  });
  const bpm = page.locator('#bpm');
  await bpm.tap();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('180'); // Leave the field open, without Enter or blur.
  const pad = page.locator('#matrix .pad:visible').first();
  const before = await pad.getAttribute('aria-pressed');
  await pad.tap();
  await page.waitForFunction(() => document.querySelector('#sync-label').textContent === '草稿已保存');
  await page.reload();
  assert.equal(await bpm.inputValue(), '180');
  assert.notEqual(await pad.getAttribute('aria-pressed'), before);
});
