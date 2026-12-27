import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep, validateProject } from '../src/model.js';
import { encodeMidi, decodeMidi, decodeMidiWithInfo } from '../src/midi.js';

function smf(tracks, { format = tracks.length === 1 ? 0 : 1, ppq = 96 } = {}) {
  const bytes = [77, 84, 104, 100, 0, 0, 0, 6, 0, format, 0, tracks.length, ppq >> 8, ppq & 255];
  for (const t of tracks) {
    bytes.push(77, 84, 114, 107, t.length >> 24, t.length >> 16, t.length >> 8, t.length);
    for (const b of t) bytes.push(b);
  }
  return Uint8Array.from(bytes);
}
const eot = [0, 255, 47, 0];
const note = [0, 0x90, 60, 100, 24, 0x80, 60, 0];

// Independent decoder for the small SMF subset emitted by the writer.
// Deliberately checks all boundaries and forces explicit status bytes.
function inspect(file) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  assert.equal(view.getUint32(0), 0x4d546864);
  assert.equal(view.getUint32(4), 6);
  assert.equal(view.getUint16(8), 1);
  assert.equal(view.getUint16(10), 9);
  assert.equal(view.getUint16(12), 960);
  let p = 14;
  function variable() {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = view.getUint8(p++);
      n = (n << 7) + (b & 127);
      if (b < 128) return n;
    }
    assert.fail('invalid variable-length quantity');
  }
  const tracks = [];
  for (let t = 0; t < 9; t++) {
    assert.equal(view.getUint32(p), 0x4d54726b);
    const end = p + 8 + view.getUint32(p + 4);
    p += 8;
    let tick = 0;
    const entries = [];
    const active = new Set();
    while (p < end) {
      tick += variable();
      const status = file[p++];
      assert.ok(status >= 128);
      if (status === 255) {
        const type = file[p++];
        const length = variable();
        entries.push({ tick, status, type, data: [...file.slice(p, p + length)] });
        p += length;
      } else {
        const a = file[p++];
        const b = (status >> 4) === 12 ? 0 : file[p++];
        assert.ok(a < 128 && b < 128);
        if ((status >> 4) === 9) {
          assert.ok(!active.has(a), 'a retrigger must release the earlier pitch first');
          active.add(a);
        }
        if ((status >> 4) === 8) assert.ok(active.delete(a), 'orphan note-off');
        entries.push({ tick, status, a, b });
      }
    }
    assert.equal(p, end);
    assert.equal(active.size, 0);
    assert.equal(entries.at(-1).type, 47);
    tracks.push(entries);
  }
  assert.equal(p, file.length);
  return tracks;
}
const on = (events) => events.filter((e) => e.status >> 4 === 9);

test('SMF 1 contains conductor, GM drums, transposed chord, exact swing and loop boundary', () => {
  const p = createProject();
  p.bpm = 120;
  p.swing = 50;
  p.title = '夜'.repeat(48);
  p.tracks[5].tune = 2;
  const { lanes } = p.patterns[1];
  lanes[0][1] = createStep(0, { velocity: 1, ratchet: 3, note: 92 });
  lanes[5][0] = createStep(5, { note: 60, length: 8 });
  lanes[5][4] = createStep(5, { note: 60, length: 16 });
  const bytes = encodeMidi(p, 1, 'pattern', { loops: 2 });
  const tracks = inspect(bytes);
  assert.equal(decodeMidi(bytes).title, p.title);
  assert.deepEqual(tracks[0].find((e) => e.type === 0x51).data, [7, 161, 32]);
  assert.deepEqual(tracks[0].find((e) => e.type === 0x58).data, [4, 2, 24, 8]);
  assert.deepEqual(tracks[0].find((e) => e.type === 0x59).data, [253, 1]); // C minor
  for (const entries of tracks) assert.equal(entries.at(-1).tick, 7680);
  assert.deepEqual(on(tracks[1]).map((e) => e.tick), [360, 400, 440, 4200, 4240, 4280]);
  assert.ok(on(tracks[1]).every((e) => e.status === 0x99 && e.a === 36 && e.b === 127));
  assert.deepEqual(on(tracks[6]).slice(0, 3).map((e) => e.a), [62, 65, 69]);
  assert.ok(on(tracks[6]).every((e) => e.status === 0x91));
});

test('export respects mute, solo, chance, song order and input immutability', () => {
  const p = createProject();
  p.chain = [2, 3, 2];
  p.tracks[1].solo = p.tracks[2].solo = p.tracks[2].mute = true;
  for (let i = 0; i < 4; i++) p.patterns[2].lanes[i][0] = createStep(i);
  p.patterns[3].lanes[1][8] = createStep(1, { chance: 0 });
  const original = structuredClone(p);
  const a = encodeMidi(p, 0, 'song');
  const b = encodeMidi(p, 1, 'song');
  assert.deepEqual(a, b);
  assert.deepEqual(p, original);
  assert.deepEqual(inspect(a).map((entries) => on(entries).length), [0, 0, 2, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(decodeMidi(a).chain, [0, 1, 0]);
});

test('Pulseforge re-import recovers timing, collapsed triads and mixed ratchet counts', () => {
  for (const swing of [0, 1, 13, 37, 69, 70]) {
    const p = createProject();
    Object.assign(p, { scale: 'dorian', root: 11, bpm: 217, swing, chain: [0, 1, 0] });
    for (let track = 0; track < 8; track++) {
      const lane = p.patterns[0].lanes[track];
      for (let i = 0; i < 16; i++) lane[i] = createStep(track, { ratchet: 1 + (i + track) % 4, velocity: 92 / 127 });
    }
    p.patterns[1].lanes[6][1] = createStep(6, { length: 13, ratchet: 4, velocity: 1 });
    const { project: restored, warnings } = decodeMidiWithInfo(encodeMidi(p, 0, 'song'));
    assert.deepEqual(warnings, []);
    assert.deepEqual(restored.chain, p.chain);
    assert.equal(restored.bpm, p.bpm);
    assert.equal(restored.swing, swing);
    assert.equal(restored.root, p.root);
    assert.equal(restored.scale, p.scale);
    assert.deepEqual(restored.patterns, p.patterns);
  }
});

test('SMF 0 reads running status, velocity-zero note-offs, SysEx, programs, key and CC', () => {
  const file = smf([[
    0, 255, 0x59, 2, 2, 0, // D major
    0, 0xf0, 3, 0x7d, 0x03, 0xf7,
    0, 0xc3, 33, 0, 0xb3, 7, 80, 0, 10, 0,
    0, 0xd3, 1, 0, 0xe3, 0, 64,
    0, 0x93, 42, 127,
    48, 42, 0,
    0, 44, 80,
    24, 44, 0,
    0, 0x99, 35, 100, 0, 39, 80, 0, 46, 60, 0, 70, 90,
    24, 35, 0, 0, 39, 0, 0, 46, 0, 0, 70, 0,
    ...eot,
  ]]);
  const p = decodeMidi(file);
  assert.equal(p.bpm, 120);
  assert.equal(p.title, '导入的 MIDI');
  assert.equal(p.root, 2);
  assert.equal(p.scale, 'major');
  assert.equal(p.tracks[4].volume, 80 / 127);
  assert.equal(p.tracks[4].pan, -1);
  assert.deepEqual(p.patterns[0].lanes[4][0], createStep(4, { note: 42, velocity: 1, length: 2 }));
  assert.equal(p.patterns[0].lanes[4][2].note, 44);
  assert.deepEqual(p.patterns[0].lanes.slice(0, 4).map((row) => row[3].note), [36, 38, 42, 45]);
});

test('SMF 1 supports a subarray, FIFO pairing, first tempo and shared-channel sources', () => {
  const file = smf([
    [0, 255, 0x51, 3, 6, 0x1a, 0x80, 96, 255, 0x51, 3, 7, 161, 32, ...eot],
    [0, 0x90, 64, 92, 24, 64, 78, 24, 64, 0, 48, 64, 0, ...eot],
    [0, 0xc0, 14, ...note, ...eot],
  ]);
  const padded = new Uint8Array([0, ...file, 42]);
  const { project: p, warnings } = decodeMidiWithInfo(padded.subarray(1, -1));
  assert.equal(p.bpm, 150);
  assert.match(warnings.join(), /速度变化/);
  assert.equal(p.patterns[0].lanes[6][0].length, 2);
  assert.equal(p.patterns[0].lanes[6][1].length, 3);
  assert.equal(p.patterns[0].lanes[7][0].note, 60);
});

test('long inputs report 64-bar and 8-pattern truncation without allocating a sparse timeline', () => {
  const capped = decodeMidiWithInfo(smf([[...note, 255, 255, 255, 127, 255, 47, 0]]));
  assert.equal(capped.project.chain.length, 64);
  assert.match(capped.warnings.join(), /64/);
  const data = [];
  for (let i = 0; i < 9; i++) data.push(...(i ? [130, 104] : [0]), 0x90, 60 + i, 70, 24, 60 + i, 0);
  const unique = decodeMidiWithInfo(smf([[...data, ...eot]]));
  assert.deepEqual(unique.project.chain, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.match(unique.warnings.join(), /8 种/);
});

test('invalid headers, lengths, events, running status and unsupported timing fail safely', () => {
  const valid = smf([[...note, ...eot]]);
  for (let n = 0; n < valid.length; n++) assert.throws(() => decodeMidi(valid.subarray(0, n)), /MIDI/);
  for (const input of [
    new Uint8Array(4 * 1024 * 1024 + 1), new Uint8Array(16), [],
    smf([[...note, ...eot]], { format: 2 }),
    smf([[...note, ...eot]], { ppq: 0x8001 }),
    smf([[...note, ...eot]], { ppq: 0 }),
    smf([[0, 255, 0x51, 3, 0, 0, 0]]),
    smf([[0, 0x90, 0x80, 0, ...eot]]),
    smf([[0, 60, 70]]),
    smf([[0, 0x90, 60], [...note, ...eot]]),
    smf([[0, 0xf0, 255, 255, 255, 127]]),
    smf([[128, 128, 128, 128, 0, ...note]]),
    smf([[...note, 0, 0xff, 1, 0, 0, 64, 89]]),
    smf([[...eot]]),
  ]) assert.throws(() => decodeMidi(input), /MIDI/);
  for (const loops of [0, 9, 1.5, Infinity, NaN]) assert.throws(() => encodeMidi(createProject(), 0, 'song', { loops }));
  assert.throws(() => encodeMidi(createProject(), -1, 'pattern'));
  assert.throws(() => encodeMidi(createProject(), 0, 'other'));
});

test('silent projects retain all bars including trailing rests and validate after import', () => {
  const p = createProject();
  p.chain = Array(64).fill(7);
  const restored = decodeMidi(encodeMidi(p, 0, 'song'));
  assert.deepEqual(restored.chain, Array(64).fill(0));
  assert.deepEqual(validateProject(restored), restored);
});

test('more than eight variants can re-use the exported order without losing the ending', () => {
  const p = createProject();
  p.chain = Array.from({ length: 64 }, (_, i) => i % 8);
  for (const [i, bar] of p.patterns.entries()) {
    bar.lanes[4][0] = createStep(4, { note: 36 + i });
    bar.lanes[2][4] = createStep(2, { chance: 0.5 });
  }
  const bytes = encodeMidi(p, 0, 'song');
  const { project: decoded, warnings } = decodeMidiWithInfo(bytes);
  assert.deepEqual(decoded.chain, p.chain);
  assert.match(warnings.join(), /概率/);
  for (const [i, bar] of decoded.patterns.entries()) assert.equal(bar.lanes[4][0].note, 36 + i);
  const observed = on(inspect(bytes)[3]).length;
  const estimated = decoded.patterns.reduce((sum, bar) => sum + (bar.lanes[2][4]?.chance || 0) * 8, 0);
  assert.equal(estimated, observed);
});
