import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { listener } from './build.mjs';
const [dir = '../sales-sample', sleeve = '../sleeves/01.jpg', output = 'Tidal-Session.html'] = process.argv.slice(2);
const uri = (mime,bytes) => 'data:' + mime + ';base64,' + bytes.toString('base64');
const files = { drums: '鼓组', bass: '贝斯', harmony: '和声', lead: '主旋律' };
const tracks = [];
for (const [part,name] of Object.entries(files)) {
  const filename = part + '.mp3';
  const bytes = await readFile(join(dir, filename));
  const { duration, mime } = SessionFiles.audio(bytes, filename);
  tracks.push({ name, duration, src: uri(mime, bytes), size: bytes.length, mute: false, solo: false, volume: 1 });
}
const image = await readFile(sleeve);
const cover = uri(SessionFiles.image(image), image);
const html = SessionFiles.embed(await listener(), { title: '潮汐来信', artist: 'Pulseforge', mode: 'stems', cover, tracks });
await writeFile(output, html, { flag: 'wx' });
console.log({ output, bytes: Buffer.byteLength(html), seconds: tracks.map(t => t.duration) });
