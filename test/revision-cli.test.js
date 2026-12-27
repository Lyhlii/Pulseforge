import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createProject, createStep } from '../src/model.js';
import { compareProjects, mergeProjects } from '../src/revisions.js';
import { MAX_PROJECT_BYTES, serializeProject } from '../src/storage.js';

const script = resolve(import.meta.dirname, '../scripts/revisions.mjs');
const merge = ['merge', 'base.json', 'ours.json', 'theirs.json', '-o', '合并 版.json'];

function run(cwd, args, status = 0, input) {
  const child = spawnSync(process.execPath, [script, ...args], { cwd, input, encoding: 'utf8', timeout: 15_000 });
  assert.ifError(child.error);
  assert.equal(child.status, status, JSON.stringify(args) + ' ' + child.stderr);
  if (!status) assert.equal(child.stderr, '');
  if (status === 1 || status === 2) {
    assert.equal(child.stdout, '');
    assert.match(child.stderr, /^Pulseforge · /);
    assert.doesNotMatch(child.stderr, /\n\s*at /);
  }
  return child;
}

function workspace(t, base, ours, theirs) {
  const cwd = mkdtempSync(join(tmpdir(), 'pulseforge-revisions-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  for (const [name, project] of Object.entries({ base, ours, theirs })) {
    if (project) writeFileSync(join(cwd, name + '.json'), serializeProject(project));
  }
  return cwd;
}

test('diff displays musical coordinates, all step properties and clean terminal text', t => {
  const base = createProject();
  base.patterns[2].lanes[4][8] = createStep(4);
  const next = structuredClone(base);
  next.title = '\x1b[31m夜曲\n\u202e';
  next.tracks[0].mute = true;
  next.patterns[2].lanes[4][8] = createStep(4, { note: 39, velocity: 0.6, chance: 0.25, length: 3, ratchet: 2 });
  next.chain = [7, 7, 2];
  const cwd = workspace(t, base, next);
  const args = ['diff', 'base.json', 'ours.json'];
  const { stdout } = run(cwd, args);
  assert.match(stdout, /共 4 处改动/);
  assert.match(stdout, /第 1 轨 底鼓 · 静音\s+关 → 开/);
  assert.match(stdout, /片段 C · 第 5 轨 贝斯 · 第 9 步\s+C2.*连击 1.*→ D#2.*力度 0.6.*时值 3 步.*概率 0.25.*连击 2/);
  assert.match(stdout, /编曲\s+A B C D → H H C/);
  assert.doesNotMatch(stdout, /[\x1b\u202e]/);
  const report = run(cwd, [...args, '--json']).stdout;
  assert.doesNotMatch(report, /[\x1b\u202e]/);
  assert.deepEqual(JSON.parse(report), compareProjects(base, next));
  assert.match(run(cwd, ['diff', 'base.json', 'base.json']).stdout, /0 处改动/);
});

test('merge saves only the shared project format and reports independent and identical edits once', t => {
  const base = createProject();
  const ours = createProject();
  const theirs = createProject();
  ours.bpm = theirs.bpm = 128;
  ours.tracks[3].volume = 0.65;
  theirs.tracks[3].pan = -0.5;
  const cwd = workspace(t, base, ours, theirs);
  const output = join(cwd, merge.at(-1));
  const expected = mergeProjects(base, ours, theirs).project;
  assert.match(run(cwd, merge).stdout, /已合并到 .*合并 版.json.*3 处改动/);
  assert.equal(readFileSync(output, 'utf8'), serializeProject(expected));
  const args = [...merge.slice(0, -1), 'again.json', '--json'];
  assert.deepEqual(JSON.parse(run(cwd, args).stdout), {
    output: 'again.json', changes: compareProjects(base, expected), conflicts: [],
  });
  writeFileSync(output, 'keep');
  assert.match(run(cwd, merge, 1).stderr, /已存在/);
  assert.equal(readFileSync(output, 'utf8'), 'keep');
  run(cwd, [...merge.slice(0, -1), 'base.json'], 1);
  assert.equal(readFileSync(join(cwd, 'base.json'), 'utf8'), serializeProject(base));
});

test('conflicts report all three targets, return code 3 and write no partial merge', t => {
  const base = createProject();
  base.patterns[7].lanes[7][15] = createStep(7);
  const ours = structuredClone(base);
  const theirs = structuredClone(base);
  ours.patterns[7].lanes[7][15] = null;
  theirs.patterns[7].lanes[7][15].ratchet = 4;
  ours.bpm = 109;
  ours.chain = [0];
  theirs.chain = [1];
  const cwd = workspace(t, base, ours, theirs);
  const { stdout, stderr } = run(cwd, merge, 3);
  assert.equal(stdout, '');
  assert.match(stderr, /2 处冲突/);
  assert.match(stderr, /片段 H · 第 8 轨 铃音 · 第 16 步\s+\/patterns\/7\/lanes\/7\/15/);
  assert.match(stderr, /共同版本\s+C5.*连击 1.*\n\s+我方\s+空步\n\s+对方\s+C5.*连击 4/);
  const json = run(cwd, [...merge, '--json'], 3);
  assert.equal(json.stderr, '');
  assert.deepEqual(JSON.parse(json.stdout), {
    output: null, changes: [], conflicts: mergeProjects(base, ours, theirs).conflicts,
  });
  assert.deepEqual(readdirSync(cwd).sort(), ['base.json', 'ours.json', 'theirs.json']);
});

test('stdin accepts an exact 1 MiB UTF-8 project with BOM and rejects bad bytes, invalid projects and overflow', t => {
  const base = createProject();
  const cwd = workspace(t, base, base);
  const input = '\uFEFF' + serializeProject(base);
  const padded = input + ' '.repeat(MAX_PROJECT_BYTES - Buffer.byteLength(input));
  assert.deepEqual(JSON.parse(run(cwd, ['diff', 'base.json', '-', '--json'], 0, padded).stdout), []);
  const args = [...merge];
  args[3] = '-';
  assert.match(run(cwd, args, 1, Buffer.from([255])).stderr, /UTF-8/);
  assert.match(run(cwd, args, 1, padded + ' ').stderr, /1 MiB/);
  run(cwd, args, 1, '{}');
  run(cwd, args, 1, '{');
  assert.equal(existsSync(join(cwd, merge.at(-1))), false);
});

test('help names the commands and invalid requests stop before reading files', t => {
  const cwd = workspace(t);
  assert.match(run(cwd, ['--help']).stdout, /diff[\s\S]+merge/);
  for (const args of [
    ['unknown'], ['diff', 'one'], ['diff', '-', '-'], ['diff', 'a', 'b', '-o', 'c'],
    ['merge', 'a', 'b', 'c'], [...merge, '--output', 'other'], [...merge, '--force'],
  ]) run(cwd, args, 2);
  assert.deepEqual(readdirSync(cwd), []);
});
