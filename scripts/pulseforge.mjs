#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { eventsForStep, patternSeconds } from '../src/events.js';
import { generatePattern, STYLES } from '../src/generate.js';
import { decodeMidiWithInfo, encodeMidi } from '../src/midi.js';
import { createProject, ROOTS, SCALES, TRACKS } from '../src/model.js';
import { PRESETS } from '../src/presets.js';
import { formatScore, parseScore } from '../src/score.js';
import { MAX_PROJECT_BYTES, parseProject, serializeProject } from '../src/storage.js';

const HELP = `Pulseforge · 脉冲工坊
用法  node scripts/pulseforge.mjs <命令> [选项]

  list [presets|styles]  查看示例工程与生成风格，可加 --json
  generate               生成可在工作站中打开的工程 JSON
  inspect <输入>         查看 JSON 或 MIDI 概况，可加 --pattern A 和 --json
  to-midi <输入>         工程 JSON 转 MIDI，可加 --pattern A 和 --loops 1..8
                         --tracks kick,snare,hat,perc 可单独导出指定轨道
  from-midi <输入>       MIDI 转工程 JSON
  to-score <输入>        工程 JSON 转文本乐谱，默认片段 A，可加 --pattern B
  from-score <输入>      文本乐谱转单片段工程，可加 --bpm --swing --root --scale --title

generate 参数
  --preset ID            以示例工程起步，与下面两行的生成参数互斥
  --style ID --seed 值   风格与种子，默认 electro 和 1
  --root C --scale minor --density 0.5 --variation 0   后两项范围 0..1
  --bpm 40..240 --swing 0..70 --title 名称 --chain ABCDABCH

所有命令
  -o, --output 文件      默认写标准输出。输入文件用 - 表示标准输入
  -f, --force            覆盖已有输出文件，禁止覆盖输入
  -h, --help             显示帮助

例  node scripts/pulseforge.mjs generate --style house --seed 59 -o demo.json
    node scripts/pulseforge.mjs to-midi demo.json -o demo.mid
`;

const ABC = 'ABCDEFGH';
const MIDI_LIMIT = 4 * 1024 * 1024;
const recipe = ['style', 'seed', 'root', 'scale', 'density', 'variation'];
const commands = {
  list: ['json'],
  generate: ['preset', 'bpm', 'swing', 'title', 'chain', ...recipe],
  inspect: ['json', 'pattern'],
  'to-midi': ['pattern', 'loops', 'tracks'],
  'from-midi': [],
  'to-score': ['pattern'],
  'from-score': ['bpm', 'swing', 'root', 'scale', 'title'],
};
const json = value => JSON.stringify(value, null, 2) + '\n';
const clean = value => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');

class UsageError extends Error {}

function options(command, args) {
  if (!Object.hasOwn(commands, command)) throw new UsageError(`未知命令 ${command}`);
  const schema = {
    output: { type: 'string', short: 'o' },
    force: { type: 'boolean', short: 'f' },
    help: { type: 'boolean', short: 'h' },
  };
  for (const name of commands[command]) schema[name] = { type: name === 'json' ? 'boolean' : 'string' };
  let parsed;
  try {
    parsed = parseArgs({ args, options: schema, allowPositionals: true, tokens: true });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const seen = new Set();
  for (const token of parsed.tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new UsageError(`重复参数 --${token.name}`);
    seen.add(token.name);
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  const [input] = positionals;
  if (command === 'list') {
    if (positionals.length > 1 || (input !== undefined && !['styles', 'presets'].includes(input))) {
      throw new UsageError('list 仅可指定 presets 或 styles');
    }
  } else if (command === 'generate') {
    if (positionals.length) throw new UsageError('generate 不需要输入文件');
  } else if (positionals.length !== 1 || !input) {
    throw new UsageError(`${command} 需要一个输入文件或 -`);
  }
  if (values.output === '') throw new UsageError('请指定输出文件名');
  if (values.force && (!values.output || values.output === '-')) {
    throw new UsageError('--force 必须配合输出文件使用');
  }
  if (values.pattern !== undefined && !/^[a-h]$/i.test(values.pattern)) {
    throw new UsageError('--pattern 需要 A 到 H 中的一个字母');
  }
  return { ...values, input, pattern: values.pattern?.toUpperCase() };
}

function numeric(opts, name, min, max, fallback, integer = true) {
  const raw = opts[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new UsageError(`--${name} 需要 ${min} 到 ${max} 之间的${integer ? '整数' : '数值'}`);
  }
  return n;
}

function catalog({ input, json: asJSON }) {
  const data = {};
  const lines = [];
  if (input !== 'styles') {
    lines.push('示例工程');
    data.presets = PRESETS.map(({ id, title, genre, description, create }) => {
      const { bpm } = create();
      lines.push(`  ${id.padEnd(20)} ${bpm} BPM  ${title} · ${genre}`);
      return { id, title, genre, bpm, description };
    });
  }
  if (input !== 'presets') {
    data.styles = STYLES;
    lines.push('生成风格', ...STYLES.map(({ id, name }) => `  ${id.padEnd(20)} ${name}`));
  }
  return asJSON ? json(data) : lines.join('\n') + '\n';
}

function projectInKey(opts) {
  const project = createProject();
  project.root = ROOTS.indexOf((opts.root ?? 'C').toUpperCase());
  if (project.root < 0) throw new UsageError('--root 可选 ' + ROOTS.join(' '));
  project.scale = opts.scale ?? 'minor';
  if (!Object.hasOwn(SCALES, project.scale)) throw new UsageError('--scale 可选 ' + Object.keys(SCALES).join(' '));
  return project;
}

function finishProject(project, opts) {
  if (opts.title !== undefined) project.title = opts.title;
  project.bpm = numeric(opts, 'bpm', 40, 240, project.bpm);
  project.swing = numeric(opts, 'swing', 0, 70, project.swing);
  return serializeProject(project);
}

function generate(opts) {
  let project;
  if (opts.preset !== undefined) {
    const conflict = recipe.find(name => opts[name] !== undefined);
    if (conflict) throw new UsageError(`--preset 与 --${conflict} 不能同时使用`);
    const preset = PRESETS.find(p => p.id === opts.preset);
    if (!preset) throw new UsageError('找不到这个示例，请用 list presets 查看可用 ID');
    project = preset.create();
  } else {
    const style = STYLES.find(s => s.id === (opts.style ?? 'electro'));
    if (!style) throw new UsageError('未知风格，请用 list styles 查看可用 ID');
    project = projectInKey(opts);
    project.title = style.name;
    const settings = {
      style: style.id, seed: opts.seed ?? '1',
      density: numeric(opts, 'density', 0, 1, 0.5, false),
      variation: numeric(opts, 'variation', 0, 1, 0, false),
    };
    if (!settings.seed.trim() || settings.seed.length > 128) throw new UsageError('--seed 需要 1 到 128 个字符');
    project.patterns = project.patterns.map((_, i) => generatePattern(project, i, settings));
    project.chain = project.patterns.map((_, i) => i);
  }
  if (opts.chain !== undefined) {
    const chain = opts.chain.replace(/\s/g, '').toUpperCase();
    if (!/^[A-H]{1,64}$/.test(chain)) throw new UsageError('--chain 需要 1 到 64 个 A 到 H 的字母');
    project.chain = [...chain].map(letter => ABC.indexOf(letter));
  }
  return finishProject(project, opts);
}

// Inspect the whole arrangement using the same chance and ratchet logic as playback.
function inspect(project, format, { json: asJSON, pattern }) {
  const { title, bpm, root, scale, swing, chain } = project;
  const tracks = TRACKS.map(({ id }) => ({ id, hits: 0 }));
  chain.forEach((index, bar) => {
    for (let step = 0; step < 16; step++) {
      for (const event of eventsForStep(project, index, step, bar)) tracks[event.track].hits++;
    }
  });
  const report = {
    format, title, bpm, root: ROOTS[root], scale, swing, bars: chain.length,
    durationSeconds: Number((chain.length * patternSeconds(project)).toFixed(3)),
    chain: chain.map(i => ABC[i]).join(''), tracks,
  };
  if (pattern) {
    report.pattern = pattern;
    project.patterns[ABC.indexOf(pattern)].lanes.forEach((lane, i) => {
      tracks[i].grid = lane.map(step => {
        if (!step) return '.';
        if (step.chance < 1) return '?';
        if (step.ratchet > 1) return String(step.ratchet);
        return step.velocity >= 0.8 ? 'X' : 'x';
      }).join('');
    });
  }
  if (asJSON) return json(report);
  const lines = [
    `${clean(title)} · ${bpm} BPM · ${report.root} ${scale} · 摇摆 ${swing}%`,
    `${report.bars} 小节 · ${report.durationSeconds} 秒 · ${report.chain}`,
    `轨道      全曲触发${pattern ? '    片段 ' + pattern : ''}`,
  ];
  for (const { id, hits, grid } of tracks) {
    const cells = grid ? '    ' + grid.match(/.{4}/g).join(' ') : '';
    lines.push(`${id.padEnd(10)}${String(hits).padStart(8)}${cells}`);
  }
  if (pattern) lines.push('X 重音  x 普通  ? 概率  2–4 连击  . 空步');
  return lines.join('\n') + '\n';
}

async function readInput(path, limit) {
  if (path === '-' && process.stdin.isTTY) throw new UsageError('请通过管道传入数据，或指定输入文件');
  const stream = path === '-' ? process.stdin : createReadStream(path);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error(`输入超过 ${limit / 1024 / 1024} MiB 上限`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('输入文件编码无效，请另存为 UTF-8');
  }
}

async function run(command, opts) {
  if (command === 'list') return catalog(opts);
  if (command === 'generate') return generate(opts);
  if (command === 'from-score') {
    const project = projectInKey(opts);
    const text = decodeText(await readInput(opts.input, MAX_PROJECT_BYTES));
    project.patterns[0] = parseScore(text);
    project.chain = [0];
    return finishProject(project, opts);
  }
  const loops = numeric(opts, 'loops', 1, 8, 1);
  const tracks = opts.tracks?.split(',').map(id => id.trim());
  if (tracks?.some(id => !TRACKS.some(track => track.id === id))) {
    throw new UsageError('--tracks 请用逗号分隔，轨道 ID 可选 ' + TRACKS.map(t => t.id).join(' '));
  }
  const acceptsMidi = command === 'from-midi' || command === 'inspect';
  const bytes = await readInput(opts.input, acceptsMidi ? MIDI_LIMIT : MAX_PROJECT_BYTES);
  const midi = command === 'from-midi' || (command === 'inspect' && bytes.toString('latin1', 0, 4) === 'MThd');
  if (midi) {
    const { project, warnings } = decodeMidiWithInfo(bytes);
    for (const warning of warnings) console.error('Pulseforge 提示 · ' + clean(warning));
    return command === 'inspect' ? inspect(project, 'midi', opts) : serializeProject(project);
  }
  if (bytes.length > MAX_PROJECT_BYTES) throw new Error('工程 JSON 超过 1 MiB 上限');
  const project = parseProject(decodeText(bytes));
  if (command === 'inspect') return inspect(project, 'json', opts);
  const index = ABC.indexOf(opts.pattern ?? 'A');
  if (command === 'to-score') return formatScore(project.patterns[index]) + '\n';
  // An explicit selection replaces mute/solo only in this export.
  if (tracks) project.tracks.forEach((track, i) => {
    track.mute = !tracks.includes(TRACKS[i].id);
    track.solo = false;
  });
  return encodeMidi(project, index, opts.pattern ? 'pattern' : 'song', { loops });
}

async function output(data, { output: path = '-', force }, source) {
  if (path === '-') {
    if (typeof data !== 'string' && process.stdout.isTTY) {
      throw new UsageError('MIDI 是二进制文件，请用 -o 选择文件或用管道传输');
    }
    process.stdout.write(data);
    return;
  }
  if (source && source !== '-' && resolve(source) === resolve(path)) throw new Error('禁止覆盖输入文件');
  if (!force) {
    try {
      await writeFile(path, data, { flag: 'wx' });
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('输出已存在，另选文件名或加 --force 覆盖');
      throw error;
    }
    return;
  }
  // Stage replacements in the destination directory. Never truncate a source
  // through a hard link, and do not follow a symlink as the destination.
  const target = await lstat(path, { bigint: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (target) {
    if (!target.isFile()) throw new Error('只能覆盖普通文件');
    if (source && source !== '-') {
      const input = await stat(source, { bigint: true });
      if (input.dev === target.dev && input.ino === target.ino) throw new Error('禁止覆盖输入文件');
    }
  }
  const temp = join(dirname(path), '.pulseforge-' + randomUUID() + '.tmp');
  try {
    await writeFile(temp, data, { flag: 'wx', mode: target ? Number(target.mode & 0o777n) : undefined });
    await rename(temp, path);
  } catch (error) {
    if (error.code !== 'EEXIST') await unlink(temp).catch(() => {});
    throw error;
  }
}

process.stdout.on('error', error => {
  if (error.code !== 'EPIPE') {
    console.error('Pulseforge · ' + clean(error.message));
    process.exitCode = 1;
  }
});
const [command, ...args] = process.argv.slice(2);
try {
  const opts = !command || ['-h', '--help'].includes(command) ? { help: true } : options(command, args);
  if (opts.help) process.stdout.write(HELP);
  else {
    const data = await run(command, opts);
    await output(data, opts, command === 'list' ? undefined : opts.input);
  }
} catch (error) {
  console.error('Pulseforge · ' + clean(error.message));
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
