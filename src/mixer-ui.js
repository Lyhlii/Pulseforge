import { createProject, isAudible, TRACKS } from './model.js';
import { cutoffHz } from './mix.js';
import { icon } from './icons.js';

const LABELS = {
  pan: '声像', send: '发送', volume: '电平',
  delay: '延迟', reverb: '混响', cutoff: '低通截止', master: '总音量',
};

function readout(key, value, sampleRate) {
  if (key === 'cutoff') {
    const hz = cutoffHz(value, sampleRate);
    return hz < 1000 ? Math.round(hz) + ' Hz' : (hz / 1000).toFixed(1) + ' kHz';
  }
  const percent = Math.round(value * 100);
  if (key === 'pan') return percent === 0 ? '居中' : (percent < 0 ? 'L' : 'R') + Math.abs(percent);
  return percent + '%';
}

// Only static labels and model constants are interpolated into the markup.
function slider(key, track) {
  const vertical = key === 'volume';
  const name = (track ? track.zh + ' ' : '') + LABELS[key];
  return `<label class="pfx-control pfx-${key}">
    <span class="pfx-row"><span>${LABELS[key]}</span><span class="pfx-value"></span></span>
    <span class="pfx-rail">
      <span class="pfx-groove" aria-hidden="true"></span>
      <input type="range" min="${key === 'pan' ? -1 : 0}" max="1" step="0.01"
        data-key="${key}" aria-label="${name}" title="${name} · 双击恢复默认值"
        aria-orientation="${vertical ? 'vertical' : 'horizontal'}">
    </span>
  </label>`;
}

function strip(track, index) {
  return `<section class="pfx-channel" style="--ink:${track.color}" data-channel="${index}" aria-label="${track.zh}">
    <div class="pfx-name"><span>0${index + 1}</span> ${track.name}</div>
    ${slider('pan', track)}
    ${slider('send', track)}
    ${slider('volume', track)}
    <div class="pfx-switches">
      <button type="button" data-switch="mute" aria-label="${track.zh} 静音" title="静音">M</button>
      <button type="button" data-switch="solo" aria-label="${track.zh} 独奏" title="独奏">S</button>
    </div>
  </section>`;
}

// Measure the post-master mono sum, with a fast attack and a 32 dB/s release.
// The analyser belongs to the transport and may be replaced during playback.
function watchPeak(element, api) {
  const fill = element.querySelector('.pfx-fill');
  const label = element.querySelector('.pfx-db');
  let samples, frame, lastTime = 0, lastLabel = 0, level = -60;
  function draw(now) {
    frame = requestAnimationFrame(draw);
    if (now - lastTime < 30) return;
    const node = api.analyser;
    let peak = 0;
    if (node) {
      if (samples?.length !== node.fftSize) samples = new Float32Array(node.fftSize);
      node.getFloatTimeDomainData(samples);
      for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    }
    const previous = level;
    level = Math.max(-60, 20 * Math.log10(peak), level - (now - lastTime) * 0.032);
    lastTime = now;
    if (level === -60 && previous === -60 && label.textContent === '−∞ dBFS') return;
    fill.style.clipPath = `inset(0 ${Math.max(0, -level / 0.6)}% 0 0)`;
    if (now - lastLabel >= 120) {
      label.textContent = (level <= -60 ? '−∞' : level.toFixed(1)) + ' dBFS';
      lastLabel = now;
    }
  }
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}

export function mountMixer(container, api) {
  const defaults = createProject();
  const desk = document.createElement('div');
  desk.className = 'pfx-desk';
  desk.innerHTML = `
    <div class="pfx-toolbar">
      <button type="button" class="btn primary pfx-play"></button>
      <div class="pfx-meter" title="主输出单声道合计采样峰值，显示范围 −60 至 0 dBFS">
        <span>主输出</span>
        <span class="pfx-scale" aria-hidden="true"><span class="pfx-fill"></span></span>
        <span class="pfx-db" aria-live="off">−∞ dBFS</span>
      </div>
      <div class="pfx-tools">
        <button type="button" class="icon-btn pfx-undo" title="撤销" aria-label="撤销">${icon('Undo2')}</button>
        <button type="button" class="icon-btn pfx-redo" title="重做" aria-label="重做">${icon('Redo2')}</button>
        <button type="button" class="btn pfx-clear">清除静音与独奏</button>
      </div>
    </div>
    <div class="pfx-help">
      <span>M 静音 · S 独奏</span>
      <span class="pfx-scroll-note">左右滑动查看其他轨道</span>
      <span class="pfx-reset-note">双击推子或按 Delete 恢复默认值</span>
    </div>
    <div class="pfx-bank" role="group" aria-label="轨道混音">${TRACKS.map(strip).join('')}</div>
    <div class="pfx-bus" role="group" aria-label="效果与主输出">
      ${['delay', 'reverb', 'cutoff', 'master'].map(key => slider(key)).join('')}
    </div>
    <p class="pfx-routing">每条轨道的发送量同时控制送入延迟和混响的信号。低通和总音量作用于整个混音。</p>`;
  container.replaceChildren(desk);

  const get = selector => desk.querySelector(selector);
  const play = get('.pfx-play');
  const undo = get('.pfx-undo');
  const redo = get('.pfx-redo');
  const clear = get('.pfx-clear');
  const channels = [...desk.querySelectorAll('.pfx-channel')];
  const stopMeter = watchPeak(desk, api);

  play.onclick = () => api.play();
  undo.onclick = () => api.undo();
  redo.onclick = () => api.redo();
  clear.onclick = () => api.edit(draft => {
    for (const track of draft.tracks) track.mute = track.solo = false;
  });

  const switches = [...desk.querySelectorAll('[data-switch]')].map(button => {
    const index = Number(button.closest('[data-channel]').dataset.channel);
    const key = button.dataset.switch;
    button.onclick = () => api.edit(draft => {
      const track = draft.tracks[index];
      track[key] = !track[key];
    });
    return { button, index, key };
  });

  const controls = [...desk.querySelectorAll('input[type="range"]')].map(input => {
    const key = input.dataset.key;
    const index = input.closest('[data-channel]')?.dataset.channel;
    const target = project => index == null ? project : project.tracks[index];
    const label = input.closest('label');
    const valueText = label.querySelector('.pfx-value');
    let group = null, clickGroup = null, previousValue, previousRate;
    const set = value => api.edit(draft => { target(draft)[key] = value; }, group);
    const reset = () => set(target(defaults)[key]);
    input.onpointerdown = () => { group = Symbol(); };
    input.onkeydown = event => {
      if (!event.repeat) group = Symbol();
      if (event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        reset();
      }
    };
    input.oninput = () => set(input.valueAsNumber);
    // Both clicks of a reset should undo to the pre-click value, even if the
    // first click moved the slider away from its original position.
    input.onclick = event => {
      if (event.detail === 1) clickGroup = group;
    };
    input.ondblclick = () => {
      group = clickGroup;
      reset();
    };
    input.onblur = () => { group = null; };

    return project => {
      const value = target(project)[key];
      const sampleRate = key === 'cutoff' ? api.analyser?.context?.sampleRate : undefined;
      if (value === previousValue && sampleRate === previousRate) return;
      previousValue = value;
      previousRate = sampleRate;
      if (input.valueAsNumber !== value) input.value = String(value);
      const display = readout(key, value, sampleRate);
      valueText.textContent = display;
      input.setAttribute('aria-valuetext', display);
      const ratio = key === 'pan' ? (value + 1) / 2 : value;
      label.style.setProperty('--pos', ratio * 100 + '%');
    };
  });

  let playing;
  function update() {
    const project = api.project;
    if (playing !== api.playing) {
      playing = api.playing;
      play.innerHTML = playing ? icon('Pause', 16) + '暂停' : icon('Play', 16) + '播放';
    }
    undo.disabled = !api.canUndo;
    redo.disabled = !api.canRedo;
    clear.disabled = !project.tracks.some(track => track.mute || track.solo);
    channels.forEach((section, index) => {
      section.classList.toggle('pfx-quiet', !isAudible(project, index));
    });
    for (const { button, index, key } of switches) {
      button.setAttribute('aria-pressed', String(project.tracks[index][key]));
    }
    for (const sync of controls) sync(project);
  }
  update();
  return {
    update,
    destroy() {
      stopMeter();
      desk.remove();
    },
  };
}
