// Track order is part of the v1 project format, including the drum/pitch split.
export const TRACKS = Object.freeze([
  { id: 'kick',  name: 'Kick',   zh: '底鼓', color: '#ff744e', base: 36 },
  { id: 'snare', name: 'Snare',  zh: '军鼓', color: '#ffb252', base: 38 },
  { id: 'hat',   name: 'Hi-Hat', zh: '踩镲', color: '#f2d462', base: 42 },
  { id: 'perc',  name: 'Perc',   zh: '打击', color: '#abd971', base: 45 },
  { id: 'bass',  name: 'Bass',   zh: '贝斯', color: '#5bdfbb', base: 36 },
  { id: 'chord', name: 'Chords', zh: '和弦', color: '#5cc5fd', base: 60 },
  { id: 'lead',  name: 'Lead',   zh: '主音', color: '#a992ff', base: 67 },
  { id: 'bell',  name: 'Bell',   zh: '铃音', color: '#f092ca', base: 72 },
].map(Object.freeze));

export const SCALES = Object.freeze({
  minor: Object.freeze([0, 2, 3, 5, 7, 8, 10]),
  major: Object.freeze([0, 2, 4, 5, 7, 9, 11]),
  pentatonic: Object.freeze([0, 3, 5, 7, 10]),
  dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10]),
});

export const ROOTS = Object.freeze(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);

export function noteName(note) {
  return ROOTS[((note % 12) + 12) % 12] + (Math.floor(note / 12) - 1);
}

export function isAudible(project, trackIndex) {
  const track = project.tracks[trackIndex];
  return !track.mute && (track.solo || !project.tracks.some(t => t.solo));
}

export function createStep(trackIndex, overrides = {}) {
  if (!Number.isInteger(trackIndex) || !TRACKS[trackIndex]) throw new RangeError('轨道编号超出范围');
  const { note = TRACKS[trackIndex].base, velocity = 0.85, length = 1, chance = 1, ratchet = 1 } = overrides;
  return { note, velocity, length, chance, ratchet };
}

export function createProject() {
  return {
    version: 1,
    title: '未命名作品',
    bpm: 116,
    swing: 0,
    root: 0,
    scale: 'minor',
    master: 0.8,
    delay: 0.22,
    reverb: 0.2,
    cutoff: 1,
    tracks: TRACKS.map(() => ({
      volume: 0.8, pan: 0, mute: false, solo: false, tune: 0, decay: 0.5, tone: 0.5, send: 0.15,
    })),
    patterns: Array.from({ length: 8 }, () => ({
      lanes: TRACKS.map(() => Array(16).fill(null)),
    })),
    chain: [0, 1, 2, 3],
  };
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error(`${label}需要是对象`);
  }
}

// Check the length before allocating. A missing step is different from an explicit rest (null).
function list(value, label, min, max, read) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new Error(`${label}需要包含 ${min === max ? min : min + ' 到 ' + max} 项`);
  }
  const result = [];
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i)) throw new Error(`${label}缺少第 ${i + 1} 项`);
    result.push(read(value[i], i));
  }
  return result;
}

function number(value, label, min = 0, max = 1, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${label}应为 ${min} 到 ${max} 之间的${integer ? '整数' : '数值'}`);
  }
  return value;
}

function flag(value, label) {
  if (typeof value !== 'boolean') throw new Error(`${label}应为布尔值`);
  return value;
}

function readTrack(track, index) {
  const label = `第 ${index + 1} 轨的`;
  record(track, `第 ${index + 1} 轨`);
  return {
    volume: number(track.volume, label + '音量'),
    pan: number(track.pan, label + '声像', -1, 1),
    mute: flag(track.mute, label + '静音开关'),
    solo: flag(track.solo, label + '独奏开关'),
    tune: number(track.tune, label + '移调', -12, 12, true),
    decay: number(track.decay, label + '衰减'),
    tone: number(track.tone, label + '音色'),
    send: number(track.send, label + '发送量'),
  };
}

function readStep(step, label) {
  record(step, label);
  return {
    note: number(step.note, label + '的音高', 12, 108, true),
    velocity: number(step.velocity, label + '的力度', 0.01, 1),
    length: number(step.length, label + '的时值', 1, 16, true),
    chance: number(step.chance, label + '的概率'),
    ratchet: number(step.ratchet, label + '的连击次数', 1, 4, true),
  };
}

function readPattern(pattern, index) {
  const label = `片段 ${String.fromCharCode(65 + index)}`;
  record(pattern, label);
  const lanes = list(pattern.lanes, label + ' 的轨道', 8, 8, (lane, track) => {
    const row = `${label} 第 ${track + 1} 轨`;
    return list(lane, row, 16, 16, (step, col) =>
      step === null ? null : readStep(step, `${row} 第 ${col + 1} 步`));
  });
  return { lanes };
}

/** Rebuild the entire v1 document from known fields. Unknown keys never enter app state. */
export function validateProject(raw) {
  record(raw, '工程');
  if (raw.version !== 1) throw new Error('暂不支持此工程版本，请使用版本 1 的工程');
  // Count code points for supplementary characters. Check the UTF-16 upper
  // bound first to avoid expanding an oversized imported string into an array.
  if (typeof raw.title !== 'string' || raw.title.length > 96
    || !raw.title.trim() || Array.from(raw.title).length > 48) {
    throw new Error('作品名称应为 1 到 48 个字符，不能全是空白');
  }
  if (typeof raw.scale !== 'string' || !Object.hasOwn(SCALES, raw.scale)) {
    throw new Error('工程使用了不支持的音阶');
  }
  return {
    version: 1,
    title: raw.title,
    bpm: number(raw.bpm, '速度', 40, 240, true),
    swing: number(raw.swing, '摇摆', 0, 70, true),
    root: number(raw.root, '根音', 0, 11, true),
    scale: raw.scale,
    master: number(raw.master, '总音量'),
    delay: number(raw.delay, '延迟'),
    reverb: number(raw.reverb, '混响'),
    cutoff: number(raw.cutoff, '截止频率'),
    tracks: list(raw.tracks, '轨道', 8, 8, readTrack),
    patterns: list(raw.patterns, '片段', 8, 8, readPattern),
    chain: list(raw.chain, '编曲', 1, 64, (index, i) =>
      number(index, `编曲第 ${i + 1} 项的片段编号`, 0, 7, true)),
  };
}
