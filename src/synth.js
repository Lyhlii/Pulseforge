import { chordNotes } from './events.js';

const TAU = 2 * Math.PI;
const pitch = semitones => 2 ** (semitones / 12);
const hz = note => 440 * pitch(note - 69);
const banks = new WeakMap();

// Each context owns native resources. In particular, rendering an offline
// project must not populate the live synth's cache with offline audio nodes.
function bankFor(ctx) {
  if (!banks.has(ctx)) banks.set(ctx, { drums: new Map(), waves: new Map() });
  return banks.get(ctx);
}

// Deterministic noise through one-pole high- and low-pass filters.
function noiseBand(rate, low, high, seed) {
  const hp = 1 - Math.exp(-TAU * low / rate);
  const lp = 1 - Math.exp(-TAU * high / rate);
  let lowState = 0;
  let highState = 0;
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const white = seed / 0x80000000;
    lowState += hp * (white - lowState);
    highState += lp * (white - lowState - highState);
    return highState;
  };
}

// Integrate an exponentially falling frequency rather than multiplying a
// moving frequency by time, which would undershoot the pitch of the drum.
function skin(t, base, drop, tau) {
  return Math.sin(TAU * (base * t + drop * tau * (1 - Math.exp(-t / tau))));
}

const drumDesigns = [
  // Kick. A short filtered beater excites a pitched, saturating membrane.
  (rate, tune, tone, decay, seed) => {
    const click = noiseBand(rate, 1300, 3400 + 7600 * tone, seed);
    return {
      duration: 0.21 + 0.67 * decay ** 1.5,
      peak: 0.78,
      sample: t => Math.tanh(
        1.75 * skin(t, 51 * tune, (72 + 128 * tone) * tune, 0.021)
        + (t < 0.05 ? (0.25 + 1.2 * tone) * click() * Math.exp(-t * 255) : 0),
      ),
    };
  },
  // Snare. Staggered wire bursts give the crack a slight clap texture.
  (rate, tune, tone, decay, seed) => {
    const wires = noiseBand(rate, 850 * tune, 3300 + 9500 * tone, seed);
    return {
      duration: 0.13 + 0.37 * decay ** 1.4,
      peak: 0.60,
      sample(t) {
        const head = skin(t, 184 * tune, 93 * tune, 0.009)
          + 0.44 * Math.sin(TAU * 331 * tune * t);
        const rattle = 0.6 + 0.75 * Math.exp(-150 * (t % 0.0105)) * Math.exp(-35 * t);
        return Math.tanh(0.95 * head * Math.exp(-26 * t)
          + (1.55 + tone) * wires() * rattle);
      },
    };
  },
  // Hat. Short, inharmonic metallic modes riding above the noise floor.
  (rate, tune, tone, decay, seed) => {
    const air = noiseBand(rate, 4600 + 5400 * tone, 6200 + 10300 * tone, seed);
    const modes = [5333, 7229, 9511, 12049].map(f => f * tune).filter(f => f < rate * 0.46);
    return {
      duration: 0.035 + 0.465 * decay ** 2.5,
      peak: 0.32,
      sample(t) {
        let metal = 0;
        for (const f of modes) metal += Math.sin(TAU * f * t);
        return 2.7 * air() + 0.095 * metal * Math.exp(-40 * t);
      },
    };
  },
  // Perc. A hollow pitched shell with a much faster rim resonance.
  (rate, tune, tone, decay, seed) => {
    const stick = noiseBand(rate, 950, 6900, seed);
    return {
      duration: 0.12 + 0.48 * decay ** 1.6,
      peak: 0.38,
      sample: t => skin(t, 369 * tune, 90 * tune, 0.012)
        + (0.28 + 0.8 * tone) * Math.sin(TAU * 914 * tune * t) * Math.exp(-56 * t)
        + (t < 0.05 ? (0.35 + tone) * stick() * Math.exp(-280 * t) : 0),
    };
  },
];

function drumBuffer(ctx, track, { tune, tone, decay }, seed) {
  const cache = bankFor(ctx).drums;
  // Four takes per voice give the snare and hats movement without building a
  // new PCM buffer for every single hit of a long offline arrangement.
  const take = seed & 3;
  const key = [track, tune, tone, decay, take].join('/');
  if (cache.has(key)) {
    const hit = cache.get(key);
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const rate = ctx.sampleRate;
  const seed32 = Math.imul(track * 4 + take + 1, 0x9e3779b9);
  const { duration, sample, peak } = drumDesigns[track](rate, pitch(tune), tone, decay, seed32);
  const buffer = ctx.createBuffer(1, Math.ceil(rate * duration), rate);
  const pcm = buffer.getChannelData(0);
  const damping = Math.exp(-5 / (rate * duration));
  let envelope = 1;
  let max = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate;
    const fade = Math.min(1, t / 0.00045, (pcm.length - 1 - i) / (rate * 0.005));
    pcm[i] = sample(t) * envelope * fade;
    envelope *= damping;
    max = Math.max(max, Math.abs(pcm[i]));
  }
  const amplitude = peak / Math.max(max, 1e-6);
  for (let i = 0; i < pcm.length; i++) pcm[i] *= amplitude;
  if (cache.size >= 32) cache.delete(cache.keys().next().value);
  cache.set(key, buffer);
  return buffer;
}

// Sine-series oscillators start at a zero crossing. Let Web Audio band-limit
// the periodic waves as notes move up the keyboard.
function waveFor(ctx, track) {
  const { waves } = bankFor(ctx);
  if (!waves.has(track)) {
    const harmonics = new Float32Array(33);
    for (let n = 1; n < harmonics.length; n++) {
      if (track === 4) harmonics[n] = n === 1 ? 1 : (n % 2 ? 0.94 : 0.5) / n;
      if (track === 5) harmonics[n] = Math.sin(n * Math.PI * 0.37) / n ** 1.24;
      if (track === 6) harmonics[n] = 1 / n ** 1.1;
    }
    waves.set(track, ctx.createPeriodicWave(new Float32Array(harmonics.length), harmonics));
  }
  return waves.get(track);
}

// Peak gain, attack in seconds, decay to sustain in seconds, sustain level
// and release in seconds. The Decay knob also shapes articulation.
const contours = {
  4: d => [0.41, 0.003, 0.08 + 0.3 * d, 0.56 + 0.3 * d, 0.02 + 0.26 * d ** 2],
  5: d => [0.088, 0.008 + 0.038 * d, 0.24, 0.71 + 0.22 * d, 0.09 + 1.26 * d ** 2],
  6: d => [0.25, 0.006, 0.12 + 0.26 * d, 0.55 + 0.3 * d, 0.04 + 0.64 * d ** 2],
};

// Keep short ratchets distinct even at the upper end of the BPM range.
// Interpolate the actual decay level at note-off, then release from there.
function envelope(gain, start, gate, peak, attack, decay, sustain, release) {
  const top = start + Math.min(gate * 0.6, attack);
  const off = start + gate;
  const end = off + release * Math.min(1, 0.33 + 8 * gate);
  const fraction = Math.min(1, (off - top) / decay);
  const level = peak * sustain ** fraction;
  gain.setValueAtTime(0, start);
  gain.linearRampToValueAtTime(peak, top);
  if (top + decay < off) gain.exponentialRampToValueAtTime(level, top + decay);
  gain.exponentialRampToValueAtTime(level, off);
  gain.exponentialRampToValueAtTime(level * 0.003, off + (end - off) * 0.92);
  gain.linearRampToValueAtTime(0, end);
  return end;
}

function synthVoice(ctx, out, project, event, start, play) {
  const { track, note, velocity, length } = event;
  const { tune, tone, decay } = project.tracks[track];
  const freq = hz(note + tune);
  const bass = track === 4;
  const chord = track === 5;
  const amp = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.connect(amp);
  amp.connect(out);

  const end = envelope(amp.gain, start, length, ...contours[track](decay));
  const brightness = (0.52 + velocity * 0.48) * tone ** 1.6;
  const limit = ctx.sampleRate * 0.43;
  const open = Math.min(limit, freq * (2.6 + brightness * (bass ? 42 : 13)));
  const held = Math.min(limit, freq * (1.25 + brightness * (bass ? 10 : 6)));
  filter.type = 'lowpass';
  filter.Q.value = bass ? 0.8 : -1;
  filter.frequency.setValueAtTime(Math.min(limit, freq * 1.8), start);
  filter.frequency.exponentialRampToValueAtTime(open, start + 0.004);
  filter.frequency.exponentialRampToValueAtTime(held, start + 0.06 + 0.42 * decay);

  const wave = waveFor(ctx, track);
  const notes = chord ? chordNotes(project, note) : [note];
  for (const side of bass ? [0] : [-1, 1]) {
    let dest = filter;
    if (side) {
      dest = ctx.createStereoPanner();
      dest.pan.value = side * (chord ? 0.66 : 0.42);
      dest.connect(filter);
    }
    for (const [i, key] of notes.entries()) {
      const cents = chord ? [4.1, -2.6, 5.7][i] : 4;
      const frequency = hz(key + tune + side * cents / 100);
      if (frequency >= 0.48 * ctx.sampleRate) continue;
      const oscillator = ctx.createOscillator();
      oscillator.setPeriodicWave(wave);
      oscillator.frequency.value = frequency;
      // Subtle scoop at the start of the lead helps separate repeated notes.
      if (track === 6) {
        oscillator.detune.setValueAtTime(-16, start);
        oscillator.detune.linearRampToValueAtTime(0, start + 0.032);
      }
      oscillator.connect(dest);
      play(oscillator, end);
    }
  }
}

function bellVoice(ctx, out, project, event, start, play) {
  const { tune, decay, tone } = project.tracks[7];
  const freq = hz(event.note + tune);
  const ring = 0.28 + 1.28 * decay + Math.min(0.32, event.length);
  const brightness = 0.2 + 1.6 * tone * event.velocity;
  // Frequency ratio, relative level, decay fraction and stereo position.
  const partials = [
    [1, 1, 1, 0],
    [2.013, 0.35 * brightness, 0.72, -0.44],
    [3.991, 0.23 * brightness, 0.45, 0.44],
    [5.436, 0.14 * brightness, 0.24, 0.22],
  ];
  for (const [ratio, level, fraction, position] of partials) {
    if (freq * ratio >= 0.46 * ctx.sampleRate) continue;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const pan = ctx.createStereoPanner();
    pan.pan.value = position;
    pan.connect(out);
    amp.connect(pan);
    osc.frequency.value = freq * ratio;
    osc.connect(amp);
    const end = start + ring * fraction;
    amp.gain.setValueAtTime(0, start);
    amp.gain.linearRampToValueAtTime(0.195 * level, start + 0.0025);
    amp.gain.exponentialRampToValueAtTime(0.0001, end - 0.005);
    amp.gain.linearRampToValueAtTime(0, end);
    play(osc, end);
  }
}

/**
 * Schedule one event at an absolute audio-context time. All sources stop
 * themselves. Call the returned function only to cancel or fade an event
 * early, e.g. when stopping the transport or replacing the current project.
 */
export function trigger(ctx, output, project, event, when) {
  const volume = ctx.createGain();
  volume.gain.value = event.velocity;
  volume.connect(output);
  const sources = [];
  function play(source, end) {
    source.start(when);
    source.stop(end);
    sources.push({ source, end });
  }
  if (event.track < 4) {
    const drum = ctx.createBufferSource();
    drum.buffer = drumBuffer(ctx, event.track, project.tracks[event.track], event.seed);
    drum.connect(volume);
    play(drum, when + drum.buffer.duration);
  } else if (event.track === 7) {
    bellVoice(ctx, volume, project, event, when, play);
  } else {
    synthVoice(ctx, volume, project, event, when, play);
  }

  return function cancel(fadeSeconds = 0) {
    if (!sources.length) return;
    const now = ctx.currentTime;
    const fade = when > now ? 0 : Math.max(0, fadeSeconds);
    if (fade > 0) {
      volume.gain.setValueAtTime(event.velocity, now);
      volume.gain.linearRampToValueAtTime(0, now + fade);
    } else {
      volume.disconnect();
    }
    for (const { source, end } of sources) {
      if (end > now + fade) source.stop(now + fade);
    }
    sources.length = 0;
  };
}
