import { createStep, TRACKS, SCALES } from './model.js';
import { chordNotes } from './events.js';

// Each row is a 16th-note priority map. X = accent, x = pulse, . = rest.
// The numbers are density bands: 1 enters early, 9 is a very late flourish.
// Gates give maximum lengths for bass, chords, lead and bell in that order.
const scores = {
  electro: {
    name: '电子脉冲', gates: [2, 6, 2, 1],
    rows: [
      'X..8 x..6 X.4. x..9',
      '...8 X..6 ...5 X.89',
      '37x6 2.x9 38x6 28x5',
      '...2 ..7. .4.1 .6.9',
      'X.28 .5x. X.36 ..x4',
      'X... ..6. x... ..8.',
      '..x. 3.5x .6x. 4..8',
      '5... .8.. ...2 ..x.',
    ],
  },
  house: {
    name: '深邃浩室', gates: [2, 3, 2, 2],
    rows: [
      'X... X... X... X..9',
      '...8 X..9 ...6 X..7',
      '78X4 .6X3 78X4 .5X2',
      '.4.2 .7.6 .1.5 .8.x',
      '..X5 .7X. .4X6 ..X2',
      '.6x. ...4 ..X. ...2',
      '5..x ..6. .3.7 ..x.',
      '.... 2..8 ..5. x...',
    ],
  },
  hiphop: {
    name: '松弛嘻哈', gates: [4, 7, 3, 2],
    rows: [
      'X..3 ..6. .x2. ..5.',
      '.... X..7 ..8. X..6',
      'x.28 x.3. x.27 x.45',
      '..6. .2.. ...x ..7.',
      'X..5 ..2. .x.. ..4.',
      'x... ...3 .... x..9',
      '.6.x ..2. .7.4 ..x.',
      '.... 5..x ..8. .2..',
    ],
  },
  breaks: {
    name: '碎拍', gates: [3, 3, 2, 1],
    rows: [
      'X.5. ..3x ..X. .7.4',
      '...6 X..4 .3.. X.25',
      'X6x3 4.X7 x58x 3.X2',
      '.28. .5x. ...3 .6.4',
      'X..2 ..3x ..X. 6..4',
      '3... x... ...5 ..2.',
      '.4x. .7.2 x.6. .3x.',
      '.... ..5. .x.. 4..8',
    ],
  },
  trap: {
    name: '陷阱', gates: [6, 6, 2, 2],
    rows: [
      'X..7 ..2. ..3x ..5.',
      '.... .8.. X..6 ..49',
      'x5x7 x3x2 x6x4 x5x3',
      '...2 ..8. .6.. .x.5',
      'X..7 ..3. ..4x ..2.',
      'X... ...6 .... 3...',
      '..x. 5.3. ...x ..7.',
      'x... ...3 .5.. 2..8',
    ],
  },
  ambient: {
    name: '氛围', gates: [8, 16, 5, 4],
    rows: [
      'X... .... 4... ..9.',
      '.... .... 6... ...9',
      '..3. ..7. ..2. ..6.',
      '...8 .5.. ...4 ....',
      'X... .... 3... .8..',
      'X... .... 6... ....',
      '.... x... ..3. ...8',
      '..x. ...6 .... .2..',
    ],
  },
};

export const STYLES = Object.freeze(Object.entries(scores)
  .map(([id, { name }]) => Object.freeze({ id, name })));

// Zero-based scale degrees. A–D and E–H share the same four-bar changes.
const progressions = {
  minor: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6]],
  major: [[0, 4, 5, 3], [0, 5, 1, 4], [0, 3, 5, 4]],
  dorian: [[0, 3, 0, 6], [0, 1, 3, 6], [0, 6, 2, 3]],
  pentatonic: [[0, 1, 2, 4], [0, 2, 4, 3], [0, 4, 1, 2]],
};

// Eight slots per half-bar. The response echoes the call with a new ending.
// 0/1/2 refer to chord tones, 3 is the octave.
const motifs = [
  [0, 1, 2, 3, 2, 1, 0, 1],
  [1, 0, 1, 2, 3, 2, 1, 2],
  [2, 1, 0, 1, 2, 3, 2, 1],
  [0, 2, 1, 0, 1, 2, 3, 2],
  [1, 2, 3, 2, 0, 1, 2, 0],
];

const mod = (n, d) => ((n % d) + d) % d;
const register = (pitch, low) => low + mod(pitch - low, 12);
const round = value => Math.round(value * 100) / 100;
const levels = [0.98, 0.90, 0.67, 0.67, 0.85, 0.74, 0.79, 0.63];

// Address each decision separately so a density change never redraws a
// melody and skipping a locked track cannot perturb another track's rhythm.
function makeRandom(seed, style) {
  let key = 2166136261;
  for (const char of style + '/' + seed) {
    key = Math.imul(key ^ char.codePointAt(0), 16777619);
  }
  return (address, stream) => {
    let n = key + Math.imul(address * 32 + stream, 0x9e3779b9);
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
}

function closestInKey(note, key, scale) {
  for (let distance = 0; distance <= 6; distance++) {
    if (scale.includes(mod(note + distance - key, 12))) return note + distance;
    if (scale.includes(mod(note - distance - key, 12))) return note - distance;
  }
}

function harmony(project, patternIndex, source, random) {
  const scale = SCALES[project.scale];
  const choices = progressions[project.scale];
  const progression = choices[Math.floor(random(-1, 0) * choices.length)];
  const root = project.root + scale[progression[patternIndex % 4]];
  // When the chord track is locked, accompany its most recent chord, even
  // across the loop boundary. Quantize a chromatic root for generated notes
  // only. The original chord stays exactly as the user wrote it.
  let current = source?.findLast(step => step)?.note ?? root;
  return Array.from({ length: 16 }, (_, i) => {
    if (source?.[i]) current = source[i].note;
    const pitch = closestInKey(current, project.root, scale);
    return chordNotes(project, register(pitch, 60));
  });
}

function tune(track, col, triad, motif, mutate, draw) {
  const [root, third, fifth] = triad;
  if (track === 4) {
    const bass = register(root, 31);
    if (col % 4 === 0) return bass;
    if (mutate && draw > 0.5) return bass + 12;
    return draw < 0.32 ? bass + fifth - root : bass;
  }
  if (track === 5) return register(root, 52);
  if (track === 7) return register(draw < 0.5 ? third : fifth, 72);

  let tone = motif[col % 8];
  if (col >= 12) tone = col >= 14 ? 0 : (tone + 1) % 3;
  if (mutate && col % 4 !== 0) tone = (tone + (draw < 0.5 ? 1 : 3)) % 4;
  return [...triad, root + 12][tone];
}

const movable = token => token !== 'X' && token !== 'x';

// Shift an ornament a 16th ahead of or behind the beat subdivision.
// The first subdivision of each beat and all anchors stay in place.
function syncopate(template, offset, random, variation) {
  const row = [...template.replaceAll(' ', '')];
  for (let beat = 0; beat < 16; beat += 4) {
    if (random(offset + beat, 7) >= variation) continue;
    const pair = [beat + 1, beat + 2].filter(i => movable(row[i]) && movable(row[i + 1]));
    if (!pair.length) continue;
    const i = pair[Math.floor(random(offset + beat, 8) * pair.length)];
    [row[i], row[i + 1]] = [row[i + 1], row[i]];
  }
  return row;
}

function writeLane(track, { style, patternIndex, density, variation, random, chords, motif }) {
  const score = scores[style];
  const offset = patternIndex * 128 + track * 16;
  const row = syncopate(score.rows[track], offset, random, variation);
  const lane = Array(16).fill(null);
  let next = 16;
  for (let col = 15; col >= 0; col--) {
    const token = row[col];
    if (token === '.') continue;
    const draw = stream => random(offset + col, stream);
    const mutate = draw(0) < variation;
    const optional = movable(token);
    const priority = optional ? Number(token) : 0;
    // Move optional notes between density bands. Pulse and accent survive
    // every mutation and increasing density can only add attacks.
    const range = mutate ? 3 : 1;
    const shift = Math.floor(draw(1) * (2 * range + 1)) - range;
    const band = Math.max(1, Math.min(9, priority + shift));
    if (optional && density < (band - 1 + 0.1 + draw(2) * 0.8) / 9) continue;

    const weight = optional ? 0.80 - 0.035 * priority : token === 'X' ? 1 : 0.88;
    const step = createStep(track);
    step.velocity = round(levels[track] * weight * (0.90 + 0.1 * draw(3)));
    if (optional && priority >= 6) step.chance = round(0.65 + 0.3 * draw(4));
    if (track >= 4) {
      step.note = tune(track, col, chords[col], motif, mutate, draw(5));
      step.length = Math.min(next - col, score.gates[track - 4]);
      for (let i = 1; i < step.length; i++) {
        if (chords[col + i][0] !== chords[col][0]) step.length = i;
      }
    } else if (track === 2 && col % 4 === 3 && style === 'trap') {
      step.ratchet = draw(6) < 0.65 ? 2 : 3;
    } else if (track > 0 && optional && mutate && col % 4 === 3 && draw(6) < 0.6) {
      step.ratchet = 2;
    }
    lane[col] = step;
    next = col;
  }
  return lane;
}

/**
 * Compose a fresh 16-step pattern without changing the source project.
 * Density and variation are fractions from 0 to 1. Unselected lanes are
 * copied by value so even a frozen history snapshot is safe to use.
 */
export function generatePattern(project, patternIndex, {
  seed = 1, style = 'electro', density = 0.5, variation = 0,
  tracks = TRACKS.map((_, i) => i),
} = {}) {
  if (!Number.isInteger(patternIndex) || !project.patterns[patternIndex]) {
    throw new RangeError('生成目标片段超出范围');
  }
  if (typeof style !== 'string' || !Object.hasOwn(scores, style)) {
    throw new RangeError('不支持此生成风格');
  }
  if (![density, variation].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError('密度和变化应在 0 到 1 之间');
  }
  if (!Number.isSafeInteger(seed) && !(typeof seed === 'string' && seed.length && seed.length <= 128)) {
    throw new TypeError('种子需要是安全整数或 1 到 128 字符的字符串');
  }
  if (!Array.isArray(tracks) || !tracks.every(t => Number.isInteger(t) && TRACKS[t])) {
    throw new RangeError('轨道编号超出范围');
  }
  const selected = new Set(tracks);
  const original = project.patterns[patternIndex].lanes;
  const random = makeRandom(seed, style);
  const motif = motifs[Math.floor(random(-1, 1) * motifs.length)];
  const chords = harmony(project, patternIndex, selected.has(5) ? null : original[5], random);
  const context = { style, patternIndex, density, variation, random, chords, motif };
  const lanes = original.map((lane, track) => {
    if (!selected.has(track)) return lane.map(step => step && { ...step });
    return writeLane(track, context);
  });
  return { lanes };
}
