import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { createProject, createStep } from '../src/model.js';
import { PRESETS } from '../src/presets.js';
import { wavInfo } from '../src/render.js';
import { parseProject, serializeProject } from '../src/storage.js';

const script = fileURLToPath(new URL('../scripts/bounce.mjs', import.meta.url));

function scratch(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'pulseforge-bounce-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function run(cwd, args, { input, status = 0 } = {}) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, input, timeout: 60_000, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr);
  if (status) {
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Pulseforge · /);
    return result.stderr;
  }
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

function checkWav(data, frames, rate) {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  assert.equal(data.readUInt32LE(4), data.length - 8);
  assert.equal(data.readUInt16LE(20), 1);
  assert.equal(data.readUInt16LE(22), 2);
  assert.equal(data.readUInt32LE(24), rate);
  assert.equal(data.readUInt16LE(34), 16);
  assert.equal(data.readUInt32LE(40), frames * 4);
  assert.equal(data.length, frames * 4 + 44);
  let peak = 0;
  for (let i = 44; i < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
  assert.ok(peak > 1000, 'expected a non-silent signal');
}

test('bounce renders a preset across multiple protocol chunks and refuses an existing output', t => {
  const cwd = scratch(t);
  const preset = PRESETS[0];
  const args = ['--preset', preset.id, '--pattern', 'b', '--loops', '3', '--rate', '48000', '-o', 'mix.wav'];
  const report = run(cwd, args);
  const data = readFileSync(join(cwd, 'mix.wav'));
  const info = wavInfo(preset.create(), 1, 'pattern', { loops: 3, sampleRate: 48000 });
  assert.equal(report.mode, 'pattern');
  assert.equal(report.pattern, 'B');
  assert.equal(report.seconds, info.seconds);
  assert.equal(report.bytes, info.bytes);
  assert.ok(info.bytes > 1024 * 1024);
  checkWav(data, info.frames, info.sampleRate);
  assert.match(run(cwd, args, { status: 1 }), /已存在/);
  assert.deepEqual(readFileSync(join(cwd, 'mix.wav')), data);
  assert.deepEqual(readdirSync(cwd), ['mix.wav']);
});

test('bounce imports a file from another directory as data and renders aligned dry song stems', t => {
  const cwd = scratch(t);
  const project = createProject();
  // An arbitrary title must never become HTML, a filename, or a ZIP path.
  project.title = '../</script><script>throw 1</script>';
  project.bpm = 120;
  project.chain = [1, 0];
  project.patterns[1].lanes[0][0] = createStep(0);
  project.patterns[0].lanes[6][15] = createStep(6);
  project.patterns[0].lanes[7][10] = createStep(7);
  project.tracks[7].mute = true;
  const source = serializeProject(project);
  writeFileSync(join(cwd, '乐段.json'), source);
  const report = run(cwd, ['乐段.json', '--stems', '--dry', '--tail', '--rate', '24000', '--output', 'parts.zip']);
  const data = readFileSync(join(cwd, 'parts.zip'));
  assert.equal(report.mode, 'song');
  assert.equal(report.format, 'zip');
  assert.equal(report.bytes, data.length);
  assert.ok(report.seconds > 4);
  const files = unzipSync(data);
  assert.deepEqual(Object.keys(files).sort(), ['01-kick.wav', '07-lead.wav', 'manifest.json', 'project.json']);
  const manifest = JSON.parse(Buffer.from(files['manifest.json']));
  assert.deepEqual(manifest.sequence, [1, 0]);
  assert.equal(manifest.dry, true);
  assert.equal(manifest.tail, true);
  assert.equal(manifest.frames, Math.round(report.seconds * 24000));
  assert.deepEqual(parseProject(Buffer.from(files['project.json']).toString()), project);
  assert.equal(readFileSync(join(cwd, '乐段.json'), 'utf8'), source);
  for (const { file } of manifest.tracks) checkWav(Buffer.from(files[file]), manifest.frames, 24000);
  assert.deepEqual(readdirSync(cwd).sort(), ['parts.zip', '乐段.json']);
});

test('bounce accepts a piped JSON project and closes the browser on render errors', t => {
  const cwd = scratch(t);
  const project = createProject();
  project.bpm = 240;
  project.chain = [0];
  const input = serializeProject(project);
  const error = run(cwd, ['-', '--stems', '-o', 'silent.zip'], { input, status: 1 });
  assert.match(error, /可听音轨/);
  assert.deepEqual(readdirSync(cwd), []);
  project.patterns[0].lanes[0][0] = createStep(0);
  run(cwd, ['-i', '-', '-o', 'piped.wav'], { input: serializeProject(project) });
  checkWav(readFileSync(join(cwd, 'piped.wav')), 44100, 44100);
});

test('bounce rejects ambiguous input, bad settings and invalid JSON without any artifacts', t => {
  const cwd = scratch(t);
  for (const args of [
    ['file.json', '--preset', PRESETS[0].id],
    ['--preset', 'missing'],
    ['-', '--loops', '9'],
    ['-', '--rate', '7999'],
    ['-', '--dry'],
    ['-', '--pattern', 'AA'],
    ['-', '--pattern', 'B', '--pattern', 'C'],
  ]) {
    run(cwd, [...args, '-o', 'out.wav'], { status: 2 });
  }
  run(cwd, ['-', '-o', 'out.wav'], { input: '{}', status: 1 });
  assert.deepEqual(readdirSync(cwd), []);
});
