import { TRACKS } from './model.js';
import { STYLES, generatePattern } from './generate.js';
import { patternPreview } from './pattern-preview.js';
import { icon } from './icons.js';

const scopes = {
  all: TRACKS.map((_, i) => i),
  drums: [0, 1, 2, 3],
  melody: [4, 5, 6, 7],
};

// Keep the last applied recipe in this session. Using it on A, B, C and D
// gives related variations without putting generator settings in the file.
let lastRecipe;

function roll(except) {
  const n = Math.floor(Math.random() * 1_000_000);
  return n === except ? (n + 1) % 1_000_000 : n;
}

function laneMarkup({ color, zh }) {
  return `<label class="gen-lane" style="--lane:${color}">
    <input type="checkbox" aria-label="生成${zh}轨道">
    <span>${zh}</span>
    <span class="gen-cells" aria-hidden="true">${'<i></i>'.repeat(16)}</span>
  </label>`;
}

function rangeMarkup(name, label) {
  return `<label class="gen-param">
    <span>${label}</span><b></b>
    <input type="range" min="0" max="100" step="1" name="${name}" aria-label="${label}">
  </label>`;
}

export function mountGenerate(container, api) {
  // Pin the destination even if a song playing in the background changes bars.
  const index = api.patternIndex;
  const letter = String.fromCharCode(65 + index);
  const initial = lastRecipe ?? {
    style: STYLES[0].id, seed: roll(), density: 0.5, variation: 0, tracks: scopes.all,
  };
  let style = initial.style;
  let source;
  let pattern;
  let recipe;

  container.innerHTML = `
    <div class="gen-panel">
      <div class="gen-styles" role="group" aria-label="生成风格">
        ${STYLES.map(({ id, name }) => `<button type="button" data-style="${id}">${name}</button>`).join('')}
      </div>
      <div class="gen-params">
        ${rangeMarkup('density', '密度')}
        ${rangeMarkup('variation', '变奏')}
      </div>
      <div class="gen-seed">
        <label>种子
          <input class="field" type="text" inputmode="numeric" name="seed" required
            pattern="[0-9]{1,6}" autocomplete="off" spellcheck="false" title="输入 0 到 999999 的整数">
        </label>
        <button type="button" class="btn" data-roll>${icon('Dice5', 16)} 换一组</button>
      </div>
      <div class="gen-target">
        <span>片段 ${letter} <span class="muted">/ 选择轨道</span></span>
        <div class="gen-scopes" role="group" aria-label="快速选择轨道">
          <button type="button" data-scope="all">全部</button>
          <button type="button" data-scope="drums">鼓组</button>
          <button type="button" data-scope="melody">旋律</button>
        </div>
      </div>
      <div class="gen-grid" role="group" aria-label="勾选需要重新生成的轨道">
        ${TRACKS.map(laneMarkup).join('')}
      </div>
      <div class="gen-status muted" role="status"></div>
      <div class="modal-actions">
        <button type="button" class="btn" data-listen title="试听会停止主播放"></button>
        <button type="button" class="btn ghost" data-cancel>取消</button>
        <button type="button" class="btn primary" data-apply>${icon('Check', 16)} 应用到 ${letter}</button>
      </div>
    </div>`;

  const panel = container.querySelector('.gen-panel');
  const seed = panel.querySelector('[name="seed"]');
  const params = [...panel.querySelectorAll('input[type="range"]')];
  const styleButtons = [...panel.querySelectorAll('[data-style]')];
  const scopeButtons = [...panel.querySelectorAll('[data-scope]')];
  const lanes = [...panel.querySelectorAll('.gen-lane')].map(row => ({
    check: row.querySelector('input'),
    cells: [...row.querySelectorAll('i')],
  }));
  const listen = panel.querySelector('[data-listen]');
  const apply = panel.querySelector('[data-apply]');
  const status = panel.querySelector('.gen-status');
  seed.value = String(initial.seed);
  params.forEach(input => { input.value = Math.round(initial[input.name] * 100); });

  let cursor = null;
  function showStep(step) {
    for (const { cells } of lanes) {
      cells[cursor]?.classList.remove('gen-current');
      cells[step]?.classList.add('gen-current');
    }
    cursor = step;
  }
  const preview = patternPreview(api, index, listen, showStep);

  function refresh() {
    source = api.project;
    const tracks = scopes.all.filter(i => lanes[i].check.checked);
    for (const btn of styleButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.style === style));
    }
    for (const btn of scopeButtons) {
      const group = scopes[btn.dataset.scope];
      const active = group.length === tracks.length && group.every(i => tracks.includes(i));
      btn.setAttribute('aria-pressed', String(active));
    }
    const validSeed = seed.validity.valid;
    seed.setAttribute('aria-invalid', String(!validSeed));
    const problem = !validSeed ? '种子需要填写 1 至 6 位数字。'
      : !tracks.length ? '请至少选择一条轨道。' : '';
    status.textContent = problem || `将替换选中的 ${tracks.length} 条轨道，应用后可撤销。`;
    status.classList.toggle('gen-warning', !!problem);
    apply.disabled = !!problem;

    recipe = { style, seed: Number(seed.value), tracks };
    for (const input of params) {
      const value = input.value + '%';
      input.previousElementSibling.textContent = value;
      input.setAttribute('aria-valuetext', value);
      recipe[input.name] = input.valueAsNumber / 100;
    }
    pattern = problem ? source.patterns[index] : generatePattern(source, index, recipe);
    for (const [i, { cells }] of lanes.entries()) {
      for (const [j, cell] of cells.entries()) {
        const step = pattern.lanes[i][j];
        cell.style.backgroundColor = step ? 'var(--lane)' : '';
        cell.style.opacity = step ? 0.4 + step.velocity * 0.6 : '';
      }
    }
    preview.update(problem ? null : pattern);
  }

  function selectTracks(tracks) {
    lanes.forEach(({ check }, i) => { check.checked = tracks.includes(i); });
    refresh();
  }
  for (const btn of styleButtons) {
    btn.onclick = () => { style = btn.dataset.style; refresh(); };
  }
  for (const btn of scopeButtons) {
    btn.onclick = () => selectTracks(scopes[btn.dataset.scope]);
  }
  panel.oninput = refresh;
  panel.querySelector('[data-roll]').onclick = () => {
    seed.value = String(roll(Number(seed.value)));
    refresh();
  };
  panel.querySelector('[data-cancel]').onclick = () => api.closeModal();
  apply.onclick = () => {
    lastRecipe = recipe;
    api.edit(draft => { draft.patterns[index] = pattern; });
    api.closeModal();
    api.toast(`已应用到片段 ${letter}`);
  };
  selectTracks(initial.tracks);
  return {
    update() {
      if (source !== api.project) refresh();
    },
    destroy() {
      preview.destroy();
      panel.remove();
    },
  };
}
