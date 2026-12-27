// Shared by the editor and the command-line demo. No browser APIs required.
globalThis.SessionFiles = (() => {
  const MiB = 1024 * 1024;
  const read = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (bytes, i, n = 4) => String.fromCharCode(...bytes.subarray(i, i + n));
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const clean = (s, max = 60) => Array.from(String(s).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').trim()).slice(0, max).join('');
  const limit = mode => mode === 'playlist' ? 10 : 8;
  function budget(mode, tracks) {
    check(tracks.length <= limit(mode), mode === 'playlist' ? '歌单最多收录 10 首歌' : '分轨最多同时播放 8 路');
    check(tracks.reduce((n,t) => n + t.size, 0) <= 64 * MiB, '音频合计不能超过 64 MiB');
    const minutes = mode === 'playlist' ? 45 : 12;
    check(tracks.reduce((n,t) => n + t.duration, 0) <= minutes * 60, '所有音频时长相加不能超过 ' + minutes + ' 分钟');
  }
  function wav(bytes) {
    const issue = '请使用完整的单声道或立体声 PCM 或浮点 WAV';
    const view = read(bytes);
    check(tag(bytes, 0) === 'RIFF' && tag(bytes, 8) === 'WAVE' && view.getUint32(4, true) + 8 === bytes.length, issue);
    let bps, size;
    for (let i = 12; i + 8 <= bytes.length;) {
      const id = tag(bytes, i);
      const n = view.getUint32(i + 4, true);
      i += 8;
      check(i + n <= bytes.length, issue);
      if (id === 'fmt ') {
        check(!bps && n >= 16, issue);
        let format = view.getUint16(i, true);
        const channels = view.getUint16(i + 2, true);
        const rate = view.getUint32(i + 4, true);
        const bits = view.getUint16(i + 14, true);
        check(channels >= 1 && channels <= 2 && rate >= 8000 && rate <= 96000, issue);
        if (format === 0xfffe) {
          // WAVE_FORMAT_EXTENSIBLE stores the codec in a 16-byte subtype GUID.
          // Check the entire GUID, not just its PCM / IEEE float tag.
          check(n >= 40, issue);
          const extra = view.getUint16(i + 16, true);
          const validBits = view.getUint16(i + 18, true) || bits;
          const mask = view.getUint32(i + 20, true);
          check(extra >= 22 && extra + 18 <= n && validBits <= bits, issue);
          check(!mask || mask.toString(2).split('1').length - 1 === channels, issue);
          format = view.getUint32(i + 24, true);
          const suffix = [0,0,16,0,128,0,0,170,0,56,155,113];
          check(suffix.every((value,j) => bytes[i + 28 + j] === value), issue);
          check(format !== 3 || validBits === 32, issue);
        }
        check((format === 1 && [8,16,24,32].includes(bits)) || (format === 3 && bits === 32), issue);
        bps = channels * rate * bits / 8;
        check(view.getUint32(i + 8, true) === bps && view.getUint16(i + 12, true) === channels * bits / 8, issue);
      }
      if (id === 'data') {
        check(!size && n, issue);
        size = n;
      }
      i += n + (n & 1);
    }
    check(bps && size, issue);
    return size / bps;
  }
  // Walk the actual frames, including VBR streams. Do not trust duration tags.
  function mp3(bytes) {
    const issue = '请使用完整的标准 MP3 文件';
    const view = read(bytes);
    let i = 0, rate = 0, samples = 0;
    if (tag(bytes, 0, 3) === 'ID3') {
      check(bytes.length >= 10 && bytes.slice(6,10).every(n => n < 128), issue);
      i = 10 + bytes.slice(6,10).reduce((n,b) => n * 128 + b, 0);
      if (tag(bytes, i, 3) === '3DI') i += 10;
    }
    const v1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
    const v2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
    const end = bytes.length - (tag(bytes, bytes.length - 128, 3) === 'TAG' ? 128 : 0);
    while (i + 4 <= end) {
      const h = view.getUint32(i);
      const version = (h >>> 19) & 3;
      const hz = [44100,48000,32000][(h >>> 10) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      const kbps = (version === 3 ? v1 : v2)[(h >>> 12) & 15];
      check(h >>> 21 === 2047 && version !== 1 && ((h >>> 17) & 3) === 1 && kbps && hz && (!rate || rate === hz), issue);
      rate = hz;
      samples += version === 3 ? 1152 : 576;
      i += Math.floor((version === 3 ? 144000 : 72000) * kbps / hz) + ((h >>> 9) & 1);
    }
    check(i === end && samples > 0, issue);
    return samples / rate;
  }
  function audio(bytes, filename) {
    check(bytes.length >= 32 && bytes.length <= 32 * MiB, '单个音频不能超过 32 MiB，也不能为空');
    check(/\.(wav|mp3)$/i.test(filename), '请选择 MP3 或 WAV 文件');
    const isWave = /\.wav$/i.test(filename);
    const duration = isWave ? wav(bytes) : mp3(bytes);
    check(duration > 0 && duration <= 360.2, '单个音频不能超过 6 分钟');
    return { duration, mime: isWave ? 'audio/wav' : 'audio/mpeg' };
  }
  function image(bytes) {
    check(bytes.length >= 24 && bytes.length <= 5 * MiB, '封面不能超过 5 MiB，也不能为空');
    const view = read(bytes);
    let width, height, mime;
    if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && tag(bytes,12) === 'IHDR') {
      mime = 'image/png';
      width = view.getUint32(16);
      height = view.getUint32(20);
    } else if (view.getUint16(0) === 0xffd8) {
      mime = 'image/jpeg';
      for (let i = 2; i + 9 <= bytes.length && bytes[i] === 255;) {
        const marker = bytes[i + 1];
        if ([192,193,194].includes(marker)) {
          height = view.getUint16(i + 5);
          width = view.getUint16(i + 7);
          break;
        }
        if (marker === 218 || marker === 217) break;
        i += marker === 255 ? 1 : 2 + view.getUint16(i + 2);
      }
    }
    check(width && height, '请使用有效的 JPG 或 PNG 封面');
    check(width <= 8192 && height <= 8192 && width * height <= 16_000_000, '封面请缩小至 1600 万像素以内，长边不超过 8192 像素');
    return mime;
  }
  function json(value) {
    return JSON.stringify(value).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  }
  function embed(template, data) {
    const { title, artist, cover, mode, tracks } = data;
    check(tracks.length > 0, '请先添加音频');
    budget(mode, tracks);
    const packet = {
      title: clean(title) || clean(tracks[0].name) || '未命名作品', artist: clean(artist), cover, mode,
      tracks: tracks.map(({name, src, duration, volume, mute, solo},i) => ({
        name: clean(name) || '音频 ' + (i + 1), src, duration, volume,
        mute: mode === 'stems' && mute, solo: mode === 'stems' && solo,
      })),
    };
    return template.replace('@@SESSION_DATA@@', () => json(packet));
  }
  return { audio, image, MiB, budget, clean, limit, embed, json, check };
})();
