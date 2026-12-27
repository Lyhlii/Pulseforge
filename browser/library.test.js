import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { launch } from './launch.js';
import { createProject, createStep } from '../src/model.js';
import { encodeMidi } from '../src/midi.js';

let browser, bundle;
before(async () => {
  browser = await launch();
  const result = await build({
    stdin: {
      contents: `
        export {mountLibrary} from './src/library-ui.js';
        export {createProject} from './src/model.js';
        export {Library} from './src/storage.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'studio', write: false,
  });
  bundle = result.outputFiles[0].text;
});
after(async () => browser?.close());

async function fixture(t, tab, blocked = false) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  page.setDefaultTimeout(5000);
  t.after(() => page.close());
  // An isolated origin supplies localStorage without a development server.
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('http://pulseforge.test/');
  await page.addStyleTag({ path: 'src/00-theme.css' });
  await page.addStyleTag({ content: '* { box-sizing: border-box } main { width: calc(100vw - 68px) }' });
  await page.addStyleTag({ path: 'src/library-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(({ tab, blocked }) => {
    window.api = {
      project: studio.createProject(),
      library: new studio.Library(blocked ? null : localStorage),
      edit: fn => fn(api.project),
      load: project => { api.project = project; },
      confirm: (message, apply) => { if (window.confirm(message)) apply(); },
      openModal: (...args) => { window.modalArgs = args; },
      closeModal: () => modal.destroy(),
      toast() {},
    };
    window.modal = studio.mountLibrary(document.querySelector('main'), api, tab);
  }, { tab, blocked });
  return page;
}

async function confirmClick(page, button, accept = true) {
  page.once('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
  await button.click();
}

test('library saves separate versions, confirms destructive actions and escapes titles', async t => {
  const page = await fixture(t, 'saved');
  const title = '<img src=x onerror=alert(1)>';
  const name = page.getByLabel('将当前草稿另存为');
  const rows = page.getByRole('listitem');
  const submit = page.getByRole('button', { name: '另存为' });
  await name.fill(title);
  await submit.click();
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator('img').count(), 0);
  assert.equal(await rows.locator('b').textContent(), title);
  await name.fill('版本 2');
  await submit.click();
  assert.equal(await rows.count(), 2);

  const first = rows.filter({ hasText: title });
  await page.evaluate(() => { api.project.bpm = 117; });
  await confirmClick(page, first.getByRole('button', { name: /覆盖/ }), false);
  assert.match(await first.textContent(), /116 BPM/);
  await confirmClick(page, first.getByRole('button', { name: /覆盖/ }));
  assert.match(await first.textContent(), /117 BPM/);

  await confirmClick(page, first.getByRole('button', { name: /删除/ }), false);
  assert.equal(await rows.count(), 2);
  await confirmClick(page, first.getByRole('button', { name: /删除/ }));
  assert.equal(await rows.count(), 1);
  await confirmClick(page, rows.getByRole('button', { name: /打开工程.*版本 2.*116 BPM/ }));
  assert.equal(await page.evaluate(() => api.project.title), '版本 2');
  assert.equal(await page.evaluate(() => api.project.bpm), 116);
});

test('disabled storage still permits keyboard access to presets and draft protection', async t => {
  const page = await fixture(t, 'saved', true);
  assert.match(await page.getByRole('status').textContent(), /本地存储不可用/);
  await page.getByRole('button', { name: '另存为' }).click();
  assert.match(await page.getByRole('status').textContent(), /本地存储不可用/);
  await page.getByRole('tab', { name: '我的工程' }).press('ArrowLeft');
  const first = page.getByRole('button', { name: /打开预设.*Neon Drift.*Synthwave.*112 BPM.*底鼓/ });
  await confirmClick(page, first, false);
  assert.equal(await page.evaluate(() => api.project.title), createProject().title);
  await confirmClick(page, first);
  assert.equal(await page.evaluate(() => api.project.title), 'Neon Drift');
  assert.equal(await page.getByRole('tablist').count(), 0);
});

test('a concurrent save prevents deleting another tab’s new version', async t => {
  const page = await fixture(t, 'saved');
  await page.getByRole('button', { name: '另存为' }).click();
  await page.evaluate(() => {
    const [item] = api.library.list();
    api.library.save({ ...api.project, title: '更新后的版本' }, item.id);
  });
  await confirmClick(page, page.getByRole('button', { name: /删除/ }));
  assert.match(await page.getByRole('status').textContent(), /其他窗口/);
  assert.equal(await page.getByRole('listitem').locator('b').textContent(), '更新后的版本');
});

test('preset audition switches its own player and leaves the draft unchanged', async t => {
  const page = await fixture(t, 'presets');
  const listen = page.getByRole('button', { name: /试听/ });
  const first = listen.first();
  await first.click();
  await page.waitForFunction(() => Number(document.querySelector('.pf-lib-listen')
    .style.getPropertyValue('--played')) > 0);
  assert.equal(await first.getAttribute('aria-pressed'), 'true');
  await listen.nth(1).click();
  assert.equal(await first.getAttribute('aria-pressed'), 'false');
  assert.equal(await listen.nth(1).getAttribute('aria-pressed'), 'true');
  await page.getByRole('tab', { name: '我的工程' }).click();
  assert.equal(await page.locator('.pf-lib-listen[aria-pressed=true]').count(), 0);
  assert.deepEqual(await page.evaluate(() => api.project), createProject());
});

test('file import validates before replacing the draft and previews JSON and MIDI', async t => {
  const page = await fixture(t, 'import');
  const upload = (name, buffer) =>
    page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  const status = page.getByRole('status');
  const project = createProject();
  project.title = '夜色';
  project.patterns[0].lanes[0][0] = createStep(0);
  await upload('huge.json', Buffer.alloc(1024 * 1024 + 1));
  assert.match(await status.textContent(), /1 MiB/);
  await upload('corrupt.json', Buffer.from('{'));
  await page.locator('.pf-lib-status.is-error').waitFor();
  assert.match(await status.textContent(), /JSON/);
  const invalid = Buffer.from(JSON.stringify(project));
  invalid[invalid.indexOf('夜色')] = 255;
  await upload('wrong-encoding.json', invalid);
  await status.filter({ hasText: /UTF-8/ }).waitFor();
  await upload('demo.json', Buffer.from(JSON.stringify(project)));
  await page.getByText(/夜色 · 116 BPM/).waitFor();
  assert.equal(await page.evaluate(() => api.project.title), createProject().title);
  await upload('huge.mid', Buffer.alloc(4 * 1024 * 1024 + 1));
  assert.match(await status.textContent(), /4 MiB/);
  assert.equal(await page.getByRole('button', { name: '打开工程' }).count(), 0);
  project.title = '新乐谱';
  await upload('music.MIDI', Buffer.from(encodeMidi(project, 0, 'pattern')));
  await page.getByText(/新乐谱 · 116 BPM/).waitFor();
  await confirmClick(page, page.getByRole('button', { name: '打开工程' }));
  assert.equal(await page.evaluate(() => api.project.title), '新乐谱');
  assert.equal(await page.evaluate(() => api.project.patterns[0].lanes[0][0].note), 36);
});

test('a late file read cannot replace a newer drag-and-drop preview', async t => {
  const page = await fixture(t, 'import');
  await page.evaluate(async () => {
    function drop(name, delayed) {
      const file = new File([JSON.stringify({ ...api.project, title: name })], name + '.json');
      if (delayed) {
        const read = file.arrayBuffer.bind(file);
        file.arrayBuffer = () => new Promise(resolve => { window.finishRead = () => resolve(read()); });
      }
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      document.querySelector('.pf-lib-drop').dispatchEvent(new DragEvent('drop', { dataTransfer }));
    }
    drop('迟到的版本', true);
    drop('选中的版本', false);
  });
  await page.getByText(/选中的版本/).waitFor();
  await page.evaluate(() => window.finishRead());
  await page.getByRole('button', { name: '对比合并' }).click();
  assert.equal(await page.evaluate(() => modalArgs[1].title), '选中的版本');
  await confirmClick(page, page.getByRole('button', { name: '打开工程' }));
  assert.equal(await page.evaluate(() => api.project.title), '选中的版本');
});

test('compare passes only the import tab’s current valid preview, leaving the draft untouched', async t => {
  const page = await fixture(t, 'presets');
  const compare = page.getByRole('button', { name: '对比合并' });
  const input = page.locator('input[type=file]');
  const project = { ...createProject(), title: '另一段旋律', bpm: 142 };
  project.patterns[0].lanes[6][3] = createStep(6);
  for (const width of [780, 551, 320, 390]) {
    await page.setViewportSize({ width, height: 750 });
    const overflow = await page.locator('.pf-lib-top').evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `toolbar overflowed by ${overflow}px at ${width}px`);
    const other = await page.getByRole('button', { name: '新建空白' }).boundingBox();
    assert.equal((await compare.boundingBox()).y, other.y);
  }
  const openCompare = async () => {
    await compare.click();
    return page.evaluate(() => window.modalArgs);
  };
  assert.deepEqual(await openCompare(), ['compare']);
  await page.getByRole('tab', { name: '导入文件' }).click();
  await input.setInputFiles({ name: 'song.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await page.locator('.pf-lib-result button').waitFor();
  assert.match(await compare.getAttribute('title'), /另一段旋律/);
  assert.deepEqual(await openCompare(), ['compare', project]);
  await page.getByRole('tab', { name: '我的工程' }).click();
  assert.deepEqual(await openCompare(), ['compare']);
  await page.getByRole('tab', { name: '导入文件' }).click();
  await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await page.locator('.pf-lib-status.is-error').waitFor();
  assert.equal(await page.locator('.pf-lib-result button').count(), 0);
  assert.doesNotMatch(await compare.getAttribute('title'), /另一段旋律/);
  assert.deepEqual(await openCompare(), ['compare']);
  const bytes = encodeMidi(project, 0, 'pattern');
  await input.setInputFiles({ name: 'song.mid', mimeType: 'audio/midi', buffer: Buffer.from(bytes) });
  await page.locator('.pf-lib-result button').waitFor();
  const [id, midi] = await openCompare();
  assert.equal(id, 'compare');
  assert.equal(midi.title, project.title);
  assert.equal(midi.patterns[0].lanes[6][3].note, project.patterns[0].lanes[6][3].note);
  assert.deepEqual(await page.evaluate(() => api.project), createProject());
});
