import { PRESETS } from './presets.js';
import { createStep, TRACKS } from './model.js';
import { History } from './history.js';
import { Library } from './storage.js';
import { Transport } from './transport.js';
import { icon } from './icons.js';
import { mountControls } from './controls.js';
import { mountGrid, letter, keys } from './grid.js';
import { mountLibrary } from './library-ui.js';
import { mountGenerate } from './generate-ui.js';
import { mountExport } from './export-ui.js';
import { mountLesson } from './lesson-ui.js';
import { mountCompare } from './compare-ui.js';
import { mountMixer } from './mixer-ui.js';
import { mountArrange } from './arrange-ui.js';
import { mountStage } from './stage-ui.js';
import { mountStep } from './step-ui.js';
import { mountPerform } from './perform-ui.js';
import { mountScore } from './score-ui.js';

const $ = (id) => document.getElementById(id);
const dialog = $('dialog'),
  modalBody = $('modal-body');
for (const el of document.querySelectorAll('[data-icon]')) {
  el.outerHTML = icon(el.dataset.icon, Number(el.dataset.size || 18));
}
let toastTimer;
function toast(message) {
  const box = $('toast');
  (dialog.open ? dialog : document.body).append(box);
  box.textContent = message;
  box.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('visible'), 3500);
}
function report(error) {
  toast(error?.message || '未能完成操作，请重试。');
}

const library = new Library();
let recovered;
try {
  recovered = library.recover();
} catch (error) {
  report(error);
}
const history = new History(recovered ?? PRESETS[0].create());
let previousChain = history.project.chain;
let patternIndex = 0,
  track = 0,
  step = 0,
  mode = 'pattern',
  position = null;
let modal = null,
  dirty = Boolean(recovered),
  recording = false,
  recordingGroup,
  saveTimer;
let draftStatus = recovered ? '已恢复草稿' : '本地工作站';
let pending = false,
  saveBlocked = false;
const remembered = TRACKS.map((t) => t.base);
const transport = new Transport({
  getState: () => ({ project: history.project, patternIndex, mode }),
  onStep(value) {
    position = value;
    grid.onStep(position);
    modal?.onStep?.(position);
  },
  onStop() {
    position = null;
    recording = false;
    grid.onStep(null);
    refresh();
  },
  onError(error) {
    recording = false;
    refresh();
    report(error);
  },
});

const api = {
  library,
  get project() {
    return history.project;
  },
  get canUndo() {
    return history.canUndo;
  },
  get canRedo() {
    return history.canRedo;
  },
  get patternIndex() {
    return mode === 'song' ? (position?.patternIndex ?? history.project.chain[0]) : patternIndex;
  },
  get track() {
    return track;
  },
  get step() {
    return step;
  },
  get mode() {
    return mode;
  },
  get position() {
    return position;
  },
  get playing() {
    return transport.playing;
  },
  get analyser() {
    return transport.analyser;
  },
  get recording() {
    return recording;
  },
  get dirty() {
    return dirty;
  },
  edit,
  select,
  setMode,
  setPattern,
  play,
  stop,
  refresh,
  load,
  openModal,
  closeModal,
  toast,
  hit,
  seek: async (step) => {
    try {
      await transport.seek(step);
    } catch (error) {
      report(error);
    }
    refresh();
  },
  undo: () => {
    if (history.undo()) changed();
  },
  redo: () => {
    if (history.redo()) changed();
  },
  preview: (i, note) => transport.preview(i, note),
  pitch: (i) => remembered[i],
  confirm: (message, callback) => {
    if (window.confirm(message)) callback();
  },
};

const grid = mountGrid(api),
  controls = mountControls(api);

function syncLabel() {
  const label = $('sync-label');
  label.textContent = draftStatus;
  label.classList.toggle('failed', saveBlocked);
}
function saveNow() {
  if (!pending) return;
  clearTimeout(saveTimer);
  try {
    library.autosave(api.project);
    draftStatus = '草稿已保存';
    pending = false;
    saveBlocked = false;
  } catch (error) {
    draftStatus = '请另存工程';
    if (!saveBlocked) report(error);
    saveBlocked = true;
  }
  syncLabel();
}
function changed() {
  // A paused playhead keeps its absolute bar even if the song changes
  // underneath it. Match the transport's mapping before rendering the grid.
  const { chain } = api.project;
  const remap = mode === 'song' && position && previousChain !== chain;
  previousChain = chain;
  if (remap) {
    const chainIndex = position.barIndex % chain.length;
    position = { ...position, chainIndex, patternIndex: chain[chainIndex] };
  }
  dirty = true;
  pending = true;
  if (!saveBlocked) draftStatus = '正在保存';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 360);
  transport.sync();
  refresh();
  if (remap && position) {
    grid.onStep(position);
    modal?.onStep?.(position);
  }
}
function edit(fn, group) {
  if (!history.edit(fn, group)) return false;
  const note = api.project.patterns[api.patternIndex].lanes[track][step];
  if (note) remembered[track] = note.note;
  changed();
  return true;
}
function select(i, s) {
  track = i;
  step = s;
  const note = api.project.patterns[api.patternIndex].lanes[i][s];
  if (note) remembered[i] = note.note;
  refresh();
}
function load(project) {
  stop();
  history.reset(project);
  track = step = patternIndex = 0;
  mode = 'pattern';
  TRACKS.forEach((meta, i) => {
    remembered[i] = meta.base;
  });
  changed();
  dirty = !PRESETS.some(
    (p) => p.title === project.title && JSON.stringify(p.create()) === JSON.stringify(api.project),
  );
  saveNow();
}
function refresh() {
  syncLabel();
  grid.update();
  controls();
  modal?.update?.();
}
function setMode(next) {
  if (mode === next) return;
  if (next === 'pattern') patternIndex = grid.getPattern();
  stop();
  mode = next;
  refresh();
}
function setPattern(index) {
  if (mode === 'song') stop();
  patternIndex = index;
  mode = 'pattern';
  if (position) {
    position = { ...position, patternIndex };
    grid.onStep(position);
  }
  transport.sync();
  refresh();
}
async function play() {
  if (api.playing) {
    recording = false;
    transport.pause();
  } else {
    const ready = transport.play();
    refresh();
    await ready;
  }
  refresh();
}
function stop() {
  transport.stop();
}
function toggleRecord() {
  if (recording) {
    recording = false;
    toast('录制结束，一次撤销可回退连续录入的音符');
  } else {
    setMode('pattern');
    recordingGroup = Symbol();
    recording = true;
    if (!api.playing) play();
    toast('正在录制 · 按 A S D F G H J K 或点按轨道名，写入当前步');
  }
  refresh();
}
function hit(i) {
  const s = recording ? (position?.stepIndex ?? 0) : step;
  const lane = api.project.patterns[grid.getPattern()].lanes[i];
  const note = lane[s] ?? createStep(i, { note: remembered[i] });
  select(i, s);
  if (recording && !lane[s]) {
    edit((p) => {
      p.patterns[patternIndex].lanes[i][s] = note;
    }, recordingGroup);
  }
  grid.flash(i);
  api.preview(i, note);
}

const modals = {
  compare: ['对比合并', mountCompare, 880],
  lesson: ['入门练习 · 末班车', mountLesson, 880],
  library: ['工程库', mountLibrary, 760],
  generate: ['生成片段', mountGenerate, 580],
  export: ['导出作品', mountExport, 580],
  arrange: ['编曲编辑器', mountArrange, 920],
  mixer: ['混音台', mountMixer, 920],
  step: ['音符编辑器', mountStep, 960],
  perform: ['演奏与录制', mountPerform, 900],
  score: ['文本乐谱', mountScore, 900],
  stage: ['现场视图', mountStage, 1100],
  shortcuts: ['快捷键与操作', mountHelp, 540],
  copy: ['复制片段', mountCopy, 440],
  rename: ['重命名工程', mountRename, 440],
};
function openModal(id, tab) {
  if (dialog.open) closeModal();
  if (recording) {
    recording = false;
    refresh();
  }
  if (['step', 'generate', 'copy', 'perform', 'score'].includes(id)) setMode('pattern');
  const [title, mount, width] = modals[id];
  dialog.style.setProperty('--width', width + 'px');
  dialog.dataset.modal = id;
  $('modal-heading').textContent = title;
  dialog.showModal();
  modal = mount(modalBody, api, tab);
  modal?.update?.();
  modalBody
    .querySelector('[data-act="play"],[data-op="play"],[data-action="play"],.pfx-play,.pf-stage-play')
    ?.focus({ preventScroll: true });
  if (id === 'rename') modalBody.querySelector('input').select();
}
function closeModal() {
  if (!dialog.open) return;
  const active = modal;
  modal = null;
  active?.destroy?.();
  if ($('toast').parentNode === dialog) document.body.append($('toast'));
  modalBody.replaceChildren();
  dialog.close();
}
function mountHelp(parent) {
  const shortcuts = [
    ['Space', '播放 / 暂停'],
    ['Enter', '停止并回到开头（未聚焦控件时）'],
    ['1 — 8', '切换片段 A 至 H'],
    ['A S D F G H J K', '按轨道顺序试听'],
    ['R', '量化录制到当前十六分音符步'],
    ['P', '打开演奏键盘与 MIDI 输入'],
    ['T', '编辑文本乐谱'],
    ['编曲模式', '点击下方小节跳转到该处'],
    ['方向键 / Enter', '移动网格焦点 / 开关音符'],
    ['右键 / Shift + 点击', '打开所选步的音符编辑器'],
    ['Ctrl + Z', '撤销上次编辑'],
    ['Ctrl + Shift + Z', '重做上次编辑'],
    ['Ctrl + S', '另存到工程库'],
    ['Ctrl + O', '导入 JSON / MIDI'],
    ['?', '显示操作帮助'],
  ];
  parent.innerHTML = `<button class="btn lesson-link">${icon('Music2', 16)} 跟着做一首《末班车》</button>
    <div class="help-list">${shortcuts.map(([key, desc]) => `<div>${desc}<kbd>${key}</kbd></div>`).join('')}</div>
    <p class="muted">按住鼠标拖动可以连续绘制或擦除。上下拖动旋钮调整参数，双击重置。M 为静音，S 为独奏。按键以英文键盘为准，Mac 可用 ⌘ 代替 Ctrl。</p>
    <p class="muted">草稿保存在当前浏览器。换设备或移动网页文件前，请导出 JSON 备份。</p>`;
  parent.querySelector('.lesson-link').onclick = () => openModal('lesson');
}
function mountRename(parent) {
  parent.innerHTML = `<form><input class="field" aria-label="工程名" required maxlength="96">
    <div class="modal-actions"><button class="btn primary">确认</button></div></form>`;
  const input = parent.querySelector('input');
  input.value = api.project.title;
  parent.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    try {
      edit((p) => {
        p.title = input.value.trim();
      });
      closeModal();
    } catch (error) {
      report(error);
    }
  };
}
function mountCopy(parent) {
  const source = patternIndex;
  parent.innerHTML = `<p>将片段 ${letter(source)} 复制到下方位置。会覆盖目标片段，可撤销。</p><div class="copies"></div>`;
  for (let i = 0; i < 8; i++) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.disabled = i === source;
    b.textContent = letter(i);
    b.onclick = () => {
      edit((p) => {
        p.patterns[i] = structuredClone(p.patterns[source]);
      });
      setPattern(i);
      closeModal();
      toast('已复制到片段 ' + letter(i));
    };
    parent.lastElementChild.append(b);
  }
}
function rotate(delta) {
  setMode('pattern');
  edit((p) => {
    const lane = p.patterns[patternIndex].lanes[track];
    if (delta > 0) lane.unshift(lane.pop());
    else lane.push(lane.shift());
  });
}

$('close').onclick = closeModal;
dialog.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeModal();
});
for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => openModal(b.dataset.open);
$('undo').onclick = api.undo;
$('redo').onclick = api.redo;
$('save').onclick = () => openModal('library', 'saved');
$('rename').onclick = () => openModal('rename');
$('play').onclick = play;
$('stop').onclick = stop;
$('record').onclick = toggleRecord;
$('loop').onclick = () => setMode('pattern');
$('song').onclick = () => setMode('song');
$('copy-pattern').onclick = () => openModal('copy');
$('clear').onclick = () => {
  setMode('pattern');
  if (
    edit((p) => {
      p.patterns[patternIndex].lanes.forEach((lane) => lane.fill(null));
    })
  ) {
    toast('已清空片段 ' + letter(patternIndex) + '，可撤销');
  }
};
$('shift-left').onclick = () => rotate(-1);
$('shift-right').onclick = () => rotate(1);

window.addEventListener('keydown', (e) => {
  if (
    dialog.open ||
    e.isComposing ||
    e.defaultPrevented ||
    e.altKey ||
    e.target.matches('input:not([type=range]),select,textarea,[contenteditable="true"]')
  )
    return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toUpperCase();
  let action;
  if (mod) {
    if (key === 'Z') action = e.shiftKey ? api.redo : api.undo;
    if (key === 'Y') action = api.redo;
    if (key === 'S') action = () => openModal('library', 'saved');
    if (key === 'O') action = () => openModal('library', 'import');
  } else if (e.code === 'Space') action = play;
  else if (e.key === 'Enter' && !e.target.closest('button')) action = stop;
  else if (key === '?') action = () => openModal('shortcuts');
  else if (key === 'R') action = toggleRecord;
  else if (key === 'P') action = () => openModal('perform');
  else if (key === 'T') action = () => openModal('score');
  else if (/^[1-8]$/.test(key)) action = () => setPattern(Number(key) - 1);
  else if (key.length === 1 && keys.includes(key)) action = () => hit(keys.indexOf(key));
  if (action) {
    e.preventDefault();
    if (!e.repeat) action();
  }
});
window.addEventListener('pagehide', () => {
  saveNow();
  transport.stop();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveNow();
});
window.addEventListener('beforeunload', (event) => {
  saveNow();
  if (pending) {
    event.preventDefault();
    event.returnValue = true;
  }
});
refresh();
