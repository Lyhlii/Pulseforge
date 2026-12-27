#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { open, stat, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { noteName, ROOTS, TRACKS } from '../src/model.js';
import { compareProjects, mergeProjects } from '../src/revisions.js';
import { MAX_PROJECT_BYTES, parseProject, serializeProject } from '../src/storage.js';

const HELP = `Pulseforge · 工程协作
  node scripts/revisions.mjs diff base.json next.json [--json]
  node scripts/revisions.mjs merge base.json ours.json theirs.json -o new.json [--json]

  diff     对比两个版本，按片段、轨道和步位列出改动
  merge    从共同版本 base 合并我方 ours 和对方 theirs 的改动
  -o, --output 文件    合并时必须指定新文件。冲突时不写文件，退出码为 3
  --json               以 JSON 输出对比或合并报告
  -h, --help           显示帮助

输入为 UTF-8 工程 JSON，每份最多 1 MiB。可用一个 - 从标准输入读取。
`;
const fields = {
  title: '作品名称', bpm: '速度', swing: '摇摆', root: '根音', scale: '音阶', master: '总音量',
  delay: '延迟', reverb: '混响', cutoff: '截止频率', volume: '音量', pan: '声像',
  mute: '静音', solo: '独奏', tune: '移调', decay: '衰减', tone: '音色', send: '发送量',
};
const letter = index => 'ABCDEFGH'[index];
// Escape terminal control sequences and bidirectional overrides in names and errors.
const safe = text => text.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g,
  char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
const encode = data => safe(JSON.stringify(data));

function location({ kind, pattern, track, step, field }) {
  if (kind === 'setting') return fields[field];
  if (kind === 'chain') return '编曲';
  const lane = '第 ' + (track + 1) + ' 轨 ' + TRACKS[track].zh;
  if (kind === 'track') return lane + ' · ' + fields[field];
  return '片段 ' + letter(pattern) + ' · ' + lane + ' · 第 ' + (step + 1) + ' 步';
}

function value({ kind, field }, data) {
  if (kind === 'chain') return data.map(letter).join(' ');
  if (kind === 'step') {
    if (data === null) return '空步';
    return noteName(data.note) + '（力度 ' + data.velocity + '，时值 ' + data.length +
      ' 步，概率 ' + data.chance + '，连击 ' + data.ratchet + '）';
  }
  if (field === 'title') return encode(data);
  if (field === 'root') return ROOTS[data];
  if (field === 'bpm') return data + ' BPM';
  if (field === 'swing') return data + '%';
  if (field === 'tune') return data + ' 半音';
  if (typeof data === 'boolean') return data ? '开' : '关';
  return String(data);
}

function describe(changes) {
  const lines = changes.map(c => location(c) + '    ' + value(c, c.before) + ' → ' + value(c, c.after));
  return ['共 ' + changes.length + ' 处改动', ...lines].join('\n');
}

function conflictsText(conflicts) {
  const lines = ['发现 ' + conflicts.length + ' 处冲突，未写入文件'];
  for (const c of conflicts) {
    lines.push(location(c) + '    ' + c.path, '  共同版本  ' + value(c, c.before),
      '  我方      ' + value(c, c.ours), '  对方      ' + value(c, c.theirs));
  }
  return lines.join('\n');
}

class UsageError extends Error {}

function options() {
  const { values, positionals: [command, ...inputs], tokens } = parseArgs({
    allowPositionals: true, tokens: true,
    options: {
      output: { type: 'string', short: 'o' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !tokens.length) return null;
  const names = tokens.filter(t => t.kind === 'option').map(t => t.name);
  if (names.length !== new Set(names).size) throw new UsageError('不可重复指定选项');
  if (command === 'diff') {
    if (inputs.length !== 2 || values.output !== undefined) throw new UsageError('用法  diff base.json next.json [--json]');
  } else if (command === 'merge') {
    if (inputs.length !== 3 || !values.output || values.output === '-') {
      throw new UsageError('用法  merge base.json ours.json theirs.json -o new.json [--json]');
    }
  } else throw new UsageError('请使用 diff 或 merge，详见 --help');
  if (inputs.includes('-') && (process.stdin.isTTY || inputs.indexOf('-') !== inputs.lastIndexOf('-'))) {
    throw new UsageError('请使用管道传入一份工程，标准输入只能使用一次');
  }
  return { ...values, command, inputs };
}

async function load(path) {
  try {
    if (path !== '-' && !(await stat(path)).isFile()) throw new Error('请选择普通文件');
    let bytes = 0;
    const chunks = [];
    for await (const chunk of path === '-' ? process.stdin : createReadStream(path)) {
      bytes += chunk.length;
      if (bytes > MAX_PROJECT_BYTES) throw new Error('工程文件不能超过 1 MiB');
      chunks.push(chunk);
    }
    return parseProject(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)));
  } catch (error) {
    const message = error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? '请使用有效的 UTF-8 编码' : error.message;
    throw new Error(path + ' · ' + message);
  }
}

async function save(path, project) {
  const text = serializeProject(project);
  const file = await open(path, 'wx');
  try {
    await file.writeFile(text);
    await file.close();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
}

async function run({ command, inputs, output, json }) {
  const projects = [];
  for (const path of inputs) projects.push(await load(path));
  const [base, next, theirs] = projects;
  if (command === 'diff') {
    const changes = compareProjects(base, next);
    console.log(json ? encode(changes) : describe(changes));
    return;
  }
  const { project, conflicts } = mergeProjects(base, next, theirs);
  const changes = project ? compareProjects(base, project) : [];
  if (project) await save(output, project);
  else process.exitCode = 3;
  if (json) console.log(encode({ output: project ? output : null, changes, conflicts }));
  else if (project) console.log('已合并到 ' + encode(output) + ' · ' + describe(changes));
  else console.error(conflictsText(conflicts));
}

process.stdout.on('error', error => {
  if (error.code !== 'EPIPE') {
    console.error('Pulseforge · ' + safe(error.message));
    process.exitCode = 1;
  }
});
try {
  const job = options();
  if (job) await run(job);
  else process.stdout.write(HELP);
} catch (error) {
  console.error('Pulseforge · ' + (error.code === 'EEXIST' ? '输出文件已存在，请另选文件名' : safe(error.message)));
  process.exitCode = error instanceof UsageError || error.code?.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
}
