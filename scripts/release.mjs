#!/usr/bin/env node
// Build from a source snapshot, including an unpacked release with no Git metadata.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { zipSync } from 'fflate';

const ROOT = resolve(import.meta.dirname, '..');
const SUMS = 'SHA256SUMS.txt';
const APP = 'Pulseforge.html';
const RADIO = 'Night-Radio.html';

// Keep the list explicit. Neither a Git checkout nor an extension match establishes
// that a local file (particularly a song, screenshot or stylesheet) is public.
const paths = (dir, ...names) => names.join(' ').trim().split(/\s+/).map(name => dir + name);
export const SOURCES = [
  ...paths('session/', 'build.mjs sample.mjs editor.html editor.css editor.js engine.js format.js listener.html README.md test.mjs'),
  ...paths('', '.gitattributes .gitignore CONTRIBUTING.md LICENSE package-lock.json package.json README.en.md README.md SECURITY.md THIRD_PARTY.md'),
  ...paths('.github/', 'ISSUE_TEMPLATE/bug.yml ISSUE_TEMPLATE/feature.yml pull_request_template.md workflows/ci.yml'),
  ...paths('licenses/', 'fflate.txt fonts-OFL-1.1.txt lucide.txt'),
  ...paths('examples/', 'night-train.json tidal-letter.json'),
  ...paths('scripts/', 'album.mjs bounce.mjs build.mjs dev.mjs player.mjs pulseforge.mjs release.mjs revisions.mjs'),
  ...paths('src/',
    'compare-ui.css compare-ui.js revisions.js',
    '00-theme.css arrange-ui.css arrange-ui.js artwork.js controls.js core.d.ts core.js events.js',
    'export-ui.css export-ui.js generate-ui.css generate-ui.js generate.js grid.css grid.js history.js',
    'icons.js index.html lesson-ui.css lesson-ui.js library-ui.css library-ui.js main.js midi-input.js',
    'midi.js mix.js mixer-ui.css mixer-ui.js model.js pattern-preview.js perform-ui.css perform-ui.js',
    'presets.js render.js score-ui.css score-ui.js score.js share.js stage-recorder.js stage-ui.css',
    'stage-ui.js stems.js step-ui.css step-ui.js storage.js synth.js transport.js zz-layout.css',
  ),
  ...paths('src/player/', 'boot.js player.css view.html'),
  ...paths('docs/',
    'album.md album.png architecture.md bounce.md cli.md core.md format.md generation.md midi-input.md',
    'midi.md performance.md pulseforge-v1.schema.json quickstart.md release.md score.md stage.md',
    'stems.md studio.png synthesis.md revisions.md',
  ),
  ...paths('test/',
    'collaboration.test.js revisions.test.js revision-cli.test.js',
    'album.test.js artwork.test.js cli.test.js core.test.js events.test.js generate.test.js history.test.js',
    'midi-input.test.js midi.test.js mix.test.js model.test.js pipeline.test.js presets.test.js release.test.js',
    'render.test.js score.test.js stems.test.js storage.test.js synth.test.js transport.test.js',
  ),
  ...paths('browser/',
    'compare.test.js',
    'album.test.js arrange.test.js bounce.test.js editing.test.js export.test.js generate-ui.test.js launch.js lesson.test.js',
    'library.test.js live.test.js mix.test.js mixer-ui.test.js mobile.test.js perform.test.js remix.test.js',
    'render.test.js score-ui.test.js share.test.js stage.test.js stems.test.js step-ui.test.js synth.test.js transport.test.js',
  ),
].sort();

export async function readSources(root) {
  const files = {};
  const directories = new Set();
  for (const name of SOURCES) {
    let path = root;
    for (const part of name.split('/').slice(0, -1)) {
      path = join(path, part);
      if (directories.has(path)) continue;
      if (!(await lstat(path)).isDirectory()) throw new Error('目录不可为链接 ' + path);
      directories.add(path);
    }
    const file = join(root, name);
    if (!(await lstat(file)).isFile()) throw new Error('只接受普通文件 ' + name);
    const data = await readFile(file);
    files[name] = name.endsWith('.png') ? data : Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'));
  }
  return files;
}

function checksums(files) {
  return Object.keys(files).sort().map(name =>
    createHash('sha256').update(files[name]).digest('hex') + '  ' + name + '\n'
  ).join('');
}

async function buildRelease() {
  const sources = await readSources(ROOT);
  const { version } = JSON.parse(sources['package.json']);
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('请检查 package.json 版本号');
  const { bundle } = await import('./build.mjs');
  const { buildAlbum } = await import('./album.mjs');
  const css = SOURCES.filter(name => /^src\/[^/]+\.css$/.test(name)).map(name => name.slice(4));
  const app = Buffer.from(await bundle({ css }));
  const album = await buildAlbum({
    title: '夜航电台', presets: true,
    inputs: ['tidal-letter.json', 'night-train.json'].map(name => join(ROOT, 'examples', name)),
  });
  const radio = Buffer.from(album.html);
  sources['dist/' + APP] = app;
  sources['dist/' + RADIO] = radio;
  const entries = Object.keys(sources).sort().map(name => ['Pulseforge/' + name, sources[name]]);
  // fflate encodes local DOS date fields. Use a constant local date in every time zone.
  const zip = zipSync(Object.fromEntries(entries), { level: 9, mtime: new Date(2000, 0, 1) });
  const files = { [APP]: app, [RADIO]: radio, ['Pulseforge-v' + version + '.zip']: zip };
  return { ...files, [SUMS]: checksums(files) };
}

async function needsUpdate(output, files, stage) {
  const entries = await readdir(output, { withFileTypes: true });
  const existing = entries.filter(entry => entry.name !== basename(stage));
  if (!existing.length) return true;
  const names = Object.keys(files);
  if (existing.length !== names.length || existing.some(e => !e.isFile() || !names.includes(e.name))) {
    throw new Error('输出目录包含其他文件或版本，请用 --output 选择空目录');
  }
  const old = {};
  for (const name of names) if (name !== SUMS) old[name] = await readFile(join(output, name));
  const sums = await readFile(join(output, SUMS), 'utf8');
  if (checksums(old) !== sums) throw new Error('已有文件校验失败，拒绝覆盖');
  return sums !== files[SUMS];
}

async function publish(output, files) {
  await mkdir(output, { recursive: true });
  if (!(await lstat(output)).isDirectory()) throw new Error('输出目录不可为链接');
  // Concurrent builds see each other's staging directories and refuse to overwrite.
  const stage = await mkdtemp(join(output, '.pulseforge-'));
  try {
    if (!await needsUpdate(output, files, stage)) return;
    const names = Object.keys(files); // Write the sums last.
    for (const name of names) await writeFile(join(stage, name), files[name], { flag: 'wx' });
    for (const name of names) await rename(join(stage, name), join(output, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    const { values } = parseArgs({ options: {
      output: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) {
      console.log('用法  node scripts/release.mjs [--output 目录]\n默认输出 release/，含工作站、夜航电台、源码 ZIP 与 SHA256SUMS.txt');
    } else {
      if (values.output === '') throw new Error('请指定输出目录');
      const output = resolve(values.output ?? join(ROOT, 'release'));
      const files = await buildRelease();
      await publish(output, files);
      console.log(JSON.stringify({ output, files: Object.keys(files) }));
    }
  } catch (error) {
    console.error('Pulseforge · ' + error.message.split('\n')[0]);
    process.exitCode = 1;
  }
}
