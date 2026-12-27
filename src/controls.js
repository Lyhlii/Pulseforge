import { ROOTS, TRACKS } from './model.js';
import { trackIcon } from './grid.js';
import { icon } from './icons.js';
import { PRESETS, coverIndex } from './presets.js';
import { artwork } from './artwork.js';

const $ = (s) => document.querySelector(s);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const percent = (n) => Math.round(n * 100);
const format = (v, param) => (param === 'tune' ? (v > 0 ? '+' : '') + v + ' st' : percent(v) + '%');

function slider(el, change) {
  let group;
  el.onpointerdown = () => {
    group = Symbol();
  };
  el.oninput = () => change(+el.value / 100, group);
  el.onchange = el.onblur = () => {
    group = null;
  };
}
function level(el, n) {
  el.value = percent(n);
  el.style.setProperty('--pos', el.value + '%');
}

function mountVoice(api) {
  const box = $('#voice');
  const controls = [
    ['tune', '移调', -12, 12, 0],
    ['tone', '音色', 0, 100, 50],
    ['decay', '衰减', 0, 100, 50],
  ];
  const arc = 'M13.5 58.5 A29 29 0 1 1 54.5 58.5';
  box.innerHTML = `<div class="voice-head"><span class="voice-icon"></span><h2></h2><span class="flex-gap"></span>
    <button class="icon-btn" title="上一个轨道" aria-label="上一个轨道">${icon('ChevronLeft')}</button><button class="icon-btn" title="下一个轨道" aria-label="下一个轨道">${icon('ChevronRight')}</button>
    </div>
    <button id="audition" title="试听当前音色" aria-label="试听当前音色">
      <svg viewBox="0 0 300 68" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="tint" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".3"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
        <path id="env-fill" fill="url(#tint)"/><path id="env-line" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      </svg>
    </button>
    <div class="knobs">${controls
      .map(
        ([param, name, min, max]) =>
          `<div class="knob-wrap"><span>${name}</span>
      <div class="knob" role="slider" aria-label="${name}" tabindex="0" aria-valuemin="${min}" aria-valuemax="${max}" title="上下拖动或按方向键，双击重置">
        <svg viewBox="0 0 68 68" aria-hidden="true"><path d="${arc}" fill="none" stroke="#383b43" stroke-width="3.5" stroke-linecap="round"/>
        <path d="${arc}" fill="none" stroke="currentColor" stroke-width="3.5" pathLength="100" stroke-linecap="round"/></svg>
        <span class="dial"></span>
      </div>
      <output></output></div>`,
      )
      .join('')}</div>
    <div class="track-level"><label for="track-level">音量</label><input id="track-level" class="line-slider" type="range" min="0" max="100">
      <output for="track-level"></output></div>`;
  [...box.querySelectorAll('.voice-head button')].forEach(
    (el, i) => (el.onclick = () => api.select((api.track + (i ? 1 : 7)) % 8, api.step)),
  );
  $('#audition').onclick = () => api.hit(api.track);
  const knobs = [...box.querySelectorAll('.knob')];
  knobs.forEach((knob, i) => {
    const [field, , min, max, reset] = controls[i];
    const getValue = () =>
      field === 'tune' ? api.project.tracks[api.track][field] : percent(api.project.tracks[api.track][field]);
    function set(value, group) {
      const v = clamp(Math.round(value), min, max);
      api.edit((p) => {
        p.tracks[api.track][field] = field === 'tune' ? v : v / 100;
      }, group);
    }
    let drag;
    knob.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      knob.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, value: getValue(), group: Symbol() };
    };
    knob.onpointermove = (e) => {
      if (!drag || !knob.hasPointerCapture(e.pointerId)) return;
      const dist = drag.y - e.clientY + (e.clientX - drag.x) * 0.65;
      set(drag.value + (dist * (max - min)) / (e.shiftKey ? 450 : 125), drag.group);
    };
    knob.onlostpointercapture = () => {
      drag = null;
    };
    knob.ondblclick = () => set(reset);
    knob.onkeydown = (e) => {
      const delta = {
        ArrowUp: 1,
        ArrowRight: 1,
        ArrowDown: -1,
        ArrowLeft: -1,
        Home: min - getValue(),
        End: max - getValue(),
      }[e.key];
      if (delta !== undefined) {
        e.preventDefault();
        set(getValue() + delta);
      }
    };
  });
  const volume = $('#track-level');
  slider(volume, (n, g) =>
    api.edit((p) => {
      p.tracks[api.track].volume = n;
    }, g),
  );
  let last, idx;
  // A timbre diagram, not a level meter. The scope in the transport is live.
  function diagram(t, i) {
    const path = [];
    let phase = 0;
    for (let x = 0; x <= 600; x++) {
      const u = x / 600;
      const kick = i === 0;
      const envelope = Math.min(1, u * 85) * Math.exp(-u * (2.5 + 5 * (1 - t.decay)));
      phase += 0.065 * Math.pow(2, t.tune / 12) * (kick ? 1 + 6 * Math.exp(-21 * u) : 1 + i * 0.36);
      const noise = Math.sin(x * 147.74) * Math.cos(x * 7.8);
      const sample =
        i >= 1 && i <= 3
          ? noise * t.tone + (1 - t.tone) * Math.sin(phase * 1.6)
          : Math.tanh(
              (1 + 2 * t.tone) * Math.sin(phase) +
                (0.25 + t.tone) * Math.sin(phase * (i === 5 ? 1.5 : 2) + i),
            );
      path.push(`${x / 2},${(34 - 32 * envelope * sample).toFixed(2)}`);
    }
    const d = 'M' + path.join(' ');
    $('#env-line').setAttribute('d', d);
    $('#env-fill').setAttribute('d', d + ' V68 H0 Z');
  }
  return () => {
    const t = api.project.tracks[api.track],
      meta = TRACKS[api.track];
    if (t === last && idx === api.track) return;
    if (idx !== api.track) {
      box.style.setProperty('--ink', meta.color);
      box.querySelector('.voice-icon').innerHTML = trackIcon(api.track, 22);
      box.querySelector('h2').textContent = meta.name + ' · ' + meta.zh;
    }
    if (idx !== api.track || controls.some(([field]) => last?.[field] !== t[field])) diagram(t, api.track);
    knobs.forEach((knob, i) => {
      const [field, , min, max] = controls[i];
      const n = field === 'tune' ? t[field] : percent(t[field]);
      const value = format(t[field], field),
        ratio = (n - min) / (max - min);
      knob.setAttribute('aria-valuenow', n);
      knob.setAttribute('aria-valuetext', value);
      knob.querySelector('path:last-child').setAttribute('stroke-dasharray', `${ratio * 100} 100`);
      knob.querySelector('.dial').style.transform = `rotate(${ratio * 270 - 135}deg)`;
      knob.nextElementSibling.textContent = value;
    });
    level(volume, t.volume);
    volume.nextElementSibling.textContent = percent(t.volume) + '%';
    last = t;
    idx = api.track;
  };
}

function mountWave(api) {
  const canvas = $('#wave'),
    ctx = canvas.getContext('2d');
  let frame = 0,
    data,
    prev,
    drawn = false;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  function draw() {
    frame = 0;
    const analyser = api.analyser,
      live = analyser && api.playing;
    if (!live && drawn) return;
    drawn = !live;
    const rect = canvas.getBoundingClientRect();
    const w = (canvas.width = Math.round(rect.width * devicePixelRatio));
    const h = (canvas.height = Math.round(rect.height * devicePixelRatio));
    if (!w || !h) return;
    if (live) {
      if (prev !== analyser) {
        data = new Float32Array(analyser.fftSize);
        prev = analyser;
      }
      analyser.getFloatTimeDomainData(data);
    }
    ctx.lineWidth = devicePixelRatio * 1.4;
    ctx.strokeStyle = '#8de8bf';
    ctx.beginPath();
    for (let i = 0; i < w; i++) {
      const u = i / w;
      const atRest =
        (0.3 + 0.68 * Math.sin(u * 11) ** 2) * Math.sin(u * 53) * Math.sin(u * 26) * Math.sin(u * Math.PI);
      const v = live ? data[Math.floor(u * data.length)] : atRest * 0.73;
      ctx.lineTo(i, h * (0.5 - 0.46 * v));
    }
    ctx.stroke();
    if (live && !motion.matches) frame = requestAnimationFrame(draw);
  }
  new ResizeObserver(() => {
    drawn = false;
    if (!frame) draw();
  }).observe(canvas);
  return () => {
    if (!frame) draw();
  };
}

export function mountControls(api) {
  const voice = mountVoice(api),
    wave = mountWave(api);
  let visual = -2,
    cover,
    mutedLevel = 0.8,
    playState,
    soundState;
  const key = $('#key'),
    scale = $('#scale'),
    master = $('#master');
  key.replaceChildren(...ROOTS.map((n, i) => new Option(n, i)));
  key.onchange = () =>
    api.edit((p) => {
      p.root = +key.value;
    });
  scale.onchange = () =>
    api.edit((p) => {
      p.scale = scale.value;
    });
  slider(master, (n, g) =>
    api.edit((p) => {
      p.master = n;
    }, g),
  );
  $('#sound').onclick = () =>
    api.edit((p) => {
      if (p.master > 0) {
        mutedLevel = p.master;
        p.master = 0;
      } else p.master = mutedLevel;
    });
  for (const field of ['bpm', 'swing']) {
    const input = $('#' + field);
    const applyValue = (v) => {
      const value = clamp(Math.round(v), +input.min, +input.max);
      api.edit((p) => {
        p[field] = value;
      });
      input.value = api.project[field];
    };
    input.onchange = () => applyValue(input.value === '' ? api.project[field] : Number(input.value));
    input.onkeydown = (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') {
        input.value = api.project[field];
        input.blur();
      }
    };
    input.onfocus = () => input.select();
    input
      .closest('.twister')
      .querySelectorAll('button')
      .forEach((el) => {
        el.onclick = () => applyValue(api.project[field] + Number(el.dataset.nudge));
      });
  }
  const browse = (delta) => {
    const idx =
      visual < 0 ? (delta > 0 ? 0 : PRESETS.length - 1) : (visual + PRESETS.length + delta) % PRESETS.length;
    const preset = PRESETS[idx];
    const load = () => api.load(preset.create());
    if (api.dirty)
      api.confirm(`打开「${preset.title}」将替换当前草稿。请先另存需要保留的工程。继续打开？`, load);
    else load();
  };
  $('#prev').onclick = () => browse(-1);
  $('#next').onclick = () => browse(1);
  return () => {
    const p = api.project;
    if (api.playing !== playState) {
      playState = api.playing;
      $('#play').innerHTML = icon(playState ? 'Pause' : 'Play', 21);
      $('#play').setAttribute('aria-label', playState ? '暂停' : '播放');
    }
    if ((p.master === 0) !== soundState) {
      soundState = p.master === 0;
      $('#sound').innerHTML = icon(soundState ? 'VolumeX' : 'Volume2', 20);
      $('#sound').setAttribute('aria-label', soundState ? '解除总静音' : '总静音');
    }
    $('#loop').setAttribute('aria-pressed', api.mode === 'pattern');
    $('#song').setAttribute('aria-pressed', api.mode === 'song');
    $('#record').setAttribute('aria-pressed', api.recording);
    $('#undo').disabled = !api.canUndo;
    $('#redo').disabled = !api.canRedo;
    for (const id of ['bpm', 'swing']) {
      const el = $('#' + id);
      if (document.activeElement !== el) el.value = p[id];
    }
    key.value = p.root;
    scale.value = p.scale;
    level(master, p.master);
    $('#master-val').textContent = percent(p.master) + '%';
    const idx = PRESETS.findIndex((preset) => preset.title === p.title);
    const art = coverIndex(p.title);
    if (visual !== idx || cover !== art) {
      visual = idx;
      cover = art;
      $('#art').innerHTML = artwork(art);
      $('#genre').textContent = PRESETS[idx]?.genre ?? '本地工程';
    }
    $('#project-name').textContent = p.title;
    $('#cover-open').title = `${p.title} · 浏览预设`;
    voice();
    wave();
  };
}
