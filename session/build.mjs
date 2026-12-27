import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import './format.js';
const read = async name => (await readFile(new URL(name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const engine = await read('engine.js');
function compile(source, child = '') {
  const html = source.replace('@@SESSION_ENGINE@@', () => engine);
  // Blob previews inherit their creator's CSP. Authorize the exact player
  // scripts there too, without granting permission to run arbitrary inline JS.
  const hashes = [...(html + child).matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([,js]) =>
    "'sha256-" + createHash('sha256').update(js).digest('base64') + "'");
  const policy = "default-src 'none'; script-src " + [...new Set(hashes)].join(' ') +
    "; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; base-uri 'none'";
  if (!html.includes('@@CSP@@') || !hashes.length) throw Error('Invalid template');
  return html.replace('@@CSP@@', () => '<meta http-equiv="Content-Security-Policy" content="' + policy + '">');
}
export async function listener() {
  const html = compile(await read('listener.html'));
  if (html.split('@@SESSION_DATA@@').length !== 2) throw Error('Invalid listener data slot');
  return html;
}
export async function editor(playerTemplate = listener()) {
  const [template, style, files, js, player] = await Promise.all([
    read('editor.html'), read('editor.css'), read('format.js'), read('editor.js'), playerTemplate,
  ]);
  return compile(template
    .replace('@@STYLE@@', () => style)
    .replace('@@FORMAT@@', () => files)
    .replace('@@EDITOR@@', () => js)
    .replace('@@PLAYER@@', () => SessionFiles.json(player)), player);
}
if (resolve(process.argv[1]) === import.meta.filename) {
  await writeFile(new URL('Session.html', import.meta.url), await editor());
  console.log('Built Session.html');
}
