import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './launch.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => browser?.close());

async function openGrid(t, width, touch = true) {
  const page = await browser.newPage({
    viewport: { width, height: 780 }, isMobile: touch, hasTouch: touch,
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(8000);
  await page.goto(new URL('../dist/Pulseforge.html', import.meta.url).href);
  const clear = page.locator('#clear');
  if (touch) await clear.tap();
  else await clear.click();
  return page;
}

const notes = '#matrix .pad[aria-pressed=true]';
const kick = '#matrix [data-track="0"] .pad';

for (const [width, size] of [[320, 4], [390, 4], [480, 8], [750, 8], [751, 16], [1024, 16]]) {
  test(`${width}px touch grid shows ${size} steps, taps once and follows keyboard focus`, async t => {
    const page = await openGrid(t, width);
    const pages = page.locator('#beat-pages button:visible');
    assert.equal(await pages.count(), size === 16 ? 0 : 16 / size);
    for (let i = 0; i < 16 / size; i++) {
      if (size < 16) {
        await pages.nth(i).tap();
        assert.equal(await pages.nth(i).getAttribute('aria-pressed'), 'true');
      }
      const visible = await page.locator(kick + ':visible').evaluateAll(cells => cells.map(c => +c.dataset.step));
      assert.deepEqual(visible, Array.from({ length: size }, (_, j) => i * size + j));
      assert.equal(await page.locator('#matrix .pad:visible').count(), 8 * size);
    }
    assert.ok(await page.evaluate(() => [document.documentElement, document.querySelector('.matrix-scroll')]
      .every(el => el.scrollWidth <= el.clientWidth)));

    const cell = page.locator(kick + ':visible').first();
    assert.equal(await page.locator(notes).count(), 0);
    await cell.tap();
    assert.equal(await cell.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator(notes).count(), 1);
    await page.locator('#undo').tap();
    assert.equal(await page.locator(notes).count(), 0);

    await cell.focus();
    const focused = page.locator(kick + ':focus:visible[tabindex="0"]');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await focused.getAttribute('data-step'), String((31 - size) % 16));
    await page.keyboard.press('ArrowRight');
    assert.equal(await focused.getAttribute('data-step'), String(16 - size));
    assert.equal(await page.locator(notes).count(), 0);
  });
}

test('a vertical swipe starting on a pad scrolls the phone without painting', async t => {
  const page = await openGrid(t, 390);
  const { x, y, width, height } = await page.locator('#matrix .pad:visible').nth(12).boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const swipe = (type, dy) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + width / 2, y: y + height / 2 - dy }],
  });
  const start = await page.evaluate(() => scrollY);
  await swipe('touchStart', 0);
  for (const dy of [10, 30, 65, 110, 150]) await swipe('touchMove', dy);
  await swipe('touchEnd');
  await page.waitForFunction(y0 => scrollY > y0 + 40, start);
  assert.equal(await page.locator(notes).count(), 0);
});

test('a single fast mouse move fills every crossed pad as one undoable edit', async t => {
  const page = await openGrid(t, 1280, false);
  const cells = page.locator(kick);
  await cells.first().hover();
  await page.mouse.down();
  const { x, y, width, height } = await cells.last().boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 1 });
  await page.mouse.up();
  assert.equal(await page.locator(kick + '[aria-pressed=true]').count(), 16);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator(notes).count(), 0);
});
