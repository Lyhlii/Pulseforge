import { TRACKS, SCALES, createStep, isAudible, noteName } from './model.js';
import { chordNotes } from './events.js';
import { icon } from './icons.js';

const controls = [
  ['velocity', '力度', 1, 100, '%'],
  ['length', '时值', 1, 16, ' 步'],
  ['chance', '触发概率', 0, 100, '%'],
  ['ratchet', '连击', 1, 4, ' 次'],
];
const count = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
const stepLabel = i => String(i + 1).padStart(2, '0');
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

// Keep a single octave visible, preferring to fit the entire riff if possible.
function octave(lane, track, step) {
  const notes = lane.filter(Boolean).map(s => s.note);
  const first = lane[step]?.note ?? notes[0] ?? TRACKS[track].base;
  const lo = Math.min(first, ...notes);
  const hi = Math.max(first, ...notes);
  const floor = hi - lo <= 12 ? lo : first;
  const ceiling = hi - lo <= 12 ? hi : first;
  return clamp(Math.max(ceiling - 12, Math.floor(floor / 12) * 12), 12, 96);
}

function action(key, glyph, label, withText = false) {
  return `<button type="button" class="${withText ? 'btn' : 'icon-btn'}" data-act="${key}"
    title="${label}" aria-label="${label}">${icon(glyph, 16)}${withText ? label : ''}</button>`;
}

function slider([key, name, min, max]) {
  return `<label class="pfr-control" data-param="${key}">
    <span>${name}</span><b></b>
    <input type="range" min="${min}" max="${max}" step="1" aria-label="${name}">
  </label>`;
}

function panel() {
  return `
    <div class="pfr-bar">
      <div class="pfr-group">
        ${action('prev', 'ChevronLeft', '上一轨')}
        <select class="field pfr-track" aria-label="切换轨道">
          ${TRACKS.map((t, i) => `<option value="${i}">${t.zh} · ${t.name}</option>`).join('')}
        </select>
        ${action('next', 'ChevronRight', '下一轨')}
        <button type="button" class="btn" data-act="solo" title="切换混音器的独奏开关">独奏</button>
      </div>
      <div class="pfr-group">
        ${action('undo', 'Undo2', '撤销')}${action('redo', 'Redo2', '重做')}
        ${action('preview', 'Headphones', '试听', true)}
        <button type="button" class="btn primary" data-act="play"></button>
      </div>
    </div>
    <div class="pfr-info">
      <span class="pfr-location"></span>
      <span class="pfr-sounding" aria-live="polite"></span>
      <span class="pfr-paging"><button type="button">01–08</button><button type="button">09–16</button></span>
      <span class="pfr-octave">
        ${action('down', 'Minus', '下移八度视窗')}<span></span>${action('up', 'Plus', '上移八度视窗')}
      </span>
    </div>
    <div class="pfr-grid" role="group" aria-label="音符与力度网格"></div>
    <div class="pfr-detail">
      <div class="pfr-selection">
        <strong aria-live="polite"></strong>
        ${action('delete', 'Trash2', '删除音符')}
        ${action('add', 'Plus', '添加音符')}
      </div>
      ${controls.map(slider).join('')}
    </div>
    <div class="pfr-footer">
      <div class="muted">
        <span class="pfr-warning"></span>
        点击或拖动写入音符与力度，点步号选中。
        <span class="pfr-desktop">右键拖动擦除，方向键移动，回车写入，Delete 删除。</span>
      </div>
      ${action('done', 'Check', '完成', true)}
    </div>`;
}

export function mountStep(container, api) {
  const root = document.createElement('div');
  root.className = 'pfr';
  root.innerHTML = panel();
  container.replaceChildren(root);
  const get = selector => root.querySelector(selector);
  const grid = get('.pfr-grid');
  const trackSelect = get('.pfr-track');
  const pages = [...root.querySelectorAll('.pfr-paging button')];
  const buttons = Object.fromEntries([...root.querySelectorAll('[data-act]')].map(b => [b.dataset.act, b]));
  const lane = (p = api.project) => p.patterns[api.patternIndex].lanes[api.track];
  const selected = () => lane()[api.step];
  const melodic = () => api.track >= 4;
  const preferred = () => {
    const base = TRACKS[api.track].base;
    return melodic() ? clamp(api.pitch?.(api.track) ?? base, low, low + 12) : base;
  };
  const noteAt = row => melodic() ? low + 12 - row : TRACKS[api.track].base;
  const step = (overrides = {}) => createStep(api.track, { note: preferred(), ...overrides });
  let low = 12, layout, playing, pointer;
  let columns = [], keys = [];
  let cursor = 0;
  let lastTrack = -1;

  function audition(hit) {
    if (isAudible(api.project, api.track)) api.preview(api.track, hit);
    else api.toast('当前轨道无声，请检查静音和独奏开关');
  }

  function select(index, reveal = true) {
    const hit = lane()[index];
    if (reveal && hit && melodic() && (hit.note < low || hit.note > low + 12)) {
      low = octave(lane(), api.track, index);
    }
    if (reveal) cursor = melodic() ? clamp(low + 12 - (hit?.note ?? preferred()), 0, 12) : 0;
    if (api.step !== index) api.select(api.track, index);
    else update();
  }

  function write(index, changes, group = null) {
    api.edit(draft => {
      const current = lane(draft);
      current[index] = changes ? { ...(current[index] ?? step()), ...changes } : null;
    }, group);
  }

  function shift(delta) {
    low = clamp(low + delta, 12, 96);
    update();
  }

  trackSelect.onchange = () => api.select(Number(trackSelect.value), api.step);
  buttons.prev.onclick = () => api.select((api.track + 7) % 8, api.step);
  buttons.next.onclick = () => api.select((api.track + 1) % 8, api.step);
  buttons.up.onclick = () => shift(12);
  buttons.down.onclick = () => shift(-12);
  buttons.play.onclick = () => api.play();
  buttons.preview.onclick = () => audition(selected() ?? step());
  buttons.undo.onclick = () => api.undo();
  buttons.redo.onclick = () => api.redo();
  buttons.delete.onclick = () => write(api.step, null);
  buttons.add.onclick = () => {
    write(api.step, { note: noteAt(cursor) });
    audition(selected());
  };
  buttons.solo.onclick = () => api.edit(draft => {
    const track = draft.tracks[api.track];
    track.solo = !track.solo;
    if (track.solo) track.mute = false;
  });
  buttons.done.onclick = () => api.closeModal();
  pages.forEach((b, page) => { b.onclick = () => select(page * 8 + api.step % 8); });
  root.onkeydown = e => {
    if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) api.redo();
    else api.undo();
  };

  const syncSliders = controls.map(([key, , min, max, unit]) => {
    const label = get(`[data-param="${key}"]`);
    const input = label.querySelector('input');
    const value = label.querySelector('b');
    const factor = unit === '%' ? 100 : 1;
    let group;
    input.onpointerdown = () => { group = Symbol(); };
    input.onkeydown = e => { if (!e.repeat) group = Symbol(); };
    input.onblur = () => { group = null; };
    input.oninput = () => write(api.step, { [key]: input.valueAsNumber / factor }, group);
    input.onchange = () => { if (!api.playing && selected() && isAudible(api.project, api.track)) audition(selected()); };
    return hit => {
      label.hidden = key === 'length' && !melodic();
      input.disabled = !hit;
      const v = Math.round((hit ?? step())[key] * factor);
      if (input.valueAsNumber !== v) input.value = String(v);
      input.style.setProperty('--pos', ((v - min) / (max - min)) * 100 + '%');
      value.textContent = hit ? v + unit : '—';
      input.setAttribute('aria-valuetext', value.textContent);
    };
  });

  function buildGrid() {
    const { scale, root: tonic } = api.project;
    const rows = melodic() ? 13 : 1;
    const keyLabel = n => melodic() ? noteName(n) : TRACKS[api.track].zh;
    function shade(n) {
      if (!melodic()) return '';
      const degree = (n - tonic) % 12;
      if (!degree) return 'pfr-tonic';
      return SCALES[scale].includes(degree) ? 'pfr-diatonic' : '';
    }
    grid.innerHTML = `
      <div class="pfr-keys"><span>步</span>
        ${count(rows, row => {
          const n = noteAt(row);
          return `<button type="button" data-key="${n}" class="${shade(n)}" tabindex="${row ? -1 : 0}"
            title="试听 ${keyLabel(n)}" aria-label="试听 ${keyLabel(n)}">${keyLabel(n)}</button>`;
        })}
        <span>力度</span>
      </div>
      ${count(16, i => `
        <div class="pfr-col" data-index="${i}">
          <button type="button" class="pfr-step" aria-label="选择第 ${stepLabel(i)} 步">
            ${stepLabel(i)}<span></span>
          </button>
          ${count(rows, row => {
            const n = noteAt(row);
            return `<button type="button" class="pfr-cell ${shade(n)}" data-row="${row}" tabindex="-1"
              aria-label="第 ${i + 1} 步 ${keyLabel(n)}" title="第 ${i + 1} 步 · ${keyLabel(n)}"></button>`;
          })}
          <div class="pfr-velocity" title="拖动调整力度" aria-hidden="true"><i></i></div>
        </div>`)}`;
    keys = [...grid.querySelectorAll('[data-key]')];
    columns = [...grid.querySelectorAll('.pfr-col')].map(el => ({
      el, head: el.firstElementChild, velocity: el.lastElementChild.firstElementChild,
      cells: [...el.querySelectorAll('.pfr-cell')], hit: undefined,
    }));
  }

  function drawColumn(column, i) {
    const { el, head, cells, velocity } = column;
    const hit = lane()[i];
    const active = api.step === i;
    el.classList.toggle('pfr-active', active);
    head.setAttribute('aria-pressed', String(active));
    head.tabIndex = active ? 0 : -1;
    if (hit === column.hit && column.cursor === (active ? cursor : -1)) return;
    column.cursor = active ? cursor : -1;
    column.hit = hit;
    velocity.style.height = (hit ? Math.max(3, hit.velocity * 100) : 0) + '%';
    const outside = melodic() && hit ? hit.note > low + 12 ? '↑' : hit.note < low ? '↓' : '' : '';
    head.lastElementChild.textContent = outside;
    head.title = !hit ? '空步' : (melodic() ? noteName(hit.note) : TRACKS[api.track].zh)
      + (outside ? ' · 点击定位音符' : '');
    cells.forEach((cell, row) => {
      const on = Boolean(hit && (!melodic() || noteAt(row) === hit.note));
      cell.setAttribute('aria-pressed', String(on));
      cell.tabIndex = row === column.cursor ? 0 : -1;
      if (on) {
        cell.style.setProperty('--repeats', hit.ratchet);
        cell.style.setProperty('--tail', (hit.length - 1) * 100 + '%');
        cell.classList.toggle('pfr-random', hit.chance < 1);
      }
    });
  }

  // Pointer capture keeps paint strokes coherent across cells, including outside
  // the dialog. Interpolate skipped columns so fast strokes leave no holes.
  function paint(e) {
    const p = pointer;
    if (!p || p.id !== e.pointerId || p.track !== api.track) return;
    const y = p.velocity ? clamp(e.clientY, p.top, p.bottom) : e.clientY;
    const target = document.elementFromPoint(e.clientX, y);
    const col = target?.closest('.pfr-col');
    if (!col || !grid.contains(col)) return;
    const i = Number(col.dataset.index);
    let amount;
    if (p.velocity) {
      const rect = col.lastElementChild.getBoundingClientRect();
      amount = clamp(Math.round(100 * (rect.bottom - e.clientY) / rect.height), 1, 100);
    } else {
      const cell = target.closest('.pfr-cell');
      if (!cell) return;
      amount = Number(cell.dataset.row);
    }
    if (p.index === i && p.amount === amount) return;
    const start = p.index ?? i;
    const distance = Math.abs(i - start);
    api.edit(draft => {
      const current = lane(draft);
      for (let k = distance ? 1 : 0; k <= distance; ++k) {
        const index = start + Math.sign(i - start) * k;
        const value = distance ? Math.round(p.amount + (amount - p.amount) * k / distance) : amount;
        const hit = current[index] ?? step();
        if (p.erase) current[index] = null;
        else if (p.velocity) current[index] = { ...hit, velocity: value / 100 };
        else current[index] = { ...hit, note: noteAt(value) };
      }
    }, p.group);
    p.index = i;
    p.amount = amount;
    cursor = !melodic() ? 0 : p.velocity ? clamp(low + 12 - (lane()[i]?.note ?? preferred()), 0, 12) : amount;
    select(i, false);
    if (!p.erase && !p.velocity && !api.playing && isAudible(api.project, api.track)) {
      api.preview(api.track, lane()[i]);
    }
  }

  grid.onpointerdown = e => {
    if (pointer || ![0, 2].includes(e.button) || !e.target.closest('.pfr-cell,.pfr-velocity')) return;
    e.preventDefault();
    grid.setPointerCapture(e.pointerId);
    pointer = {
      id: e.pointerId, track: api.track, group: Symbol(), velocity: Boolean(e.target.closest('.pfr-velocity')),
      top: Math.max(0, grid.getBoundingClientRect().top + 8),
      bottom: Math.min(innerHeight - 1, grid.getBoundingClientRect().bottom - 8),
      erase: e.button === 2 || e.altKey,
    };
    paint(e);
  };
  grid.onpointermove = paint;
  grid.onpointerup = e => {
    if (pointer?.id !== e.pointerId) return;
    if (pointer.velocity && !pointer.erase && !api.playing && selected()) audition(selected());
    columns[api.step].cells[cursor]?.focus({ preventScroll: true });
    pointer = null;
  };
  grid.onpointercancel = grid.onlostpointercapture = e => {
    if (pointer?.id === e.pointerId) pointer = null;
  };
  grid.oncontextmenu = e => e.preventDefault();
  grid.onclick = e => {
    const key = e.target.closest('[data-key]');
    if (key) return audition(step({ note: Number(key.dataset.key) }));
    const col = e.target.closest('.pfr-col');
    if (!col) return;
    const index = Number(col.dataset.index);
    if (e.target.closest('.pfr-step')) return select(index);
    if (e.detail !== 0 || !e.target.matches('.pfr-cell')) return;
    cursor = Number(e.target.dataset.row);
    write(index, { note: noteAt(cursor) });
    select(index, false);
    audition(selected());
  };
  grid.onkeydown = e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.target.matches('[data-key]')) {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const current = Number(e.target.dataset.key);
      const next = grid.querySelector(`[data-key="${current + (e.key === 'ArrowUp' ? 1 : -1)}"]`);
      if (next) {
        e.target.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
      }
      return;
    }
    if (!e.target.matches('.pfr-cell,.pfr-step')) return;
    const header = e.target.matches('.pfr-step');
    let index = Number(e.target.closest('.pfr-col').dataset.index);
    if (e.key === 'Delete' || e.key === 'Backspace') write(index, null);
    else if (e.key === 'ArrowLeft') index = Math.max(0, index - 1);
    else if (e.key === 'ArrowRight') index = Math.min(15, index + 1);
    else if (e.key === 'Home') index = 0;
    else if (e.key === 'End') index = 15;
    else if (!header && melodic() && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      cursor += e.key === 'ArrowDown' ? 1 : -1;
      if (cursor < 0 && low < 96) low++;
      if (cursor > 12 && low > 12) low--;
      cursor = clamp(cursor, 0, 12);
    } else return;
    e.preventDefault();
    select(index, header);
    (header ? columns[index].head : columns[index].cells[cursor]).focus();
  };

  function onStep(position) {
    const index = position?.patternIndex === api.patternIndex ? position.stepIndex : -1;
    columns.forEach(({ el }, i) => el.classList.toggle('pfr-playing', i === index));
  }

  function update() {
    if (lastTrack !== api.track) {
      lastTrack = api.track;
      trackSelect.value = String(api.track);
      root.style.setProperty('--ink', TRACKS[api.track].color);
      root.classList.toggle('pfr-drums', !melodic());
      low = octave(lane(), api.track, api.step);
      cursor = melodic() ? low + 12 - (selected()?.note ?? preferred()) : 0;
    }
    const nextLayout = [api.track, low, api.project.scale, api.project.root].join('/');
    if (layout !== nextLayout) {
      layout = nextLayout;
      buildGrid();
    }
    if (playing !== api.playing) {
      playing = api.playing;
      buttons.play.innerHTML = playing ? icon('Pause', 16) + '暂停' : icon('Play', 16) + '播放';
    }
    const hit = selected();
    buttons.solo.setAttribute('aria-pressed', String(api.project.tracks[api.track].solo));
    buttons.undo.disabled = !api.canUndo;
    buttons.redo.disabled = !api.canRedo;
    buttons.down.disabled = low === 12;
    buttons.up.disabled = low === 96;
    buttons.delete.hidden = !hit;
    buttons.add.hidden = Boolean(hit);
    get('.pfr-location').textContent = '片段 ' + String.fromCharCode(65 + api.patternIndex) + ' · 第 ' + stepLabel(api.step) + ' 步';
    const notes = !hit || !melodic() ? [] : api.track === 5 ? chordNotes(api.project, hit.note) : [hit.note];
    const tune = api.project.tracks[api.track].tune;
    const sounding = get('.pfr-sounding');
    // Reserve room on narrow screens so the grid stays still during a stroke.
    sounding.hidden = !melodic() || (api.track !== 5 && !tune);
    sounding.textContent = notes.length ? '发音  ' + notes.map(n => noteName(n + tune)).join(' · ')
      : api.track === 5 ? '选择和弦根音' : '选择音符';
    keys.forEach(key => key.classList.toggle('pfr-voiced', notes.includes(Number(key.dataset.key))));
    get('.pfr-octave span').textContent = noteName(low) + ' – ' + noteName(low + 12);
    get('.pfr-selection strong').textContent = !hit ? '空步' : melodic() ? noteName(hit.note) : TRACKS[api.track].zh;
    get('.pfr-warning').textContent = isAudible(api.project, api.track) ? '' : '当前轨道已静音或其他轨道正在独奏。';
    const page = Math.floor(api.step / 8);
    grid.dataset.page = String(page);
    pages.forEach((b, i) => b.setAttribute('aria-pressed', String(i === page)));
    columns.forEach(drawColumn);
    syncSliders.forEach(sync => sync(hit));
    onStep(api.position);
  }

  update();
  return { update, onStep, destroy() { pointer = null; root.remove(); } };
}
