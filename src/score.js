import { createProject, createStep, noteName, ROOTS, TRACKS, validateProject } from './model.js';

export const EXAMPLE_SCORE = `# 晚班列车 · C 小调 · 112 BPM
kick  X... | x... | X..x | x...
snare .... | X... | .... | X...
hat   ..x. | ..x. | ..x. | . x x*2 .
perc  ...x | . . . x@0.55?0.65 | .... | .x..
bass  C2:3 . . G2 | . . C3:2 . | Ab2:3 . . Eb3 | . Bb2:2 . G2
chord C4:6@0.65 . . . | . . . . | Ab3:3@0.65 . . . | Bb3:3@0.65 . . .
lead  . . G4:2 . | Eb5:2 . D5 C5 | . . Eb5:2 . | D5:2 . Bb4 .
bell  C5@0.55 . . . | . . . . | . Ab4@0.5 . . | . . . F5@0.42?0.75`;

const MAX_CHARS = 65536;
const MAX_TOKEN = 96;
const fields = [
  { sign: ':', key: 'length', name: '时值', min: 1, max: 16, integer: true },
  { sign: '@', key: 'velocity', name: '力度', min: 0.01, max: 1 },
  { sign: '?', key: 'chance', name: '概率', min: 0, max: 1 },
  { sign: '*', key: 'ratchet', name: '连击次数', min: 1, max: 4, integer: true },
];
const decimal = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const newline = /\r\n?|\n/;

function fail(line, message) {
  throw new Error(`第 ${line} 行：${message}`);
}

function readValue(raw, field, error) {
  const { name, min, max, integer } = field;
  // Number.toString uses exponential notation for very small probabilities.
  // Preserve signed zero as well, even though it sounds the same as zero.
  if (field.key === 'chance' && raw === '-0') return -0;
  if (!(integer ? /^\d+$/ : decimal).test(raw)) {
    error(`${name}需要填写${integer ? '整数' : '数值'}`);
  }
  const value = Number(raw);
  const underflow = value === 0 && /[1-9]/.test(raw.split(/[eE]/)[0]);
  if (value < min || value > max || underflow) error(`${name}应在 ${min} 到 ${max} 之间`);
  return value;
}

function readStep(token, track, line, index) {
  if (token === '.') return null;
  const error = message => fail(line, `第 ${index + 1} 步，${message}`);
  if (token.length > MAX_TOKEN) error('音符标记过长');
  const [head, ...modifiers] = token.split(/([:@?*])/);
  const step = createStep(track);
  if (head === 'X') {
    step.velocity = 1;
  } else if (head !== 'x') {
    const note = /^([A-Ga-g])([#b]?)(\d)$/.exec(head);
    if (!note) error('请填写音名、x、X 或休止符 .');
    const [, letter, accidental, octave] = note;
    const delta = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
    step.note = 12 * (Number(octave) + 1) + ROOTS.indexOf(letter.toUpperCase()) + delta;
    if (step.note < 12 || step.note > 108) error('音高应在 C0 到 C8 之间');
  }
  const seen = new Set();
  for (let i = 0; i < modifiers.length; i += 2) {
    const field = fields.find(f => f.sign === modifiers[i]);
    if (seen.has(field)) error(`重复设置${field.name}`);
    seen.add(field);
    step[field.key] = readValue(modifiers[i + 1], field, error);
  }
  return step;
}

/** Parse a complete pattern. No mutation of the current editor state. */
export function parseScore(text) {
  if (typeof text !== 'string') fail(1, '乐谱需要是文本');
  if (text.length > MAX_CHARS) {
    fail(text.slice(0, MAX_CHARS).split(newline).length, '乐谱超过 65536 个字符');
  }
  const lanes = TRACKS.map(() => Array(16).fill(null));
  const seen = new Set();
  for (const [index, raw] of text.split(newline).entries()) {
    const line = index + 1;
    const input = raw.trim();
    if (!input || input.startsWith('#')) continue;
    const [name, ...tokens] = input.replaceAll('|', ' | ').trim().split(/\s+/);
    const track = TRACKS.findIndex(t => t.id === name.toLowerCase());
    if (track < 0) fail(line, '未知轨道，请使用 kick、snare、hat、perc、bass、chord、lead 或 bell');
    if (seen.has(track)) fail(line, `重复的轨道 ${TRACKS[track].id}`);
    seen.add(track);
    let col = 0;
    let lastBar = -1;
    for (const token of tokens) {
      if (token === '|') {
        if (col % 4 || lastBar === col) fail(line, '分隔符 | 只能在拍与拍之间或首尾出现一次');
        lastBar = col;
        continue;
      }
      const compact = track < 4 && /^[xX.]+$/.test(token);
      if (col + (compact ? token.length : 1) > 16) fail(line, '每条轨道需要 16 步，当前超过 16 步');
      for (const part of compact ? token : [token]) {
        lanes[track][col] = readStep(part, track, line, col);
        col++;
      }
    }
    if (col !== 16) fail(line, `每条轨道需要 16 步，当前为 ${col} 步`);
  }
  if (!seen.size) fail(1, '请至少填写一条轨道');
  return { lanes };
}

function formatStep(step, track, defaults) {
  if (!step) return '.';
  const drum = track < 4 && step.note === defaults.note;
  const accent = drum && step.velocity === 1;
  let token = drum ? (accent ? 'X' : 'x') : noteName(step.note);
  for (const { key, sign } of fields) {
    if (key === 'velocity' && accent) continue;
    if (step[key] !== defaults[key]) token += sign + (Object.is(step[key], -0) ? '-0' : String(step[key]));
  }
  return token;
}

/** Stable track and suffix order keeps textual diffs local to the edited rows. */
export function formatScore(pattern) {
  const project = createProject();
  project.patterns[0] = pattern;
  const { lanes } = validateProject(project).patterns[0];
  return lanes.map((lane, track) => {
    const defaults = createStep(track);
    const steps = lane.map(step => formatStep(step, track, defaults));
    const beats = [];
    for (let i = 0; i < 16; i += 4) {
      const beat = steps.slice(i, i + 4);
      const compact = track < 4 && beat.every(token => token.length === 1);
      beats.push(beat.join(compact ? '' : ' '));
    }
    return TRACKS[track].id.padEnd(6) + beats.join(' | ');
  }).join('\n');
}
