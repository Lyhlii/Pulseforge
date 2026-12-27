import { icon } from './icons.js';
import { Transport } from './transport.js';

// Drafts use the current mix, but stay out of history and autosave until Apply.
export function patternPreview(api, index, button, showStep) {
  let project;
  let disposed = false;
  function display(playing) {
    button.innerHTML = playing ? `${icon('Square', 15)} 停止` : `${icon('Headphones', 16)} 试听`;
    button.setAttribute('aria-pressed', String(playing));
    if (!playing) showStep(null);
  }
  const player = new Transport({
    getState: () => ({ project, patternIndex: index, mode: 'pattern' }),
    onStep: ({ stepIndex }) => showStep(stepIndex),
    onStop: () => display(false),
    onError(error) {
      if (disposed) return;
      display(false);
      api.toast(error.message || '无法启动试听');
    },
  });
  display(false);
  button.onclick = () => {
    if (player.playing) return player.stop();
    if (api.playing) api.stop();
    display(true);
    void player.play();
  };
  return {
    update(pattern) {
      button.disabled = !pattern;
      if (!pattern) {
        if (player.playing) player.stop();
        return;
      }
      const source = api.project;
      project = { ...source, patterns: source.patterns.slice() };
      project.patterns[index] = pattern;
      if (player.playing) player.sync();
    },
    destroy() {
      disposed = true;
      player.destroy();
    },
  };
}
