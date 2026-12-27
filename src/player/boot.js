import { artwork } from '../artwork.js';
import { icon } from '../icons.js';
import { TRACKS, isAudible, validateProject } from '../model.js';
import { eventsForStep, patternSeconds, stepTime } from '../events.js';
import { Transport } from '../transport.js';

const $ = (id) => document.getElementById(id);
const packet = JSON.parse($('packet').textContent);
const album = Array.isArray(packet.songs);
const songs = (album ? packet.songs : [packet]).map((song) => ({
  ...song,
  project: validateProject(song.project),
}));
const mode = album ? 'song' : packet.mode;
const patternIndex = album ? 0 : packet.patternIndex;
let original, project, bars, endBar, volumeOverride;
let currentBar = 0,
  selected = 0,
  scrubbing = false,
  loop = !album;

function clock(seconds) {
  const t = Math.floor(seconds);
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}
function cleanName(title) {
  return title.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/g, '_');
}
$('brand').innerHTML = icon('AudioLines', 22) + ' Pulseforge';
$('remix').insertAdjacentHTML('afterbegin', icon('Download', 14));
$('rewind').innerHTML = icon('RotateCcw', 20);
$('loop').innerHTML = icon('Repeat2', 22);
$('loop').setAttribute('aria-pressed', loop);
$('volume').innerHTML = icon('Volume2', 17);

const trackButtons = TRACKS.map((meta, i) => {
  const b = document.createElement('button');
  b.textContent = meta.name;
  b.title = meta.zh;
  b.style.setProperty('--ink', meta.color);
  b.onclick = () => {
    const active = project.tracks.map((_, j) => isAudible(project, j));
    active[i] = !active[i];
    project.tracks.forEach((t, j) => {
      t.solo = false;
      t.mute = !active[j];
    });
    transport.sync();
    render();
  };
  $('tracks').append(b);
  return b;
});
function render() {
  $('play').innerHTML = icon(transport.playing ? 'Pause' : 'Play', 22);
  $('play').setAttribute('aria-label', transport.playing ? '暂停' : '播放');
  $('master').value = Math.round(project.master * 100);
  trackButtons.forEach((b, i) => b.setAttribute('aria-pressed', isAudible(project, i)));
}
function displayTime(step) {
  const seconds = stepTime(step, project.bpm, project.swing);
  const bar = Math.floor(step / 16) + 1;
  $('bar').textContent = `${bar} / ${bars}`;
  $('time').textContent = clock(seconds);
  $('seek').setAttribute('aria-valuetext', `第 ${bar} 小节 · ${clock(seconds)}`);
}
function display(pos) {
  currentBar = pos?.barIndex ?? 0;
  if (!scrubbing) {
    const step = (currentBar % bars) * 16 + (pos?.stepIndex ?? 0);
    $('seek').value = step;
    displayTime(step);
  }
  const hits = pos ? eventsForStep(project, pos.patternIndex, pos.stepIndex, pos.barIndex) : [];
  trackButtons.forEach((b, i) =>
    b.classList.toggle(
      'hit',
      hits.some((e) => e.track === i),
    ),
  );
}
const transport = new Transport({
  getState: () => ({ project, patternIndex, mode, endBar }),
  onStep: display,
  onStop() {
    scrubbing = false;
    display(null);
    if (!loop) endBar = bars;
    render();
  },
  onEnd() {
    if (album && selected + 1 < songs.length) selectSong(selected + 1, true);
  },
  onError(error) {
    $('error').textContent = error.message;
    render();
  },
});

function selectSong(i, start) {
  if (project) transport.stop();
  selected = i;
  const song = songs[i];
  original = song.project;
  // Each listen starts from the original mix. A user-set volume persists
  // across songs so the next track never cancels a quiet volume setting.
  project = structuredClone(original);
  if (volumeOverride != null) project.master = volumeOverride;
  bars = mode === 'song' ? original.chain.length : 1;
  endBar = loop ? Infinity : bars;
  $('error').textContent = '';
  $('seek').max = bars * 16 - 1;
  document.querySelector('h1').textContent = original.title;
  document.title = original.title + ' · Pulseforge';
  $('cover').innerHTML = artwork(song.cover);
  $('subtitle').textContent =
    `${original.bpm} BPM  ·  ${mode === 'song' ? '完整编曲' : '片段 ' + 'ABCDEFGH'[patternIndex]}  ·  ${bars} 小节`;
  $('duration').textContent = clock(Math.round(bars * patternSeconds(original)));
  if (album) {
    const list = $('playlist');
    [...list.children].forEach((el, j) => el.setAttribute('aria-current', i === j));
    if (list.scrollHeight > list.clientHeight) {
      const current = list.children[i].getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (current.bottom > bounds.bottom) list.scrollTop += current.bottom - bounds.bottom;
      if (current.top < bounds.top) list.scrollTop += current.top - bounds.top;
    }
  }
  display(null);
  if (start) transport.play();
  render();
}

if (album) {
  document.querySelector('main').classList.add('album');
  $('collection').hidden = $('prev').hidden = $('next').hidden = false;
  $('prev').innerHTML = icon('ChevronLeft', 23);
  $('next').innerHTML = icon('ChevronRight', 23);
  $('prev').onclick = () => selectSong((selected + songs.length - 1) % songs.length, true);
  $('next').onclick = () => selectSong((selected + 1) % songs.length, true);
  $('loop').title = '单曲循环';
  $('loop').setAttribute('aria-label', '单曲循环');
  $('album').textContent = packet.title;
  let total = 0;
  songs.forEach(({ project: p, cover }, i) => {
    const length = patternSeconds(p) * p.chain.length;
    total += length;
    const b = document.createElement('button');
    b.innerHTML = `<small>${String(i + 1).padStart(2, '0')}</small><span aria-hidden="true">${artwork(cover)}</span><b dir="auto"></b><small>${clock(Math.round(length))}</small>`;
    b.querySelector('b').textContent = b.title = p.title;
    b.onclick = () => selectSong(i, true);
    $('playlist').append(b);
  });
  $('summary').textContent = `OFFLINE ALBUM   /   ${songs.length} 曲   ·   ${clock(Math.round(total))}`;
}
$('play').onclick = async () => {
  $('error').textContent = '';
  if (transport.playing) transport.pause();
  else await transport.play();
  render();
};
$('rewind').onclick = () => {
  if (!loop) endBar = bars;
  transport.seek(0);
};
$('seek').oninput = (e) => {
  scrubbing = true;
  displayTime(+e.target.value);
};
$('seek').onchange = (e) => {
  scrubbing = false;
  if (!loop) endBar = bars;
  transport.seek(+e.target.value);
};
$('seek').onpointercancel = () => {
  scrubbing = false;
};
$('loop').onclick = () => {
  loop = !loop;
  endBar = loop ? Infinity : (1 + Math.floor(currentBar / bars)) * bars;
  $('loop').setAttribute('aria-pressed', loop);
  transport.sync();
};
$('reset').onclick = () => {
  volumeOverride = undefined;
  project = structuredClone(original);
  transport.sync();
  render();
};
$('master').oninput = (e) => {
  volumeOverride = project.master = +e.target.value / 100;
  transport.sync();
};
$('remix').onclick = () => {
  const blob = new Blob([JSON.stringify(original, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.download = 'Pulseforge - ' + cleanName(original.title) + '.json';
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.target.closest('button,input') && !e.repeat) {
    e.preventDefault();
    $('play').click();
  }
});
window.addEventListener('pagehide', () => transport.stop());
selectSong(0, false);
