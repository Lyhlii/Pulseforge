import { build, transform } from 'esbuild';
import { readFile, mkdir, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { buildPlayer } from './player.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = async (file) => (await readFile(resolve(root, file), 'utf8')).replace(/\r\n/g, '\n');

async function font(name, path, weight) {
  const data = await readFile(resolve(root, 'node_modules', path));
  return `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${data.toString('base64')}) format("woff2");font-weight:${weight};font-display:swap;}`;
}

export async function bundle({ minify = true, css } = {}) {
  // Release builds supply an explicit list so local styles cannot enter the archive.
  css ??= (await readdir(resolve(root, 'src'))).filter((f) => f.endsWith('.css')).sort();
  const [js, styles, template, titleFont, monoFont, notices] = await Promise.all([
    build({
      absWorkingDir: root,
      entryPoints: ['src/main.js'],
      write: false,
      bundle: true,
      define: { __PF_PLAYER__: JSON.stringify(await buildPlayer()) },
      minify,
      format: 'iife',
      charset: 'utf8',
      target: 'es2022',
      legalComments: 'none',
    }),
    Promise.all(css.map((f) => read('src/' + f))),
    read('src/index.html'),
    font(
      'Space Grotesk',
      '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',
      '300 700',
    ),
    font('IBM Plex Mono', '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2', '500'),
    Promise.all(
      [
        'LICENSE',
        'node_modules/fflate/LICENSE',
        'node_modules/lucide/LICENSE',
        'node_modules/@fontsource-variable/space-grotesk/LICENSE',
        'node_modules/@fontsource/ibm-plex-mono/LICENSE',
      ].map(read),
    ),
  ]);
  const style = await transform(styles.join('\n'), { loader: 'css', minify, charset: 'utf8' });
  const code = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(code).digest('base64');
  return template
    .replace('__HASH__', hash)
    .replace('/*__STYLE__*/', () => titleFont + monoFont + style.code)
    .replace('/*__SCRIPT__*/', () => code)
    .replace('__NOTICES__', () => notices.join('\n\n').replace(/-->/g, '-- >'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const html = await bundle();
  await mkdir(resolve(root, 'dist'), { recursive: true });
  await writeFile(resolve(root, 'dist/Pulseforge.html'), html);
  console.log(`dist/Pulseforge.html   ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB   offline`);
}
