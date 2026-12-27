import { validateProject } from './model.js';
import { arrangement, eventsForStep, patternSeconds, stepTime } from './events.js';
import { createMix, ECHO_TAPS } from './mix.js';
import { trigger } from './synth.js';

// Keep the stereo PCM payload at or below 64 MiB. The browser also owns a
// Float32 render target, audio graph and (potentially) a copy of the Blob.
const MAX_FRAMES = 16_777_216;
const MAX_EVENTS = 24_576;
const WAV_HEADER = 44;
let rendering = false;

function checkFrames(frames) {
  if (!Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES) {
    throw new RangeError('音频长度超出范围，请减少循环次数、缩短编曲或降低采样率');
  }
}

function pcm16(sample) {
  if (!Number.isFinite(sample)) return 0;
  if (sample >= 1) return 32767;
  if (sample <= -1) return -32768;
  return Math.round(sample * (sample < 0 ? 32768 : 32767));
}

/** Encode mono or stereo AudioBuffer data without altering the input or its gain. */
export function encodeWav(audioBuffer) {
  const { numberOfChannels: channels, length, sampleRate } = audioBuffer;
  checkFrames(length);
  if (channels !== 1 && channels !== 2) throw new RangeError('只支持单声道或立体声音频');
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 384000) {
    throw new RangeError('音频采样率无效');
  }
  const left = audioBuffer.getChannelData(0);
  const right = channels === 2 ? audioBuffer.getChannelData(1) : null;
  if (left?.length !== length || (channels === 2 && right?.length !== length)) {
    throw new RangeError('音频声道长度不一致');
  }

  const stride = 2 * channels;
  const dataBytes = stride * length;
  const buffer = new ArrayBuffer(WAV_HEADER + dataBytes);
  const view = new DataView(buffer);
  function tag(position, value) {
    for (let i = 0; i < 4; i++) view.setUint8(position + i, value.charCodeAt(i));
  }
  tag(0, 'RIFF');
  view.setUint32(4, dataBytes + 36, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * stride, true);
  view.setUint16(32, stride, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let frame = 0, pos = WAV_HEADER; frame < length; frame++, pos += stride) {
    view.setInt16(pos, pcm16(left[frame]), true);
    if (right) view.setInt16(pos + 2, pcm16(right[frame]), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function plan(raw, patternIndex, mode, { loops = 1, sampleRate = 44100, tail = false }) {
  const project = validateProject(raw); // Snapshot edits before the first async boundary.
  if (mode !== 'pattern' && mode !== 'song') throw new RangeError('请选择导出片段或编曲');
  if (!Number.isInteger(patternIndex) || !project.patterns[patternIndex]) {
    throw new RangeError('片段编号无效');
  }
  if (!Number.isInteger(loops) || loops < 1 || loops > 8) throw new RangeError('循环次数应为 1 到 8 的整数');
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) {
    throw new RangeError('请使用 8000 到 96000 Hz 的整数采样率');
  }
  if (typeof tail !== 'boolean') throw new TypeError('尾音开关应为布尔值');

  const sequence = arrangement(project, patternIndex, mode);
  const bars = sequence.length * loops;
  const duration = patternSeconds(project) * bars;
  // Round once across the entire song, avoiding drift at fractional tempos.
  const dryFrames = Math.round(duration * sampleRate);
  checkFrames(dryFrames);
  const events = [];
  let end = duration;
  // Allow the longest voice release, then the full train of dotted-eighth echoes.
  const fxTail = Math.max(project.reverb > 0 ? 1.65 : 0, project.delay > 0 ? ECHO_TAPS * 45 / project.bpm : 0);
  for (let bar = 0; bar < bars; bar++) {
    const pattern = sequence[bar % sequence.length];
    for (let step = 0; step < 16; step++) {
      const start = stepTime(bar * 16 + step, project.bpm, project.swing);
      for (const event of eventsForStep(project, pattern, step, bar)) {
        if (events.length === MAX_EVENTS) throw new RangeError('音符过多，请减少循环次数或连击次数');
        const when = start + event.offset;
        events.push({ event, when });
        if (tail) {
          const send = project.tracks[event.track].send;
          end = Math.max(end, when + event.length + 2 + (send > 0 ? fxTail : 0));
        }
      }
    }
  }
  const frames = end > duration ? Math.ceil(end * sampleRate) : dryFrames;
  checkFrames(frames);
  const info = { frames, sampleRate, seconds: frames / sampleRate, bytes: WAV_HEADER + frames * 4 };
  return { project, events, info };
}

/** Exact output metadata, including conditional notes and optional effect tails. */
export function wavInfo(project, patternIndex, mode, options = {}) {
  return plan(project, patternIndex, mode, options).info;
}

// Add new voices as the offline clock advances, so long pieces don't allocate
// the whole song's worth of oscillators at once. The margin exceeds one render
// quantum even at 8 kHz, allowing for rounding at suspension boundaries.
async function bounce(ctx, mix, { project, events, info }, report) {
  const windowSize = 1.5;
  const incremental = typeof ctx.suspend === 'function' && typeof ctx.resume === 'function';
  if (!incremental && events.length > 3072) {
    throw new Error('浏览器不支持分段渲染，请缩短编曲或更换浏览器');
  }
  let cursor = 0;
  let boundary = windowSize;
  function schedule() {
    const checkpoint = incremental && boundary + 0.1 < info.seconds;
    const until = checkpoint ? boundary + 0.05 : Infinity;
    while (cursor < events.length && events[cursor].when < until) {
      const { event, when } = events[cursor++];
      trigger(ctx, mix.inputs[event.track], project, event, when);
    }
    return checkpoint ? ctx.suspend(boundary) : null;
  }

  let pause = schedule();
  const rendered = ctx.startRendering();
  try {
    while (pause) {
      // Surface render failures even if the corresponding pause never runs.
      const finished = await Promise.race([pause, rendered]);
      if (finished) return finished;
      report(0.05 + 0.88 * boundary / info.seconds);
      boundary += windowSize;
      pause = schedule();
      await ctx.resume();
    }
    return await rendered;
  } catch (error) {
    // Offline contexts cannot be closed. Disconnect the graph at cancellation
    // so the engine can quickly drain silence before releasing the lock.
    if (ctx.state === 'suspended') {
      mix.dispose();
      await ctx.resume().then(() => rendered).catch(() => {});
    }
    throw error;
  }
}

/** Offline stereo export through exactly the same voices and bus as playback. */
export async function renderWav(project, patternIndex, mode, options = {}) {
  if (rendering) throw new Error('正在渲染音频，请等待当前导出完成');
  const { onProgress = () => {}, signal } = options;
  if (typeof onProgress !== 'function') throw new TypeError('导出进度回调无效');
  function checkSignal() {
    if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError');
  }
  function report(fraction) {
    checkSignal();
    onProgress(fraction);
    checkSignal();
  }
  checkSignal();
  const job = plan(project, patternIndex, mode, options);
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!Offline) throw new Error('此浏览器不支持音频离线渲染，请使用新版浏览器');

  rendering = true;
  let ctx, mix;
  try {
    report(0);
    try {
      ctx = new Offline(2, job.info.frames, job.info.sampleRate);
    } catch (cause) {
      throw new Error('无法创建渲染缓冲区，请降低采样率或减少循环次数', { cause });
    }
    mix = createMix(ctx, job.project);
    report(0.05);
    const audio = await bounce(ctx, mix, job, report);
    report(0.94);
    // Smooth only the final 4 ms of this bounce to suppress clicks at hard cuts.
    const fade = Math.min(audio.length, Math.round(audio.sampleRate * 0.004));
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < fade; i++) data[audio.length - i - 1] *= i / fade;
    }
    const wav = encodeWav(audio);
    report(1);
    return wav;
  } finally {
    rendering = false;
    mix?.dispose();
  }
}
