import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { editor, listener } from './build.mjs';

const { audio, image, MiB, budget, embed } = SessionFiles;
function tinyWav() {
  const file = Buffer.alloc(44 + 16000);
  file.write('RIFF');
  file.writeUInt32LE(file.length - 8, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(8000, 24);
  file.writeUInt32LE(16000, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(16000, 40);
  return file;
}

test('WAV reader checks format, size, channels and duration before decoding', () => {
  const wav = tinyWav();
  assert.deepEqual(audio(wav,'track.wav'), { duration:1, mime:'audio/wav' });
  assert.throws(() => audio(wav,'track.mp3'));
  assert.throws(() => audio(wav.subarray(0,128),'track.wav'));
  wav.writeUInt16LE(3,22);
  assert.throws(() => audio(wav,'track.wav'));
});

test('WAVE_FORMAT_EXTENSIBLE accepts PCM and float subtypes with consistent channel and sample metadata', () => {
  function extended(codec, bits, valid = bits) {
    const stride = 2 * bits / 8;
    const file = Buffer.alloc(68 + 48000 * stride);
    tinyWav().copy(file, 0, 0, 36);
    file.writeUInt32LE(file.length - 8, 4);
    file.writeUInt32LE(40, 16);
    file.writeUInt16LE(0xfffe, 20);
    file.writeUInt16LE(2, 22);
    file.writeUInt32LE(48000, 24);
    file.writeUInt32LE(48000 * stride, 28);
    file.writeUInt16LE(stride, 32);
    file.writeUInt16LE(bits, 34);
    file.writeUInt16LE(22, 36);
    file.writeUInt16LE(valid, 38);
    file.writeUInt32LE(3, 40);
    file.writeUInt32LE(codec, 44);
    file.write('00001000800000aa00389b71', 48, 'hex');
    file.write('data', 60);
    file.writeUInt32LE(file.length - 68, 64);
    return file;
  }
  for (const file of [extended(1,16), extended(1,24), extended(1,32,24), extended(3,32)]) {
    assert.deepEqual(audio(file,'mix.wav'), { duration:1, mime:'audio/wav' });
  }
  for (const file of [extended(2,16), extended(3,16), extended(1,16,24), extended(3,32,24)]) {
    assert.throws(() => audio(file,'bad.wav'), /WAV/);
  }
  for (const [at,value] of [[16,39],[36,21],[36,23],[40,1],[59,0]]) {
    const file = extended(1,16);
    file[at] = value;
    assert.throws(() => audio(file,'bad.wav'), /WAV/);
  }
});

test('MPEG-1 layer III framing tolerates VBR and detects truncation', () => {
  const a = Buffer.alloc(417);
  const b = Buffer.alloc(522);
  a.writeUInt32BE(0xfffb9000);
  b.writeUInt32BE(0xfffba000);
  const data = Buffer.concat([a,b]);
  assert.deepEqual(audio(data,'song.MP3'), { duration:2304/44100, mime:'audio/mpeg' });
  assert.throws(() => audio(data.subarray(0,900),'song.mp3'));
});

test('rejects spoofed images, oversized dimensions and invalid budgets', () => {
  assert.throws(() => image(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')));
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000200000002000','hex');
  assert.throws(() => image(png), /像素/);
  const track = {size:MiB, duration:90};
  budget('stems',Array(8).fill(track));
  budget('playlist',Array(10).fill(track));
  assert.throws(() => budget('playlist',Array(11).fill(track)), /最多/);
  assert.throws(() => budget('stems',Array(9).fill(track)), /最多/);
  assert.throws(() => budget('stems',Array(8).fill({...track,duration:91})), /12/);
  assert.throws(() => budget('playlist',Array(10).fill({...track,duration:271})), /45/);
  assert.throws(() => budget('playlist',Array(3).fill({...track,size:24*MiB})), /64/);
});

test('listener embeds user text as inert JSON and leaves source audio bytes intact', async () => {
  const title = '</script><img src=x>$&';
  const src = 'data:audio/wav;base64,' + tinyWav().toString('base64');
  const track = { name:title, src, volume:1, mute:false, solo:true, duration:1, size:16044 };
  const html = embed(await listener(), {title, artist:title, cover:'', mode:'playlist', tracks:[track]});
  const raw = html.match(/<script[^>]*id="packet"[^>]*>([\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(raw, /[<>&]/);
  const data = JSON.parse(raw);
  assert.equal(data.title,title);
  assert.equal(data.artist,title);
  assert.equal(data.tracks[0].name,title);
  assert.equal(data.tracks[0].src,src);
  assert.equal(data.tracks[0].solo,false);
  assert.ok(!html.includes('id="files"'));
});

test('all executable scripts are pinned by the CSP, including inherited preview policy', async () => {
  const player = await listener();
  const studio = await editor(player);
  for (const [html,content] of [[player,player],[studio,studio+player]]) {
    const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    assert.match(policy, /default-src 'none'/);
    for (const [,script] of content.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const digest = createHash('sha256').update(script).digest('base64');
      assert.ok(policy.includes("'sha256-" + digest + "'"));
    }
  }
});
