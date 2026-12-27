import { build, transform } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = async (path) =>
  (await readFile(new URL('../' + path, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

export async function buildPlayer() {
  const [template, css, js, license, icons] = await Promise.all([
    read('src/player/view.html'),
    read('src/player/player.css').then((source) => transform(source, { loader: 'css', minify: true })),
    build({
      absWorkingDir: root,
      entryPoints: ['src/player/boot.js'],
      bundle: true,
      format: 'iife',
      target: 'es2022',
      charset: 'utf8',
      write: false,
      minify: true,
      legalComments: 'none',
    }),
    read('LICENSE'),
    read('node_modules/lucide/LICENSE'),
  ]);
  const code = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(code).digest('base64');
  return template
    .replace('__HASH__', hash)
    .replace('/*__STYLE__*/', () => css.code)
    .replace('/*__SCRIPT__*/', () => code)
    .replace('__NOTICES__', () => license + '\n' + icons);
}
