import { isAudible } from './model.js';

// Keep the dry path free of lookahead so a bounced loop starts on the first beat.
// The 4:1 pad in front of the shaper gives the knee room above full scale.
const PAD = 4;
const PREAMP = 1.88; // +5.5 dB
export const ECHO_TAPS = 7;
const KNEE = 0.6;
const HEADROOM = 0.95 - KNEE;
const curve = Float32Array.from({ length: 8193 }, (_, i) => {
  const x = PAD * (i / 4096 - 1);
  const over = Math.abs(x) - KNEE;
  return over <= 0 ? x : Math.sign(x) * (KNEE + HEADROOM * Math.tanh(over / HEADROOM));
});

const rooms = new WeakMap();

/** Exponential sweep; clamp below Nyquist when bouncing at low sample rates. */
export function cutoffHz(value, sampleRate = 44100) {
  const top = Math.min(20000, sampleRate * 0.49);
  return 110 * (top / 110) ** value;
}

// Seeded, decorrelated stereo room. Dampen the top end as the tail recedes.
// Calibrate energy explicitly so the wet level survives a change of sample rate.
function roomImpulse(ctx) {
  if (rooms.has(ctx)) return rooms.get(ctx);
  const sr = ctx.sampleRate;
  const size = Math.ceil(1.65 * sr);
  const buffer = ctx.createBuffer(2, size, sr);
  const decay = Math.exp(Math.log(0.001) / size);
  const bright = 1 - Math.exp(-2 * Math.PI * 8500 / sr);
  const dark = 1 - Math.exp(-2 * Math.PI * 1600 / sr);
  let seed = 0x134bacad;
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    const start = Math.round(sr * 0.021);
    let filtered = 0;
    let envelope = 1;
    let energy = 0;
    for (let i = start; i < size; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const noise = seed / 0x80000000;
      filtered += (noise - filtered) * (dark + (bright - dark) * envelope);
      data[i] = filtered * envelope * Math.min(1, (i - start) / (sr * 0.024));
      energy += data[i] * data[i];
      envelope *= decay;
    }
    const gain = 0.74 / Math.sqrt(energy);
    for (let i = start; i < size; i++) data[i] *= gain;
    // Discrete early reflections precede the diffuse field.
    data[Math.round(sr * (channel ? 0.018 : 0.013))] += 0.23;
    data[Math.round(sr * (channel ? 0.029 : 0.034))] -= 0.17;
    data[Math.round(sr * (channel ? 0.047 : 0.056))] += 0.11;
  }
  rooms.set(ctx, buffer);
  return buffer;
}

/** Build the same signal path for live playback and OfflineAudioContext. */
export function createMix(ctx, project) {
  const nodes = [];
  function own(node) {
    nodes.push(node);
    return node;
  }
  function gain(value = 1) {
    const node = own(ctx.createGain());
    node.gain.value = value;
    return node;
  }
  function pan(value = 0) {
    const node = own(ctx.createStereoPanner());
    node.pan.value = value;
    return node;
  }
  function filter(type, hz) {
    const node = own(ctx.createBiquadFilter());
    node.type = type;
    node.Q.value = -3.01; // Butterworth, expressed in dB for Web Audio LP/HP.
    node.frequency.value = Math.min(hz, ctx.sampleRate * 0.49);
    return node;
  }

  const bus = gain();
  const sends = gain();
  const strips = project.tracks.map(() => {
    const input = gain();
    const panner = pan();
    const send = gain();
    input.connect(panner).connect(bus);
    panner.connect(send).connect(sends);
    return { input, panner, send };
  });

  // Keep the graph acyclic. In a feedback cycle, the render quantum used
  // to break the cycle can shift echoes across otherwise identical bounces.
  // Cascading short mono lines cuts buffer memory versus parallel long taps.
  const echoIn = filter('highpass', 185);
  echoIn.channelCount = 1;
  echoIn.channelCountMode = 'explicit';
  const sides = [pan(-0.56), pan(0.56)];
  const echoReturn = gain();
  sends.connect(echoIn);
  let signal = echoIn.connect(filter('lowpass', 5400));
  const taps = Array.from({ length: ECHO_TAPS }, (_, i) => {
    if (i) signal = signal.connect(gain(0.32)); // Last echo is about −59 dB.
    signal = signal.connect(own(ctx.createDelay(1.2)));
    signal.connect(sides[i % 2]);
    return signal;
  });
  for (const side of sides) side.connect(echoReturn);
  echoReturn.connect(bus);

  const convolver = own(ctx.createConvolver());
  convolver.normalize = false;
  convolver.buffer = roomImpulse(ctx);
  const roomReturn = gain();
  sends.connect(filter('highpass', 200)).connect(convolver).connect(roomReturn).connect(bus);

  const cutoff = filter('lowpass', 20000);
  const master = gain();
  const safety = own(ctx.createWaveShaper());
  safety.curve = curve;
  const gate = gain();
  const analyser = own(ctx.createAnalyser());
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.72;
  bus.connect(filter('highpass', 18)).connect(cutoff).connect(master)
    .connect(safety).connect(gate).connect(analyser);

  let disposed = false;
  // Avoid restarting an in-flight ramp on unrelated edits. Consecutive
  // setTargetAtTime calls naturally pick up the current interpolated value.
  const targets = new Map();
  function update(next) {
    if (disposed) return;
    const now = ctx.currentTime;
    function set(param, value, smoothing = 0.008) {
      if (targets.get(param) === value) return;
      if (targets.has(param)) param.setTargetAtTime(value, now, smoothing);
      else param.value = value;
      targets.set(param, value);
    }
    strips.forEach(({ input, panner, send }, i) => {
      const track = next.tracks[i];
      set(input.gain, isAudible(next, i) ? track.volume : 0, 0.004);
      set(panner.pan, track.pan);
      set(send.gain, track.send);
    });
    for (const tap of taps) set(tap.delayTime, 45 / next.bpm, 0.055);
    set(echoReturn.gain, next.delay * 1.2);
    set(roomReturn.gain, next.reverb);
    set(cutoff.frequency, cutoffHz(next.cutoff, ctx.sampleRate), 0.015);
    set(master.gain, next.master * PREAMP / PAD);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const disconnect = () => {
      for (const node of nodes) node.disconnect();
      nodes.length = 0;
      targets.clear();
    };
    if (ctx.state === 'running' && typeof ctx.startRendering !== 'function') {
      gate.gain.setTargetAtTime(0, ctx.currentTime, 0.002);
      setTimeout(disconnect, 40);
    } else {
      disconnect();
    }
  }

  update(project);
  analyser.connect(ctx.destination);
  return { inputs: strips.map(strip => strip.input), analyser, update, dispose };
}
