import { createServer } from 'node:http';
import { bundle } from './build.mjs';

const port = Number(process.env.PORT ?? 4173);
const host = '127.0.0.1';
createServer(async (req, res) => {
  if (req.url !== '/' || req.method !== 'GET') return res.writeHead(404).end();
  try {
    const html = await bundle({ minify: false });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
  } catch (error) {
    console.error(error);
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(error.message);
  }
}).listen(port, host, () => console.log(`Pulseforge · http://${host}:${port} · Refresh to rebuild`));
