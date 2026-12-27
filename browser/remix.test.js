import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './launch.js';

test('an imported example survives a full offline editor → song player → JSON round trip', async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const requests = [], errors = [];
  async function offlinePage(url) {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(12_000);
    page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(url.href);
    return page;
  }
  async function download(page, selector) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
    return file;
  }

  const example = new URL('../examples/tidal-letter.json', import.meta.url);
  const original = JSON.parse(await readFile(example, 'utf8'));
  const editor = await offlinePage(new URL('../dist/Pulseforge.html', import.meta.url));
  await editor.locator('#library').click();
  await editor.getByRole('tab', { name: '导入文件' }).click();
  await editor.locator('#pf-lib-import input[type=file]').setInputFiles(fileURLToPath(example));
  editor.once('dialog', dialog => dialog.accept());
  await editor.getByRole('button', { name: '打开工程', exact: true }).click();
  assert.equal(await editor.locator('#project-name').textContent(), original.title);
  await editor.locator('#song').click();
  await editor.locator('[data-open=export]').click();
  await editor.getByRole('radio', { name: /HTML/ }).click();
  assert.equal(await editor.getByLabel('播放范围').inputValue(), 'song');
  const html = await download(editor, '.pf-export [type=submit]');
  const saved = join(tmpdir(), 'pulseforge-' + randomUUID() + '.html');
  await html.saveAs(saved);
  t.after(() => unlink(saved));
  await editor.close();

  // Open the file in a fresh offline browser context with no editor storage.
  const player = await offlinePage(pathToFileURL(saved));
  const seek = player.locator('#seek');
  const max = original.chain.length * 16 - 1;
  assert.equal(await seek.getAttribute('max'), String(max));
  await player.locator('#play').click();
  await player.waitForFunction(() => Number(document.querySelector('#seek').value) > 0);
  await player.locator('#play').click();

  const { x, y, width, height } = await seek.boundingBox();
  const mid = y + height / 2;
  await player.mouse.move(x + 8, mid);
  await player.mouse.down();
  await player.mouse.move(x + width * 0.6, mid, { steps: 8 });
  await player.mouse.up();
  const target = Number(await seek.inputValue());
  assert.ok(Math.abs(target / max - 0.6) < 0.04);
  assert.equal(await player.locator('#bar').textContent(), `${1 + Math.floor(target / 16)} / ${original.chain.length}`);
  await player.locator('#play').click();
  await player.waitForFunction(step => Number(document.querySelector('#seek').value) > step, target);
  await player.locator('#play').click();
  assert.equal(await player.locator('#error').textContent(), '');

  const json = await download(player, '#remix');
  assert.deepEqual(JSON.parse(await readFile(await json.path(), 'utf8')), original);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});
