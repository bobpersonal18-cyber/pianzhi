// 用无头 Chrome 把 build/icon.html 截成 1024×1024 的图标：
// build/icon.png 给 macOS（electron-builder 生成 .icns），build/icon-win.png 给 Windows（生成 .ico）。

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromePath } from '../server/render.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, pipe: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1024, height: 1024 });
  for (const [query, out] of [['', 'icon.png'], ['?win', 'icon-win.png']]) {
    await page.goto(pathToFileURL(path.join(ROOT, 'build', 'icon.html')).toString() + query, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(ROOT, 'build', out), omitBackground: true });
    console.log(`build/${out}`);
  }
} finally {
  await browser.close();
}
