// 用无头 Chrome 把 spec 渲染成 PNG 或 PDF。
// 渲染页和字体直接从磁盘喂给 Chrome（请求拦截），不绕本地 HTTP，
// 所以既能被 server.js 调用，也能在命令行里单独跑。

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { pdfPage } from '../core/templates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://pianzhi.local';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
};

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

export function chromePath() {
  const found = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('找不到 Chrome，请设置 CHROME_PATH');
  return found;
}

let browserPromise;
function browser() {
  if (!browserPromise) {
    browserPromise = puppeteer.launch({ executablePath: chromePath(), headless: true, pipe: true, args: ['--font-render-hinting=none'] });
  }
  return browserPromise;
}

// 每张卡片一张 PNG。
export function render(spec) {
  return withCards(spec, async (page, cards) => {
    const images = [];
    for (const card of cards) images.push(Buffer.from(await card.screenshot({ type: 'png' })));
    return images;
  });
}

// 一份矢量 PDF，每张卡片一页。页面尺寸见 templates.js 的 pdfPage，和桌面端一致。
export function renderPdf(spec) {
  return withCards(spec, async (page, cards) => {
    const boxes = await Promise.all(cards.map((c) => c.boundingBox()));
    const size = pdfPage(boxes[0].width, Math.max(...boxes.map((b) => b.height)));
    await page.evaluate((t) => (document.title = t), spec.title || '片纸');
    const pdf = await page.pdf({
      width: `${size.width}in`,
      height: `${size.height}in`,
      scale: size.scale,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      printBackground: true,
      tagged: true,
    });
    return Buffer.from(pdf);
  });
}

async function withCards(spec, fn) {
  const page = await (await browser()).newPage();
  try {
    await page.setRequestInterception(true);
    page.on('request', (req) => serveCore(req));
    await page.setViewport({ width: 1242, height: 1660, deviceScaleFactor: spec.scale === 2 ? 2 : 1 });
    await page.goto(`${ORIGIN}/core/frame.html?export`, { waitUntil: 'networkidle0' });
    await page.evaluate(() => window.pianzhi.ready);
    await page.evaluate((s) => window.pianzhi.render(s), spec);
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => null))));
    return await fn(page, await page.$$('.card'));
  } finally {
    await page.close();
  }
}

export async function close() {
  if (browserPromise) await (await browserPromise).close();
  browserPromise = null;
}

async function serveCore(req) {
  const url = req.url();
  if (!url.startsWith(`${ORIGIN}/`)) return req.continue();
  const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(path.join(ROOT, 'core') + path.sep)) return req.respond({ status: 404, body: '' });
  try {
    const body = await readFile(file);
    req.respond({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body });
  } catch {
    req.respond({ status: 404, body: '' });
  }
}
