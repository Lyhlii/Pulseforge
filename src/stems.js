import { zipSync } from 'fflate';
import { TRACKS, validateProject } from './model.js';
import { arrangement, eventsForStep } from './events.js';
import { renderWav, wavInfo } from './render.js';
import { serializeProject } from './storage.js';

const MAX_ZIP_BYTES = 96 * 1024 * 1024;
const encoder = new TextEncoder();
let exporting = false;

function manifestBytes(manifest) {
  return encoder.encode(JSON.stringify(manifest, null, 2) + '\n');
}

// Stored ZIP entries have a local header and central-directory record with
// the same ASCII filename. There are no extra fields, comments or data descriptors.
function entrySize(file, bytes) {
  return 30 + 46 + 2 * file.length + bytes;
}

function plan(raw, patternIndex, mode, options) {
  const { dry = false, loops = 1, tail = false, sampleRate = 44100 } = options;
  if (typeof dry !== 'boolean') throw new TypeError('干声开关应为布尔值');
  const project = validateProject(raw);
  const source = encoder.encode(serializeProject(project));
  if (dry) Object.assign(project, { delay: 0, reverb: 0, cutoff: 1 });
  // Leave solo flags in place when muting quiet lanes. A silent solo must
  // still suppress the other tracks, just as it does on the live bus.
  for (const track of project.tracks) {
    if (!track.volume || !project.master) track.mute = true;
  }
  const settings = { loops, tail, sampleRate };
  const wav = wavInfo(project, patternIndex, mode, settings);
  const sequence = arrangement(project, patternIndex, mode);
  const bars = sequence.length * loops;
  const active = new Set();
  for (let bar = 0; bar < bars; bar++) {
    for (let step = 0; step < 16; step++) {
      for (const event of eventsForStep(project, sequence[bar % sequence.length], step, bar)) {
        active.add(event.track);
      }
    }
  }
  if (!active.size) throw new Error('当前范围没有可听音轨，请检查音符、静音和电平');

  const tracks = TRACKS.flatMap(({ id, name }, index) => {
    if (!active.has(index)) return [];
    const file = String(index + 1).padStart(2, '0') + '-' + id + '.wav';
    return [{ index, id, name, file }];
  });
  const manifest = {
    format: 'pulseforge-stems', version: 1, title: project.title, project: 'project.json',
    mode, sequence, loops, bars, bpm: project.bpm, swing: project.swing, timeSignature: '4/4',
    dry, tail, sampleRate, frames: wav.frames, channels: 2, bitDepth: 16, tracks,
  };
  let bytes = 22 + entrySize('project.json', source.length)
    + entrySize('manifest.json', manifestBytes(manifest).length);
  for (const { file } of tracks) bytes += entrySize(file, wav.bytes);
  if (bytes > MAX_ZIP_BYTES) {
    throw new RangeError('分轨包超过 96 MiB，请缩短编曲、减少循环次数或独奏部分音轨');
  }
  return { project, settings, source, manifest, wav, bytes };
}

/** Upper bound if a very quiet track ends up below 16-bit quantization. */
export function stemsInfo(project, patternIndex, mode, options = {}) {
  const { bytes, manifest, wav } = plan(project, patternIndex, mode, options);
  return { bytes, seconds: wav.seconds, trackCount: manifest.tracks.length };
}

function align(wav, target) {
  // The stereo WAV writer uses a fixed 44-byte PCM header. A shorter release
  // gets zeros at the end. Never shift an onset or resample a stem.
  let pos = 44;
  while (pos < wav.length && wav[pos] === 0) pos++;
  if (pos === wav.length) return null;
  if (wav.length === target) return wav;
  const padded = new Uint8Array(target);
  padded.set(wav);
  const header = new DataView(padded.buffer);
  header.setUint32(4, target - 8, true);
  header.setUint32(40, target - 44, true);
  return padded;
}

/** Render in series to bound the number of live offline contexts. */
export async function renderStems(project, patternIndex, mode, options = {}) {
  if (exporting) throw new Error('正在导出分轨，请等待当前任务完成');
  const { signal, onProgress = () => {} } = options;
  if (typeof onProgress !== 'function') throw new TypeError('导出进度回调无效');
  function checkSignal() {
    if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError');
  }
  checkSignal();
  const job = plan(project, patternIndex, mode, options);
  const { tracks } = job.manifest;
  const files = {};
  exporting = true;
  try {
    for (const [i, track] of tracks.entries()) {
      const isolated = {
        ...job.project,
        tracks: job.project.tracks.map((state, index) => ({ ...state, mute: index !== track.index })),
      };
      const audio = await renderWav(isolated, patternIndex, mode, {
        ...job.settings, signal,
        onProgress: fraction => onProgress(0.95 * (i + fraction) / tracks.length),
      });
      const data = new Uint8Array(await audio.arrayBuffer());
      checkSignal();
      const aligned = align(data, job.wav.bytes);
      if (aligned) files[track.file] = aligned;
    }
    job.manifest.tracks = tracks.filter(track => files[track.file]);
    if (!job.manifest.tracks.length) throw new Error('所有分轨均为静音，请检查音量和音高');
    files['project.json'] = job.source;
    files['manifest.json'] = manifestBytes(job.manifest);
    onProgress(0.96);
    checkSignal();
    // ZIP encodes local DOS time. Construct a fixed local date on every host.
    const archive = zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) });
    const result = new Blob([archive], { type: 'application/zip' });
    onProgress(1);
    checkSignal();
    return result;
  } finally {
    exporting = false;
  }
}
