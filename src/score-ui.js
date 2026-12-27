import { icon } from './icons.js';
import { TRACKS } from './model.js';
import { patternPreview } from './pattern-preview.js';
import { EXAMPLE_SCORE, formatScore, parseScore } from './score.js';

export function mountScore(container, api) {
  const index = api.patternIndex;
  const letter = String.fromCharCode(65 + index);
  const panel = document.createElement('div');
  panel.className = 'pf-score';
  panel.innerHTML = `
    <div class="score-tools">
      <button type="button" class="btn" data-example>示例</button>
      <button type="button" class="btn ghost" data-reset>${icon('RotateCcw', 15)} 还原当前</button>
      <span class="flex-gap"></span>
      <button type="button" class="btn" data-copy>${icon('Copy', 15)} 复制</button>
      <button type="button" class="btn" data-paste title="全选后用快捷键或系统菜单粘贴">全选粘贴</button>
    </div>
    <div class="score-editor">
      <pre aria-hidden="true"></pre>
      <textarea wrap="off" dir="ltr" spellcheck="false" autocapitalize="off" autocomplete="off"
        autocorrect="off" aria-label="片段乐谱" aria-describedby="score-status score-help"></textarea>
    </div>
    <div class="score-strip" aria-hidden="true">
      ${`<span>${TRACKS.map(t => `<i style="--ink:${t.color}"></i>`).join('')}</span>`.repeat(16)}
    </div>
    <div class="score-check">
      <span id="score-status" role="status"></span>
      <button type="button" data-jump hidden>定位错误</button>
    </div>
    <div id="score-help" class="muted">
      <p>每轨一行，每行 16 步，空格分隔。<code>|</code> 分拍　<code>.</code> 休止　<code>x</code> 击打　<code>X</code> 重音　<code>#</code> 整行注释</p>
      <p><code>C2:3@0.9?0.8*2</code>　音名后可加 <code>:</code> 时值　<code>@</code> 力度　<code>?</code> 概率　<code>*</code> 连击</p>
    </div>
    <p class="score-warning">将覆盖片段 ${letter} 的全部 8 轨，未写的轨道会清空。注释不保存，应用后可撤销。</p>
    <div class="modal-actions">
      <button type="button" class="btn" data-listen title="试听会停止主播放"></button>
      <button type="button" class="btn ghost" data-cancel>取消</button>
      <button type="button" class="btn primary" data-apply>${icon('Check', 16)} 应用到 ${letter}</button>
    </div>`;
  container.append(panel);
  const find = selector => panel.querySelector(selector);
  const field = find('textarea');
  const gutter = find('pre');
  const status = find('#score-status');
  const jump = find('[data-jump]');
  const apply = find('[data-apply]');
  const columns = [...panel.querySelectorAll('.score-strip span')];
  const preview = patternPreview(api, index, find('[data-listen]'), step => {
    find('.score-current')?.classList.remove('score-current');
    columns[step]?.classList.add('score-current');
  });
  let pattern, source, errorLine;

  // Only draw the visible lines, even for long pasted comment blocks.
  const lineHeight = parseFloat(getComputedStyle(field).lineHeight);
  let lines;
  function drawNumbers() {
    const first = Math.floor(field.scrollTop / lineHeight);
    const last = Math.min(lines.length, first + Math.ceil(field.clientHeight / lineHeight) + 1);
    gutter.style.transform = `translateY(-${field.scrollTop % lineHeight}px)`;
    gutter.replaceChildren();
    for (let i = first; i < last; i++) {
      const number = document.createElement(i + 1 === errorLine ? 'mark' : 'span');
      number.textContent = i + 1;
      gutter.append(number);
    }
  }
  field.onscroll = drawNumbers;
  jump.onclick = () => {
    const start = lines.slice(0, errorLine - 1).reduce((n, line) => n + line.length + 1, 0);
    field.focus();
    field.setSelectionRange(start, start + lines[errorLine - 1].length);
    field.scrollTop = (errorLine - 2) * lineHeight;
    field.scrollLeft = 0;
  };

  function validate() {
    source = api.project;
    lines = field.value.split('\n');
    errorLine = null;
    try {
      pattern = parseScore(field.value);
    } catch (error) {
      pattern = null;
      status.textContent = error.message;
      errorLine = Number(/^第 (\d+) 行/.exec(error.message)?.[1]);
    }
    let active = 0;
    let notes = 0;
    for (const [step, column] of columns.entries()) {
      const before = notes;
      for (const [track, cell] of [...column.children].entries()) {
        const note = pattern?.lanes[track][step];
        cell.classList.toggle('filled', !!note);
        if (note) notes++;
      }
      if (notes > before) active++;
    }
    if (pattern) status.textContent = `有音符的步数 ${active} / 16　共 ${notes} 个音符格`;
    field.setAttribute('aria-invalid', String(!pattern));
    apply.disabled = !pattern;
    jump.hidden = !errorLine;
    drawNumbers();
    preview.update(notes ? pattern : null);
  }

  function load(text) {
    field.value = text;
    field.setSelectionRange(0, 0);
    field.scrollTop = field.scrollLeft = 0;
    validate();
  }
  function selectAll() {
    field.focus();
    field.select();
  }
  field.oninput = validate;
  find('[data-example]').onclick = () => load(EXAMPLE_SCORE);
  find('[data-reset]').onclick = () => load(formatScore(api.project.patterns[index]));
  find('[data-paste]').onclick = () => {
    selectAll();
    api.toast('已全选，按 Ctrl+V 或 ⌘V，手机长按选择粘贴');
  };
  find('[data-copy]').onclick = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      if (panel.isConnected) api.toast('已复制乐谱');
    } catch {
      if (!panel.isConnected) return;
      selectAll();
      api.toast('已全选，按 Ctrl+C 或 ⌘C，手机长按选择复制');
    }
  };
  find('[data-cancel]').onclick = () => api.closeModal();
  apply.onclick = () => {
    api.edit(draft => { draft.patterns[index] = pattern; });
    api.closeModal();
    api.toast(`已应用到片段 ${letter}`);
  };
  load(formatScore(api.project.patterns[index]));
  return {
    update() {
      if (source !== api.project) validate();
    },
    destroy() {
      preview.destroy();
      panel.remove();
    },
  };
}
