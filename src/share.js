import { coverIndex } from './presets.js';
import { validateProject } from './model.js';

// Embed data only. The standalone player, its code hash and the applicable
// licenses are prepared at build time, independent of the current document.
export function sharePlayer(raw, patternIndex, mode) {
  const project = validateProject(raw);
  if (
    !Number.isInteger(patternIndex) ||
    !project.patterns[patternIndex] ||
    !['pattern', 'song'].includes(mode)
  ) {
    throw new Error('请选择要分享的片段或编曲。');
  }
  const cover = coverIndex(project.title);
  const packet = JSON.stringify({ project, patternIndex, mode, cover })
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
  if (typeof __PF_PLAYER__ === 'undefined') throw new Error('播放器未打包，请使用完整版 Pulseforge');
  const html = __PF_PLAYER__.replace('@@PULSEFORGE_DATA@@', () => packet);
  return new Blob([html], { type: 'text/html;charset=utf-8' });
}
