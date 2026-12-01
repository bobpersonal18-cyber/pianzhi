// 本地服务：托管编辑器和渲染内核，并提供 /api/render 导出 PNG / PDF。
// 小程序以后调用的就是这同一个接口。

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, renderPdf } from './render.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 5173;
const PUBLIC = ['web', 'core'];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 8 * 1024 * 1024) throw new Error('请求太大');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!rel) rel = 'web/index.html';
  const file = path.resolve(ROOT, rel);
  const ok = PUBLIC.some((dir) => file.startsWith(path.join(ROOT, dir) + path.sep));
  if (!ok) return send(res, 404, 'Not found');
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    send(res, 404, 'Not found');
  }
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

http
  .createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && req.url === '/api/render') {
        const spec = await readBody(req);
        if (spec.format === 'pdf') {
          const pdf = await renderPdf(spec);
          return send(res, 200, JSON.stringify({ pdf: `data:application/pdf;base64,${pdf.toString('base64')}` }), 'application/json');
        }
        const pngs = await render(spec);
        const images = pngs.map((b) => `data:image/png;base64,${b.toString('base64')}`);
        return send(res, 200, JSON.stringify({ images }), 'application/json');
      }
      if (req.method === 'GET') return serveStatic(req, res);
      send(res, 405, 'Method not allowed');
    } catch (err) {
      console.error(err);
      send(res, 500, JSON.stringify({ error: String(err.message || err) }), 'application/json');
    }
  })
  .listen(PORT, () => console.log(`片纸已启动：http://localhost:${PORT}`));
