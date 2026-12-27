import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, createStep } from '../src/model.js';
import { encodeWav, renderWav, wavInfo } from '../src/render.js';

function audioBuffer(...planes) {
  return {
    numberOfChannels: planes.length,
    sampleRate: 48000,
    length: planes[0].length,
    getChannelData: (index) => planes[index],
  };
}

test('PCM stereo WAV has a canonical header and interleaved little-endian samples', async () => {
  const left = Float32Array.of(0, -0.5, 1, -2);
  const right = Float32Array.of(0.5, -1, 0, 3);
  const wav = encodeWav(audioBuffer(left, right));
  assert.equal(wav.type, 'audio/wav');
  assert.equal(wav.size, 44 + 4 * left.length);
  const bytes = Buffer.from(await wav.arrayBuffer());
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(bytes.readUInt32LE(16), 16);
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt32LE(24), 48000);
  assert.equal(bytes.readUInt32LE(28), 192000);
  assert.equal(bytes.readUInt16LE(32), 4);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString('ascii', 36, 40), 'data');
  assert.equal(bytes.readUInt32LE(40), 16);
  const pcm = Array.from({ length: 8 }, (_, i) => bytes.readInt16LE(44 + i * 2));
  assert.deepEqual(pcm, [0, 16384, -16384, -32768, 32767, 0, -32768, 32767]);
  assert.equal(left[3], -2);
  assert.equal(right[3], 3);
});

test('mono encoder writes silent samples for non-finite graph output', async () => {
  const buffer = audioBuffer(Float32Array.of(0.25, NaN, Infinity, -Infinity, -0.25));
  const pcm = Buffer.from(await encodeWav(buffer).arrayBuffer());
  assert.equal(pcm.length, 54);
  assert.equal(pcm.readUInt16LE(22), 1);
  assert.equal(pcm.readUInt32LE(28), 96000);
  assert.equal(pcm.readUInt16LE(32), 2);
  assert.equal(pcm.readUInt32LE(40), 10);
  assert.deepEqual(Array.from({ length: 5 }, (_, i) => pcm.readInt16LE(44 + 2 * i)),
    [8192, 0, 0, 0, -8192]);
});

test('invalid buffers are rejected before allocating any output', () => {
  assert.throws(() => encodeWav(audioBuffer([], [])), /长度/);
  assert.throws(() => encodeWav(audioBuffer([1], [], [])), /声道/);
  assert.throws(() => encodeWav(audioBuffer([1], [1, 2])), /长度/);
  assert.throws(() => encodeWav({ ...audioBuffer([1]), sampleRate: NaN }), /采样率/);
  assert.throws(() => encodeWav({ length: 2 ** 31 }), /长度/);
});

test('frame count is rounded once, including song order, swing and repeated loops', () => {
  const project = createProject();
  project.bpm = 137;
  project.swing = 70;
  project.chain = [1, 2, 3, 5, 5, 0, 6];
  const options = { loops: 5, sampleRate: 48000 };
  const frames = Math.round(240 / 137 * 5 * 7 * 48000);
  assert.deepEqual(wavInfo(project, 1, 'song', options), {
    frames, sampleRate: 48000, seconds: frames / 48000, bytes: 44 + 4 * frames,
  });
  assert.equal(wavInfo(project, 1, 'pattern', options).frames, Math.round(240 / 137 * 5 * 48000));
  assert.equal(wavInfo(project, 1, 'pattern').sampleRate, 44100);
});

test('optional tails account for sustained notes, echo, muted tracks and probability', () => {
  const project = createProject();
  project.bpm = 120;
  project.chain = [1, 0];
  const options = { tail: true, loops: 2, sampleRate: 48000 };
  const note = createStep(6, { length: 16, ratchet: 3 });
  project.patterns[0].lanes[6][15] = note;
  const duration = () => wavInfo(project, 1, 'song', options).seconds;
  // Four bars, starting the last note 1/8 s before the end. Include two
  // seconds of sustain, two seconds of release and seven 375 ms echo taps.
  assert.equal(duration(), 8 - 0.125 + 2 + 2 + 7 * 0.375);
  project.tracks[6].send = 0;
  assert.equal(duration(), 8 - 0.125 + 2 + 2);
  project.tracks[6].mute = true;
  assert.equal(duration(), 8);
  project.tracks[6].mute = false;
  note.chance = 0;
  assert.equal(duration(), 8);
});

test('unsafe options and allocations fail before touching Web Audio', async () => {
  const p = createProject();
  for (const loops of [0, 9, 1.2, NaN, '3']) {
    assert.throws(() => wavInfo(p, 0, 'song', { loops }), /循环次数/);
  }
  for (const sampleRate of [0, 7999, 96001, 44100.1, Infinity]) {
    assert.throws(() => wavInfo(p, 0, 'pattern', { sampleRate }), /采样率/);
  }
  assert.throws(() => wavInfo(p, 0, 'unknown'), /导出/);
  assert.throws(() => wavInfo(p, 8, 'pattern'), /编号/);
  assert.throws(() => wavInfo(p, 0, 'song', { tail: 1 }), /尾音/);
  await assert.rejects(renderWav(p, 0, 'song', { onProgress: 1 }), /回调/);
  await assert.rejects(renderWav(p, 0, 'song', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  p.chain = Array(64).fill(0);
  p.bpm = 40;
  await assert.rejects(renderWav(p, 0, 'song', { loops: 8 }), /长度/);
  p.bpm = 240;
  p.patterns[0].lanes.forEach((lane, i) => lane.fill(createStep(i, { ratchet: 4 })));
  await assert.rejects(renderWav(p, 0, 'song'), /音符过多/);
});
