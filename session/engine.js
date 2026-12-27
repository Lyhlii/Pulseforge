// Standalone session playback. All audio comes from the embedded data.
(() => {
  'use strict';
  const MAX_BYTES = 32 * 1024 * 1024;
  const clamp = (x, max) => Math.min(max, Math.max(0, x));

  function unpack(src) {
    const comma = typeof src === 'string' ? src.indexOf(',') : -1;
    if (comma < 0 || comma > 150 || !/^data:[^,]*;base64$/i.test(src.slice(0, comma))) {
      throw Error('音频数据格式无效，请重新导入 MP3 或 WAV 文件。');
    }
    const length = src.length - comma - 1;
    const size = length * 0.75 - (src.endsWith('==') ? 2 : src.endsWith('=') ? 1 : 0);
    if (length % 4 || size <= 0 || size > MAX_BYTES) throw Error('音频数据不完整或超过 32 MiB。');
    // Keep atob's intermediate binary strings small, especially on mobile.
    const bytes = new Uint8Array(size);
    let dest = 0;
    for (let i = comma + 1; i < src.length; i += 262144) {
      const chunk = atob(src.slice(i, i + 262144));
      for (let j = 0; j < chunk.length; j++) bytes[dest++] = chunk.charCodeAt(j);
    }
    if (dest !== size) throw Error('音频数据不完整，请重新导入。');
    return bytes.buffer;
  }

  // Transparent below 0.75, with soft saturation when loud stems coincide.
  const ceiling = Float32Array.from({ length: 8193 }, (_, i) => {
    const x = (i - 4096) / 512;
    const d = Math.abs(x) - 0.75;
    return d <= 0 ? x : Math.sign(x) * (0.75 + 0.23 * Math.tanh(d / 0.23));
  });

  window.SessionEngine = class SessionEngine {
    #tracks;
    #stems;
    #update;
    #error;
    #ctx;
    #output;
    #buffers = new Map();
    #durations = new Map();
    #decode = Promise.resolve();
    #generation = 0;
    #offset = 0;
    #anchor = 0;
    #frame = 0;
    #voices = [];
    #closed = false;
    playing = false;
    loading = false;
    index = 0;

    constructor(tracks, mode, onUpdate = () => {}, onError = () => {}) {
      this.#tracks = tracks;
      this.#stems = mode === 'stems';
      this.#update = onUpdate;
      this.#error = onError;
    }

    get duration() {
      const length = i => this.#durations.get(i) ?? (+this.#tracks[i]?.duration || 0);
      if (!this.#stems) return length(this.index);
      return this.#tracks.reduce((max, _, i) => Math.max(max, length(i)), 0);
    }

    get time() {
      const elapsed = this.playing ? Math.max(0, this.#ctx.currentTime - this.#anchor) : 0;
      return clamp(this.#offset + elapsed, this.duration);
    }

    async #wake() {
      if (!this.#ctx || this.#ctx.state === 'closed') {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) throw Error('浏览器不支持 Web Audio，请使用新版浏览器。');
        const ctx = this.#ctx = new Context({ sampleRate: 44100 });
        this.#output = ctx.destination;
        if (this.#stems) {
          const pad = this.#output = ctx.createGain();
          pad.gain.value = 1 / 8;
          const limiter = ctx.createWaveShaper();
          limiter.curve = ceiling;
          pad.connect(limiter).connect(ctx.destination);
        }
        ctx.onstatechange = () => {
          if (this.playing && ctx.state !== 'running') {
            this.pause();
            this.#error('播放被设备中断，请再次点击播放。');
          }
        };
      }
      if (this.#ctx.state !== 'running') {
        let timer;
        try {
          await Promise.race([
            this.#ctx.resume(),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(Error('未能启动音频，请再次点击播放。')), 5000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      if (this.#ctx.state !== 'running') throw Error('请再次点击播放以启用音频。');
    }

    // Bound peak decode memory to one compressed track plus the active PCM.
    // A new selection invalidates old requests, even if decoding is in flight.
    async #prepare(ticket) {
      const ids = this.#stems ? this.#tracks.map((_, i) => i) : [this.index];
      let total = 0;
      for (const i of ids) {
        if (ticket !== this.#generation) return;
        let buffer = this.#buffers.get(i);
        if (!buffer) {
          try {
            buffer = await this.#ctx.decodeAudioData(unpack(this.#tracks[i].src));
          } catch {
            throw Error('第 ' + (i + 1) + ' 条音频无法解码，请检查 MP3 或 WAV 文件。');
          }
          if (ticket !== this.#generation) return;
          if (buffer.numberOfChannels > 2 || !buffer.length || buffer.duration > 360.001) {
            throw Error('第 ' + (i + 1) + ' 条音频应为单声道或立体声，时长不超过 6 分钟。');
          }
        }
        total += buffer.duration;
        if (total > 720.001) throw Error('分轨累计时长不能超过 12 分钟。');
        this.#durations.set(i, buffer.duration);
        this.#buffers.set(i, buffer);
      }
    }

    async play() {
      if (this.#closed || this.playing || this.loading) return;
      if (!this.#tracks.length) return this.#error('请先添加音频。');
      const ticket = ++this.#generation;
      if (this.#offset >= this.duration) this.#offset = 0;
      this.loading = true;
      try {
        // Request audio focus synchronously during the original gesture.
        const ready = this.#wake();
        this.#update();
        await ready;
        if (ticket !== this.#generation) return;
        const job = this.#decode.then(() => this.#prepare(ticket));
        this.#decode = job.catch(() => {});
        await job;
        if (ticket !== this.#generation) return;
        this.loading = false;
        if (this.#ctx.state !== 'running') throw Error('音频被中断，请再次点击播放。');
        if (this.#offset >= this.duration) this.#offset = 0;
        this.#start(ticket);
      } catch (error) {
        if (ticket !== this.#generation) return;
        this.#halt();
        this.#update();
        this.#error(error instanceof DOMException ? '音频启动失败，请重试。' : error.message);
      }
    }

    #start(ticket) {
      const ctx = this.#ctx;
      let last;
      for (const [i, buffer] of this.#buffers) {
        // Shorter stems end in silence, including after a seek past their end.
        if (buffer.duration <= this.#offset) continue;
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        const gate = ctx.createGain();
        source.buffer = buffer;
        source.connect(gain).connect(gate).connect(this.#output);
        const voice = { i, source, gain, gate };
        this.#voices.push(voice);
        if (!last || buffer.duration > last.source.buffer.duration) last = voice;
      }
      if (!last) throw Error('没有可播放的音频。');
      this.sync();
      this.#anchor = ctx.currentTime + 0.018;
      for (const { source, gate } of this.#voices) {
        if (this.#offset > 0) {
          gate.gain.setValueAtTime(0, this.#anchor);
          gate.gain.linearRampToValueAtTime(1, this.#anchor + 0.004);
        }
        source.start(this.#anchor, this.#offset);
      }
      last.source.onended = () => {
        if (ticket !== this.#generation) return;
        this.#offset = this.duration;
        this.#halt();
        if (!this.#stems && this.index + 1 < this.#tracks.length) this.select(this.index + 1, true);
        else this.#update();
      };
      this.playing = true;
      let previous = -Infinity;
      const paint = now => {
        if (ticket !== this.#generation) return;
        this.#frame = requestAnimationFrame(paint);
        if (now - previous >= 32) {
          previous = now;
          this.#update();
        }
      };
      paint(performance.now());
    }

    sync() {
      const solo = this.#stems && this.#tracks.some(t => t.solo);
      for (const voice of this.#voices) {
        const t = this.#tracks[voice.i];
        const value = t.mute || (solo && !t.solo) ? 0 : clamp(t.volume ?? 1, 1);
        if (voice.level === value) continue;
        const param = voice.gain.gain;
        if (voice.level === undefined) param.value = value;
        else param.setTargetAtTime(value, this.#ctx.currentTime, 0.006);
        voice.level = value;
      }
    }

    #halt() {
      ++this.#generation;
      this.loading = this.playing = false;
      cancelAnimationFrame(this.#frame);
      for (const { source, gate } of this.#voices) {
        source.onended = null;
        const now = this.#ctx.currentTime;
        const fade = now > this.#anchor && this.#ctx.state === 'running';
        if (fade) {
          const level = gate.gain.value;
          gate.gain.cancelScheduledValues(now);
          gate.gain.setValueAtTime(level, now);
          gate.gain.linearRampToValueAtTime(0, now + 0.005);
        }
        try { source.stop(fade ? now + 0.005 : now); } catch { source.disconnect(); }
      }
      this.#voices = [];
    }

    pause() {
      if (this.#closed) return;
      this.#offset = this.time;
      this.#halt();
      this.#update();
    }

    stop() {
      if (this.#closed) return;
      this.#halt();
      this.#offset = 0;
      this.#update();
    }

    seek(seconds) {
      if (this.#closed || !Number.isFinite(seconds)) return;
      const resume = this.playing;
      this.#offset = clamp(seconds, this.duration);
      if (resume || this.#offset >= this.duration) this.#halt();
      if (resume && this.#offset < this.duration) return this.play();
      this.#update();
    }

    select(index, autoplay = false) {
      if (this.#closed || !Number.isInteger(index) || !this.#tracks[index]) return;
      if (!this.#stems) {
        this.#halt();
        this.#offset = 0;
        if (index !== this.index) this.#buffers.clear();
      }
      this.index = index;
      if (autoplay && !this.playing && !this.loading) return this.play();
      this.#update();
    }

    destroy() {
      if (this.#closed) return;
      this.#closed = true;
      this.#halt();
      this.#buffers.clear();
      this.#durations.clear();
      if (this.#ctx) {
        this.#ctx.onstatechange = null;
        if (this.#ctx.state !== 'closed') this.#ctx.close().catch(() => {});
      }
    }
  };
})();
