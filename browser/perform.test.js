import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launch } from './launch.js';

let browser, bundle;
before(async () => {
  const result = await build({
    stdin: {
      contents: `
        export {mountPerform} from './src/perform-ui.js';
        export {History} from './src/history.js';
        export {createProject} from './src/model.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'iife', globalName: 'studio', write: false,
  });
  bundle = result.outputFiles[0].text;
  browser = await launch();
});
after(async () => browser?.close());

async function fixture(t, width = 900) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><main style="padding:27px"></main>');
  await page.addStyleTag({ path: 'src/00-theme.css' });
  await page.addStyleTag({ path: 'src/perform-ui.css' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const port = new EventTarget();
    const access = new EventTarget();
    access.inputs = new Map([['keys', port]]);
    window.device = {
      requests: 0, releases: 0,
      emit(...data) {
        port.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(data) }));
      },
    };
    port.close = () => { device.releases++; };
    Object.defineProperty(window, 'isSecureContext', { value: true });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      async value() {
        device.requests++;
        if (device.delay) await new Promise(resolve => { device.allow = resolve; });
        return access;
      },
    });
    const history = new studio.History(studio.createProject());
    // History that predates the dialog is deliberately outside its undo scope.
    history.edit(p => { p.bpm = 95; });
    window.api = {
      get project() { return history.project; },
      get canUndo() { return history.canUndo; },
      get canRedo() { return history.canRedo; },
      track: 5, step: 0, patternIndex: 2, playing: false, previews: [], position: null,
      edit(fn, group) { history.edit(fn, group); ui.update(); },
      undo() { history.undo(); ui.update(); },
      redo() { history.redo(); ui.update(); },
      select(track, step) { Object.assign(this, {track, step}); ui.update(); },
      preview(track, hit) { this.previews.push([track, hit.note, hit.velocity, hit.length]); },
      play() { this.playing = !this.playing; ui.update(); },
      advance(stepIndex) { this.position = {stepIndex}; ui.onStep(this.position); },
      stop() { this.playing = false; this.position = null; ui.update(); },
      closeModal() { ui.destroy(); },
    };
    window.before = api.project;
    window.lane = track => api.project.patterns[2].lanes[track];
    window.ui = studio.mountPerform(document.querySelector('main'), api);
  });
  return page;
}

test('touch, mouse glissando and physical keyboard preview without editing or requesting MIDI', async t => {
  const page = await fixture(t, 320);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.equal(await page.locator('.pfi').evaluate(e => e.scrollWidth === e.clientWidth), true);
  assert.equal(await page.getByRole('button', { name: 'S C#4', exact: true }).count(), 1);
  assert.equal(await page.locator('.pfi-key.pfi-tonic').count(), 3);
  assert.equal(await page.locator('.pfi-key.pfi-scale').count(), 15);
  await page.locator('[data-voice="4"]').tap();
  await page.keyboard.press(']');
  await page.getByRole('slider').press('Home');
  await page.getByRole('combobox').selectOption('4');
  await page.keyboard.down('z');
  await page.keyboard.down('z');
  await page.keyboard.up('z');
  await page.keyboard.press('i');
  await page.locator('[data-pad="0"]').tap();
  const key = await page.locator('[data-note="0"]').boundingBox();
  await page.mouse.move(key.x + key.width / 2, key.y + key.height - 15);
  await page.mouse.down();
  await page.mouse.move(key.x + key.width * 1.5, key.y + key.height - 15);
  await page.mouse.up();
  await page.locator('[data-action=done]').tap();
  await page.keyboard.press('q');
  assert.deepEqual(await page.evaluate(() => [api.previews, api.project === before, device.requests]), [
    [[4, 48, .01, 4], [4, 72, .01, 4], [0, 36, .01, 1], [4, 48, .01, 4], [4, 50, .01, 4]],
    true, 0,
  ]);
});

test('recording follows the playhead across loops and a single undo restores the entire take', async t => {
  const page = await fixture(t);
  const action = name => page.locator('[data-action=' + name + ']');
  assert.equal(await action('undo').isDisabled(), true);
  await action('record').click();
  await page.evaluate(() => api.advance(15));
  await page.keyboard.press('w');
  await page.keyboard.press('q');
  await page.keyboard.press('9');
  await page.getByRole('checkbox').check();
  await page.keyboard.press('z');
  assert.match(await page.locator('.pfi-live').textContent(), /已有音符/);
  await page.evaluate(() => api.advance(0));
  await page.keyboard.press('s');
  assert.deepEqual(await page.evaluate(() => [lane(5)[15].note, lane(1)[15].note, lane(5)[0].note]), [72, 38, 61]);
  assert.equal(await page.locator('.pfi-meter > div:first-child.pfi-head').count(), 1);
  await action('stop').click();
  await page.keyboard.press('x');
  assert.equal(await page.evaluate(() => lane(5)[0].note), 61);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => api.project === before), true);
  assert.equal(await action('undo').isDisabled(), true);
  await action('redo').click();
  assert.equal(await page.evaluate(() => lane(5)[15].note), 72);
  await action('record').click();
  await page.keyboard.press('-');
  await action('undo').click();
  assert.equal(await action('record').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await page.evaluate(() => [lane(3)[0], lane(5)[0].note]), [null, 61]);
});

test('MIDI connects on demand, routes channel ten to drums and releases its port on exit', async t => {
  const page = await fixture(t);
  await page.getByRole('button', { name: '连接 MIDI' }).click();
  await page.getByText('已连接 1 个 MIDI 输入').waitFor();
  await page.evaluate(() => device.emit(0x90, 60, 127));
  assert.equal(await page.evaluate(() => api.project === before), true);
  await page.locator('[data-action=record]').click();
  await page.evaluate(() => {
    device.emit(0x99, 46, 60);
    device.emit(0x94, 72, 1);
    device.emit(0x94, 80, 0);
    device.emit(0x94, 109, 127);
  });
  assert.deepEqual(await page.evaluate(() => [lane(2)[0].velocity, lane(5)[0].note, lane(5)[0].velocity]), [
    60 / 127, 72, .01,
  ]);
  await page.locator('[data-action=done]').click();
  assert.deepEqual(await page.evaluate(() => {
    device.emit(0x99, 38, 80);
    return [device.requests, device.releases, api.previews.length, lane(1)[0]];
  }), [1, 1, 3, null]);
});

test('a late MIDI permission grant is released when the dialog already closed', async t => {
  const page = await fixture(t);
  await page.evaluate(() => { device.delay = true; });
  await page.locator('[data-action=midi]').click();
  await page.locator('[data-action=done]').click();
  await page.evaluate(() => device.allow());
  await page.waitForFunction(() => device.releases === 1);
});
