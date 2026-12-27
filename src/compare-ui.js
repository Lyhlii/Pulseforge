import { PRESETS } from './presets.js';
import { ROOTS, TRACKS } from './model.js';
import { applyChanges, compareProjects } from './revisions.js';
import { Transport } from './transport.js';
import { icon } from './icons.js';

const letters = [...'ABCDEFGH'];
const scales = { minor: '小调', major: '大调', pentatonic: '五声', dorian: '多利亚' };
const settings = [
  ['速度与摇摆', ['bpm', 'swing'], (p) => p.bpm + ' BPM · ' + p.swing + '%'],
  ['调性', ['root', 'scale'], (p) => ROOTS[p.root] + ' ' + scales[p.scale]],
  [
    '总线效果与音量',
    ['master', 'delay', 'reverb', 'cutoff'],
    (p) => '总音量 ' + Math.round(p.master * 100) + '%',
  ],
  ['编曲顺序', ['chain'], (p) => p.chain.map((i) => letters[i]).join('')],
  ['工程名', ['title'], (p) => p.title],
];

function describe(group) {
  const values = [0, 0, 0];
  for (const change of group) {
    if (change.kind === 'step') values[change.before === null ? 0 : change.after === null ? 1 : 2]++;
  }
  return `新增 ${values[0]} · 移除 ${values[1]} · 调整 ${values[2]}`;
}

// Rehearse a patch against an immutable snapshot. The editor only ever sees
// the final edit, so closing the dialog cannot dirty the project or its history.
export function mountCompare(root, api, imported) {
  const base = api.project;
  const $ = (sel) => root.querySelector(sel);
  const el = (key) => $(`[data-cmp="${key}"]`);
  const paths = new Set();
  const options = [];
  let incoming;
  let changes;
  let bindings;
  let proposed = base;
  let after = true;
  let active;
  let destroyed = false;
  const player = new Transport({
    getState() {
      const project = after ? proposed : base;
      const pattern = el('scope').value;
      return {
        project: { ...project, master: Math.min(base.master, project.master) },
        patternIndex: +pattern || 0,
        mode: pattern === 'song' ? 'song' : 'pattern',
      };
    },
    onStep(pos) {
      root.querySelector('.cmp-live')?.classList.remove('cmp-live');
      $(`[data-col="${pos.patternIndex}"]`)?.classList.add('cmp-live');
      $('.cmp-pos').style.setProperty('--pos', ((pos.stepIndex + 1) / 16) * 100 + '%');
    },
    onStop() {
      if (destroyed) return;
      root.querySelector('.cmp-live')?.classList.remove('cmp-live');
      $('.cmp-pos').style.setProperty('--pos', '0%');
      playback();
    },
    onError(e) {
      if (!destroyed) {
        playback();
        api.toast(e.message);
      }
    },
  });
  root.innerHTML = `<div class="pf-compare">
    <div class="cmp-from"><div>当前草稿 <strong></strong></div>
      <label>取自<select class="field" data-cmp="source"></select></label>
    </div>
    <div class="cmp-quick">
      <button class="btn" data-cmp="drums">选鼓组</button>
      <button class="btn" data-cmp="notes">选旋律</button>
      <button class="btn ghost" data-cmp="all">全选</button>
      <button class="btn ghost" data-cmp="none">清空选择</button>
    </div>
    <p class="cmp-help">数字是差异数。点格子取用该组变化，点行名或列名批量选择。音色列含轨道混音。</p>
    <div class="cmp-matrix" role="group" aria-label="按片段和轨道选择">
      <span>轨道</span>
      ${letters.map((letter, p) => `<button data-col="${p}">${letter}</button>`).join('')}
      <button data-col="8">音色</button>
      ${TRACKS.map(
        (meta, t) => `<div style="--ink:${meta.color}">
        <button data-row="${t}">${meta.zh}</button>
        ${Array.from(
          { length: 9 },
          (_, p) => `<button class="cmp-cell" data-t="${t}" data-p="${p}"></button>`,
        ).join('')}
      </div>`,
      ).join('')}
    </div>
    <div class="cmp-settings">${settings
      .map(([title], i) => `<button data-setting="${i}">${title} <span></span></button>`)
      .join('')}</div>
    <div class="cmp-summary" role="status"></div>
    <div class="cmp-pos"></div>
    <div class="cmp-actions">
      <button class="btn" data-cmp="play"></button>
      <select class="field" data-cmp="scope" aria-label="试听范围">
        ${letters.map((l, i) => `<option value="${i}">片段 ${l}</option>`).join('')}
        <option value="song">完整编曲</option>
      </select>
      <div class="segmented" role="group" aria-label="试听版本">
        <button data-cmp="before">原稿</button><button data-cmp="after">合并后</button>
      </div>
      <span class="flex-gap"></span>
      <button class="btn primary" data-cmp="apply">${icon('Check', 16)} 应用合并</button>
    </div>
  </div>`;
  $('.cmp-from strong').textContent = base.title;
  el('scope').value = api.mode === 'song' ? 'song' : String(api.patternIndex);

  function add(label, get) {
    el('source').add(new Option(label, String(options.length)));
    options.push(get);
  }
  if (imported) add('导入 · ' + imported.title, () => imported);
  for (const preset of PRESETS) add('预设 · ' + preset.title, () => preset.create());
  try {
    for (const saved of api.library.list()) {
      add('已保存 · ' + saved.title, () => api.library.load(saved.id));
    }
  } catch (e) {
    api.toast(e.message);
  }

  function playback() {
    el('play').innerHTML = player.playing ? icon('Square', 14) + ' 停止' : icon('Headphones', 16) + ' 试听';
    el('play').setAttribute('aria-pressed', String(player.playing));
    el('before').setAttribute('aria-pressed', String(!after));
    el('after').setAttribute('aria-pressed', String(after));
    if (player.playing) player.sync();
  }
  el('before').onclick = () => {
    after = false;
    playback();
  };
  el('after').onclick = () => {
    after = true;
    playback();
  };
  el('scope').onchange = playback;
  el('play').onclick = () => {
    if (player.playing) return player.stop();
    if (base.master === 0) return api.toast('当前总音量为零，请调高后再试听。');
    if (api.playing) api.stop();
    void player.play();
    playback();
  };

  function showSelection() {
    for (const [button, group] of bindings) {
      const count = group.filter((c) => paths.has(c.path)).length;
      button.setAttribute('aria-pressed', !count ? 'false' : count === group.length ? 'true' : 'mixed');
    }
    const selected = changes.filter((c) => paths.has(c.path));
    proposed = paths.size ? applyChanges(base, incoming, paths) : base;
    el('apply').disabled = !paths.size;
    $('.cmp-summary').textContent = !changes.length
      ? '两个工程完全一致。'
      : !paths.size
        ? `共 ${changes.length} 项差异，尚未选取。试听可在原稿和合并后之间切换。`
        : `选中 ${paths.size} / ${changes.length} 项　·　音符${describe(selected)}　·　应用后可撤销`;
    if (player.playing) player.sync();
  }

  function bind(button, group, title) {
    const isCell = button.classList.contains('cmp-cell');
    bindings.push([button, group]);
    button.disabled = !group.length;
    const label = title + '，' + (group.length ? group.length + ' 项变化' : '相同');
    button.setAttribute('aria-label', label);
    button.title = label + (group[0]?.kind === 'step' ? ' · ' + describe(group) : '');
    if (isCell) button.textContent = group.length || '·';
    button.onclick = () => {
      const unset = group.every((c) => paths.has(c.path));
      for (const c of group) unset ? paths.delete(c.path) : paths.add(c.path);
      showSelection();
    };
  }
  function choose(index) {
    let candidate;
    try {
      candidate = options[index]();
    } catch (e) {
      el('source').value = String(active);
      api.toast(e.message);
      return;
    }
    player.stop();
    active = index;
    incoming = candidate;
    el('source').value = String(index);
    paths.clear();
    changes = compareProjects(base, incoming);
    bindings = [];
    const notes = changes.filter((c) => c.kind === 'step');
    for (let t = 0; t < 8; t++) {
      const name = TRACKS[t].zh;
      const row = notes.filter((c) => c.track === t);
      bind($(`[data-row="${t}"]`), row, name + '全部片段');
      for (let p = 0; p < 9; p++) {
        const group =
          p === 8
            ? changes.filter((c) => c.kind === 'track' && c.track === t)
            : row.filter((c) => c.pattern === p);
        bind(
          $(`.cmp-cell[data-t="${t}"][data-p="${p}"]`),
          group,
          name + (p === 8 ? '音色与混音' : '片段 ' + letters[p]),
        );
      }
    }
    for (let p = 0; p < 9; p++) {
      const group =
        p === 8 ? changes.filter((c) => c.kind === 'track') : notes.filter((c) => c.pattern === p);
      bind($(`[data-col="${p}"]`), group, p === 8 ? '音色与混音' : '片段 ' + letters[p]);
    }
    settings.forEach(([title, fields, format], i) => {
      const b = $(`[data-setting="${i}"]`);
      const group = changes.filter((c) => fields.includes(c.kind === 'chain' ? 'chain' : c.field));
      const summary = format(incoming);
      b.querySelector('span').textContent = summary;
      bind(b, group, title + ' ' + summary + '，原稿 ' + format(base));
    });
    function shortcut(id, group) {
      el(id).onclick = () => {
        paths.clear();
        for (const c of group) paths.add(c.path);
        showSelection();
      };
    }
    shortcut('all', changes);
    shortcut(
      'drums',
      notes.filter((c) => c.track < 4),
    );
    shortcut(
      'notes',
      notes.filter((c) => c.track >= 4),
    );
    shortcut('none', []);
    after = true;
    showSelection();
    playback();
  }
  el('source').onchange = () => choose(+el('source').value);
  el('apply').onclick = () => {
    if (!paths.size) return;
    if (base !== api.project) return api.toast('当前草稿已变化，请重新打开对比合并。');
    const count = paths.size;
    api.closeModal();
    api.edit((p) => Object.assign(p, proposed));
    api.toast(`已合并 ${count} 项变更，可一次撤销。`);
  };
  choose(imported || PRESETS[0].title !== base.title ? 0 : 1);
  return {
    destroy() {
      destroyed = true;
      player.destroy();
    },
  };
}
