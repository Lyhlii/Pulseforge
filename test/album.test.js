import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createProject } from '../src/model.js';
import { PRESETS, coverIndex } from '../src/presets.js';
import { MAX_PROJECT_BYTES } from '../src/storage.js';

const script = fileURLToPath(new URL('../scripts/album.mjs', import.meta.url));

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'pulseforge-album-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function run(cwd, args, { input, status = 0 } = {}) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, input, encoding: 'utf8', timeout: 30_000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, JSON.stringify(args) + ' ' + result.stderr);
  if (status) {
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Pulseforge · /);
    assert.doesNotMatch(result.stderr, /\n\s*at /);
  } else {
    assert.equal(result.stderr, '');
  }
  return result;
}

function readAlbum(cwd, stdout) {
  const summary = JSON.parse(stdout);
  const html = readFileSync(join(cwd, summary.output), 'utf8');
  const raw = html.match(/<script type="application\/json" id="packet">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(raw);
  assert.doesNotMatch(raw, /[<>&]/);
  const packet = JSON.parse(raw);
  assert.equal(summary.title, packet.title);
  assert.equal(summary.format, 'html');
  assert.equal(summary.songs, packet.songs.length);
  assert.equal(summary.bytes, Buffer.byteLength(html));
  assert.ok(summary.bytes <= 4 * 1024 * 1024);
  return packet;
}

test('album keeps escaped song and collection titles literal and strips extra project fields', t => {
  const cwd = workspace(t);
  const title = "夜航 </script><script> $' $& @@PULSEFORGE_DATA@@";
  const project = { ...createProject(), title: '🌒 </ScRiPt><img src=x>&$&' };
  const source = '\uFEFF' + JSON.stringify({ ...project, privateNote: 'omit this' });
  const padded = source + ' '.repeat(MAX_PROJECT_BYTES - Buffer.byteLength(source));
  writeFileSync(join(cwd, '第一 首.json'), padded);
  const { stdout } = run(cwd, ['第一 首.json', '--title', title, '--output', '夜航.html']);
  assert.equal(JSON.parse(stdout).output, '夜航.html');
  assert.deepEqual(readAlbum(cwd, stdout), { title, songs: [{ project, cover: coverIndex(project.title) }] });
});

test('album accepts presets alone and preserves their complete arrangements', t => {
  const cwd = workspace(t);
  const { stdout } = run(cwd, ['--presets', '-o', 'presets.html']);
  assert.deepEqual(readAlbum(cwd, stdout), {
    title: 'Pulseforge 作品集',
    songs: PRESETS.map((preset, cover) => ({ project: preset.create(), cover })),
  });
});

test('album preserves ordered file and stdin inputs before appended presets at the 24 song limit', t => {
  const cwd = workspace(t);
  const first = PRESETS.at(-1).create();
  const second = { ...createProject(), title: '夜车' };
  writeFileSync(join(cwd, 'intro.json'), JSON.stringify(first));
  const rest = Array(24 - PRESETS.length - 2).fill('intro.json');
  const args = ['--presets', 'intro.json', '-', ...rest, '-o', 'set.html'];
  const { stdout } = run(cwd, args, { input: JSON.stringify(second) });
  const { songs } = readAlbum(cwd, stdout);
  assert.equal(songs.length, 24);
  assert.deepEqual(songs[0], { project: first, cover: coverIndex(first.title) });
  assert.deepEqual(songs[1], { project: second, cover: coverIndex(second.title) });
  assert.deepEqual(songs.slice(-PRESETS.length).map(song => song.project.title), PRESETS.map(p => p.title));
});

test('album rejects missing or ambiguous options and includes presets in its track limit', t => {
  const cwd = workspace(t);
  assert.match(run(cwd, ['--help']).stdout, /--presets/);
  for (const args of [
    ['-o', 'out.html'], ['--presets'], ['--presets', '-o', 'out.json'],
    ['--presets', '-o', 'out.html', '--title', '🌙'.repeat(49)],
    ['--presets', '-o', 'out.html', '--title', '  '],
    ['--presets', '--presets', '-o', 'out.html'], ['-', '-', '-o', 'out.html'],
    ['--presets', ...Array(25 - PRESETS.length).fill('song.json'), '-o', 'out.html'],
  ]) {
    run(cwd, args, { status: 2 });
  }
  assert.equal(existsSync(join(cwd, 'out.html')), false);
});

test('album identifies bad input by position and creates no partial files', t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'ok.json'), JSON.stringify(createProject()));
  for (const bad of ['{', JSON.stringify({ ...createProject(), bpm: 0 }), Buffer.from([255]), Buffer.alloc(MAX_PROJECT_BYTES + 1)]) {
    const args = ['ok.json', '-', '-o', 'out.html'];
    const { stderr } = run(cwd, args, { input: bad, status: 1 });
    assert.match(stderr, /第 2 首/);
    if (bad.length > MAX_PROJECT_BYTES) assert.match(stderr, /1 MiB/);
    assert.equal(existsSync(join(cwd, 'out.html')), false);
  }
});

test('album refuses to overwrite an existing destination', t => {
  const cwd = workspace(t);
  const output = join(cwd, 'out.html');
  writeFileSync(output, 'keep');
  const { stderr } = run(cwd, ['--presets', '-o', 'out.html'], { status: 1 });
  assert.match(stderr, /已存在/);
  assert.equal(readFileSync(output, 'utf8'), 'keep');
});
