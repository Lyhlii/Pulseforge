import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './launch.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => browser?.close());

// Exercise the actual single-file distribution without a server or app hooks.
async function openStudio(t) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(12_000);
  await page.goto(new URL('../dist/Pulseforge.html', import.meta.url).href);
  assert.equal(await page.locator('#matrix .pad').count(), 128);
  return page;
}

const activePattern = page => page.locator('#patterns [aria-pressed=true]').textContent();
const isPressed = (page, selector) => page.locator(selector).getAttribute('aria-pressed');
const playLabel = page => page.locator('#play').getAttribute('aria-label');
const playhead = '#matrix .counter .now';
const notes = '#matrix .pad[aria-pressed=true]';

test('song audition remembers the displayed bass, even after switching from a different pattern', async t => {
  const page = await openStudio(t);
  const bass = page.locator('.lane[data-track="4"]');
  const first = bass.locator('.pad').first();
  await page.keyboard.press('2');
  const old = await first.textContent();
  await page.locator('#song').click();
  const current = await first.textContent();
  assert.ok(current && current !== old, 'the two patterns must have different first bass notes');
  await page.keyboard.press('g');
  const empty = bass.locator('.pad[aria-pressed=false]').first();
  const col = await empty.getAttribute('data-step');
  await empty.click();
  const drawn = bass.locator(`.pad[data-step="${col}"]`);
  assert.equal(await drawn.textContent(), current);
});

test('keyboard audition moves pad focus so Enter edits the newly selected track', async t => {
  const page = await openStudio(t);
  await page.locator('#clear').click();
  const kick = page.locator('.lane[data-track="0"] .pad[data-step="2"]');
  const bell = page.locator('.lane[data-track="7"] .pad[data-step="2"]');
  await kick.click();
  await page.keyboard.press('k');
  assert.ok(await bell.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal(await bell.getAttribute('aria-pressed'), 'true');
  assert.equal(await kick.getAttribute('aria-pressed'), 'true');
});

test('Space pauses and resumes the grid, Enter rewinds, song mode follows the chain', async t => {
  const page = await openStudio(t);
  const key = value => page.keyboard.press(value);
  assert.equal(await playLabel(page), '播放');
  await key('Space');
  await page.waitForSelector(playhead);
  assert.equal(await playLabel(page), '暂停');
  await key('Space');
  assert.equal(await playLabel(page), '播放');
  const paused = await page.locator(playhead).getAttribute('data-col');
  assert.equal(await page.locator('#matrix .pad.now').count(), 8);
  await key('Space');
  await page.waitForFunction(([selector, column]) => {
    const marker = document.querySelector(selector);
    return marker && marker.dataset.col !== column;
  }, [playhead, paused]);
  await key('3');
  assert.equal(await activePattern(page), 'C');
  assert.equal(await playLabel(page), '暂停');
  await key('Enter');
  assert.equal(await page.locator(playhead).count(), 0);
  assert.equal(await playLabel(page), '播放');

  await page.locator('#song').click();
  await page.locator('#bpm').fill('');
  for (const digit of '240') await key(digit);
  await key('Enter');
  assert.equal(await page.locator('#bpm').inputValue(), '240');
  assert.equal(await isPressed(page, '#song'), 'true');
  await key('Space');
  await page.waitForSelector('#chain button.current:not(:first-child)');
  await key('Space');
  assert.equal(await activePattern(page), await page.locator('#chain button.current').textContent());
  const shown = await activePattern(page);
  await key('r');
  assert.equal(await isPressed(page, '#loop'), 'true');
  assert.equal(await isPressed(page, '#record'), 'true');
  assert.equal(await activePattern(page), shown);
  assert.equal(await page.locator('#chain button.current').count(), 0);
  await page.locator('#stop').click();
  assert.equal(await isPressed(page, '#record'), 'false');
});

test('eight keyboard pads record into the lit columns as one undoable take', async t => {
  const page = await openStudio(t);
  const key = value => page.keyboard.press(value);
  await key('8');
  await page.locator('#clear').click();
  await key('k');
  assert.equal(await page.locator('.lane.selected').getAttribute('data-track'), '7');
  assert.equal(await page.locator(notes).count(), 0, 'audition must not write a step');
  await key('r');
  await page.waitForSelector(playhead);
  // Capture what was visible when each key was hit. Reading the column
  // before or after a Playwright call can race the real audio clock.
  await page.evaluate(selector => {
    window.hitColumns = [];
    window.addEventListener('keydown', e => {
      if (!e.repeat && 'asdfghjk'.includes(e.key)) {
        window.hitColumns.push(document.querySelector(selector).dataset.col);
      }
    }, { capture: true });
  }, playhead);
  await page.keyboard.down('a');
  await page.waitForFunction(selector =>
    document.querySelector(selector).dataset.col !== window.hitColumns[0], playhead);
  await page.keyboard.down('a'); // OS key repeat must not add another kick.
  await page.keyboard.up('a');
  for (const letter of 'sdfghjk') await key(letter);
  await key('Space');
  assert.equal(await isPressed(page, '#record'), 'false');
  assert.equal(await playLabel(page), '播放');
  assert.equal(await activePattern(page), 'H');
  const expected = await page.evaluate(() => window.hitColumns);
  const columns = () => page.locator(notes).evaluateAll(cells => cells.map(c => c.dataset.col));
  assert.equal(expected.length, 8);
  assert.deepEqual(await columns(), expected);
  await key('Control+z');
  assert.equal(await page.locator(notes).count(), 0);
  await key('Control+Shift+z');
  assert.deepEqual(await columns(), expected);
  // An immediate refresh must flush the take without re-arming recording.
  await page.reload();
  await key('8');
  assert.deepEqual(await columns(), expected);
  assert.equal(await isPressed(page, '#record'), 'false');
  assert.equal(await playLabel(page), '播放');
});

test('grid navigation wraps, Enter toggles, and dialogs guard recording shortcuts', async t => {
  const page = await openStudio(t);
  const key = value => page.keyboard.press(value);
  await page.locator('#clear').click();
  await page.locator('#matrix .pad[tabindex="0"]').focus();
  await key('ArrowUp');
  await key('ArrowLeft');
  const target = page.locator('.lane[data-track="7"] .pad[data-step="15"]');
  assert.ok(await target.evaluate(el => el === document.activeElement));
  await key('Enter');
  assert.equal(await target.getAttribute('aria-pressed'), 'true');
  await key('Shift+Enter');
  assert.equal(await page.locator('dialog[open]').getAttribute('data-modal'), 'step');
  await key('r');
  assert.equal(await isPressed(page, '#record'), 'false');
  await key('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await key('Space');
  await page.waitForSelector(playhead);
  await key('Space');
  assert.equal(await target.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator(notes).count(), 1);
});

test('Space activates the focused mixer control and remains text in the rename form', async t => {
  const page = await openStudio(t);
  const key = value => page.keyboard.press(value);
  const initial = await activePattern(page);
  await page.locator('[data-open=mixer]').click();
  await page.locator('#dialog .pfx-play').focus();
  await key('Space');
  await page.waitForSelector(playhead);
  assert.equal(await playLabel(page), '暂停');
  await key('r');
  await key('8');
  assert.equal(await isPressed(page, '#record'), 'false');
  assert.equal(await activePattern(page), initial);
  await key('Space');
  assert.equal(await playLabel(page), '播放');
  assert.equal(await page.locator('dialog[open]').getAttribute('data-modal'), 'mixer');
  await key('Escape');
  await page.locator('#rename').click();
  await page.keyboard.type('r s 2');
  assert.equal(await page.locator('dialog input').inputValue(), 'r s 2');
  assert.equal(await playLabel(page), '播放');
  assert.equal(await isPressed(page, '#record'), 'false');
  assert.equal(await activePattern(page), initial);
});
