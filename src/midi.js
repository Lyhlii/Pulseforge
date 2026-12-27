import { TRACKS, createProject, createStep, validateProject } from './model.js';
import { arrangement, chordNotes, eventsForStep, stepTime } from './events.js';

const PPQ = 960;
const DRUMS = 9; // zero-based MIDI channel
const PROGRAMS = [38, 89, 80, 10]; // synth bass, warm pad, square lead, music box
const SCALE_IDS = ['minor', 'major', 'pentatonic', 'dorian'];
const SIGNATURE = [0x7d, 0x50, 0x46, 0x47, 1]; // non-commercial ID, PFG, version
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_BARS = 64;
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const word = (n) => [n >>> 8, n & 255];

function variable(n) {
  const bytes = [n & 127];
  while ((n >>>= 7)) bytes.unshift(128 | (n & 127));
  return bytes;
}

function trackName(name) {
  const bytes = new TextEncoder().encode(name);
  return [0, 0xff, 3, ...variable(bytes.length), ...bytes];
}

function conductor(project, order) {
  const tempo = Math.round(60000000 / project.bpm);
  const { root, scale, swing } = project;
  const relativeMajor = root + (scale === 'major' ? 0 : scale === 'dorian' ? -2 : 3);
  const sharps = ((relativeMajor * 7 + 18) % 12) - 6;
  const minor = scale === 'minor' || scale === 'pentatonic';
  return [
    ...trackName(project.title),
    0, 0xff, 0x51, 3, tempo >>> 16, (tempo >>> 8) & 255, tempo & 255,
    0, 0xff, 0x58, 4, 4, 2, 24, 8,
    0, 0xff, 0x59, 2, sharps & 255, Number(minor),
    // A standard sequencer-specific event. Generic MIDI readers can skip it.
    0, 0xff, 0x7f, 8 + order.length, ...SIGNATURE, root, SCALE_IDS.indexOf(scale), swing, ...order,
  ];
}

function finish(bytes, remaining) {
  bytes.push(...variable(remaining), 0xff, 0x2f, 0);
  return Uint8Array.from(bytes);
}

// Only pending note-offs need buffering. A re-trigger must first release the
// previous copy of that pitch so that a late note-off cannot cut the new hit.
class VoiceTrack {
  constructor(index, settings) {
    this.channel = index < 4 ? DRUMS : index - 4;
    this.bytes = trackName(TRACKS[index].name);
    this.time = 0;
    this.pending = new Map();
    if (this.channel !== DRUMS) {
      this.bytes.push(
        0, 0xc0 | this.channel, PROGRAMS[this.channel],
        0, 0xb0 | this.channel, 7, Math.round(settings.volume * 127),
        0, 0xb0 | this.channel, 10, Math.round((settings.pan + 1) * 63.5),
      );
    }
  }

  flush(until, retrigger) {
    const due = [];
    for (const [pitch, end] of this.pending) {
      if (end <= until || pitch === retrigger) due.push([pitch, Math.min(end, until)]);
    }
    for (const [pitch, end] of due.sort((a, b) => a[1] - b[1])) {
      this.bytes.push(...variable(end - this.time), 0x80 | this.channel, pitch, 0);
      this.time = end;
      this.pending.delete(pitch);
    }
  }

  hit(start, end, pitch, velocity) {
    this.flush(start, pitch);
    this.bytes.push(...variable(start - this.time), 0x90 | this.channel, pitch, velocity);
    this.time = start;
    this.pending.set(pitch, end);
  }

  finish(until) {
    this.flush(until);
    return finish(this.bytes, until - this.time);
  }
}

/** Standard MIDI File 1: a conductor and one track per lane. */
export function encodeMidi(project, patternIndex, mode, { loops = 1 } = {}) {
  const p = validateProject(project);
  if (!Number.isInteger(loops) || loops < 1 || loops > 8) throw new Error('循环次数应为 1 到 8');
  if (mode !== 'pattern' && mode !== 'song') throw new Error('请选择片段或整曲');
  if (mode === 'pattern' && (!Number.isInteger(patternIndex) || !p.patterns[patternIndex])) {
    throw new Error('片段编号无效');
  }
  const chain = arrangement(p, patternIndex, mode);
  const bars = chain.length * loops;
  const end = bars * PPQ * 4;
  const voices = p.tracks.map((settings, i) => new VoiceTrack(i, settings));
  const ticks = (seconds) => Math.round(seconds * p.bpm * PPQ / 60);

  for (let bar = 0; bar < bars; bar++) {
    for (let i = 0; i < 16; i++) {
      const t = stepTime(bar * 16 + i, p.bpm, p.swing);
      for (const e of eventsForStep(p, chain[bar % chain.length], i, bar)) {
        const { track, note } = e;
        const start = ticks(t + e.offset);
        const stop = clamp(ticks(t + e.offset + e.length), start + 1, end);
        const velocity = clamp(Math.round(e.velocity * 127), 1, 127);
        const notes = track === 5 ? chordNotes(p, note) : [note];
        const pitches = track < 4 ? [TRACKS[track].base]
          : notes.map((n) => clamp(n + p.tracks[track].tune, 0, 127));
        for (const pitch of new Set(pitches)) voices[track].hit(start, stop, pitch, velocity);
      }
    }
  }
  const order = Array.from({ length: Math.min(MAX_BARS, bars) }, (_, i) => chain[i % chain.length]);
  const chunks = [finish(conductor(p, order), end), ...voices.map((voice) => voice.finish(end))];
  const out = new Uint8Array(chunks.reduce((n, track) => n + 8 + track.length, 14));
  out.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, ...word(chunks.length), ...word(PPQ)]);
  let pos = 14;
  for (const chunk of chunks) {
    const n = chunk.length;
    out.set([77, 84, 114, 107, n >>> 24, n >>> 16, n >>> 8, n], pos);
    out.set(chunk, pos + 8);
    pos += 8 + n;
  }
  return out;
}

// Every track gets its own bounded view. An invalid delta or payload length
// must never consume the next track header or cause a large allocation.
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
  }
  get remaining() { return this.bytes.length - this.pos; }
  take(n) {
    if (n > this.remaining) throw new Error('MIDI 数据块被截断');
    this.pos += n;
    return this.bytes.subarray(this.pos - n, this.pos);
  }
  byte() {
    if (!this.remaining) throw new Error('MIDI 事件被截断');
    return this.bytes[this.pos++];
  }
  data() {
    const byte = this.byte();
    if (byte > 127) throw new Error('MIDI 数据字节无效');
    return byte;
  }
  word() { return this.byte() * 256 + this.byte(); }
  long() { return this.word() * 65536 + this.word(); }
  variable() {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.byte();
      n = n * 128 + (b & 127);
      if (b < 128) return n;
    }
    throw new Error('MIDI 变长数值超过 4 字节');
  }
}

function readMeta(song, type, data, tick) {
  const [a, b, c] = data;
  if (type === 3 && !song.title) {
    const raw = new TextDecoder().decode(data.subarray(0, 256));
    song.title = Array.from(raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()).slice(0, 48).join('');
  } else if (type === 0x51) {
    const tempo = a * 65536 + b * 256 + c;
    if (data.length !== 3 || !tempo) throw new Error('MIDI 速度事件无效');
    if (song.tempo && song.tempo.value !== tempo) song.warn.add('速度变化已简化为首个速度');
    if (!song.tempo || tick < song.tempo.tick) song.tempo = { tick, value: tempo };
  } else if (type === 0x58 && (a !== 4 || b !== 2)) {
    song.warn.add('非 4/4 拍已按每小节四拍分组');
  } else if (type === 0x59 && data.length === 2 && !song.key) {
    const sf = a > 127 ? a - 256 : a;
    if (Math.abs(sf) <= 7 && b <= 1) {
      song.key = { root: (sf * 7 + b * 9 + 60) % 12, scale: b ? 'minor' : 'major' };
    }
  } else if (type === 0x7f && data.length >= 8 && data.length <= 8 + MAX_BARS
    && SIGNATURE.every((v, i) => data[i] === v)) {
    if (data[5] < 12 && data[6] < SCALE_IDS.length && data[7] <= 70) {
      song.profile = { root: data[5], scale: SCALE_IDS[data[6]], swing: data[7] };
      const order = Array.from(data.subarray(8));
      song.order = order.every((n) => n < 8) ? order : null;
    }
  }
}

function readTrack(reader, song) {
  const sources = new Map();
  const active = new Map();
  let tick = 0;
  let running = 0;
  while (reader.remaining) {
    if (++song.events > 1000000) throw new Error('MIDI 事件过多，请先裁短文件');
    tick += reader.variable();
    song.end = Math.max(song.end, tick);
    const first = reader.byte();
    const status = first < 128 ? running : first;
    if (!status) throw new Error('MIDI 事件缺失状态字节');
    running = status < 0xf0 ? status : 0;
    if (status === 0xff) {
      const type = reader.data();
      const data = reader.take(reader.variable());
      if (type === 0x2f) {
        if (data.length) throw new Error('MIDI 音轨结束标记无效');
        return;
      }
      readMeta(song, type, data, tick);
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      reader.take(reader.variable()); // never execute or forward SysEx
      continue;
    }
    if (status >= 0xf0) throw new Error('不支持此 MIDI 系统事件');

    const channel = status & 15;
    const type = status >> 4;
    const a = first < 128 ? first : reader.data();
    const b = type === 12 || type === 13 ? 0 : reader.data();
    if (tick > song.ppq * 4 * MAX_BARS) continue;
    if (!sources.has(channel)) sources.set(channel, { channel, notes: [] });
    const source = sources.get(channel);
    if (!source.notes.length) {
      if (type === 12) source.program = a;
      if (type === 11 && a === 7) source.volume = b / 127;
      if (type === 11 && a === 10) source.pan = (b - 64) / (b < 64 ? 64 : 63);
    }
    const key = channel * 128 + a;
    if (type === 9 && b) {
      if (tick === song.ppq * 4 * MAX_BARS) {
        song.clipped = true;
        continue;
      }
      if (++song.notes > 65536) throw new Error('前 64 小节的 MIDI 音符过密');
      if (!source.notes.length) song.sources.push(source);
      const note = { tick, pitch: a, velocity: b };
      source.notes.push(note);
      if (!active.has(key)) active.set(key, { notes: [], head: 0 });
      active.get(key).notes.push(note);
    } else if (type === 8 || type === 9) {
      const queue = active.get(key);
      if (queue) {
        queue.notes[queue.head++].end = tick;
        if (queue.head === queue.notes.length) active.delete(key);
      }
    }
  }
  song.warn.add('部分音轨没有结束标记，已读取完整事件');
}

function readFile(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new Error('需要 MIDI 二进制数据');
  if (bytes.length > MAX_BYTES) throw new Error('MIDI 文件不能超过 4 MiB');
  const input = new Reader(bytes);
  if (input.long() !== 0x4d546864) throw new Error('未找到标准 MIDI 文件头');
  const header = new Reader(input.take(input.long()));
  const format = header.word();
  const count = header.word();
  const ppq = header.word();
  if (format > 1) throw new Error('仅支持 MIDI 格式 0 和 1');
  if (!count || count > 128 || (format === 0 && count !== 1)) throw new Error('MIDI 音轨数无效或超过 128 轨');
  if (!ppq || (ppq & 0x8000)) throw new Error('仅支持以四分音符为单位的 MIDI 时基');
  const song = { ppq, warn: new Set(), sources: [], events: 0, notes: 0, end: 0 };
  for (let i = 0; i < count; i++) {
    if (input.long() !== 0x4d54726b) throw new Error('未找到 MIDI 音轨数据块');
    readTrack(new Reader(input.take(input.long())), song);
  }
  if (song.clipped || song.end > ppq * 4 * MAX_BARS) song.warn.add('仅保留前 64 小节');
  if (!song.notes && !song.profile) throw new Error('前 64 小节没有可导入的 MIDI 音符');
  return song;
}

function drumLane(pitch) {
  if ([35, 36].includes(pitch)) return 0;
  if ([37, 38, 39, 40].includes(pitch)) return 1;
  if ([42, 44, 46].includes(pitch)) return 2;
  return 3;
}

function preferredLane({ program, notes }) {
  if (program >= 32 && program <= 39) return 4;
  if (program >= 8 && program <= 15) return 7;
  if (program >= 80 && program <= 87) return 6;
  if (program >= 88 && program <= 95) return 5;
  const attacks = new Set(notes.map((n) => n.tick));
  if (notes.length >= 2 * attacks.size) return 5;
  if (notes.every((n) => n.pitch < 51)) return 4;
  return 6;
}

function gridTick(step, song) {
  return Math.round((step + (step % 2 ? song.profile.swing / 100 : 0)) * song.ppq / 4);
}

// Pulseforge puts every ratchet inside its swung cell. External MIDI has
// no such guarantee, so quantize it to the nearest straight sixteenth.
function gridStep(tick, song) {
  const raw = tick * 4 / song.ppq;
  if (!song.profile) return Math.round(raw);
  const even = Math.floor(raw / 2) * 2;
  return even + Number(gridTick(even + 1, song) <= tick);
}

function collectCells(project, song) {
  const cells = new Map();
  const used = new Set();
  for (const source of song.sources) {
    const drums = source.channel === DRUMS;
    let lane;
    if (!drums) {
      const prefer = preferredLane(source);
      lane = song.profile && source.channel < 4 ? source.channel + 4
        : [prefer, 6, 4, 7, 5].find((i) => !used.has(i)) ?? prefer;
      if (used.has(lane)) song.warn.add('超过四条旋律声部，已合并到现有轨道');
      used.add(lane);
      if (source.volume !== undefined) project.tracks[lane].volume = source.volume;
      if (source.pan !== undefined) project.tracks[lane].pan = source.pan;
    }
    for (const note of source.notes) {
      const step = gridStep(note.tick, song);
      if (step >= MAX_BARS * 16) {
        song.warn.add('仅保留前 64 小节');
        continue;
      }
      const track = drums ? drumLane(note.pitch) : lane;
      const key = step * 8 + track;
      if (!cells.has(key)) cells.set(key, { step, track, hits: new Map() });
      const { hits } = cells.get(key);
      const prev = hits.get(note.tick);
      // Collapse a chord to its lowest note. For other polyphony keep the
      // strongest attack, breaking ties in favor of the upper voice.
      if (!prev || (track === 5 ? note.pitch < prev.pitch
        : note.velocity > prev.velocity || (note.velocity === prev.velocity && note.pitch > prev.pitch))) {
        hits.set(note.tick, note);
      }
    }
  }
  return cells;
}

function cellStep({ step, track, hits }, song) {
  const attacks = [...hits.values()].sort((a, b) => a.tick - b.tick);
  let first = attacks[0];
  let ratchet = 1;
  if (song.profile && attacks.length >= 2 && attacks.length <= 4) {
    const start = gridTick(step, song);
    const spacing = (gridTick(step + 1, song) - start) / attacks.length;
    if (attacks.every((n, i) => n.pitch === first.pitch && Math.abs(n.tick - start - i * spacing) <= 1)) {
      ratchet = attacks.length;
    }
  }
  if (ratchet === 1 && attacks.length > 1) {
    first = attacks.reduce((best, n) => n.velocity > best.velocity ? n : best);
  }
  const end = ratchet > 1 ? attacks.at(-1).end : first.end;
  const duration = end === undefined ? 1 : song.profile
    ? gridStep(end, song) - step
    : Math.round((end - first.tick) * 4 / song.ppq);
  return createStep(track, {
    note: track < 4 ? TRACKS[track].base : clamp(first.pitch, 12, 108),
    velocity: Math.max(0.01, first.velocity / 127),
    length: clamp(duration, 1, 16),
    ratchet,
  });
}

// A probability hit can make two performances of the same pattern differ.
// Prefer the exact performance if it fits. When it cannot, use the exported
// bar indices to group variations and estimate hit rates from observations.
function fitPatterns(project, song, bars) {
  const keys = bars.map((bar) => JSON.stringify(bar));
  const exact = new Set(keys);
  if (exact.size > 8 && song.order?.length === bars.length) {
    const groups = [...new Set(song.order)];
    project.chain = song.order.map((id) => groups.indexOf(id));
    for (const [i, id] of groups.entries()) {
      const copies = bars.filter((_, n) => song.order[n] === id);
      for (let lane = 0; lane < 8; lane++) {
        for (let step = 0; step < 16; step++) {
          const hits = copies.map((bar) => bar.lanes[lane][step]).filter(Boolean);
          if (hits.length) {
            project.patterns[i].lanes[lane][step] = { ...hits[0], chance: hits.length / copies.length };
          }
        }
      }
    }
    song.warn.add('已按原编排合并同片段的变体，触发概率由演奏频率估算');
    return;
  }
  const patterns = new Map();
  project.chain = [];
  for (const [i, key] of keys.entries()) {
    if (!patterns.has(key)) {
      if (patterns.size === project.patterns.length) {
        song.warn.add('超过 8 种片段，已在第 ' + (i + 1) + ' 小节前截断');
        break;
      }
      project.patterns[patterns.size] = bars[i];
      patterns.set(key, patterns.size);
    }
    project.chain.push(patterns.get(key));
  }
}

/** Decode a bounded SMF and report truncation before replacing a project. */
export function decodeMidiWithInfo(bytes) {
  const song = readFile(bytes);
  const project = createProject();
  project.title = song.title || '导入的 MIDI';
  const bpm = song.tempo ? Math.round(60000000 / song.tempo.value) : 120;
  project.bpm = clamp(bpm, 40, 240);
  if (bpm !== project.bpm) song.warn.add('速度已限制到 40–240 BPM');
  Object.assign(project, song.profile ?? song.key ?? {});

  const bars = Array.from({ length: MAX_BARS }, () => ({ lanes: TRACKS.map(() => Array(16).fill(null)) }));
  let count = clamp(Math.ceil(song.end / (4 * song.ppq)), 1, MAX_BARS);
  for (const cell of collectCells(project, song).values()) {
    const index = Math.floor(cell.step / 16);
    count = Math.max(count, index + 1);
    bars[index].lanes[cell.track][cell.step % 16] = cellStep(cell, song);
  }

  fitPatterns(project, song, bars.slice(0, count));
  return { project: validateProject(project), warnings: [...song.warn] };
}

export function decodeMidi(bytes) {
  return decodeMidiWithInfo(bytes).project;
}
