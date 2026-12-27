#!/usr/bin/env node
// Package validated songs with the same offline player as the editor.
import { createReadStream } from 'node:fs';
import { lstat, open, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { validateProject } from '../src/model.js';
import { PRESETS, coverIndex } from '../src/presets.js';
import { MAX_PROJECT_BYTES, parseProject } from '../src/storage.js';

const HELP = `Pulseforge · 发布互动专辑
用法  node scripts/album.mjs [工程.json ...] [选项] -o 专辑.html
      node scripts/album.mjs --title "夜航" --presets -o night.html

  工程.json            按文件顺序收录，- 代表标准输入。每份最多 1 MiB
  --presets            在自选曲目后追加全部内置示例，也可单独使用
  --title 名称         专辑名，1 到 48 个字符。默认 Pulseforge 作品集
  -o, --output 文件    必填。请指定新的 .html 文件，已有文件不会被覆盖
  -h, --help           显示帮助

每张专辑收录 1 到 24 首歌，最大 4 MiB。分享网页也会分享完整工程。
`;
const MAX_SONGS = 24;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MARKER = '@@PULSEFORGE_DATA@@';
class UsageError extends Error {}

function options() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true, tokens: true,
      options: {
        title: { type: 'string' }, presets: { type: 'boolean' },
        output: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals: inputs, tokens } = parsed;
  if (values.help || !tokens.length) return null;
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new UsageError('重复参数 --' + token.name);
    seen.add(token.name);
  }
  const { title = 'Pulseforge 作品集', presets, output } = values;
  if (!title.trim() || Array.from(title).length > 48 || /[\x00-\x1f\x7f-\x9f]/.test(title)) {
    throw new UsageError('专辑名应为 1 到 48 个字符，不可包含控制字符');
  }
  if (!output || !/\.html$/i.test(output)) throw new UsageError('请用 -o 指定 .html 输出文件');
  const count = inputs.length + (presets ? PRESETS.length : 0);
  if (!count) throw new UsageError('请提供工程文件或使用 --presets');
  if (count > MAX_SONGS) throw new UsageError('含示例在内，专辑最多收录 24 首歌');
  if (inputs.includes('-') && (process.stdin.isTTY || inputs.indexOf('-') !== inputs.lastIndexOf('-'))) {
    throw new UsageError('请通过管道传入一份工程 JSON，标准输入只能使用一次');
  }
  return { title, inputs, presets, output };
}

async function loadProject(input) {
  if (input !== '-' && !(await stat(input)).isFile()) throw new Error('请选择普通工程文件');
  const chunks = [];
  let size = 0;
  for await (const chunk of input === '-' ? process.stdin : createReadStream(input)) {
    size += chunk.length;
    if (size > MAX_PROJECT_BYTES) throw new Error('工程文件不能超过 1 MiB');
    chunks.push(chunk);
  }
  // parseProject rebuilds the project with validateProject, dropping unknown fields.
  return parseProject(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
}

export async function buildAlbum({ title, inputs, presets }) {
  const projects = [];
  for (const input of inputs) {
    try {
      projects.push(await loadProject(input));
    } catch (error) {
      throw new Error('第 ' + (projects.length + 1) + ' 首曲目 ' + input + ' · ' + error.message);
    }
  }
  if (presets) {
    for (const preset of PRESETS) projects.push(validateProject(preset.create()));
  }
  const songs = projects.map(project => ({ project, cover: coverIndex(project.title) }));
  const { buildPlayer } = await import('./player.mjs');
  const template = await buildPlayer();
  if (template.split(MARKER).length !== 2) throw new Error('播放器模板缺少唯一的数据占位符');
  // Keep data inside the inert JSON script. Use a callback so replacement
  // patterns in titles (e.g. $&) are preserved literally.
  const packet = JSON.stringify({ title, songs })
    .replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
  const html = template.replace(MARKER, () => packet);
  const bytes = Buffer.byteLength(html);
  if (bytes > MAX_HTML_BYTES) throw new Error('专辑超过 4 MiB，请减少曲目数量');
  return { html, songs: songs.length, bytes };
}

async function packageAlbum(job) {
  const { output, title } = job;
  // Avoid consuming a pipe or building the player if the destination is taken.
  // Exclusive creation below also protects against a concurrent writer.
  const existing = await lstat(output).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) throw new Error('输出已存在，请更换文件名');
  const { html, songs, bytes } = await buildAlbum(job);
  const file = await open(output, 'wx');
  try {
    await file.writeFile(html);
    await file.close();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(output).catch(() => {});
    throw error;
  }
  console.log(JSON.stringify({ output, format: 'html', title, songs, bytes }));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    const job = options();
    if (job) await packageAlbum(job);
    else process.stdout.write(HELP);
  } catch (error) {
    const message = error.code === 'ERR_MODULE_NOT_FOUND' ? '缺少开发依赖，请在仓库根目录运行 npm ci'
      : error.code === 'EEXIST' ? '输出已存在，请更换文件名'
        : error.message.split('\n')[0].replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ');
    console.error('Pulseforge · ' + message);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  }
}
