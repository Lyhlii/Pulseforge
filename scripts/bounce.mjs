#!/usr/bin/env node
// Optional headless renderer. The main JSON/MIDI CLI never imports browser tooling.
import { createReadStream } from 'node:fs';
import { lstat, open, stat, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PRESETS } from '../src/presets.js';
import { MAX_PROJECT_BYTES, parseProject } from '../src/storage.js';

const HELP = `Pulseforge · 离线音频渲染
用法  node scripts/bounce.mjs <工程.json 或 -> -o 成品.wav [选项]
      node scripts/bounce.mjs --preset neon-drift --stems -o 分轨.zip

  -i, --input 文件     读取工程，- 代表标准输入。也可直接给出文件名
  --preset ID          改用示例工程，可用 node scripts/pulseforge.mjs list presets 查看
  --pattern A          只导出指定片段 A 至 H，默认导出整个编曲
  --loops 1            重复次数，1 到 8
  --rate 44100         采样率，8000 到 96000 Hz
  --tail               保留余音
  --stems              将可听轨道、工程和清单打包为 ZIP
  --dry                分轨时关闭延迟、混响并将截止频率开到最大
  -o, --output 文件    必填。请指定新文件名，已有文件不会被覆盖
  -h, --help           显示帮助
`;
const ROOT = resolve(import.meta.dirname, '..');
const CHUNK = 1024 * 1024;
class UsageError extends Error {}

function argumentsForJob() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true, tokens: true,
      options: {
        input: { type: 'string', short: 'i' }, output: { type: 'string', short: 'o' },
        preset: { type: 'string' }, pattern: { type: 'string' },
        loops: { type: 'string' }, rate: { type: 'string' },
        tail: { type: 'boolean' }, stems: { type: 'boolean' }, dry: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals, tokens } = parsed;
  if (values.help || !tokens.length) return null;
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new UsageError('重复参数 --' + token.name);
    seen.add(token.name);
  }
  if (positionals.length + Number(seen.has('input')) + Number(seen.has('preset')) !== 1) {
    throw new UsageError('请指定一个工程文件，或使用 --preset 指定一个示例');
  }
  if (!values.output || values.output === '-') throw new UsageError('请用 --output 指定输出文件名');
  if (values.dry && !values.stems) throw new UsageError('--dry 只可与 --stems 同用');
  const pattern = values.pattern?.toUpperCase();
  if (pattern !== undefined && !/^[A-H]$/.test(pattern)) throw new UsageError('--pattern 需要 A 到 H 中的一个字母');
  const loops = values.loops ?? '1';
  const rate = values.rate ?? '44100';
  if (!/^[1-8]$/.test(loops)) throw new UsageError('--loops 应为 1 到 8 的整数');
  if (!/^\d+$/.test(rate) || Number(rate) < 8000 || Number(rate) > 96000) {
    throw new UsageError('--rate 应为 8000 到 96000 的整数');
  }
  return {
    input: values.input ?? positionals[0], preset: values.preset, output: values.output,
    pattern, mode: pattern ? 'pattern' : 'song', stems: !!values.stems,
    options: { loops: Number(loops), sampleRate: Number(rate), tail: !!values.tail, dry: !!values.dry },
  };
}

async function loadProject({ preset, input }) {
  if (preset !== undefined) {
    const example = PRESETS.find(item => item.id === preset);
    if (!example) throw new UsageError('未找到示例，请用 node scripts/pulseforge.mjs list presets 查看');
    return example.create();
  }
  if (!input || (input === '-' && process.stdin.isTTY)) throw new UsageError('请指定工程文件或通过管道传入 JSON');
  const chunks = [];
  let size = 0;
  for await (const chunk of input === '-' ? process.stdin : createReadStream(input)) {
    size += chunk.length;
    if (size > MAX_PROJECT_BYTES) throw new Error('工程文件不能超过 1 MiB');
    chunks.push(chunk);
  }
  return parseProject(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
}

async function render(project, { pattern, mode, options, stems }) {
  const [{ build }, { launch }] = await Promise.all([import('esbuild'), import('../browser/launch.js')]);
  const { outputFiles } = await build({
    absWorkingDir: ROOT, entryPoints: [stems ? 'src/stems.js' : 'src/render.js'],
    format: 'iife', globalName: 'engine', bundle: true, write: false, logLevel: 'silent',
  });
  const browser = await launch();
  const deadline = setTimeout(() => browser.close({ reason: '渲染超时，请缩短编曲' }).catch(() => {}), 600_000);
  try {
    // The page sees validated project data, never a project path, HTML, or host APIs.
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block', acceptDownloads: false });
    await page.route('**/*', route => route.abort());
    await page.addScriptTag({ content: outputFiles[0].text });
    const args = [project, 'ABCDEFGH'.indexOf(pattern ?? 'A'), mode, options];
    const result = await page.evaluateHandle(async ({ args, stems }) => {
      const info = (stems ? engine.stemsInfo : engine.wavInfo)(...args);
      const blob = await (stems ? engine.renderStems : engine.renderWav)(...args);
      if (!blob.size || blob.size > info.bytes || (!stems && blob.size !== info.bytes)) {
        throw new Error('渲染文件长度异常');
      }
      return { blob, seconds: info.seconds };
    }, { args, stems });
    const { size, seconds } = await result.evaluate(({ blob, seconds }) => ({ size: blob.size, seconds }));
    // Transfer typed arrays in bounded chunks, avoiding a single huge protocol
    // message and transient download files. Each engine has its own size cap.
    const bytes = Buffer.alloc(size);
    for (let offset = 0; offset < size; offset += CHUNK) {
      const end = Math.min(size, offset + CHUNK);
      const data = await result.evaluate(async ({ blob }, [start, end]) =>
        new Uint8Array(await blob.slice(start, end).arrayBuffer()), [offset, end]);
      if (data.byteLength !== end - offset) throw new Error('音频传输不完整');
      bytes.set(data, offset);
    }
    return { bytes, seconds };
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }
}

async function bounce(job) {
  const { output, mode, pattern, stems, options } = job;
  // Fail fast, then check atomically again after rendering to protect concurrent jobs.
  const existing = await lstat(output).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) throw new Error('输出已存在，请更换文件名');
  if (!(await stat(dirname(output))).isDirectory()) throw new Error('输出目录无效');
  const project = await loadProject(job);
  const { bytes, seconds } = await render(project, job);
  const file = await open(output, 'wx');
  try {
    await file.writeFile(bytes);
    await file.close();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(output).catch(() => {});
    throw error;
  }
  console.log(JSON.stringify({
    output, format: stems ? 'zip' : 'wav', mode, pattern, ...options, seconds, bytes: bytes.length,
  }));
}

try {
  const job = argumentsForJob();
  if (job) await bounce(job);
  else process.stdout.write(HELP);
} catch (error) {
  const message = error.code === 'ERR_MODULE_NOT_FOUND' ? '缺少开发依赖，请在仓库根目录运行 npm ci'
    : error.code === 'EEXIST' ? '输出已存在，请更换文件名'
      : error.message.split('\n')[0].replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  console.error('Pulseforge · ' + message);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
