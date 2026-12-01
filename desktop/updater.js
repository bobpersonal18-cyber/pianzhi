// 自动更新。更新包放在 GitHub Releases（公开仓库，不需要 token）。
// Windows：electron-updater 标准流程（NSIS），读 latest.yml。
// macOS：应用只有 ad-hoc 签名，Squirrel.Mac 会拒绝安装，所以自己做：
//   读 latest-mac.yml → 下载 zip → 校验 SHA-512 → 解压并校验签名完整 → 退出后替换当前 .app → 重新打开。
// 两边对外是同一套状态：checking / downloading / ready / latest / error，由 onState 推给编辑器显示。

import { app, net, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, constants, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { load as parseYaml } from 'js-yaml';
import electronUpdater from 'electron-updater';

const REPO = 'bobpersonal18-cyber/pianzhi';
const LATEST = `https://github.com/${REPO}/releases/latest/download`;
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const FIRST_CHECK = 8e3;
const CHECK_EVERY = 6 * 3600e3;
const run = promisify(execFile);

export function createUpdater(onState) {
  let state = { status: 'idle', current: app.getVersion() };
  const set = (patch) => {
    state = { ...state, ...patch };
    onState(state);
  };
  const impl = process.platform === 'darwin' ? macUpdater(set) : winUpdater(set);
  let busy = false;

  // manual：用户从菜单点的「检查更新」，结果要明确告诉他；自动检查时「已是最新」和出错都不打扰。
  async function check(manual = false) {
    if (busy || state.status === 'ready') return state;
    if (!app.isPackaged) {
      if (manual) set({ status: 'error', message: '开发模式下不检查更新' });
      return state;
    }
    busy = true;
    set({ status: 'checking', manual });
    try {
      await impl.check();
    } catch (err) {
      console.error('[update]', err);
      set({ status: 'error', manual, message: friendly(err) });
    } finally {
      busy = false;
    }
    return state;
  }

  function start() {
    setTimeout(() => check(false), FIRST_CHECK);
    setInterval(() => check(false), CHECK_EVERY);
  }

  return { check, start, install: () => impl.install(true), installOnQuit: () => impl.install(false), get state() { return state; } };
}

function friendly(err) {
  const msg = String(err?.message || err);
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|ETIMEDOUT|ERR_CONNECTION/i.test(msg)) return '连不上 GitHub，稍后再试';
  if (/status.*range of 200 to 599|ERR_PROXY|ERR_TUNNEL/i.test(msg)) return '网络不稳定（可能是代理），稍后再试';
  return msg.length > 120 ? `${msg.slice(0, 120)}…` : msg;
}

// ---------- Windows ----------

function winUpdater(set) {
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // 下好了但没点「重启更新」，下次退出时也会装上
  autoUpdater.on('update-available', (info) => set({ status: 'downloading', version: info.version, progress: 0 }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', progress: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version }));
  autoUpdater.on('update-not-available', () => set({ status: 'latest' }));

  return {
    async check() {
      await autoUpdater.checkForUpdates();
    },
    install(relaunch) {
      if (relaunch) autoUpdater.quitAndInstall(true, true);
    },
  };
}

// ---------- macOS ----------

function macUpdater(set) {
  let pending = null; // { version, newApp }
  let installing = false;

  async function check() {
    const res = await net.fetch(`${LATEST}/latest-mac.yml`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`检查更新失败（HTTP ${res.status}）`);
    const info = parseYaml(await res.text());
    if (!newer(info.version, app.getVersion())) return set({ status: 'latest' });

    const target = currentBundle();
    if (!target) throw new Error('请先把片纸拖进「应用程序」文件夹再更新');
    try {
      await access(path.dirname(target), constants.W_OK);
    } catch {
      throw new Error(`没有权限替换 ${path.dirname(target)} 里的应用，请到 GitHub 下载新版本`);
    }

    const file = info.files.find((f) => f.url.endsWith('.zip') && f.url.includes(process.arch)) || info.files.find((f) => f.url.endsWith('.zip'));
    if (!file) throw new Error('这个版本没有 macOS 更新包');

    const dir = path.join(app.getPath('temp'), 'pianzhi-update', info.version);
    // .app 包里有符号链接和只读文件，fs.rm 偶尔删不干净（ENOTEMPTY），交给系统的 rm。
    await run('/bin/rm', ['-rf', dir]);
    await mkdir(dir, { recursive: true });
    const zip = path.join(dir, 'update.zip');

    set({ status: 'downloading', version: info.version, progress: 0 });
    await download(`${LATEST}/${encodeURIComponent(file.url)}`, zip, file, (progress) => set({ progress }));

    await run('/usr/bin/ditto', ['-x', '-k', zip, dir]);
    const name = (await readdir(dir)).find((f) => f.endsWith('.app'));
    if (!name) throw new Error('更新包里没有应用');
    const newApp = path.join(dir, name);
    // 签名是 ad-hoc 的，但能确认包里的文件一个都没被改过、没缺。
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', newApp]);

    pending = { version: info.version, newApp, target };
    set({ status: 'ready', version: info.version });
  }

  // relaunch=true：用户点了「重启更新」；false：没点，退出时顺手装上，不再打开。
  function install(relaunch) {
    if (!pending || installing) return false;
    installing = true;
    const { newApp, target } = pending;
    const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
    const old = `${target}.old`;
    const script = [
      '#!/bin/sh',
      `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done`,
      `rm -rf ${q(old)}`,
      `if mv ${q(target)} ${q(old)}; then`,
      `  if mv ${q(newApp)} ${q(target)}; then rm -rf ${q(old)}; else mv ${q(old)} ${q(target)}; fi`,
      'fi',
      `xattr -dr com.apple.quarantine ${q(target)} 2>/dev/null`,
      relaunch ? `open ${q(target)}` : '',
    ].join('\n');
    const file = path.join(path.dirname(newApp), 'install.sh');
    writeFile(file, script, { mode: 0o755 }).then(() => {
      spawn('/bin/sh', [file], { detached: true, stdio: 'ignore' }).unref();
      if (relaunch) app.quit();
    });
    return true;
  }

  return { check, install };
}

// 当前运行的 .app。从 DMG 里直接打开（/Volumes）或者所在目录不可写时，没法原地替换。
function currentBundle() {
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  if (!bundle.endsWith('.app') || bundle.startsWith('/Volumes/')) return null;
  return bundle;
}

async function download(url, dest, file, onProgress) {
  const res = await net.fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`下载更新失败（HTTP ${res.status}）`);
  const total = file.size || Number(res.headers.get('content-length')) || 0;
  const hash = createHash('sha512');
  const out = createWriteStream(dest);
  let got = 0;
  let last = -1;
  for await (const chunk of res.body) {
    hash.update(chunk);
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    got += chunk.length;
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct !== last) onProgress((last = pct));
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  if (file.sha512 && hash.digest('base64') !== file.sha512) throw new Error('更新包校验失败，已丢弃');
}

function newer(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

export function openReleasesPage() {
  shell.openExternal(RELEASES_PAGE);
}
