(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { MiB, budget, clean, limit, check } = SessionFiles;
  const paths = {
    image: 'M3 3h18v18H3z M3 17l6-6 4 4 3-3 5 5 M15 8h.1',
    play: 'M7 4v16l13-8Z', pause: 'M8 5v14M16 5v14',
    down: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
    eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM9 12a3 3 0 1 1 6 0a3 3 0 1 1 -6 0',
    sliders: 'M5 3v6m0 4v8M12 3v11m0 4v3M19 3v3m0 4v11M3 9h4v4H3zM10 14h4v4h-4zM17 6h4v4h-4z',
    list: 'M3 5h17M3 11h10M3 17h8m5-5v9l6-4.5Z',
    plus: 'M4 12h16M12 4v16', info: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M12 11v6M12 7v.5',
    up: 'M6 15l6-6 6 6', lower: 'M6 9l6 6 6-6',
    remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  };
  function icon(key) {
    return '<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="' + (key === 'play' ? 'currentColor' : 'none') +
      '" stroke="currentColor" stroke-width="' + (key === 'pause' ? 4 : 1.8) +
      '" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[key] + '"/></svg></i>';
  }
  document.querySelectorAll('[data-icon]').forEach(node => { node.outerHTML = icon(node.dataset.icon); });
  const template = JSON.parse($('template').textContent);
  const tracks = [];
  let mode = 'playlist', cover = '', engine, busy = false, seek = false, current = -1;
  let toast, wave = [], dirty = false;
  const time = seconds => Math.floor(seconds/60) + ':' + String(Math.floor(seconds%60)).padStart(2, '0');
  const size = bytes => (bytes/MiB).toFixed(1) + ' MiB';
  const stems = () => mode === 'stems';
  function notify(message, error = false) {
    clearTimeout(toast);
    $('notice').textContent = message;
    $('notice').className = error ? 'error' : '';
    $('notice').hidden = false;
    toast = setTimeout(() => { $('notice').hidden = true; }, error ? 6000 : 3500);
  }
  function fail(error) {
    notify(typeof error === 'string' ? error : error.message, true);
  }
  function asData(file, type) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('无法读取文件'));
      reader.readAsDataURL(file.slice(0, file.size, type));
    });
  }
  function changeCover(next) {
    cover = next;
    if (next) $('cover').src = next;
    else $('cover').removeAttribute('src');
    $('clear').hidden = $('cover').hidden = !cover;
    $('choose').textContent = cover ? '更换封面' : '添加封面';
    label($('sleeve'), $('choose').textContent);
    dirty = true;
  }
  $('sleeve').onclick = () => $('picture').click();
  $('clear').onclick = () => changeCover('');
  $('picture').onchange = async () => {
    const file = $('picture').files[0];
    if (!file || busy) return;
    $('picture').value = '';
    lock(true);
    try {
      check(file.size <= 5 * MiB && /\.(jpe?g|png)$/i.test(file.name), '请选择 5 MiB 以内的 JPG 或 PNG');
      const mime = SessionFiles.image(new Uint8Array(await file.arrayBuffer()));
      const img = new Image();
      img.src = await asData(file, mime);
      await img.decode();
      // Re-encode just the pixels. Strip location metadata and animation.
      const canvas = document.createElement('canvas');
      const factor = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * factor));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * factor));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#091927';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      changeCover(canvas.toDataURL('image/jpeg', 0.92));
    } catch (e) { fail(e instanceof DOMException ? '无法解码封面，请更换图片' : e); }
    finally { lock(false); }
  };
  function lock(value) {
    busy = value;
    for (const id of ['playlist','stems','sleeve','clear','drop']) $(id).disabled = busy;
    $('rows').inert = busy;
    $('save').disabled = $('preview').disabled = !tracks.length || busy;
    $('play').disabled = $('seek').disabled = !tracks.length || busy;
  }
  function peaks(decoded) {
    const bins = new Float32Array(400);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const channel = decoded.getChannelData(c);
      for (let j = 0; j < channel.length; j += 4) {
        const k = Math.floor(j * bins.length / channel.length);
        bins[k] = Math.max(bins[k], Math.abs(channel[j]));
      }
    }
    const peak = Math.max(0.01, ...bins);
    return bins.map(x => Math.sqrt(x / peak));
  }
  async function add(files) {
    if (busy || !files.length) return;
    lock(true);
    try {
      const batch = [];
      budget(mode, tracks.concat(files.map(f => ({size:f.size,duration:0}))));
      engine?.pause();
      const decoder = new OfflineAudioContext(1, 1, 44100);
      for (const file of files) {
        $('drop').querySelector('strong').textContent = '正在检查 ' + (batch.length + 1) + ' / ' + files.length;
        try {
          check(file.size <= 32 * MiB, '单个音频不能超过 32 MiB');
          const bytes = await file.arrayBuffer();
          const info = SessionFiles.audio(new Uint8Array(bytes), file.name);
          const decoded = await decoder.decodeAudioData(bytes);
          const duration = decoded.duration;
          check(decoded.numberOfChannels <= 2 && duration > 0 && duration <= 360.001 &&
            Math.abs(info.duration - duration) < 0.5, '请检查音频声道和时长，每个文件最多 6 分钟');
          const track = { name: clean(file.name.slice(0,-4)) || '音频', size: file.size, duration,
            volume: 1, mute: false, solo: false, wave: peaks(decoded) };
          budget(mode, tracks.concat(batch, track));
          track.src = await asData(file, info.mime);
          batch.push(track);
        } catch (error) {
          throw Error(clean(file.name) + ' · ' + (error instanceof DOMException ? '无法解码，请检查音频文件' : error.message));
        }
      }
      if (!tracks.length && !$('title').value) $('title').value = batch[0].name;
      tracks.push(...batch);
      rebuild();
    } catch (error) { fail(error); }
    finally {
      $('drop').querySelector('strong').textContent = '添加音频';
      lock(false);
    }
  }
  $('files').onchange = () => { add([...$('files').files]); $('files').value = ''; };
  $('drop').onclick = () => $('files').click();
  document.ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
  document.ondragleave = e => { if (!e.relatedTarget) $('drop').classList.remove('over'); };
  document.ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); add([...e.dataTransfer.files]); };
  for (const id of ['stems','playlist']) $(id).onclick = () => {
    if (mode === id || busy) return;
    try { budget(id, tracks); } catch (error) { return fail(error); }
    mode = id;
    for (const t of tracks) t.mute = t.solo = false;
    rebuild();
  };
  function label(button, text) {
    button.title = text;
    button.setAttribute('aria-label', text);
  }
  function row(t, index) {
    const el = document.createElement('div');
    const n = String(index + 1).padStart(2, '0');
    el.className = 'row' + (stems() ? '' : ' single');
    el.innerHTML = (stems() ? '<span class="n">' + n + '</span>' : '<button class="n">' + n + '</button>') +
      '<input type="text" maxlength="60" dir="auto"><span class="time">' + time(t.duration) + '</span>' +
      (stems() ? '<div class="mix"><button class="mute">M</button><button class="solo">S</button></div>' : '') +
      '<input type="range" min="0" max="100"><div class="tools">' +
      ['up','lower','remove'].map(k => '<button>' + icon(k) + '</button>').join('') + '</div>';
    if (!stems()) {
      const button = el.querySelector('.n');
      label(button, '播放第 ' + n + ' 首');
      button.onclick = () => engine.select(index, true);
    }
    const name = el.querySelector('input');
    name.value = t.name;
    label(name, '第 ' + n + ' 项名称');
    name.oninput = () => { dirty = true; t.name = clean(name.value); update(); };
    name.onblur = () => { name.value = t.name ||= '音频 ' + n; update(); };
    const gain = el.querySelector('[type=range]');
    gain.value = Math.round(t.volume * 100);
    const sync = () => {
      label(gain, '第 ' + n + ' 项音量 ' + gain.value + '%');
      for (const key of ['mute','solo']) el.querySelector('.' + key)?.setAttribute('aria-pressed', t[key]);
    };
    sync();
    gain.oninput = () => { t.volume = +gain.value / 100; dirty = true; sync(); engine.sync(); };
    if (stems()) for (const key of ['mute','solo']) {
      const button = el.querySelector('.' + key);
      label(button, (key === 'mute' ? '静音' : '独奏') + '第 ' + n + ' 轨');
      button.onclick = () => {
        t[key] = !t[key];
        if (t[key]) t[key === 'mute' ? 'solo' : 'mute'] = false;
        dirty = true;
        sync();
        engine.sync();
      };
    }
    el.querySelectorAll('.tools button').forEach((button,j) => {
      label(button, ['上移','下移','删除'][j] + '第 ' + n + ' 项');
      button.disabled = (j === 0 && !index) || (j === 1 && index === tracks.length - 1);
      button.onclick = () => {
        const selected = tracks[engine.index];
        tracks.splice(index,1);
        if (j < 2) tracks.splice(index + (j ? 1 : -1),0,t);
        rebuild(Math.max(0, tracks.indexOf(selected)));
      };
    });
    return el;
  }
  function rebuild(index = 0) {
    engine?.destroy();
    engine = tracks.length ? new SessionEngine(tracks, mode, update, fail) : null;
    current = -1;
    $('rows').replaceChildren(...tracks.map(row));
    for (const id of ['stems','playlist']) $(id).setAttribute('aria-pressed', mode === id);
    $('guide').textContent = stems() ? '所有分轨从同一起点播放，短轨结束后静音。M 静音，S 独奏。' : '按顺序自动播放，点击编号切歌。可修改曲名、音量和顺序。';
    $('drop').hidden = tracks.length >= limit(mode);
    $('meta').textContent = tracks.length + ' / ' + limit(mode) + (stems() ? ' 轨' : ' 首') + '  ·  ' +
      size(tracks.reduce((n,t) => n + t.size,0)) + ' / 64 MiB  ·  单个 ≤ 32 MiB / 6 分钟  ·  合计 ≤ ' +
      (stems() ? 12 : 45) + ' 分钟';
    dirty = !!tracks.length;
    if (engine && index) engine.select(index);
    seek = false;
    update();
    lock(false);
  }
  const canvas = document.querySelector('canvas');
  function paint() {
    const progress = $('seek').value / 1000;
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    ctx.clearRect(0,0,width,height);
    for (let x = 0; x < width; x += 8) {
      const amplitude = wave[Math.floor(x * wave.length / width)] || 0;
      const h = Math.max(5, amplitude * (height-4));
      ctx.fillStyle = x < progress * width ? '#71f0cd' : '#435e73';
      ctx.fillRect(x,(height-h)/2,5,h);
    }
  }
  new ResizeObserver(() => { canvas.width = canvas.clientWidth*2; canvas.height = canvas.clientHeight*2; paint(); }).observe(canvas);
  function update() {
    const i = engine?.index ?? 0;
    if (current !== i) {
      current = i;
      wave = tracks[i]?.wave || [];
      if (stems() && tracks.length) {
        const length = Math.max(...tracks.map(t => t.duration));
        wave = wave.map((_,j) => Math.max(...tracks.map(t => t.wave[Math.floor(j * length / t.duration)] || 0)));
      }
      [...$('rows').children].forEach((el,j) => el.classList.toggle('active', !stems() && i === j));
    }
    const active = engine?.playing || engine?.loading;
    const key = active ? 'pause' : 'play';
    if ($('play').dataset.icon !== key) {
      $('play').dataset.icon = key;
      $('play').innerHTML = icon(key);
      label($('play'), active ? '暂停' : '播放');
    }
    const duration = engine?.duration ?? 0;
    if (!seek) $('seek').value = duration ? engine.time / duration * 1000 : 0;
    $('clock').textContent = time(seek ? duration * $('seek').value / 1000 : engine?.time || 0) + ' / ' + time(duration);
    $('current').textContent = !engine ? '试听' : engine.loading ? '正在准备音频…' : stems() ? '分轨混音' : tracks[i].name;
    paint();
  }
  $('seek').oninput = () => { seek = true; update(); };
  $('seek').onchange = () => { seek = false; engine.seek(engine.duration * $('seek').value / 1000); };
  $('seek').onpointercancel = () => { seek = false; update(); };
  $('play').onclick = () => engine.playing || engine.loading ? engine.pause() : engine.play();
  $('title').oninput = $('artist').oninput = () => { dirty = true; };
  function publish(preview) {
    if (!tracks.length || busy) return;
    engine.pause();
    try {
      const title = clean($('title').value) || tracks[0].name;
      const artist = clean($('artist').value);
      const html = SessionFiles.embed(template, { title, artist, cover, mode, tracks });
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 120000);
      const link = document.createElement('a');
      link.href = url;
      if (preview) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      } else {
        link.download = 'Session - ' + title.replace(/[\\/:*?"<>|]/g,'_') + '.html';
        dirty = false;
        notify('已生成 ' + size(blob.size) + ' 的试听页，内含原始音频');
      }
      link.click();
    } catch (e) { fail(e); }
  }
  $('save').onclick = () => publish(false);
  $('preview').onclick = () => publish(true);
  window.addEventListener('beforeunload', e => {
    if (!dirty || !tracks.length) return;
    e.preventDefault();
    e.returnValue = true;
  });
  window.addEventListener('pagehide', () => engine?.pause());
  rebuild();
})();
