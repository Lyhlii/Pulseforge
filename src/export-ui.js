import { icon } from './icons.js';
import { artwork } from './artwork.js';
import { coverIndex } from './presets.js';
import { sharePlayer } from './share.js';
import { arrangement, eventsForStep, patternSeconds } from './events.js';
import { renderWav, wavInfo } from './render.js';
import { renderStems, stemsInfo } from './stems.js';
import { encodeMidi } from './midi.js';
import { serializeProject } from './storage.js';

const formats = {
  wav: { label: 'WAV', ext: '.wav', icon: 'AudioLines', detail: '无损音频' },
  stems: { label: 'ZIP', ext: '.zip', icon: 'SlidersVertical', detail: '分轨音频' },
  midi: { label: 'MIDI', ext: '.mid', icon: 'Piano', detail: '多轨音符' },
  json: { label: 'JSON', ext: '.json', icon: 'FileJson', detail: '完整工程' },
  html: { label: 'HTML', ext: '.html', icon: 'MonitorPlay', detail: '分享播放器' },
};

function stem(text) {
  // Keep the extension controlled by the selected format across platforms.
  const name = text.trim()
    .replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g, '_')
    .replace(/(?:\.(?:wav|midi?|json|zip|html?)|[. ])+$/i, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? '_' + name : name;
}

function size(bytes) {
  return bytes < 1024 ** 2
    ? (bytes / 1024).toFixed(1) + ' KiB'
    : (bytes / 1024 ** 2).toFixed(2) + ' MiB';
}

function duration(seconds) {
  const cs = Math.round(seconds * 100);
  const two = n => String(n).padStart(2, '0');
  return two(Math.floor(cs / 6000)) + ':' + two(Math.floor(cs / 100) % 60) + '.' + two(cs % 100);
}

function hasNotes(project, sequence, bars, audio) {
  if (audio && !project.master) return false;
  for (let bar = 0; bar < bars; bar++) {
    for (let step = 0; step < 16; step++) {
      const hits = eventsForStep(project, sequence[bar % sequence.length], step, bar);
      if (hits.some(hit => !audio || project.tracks[hit.track].volume > 0)) return true;
    }
  }
  return false;
}

function markup() {
  const letters = [...'ABCDEFGH'];
  return `<form class="pf-export">
    <fieldset>
      <div class="pfe-formats" role="radiogroup" aria-label="文件格式">
        ${Object.entries(formats).map(([id, f]) => `<label>
          <input type="radio" name="format" value="${id}" aria-label="${f.label} ${f.detail}" ${id === 'wav' ? 'checked' : ''}>
          <span>${icon(f.icon, 19)}<b>${f.label}</b><small>${f.detail}</small></span>
        </label>`).join('')}
      </div>
      <label class="pfe-control">文件名
        <span class="pfe-filename">
          <input name="filename" class="field" required maxlength="80" autocomplete="off" spellcheck="false">
          <span class="pfe-ext"></span>
        </span>
      </label>
      <div class="pfe-row pfe-range">
        <label class="pfe-control"><span class="pfe-scope">导出范围</span>
          <select class="field" name="range">
            <option value="song">完整编曲</option>
            ${letters.map((letter, i) => `<option value="${i}">片段 ${letter}</option>`).join('')}
          </select>
        </label>
        <label class="pfe-control pfe-loops">循环次数
          <select class="field" name="loops">
            ${letters.map((_, i) => `<option value="${i+1}">${i+1} 次</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="pfe-row pfe-audio">
        <label class="pfe-control">采样率
          <select class="field" name="rate">
            <option value="44100">44.1 kHz</option>
            <option value="48000">48 kHz</option>
            <option value="96000">96 kHz</option>
          </select>
        </label>
        <div class="pfe-checks">
          <label><input type="checkbox" name="tail"><span class="pfe-tail">保留效果尾音</span></label>
          <label class="pfe-dry"><input type="checkbox" name="dry" checked>干声分轨</label>
        </div>
      </div>
    </fieldset>
    <div class="pfe-info">
      <div class="pfe-detail">
        <div class="pfe-cover" aria-hidden="true" hidden></div>
        <div class="pfe-meta">
          <strong class="pfe-title" hidden></strong>
          <div class="pfe-summary" aria-live="polite"></div>
        </div>
      </div>
      <div class="pfe-hint"></div>
    </div>
    <div class="pfe-error" role="alert"></div>
    <progress max="1" value="0" aria-label="渲染进度" hidden></progress>
    <div class="modal-actions">
      <button type="button" class="btn ghost pfe-close">取消</button>
      <button type="submit" class="btn primary">${icon('Download', 16)}<span></span></button>
      <a class="btn primary" hidden>${icon('Download', 16)}再次下载</a>
    </div>
  </form>`;
}

export function mountExport(container, api) {
  container.innerHTML = markup();
  const form = container.querySelector('form');
  const find = selector => form.querySelector(selector);
  const fields = form.elements;
  const submit = find('[type=submit]');
  const caption = submit.querySelector('span');
  const close = find('.pfe-close');
  const progress = find('progress');
  const summary = find('.pfe-summary');
  const cover = find('.pfe-cover');
  const title = find('.pfe-title');
  const hint = find('.pfe-hint');
  const error = find('.pfe-error');
  const link = find('a');
  const lifetime = new AbortController();
  let project = api.project;
  let customName = false;
  let busy = false;

  fields.range.value = api.mode === 'song' ? 'song' : String(api.patternIndex);
  fields.tail.checked = api.mode === 'song';

  function settings() {
    const format = fields.format.value;
    const song = fields.range.value === 'song';
    const index = song ? 0 : Number(fields.range.value);
    const options = {
      loops: format === 'html' ? 1 : Number(fields.loops.value),
      sampleRate: Number(fields.rate.value),
      tail: fields.tail.checked,
      dry: format === 'stems' && fields.dry.checked,
    };
    return { format, index, mode: song ? 'song' : 'pattern', options };
  }

  function releaseFile() {
    if (!link.hasAttribute('href')) return;
    const url = link.href;
    // Let pending browser downloads acquire the Blob before dropping the URL.
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    link.removeAttribute('href');
    link.hidden = true;
    submit.hidden = false;
    close.textContent = '取消';
  }

  function updateName() {
    fields.filename.setCustomValidity(stem(fields.filename.value) ? '' : '请输入有效的文件名');
  }

  function configure() {
    releaseFile();
    const { format, index, mode, options } = settings();
    const stems = format === 'stems';
    const audio = format === 'wav' || stems;
    const json = format === 'json';
    const html = format === 'html';
    const { ext, label } = formats[format];
    find('.pfe-ext').textContent = ext;
    find('.pfe-audio').hidden = !audio;
    find('.pfe-dry').hidden = !stems;
    find('.pfe-tail').textContent = options.dry ? '保留音符尾音' : '保留效果尾音';
    find('.pfe-range').hidden = json;
    find('.pfe-scope').textContent = html ? '播放范围' : '导出范围';
    find('.pfe-loops').hidden = html;
    cover.hidden = title.hidden = !html;
    if (!customName) {
      const suffix = json || mode === 'song' ? '' : ' - ' + 'ABCDEFGH'[index];
      fields.filename.value = (stem(project.title) || 'Pulseforge') + suffix;
    }
    updateName();
    caption.textContent = '下载 ' + label;
    error.textContent = '';
    submit.disabled = false;
    try {
      if (json) {
        const bytes = new Blob([serializeProject(project)]).size;
        summary.textContent = `8 个片段 · ${project.chain.length} 小节编曲 · ${size(bytes)}`;
        hint.textContent = '保存全部音符、音色和混音参数，可导入工程库继续编辑。';
        return;
      }
      const sequence = arrangement(project, index, mode);
      const bars = options.loops * sequence.length;
      if (html) {
        if (title.textContent !== project.title) {
          cover.innerHTML = artwork(coverIndex(project.title));
          title.textContent = project.title;
        }
        const time = duration(patternSeconds(project) * bars);
        summary.textContent = `${bars} 小节 · ${time} · 循环`;
        hint.textContent = '本地生成离线播放器，不会上传。整个工程会嵌入网页，可下载 JSON 继续创作。';
        if (!hasNotes(project, sequence, bars, true)) {
          hint.textContent += '当前范围首轮静音，请检查音符和电平。';
        }
        return;
      }
      if (stems) {
        const info = stemsInfo(project, index, mode, options);
        summary.textContent = `${info.trackCount} 分轨 · ${duration(info.seconds)} · ${size(info.bytes)}`;
        hint.textContent = '包含等长立体声 WAV、工程和清单。' + (options.dry
          ? '干声跳过延迟、混响和主滤波。'
          : '每轨独立处理效果，叠加后与总混音可能不同。');
        return;
      }
      const info = audio ? wavInfo(project, index, mode, options) : null;
      const timing = duration(info?.seconds ?? patternSeconds(project) * bars);
      summary.textContent = `${bars} 小节 · ${timing} · ${audio ? size(info.bytes) : '8 音轨'}`;
      if (!hasNotes(project, sequence, bars, audio)) {
        hint.textContent = audio ? '当前范围将导出静音，请检查音符、静音和电平。' : '当前范围没有触发音符，请检查片段和静音设置。';
      } else if (audio) {
        hint.textContent = '16 位立体声 · ' + (options.tail ? '延长结尾，保留音符、延迟和混响的余音。' : '按小节长度截取，适合循环播放。');
      } else {
        hint.textContent = 'MIDI Type 1 · 保存音符和速度，不含合成器音色和效果。';
      }
    } catch (e) {
      summary.textContent = '';
      hint.textContent = '';
      error.textContent = e.message;
      submit.disabled = true;
    }
  }

  async function download(event) {
    event.preventDefault();
    if (busy || submit.disabled) return;
    if (!link.hidden) return link.click();
    const { format, index, mode, options } = settings();
    const filename = stem(fields.filename.value) + formats[format].ext;
    const { signal } = lifetime;
    busy = true;
    find('fieldset').disabled = submit.disabled = true;
    error.textContent = '';
    try {
      let blob;
      if (format === 'wav' || format === 'stems') {
        close.textContent = '取消渲染';
        progress.hidden = false;
        progress.value = 0;
        caption.textContent = '渲染中 0%';
        const onProgress = fraction => {
          if (signal.aborted) return;
          progress.value = fraction;
          caption.textContent = `渲染中 ${Math.round(fraction * 100)}%`;
        };
        const render = format === 'stems' ? renderStems : renderWav;
        blob = await render(project, index, mode, { ...options, signal, onProgress });
      } else if (format === 'midi') {
        blob = new Blob([encodeMidi(project, index, mode, options)], { type: 'audio/midi' });
      } else if (format === 'html') {
        blob = sharePlayer(project, index, mode);
      } else {
        blob = new Blob([serializeProject(project)], { type: 'application/json' });
      }
      if (signal.aborted) return;
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      link.hidden = false;
      submit.hidden = true;
      close.textContent = '完成';
      summary.textContent = '已生成 · ' + size(blob.size);
      hint.textContent = filename;
      link.click();
      close.focus();
    } catch (e) {
      if (signal.aborted) return;
      close.textContent = '取消';
      error.textContent = e.message || '导出失败，请尝试缩短编曲。';
    } finally {
      busy = false;
      progress.hidden = true;
      find('fieldset').disabled = submit.disabled = false;
      caption.textContent = '下载 ' + formats[format].label;
    }
  }

  form.addEventListener('submit', download);
  form.addEventListener('change', event => {
    if (event.target === fields.filename) return;
    if (event.target === fields.range) fields.tail.checked = fields.range.value === 'song';
    configure();
  });
  fields.filename.addEventListener('input', () => {
    customName = true;
    if (!link.hidden) configure();
    else updateName();
  });
  fields.filename.addEventListener('blur', () => {
    const clean = stem(fields.filename.value);
    if (clean) fields.filename.value = clean;
  });
  close.addEventListener('click', () => api.closeModal());
  configure();
  return {
    update() {
      if (!busy && project !== api.project) {
        project = api.project;
        configure();
      }
    },
    destroy() {
      lifetime.abort();
      releaseFile();
    },
  };
}
