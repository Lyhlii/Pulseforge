import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { unzipSync, strFromU8 } from 'fflate';
import { launch } from './launch.js';
import { parseProject } from '../src/storage.js';
import { buildPlayer } from '../scripts/player.mjs';

let browser, bundle;
before(async () => {
  const result = await build({
    define: { __PF_PLAYER__: JSON.stringify(await buildPlayer()) },
    stdin: {
      contents: `
        export {mountExport} from './src/export-ui.js';
        export {createProject, createStep} from './src/model.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'studio', write: false,
  });
  bundle = result.outputFiles[0].text;
  browser = await launch();
});
after(async () => browser?.close());

async function fixture(t) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  t.after(() => page.close());
  page.setDefaultTimeout(10_000);
  await page.setContent('<main></main>');
  await page.addStyleTag({ path: 'src/export-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const project = studio.createProject();
    project.title = 'Test';
    project.bpm = 120;
    project.chain = Array(64).fill(0);
    project.patterns[0].lanes[0][0] = studio.createStep(0);
    project.patterns[0].lanes[1][12] = studio.createStep(1);
    const modal = studio.mountExport(document.querySelector('main'), {
      project, patternIndex: 0, mode: 'pattern', closeModal: () => modal.destroy(),
    });
  });
  return page;
}

async function download(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[type=submit]').click(),
  ]);
  return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
}

test('download uses selected scope, loop count, sample rate and tail setting', async t => {
  const page = await fixture(t);
  const first = await download(page);
  assert.equal(first.name, 'Test - A.wav');
  assert.equal(first.data.length, 44 + 2 * 44100 * 4);
  await page.getByLabel('导出范围').selectOption('song');
  await page.getByLabel('循环次数').selectOption('8');
  assert(await page.locator('[type=submit]').isDisabled());
  assert.match(await page.getByRole('alert').textContent(), /长度/);
  await page.getByLabel('导出范围').selectOption('0');
  await page.getByLabel('循环次数').selectOption('2');
  await page.getByLabel('采样率').selectOption('48000');
  await page.getByLabel('保留效果尾音').check();
  const second = await download(page);
  assert.equal(second.data.readUInt32LE(24), 48000);
  assert(second.data.length > 44 + 4 * 48000 * 4);
});

test('switching format replaces the file and keeps a safe custom name', async t => {
  const page = await fixture(t);
  await page.getByRole('radio', { name: /MIDI/ }).click();
  await page.getByLabel(/文件名/).fill('test?take\u202e1.mid');
  const midi = await download(page);
  assert.equal(midi.name, 'test_take_1.mid');
  assert.equal(midi.data.toString('ascii', 0, 4), 'MThd');
  await page.getByRole('radio', { name: /JSON/ }).click();
  const json = await download(page);
  assert.equal(json.name, 'test_take_1.json');
  assert.equal(parseProject(json.data.toString('utf8')).chain.length, 64);
});

test('ZIP export rejects empty ranges, includes the project and aligns its WAV files', async t => {
  const page = await fixture(t);
  await page.getByRole('radio', { name: /ZIP/ }).click();
  await page.getByLabel('导出范围').selectOption('1');
  assert(await page.locator('[type=submit]').isDisabled());
  await page.getByLabel('导出范围').selectOption('0');
  const dry = page.getByLabel('干声分轨');
  assert(await dry.isChecked());
  const { name, data } = await download(page);
  assert.equal(name, 'Test - A.zip');
  const files = unzipSync(data);
  assert.equal(parseProject(strFromU8(files['project.json'])).title, 'Test');
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  assert.equal(manifest.dry, true);
  assert.equal(manifest.tracks.length, 2);
  for (const { file } of manifest.tracks) {
    assert.equal(files[file].length, 44 + 2 * 44100 * 4);
    assert.equal(strFromU8(files[file].slice(0, 4)), 'RIFF');
  }
  await dry.uncheck();
  await page.getByLabel('保留效果尾音').check();
  const wet = unzipSync((await download(page)).data);
  assert.equal(JSON.parse(strFromU8(wet['manifest.json'])).dry, false);
  const lengths = manifest.tracks.map(({ file }) => wet[file].length);
  assert(lengths[0] > files[manifest.tracks[0].file].length);
  assert.equal(lengths[0], lengths[1]);
});

test('share page embeds the full project but loops the selected scope only', async t => {
  const page = await fixture(t);
  const downloadPlayer = async () => {
    const { name, data } = await download(page);
    const packet = await page.evaluate(html => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return JSON.parse(doc.querySelector('#packet').textContent);
    }, data.toString('utf8'));
    return { name, packet };
  };
  await page.getByLabel('循环次数').selectOption('8');
  await page.getByRole('radio', { name: /HTML/ }).click();
  assert(await page.getByLabel('循环次数').isHidden());
  assert(await page.getByLabel('采样率').isHidden());
  assert(await page.getByText(/整个工程会嵌入网页/).isVisible());
  assert.match(await page.locator('.pfe-summary').textContent(), /1 小节 · 00:02.00/);
  const single = await downloadPlayer();
  assert.equal(single.name, 'Test - A.html');
  assert.equal(single.packet.mode, 'pattern');
  assert.equal(single.packet.patternIndex, 0);
  assert.equal(single.packet.project.chain.length, 64);
  await page.getByLabel('播放范围').selectOption('song');
  assert.match(await page.locator('.pfe-summary').textContent(), /64 小节 · 02:08.00/);
  const full = await downloadPlayer();
  assert.equal(full.name, 'Test.html');
  assert.equal(full.packet.mode, 'song');
  assert.deepEqual(full.packet.project, single.packet.project);
});

test('closing the modal during a bounce never creates a stale download', async t => {
  const page = await fixture(t);
  await page.getByLabel('导出范围').selectOption('song');
  await page.evaluate(() => {
    window.objectURLs = 0;
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => { objectURLs++; return create.call(URL, blob); };
    document.querySelector('[type=submit]').click();
    document.querySelector('.pfe-close').click();
  });
  await page.waitForFunction(() => document.querySelector('progress').hidden);
  assert.equal(await page.evaluate(() => window.objectURLs), 0);
});
