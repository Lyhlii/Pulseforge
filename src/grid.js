import { TRACKS, createStep, isAudible, noteName } from './model.js';
import { icon } from './icons.js';

export const letter = (index) => 'ABCDEFGH'[index];
export const keys = 'ASDFGHJK';
const parts = [
  '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M5 19l-2 2m16-2 2 2"/>',
  '<ellipse cx="12" cy="10" rx="9" ry="3"/><path d="M3 10v7c3 4 15 4 18 0v-7M6 4l8 6m5-7-8 7M7 13v6m10-6v6"/>',
  '<path d="M12 3v18m-9-9 9-4 9 4zM3 15h18M9 21h6"/>',
  '<path d="m3 13 3-4 15 2v3L6 19zM6 9v10m9-9 2-6"/>',
  '<path d="M2 12c4-17 6 17 10 0s6 17 10 0"/>',
  '<path d="M4 5h16v14H4zM9 5v8m6-8v8m-3 0v6"/>',
  '<path d="M3 16V9l9-4v14l9-4V8"/>',
  '<path d="M5 16c3-4 0-11 7-11s4 7 7 11H5zm5 3a2 2 0 0 0 4 0m-2-16v2"/>',
];

export function trackIcon(i, size = 21) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${parts[i]}</svg>`;
}

const counts = Array.from({ length: 16 }, (_, i) => i);

export function mountGrid(api) {
  const box = document.querySelector('#matrix');
  const patterns = document.querySelector('#patterns');
  const chain = document.querySelector('#chain');
  const cells = (fn) =>
    [0, 1, 2, 3]
      .map(
        (b) =>
          `<div class="beat">${counts
            .slice(b * 4, b * 4 + 4)
            .map(fn)
            .join('')}</div>`,
      )
      .join('');
  patterns.innerHTML = TRACKS.map(
    (_, i) => `<button aria-label="片段 ${letter(i)}">${letter(i)}</button>`,
  ).join('');
  [...patterns.children].forEach((el, i) => (el.onclick = () => api.setPattern(i)));

  box.innerHTML =
    `<div class="seq-row counter"><span>轨道<span>静音 / 独奏</span></span>${cells((s) => `<span data-col="${s}">${String(s + 1).padStart(2, '0')}</span>`)}</div>` +
    TRACKS.map(
      (t, i) => `<div class="seq-row lane" data-track="${i}" style="--ink:${t.color}">
      <div class="track-label">
        <button class="track-hit" aria-label="${t.name} · 试听${t.zh}" title="${t.zh} · 按 ${keys[i]} 试听">${trackIcon(i)}<strong>${t.name}</strong></button>
        <button class="switch mute" title="静音" aria-label="${t.zh}静音">M</button>
        <button class="switch solo" title="独奏" aria-label="${t.zh}独奏">S</button>
      </div>
      ${cells((s) => `<button class="pad" data-step="${s}" data-col="${s}"></button>`)}
    </div>`,
    ).join('');
  const rows = [...box.querySelectorAll('.lane')];
  const cols = counts.map((c) => box.querySelectorAll(`[data-col="${c}"]`));
  const buttons = rows.map((r) => [...r.querySelectorAll('.pad')]);
  const flags = rows.map((r) => [...r.querySelectorAll('.switch')]);
  let last = null,
    lastIndex,
    lastTrack,
    focusIndex = [0, 0],
    current = null,
    drag;
  // Keep the focusable cell visible. Only an explicit selection turns the
  // page, so the advancing playhead can never move a pad under a finger.
  const pages = document.querySelector('#beat-pages');
  const groups = [...box.querySelectorAll('.beat')];
  const compact = matchMedia('(max-width:750px)'),
    narrow = matchMedia('(max-width:479px)');
  let pageSize, pageIndex;
  function showPage() {
    const page = Math.floor(api.step / pageSize);
    if (page === pageIndex) return;
    pageIndex = page;
    groups.forEach((g, i) => {
      g.hidden = Math.floor((4 * (i % 4)) / pageSize) !== page;
    });
    [...pages.children].forEach((el, i) => el.setAttribute('aria-pressed', i === page));
  }
  function fitGrid() {
    pageSize = narrow.matches ? 4 : compact.matches ? 8 : 16;
    pageIndex = -1;
    pages.hidden = pageSize === 16;
    box.style.setProperty('--beats', pageSize / 4);
    pages.replaceChildren(
      ...Array.from({ length: 16 / pageSize }, (_, i) => {
        const b = document.createElement('button');
        b.textContent = i * pageSize + 1 + ' – ' + (i + 1) * pageSize;
        b.onclick = () => api.select(api.track, i * pageSize + (api.step % pageSize));
        return b;
      }),
    );
    showPage();
  }
  for (const media of [compact, narrow]) media.addEventListener('change', fitGrid);
  fitGrid();
  const getPattern = () =>
    api.mode === 'song' ? (api.position?.patternIndex ?? api.project.chain[0]) : api.patternIndex;
  rows.forEach((row, i) => {
    row.querySelector('.track-hit').onclick = () => api.hit(i);
    flags[i].forEach(
      (el, j) =>
        (el.onclick = () =>
          api.edit((p) => {
            const field = j ? 'solo' : 'mute';
            p.tracks[i][field] = !p.tracks[i][field];
          })),
    );
  });

  function selectCell(i, s) {
    if (api.mode === 'song') api.setPattern(getPattern());
    api.select(i, s);
  }
  function drawCell(i, s, gesture) {
    const index = getPattern();
    if (gesture.index !== index) return;
    const lane = api.project.patterns[index].lanes[i];
    if (gesture.fill === Boolean(lane[s])) return;
    const step = gesture.fill ? createStep(i, { note: api.pitch(i) }) : null;
    selectCell(i, s);
    api.edit((p) => {
      p.patterns[index].lanes[i][s] = step;
    }, gesture.key);
    if (step && !api.playing) api.preview(i, step);
  }
  const painting = (i, s) => ({
    index: getPattern(),
    fill: !api.project.patterns[getPattern()].lanes[i][s],
    key: Symbol(),
  });
  const locate = (btn) => [Number(btn.closest('.lane').dataset.track), Number(btn.dataset.step)];
  box.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.pad');
    if (!btn || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    const [i, s] = locate(btn);
    if (e.shiftKey) {
      selectCell(i, s);
      api.openModal('step');
      return;
    }
    drag = { ...painting(i, s), pointer: e.pointerId, i, s };
    if (e.pointerType === 'touch') {
      drag.touch = { x: e.clientX, y: e.clientY };
      btn.setPointerCapture(e.pointerId);
      return;
    }
    btn.focus({ preventScroll: true });
    box.setPointerCapture(e.pointerId);
    drawCell(i, s, drag);
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (drag.touch) {
      if (Math.hypot(e.clientX - drag.touch.x, e.clientY - drag.touch.y) > 10) drag = null;
      return;
    }
    const btn = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pad');
    if (!btn || !box.contains(btn)) return;
    const [i, s] = locate(btn);
    if (s === drag.s && i === drag.i) return;
    // Fill gaps on fast horizontal swipes even when pointer events coalesce.
    if (i === drag.i) {
      const delta = Math.sign(s - drag.s);
      for (let k = drag.s + delta; k !== s; k += delta) drawCell(i, k, drag);
    }
    drawCell(i, s, drag);
    Object.assign(drag, { i, s });
  });
  box.addEventListener('pointerup', (e) => {
    if (drag?.pointer !== e.pointerId) return;
    if (drag.touch && Math.hypot(e.clientX - drag.touch.x, e.clientY - drag.touch.y) <= 10) {
      // pointerdown suppresses native focus. Commit tempo/swing on a true
      // tap, after we know this gesture wasn't a scroll.
      buttons[drag.i][drag.s].focus({ preventScroll: true });
      drawCell(drag.i, drag.s, drag);
    }
    drag = null;
  });
  const cancelDrag = (e) => {
    if (drag?.pointer === e.pointerId) drag = null;
  };
  box.addEventListener('lostpointercapture', cancelDrag);
  box.addEventListener('pointercancel', cancelDrag);
  box.addEventListener('contextmenu', (e) => {
    const btn = e.target.closest('.pad');
    if (!btn) return;
    e.preventDefault();
    drag = null;
    selectCell(...locate(btn));
    api.openModal('step');
  });
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('.pad');
    if (!btn || e.detail) return;
    const [i, s] = locate(btn);
    drawCell(i, s, painting(i, s));
  });
  box.addEventListener('keydown', (e) => {
    const btn = e.target.closest('.pad');
    if (!btn) return;
    const [i, s] = locate(btn);
    const delta = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      selectCell(i, s);
      api.openModal('step');
    } else if (delta) {
      e.preventDefault();
      const next = [(i + 8 + delta[0]) % 8, (s + 16 + delta[1]) % 16];
      api.select(...next);
      buttons[next[0]][next[1]].focus();
    }
  });

  function update() {
    showPage();
    const p = api.project,
      idx = getPattern();
    if (p !== last || idx !== lastIndex || lastTrack !== api.track) {
      const pattern = p.patterns[idx];
      rows.forEach((row, i) => {
        row.classList.toggle('selected', api.track === i);
        row.classList.toggle('silent', !isAudible(p, i));
        flags[i][0].setAttribute('aria-pressed', p.tracks[i].mute);
        flags[i][1].setAttribute('aria-pressed', p.tracks[i].solo);
        if (pattern.lanes[i] === last?.patterns[lastIndex].lanes[i]) return;
        buttons[i].forEach((btn, s) => {
          const note = pattern.lanes[i][s];
          const text = note && i >= 4 ? noteName(note.note) : '';
          btn.textContent = text;
          btn.setAttribute('aria-pressed', Boolean(note));
          btn.setAttribute('aria-label', `${TRACKS[i].zh}第 ${s + 1} 步 ${text}`.trim());
          btn.tabIndex = i === api.track && s === api.step ? 0 : -1;
          btn.style.setProperty('--velocity', note ? Math.round(note.velocity * 100) + '%' : '0%');
          btn.classList.toggle('flam', !!note && note.ratchet > 1);
          btn.classList.toggle('chance', !!note && note.chance < 1);
        });
      });
      [...patterns.children].forEach((b, i) => {
        b.setAttribute('aria-pressed', i === idx);
        b.classList.toggle('empty', !p.patterns[i].lanes.some((l) => l.some(Boolean)));
      });
      if (p.chain !== last?.chain) {
        chain.replaceChildren(
          ...p.chain.map((pi, i) => {
            const b = document.createElement('button');
            b.textContent = letter(pi);
            b.title = `第 ${i + 1} 小节 · ${letter(pi)} · 单段模式下编辑，编曲模式下定位`;
            b.setAttribute('aria-label', `${letter(pi)} · 第 ${i + 1} 小节`);
            b.onclick = () => (api.mode === 'song' ? api.seek(i * 16) : api.setPattern(pi));
            b.style.setProperty(
              '--chain-color',
              ['#a5e8d2', '#95c7fb', '#b4a1f2', '#e5a7cf', '#fab499', '#eec47c', '#b3dc82', '#83d5e0'][pi],
            );
            return b;
          }),
        );
        const more = document.createElement('button');
        more.innerHTML = icon('Plus', 15);
        more.title = '添加片段';
        more.setAttribute('aria-label', '添加片段');
        more.onclick = () => api.openModal('arrange');
        chain.append(more);
      }
      const seconds = Math.round((p.chain.length * 240) / p.bpm);
      document.querySelector('#chain-duration').textContent =
        `${p.chain.length} 小节  ·  ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      last = p;
      lastIndex = idx;
      lastTrack = api.track;
    }
    buttons[focusIndex[0]][focusIndex[1]].tabIndex = -1;
    focusIndex = [api.track, api.step];
    buttons[api.track][api.step].tabIndex = 0;
    if (
      document.activeElement?.matches('#matrix .pad') &&
      document.activeElement !== buttons[api.track][api.step]
    ) {
      buttons[api.track][api.step].focus({ preventScroll: true });
    }
  }
  function onStep(pos) {
    if (!pages.hidden)
      [...pages.children].forEach((el, i) =>
        el.classList.toggle('now', Boolean(pos) && Math.floor(pos.stepIndex / pageSize) === i),
      );
    if (current) {
      cols[current.stepIndex].forEach((el) => el.classList.remove('now'));
      chain.children[current.chainIndex]?.classList.remove('current');
    }
    if (getPattern() !== lastIndex) update();
    if (pos) {
      cols[pos.stepIndex].forEach((el) => el.classList.add('now'));
      if (api.mode === 'song') {
        const marker = chain.children[pos.chainIndex];
        if (marker) {
          marker.classList.add('current');
          if (current?.chainIndex !== pos.chainIndex)
            chain.scrollLeft = marker.offsetLeft - chain.clientWidth / 2;
        }
      }
    }
    current = pos;
  }
  return {
    update,
    onStep,
    getPattern,
    flash(i) {
      const b = rows[i].querySelector('.track-hit');
      b.animate([{ backgroundColor: TRACKS[i].color + '66' }, { backgroundColor: 'transparent' }], 230);
    },
  };
}
