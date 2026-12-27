import { patternSeconds } from './events.js';
import { icon } from './icons.js';
import { TRACKS } from './model.js';

const LIMIT = 64;
const LETTERS = 'ABCDEFGH';
export const ARRANGE_COLORS = Object.freeze([
  '#adffd6', '#77ceff', '#bdacff', '#f59ac4', '#ffa383', '#f8d474', '#b4e282', '#78e1ed',
]);
const two = n => String(n).padStart(2, '0');

function duration(seconds) {
  const tenths = Math.round(seconds * 10);
  return `${two(Math.floor(tenths / 600))}:${two(Math.floor(tenths / 10) % 60)}.${tenths % 10}`;
}

// Draw a compact 16 x 8 activity grid. The muted dots stay visible for empty patterns.
function drawPreview(canvas, pattern) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  let count = 0;
  pattern.lanes.forEach((lane, row) => {
    lane.forEach((step, column) => {
      ctx.fillStyle = step ? TRACKS[row].color : '#2d3038';
      ctx.globalAlpha = step ? 0.45 + 0.55 * step.velocity : 1;
      ctx.fillRect(column * 10 + Math.floor(column / 4) * 3, row * 10, 8, 7);
      if (step) count++;
    });
  });
  return count;
}

function tool(action, name, label) {
  return `<button type="button" class="icon-btn" data-op="${action}"
    aria-label="${label}" title="${label}">${icon(name, 16)}</button>`;
}

export function mountArrange(container, api) {
  const root = document.createElement('div');
  root.className = 'arranger';
  root.innerHTML = `
    <div class="arr-head">
      <strong>片段库</strong>
      <span class="arr-prompt"></span>
      <span class="arr-tempo"></span>
    </div>
    <div class="arr-bank" role="group" aria-label="添加片段">
      ${Array.from(LETTERS, (letter, i) => `
        <button type="button" data-add="${i}" style="--arr-color:${ARRANGE_COLORS[i]}">
          <span>${letter}${icon('Plus', 15)}</span>
          <canvas width="167" height="77" aria-hidden="true"></canvas>
        </button>`).join('')}
    </div>
    <div class="arr-head">
      <strong>编曲顺序</strong><span class="arr-count"></span>
      <span class="arr-hint">拖动小节排序</span>
      <span class="arr-time" title="编曲总时长"></span>
    </div>
    <div class="arr-bars" role="group" aria-label="编曲小节，用左右键选择，按住 Alt 加左右键移动，删除键移除"></div>
    <div class="arr-tools">
      <span class="arr-desc" role="status"></span>
      <div role="group" aria-label="编辑选中小节">
        ${tool('left', 'ArrowLeft', '向前移动一小节')}
        ${tool('right', 'ArrowRight', '向后移动一小节')}
        ${tool('copy', 'Copy', '在后面重复此小节')}
        ${tool('remove', 'Trash2', '移除此小节')}
      </div>
      <div role="group" aria-label="工程历史">
        ${tool('undo', 'Undo2', '撤销上次编辑')}
        ${tool('redo', 'Redo2', '重做上次编辑')}
      </div>
    </div>
    <div class="arr-footer">
      <button type="button" data-op="edit" class="btn ghost">${icon('Pencil', 15)}<span></span></button>
      <div>
        ${tool('stop', 'Square', '停止播放并回到开头')}
        <button type="button" class="btn" data-op="play"></button>
        <button type="button" class="btn primary" data-op="done">完成</button>
      </div>
    </div>`;
  container.append(root);
  const find = selector => root.querySelector(selector);
  const bars = find('.arr-bars');
  const bank = [...root.querySelectorAll('[data-add]')];
  const controls = Object.fromEntries([...root.querySelectorAll('[data-op]')].map(b => [b.dataset.op, b]));
  const playIcons = { play: icon('Play', 15), pause: icon('Pause', 15) };
  let selected = api.mode === 'song' ? (api.position?.chainIndex ?? 0) : 0;
  let project, playhead, dragSource, dropTarget;

  function onStep(position) {
    const active = api.mode === 'song' && position ? bars.children[position.chainIndex] : null;
    if (playhead !== active) {
      playhead?.removeAttribute('aria-current');
      playhead = active;
      playhead?.setAttribute('aria-current', 'step');
    }
    if (active) active.style.setProperty('--arr-progress', (position.stepIndex + 1) / 16);
  }

  function updateSelection() {
    const { chain } = api.project;
    selected = Math.min(selected, chain.length - 1);
    for (const [i, bar] of Array.from(bars.children).entries()) {
      bar.tabIndex = i === selected ? 0 : -1;
      bar.setAttribute('aria-pressed', String(i === selected));
    }
    const letter = LETTERS[chain[selected]];
    find('.arr-desc').textContent = `第 ${two(selected + 1)} 小节 · ${letter}`;
    controls.edit.querySelector('span').textContent = `编辑片段 ${letter}`;
    controls.left.disabled = selected === 0;
    controls.right.disabled = selected === chain.length - 1;
    controls.copy.disabled = chain.length >= LIMIT;
    controls.remove.disabled = chain.length === 1;
  }

  function drawProject() {
    const { chain, patterns, bpm } = project;
    const full = chain.length >= LIMIT;
    find('.arr-prompt').textContent = full ? '已达小节上限' : '点击添加至末尾';
    find('.arr-tempo').textContent = `${bpm} BPM`;
    find('.arr-count').textContent = `${chain.length} / ${LIMIT}`;
    find('.arr-time').textContent = duration(patternSeconds(project) * chain.length);
    bank.forEach((button, i) => {
      const count = drawPreview(button.querySelector('canvas'), patterns[i]);
      const label = `添加片段 ${LETTERS[i]}（${count ? count + ' 个音符' : '空片段'}）`;
      button.setAttribute('aria-label', label);
      button.title = label;
      button.disabled = full;
    });

    // Keep existing buttons alive across edits to preserve keyboard focus and scroll.
    while (bars.children.length > chain.length) bars.lastElementChild.remove();
    chain.forEach((id, i) => {
      let button = bars.children[i];
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.draggable = true;
        button.dataset.bar = i;
        button.innerHTML = `<small>${two(i + 1)}</small><b></b>${icon('GripVertical', 14)}`;
        bars.append(button);
      }
      button.style.setProperty('--arr-color', ARRANGE_COLORS[id]);
      button.querySelector('b').textContent = LETTERS[id];
      button.setAttribute('aria-label', `${two(i + 1)}${LETTERS[id]} · 第 ${i + 1} 小节，片段 ${LETTERS[id]}`);
    });
    updateSelection();
  }

  function update() {
    if (project !== api.project) {
      project = api.project;
      drawProject();
    }
    controls.undo.disabled = !api.canUndo;
    controls.redo.disabled = !api.canRedo;
    controls.stop.disabled = !api.playing && !api.position;
    const song = api.mode === 'song';
    const pause = song && api.playing;
    const text = pause ? '暂停编曲' : song && api.position ? '继续播放' : '播放编曲';
    if (controls.play.textContent !== text) {
      controls.play.innerHTML = (pause ? playIcons.pause : playIcons.play) + text;
    }
    onStep(api.position);
  }

  function reveal(focus) {
    const target = bars.children[selected];
    if (focus) target.focus({ preventScroll: true });
    // Restrict scrolling to the sequence itself. Keep the palette in place when appending.
    const top = target.offsetTop;
    const bottom = top + target.offsetHeight;
    if (bars.scrollTop > top) bars.scrollTop = top;
    else if (bottom > bars.scrollTop + bars.clientHeight) bars.scrollTop = bottom - bars.clientHeight;
  }

  function select(index, focus) {
    selected = index;
    updateSelection();
    reveal(focus);
  }

  function edit(index, change) {
    const focused = document.activeElement;
    const fromBar = bars.contains(focused);
    api.edit(draft => change(draft.chain));
    select(index, fromBar || focused?.disabled);
  }

  function move(from, to) {
    if (from === to || to < 0 || to >= project.chain.length) return;
    edit(to, chain => chain.splice(to, 0, chain.splice(from, 1)[0]));
  }

  function remove(index = selected) {
    if (project.chain.length > 1) edit(index, chain => chain.splice(index, 1));
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const { op, add, bar } = button.dataset;
    if (add !== undefined && project.chain.length < LIMIT) {
      edit(project.chain.length, chain => chain.push(Number(add)));
    } else if (bar !== undefined) {
      select(Number(bar), true);
    } else {
      switch (op) {
        case 'left': move(selected, selected - 1); break;
        case 'right': move(selected, selected + 1); break;
        case 'copy': edit(selected + 1, chain => chain.splice(selected + 1, 0, chain[selected])); break;
        case 'remove': remove(); break;
        case 'undo': api.undo(); break;
        case 'redo': api.redo(); break;
        case 'edit':
          api.setPattern(project.chain[selected]);
          api.closeModal();
          break;
        case 'play':
          if (api.mode !== 'song') api.setMode('song');
          api.play();
          break;
        case 'stop': api.stop(); break;
        case 'done': api.closeModal(); break;
      }
    }
  });

  bars.addEventListener('keydown', event => {
    const index = Number(event.target.dataset.bar);
    if (!Number.isInteger(index)) return;
    const { key } = event;
    const last = project.chain.length - 1;
    if (key === 'Delete' || key === 'Backspace') {
      if (!event.repeat) remove(index);
    } else if (key === 'Home' || key === 'End') {
      select(key === 'Home' ? 0 : last, true);
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const next = index + (key === 'ArrowLeft' ? -1 : 1);
      if (event.altKey) move(index, next);
      else if (next >= 0 && next <= last) select(next, true);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });

  function clearDrag() {
    dragSource?.classList.remove('arr-dragging');
    dropTarget?.removeAttribute('data-insert');
    dragSource = dropTarget = null;
  }

  bars.addEventListener('dragstart', event => {
    dragSource = event.target.closest('[data-bar]');
    if (!dragSource) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-pulseforge-bar', dragSource.dataset.bar);
    dragSource.classList.add('arr-dragging');
  });
  bars.addEventListener('dragover', event => {
    if (!dragSource) return;
    const target = event.target.closest('[data-bar]');
    dropTarget?.removeAttribute('data-insert');
    if (!target || target === dragSource) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    dropTarget = target;
    target.dataset.insert = Number(target.dataset.bar) < Number(dragSource.dataset.bar) ? 'before' : 'after';
  });
  bars.addEventListener('drop', event => {
    if (!dragSource) return;
    event.preventDefault();
    const target = event.target.closest('[data-bar]');
    if (target) move(Number(dragSource.dataset.bar), Number(target.dataset.bar));
    clearDrag();
  });
  bars.addEventListener('dragend', clearDrag);

  update();
  // The host can mount before showModal(), when layout metrics are still zero.
  const firstFrame = requestAnimationFrame(() => reveal(false));
  return {
    update, onStep,
    destroy() {
      cancelAnimationFrame(firstFrame);
      root.remove();
    },
  };
}
