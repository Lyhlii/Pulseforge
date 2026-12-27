import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STYLES } from '../src/generate.js';
import { encodeMidi } from '../src/midi.js';
import { createProject, createStep } from '../src/model.js';
import { PRESETS } from '../src/presets.js';
import { MAX_PROJECT_BYTES, parseProject, serializeProject } from '../src/storage.js';

const script = fileURLToPath(new URL('../scripts/pulseforge.mjs', import.meta.url));

function run(args, { input, status = 0, cwd } = {}) {
  const result = spawnSync(process.execPath, [script, ...args], { input, cwd, timeout: 15_000 });
  assert.ifError(result.error);
  const stderr = result.stderr.toString();
  assert.equal(result.status, status, JSON.stringify(args) + ' ' + stderr);
  if (status) {
    assert.equal(result.stdout.length, 0);
    assert.match(stderr, /^Pulseforge · /);
    assert.doesNotMatch(stderr, /\n\s*at /);
  }
  return { stdout: result.stdout, stderr };
}

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pulseforge-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('CLI help and catalog expose the current engine presets and styles', () => {
  assert.match(run(['--help']).stdout.toString(), /from-midi/);
  const { stdout, stderr } = run(['list', '--json']);
  const catalog = JSON.parse(stdout);
  assert.equal(stderr, '');
  assert.deepEqual(catalog.styles, STYLES);
  assert.deepEqual(catalog.presets.map(p => p.id), PRESETS.map(p => p.id));
  assert.deepEqual(JSON.parse(run(['list', 'styles', '--json']).stdout), { styles: STYLES });
});

test('CLI can recreate a preset and override only requested arrangement fields', () => {
  const preset = PRESETS[0];
  const { stdout } = run(['generate', '--preset', preset.id, '--chain', 'ad BH', '--bpm', '96']);
  assert.deepEqual(parseProject(stdout.toString()), { ...preset.create(), bpm: 96, chain: [0, 3, 1, 7] });
});

test('CLI recipe generation is reproducible with Unicode seeds and alternate keys', () => {
  const args = ['generate', '--style', 'house', '--density', '0.72', '--variation', '0.35',
    '--root', 'f#', '--scale', 'dorian', '--title', '晨曲 ①', '--swing', '18', '--seed', '明天'];
  const first = run(args).stdout;
  assert.deepEqual(first, run(args).stdout);
  const project = parseProject(first.toString());
  const next = parseProject(run([...args.slice(0, -1), '昨日']).stdout.toString());
  assert.notDeepEqual(project.patterns, next.patterns);
  assert.equal(project.root, 6);
  assert.equal(project.scale, 'dorian');
  assert.equal(project.swing, 18);
  assert.equal(project.title, '晨曲 ①');
  assert.deepEqual(project.chain, [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('CLI inspection separates grid occupancy from scheduled hits and escapes console codes', () => {
  const project = createProject();
  project.title = '\x1b[31mDemo\nSong';
  project.chain = [1, 1, 1];
  project.bpm = 120;
  const lanes = project.patterns[1].lanes;
  lanes[0][0] = createStep(0, { ratchet: 3 });
  lanes[0][4] = createStep(0, { chance: 0 });
  lanes[1][8] = createStep(1);
  project.tracks[1].mute = true;
  const input = serializeProject(project);
  const args = ['inspect', '-', '--pattern', 'B'];
  const report = JSON.parse(run([...args, '--json'], { input }).stdout);
  assert.equal(report.title, project.title);
  assert.equal(report.chain, 'BBB');
  assert.equal(report.durationSeconds, 6);
  assert.deepEqual(report.tracks[0], { id: 'kick', hits: 9, grid: '3...?...........' });
  assert.deepEqual(report.tracks[1], { id: 'snare', hits: 0, grid: '........X.......' });
  const text = run(args, { input }).stdout.toString();
  assert.doesNotMatch(text, /\x1b/);
  assert.match(text, /3\.\.\. \?\.\.\./);
});

test('CLI binary pipes match the engine and support inspection and MIDI reimport', () => {
  const project = PRESETS[0].create();
  const args = ['to-midi', '-', '--pattern', 'b', '--loops', '3'];
  const binary = run(args, { input: serializeProject(project) }).stdout;
  assert.deepEqual(binary, Buffer.from(encodeMidi(project, 1, 'pattern', { loops: 3 })));
  const report = JSON.parse(run(['inspect', '-', '--json'], { input: binary }).stdout);
  assert.equal(report.format, 'midi');
  assert.equal(report.bars, 3);
  const restored = parseProject(run(['from-midi', '-'], { input: binary }).stdout.toString());
  assert.equal(restored.title, project.title);
  assert.equal(restored.chain.length, 3);
  assert.equal(restored.bpm, project.bpm);
});

test('CLI track selection exports isolated parts even when the draft solos another track', () => {
  const project = PRESETS[0].create();
  project.tracks[0].mute = true;
  project.tracks[4].solo = true;
  const input = serializeProject(project);
  const binary = run(['to-midi', '-', '--tracks', 'kick,snare', '--pattern', 'A'], { input }).stdout;
  const report = JSON.parse(run(['inspect', '-', '--json'], { input: binary }).stdout);
  assert.deepEqual(report.tracks.map(t => t.hits), [4, 2, 0, 0, 0, 0, 0, 0]);
});

test('CLI keeps MIDI import warnings on stderr, including long song truncation', () => {
  const project = PRESETS[0].create();
  project.chain = Array(33).fill(0);
  const input = encodeMidi(project, 0, 'song', { loops: 2 });
  const { stderr, stdout } = run(['from-midi', '-'], { input });
  assert.match(stderr, /64/);
  assert.equal(parseProject(stdout.toString()).chain.length, 64);
});

test('CLI round-trips the selected score through pipes with step details intact', () => {
  const project = PRESETS[0].create();
  project.patterns[1].lanes[7][15] = createStep(7, {
    note: 73, chance: 0.123456789, length: 4, velocity: 0.7665, ratchet: 3,
  });
  const score = run(['to-score', '-', '--pattern', 'b'], { input: serializeProject(project) }).stdout;
  assert.equal(score.toString().trimEnd().split('\n').length, 8);
  const restored = run(['from-score', '-', '--root', 'f#', '--scale', 'dorian', '--bpm', '134',
    '--swing', '12', '--title', '铜铃'], { input: score }).stdout;
  const expected = createProject();
  Object.assign(expected, { root: 6, scale: 'dorian', bpm: 134, swing: 12, title: '铜铃', chain: [0] });
  expected.patterns[0] = project.patterns[1];
  assert.deepEqual(parseProject(restored.toString()), expected);
  assert.deepEqual(run(['to-score', '-'], { input: restored }).stdout, score);
});

test('CLI reads a UTF-8 score file with BOM, CRLF, comments and omitted lanes', t => {
  const cwd = workspace(t);
  const source = '\uFEFF# 节拍\r\nkick X... x... X... x...\r\n';
  writeFileSync(join(cwd, '节拍.txt'), source);
  run(['from-score', '节拍.txt', '-o', 'loop.json'], { cwd });
  const project = parseProject(readFileSync(join(cwd, 'loop.json'), 'utf8'));
  const [kick, ...others] = project.patterns[0].lanes;
  assert.deepEqual(kick.filter(Boolean).map(step => step.velocity), [1, 0.85, 1, 0.85]);
  assert.ok(others.every(lane => lane.every(step => step === null)));
  run(['to-score', 'loop.json', '-o', 'loop.txt'], { cwd });
  assert.match(readFileSync(join(cwd, 'loop.txt'), 'utf8'), /kick/);
});

test('CLI score errors identify the source line and preserve an existing output', t => {
  const cwd = workspace(t);
  const path = join(cwd, 'out.json');
  writeFileSync(path, 'keep');
  const result = run(['from-score', '-', '-f', '-o', 'out.json'], {
    cwd, status: 1, input: '# title\nkick X... ....\n',
  });
  assert.match(result.stderr, /第\s*2\s*行/);
  assert.equal(readFileSync(path, 'utf8'), 'keep');
  assert.match(run(['from-score', '-'], { status: 1, input: Buffer.from([255]) }).stderr, /UTF-8/);
});

test('CLI files work outside the repository and overwrite requires explicit consent', t => {
  const cwd = workspace(t);
  const source = '工程 #1.json';
  const args = ['to-midi', source, '-o', 'song.mid'];
  run(['generate', '--preset', PRESETS[0].id, '--output', source], { cwd });
  const initial = readFileSync(join(cwd, source));
  writeFileSync(join(cwd, 'song.mid'), 'original');
  assert.match(run(args, { cwd, status: 1 }).stderr, /--force/);
  assert.equal(readFileSync(join(cwd, 'song.mid'), 'utf8'), 'original');
  assert.equal(run([...args, '--force'], { cwd }).stdout.length, 0);
  const expected = encodeMidi(PRESETS[0].create(), 0, 'song');
  assert.deepEqual(readFileSync(join(cwd, 'song.mid')), Buffer.from(expected));
  run(['from-midi', 'song.mid', '-o', 'again.json'], { cwd });
  assert.equal(parseProject(readFileSync(join(cwd, 'again.json'), 'utf8')).bpm, PRESETS[0].create().bpm);
  assert.equal(readdirSync(cwd).length, 3);
  run(['to-midi', source, '-fo', source], { cwd, status: 1 });
  linkSync(join(cwd, source), join(cwd, 'alias'));
  run(['to-midi', source, '-f', '-o', 'alias'], { cwd, status: 1 });
  assert.deepEqual(readFileSync(join(cwd, source)), initial);
});

test('CLI rejects ambiguous recipes and unknown or repeated flags', () => {
  for (const args of [
    ['generate', '--preset', PRESETS[0].id, '--seed', '4'],
    ['generate', '--style', 'unknown'],
    ['generate', '--chain', 'ABCDEFGHZ'],
    ['generate', '--density', 'NaN'],
    ['generate', '--bpm', '119.7'],
    ['generate', '--root', 'H'],
    ['generate', '--scale', '__proto__'],
    ['generate', '--seed', '1', '--seed', '2'],
    ['to-midi', '-', '--loops', '0'],
    ['to-midi', '-', '--tracks', 'bass,missing'],
    ['inspect', '-', '--pattern', 'AA'],
    ['inspect', '-', '--bpm', '120'],
    ['list', 'songs'],
    ['from-midi'],
  ]) {
    run(args, { status: 2 });
  }
});

test('CLI refuses malformed and oversized input before writing', t => {
  const cwd = workspace(t);
  const output = 'reserved.json';
  writeFileSync(join(cwd, output), 'original');
  run(['from-midi', '-', '-f', '-o', output], { input: 'MThd', cwd, status: 1 });
  run(['inspect', '-', '--json'], { input: '{}', cwd, status: 1 });
  run(['to-midi', '-'], { input: Buffer.from([255]), cwd, status: 1 });
  writeFileSync(join(cwd, 'huge'), Buffer.alloc(MAX_PROJECT_BYTES + 1));
  assert.match(run(['to-midi', 'huge'], { cwd, status: 1 }).stderr, /1 MiB/);
  assert.equal(readFileSync(join(cwd, output), 'utf8'), 'original');
});
