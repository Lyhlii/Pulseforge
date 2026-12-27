import { createProject } from './model.js';
import { PRESETS } from './presets.js';
import { MAX_PROJECT_BYTES, parseProject } from './storage.js';
import { decodeMidiWithInfo } from './midi.js';
import { artwork } from './artwork.js';
import { icon } from './icons.js';
import { Transport } from './transport.js';

const TABS = { presets: '精选预设', saved: '我的工程', import: '导入文件' };
const MAX_MIDI_BYTES = 4 * 1024 * 1024;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function readFile(file) {
  if (!file.size) throw new Error('文件没有内容，请选择其他文件。');
  if (/\.json$/i.test(file.name)) {
    if (file.size > MAX_PROJECT_BYTES) throw new Error('工程文件不能超过 1 MiB。');
    const bytes = await file.arrayBuffer();
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (cause) {
      throw new Error('无法读取工程，请选择 UTF-8 编码的 JSON 文件。', { cause });
    }
    return { project: parseProject(text), warnings: [] };
  }
  if (!/\.midi?$/i.test(file.name)) throw new Error('请选择 JSON、MID 或 MIDI 文件。');
  if (file.size > MAX_MIDI_BYTES) throw new Error('MIDI 文件不能超过 4 MiB。');
  const result = decodeMidiWithInfo(new Uint8Array(await file.arrayBuffer()));
  const title = file.name.replace(/\.midi?$/i, '').trim();
  if (title && result.project.title === '导入的 MIDI') {
    result.project.title = Array.from(title).slice(0, 48).join('');
  }
  return result;
}

function presetCard(preset, index, load, listen) {
  const sleeve = element('div', 'pf-lib-sleeve');
  const button = element('button', 'pf-lib-card');
  button.type = 'button';
  button.append(element('span', 'pf-lib-sr', '打开预设 '));
  const picture = element('span', 'pf-lib-cover');
  picture.innerHTML = artwork(index);
  const title = element('span', 'pf-lib-title', preset.title);
  title.insertAdjacentHTML('beforeend', icon('ArrowUpRight', 16));
  const genre = element('span', 'pf-lib-genre', preset.genre);
  genre.append(element('span', '', `${preset.bpm} BPM`));
  button.append(picture, title, genre, element('span', 'pf-lib-desc', preset.description));
  button.addEventListener('click', () => load(preset.create()));
  const play = element('button', 'pf-lib-listen');
  play.type = 'button';
  play.innerHTML = icon('Play', 15);
  play.setAttribute('aria-label', `试听「${preset.title}」`);
  play.setAttribute('aria-pressed', 'false');
  play.title = '试听编曲会停止主播放';
  play.addEventListener('click', () => listen(play, preset));
  sleeve.append(button, play);
  return sleeve;
}

function savedRow(item, actions) {
  const date = new Date(item.updated).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const row = element('li', 'pf-lib-item');
  const open = element('button', 'pf-lib-open');
  open.type = 'button';
  open.innerHTML = icon('FolderOpen');
  open.title = `打开「${item.title}」`;
  open.append(element('span', 'pf-lib-sr', '打开工程 '));
  const info = element('span', 'pf-lib-detail');
  info.append(element('b', '', item.title), element('span', '', `${item.bpm} BPM · ${date}`));
  open.append(info);
  open.addEventListener('click', () => actions.open(item));
  const overwrite = element('button', 'btn ghost', '覆盖');
  overwrite.type = 'button';
  overwrite.title = `用当前草稿覆盖「${item.title}」`;
  overwrite.setAttribute('aria-label', overwrite.title);
  overwrite.addEventListener('click', () => actions.overwrite(item));
  const remove = element('button', 'icon-btn pf-lib-remove');
  remove.type = 'button';
  remove.innerHTML = icon('Trash2', 16);
  remove.title = `删除「${item.title}」`;
  remove.setAttribute('aria-label', remove.title);
  remove.addEventListener('click', () => actions.remove(item));
  row.append(open, overwrite, remove);
  return row;
}

/** All metadata from storage or files is rendered as text, never markup. */
export function mountLibrary(container, api, initialTab = 'presets') {
  const root = element('div', 'pf-lib');
  root.innerHTML = `
    <div class="pf-lib-top">
      <div role="tablist" aria-label="工程来源">
        ${Object.entries(TABS).map(([id, title]) =>
          `<button type="button" role="tab" id="pf-lib-tab-${id}" aria-controls="pf-lib-${id}" data-tab="${id}">${title}</button>`
        ).join('')}
      </div>
      <div class="pf-lib-actions">
        <button type="button" class="btn pf-lib-compare">${icon('Layers3', 16)} 对比合并</button>
        <button type="button" class="btn ghost pf-lib-new">${icon('Plus', 16)} 新建空白</button>
      </div>
    </div>
    <div class="pf-lib-status" role="status" aria-live="polite"></div>
    <div role="tabpanel" id="pf-lib-presets" aria-labelledby="pf-lib-tab-presets" hidden>
      <div class="pf-lib-cards"></div>
    </div>
    <div role="tabpanel" id="pf-lib-saved" aria-labelledby="pf-lib-tab-saved" hidden>
      <form class="pf-lib-form">
        <label for="pf-lib-name">将当前草稿另存为</label>
        <div>
          <input class="field" id="pf-lib-name" type="text" autocomplete="off" spellcheck="false" placeholder="输入工程名" maxlength="96" required>
          <button type="submit" class="btn primary">${icon('Save', 16)} 另存为</button>
        </div>
      </form>
      <p class="pf-lib-notice">${icon('HardDrive', 15)} 仅保存在当前浏览器中。建议定期导出 JSON 备份。</p>
      <p class="pf-lib-skip"></p>
      <ul class="pf-lib-saved-list" aria-label="已保存工程"></ul>
      <p class="pf-lib-empty">还没有保存的工程</p>
    </div>
    <div role="tabpanel" id="pf-lib-import" aria-labelledby="pf-lib-tab-import" hidden>
      <input type="file" accept=".json,.mid,.midi,application/json,audio/midi,audio/x-midi" hidden>
      <button type="button" class="pf-lib-drop">
        ${icon('Upload', 26)}
        <strong>点击选择文件，或拖放至此</strong>
        <span>文件只在本机读取</span>
      </button>
      <div class="pf-lib-formats">
        <div>${icon('FileJson')}<span><b>JSON 工程 · 1 MiB 以内</b>完整恢复 Pulseforge 工程</span></div>
        <div>${icon('FileMusic')}<span><b>MIDI 乐谱 · 4 MiB 以内</b>映射至 8 条轨道，音色和节奏可能变化</span></div>
      </div>
      <div class="pf-lib-result" aria-live="polite"></div>
    </div>`;
  container.append(root);

  const get = selector => root.querySelector(selector);
  const tabs = Array.from(root.querySelectorAll('[role=tab]'));
  const name = get('#pf-lib-name');
  const status = get('.pf-lib-status');
  const cards = get('.pf-lib-cards');
  const list = get('.pf-lib-saved-list');
  const drop = get('.pf-lib-drop');
  const fileInput = get('input[type=file]');
  const result = get('.pf-lib-result');
  const compare = get('.pf-lib-compare');
  let preview = null;
  let fileRequest = 0;
  let activeTab;
  let listening;
  let audition;

  function message(text = '', error = false) {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  }

  function report(error) {
    message(error.message || '操作失败，请重试。', true);
  }

  function resetPlayback() {
    if (!listening) return;
    listening.setAttribute('aria-pressed', 'false');
    listening.innerHTML = icon('Play', 15);
    listening.title = '试听编曲会停止主播放';
    listening = null;
    audition = null;
  }

  // Audition the full arrangement through one private audio graph. Neither
  // opening the library nor auditioning a preset writes to the current draft.
  const player = new Transport({
    getState: () => ({ project: audition, patternIndex: 0, mode: 'song' }),
    onStep({ stepIndex }) {
      listening?.style.setProperty('--played', (stepIndex + 1) / 16);
    },
    onStop: resetPlayback,
    onError(error) {
      resetPlayback();
      report(error);
    },
  });

  function listen(button, preset) {
    if (listening === button) return player.stop();
    player.stop();
    if (api.project.master === 0) return message('总音量为零，请调高后再试听。', true);
    if (api.playing) api.stop();
    message();
    audition = preset.create();
    audition.master = Math.min(audition.master, api.project.master);
    listening = button;
    button.style.setProperty('--played', 0);
    button.setAttribute('aria-pressed', 'true');
    button.innerHTML = icon('Square', 14);
    button.title = '停止试听';
    void player.play();
  }

  function openProject(project) {
    if (listening) player.stop();
    api.confirm(
      `打开「${project.title}」将替换当前草稿并清空撤销记录。如需保留，请先在“我的工程”中另存为。继续打开？`,
      () => {
        api.load(project);
        api.closeModal();
        api.toast(`已打开「${project.title}」`);
      },
    );
  }

  function refreshSaved() {
    list.replaceChildren();
    get('.pf-lib-skip').textContent = '';
    get('.pf-lib-empty').hidden = true;
    try {
      const items = api.library.list();
      if (api.library.skipped) {
        get('.pf-lib-skip').textContent = `已跳过 ${api.library.skipped} 个无法读取的工程。`;
      }
      get('.pf-lib-empty').hidden = items.length > 0;
      for (const item of items) list.append(savedRow(item, { open, overwrite, remove }));
    } catch (error) {
      report(error);
    }
  }

  function open(item) {
    try {
      openProject(api.library.load(item.id));
    } catch (error) {
      report(error);
    }
  }

  // A record can change in a second tab while the user is confirming.
  function checkVersion(item) {
    const current = api.library.list().find(row => row.id === item.id);
    if (!current || current.updated !== item.updated) {
      refreshSaved();
      throw new Error('该工程已在其他窗口中更改，列表已刷新。请重新选择。');
    }
  }

  function save(title, target = null) {
    try {
      if (target) checkVersion(target);
      api.library.save({ ...api.project, title }, target?.id ?? null);
      if (api.project.title !== title) api.edit(draft => { draft.title = title; });
      name.value = title;
      message(`已保存「${title}」`);
      refreshSaved();
    } catch (error) {
      report(error);
    }
  }

  function overwrite(item) {
    api.confirm(`用当前草稿覆盖「${item.title}」？原内容无法恢复，工程名称将保留。`,
      () => save(item.title, item));
  }

  function remove(item) {
    api.confirm(`从本地删除「${item.title}」？删除后无法恢复。`, () => {
      try {
        checkVersion(item);
        api.library.remove(item.id);
        message(`已删除「${item.title}」`);
        refreshSaved();
      } catch (error) {
        report(error);
      }
    });
  }

  name.value = api.project.title;
  get('form').addEventListener('submit', event => {
    event.preventDefault();
    const title = name.value.trim();
    if (!title || Array.from(title).length > 48) {
      message('请输入 1 到 48 个字符的工程名。', true);
      name.focus();
    } else {
      save(title);
    }
  });

  function compareSource() {
    return activeTab === 'import' ? preview : null;
  }

  function updateCompare() {
    const source = compareSource();
    compare.title = source
      ? `将「${source.title}」与当前草稿对比，也可改选内置预设或已保存工程`
      : '选择内置预设或已保存工程，与当前草稿对比合并';
  }

  compare.addEventListener('click', () => {
    if (listening) player.stop();
    const source = compareSource();
    if (source) api.openModal('compare', source);
    else api.openModal('compare');
  });

  function selectTab(id) {
    if (listening && id !== 'presets') player.stop();
    activeTab = id;
    updateCompare();
    message();
    for (const tab of tabs) {
      const selected = tab.dataset.tab === id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      get(`#pf-lib-${tab.dataset.tab}`).hidden = !selected;
    }
    if (id === 'presets' && !cards.childElementCount) {
      PRESETS.forEach((preset, i) => cards.append(presetCard(preset, i, openProject, listen)));
    }
    if (id === 'saved') refreshSaved();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.tab));
    tab.addEventListener('keydown', event => {
      const next = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      tabs[next].focus();
      selectTab(tabs[next].dataset.tab);
    });
  });
  get('.pf-lib-new').addEventListener('click', () => openProject(createProject()));

  async function importFiles(files) {
    // Defer all state changes until the user has seen any conversion warnings.
    // Ignore slow reads superseded by another file or a closed dialog.
    const request = ++fileRequest;
    preview = null;
    updateCompare();
    message();
    result.replaceChildren();
    if (files.length !== 1) {
      message('请一次选择一个工程或 MIDI 文件。', true);
      return;
    }
    result.textContent = '正在读取文件…';
    try {
      const { project, warnings } = await readFile(files[0]);
      if (request !== fileRequest) return;
      const title = element('strong', '', `${project.title} · ${project.bpm} BPM · ${project.chain.length} 小节`);
      const load = element('button', 'btn primary', '打开工程');
      load.type = 'button';
      load.addEventListener('click', () => openProject(project));
      const hint = element('p', 'pf-lib-hint', '如需与当前草稿对比，请点击上方的“对比合并”。');
      result.replaceChildren(title, ...warnings.map(text => element('p', 'pf-lib-warning', text)), hint, load);
      preview = project;
      updateCompare();
    } catch (error) {
      if (request !== fileRequest) return;
      result.replaceChildren();
      if (activeTab === 'import') report(error);
    }
  }

  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files.length) importFiles(fileInput.files);
    fileInput.value = '';
  });
  drop.addEventListener('dragover', event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    drop.classList.add('is-over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    event.stopPropagation();
    drop.classList.remove('is-over');
    importFiles(event.dataTransfer.files);
  });

  selectTab(Object.hasOwn(TABS, initialTab) ? initialTab : 'presets');
  return {
    update() {},
    destroy() {
      fileRequest++;
      preview = null;
      player.destroy();
      root.remove();
    },
  };
}
