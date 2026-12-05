// 片纸桌面端主进程（macOS / Windows）。
// 编辑器（web/）和渲染内核（core/）原样打包，通过 app:// 协议从安装包里读出来。
// 出图在本机完成：一个不显示的离屏窗口加载 core/frame.html，PNG 用 CDP 截图，PDF 用打印。
// 和服务端无头 Chrome 是同一套做法。

import { app, BrowserWindow, ClipboardItem, Menu, clipboard, dialog, globalShortcut, ipcMain, nativeTheme, net, protocol, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pdfPage } from '../core/templates.js';
import { createUpdater, openReleasesPage } from './updater.js';
import { createAI, PROVIDERS } from './ai.js';
import { publicSettings, resolveConf, saveSettings } from './ai-store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'app://pianzhi';
const SERVED = ['web', 'core'].map((d) => path.join(ROOT, d) + path.sep);
const SHORTCUT = 'CommandOrControl+Alt+K';
const IS_MAC = process.platform === 'darwin';
const SELFTEST = process.env.PIANZHI_SELFTEST; // spec.json:输出目录，跑完即退出，用来在命令行验证出图

// 和 web/app.css 的 --bg / --text 一致：Windows 右上角的窗口按钮画在工具栏上，颜色要跟着明暗主题走。
const CHROME_COLORS = {
  light: { bg: '#f4f3ef', fg: '#1c1b19' },
  dark: { bg: '#161615', fg: '#ecebe6' },
};
const TOOLBAR_H = 52;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit();

let win = null;
let lastDir = app.getPath('downloads');
let updater = null;

app.whenReady().then(async () => {
  protocol.handle('app', serve);
  if (SELFTEST) return selftest();

  ipcMain.handle('pianzhi:export', (_e, spec, name, page) => exportPng(spec, name, page));
  ipcMain.handle('pianzhi:export-pdf', (_e, spec, name) => exportPdf(spec, name));
  ipcMain.handle('pianzhi:copy', (_e, spec, page) => copyPng(spec, page));

  registerAI();
  Menu.setApplicationMenu(buildMenu());
  if (!app.isPackaged && IS_MAC) app.dock.setIcon(path.join(ROOT, 'build', 'icon.png'));
  createWindow();

  // 在任何地方复制一段文字，按快捷键就把它放进编辑器。
  globalShortcut.register(SHORTCUT, pasteClipboard);
  nativeTheme.on('updated', paintWindowChrome);

  updater = createUpdater(onUpdateState);
  ipcMain.handle('pianzhi:update-install', () => updater.install());
  ipcMain.handle('pianzhi:update-state', () => updater.state);
  ipcMain.handle('pianzhi:update-check', () => updater.check(true));
  updater.start();
});

app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  updater?.installOnQuit(); // 新版本已下好但没点「重启更新」：退出时顺手装上
});
app.on('window-all-closed', () => {
  if (!IS_MAC) app.quit();
});

// ---------- AI 排版 ----------
// 请求走 net.fetch：用 Chromium 的网络栈，跟着系统代理走（很多人要开代理才连得上 Claude）。
// 每次排版有一个 id，流式的字通过 pianzhi:ai-chunk 发回页面，点「停止」时按 id 中断。

function registerAI() {
  // 开发时可以用 PIANZHI_AI_FETCH 指向一个模块，换掉真实请求（测界面用，不花额度）；打包后不认。
  const mock = !app.isPackaged && process.env.PIANZHI_AI_FETCH;
  const fetchImpl = mock ? (...args) => import(pathToFileURL(mock).href).then((m) => m.default(...args)) : (...args) => net.fetch(...args);
  const ai = createAI({ fetch: fetchImpl });
  const jobs = new Map();

  ipcMain.handle('pianzhi:ai-settings', () => publicSettings());
  ipcMain.handle('pianzhi:ai-save', (_e, patch) => saveSettings(patch || {}));
  // 出错时返回 { error, code } 而不是抛出：抛出的错误跨进程后会丢掉 code，还带一串前缀。
  const settle = (p) => p.then((result) => ({ result }), (err) => ({ error: err.message, code: err.code || 'error' }));
  ipcMain.handle('pianzhi:ai-test', async (_e, draft) => settle(resolveConf(draft).then(ai.test)));
  ipcMain.handle('pianzhi:ai-models', async (_e, draft) => settle(resolveConf(draft).then(ai.listModels)));
  ipcMain.handle('pianzhi:ai-stop', (_e, id) => jobs.get(id)?.abort());
  ipcMain.handle('pianzhi:ai-run', async (e, id, req) => {
    const ctrl = new AbortController();
    jobs.set(id, ctrl);
    const send = (msg) => !e.sender.isDestroyed() && e.sender.send('pianzhi:ai-chunk', { id, ...msg });
    try {
      return await settle(resolveConf().then((conf) => ai.run(conf, req, {
        signal: ctrl.signal,
        onText: (delta) => send({ delta }),
        onReset: () => send({ reset: true }),
      })));
    } finally {
      jobs.delete(id);
    }
  });
  // 只打开各家「获取 API Key」的官方页面
  ipcMain.handle('pianzhi:ai-open-key-page', (_e, provider) => {
    const url = PROVIDERS[provider]?.keyURL;
    if (url) shell.openExternal(url);
  });
}

function chromeColors() {
  return CHROME_COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
}

function createWindow() {
  const colors = chromeColors();
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: '片纸',
    show: false,
    backgroundColor: colors.bg,
    ...(IS_MAC
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: colors.bg, symbolColor: colors.fg, height: TOOLBAR_H } }),
    webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.cjs') },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => (win = null));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadURL(`${ORIGIN}/`);
}

function paintWindowChrome() {
  if (!win || IS_MAC) return;
  const colors = chromeColors();
  win.setBackgroundColor(colors.bg);
  win.setTitleBarOverlay({ color: colors.bg, symbolColor: colors.fg, height: TOOLBAR_H });
}

function showWindow() {
  if (!win) return app.isReady() && createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

async function pasteClipboard() {
  const text = (await clipboard.readText()).trim();
  showWindow();
  if (!text || !win) return;
  const send = () => win?.webContents.send('pianzhi:paste', text);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
}

// 只放出 web/ 和 core/ 两个目录，其余一律 404。
async function serve(req) {
  const { pathname } = new URL(req.url);
  const rel = decodeURIComponent(pathname === '/' ? '/web/index.html' : pathname);
  const file = path.join(ROOT, rel);
  if (!SERVED.some((dir) => file.startsWith(dir))) return new Response('', { status: 404 });
  return net.fetch(pathToFileURL(file).toString());
}

// ---------- 出图 ----------

let renderer = null;
let queue = Promise.resolve();

function rendererWindow() {
  if (!renderer) {
    renderer = (async () => {
      const w = new BrowserWindow({
        show: false,
        width: 1242,
        height: 1660,
        webPreferences: { offscreen: true, backgroundThrottling: false },
      });
      await w.loadURL(`${ORIGIN}/core/frame.html?export`);
      w.webContents.debugger.attach('1.3');
      return w;
    })().catch((err) => {
      renderer = null;
      throw err;
    });
  }
  return renderer;
}

// 一次只渲染一份，避免两个请求在同一个页面上互相覆盖。
function exclusive(fn) {
  const job = queue.then(fn);
  queue = job.catch(() => {});
  return job;
}

// 排好版，返回每张卡片在页面上的位置。
async function layout(w, spec) {
  await w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
    width: 1242,
    height: 1660,
    deviceScaleFactor: spec.scale === 2 ? 2 : 1,
    mobile: false,
  });
  return w.webContents.executeJavaScript(`(async () => {
    await window.pianzhi.ready;
    await window.pianzhi.render(${JSON.stringify(spec)});
    await Promise.all([...document.images].map((i) => i.decode().catch(() => null)));
    return [...document.querySelectorAll('.card')].map((c) => {
      const r = c.getBoundingClientRect();
      return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height };
    });
  })()`);
}

function renderPng(spec) {
  return exclusive(async () => {
    const w = await rendererWindow();
    const images = [];
    for (const clip of await layout(w, spec)) {
      const { data } = await w.webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'png',
        clip: { ...clip, scale: 1 },
        captureBeyondViewport: true,
        fromSurface: true,
      });
      images.push(Buffer.from(data, 'base64'));
    }
    return images;
  });
}

// 矢量 PDF：文字可选中、可搜索，字体嵌入。每张卡片一页，排版和 PNG 完全一样。
function renderPdf(spec) {
  return exclusive(async () => {
    const w = await rendererWindow();
    const rects = await layout(w, spec);
    const page = pdfPage(rects[0].width, Math.max(...rects.map((r) => r.height)));
    await w.webContents.executeJavaScript(`document.title = ${JSON.stringify(spec.title || '片纸')}`);
    return w.webContents.printToPDF({
      pageSize: { width: page.width, height: page.height },
      scale: page.scale,
      margins: { marginType: 'none' },
      printBackground: true,
      generateTaggedPDF: true,
    });
  });
}

async function saveAs(defaultName, filter) {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(lastDir, defaultName),
    filters: [filter],
  });
  if (canceled || !filePath) return null;
  lastDir = path.dirname(filePath);
  return filePath;
}

// page 为空时导出全部；给了页码就只导出那一张。
async function exportPng(spec, name, page) {
  let images = await renderPng(spec);
  if (page != null && images[page]) {
    if (images.length > 1) name = `${name}-${page + 1}`;
    images = [images[page]];
  }
  const filePath = await saveAs(`${name}.png`, { name: 'PNG 图片', extensions: ['png'] });
  if (!filePath) return null;
  const base = filePath.replace(/\.png$/i, '');
  const files = images.length > 1 ? images.map((_, i) => `${base}-${i + 1}.png`) : [`${base}.png`];
  await Promise.all(images.map((img, i) => writeFile(files[i], img)));
  return files.length;
}

async function exportPdf(spec, name) {
  const pdf = await renderPdf(spec);
  const filePath = await saveAs(`${name}.pdf`, { name: 'PDF 文档', extensions: ['pdf'] });
  if (!filePath) return null;
  await writeFile(filePath, pdf);
  return true;
}

async function copyPng(spec, page = 0) {
  const images = await renderPng(spec);
  const blob = new Blob([images[page] || images[0]], { type: 'image/png' });
  await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return images.length;
}

async function selftest() {
  const [specFile, outDir] = SELFTEST.split(/:(?!\\)/);
  try {
    const { readFile, mkdir } = await import('node:fs/promises');
    const spec = JSON.parse(await readFile(specFile, 'utf8'));
    const name = path.basename(specFile, '.json');
    await mkdir(outDir, { recursive: true });
    const images = await renderPng(spec);
    await Promise.all(images.map((img, i) => writeFile(path.join(outDir, `${name}-${i + 1}.png`), img)));
    await writeFile(path.join(outDir, `${name}.pdf`), await renderPdf(spec));
    console.log(`selftest: ${images.length} 张 + PDF → ${outDir}`);
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
}

// ---------- 更新 ----------

function onUpdateState(state) {
  console.log(`[update] ${state.status}${state.version ? ` ${state.version}` : ''}${state.progress != null && state.status === 'downloading' ? ` ${state.progress}%` : ''}${state.message ? ` ${state.message}` : ''}`);
  win?.webContents.send('pianzhi:update', state);
  if (!state.manual) return;
  // 从菜单手动检查时，「已是最新」和出错也要给个明确的答复。
  if (state.status === 'latest') {
    dialog.showMessageBox(win, { message: '已是最新版本', detail: `片纸 ${state.current}`, buttons: ['好'] });
  } else if (state.status === 'error') {
    dialog.showMessageBox(win, { type: 'warning', message: '检查更新失败', detail: state.message, buttons: ['好', '去 GitHub 下载'] })
      .then(({ response }) => response === 1 && openReleasesPage());
  }
}

function checkForUpdates() {
  updater?.check(true);
}

// ---------- 菜单 ----------
// Windows 上标题栏是隐藏的，菜单不显示，但快捷键照样生效。

function buildMenu() {
  const send = (channel) => () => win?.webContents.send(channel);
  const template = [
    ...(IS_MAC
      ? [{
          label: '片纸',
          submenu: [
            { role: 'about', label: '关于片纸' },
            { label: '检查更新…', click: checkForUpdates },
            { type: 'separator' },
            { role: 'hide', label: '隐藏片纸' },
            { role: 'hideOthers', label: '隐藏其他' },
            { role: 'unhide', label: '全部显示' },
            { type: 'separator' },
            { role: 'quit', label: '退出片纸' },
          ],
        }]
      : []),
    {
      label: '文件',
      submenu: [
        { label: '导出 PNG…', accelerator: 'CommandOrControl+E', click: send('pianzhi:menu-export') },
        { label: '导出 PDF…', accelerator: 'CommandOrControl+Shift+E', click: send('pianzhi:menu-export-pdf') },
        { label: '复制图片', accelerator: 'CommandOrControl+Shift+C', click: send('pianzhi:menu-copy') },
        { type: 'separator' },
        { label: '粘贴剪贴板为新卡片', accelerator: SHORTCUT, registerAccelerator: false, click: pasteClipboard },
        ...(IS_MAC ? [] : [{ type: 'separator' }, { role: 'quit', label: '退出' }]),
      ],
    },
    { role: 'editMenu', label: '编辑' },
    {
      label: '显示',
      submenu: [
        { role: 'reload', label: '重新载入' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: '开发者工具' }]),
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    { role: 'windowMenu', label: '窗口' },
    ...(IS_MAC ? [] : [{ label: '帮助', submenu: [{ label: '检查更新…', click: checkForUpdates }, { label: `版本 ${app.getVersion()}`, enabled: false }] }]),
  ];
  return Menu.buildFromTemplate(template);
}
