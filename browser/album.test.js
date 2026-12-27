import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './launch.js';

const root = fileURLToPath(new URL('../', import.meta.url));

test('offline compilation seeks, advances once, keeps listening volume and saves the original song', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'pulseforge-listen-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const album = join(temp, 'album.html');
  const title = 'Radio </script> $& <b>夜</b>';
  const song = 'examples/night-train.json';
  await promisify(execFile)(process.execPath, [
    'scripts/album.mjs', '--title', title, 'examples/tidal-letter.json', song, '-o', album,
  ], { cwd: root });

  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  page.setDefaultTimeout(15000);
  await page.goto(pathToFileURL(album).href);
  assert.equal(await page.locator('#album').textContent(), title);
  assert.equal(await page.locator('#album b').count(), 0);
  assert.equal(await page.locator('#playlist button').count(), 2);
  assert.equal(await page.locator('h1').textContent(), '潮汐来信');
  await page.locator('#seek').press('End');
  assert.equal(await page.locator('#bar').textContent(), '24 / 24');
  assert.equal(await page.locator('#play').getAttribute('aria-label'), '播放');
  await page.locator('#master').press('Home');
  await page.locator('#play').click();
  await page.locator('#playlist button:last-child[aria-current=true]').waitFor();
  assert.equal(await page.locator('#master').inputValue(), '0');
  assert.equal(await page.locator('#play').getAttribute('aria-label'), '暂停');
  assert.equal(await page.locator('h1').textContent(), '末班车');
  await page.locator('#seek').press('End');
  await page.waitForSelector('#play[aria-label="播放"]');
  assert.equal(await page.locator('#bar').textContent(), '1 / 8');
  await page.locator('#tracks button').first().click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#remix').click()]);
  assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')),
    JSON.parse(await readFile(join(root, song), 'utf8')));

  await page.setViewportSize({ width: 320, height: 760 });
  await page.locator('#prev').click();
  assert.equal(await page.locator('h1').textContent(), '潮汐来信');
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 320);
  assert.deepEqual(errors, []);
});

test('studio song seek and text editing agree on the active bar and support undo', async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(12000);
  await page.goto(new URL('../dist/Pulseforge.html', import.meta.url).href);
  await page.locator('#song').click();
  await page.locator('#chain button').nth(3).click();
  assert.equal(await page.locator('#chain .current').textContent(), 'D');
  assert.equal(await page.locator('#play').getAttribute('aria-label'), '播放');
  await page.keyboard.press('Space');
  await page.waitForSelector('#matrix .counter .now:not([data-col="0"])');
  await page.keyboard.press('Space');
  await page.keyboard.press('t');
  const field = page.locator('.pf-score textarea');
  const before = await field.inputValue();
  await field.fill('kick X... | .... | x... | ...x');
  await page.locator('.pf-score [data-apply]').click();
  assert.equal(await page.locator('#patterns [aria-pressed=true]').textContent(), 'D');
  assert.equal(await page.locator('#matrix .pad[aria-pressed=true]').count(), 3);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('t');
  assert.equal(await field.inputValue(), before);
});
