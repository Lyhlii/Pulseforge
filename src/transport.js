import { eventsForStep, stepTime } from './events.js';
import { isAudible } from './model.js';
import { createMix } from './mix.js';
import { trigger } from './synth.js';

const LOOKAHEAD = 0.096;
const START_DELAY = 0.045; // Allow for cold drum-buffer and wavetable generation.
const EPS = 1e-8;

const browser = {
  open() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) throw new Error('浏览器不支持 Web Audio，请使用新版浏览器。');
    return new Context({ latencyHint: 'interactive' });
  },
  createMix,
  trigger,
  defer: (fn, ms) => setTimeout(fn, ms),
  cancel: id => clearTimeout(id),
};

// Anchor a (possibly fractional) step to the audio clock. Swing never moves
// an eighth-note boundary, so even after a long stall we can seek in O(1).
function timeline({ bpm, swing }, when, phase) {
  const time = i => stepTime(i, bpm, swing);
  const whole = Math.floor(phase);
  const base = time(whole);
  // Subtract score times first. Even a late song step then lands exactly on
  // its requested start time when the context's own clock is near zero.
  const anchor = when - (phase - whole) * (time(whole + 1) - base);
  const at = i => anchor + (time(i) - base);
  return {
    bpm, swing, at,
    phaseAt(now) {
      const elapsed = (now - anchor) + base;
      if (elapsed <= 0) return 0;
      let i = 2 * Math.floor(elapsed * bpm / 30);
      if (now >= at(i + 1)) i++;
      return i + (now - at(i)) / (time(i + 1) - time(i));
    },
  };
}

function position({ project, patternIndex, mode }, index) {
  const barIndex = Math.floor(index / 16);
  const chainIndex = mode === 'song' ? barIndex % project.chain.length : 0;
  return {
    stepIndex: index % 16, barIndex, chainIndex,
    patternIndex: mode === 'song' ? project.chain[chainIndex] : patternIndex,
  };
}

// The display follows the sound reaching the output, not the lookahead.
function audibleTime(ctx, now) {
  const stamp = ctx.getOutputTimestamp?.().contextTime;
  if (stamp > 0 && stamp <= now && now - stamp < 0.5) return stamp;
  return now - Math.min(0.25, (ctx.baseLatency || 0) + (ctx.outputLatency || 0));
}

// Mixer controls change downstream of a voice. Keep those voices in place
// while dragging e.g. master volume, even if a new project object is used.
function voiceKey(project, event, when) {
  const { track, note, velocity, length, seed } = event;
  const { tune, tone, decay } = project.tracks[track];
  return [when, track, note, velocity, length, seed, tune, tone, decay,
    project.root, project.scale].join('/');
}

export class Transport {
  #engine;
  #getState;
  #onStep;
  #onStop;
  #onEnd;
  #onError;
  #ctx = null;
  #mix = null;
  #playing = false;
  #destroyed = false;
  #epoch = 0;
  #timer = null;
  #clock = null;
  #phase = 0;
  #lastStep = -1;
  #start = 0;
  #until = 0;
  #dirty = false;
  #voices = new Set();

  constructor({ getState, onStep, onStop, onEnd, onError }, engine = browser) {
    this.#engine = engine;
    this.#getState = getState;
    this.#onStep = onStep;
    this.#onStop = onStop;
    this.#onEnd = onEnd;
    this.#onError = onError;
  }

  get playing() { return this.#playing; }
  get analyser() { return this.#mix?.analyser ?? null; }

  async #wake() {
    // Both open and resume must run in the original user gesture.
    if (!this.#ctx || this.#ctx.state === 'closed') this.#ctx = this.#engine.open();
    const ctx = this.#ctx;
    if (ctx.state !== 'running') await ctx.resume();
    if (ctx.state !== 'running') throw new Error('无法启动音频，请再次点击播放。');
  }

  async play() {
    if (this.#destroyed || this.#playing) return;
    this.#playing = true;
    const epoch = this.#epoch;
    try {
      await this.#wake();
      if (epoch !== this.#epoch) return;
      const { project } = this.#getState();
      this.#mix ??= this.#engine.createMix(this.#ctx, project);
      this.#start = this.#ctx.currentTime + START_DELAY;
      this.#until = this.#start;
      this.#clock = timeline(project, this.#start, this.#phase);
      this.#tick();
    } catch (error) {
      if (epoch === this.#epoch) this.#fail(error);
    }
  }

  async seek(step) {
    if (this.#destroyed) return;
    const state = this.#getState();
    const bars = state.mode === 'song' ? state.project.chain.length : 1;
    if (!Number.isInteger(step) || step < 0 || step >= bars * 16) {
      throw new RangeError('播放位置超出范围。');
    }

    const resume = this.#playing;
    this.#silence();
    this.#phase = this.#lastStep = step;
    // Start in this gesture. A newer seek or stop can supersede an async
    // device resume, in which case it also owns the displayed position.
    const epoch = this.#epoch;
    if (resume) await this.play();
    if (epoch === this.#epoch) this.#onStep(position(state, step));
  }

  #sound(project, event, when, key = null) {
    const output = this.#mix.inputs[event.track];
    const cleanup = this.#engine.trigger(this.#ctx, output, project, event, when);
    // Voices self-release. Retain the handles only through the longest tail,
    // for cancelling pending attacks after edits and fading active notes.
    if (cleanup) this.#voices.add({ when, cleanup, key, end: when + event.length + 2 });
  }

  #prune(now) {
    for (const voice of this.#voices) {
      if (voice.end < now) this.#voices.delete(voice);
    }
  }

  async preview(track, step) {
    if (this.#destroyed || !step) return;
    const epoch = this.#epoch;
    try {
      await this.#wake();
      if (epoch !== this.#epoch) return;
      const { project } = this.#getState();
      if (!isAudible(project, track)) return;
      this.#mix ??= this.#engine.createMix(this.#ctx, project);
      this.#prune(this.#ctx.currentTime);
      this.#sound(project, {
        track, note: step.note, velocity: step.velocity, offset: 0,
        length: step.length * 15 / project.bpm, seed: track + 1,
      }, this.#ctx.currentTime + 0.005);
    } catch (error) {
      if (epoch === this.#epoch) this.#fail(error);
    }
  }

  sync() {
    if (!this.#mix) return;
    try {
      this.#mix.update(this.#getState().project);
      this.#dirty = this.#playing;
    } catch (error) {
      this.#fail(error);
    }
  }

  #revise(project, now) {
    // Coalesce rapidly repeated edits. Leave one render quantum plus a
    // safety margin untouched so that notes already hitting the DAC survive.
    const edge = Math.max(this.#start, now, Math.min(this.#until, now + 0.008));
    const pending = new Map();
    for (const voice of this.#voices) {
      if (voice.key && voice.when >= edge - EPS) pending.set(voice.key, voice);
    }
    const clock = this.#clock;
    if (clock.bpm !== project.bpm || clock.swing !== project.swing) {
      this.#clock = timeline(project, edge, clock.phaseAt(edge));
    }
    this.#until = edge;
    this.#dirty = false;
    return pending;
  }

  #schedule(state, now) {
    const pending = this.#dirty ? this.#revise(state.project, now) : null;
    const clock = this.#clock;
    const from = Math.max(now, this.#until);
    const to = now + LOOKAHEAD;
    // Half-open windows also split ratchets correctly. Never replay a
    // backlog in a burst after the main thread has been blocked.
    for (let i = Math.floor(clock.phaseAt(from) + EPS); clock.at(i) < to - EPS; i++) {
      const { patternIndex, stepIndex, barIndex } = position(state, i);
      if (barIndex >= (state.endBar ?? Infinity)) break;
      const events = eventsForStep(state.project, patternIndex, stepIndex, barIndex);
      for (const event of events) {
        const when = clock.at(i) + event.offset;
        if (when < from - EPS || when >= to - EPS) continue;
        const key = voiceKey(state.project, event, when);
        if (!pending?.delete(key)) this.#sound(state.project, event, when, key);
      }
    }
    // Future attacks not found in the edited score have become stale.
    if (pending) {
      for (const voice of pending.values()) {
        voice.cleanup();
        this.#voices.delete(voice);
      }
    }
    this.#until = to;
  }

  #tick = () => {
    this.#timer = null;
    try {
      if (this.#ctx.state !== 'running') {
        this.pause();
        this.#onError(new Error('音频被设备中断，按播放键继续。'));
        return;
      }
      const now = this.#ctx.currentTime;
      const state = this.#getState();
      this.#prune(now);
      this.#schedule(state, now);
      const heard = audibleTime(this.#ctx, now);
      const current = heard < this.#start - EPS
        ? -1 : Math.floor(this.#clock.phaseAt(heard) + EPS);
      // The standalone player can finish a pass without scheduling a new attack.
      if (current >= (state.endBar ?? Infinity) * 16) {
        this.stop();
        this.#onEnd?.();
        return;
      }
      const next = current === -1 ? this.#start : this.#clock.at(current + 1);
      const wait = (next - heard) * 1000;
      this.#timer = this.#engine.defer(this.#tick, Math.min(20, Math.max(4, wait)));
      if (current > this.#lastStep) {
        this.#lastStep = current;
        this.#onStep(position(state, current));
      }
    } catch (error) {
      this.#fail(error);
    }
  };

  #silence() {
    this.#epoch++;
    this.#playing = false;
    this.#clock = null;
    this.#dirty = false;
    if (this.#timer !== null) this.#engine.cancel(this.#timer);
    this.#timer = null;
    for (const voice of this.#voices) voice.cleanup(0.01);
    this.#voices.clear();
    this.#mix?.dispose();
    this.#mix = null;
  }

  pause() {
    if (!this.#playing) return;
    if (this.#clock && this.#ctx.currentTime > this.#start) {
      this.#phase = this.#clock.phaseAt(this.#ctx.currentTime);
    }
    this.#silence();
  }

  stop() {
    if (this.#destroyed) return;
    this.#silence();
    this.#phase = 0;
    this.#lastStep = -1;
    this.#onStop();
  }

  #fail(error) {
    this.stop();
    this.#onError(error);
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#silence();
    if (this.#ctx && this.#ctx.state !== 'closed') this.#ctx.close().catch(this.#onError);
    this.#ctx = null;
  }
}
