import { eventsForStep } from './events.js';
import { TRACKS } from './model.js';
import { icon } from './icons.js';
import { artFile, mountRecorder } from './stage-recorder.js';

// All scenes use a 1280 × 720 design space, including the high-resolution print.
const W = 1280, H = 720, TAU = 2 * Math.PI;
const { sin, cos, abs, exp, pow } = Math;

function gradient(g, colors) {
  colors.forEach((value, i) => g.addColorStop(i / (colors.length - 1), value));
  return g;
}

function glow(c, x, y, radius, color) {
  const halo = c.createRadialGradient(x, y, 0, x, y, radius);
  halo.addColorStop(0, color);
  halo.addColorStop(1, color.slice(0, 7) + '00');
  c.fillStyle = halo;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function dot(c, x, y, r) {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

// Seeded so that a PNG has the same stars as the live frame.
function sky(c, colors, count) {
  c.fillStyle = gradient(c.createLinearGradient(0, 0, 0, H), colors);
  c.fillRect(0, 0, W, H);
  let seed = 41;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  c.fillStyle = '#e2e8ff';
  for (let i = 0; i < count; i++) {
    const x = random() * W, y = random() * H;
    const r = 0.3 + random() ** 5 * 1.25;
    c.globalAlpha = 0.25 + 0.6 * random();
    dot(c, x, y, r);
    if (r > 1.4) {
      c.fillRect(x - 0.42, y - 4, 0.84, 8);
      c.fillRect(x - 3, y - 0.42, 6, 0.84);
    }
  }
  c.globalAlpha = 1;
}

function dusk(c) {
  sky(c, ['#090723', '#361053', '#cb3e88', '#291e64', '#0d0a23'], 820);
  glow(c, 640, 310, 505, '#ff633d80');
  glow(c, 640, 270, 245, '#ffab5799');
  c.strokeStyle = '#ffbea44f';
  for (const r of [161, 168, 206, 259, 331]) {
    c.beginPath();
    c.arc(640, 267, r, 0, TAU);
    c.stroke();
  }
  c.save();
  c.beginPath();
  c.arc(640, 267, 146, 0, TAU);
  c.clip();
  c.fillStyle = gradient(c.createLinearGradient(0, 121, 0, 389),
    ['#fff8c0', '#ffbc68', '#ff7555', '#ff4496']);
  c.fillRect(490, 120, 300, 103);
  for (let i = 0; i < 13; i++) {
    c.fillRect(490, 224 + 15 * i, 300, 13 - i);
  }
  c.restore();

  // Nested low-frequency ridges between the sun and the moving foreground.
  for (let i = 0; i < 4; i++) {
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x <= W; x += 2) {
      const t = x + 172 * i;
      const shape = 36 * sin(t / 103) + 22 * cos(t / 37) + 8 * sin(t / 13) + 3 * sin(t / 4);
      c.lineTo(x, 355 + 12 * i - (116 + shape) * pow(abs(x - 640) / 640, 0.79));
    }
    c.lineTo(W, H);
    c.fillStyle = ['#a2307266', '#76266faa', '#461660cc', '#210d42'][i];
    c.strokeStyle = '#ff9fa794';
    c.fill();
    c.stroke();
  }
  glow(c, 640, 371, 225, '#ff939972');
}

// Project rows of 3D terrain. All heights are evaluated in world coordinates
// as the camera travels forward, avoiding discontinuities when rows recycle.
function road(c, { time, bass, high, hits, bands }) {
  const offset = time * 2.8;
  const spacing = 0.55;
  const start = Math.ceil(offset / spacing) * spacing;
  // Two reusable spans also keep the mesh allocation rate independent of
  // segment count. At this field of view the far plane is 62 pairs wide.
  const center = 64;
  let previous = new Float32Array(2 * center + 1);
  let heights = new Float32Array(previous.length);
  let previousEdge = 0, previousStep = 0;
  c.globalAlpha = 0.38 * bass;
  glow(c, 640, 272, 242, '#ffe69a');
  c.globalAlpha = 1;
  const wire = gradient(c.createLinearGradient(0, 280, 0, H),
    ['#ff4bb6', '#b35aff', '#576bff', '#50e6f4']);
  const surface = gradient(c.createLinearGradient(0, 300, 0, H),
    ['#2b114c', '#141038', '#0e0a22']);

  for (let row = 56; row >= 2; row--) {
    const z = start + spacing * row;
    const f = 603 / (z - offset);
    const edge = Math.ceil(642 / (spacing * f)) + 1;
    const step = spacing * f;
    for (let i = -edge; i <= edge; i++) {
      const x = i * spacing;
      const rough = sin(x * 1.75 + z * 0.7) + 1.5 * cos(z * 0.64 - x * 0.8) + 0.5 * cos(z * 2.1 + x);
      const bank = Math.min(1, Math.max(0, (abs(x) - 1.4) / 3.3));
      const freq = bands[Math.min(31, Math.floor(abs(i) * 1.6))];
      const lift = (1.39 + 0.37 * rough + 0.58 * freq) * bank + 0.036 * rough + bank * bass * 0.18;
      heights[center + i] = 358 + f * (1.48 - lift);
    }
    if (previousEdge) {
      c.beginPath();
      for (let i = -previousEdge; i <= previousEdge; i++) c.lineTo(640 + i * previousStep, previous[center + i]);
      for (let i = edge; i >= -edge; i--) c.lineTo(640 + i * step, heights[center + i]);
      c.fillStyle = surface;
      c.fill();

      c.beginPath();
      for (let i = -edge; i <= edge; i++) {
        c.moveTo(640 + i * step, heights[center + i]);
        c.lineTo(640 + i * previousStep, previous[center + i]);
      }
      c.moveTo(640 - edge * step, heights[center - edge]);
      for (let i = 1 - edge; i <= edge; i++) c.lineTo(640 + i * step, heights[center + i]);
      c.globalAlpha = Math.min(0.9, 0.18 + 0.006 * f + 0.18 * high);
      c.lineWidth = Math.min(2, 0.56 + f / 190);
      c.strokeStyle = wire;
      c.stroke();
      c.globalAlpha = 1;
    }
    [heights, previous] = [previous, heights];
    previousEdge = edge;
    previousStep = step;
  }
  // Horizon and reflected snare light.
  c.save();
  c.translate(640, 386);
  c.scale(1, 0.17);
  glow(c, 0, 0, 365, '#ff4ab791');
  c.globalAlpha = 0.28 + 0.58 * hits[1];
  glow(c, 0, 0, 173, '#fff3ce');
  c.restore();
}

function nebula(c) {
  sky(c, ['#070b1a', '#11132f', '#090c1c'], 1100);
  glow(c, 812, 269, 384, '#3c3cf364');
  glow(c, 383, 374, 352, '#00e9db36');
  glow(c, 689, 378, 311, '#fd44a832');
}

function orbit(c, { time, bass, high, hits, bands }) {
  c.save();
  c.translate(640, 342);
  c.rotate(-0.31 + sin(time * 0.38) * 0.11);
  const gold = gradient(c.createLinearGradient(-445, 0, 445, 0),
    ['#13b8ff', '#85ffe1', '#fff0d6', '#ffa55f', '#ff4ba2']);
  const radius = 150 + 11 * bass + hits[0] * 4;
  for (const front of [false, true]) {
    // The nucleus occludes the rear half of each orbit.
    if (front) {
      glow(c, 0, 0, radius + 39, '#bccff0bf');
      c.fillStyle = gradient(c.createRadialGradient(-39, 67, 25, -23, 23, radius + 24),
        ['#0c0e1e', '#151938', '#3b3879', '#ec9db6', '#fff1cb']);
      dot(c, 0, 0, radius);
      c.save();
      c.clip();
      glow(c, -124, -38, 172, '#14ffc9c1');
      glow(c, 103, 116, 218, '#d290ff94');
      c.restore();
    }
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = gold;
    for (let j = 0; j < 42; j++) {
      const p = j / 42;
      const r = 196 + p * 255;
      const angle = 0.37 * sin(4 * p + time * 0.29);
      c.save();
      c.rotate(angle);
      c.lineWidth = j % 7 === 0 ? 1.85 : 0.82;
      c.globalAlpha = (j % 7 === 0 ? 0.63 : 0.29) + 0.2 * hits[j % 8];
      c.beginPath();
      for (let i = 0; i <= 108; i++) {
        const a = (i / 108 + (front ? 0 : 1)) * Math.PI;
        const freq = bands[Math.floor(31 * abs(sin(a * 2)))];
        const dy = (13 + freq * 23) * sin(5 * a + time + p * 10) * sin(a);
        c.lineTo(cos(a) * r, sin(a) * (r * (0.32 + p * 0.045)) + dy);
      }
      c.stroke();
      const t = (time * (1.4 - p) + j * 2.38) % TAU;
      if ((t < Math.PI) === front) {
        const power = hits[j % 8];
        const x = cos(t) * r;
        const y = sin(t) * (r * (0.32 + p * 0.045) + (13 + 23 * bands[Math.floor(31 * abs(sin(t * 2)))]) * sin(5 * t + time + p * 10));
        c.globalAlpha = 0.91;
        c.fillStyle = TRACKS[j % 8].color;
        dot(c, x, y, 1.5 + 2.5 * power + high);
        if (j % 7 === 0) glow(c, x, y, 16, '#ffd8d4c2');
      }
      c.restore();
    }
    c.globalCompositeOperation = 'source-over';
  }
  c.restore();
}

function lagoon(c) {
  sky(c, ['#07152e', '#143865', '#321c51', '#060e20'], 460);
  glow(c, 429, 263, 390, '#44dfd630');
  glow(c, 834, 382, 421, '#fd749f4e');
}

function tides(c, { time, bass, high, bands, hits }) {
  const wave = gradient(c.createLinearGradient(0, 0, W, 0),
    ['#1b67fd', '#50ffe9', '#a8ffa3', '#ffdd91', '#ff827b', '#fc6cfe', '#7861ff']);
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.strokeStyle = wave;
  for (let row = 0; row <= 74; row++) {
    const p = row / 74;
    c.lineWidth = row % 12 === 0 ? 2 : 1;
    c.globalAlpha = (row % 12 === 0 ? 0.7 : 0.3) + hits[Math.floor(7.99 * p)] * 0.18;
    c.beginPath();
    for (let i = 0; i <= 180; i++) {
      const u = i / 180;
      const freq = 30 * u;
      const bin = Math.floor(freq);
      const value = bands[bin] + (freq - bin) * (bands[bin + 1] - bands[bin]);
      const a = TAU * u;
      const b = p * 6.1;
      const lift = 84 * sin(a * 1.52 + time * 0.42 - b * 0.37) +
        50 * cos(b + a * 2 - time * 0.73) + 58 * sin(a * 2.8 - time + p * 3);
      const y = 201 + p * 330 + lift * (1 + 0.16 * bass) -
        (36 + 45 * cos(b * 0.49)) * value + 12 * high * sin(6 * a + b);
      c.lineTo(W * u, y);
    }
    c.stroke();
  }
  c.restore();
}

const scenes = [
  { title: '航线', backdrop: dusk, draw: road },
  { title: '星轨', backdrop: nebula, draw: orbit },
  { title: '潮汐', backdrop: lagoon, draw: tides },
];

function caption(c, project, hits) {
  c.fillStyle = gradient(c.createLinearGradient(0, 434, 0, H),
    ['#05061900', '#05061965', '#050619e6']);
  c.fillRect(0, 434, W, H - 434);
  c.fillStyle = '#ffffff';
  const face = 'Arial, "Microsoft YaHei", sans-serif';
  c.font = 'bold 61px ' + face;
  const px = Math.min(61, 61 * 935 / Math.max(1, c.measureText(project.title).width));
  c.font = 'bold ' + px + 'px ' + face;
  c.fillText(project.title, 55, 615, 935);
  c.fillStyle = '#d1d6e5';
  c.font = 'bold 17px ' + face;
  c.fillText('P U L S E F O R G E     /     ' + project.bpm + ' BPM', 58, 658);
  TRACKS.forEach(({ color }, index) => {
    const height = 13 + 19 * abs(sin(index * 0.91)) + 40 * hits[index];
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(1083 + index * 18, 633 - height / 2, 10, height, 5);
    c.fill();
  });
}

function createSignal() {
  let bins;
  const signal = {
    hits: new Float32Array(8), bands: new Float32Array(32),
    time: 0, high: 0, bass: 0,
    sample(analyser, seconds) {
      this.time += seconds;
      const fade = exp(-6.4 * seconds);
      for (let i = 0; i < this.hits.length; i++) this.hits[i] *= fade;
      if (!analyser) return;
      if (bins?.length !== analyser.frequencyBinCount) {
        bins = new Uint8Array(analyser.frequencyBinCount);
      }
      analyser.getByteFrequencyData(bins);
      // Log-spaced peak bins from ~40 Hz to 16 kHz, with gentle release.
      const binsPerHz = analyser.fftSize / analyser.context.sampleRate;
      let first = Math.max(1, Math.floor(40 * binsPerHz));
      let low = 0, high = 0;
      for (let i = 0; i < this.bands.length; i++) {
        const last = Math.min(bins.length, Math.ceil(40 * 400 ** ((i + 1) / 32) * binsPerHz));
        let peak = 0;
        for (let j = first; j < last; j++) peak = Math.max(peak, bins[j]);
        const target = (peak / 255) ** 2;
        const old = this.bands[i];
        this.bands[i] = old + (target - old) * (1 - exp(-seconds * (target > old ? 19 : 6)));
        if (i < 9) low += this.bands[i];
        if (i >= 21) high += this.bands[i];
        first = Math.max(1, last - 1);
      }
      this.bass = low / 9;
      this.high = high / 11;
    },
  };
  return signal;
}

function render(canvas, scene, backdrop, project, signal) {
  const c = canvas.getContext('2d', { alpha: false });
  c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  c.drawImage(backdrop, 0, 0, W, H);
  c.save();
  scene.draw(c, signal);
  c.restore();
  caption(c, project, signal.hits);
}

function makeBackdrop(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const c = canvas.getContext('2d', { alpha: false });
  c.scale(1.5, 1.5);
  scene.backdrop(c);
  return canvas;
}

export function mountStage(container, api) {
  const root = document.createElement('div');
  root.className = 'pf-stage';
  root.innerHTML = `
    <div class="pf-stage-view">
      <canvas role="img"></canvas>
      <div class="pf-stage-timer" hidden></div>
      <div class="pf-stage-status" role="status" hidden></div>
    </div>
    <div class="pf-stage-tools">
      <button type="button" class="btn primary pf-stage-play"></button>
      <span class="pf-stage-count"></span>
      <div class="pf-stage-switch" role="group" aria-label="视觉场景">
        ${scenes.map(scene => `<button type="button">${scene.title}</button>`).join('')}
      </div>
      <button type="button" class="btn pf-stage-record"><span>录制 WebM</span></button>
      <button type="button" class="btn pf-stage-save" aria-label="保存 PNG" title="保存当前画面，1920 × 1080">
        ${icon('Download', 16)} <span>保存 PNG</span>
      </button>
      <button type="button" class="icon-btn pf-stage-full"></button>
    </div>`;
  container.append(root);

  let scene = scenes[0];
  let backdrop = makeBackdrop(scene);
  let frame = 0, last = 0, hideTimer = 0, destroyed = false;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const signal = createSignal();
  const canvas = root.querySelector('canvas');
  const buttons = [...root.querySelectorAll('.pf-stage-switch button')];
  const play = root.querySelector('.pf-stage-play');
  const count = root.querySelector('.pf-stage-count');
  const save = root.querySelector('.pf-stage-save');
  const full = root.querySelector('.pf-stage-full');
  const isFull = () => document.fullscreenElement === root;
  const animate = () => api.playing && !motion.matches && !document.hidden && !destroyed;
  const recorder = mountRecorder(root, api, draw);

  function draw() {
    const target = recorder.surface ?? canvas;
    render(target, scene, backdrop, api.project, signal);
    if (target !== canvas) {
      const c = canvas.getContext('2d', { alpha: false });
      c.resetTransform();
      c.drawImage(target, 0, 0, canvas.width, canvas.height);
    }
  }

  function tick(now) {
    frame = 0;
    if (!animate()) return;
    const dt = last ? (now - last) / 1000 : 1 / 60;
    if (dt >= (recorder.surface ? 0.031 : 0.015)) {
      last = now;
      signal.sample(api.analyser, Math.min(0.1, dt));
      draw();
    }
    frame = requestAnimationFrame(tick);
  }

  function resize() {
    // Limit GPU upload cost in fullscreen on 4K and high-DPI screens.
    const width = Math.min(1920, Math.max(320, Math.round(canvas.clientWidth * devicePixelRatio)));
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = Math.round(width * 9 / 16);
    }
    draw();
  }

  function showControls() {
    clearTimeout(hideTimer);
    root.classList.remove('pf-stage-idle');
    if (isFull() && animate()) {
      hideTimer = setTimeout(() => root.classList.add('pf-stage-idle'), 2800);
    }
  }

  function showPosition(position) {
    const pattern = String.fromCharCode(65 + (position?.patternIndex ?? api.patternIndex));
    const step = position ? String(position.stepIndex + 1).padStart(2, '0') : '–';
    count.textContent = pattern + ' · ' + step + '/16';
  }

  function onStep(position) {
    showPosition(position);
    if (!position || !animate()) return;
    // Probability, mutes and solos follow the same deterministic plan as audio.
    const { patternIndex, stepIndex, barIndex } = position;
    for (const { track, velocity } of eventsForStep(api.project, patternIndex, stepIndex, barIndex)) {
      const gain = api.project.tracks[track].volume * api.project.master;
      signal.hits[track] = Math.min(1, velocity * gain * 1.55);
    }
  }

  function update() {
    recorder.sync();
    play.innerHTML = icon(api.playing ? 'Pause' : 'Play');
    play.title = api.playing ? '暂停' : '播放';
    play.setAttribute('aria-label', play.title);
    full.hidden = !document.fullscreenEnabled;
    full.innerHTML = icon(isFull() ? 'Minimize' : 'Maximize');
    full.title = isFull() ? '退出全屏' : '全屏';
    full.setAttribute('aria-label', full.title);
    canvas.setAttribute('aria-label', api.project.title + ' · ' + scene.title + ' · ' + api.project.bpm + ' BPM');
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(scene === scenes[i])));
    showPosition(api.position);
    showControls();
    if (animate() && !frame) {
      last = 0;
      frame = requestAnimationFrame(tick);
    }
    if (!animate()) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    resize();
  }

  buttons.forEach((button, i) => button.addEventListener('click', () => {
    if (scene === scenes[i]) return;
    scene = scenes[i];
    backdrop = makeBackdrop(scene);
    update();
  }));
  play.addEventListener('click', () => api.play());
  full.addEventListener('click', async () => {
    try {
      if (isFull()) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      api.toast('当前浏览器无法切换全屏。');
    }
  });
  save.addEventListener('click', () => {
    const print = document.createElement('canvas');
    print.width = 1920;
    print.height = 1080;
    render(print, scene, backdrop, api.project, signal);
    const filename = artFile(api.project.title, scene.title, 'png');
    save.disabled = true;
    print.toBlob(blob => {
      save.disabled = false;
      if (!blob) return api.toast('无法保存图片，请重试。');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }, 'image/png');
  });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  root.addEventListener('pointermove', showControls);
  root.addEventListener('pointerdown', showControls);
  root.addEventListener('focusin', showControls);
  motion.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  document.addEventListener('fullscreenchange', update);
  update();

  return {
    onStep, update,
    destroy() {
      destroyed = true;
      recorder.destroy();
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(hideTimer);
      motion.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
      document.removeEventListener('fullscreenchange', update);
      if (isFull()) document.exitFullscreen().catch(() => {});
      root.remove();
    },
  };
}
