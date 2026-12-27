import { TRACKS, SCALES, ROOTS, createStep, isAudible, noteName } from './model.js';
import { icon } from './icons.js';
import { trackIcon } from './grid.js';
import { connectMidi, midiAvailable } from './midi-input.js';

const NOTES = 'ZSXDCVGBHNJMQ2W3ER5T6Y7UI';
const PADS = '890-';
const SCALES_ZH = { minor: '小调', major: '大调', pentatonic: '五声', dorian: '多利亚' };
const code = key => key === '-' ? 'Minus' : /\d/.test(key) ? 'Digit' + key : 'Key' + key;
const noteCodes = [...NOTES].map(code);
const padCodes = [...PADS].map(code);
const fixed = n => String(n).padStart(2, '0');
const drums = note => [35, 36].includes(note) ? 0 : [37, 38, 39, 40].includes(note) ? 1
  : [42, 44, 46].includes(note) ? 2 : 3;

function button(name, symbol, label) {
  return `<button type="button" class="icon-btn" data-action="${name}"
    title="${label}" aria-label="${label}">${icon(symbol, 17)}</button>`;
}

function keys(from, letters, whites) {
  let x = 0;
  const keys = [...letters].map((letter, i) => {
    const black = [1, 3, 6, 8, 10].includes(i);
    const style = black ? `left:${100 * x / whites}%` : '';
    if (!black) x++;
    return `<button type="button" class="pfi-key ${black ? 'pfi-black' : ''}"
      style="${style}" data-note="${from + i}" aria-keyshortcuts="${letter}">
      <i></i><b>${letter}</b> <span></span>
    </button>`;
  });
  return `<div class="pfi-bank" style="--whites:${whites}">${keys.join('')}</div>`;
}

function layout() {
  return `
    <div class="pfi-bar">
      <div class="pfi-group">
        <button type="button" class="btn primary" data-action="play"></button>
        ${button('stop', 'Square', '停止并回到开头')}
        <button type="button" class="btn" data-action="record">${icon('Circle', 13)}<span></span></button>
      </div>
      <div class="pfi-group pfi-history">
        ${button('undo', 'Undo2', '撤销录制')}${button('redo', 'Redo2', '重做录制')}
      </div>
      <label class="pfi-guard"><input type="checkbox">仅填空步</label>
      <button type="button" class="btn" data-action="midi">${icon('Piano', 16)}<span>连接 MIDI</span></button>
    </div>
    <div class="pfi-monitor">
      <div class="pfi-caption">
        <span class="pfi-time"></span>
        <span class="pfi-live" role="status"></span>
        <span class="pfi-state"></span>
      </div>
      <div class="pfi-meter" role="img" aria-label="当前片段八轨十六步与播放位置">
        ${Array.from({ length: 16 }, () =>
          `<div>${TRACKS.map(t => `<i style="--color:${t.color}"></i>`).join('')}</div>`
        ).join('')}
      </div>
    </div>
    <div class="pfi-setup">
      <div class="pfi-tracks" role="group" aria-label="键盘音色">
        ${TRACKS.slice(4).map((t, i) =>
          `<button type="button" style="--color:${t.color}" data-voice="${i+4}">${trackIcon(i+4, 17)}${t.zh}</button>`
        ).join('')}
      </div>
      <div class="pfi-level">
        <label>力度<input class="line-slider" aria-label="演奏力度" type="range" min="1" max="100" value="85"></label>
        <output></output>
      </div>
      <label class="pfi-length">时值<select class="field" aria-label="键盘时值">
        ${[1, 2, 4, 8, 16].map(n => `<option value="${n}">${n} 步</option>`).join('')}
      </select></label>
    </div>
    <div class="pfi-guide">
      <span class="pfi-tonality"></span>
      <div class="pfi-octave">
        ${button('down', 'Minus', '降低一个八度 [')}<span></span>${button('up', 'Plus', '升高一个八度 ]')}
      </div>
    </div>
    <div class="pfi-keys" role="group" aria-label="双八度键盘">
      ${keys(0, NOTES.slice(0, 12), 7)}${keys(12, NOTES.slice(12), 8)}
    </div>
    <div class="pfi-pads" role="group" aria-label="鼓垫">
      ${TRACKS.slice(0, 4).map((t, i) =>
        `<button type="button" class="pfi-pad" style="--color:${t.color}" data-pad="${i}"
          title="${t.zh} · ${PADS[i]}" aria-keyshortcuts="${PADS[i]}">
          ${trackIcon(i, 24)}<span>${t.zh} <small>${t.name}</small></span><b>${PADS[i]}</b>
        </button>`
      ).join('')}
    </div>
    <div class="pfi-footer">
      <div class="pfi-hint muted"><span></span><span class="pfi-midi-status" role="status"></span></div>
      <button type="button" class="btn" data-action="done">${icon('Check', 16)}完成</button>
    </div>`;
}

/** Everything except explicit takes lives in the panel. Controls do not
 * rewrite the project, even when changing keyboard voice or octave. */
export function mountPerform(parent, api) {
  const root = document.createElement('div');
  root.className = 'pfi';
  root.innerHTML = layout();
  parent.replaceChildren(root);
  const get = selector => root.querySelector(selector);
  const all = selector => [...root.querySelectorAll(selector)];
  const actions = Object.fromEntries(all('[data-action]').map(b => [b.dataset.action, b]));
  const keyboard = all('.pfi-key');
  const pads = all('.pfi-pad');
  const voices = all('[data-voice]');
  const meter = all('.pfi-meter > div');
  const velocity = get('.pfi-level input');
  const length = get('.pfi-length select');
  const protect = get('.pfi-guard input');
  const live = get('.pfi-live');
  const status = get('.pfi-midi-status');
  const octaves = TRACKS.map(t => Math.floor(t.base / 12) * 12);
  const listeners = new AbortController();
  const held = new Map(), flashes = new Map();
  let voice = api.track >= 4 ? api.track : 6;
  let take, playing, keyRange, lastPattern, lastHead;
  let past = 0, future = 0;
  let midi, closed = false;
  const base = () => octaves[voice];
  const pattern = () => api.project.patterns[api.patternIndex];
  const position = () => api.position?.stepIndex ?? 0;
  const changed = () => take && take.before !== api.project;

  function finish() {
    if (changed()) past++;
    take = null;
  }

  function toggleTake() {
    if (take) finish();
    else {
      if (!api.playing) api.play();
      if (!api.playing) return;
      take = { before: api.project, group: Symbol(), pattern: api.patternIndex };
    }
    update();
  }

  function restore(redo) {
    if (redo ? actions.redo.disabled : actions.undo.disabled) return;
    finish();
    if (redo) { past++; future--; api.redo(); }
    else { past--; future++; api.undo(); }
    update();
  }

  // Quantize against the audible playhead. All hits of a continuous take use
  // the same history key, including hits that cross a loop boundary.
  function hit(track, note, amount = velocity.valueAsNumber / 100) {
    if (closed) return;
    const meta = TRACKS[track];
    const event = createStep(track, {
      note, velocity: Math.max(0.01, amount), length: track < 4 ? 1 : Number(length.value),
    });
    const playable = isAudible(api.project, track) && api.project.master && api.project.tracks[track].volume;
    if (playable) api.preview(track, event);
    const label = track < 4 ? meta.zh : meta.zh + ' ' + noteName(note);
    let feedback = label + ' · ' + Math.round(100 * amount) + '%';
    if (take && api.playing && api.patternIndex === take.pattern) {
      const step = position();
      if (protect.checked && pattern().lanes[track][step]) {
        feedback = label + ' · 已有音符';
      } else {
        const before = api.project;
        api.edit(p => { p.patterns[take.pattern].lanes[track][step] = event; }, take.group);
        if (before !== api.project) future = 0;
        api.select(track, step);
        feedback = label + ' · 第 ' + fixed(step + 1) + ' 步';
      }
    }
    live.style.color = meta.color;
    live.textContent = feedback + (playable ? '' : ' · 静音');
  }

  function release(id) {
    const key = held.get(id);
    held.delete(id);
    if (key && ![...held.values()].includes(key)) key.classList.remove('pfi-held');
  }

  function releaseAll() {
    for (const id of held.keys()) release(id);
  }

  function flash(key) {
    if (!key) return;
    key.classList.add('pfi-flash');
    clearTimeout(flashes.get(key));
    flashes.set(key, setTimeout(() => {
      key.classList.remove('pfi-flash');
      flashes.delete(key);
    }, 115));
  }

  function press(key, id) {
    if (held.has(id) && held.get(id) === key) return;
    release(id);
    held.set(id, key);
    if (!key) return;
    key.classList.add('pfi-held');
    flash(key);
    const pad = key.dataset.pad;
    if (pad !== undefined) hit(+pad, TRACKS[pad].base);
    else hit(voice, base() + Number(key.dataset.note));
  }

  function shift(direction) {
    octaves[voice] = Math.max(12, Math.min(84, base() + 12 * direction));
    update();
  }

  function onMidi({ note, velocity, channel }) {
    if (closed) return;
    if (channel === 10) {
      const track = drums(note);
      flash(pads[track]);
      hit(track, TRACKS[track].base, velocity);
    } else if (note >= 12 && note <= 108) {
      flash(keyboard[note - base()]);
      hit(voice, note, velocity);
    } else live.textContent = '音高超出 C0 – C8';
  }

  if (!midiAvailable()) {
    actions.midi.disabled = true;
    actions.midi.title = '此页面不支持 Web MIDI，请尝试 HTTPS 或 localhost';
  }
  actions.midi.onclick = async () => {
    const label = actions.midi.querySelector('span');
    if (midi) {
      midi.disconnect();
      midi = null;
      label.textContent = '连接 MIDI';
      status.textContent = '';
      return;
    }
    actions.midi.disabled = true;
    label.textContent = '连接中…';
    try {
      const session = await connectMidi({
        onNote: onMidi,
        onStatus(message) { if (!closed) status.textContent = message; },
      });
      if (closed) return session.disconnect();
      midi = session;
      label.textContent = '断开 MIDI';
    } catch (error) {
      if (!closed) {
        label.textContent = '连接 MIDI';
        status.textContent = error.message;
      }
    } finally { actions.midi.disabled = false; }
  };

  actions.up.onclick = () => shift(1);
  actions.down.onclick = () => shift(-1);
  actions.play.onclick = () => api.play();
  actions.stop.onclick = () => api.stop();
  actions.record.onclick = toggleTake;
  actions.undo.onclick = () => restore(false);
  actions.redo.onclick = () => restore(true);
  actions.done.onclick = () => api.closeModal();
  voices.forEach((b, i) => {
    b.onclick = () => { voice = i + 4; api.select(voice, api.step); };
  });
  velocity.oninput = () => {
    get('.pfi-level output').textContent = velocity.value + '%';
    velocity.style.setProperty('--pos', velocity.value + '%');
  };
  velocity.oninput();
  protect.onchange = () => update();

  // Capture per pointer so multitouch chords and glissandi do not steal
  // another finger's state. Audio uses fixed gates from the duration control.
  const surface = target => target?.closest('.pfi-key,.pfi-pad');
  root.onpointerdown = e => {
    const key = surface(e.target);
    if (!key || e.button !== 0) return;
    e.preventDefault();
    root.setPointerCapture(e.pointerId);
    press(key, e.pointerId);
  };
  root.onpointermove = e => {
    if (!held.has(e.pointerId)) return;
    const key = surface(document.elementFromPoint(e.clientX, e.clientY));
    press(key && root.contains(key) ? key : null, e.pointerId);
  };
  root.onpointerup = root.onpointercancel = root.onlostpointercapture = e => release(e.pointerId);
  root.oncontextmenu = e => { if (surface(e.target)) e.preventDefault(); };
  root.onclick = e => {
    const key = surface(e.target);
    if (e.detail !== 0 || !key) return;
    press(key, 'assistive');
    release('assistive');
  };

  const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: listeners.signal });
  listen(window, 'keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.target.closest?.('textarea,[contenteditable=true]')) return;
    if (e.ctrlKey || e.metaKey) {
      if (['KeyZ', 'KeyY'].includes(e.code)) {
        e.preventDefault();
        if (!e.repeat) restore(e.shiftKey || e.code === 'KeyY');
      }
      return;
    }
    const key = keyboard[noteCodes.indexOf(e.code)] ?? pads[padCodes.indexOf(e.code)];
    if (key) {
      e.preventDefault();
      if (!e.repeat) press(key, e.code);
    } else if (['BracketLeft', 'BracketRight'].includes(e.code)) {
      e.preventDefault();
      if (!e.repeat) shift(e.code === 'BracketRight' ? 1 : -1);
    }
  });
  listen(window, 'keyup', e => release(e.code));
  listen(window, 'blur', releaseAll);
  listen(document, 'visibilitychange', () => {
    if (document.hidden) { releaseAll(); finish(); update(); }
  });

  function onStep(pos) {
    const head = pos?.stepIndex;
    if (lastHead !== meter[head]) {
      lastHead?.classList.remove('pfi-head');
      lastHead = meter[head];
      lastHead?.classList.add('pfi-head');
    }
    get('.pfi-time').textContent = '片段 ' + 'ABCDEFGH'[api.patternIndex] + ' · '
      + api.project.bpm + ' BPM · ' + fixed((head ?? 0) + 1);
  }

  function update() {
    if (take && (!api.playing || take.pattern !== api.patternIndex)) finish();
    if (api.playing !== playing) {
      playing = api.playing;
      actions.play.innerHTML = playing ? icon('Pause', 16) + '暂停' : icon('Play', 16) + '播放';
    }
    root.classList.toggle('pfi-recording', Boolean(take));
    actions.record.setAttribute('aria-pressed', String(Boolean(take)));
    actions.record.querySelector('span').textContent = take ? '结束录制' : '录制';
    actions.undo.disabled = !api.canUndo || (!past && !changed());
    actions.redo.disabled = !api.canRedo || !future;
    get('.pfi-state').textContent = take ? '录制中 · 1/16' : '试听';
    get('.pfi-hint span').textContent = (take ? '正在写入当前步。' : '点击录制后写入当前步。')
      + (protect.checked ? '已有音符会保留。' : '同轨同一步保留最后一次演奏。')
      + '一次撤销可回退整次录制。';
    if (pattern() !== lastPattern) {
      lastPattern = pattern();
      meter.forEach((col, step) => {
        [...col.children].forEach((lamp, track) => {
          const hit = lastPattern.lanes[track][step];
          lamp.style.opacity = hit ? 0.45 + hit.velocity * 0.55 : 0;
        });
      });
    }
    const { root: tonic, scale } = api.project;
    const range = [voice, base(), tonic, scale].join('/');
    if (range !== keyRange) {
      keyRange = range;
      releaseAll();
      root.style.setProperty('--voice', TRACKS[voice].color);
      voices.forEach((el, i) => el.setAttribute('aria-pressed', String(voice === i + 4)));
      actions.down.disabled = base() === 12;
      actions.up.disabled = base() === 84;
      get('.pfi-octave span').textContent = noteName(base()) + ' – ' + noteName(base() + 24);
      get('.pfi-tonality').textContent = ROOTS[tonic] + ' ' + SCALES_ZH[scale] + ' · 亮点为音阶内音';
      keyboard.forEach((el, i) => {
        const degree = (base() + i - tonic) % 12;
        const name = noteName(base() + i);
        el.classList.toggle('pfi-scale', SCALES[scale].includes(degree));
        el.classList.toggle('pfi-tonic', degree === 0);
        el.querySelector('span').textContent = name;
        el.title = name + ' · ' + NOTES[i];
      });
    }
    onStep(api.position);
  }

  update();
  return {
    update, onStep,
    destroy() {
      closed = true;
      finish();
      listeners.abort();
      midi?.disconnect();
      for (const timer of flashes.values()) clearTimeout(timer);
      root.remove();
    },
  };
}
