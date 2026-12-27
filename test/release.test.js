import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { readSources, SOURCES } from '../scripts/release.mjs';
import { PRESETS } from '../src/presets.js';

const root = resolve(import.meta.dirname, '..');
const read = (dir, name) => readFileSync(join(dir, name));
const digest = data => createHash('sha256').update(data).digest('hex');
const zip = 'Pulseforge-v' + JSON.parse(read(root, 'package.json')).version + '.zip';
const files = ['Night-Radio.html', 'Pulseforge.html', zip].sort();

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'pulseforge-release-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  return cwd;
}

function run(cwd, output, TZ = 'UTC', status = 0) {
  const child = spawnSync(process.execPath, [join(root, 'scripts/release.mjs'), '-o', output], {
    cwd, env: { ...process.env, TZ }, encoding: 'utf8', timeout: 60_000,
  });
  assert.ifError(child.error);
  assert.equal(child.status, status, child.stderr);
  if (status) return child.stderr;
  assert.equal(JSON.parse(child.stdout).output, join(cwd, output));
  return join(cwd, output);
}

test('release includes the complete source manifest and two matching offline pages across time zones', t => {
  const cwd = workspace(t);
  const first = run(cwd, '发行 一', 'Pacific/Auckland');
  const other = run(cwd, 'second', 'America/New_York');
  const names = [...files, 'SHA256SUMS.txt'].sort();
  assert.deepEqual(readdirSync(first).sort(), names);
  for (const name of names) assert.equal(digest(read(first, name)), digest(read(other, name)), name);
  const expected = files.map(name => digest(read(first, name)) + '  ' + name + '\n').join('');
  assert.equal(read(first, 'SHA256SUMS.txt').toString(), expected);

  const entries = unzipSync(read(first, zip));
  const paths = [...SOURCES, 'dist/Pulseforge.html', 'dist/Night-Radio.html'].sort();
  assert.deepEqual(Object.keys(entries), paths.map(name => 'Pulseforge/' + name));
  for (const name of ['README.md', 'LICENSE', '.github/workflows/ci.yml', 'docs/studio.png', 'scripts/release.mjs']) {
    assert.ok(entries['Pulseforge/' + name]?.length, name);
  }
  for (const name of ['Night-Radio.html', 'Pulseforge.html']) {
    assert.equal(digest(entries['Pulseforge/dist/' + name]), digest(read(first, name)));
  }
  assert.match(read(first, 'Pulseforge.html').toString(), /Content-Security-Policy/);
  const html = read(first, 'Night-Radio.html').toString();
  const packet = JSON.parse(html.match(/<script type="application\/json" id="packet">([\s\S]*?)<\/script>/)[1]);
  assert.equal(packet.title, '夜航电台');
  assert.deepEqual(packet.songs.map(song => song.project.title), [
    ...['tidal-letter', 'night-train'].map(key => JSON.parse(read(root, 'examples/' + key + '.json')).title),
    ...PRESETS.map(p => p.title),
  ]);
});

test('a verified release can be rebuilt but a hand-edited artifact is never overwritten', t => {
  const cwd = workspace(t);
  const dir = run(cwd, 'release');
  const sums = read(dir, 'SHA256SUMS.txt');
  run(cwd, 'release');
  writeFileSync(join(dir, 'Pulseforge.html'), 'keep my changes');
  assert.match(run(cwd, 'release', 'UTC', 1), /校验失败/);
  assert.equal(read(dir, 'Pulseforge.html').toString(), 'keep my changes');
  assert.deepEqual(read(dir, 'SHA256SUMS.txt'), sums);
});

test('source selection preserves PNG bytes, normalizes CRLF, ignores private files and refuses links', async t => {
  const cwd = workspace(t);
  const bytes = Buffer.from([255, 13, 10, 0]);
  for (const path of [...SOURCES, '.env', '.git/config', 'src/private.css', 'examples/unreleased.json', 'dist/old.html']) {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, path.endsWith('.png') ? bytes : 'a\r\nb\r\n');
  }
  const selected = await readSources(cwd);
  assert.deepEqual(Object.keys(selected), SOURCES);
  assert.equal(selected['README.md'].toString(), 'a\nb\n');
  assert.deepEqual(selected['docs/album.png'], bytes);
  const docs = join(cwd, 'docs');
  rmSync(docs, { recursive: true });
  symlinkSync(join(cwd, 'examples'), docs, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(readSources(cwd), /链接/);
});
