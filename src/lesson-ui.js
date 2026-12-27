import original from '../examples/night-train.json' with { type: 'json' };
import { TRACKS, createStep, noteName } from './model.js';
import { artwork } from './artwork.js';
import { icon } from './icons.js';
import { Transport } from './transport.js';

const parts = [
  {
    label: '鼓点',
    tracks: [0, 1, 2],
    title: '让车轮转起来',
    text: '先听底鼓数四拍。在第 2、4 拍加军鼓，再把踩镲放进每两拍之间的空隙。',
  },
  {
    label: '低音',
    tracks: [4, 5],
    title: '把贝斯藏进鼓点里',
    text: '鼓组沿用 A。在第 9 步把贝斯跳到 G2，再回到 C2。第 1 步的和弦会延续两拍。',
  },
  {
    label: '旋律',
    tracks: [6],
    title: '让旋律一步步落下',
    text: '鼓组和低音已铺好。在四拍上依次点亮 G4、D#4、D4 和 C4，听最后一个音如何收住整句。',
  },
  {
    label: '尾声',
    tracks: [0, 5, 7],
    title: '最后一声铃，列车到站',
    text: '只在第 1 步放底鼓、和弦和铃音。留出十五格空白，让铃声慢慢消失。点「听整曲」听八小节的变化。',
  },
];
const letters = 'ABCD';
const number = (i) => String(i + 1).padStart(2, '0');

export function mountLesson(root, api) {
  // The exercise has its own transport and draft. A, B and C share the parts
  // written earlier. D is an independent coda, even for instruments used in A.
  const draft = structuredClone(original);
  let page = 0;
  let listening = '';
  let disposed = false;
  function setLane(part, track, lane) {
    for (let i = part; i <= (part === 3 ? 3 : 2); i++) draft.patterns[i].lanes[track] = lane;
  }
  parts.forEach(({ tracks }, i) => {
    for (const t of tracks)
      setLane(i, t, !i && !t ? original.patterns[0].lanes[0].slice() : Array(16).fill(null));
  });
  const $ = (sel) => root.querySelector(sel);
  const all = (sel) => root.querySelectorAll(sel);
  const button = (name) => $(`[data-ls="${name}"]`);
  const modes = { listen: '听练习', demo: '听示范', song: '听整曲' };
  const player = new Transport({
    getState: () => ({
      project: listening === 'demo' ? original : draft,
      patternIndex: page,
      mode: listening === 'song' ? 'song' : 'pattern',
      endBar: listening === 'song' ? draft.chain.length : undefined,
    }),
    onStep(pos) {
      const song = listening === 'song';
      for (const cell of all('.ls-pad')) {
        cell.classList.toggle('ls-now', pos.patternIndex === page && +cell.dataset.step === pos.stepIndex);
      }
      all('.ls-bars span').forEach((el, i) =>
        el.classList.toggle('ls-now', song ? i === pos.chainIndex : draft.chain[i] === page),
      );
    },
    onStop() {
      if (disposed) return;
      listening = '';
      for (const el of all('.ls-now')) el.classList.remove('ls-now');
      showPlayback();
    },
    onError(error) {
      if (!disposed) api.toast(error.message);
    },
  });

  root.innerHTML = `<div class="lesson">
    <div class="ls-intro">
      <div class="ls-cover" aria-hidden="true">${artwork(9)}</div>
      <div><small>96 BPM　/　C 小调　/　20 秒</small><h3></h3><p></p></div>
    </div>
    <div class="ls-tabs" role="group" aria-label="练习章节">${parts
      .map(
        (p, i) => `
      <button class="ls-step" data-part="${i}"><strong>${letters[i]}</strong> ${p.label}</button>`,
      )
      .join('')}</div>
    <div class="ls-tools">
      <span class="ls-hint" role="status"></span>
      <button class="btn ghost" data-ls="fill">${icon('CheckCheck', 16)} 填入示范</button>
    </div>
    <div class="ls-score"></div>
    <div class="ls-play">
      <button class="btn" data-ls="listen"></button><button class="btn" data-ls="demo"></button>
      <span class="flex-gap"></span><button class="btn" data-ls="song"></button>
      <div class="ls-bars" role="group" aria-label="编曲顺序">${draft.chain.map((i) => `<span>${letters[i]}</span>`).join('')}</div>
    </div>
    <div class="ls-bottom">
      <p>练习独立进行。关闭后不会保留，带入工作台可继续编辑。</p>
      <button class="btn" data-ls="apply">带入工作台</button>
      <button class="btn primary" data-ls="next">下一节 ${icon('ArrowRight', 15)}</button>
    </div>
  </div>`;

  function showPlayback() {
    for (const [mode, title] of Object.entries(modes)) {
      const el = button(mode);
      const active = listening === mode;
      el.setAttribute('aria-pressed', String(active));
      el.innerHTML =
        icon(active ? 'Square' : mode === 'demo' ? 'Headphones' : 'Play', 14) +
        (active ? ' 停止' : ' ' + title);
    }
  }
  for (const mode of Object.keys(modes)) {
    button(mode).onclick = () => {
      const same = listening === mode;
      player.stop();
      if (same) return;
      if (api.playing) api.stop();
      listening = mode;
      showPlayback();
      void player.play();
    };
  }
  function update() {
    let missing = 0;
    let extras = 0;
    for (const cell of all('.ls-pad')) {
      const t = +cell.dataset.track;
      const s = +cell.dataset.step;
      const target = original.patterns[page].lanes[t][s];
      const hit = draft.patterns[page].lanes[t][s];
      cell.setAttribute('aria-pressed', String(Boolean(hit)));
      cell.classList.toggle('suggested', Boolean(target));
      cell.textContent = t >= 4 && (target || hit) ? noteName((target || hit).note) : number(s);
      cell.setAttribute(
        'aria-label',
        `${TRACKS[t].zh}第 ${number(s)} 步${target ? '，示范音' : ''}${t >= 4 ? '，' + noteName((target || hit)?.note ?? TRACKS[t].base) : ''}`,
      );
      if (target && !hit) missing++;
      if (!target && hit) extras++;
    }
    $('.ls-hint').textContent = missing
      ? `点亮虚线格补齐 ${missing} 个音，也可以自由改写。`
      : extras
        ? `加入了 ${extras} 个新音，听听你的版本。`
        : '这段和示范一致了，试试改掉一拍。';
    if (player.playing && listening !== 'demo') player.sync();
  }
  function showPart(index) {
    player.stop();
    page = index;
    const part = parts[index];
    $('.ls-intro h3').textContent = part.title;
    $('.ls-intro p').textContent = part.text;
    all('.ls-step').forEach((el, i) => el.setAttribute('aria-pressed', String(i === index)));
    $('.ls-score').innerHTML = part.tracks
      .map(
        (t) => `
      <div class="ls-row" style="--ink:${TRACKS[t].color}">
        <strong>${TRACKS[t].zh}</strong>
        ${Array.from(
          { length: 16 },
          (_, s) => `<button class="ls-pad" data-track="${t}" data-step="${s}"></button>`,
        ).join('')}
      </div>`,
      )
      .join('');
    for (const cell of all('.ls-pad')) {
      cell.onclick = () => {
        if (listening === 'demo') player.stop();
        const t = +cell.dataset.track;
        const s = +cell.dataset.step;
        const lane = draft.patterns[page].lanes[t];
        lane[s] = lane[s] ? null : (original.patterns[page].lanes[t][s] ?? createStep(t));
        if (!player.playing && lane[s]) {
          if (api.playing) api.stop();
          void player.preview(t, lane[s]);
        }
        update();
      };
    }
    button('next').hidden = index === 3;
    button('apply').classList.toggle('primary', index === 3);
    update();
  }
  button('fill').onclick = () => {
    for (const t of parts[page].tracks) setLane(page, t, original.patterns[page].lanes[t].slice());
    update();
  };
  all('.ls-step').forEach((el, i) => {
    el.onclick = () => showPart(i);
  });
  button('next').onclick = () => {
    if (page === 3) return;
    showPart(page + 1);
    all('.ls-step')[page].focus();
  };
  button('apply').onclick = () => {
    player.stop();
    api.confirm('将用这一版《末班车》替换当前草稿。可立即撤销，已另存的工程会保留。继续吗？', () => {
      api.closeModal();
      api.stop();
      api.setPattern(0);
      api.select(0, 0);
      const changed = api.edit((p) => Object.assign(p, draft));
      api.setMode('song');
      api.toast(changed ? '练习已带入，按空格听整曲。撤销可回到先前草稿。' : '工作台已经是这版《末班车》');
    });
  };
  showPart(0);
  return {
    destroy() {
      disposed = true;
      player.destroy();
    },
  };
}
