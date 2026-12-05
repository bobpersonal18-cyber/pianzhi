// AI 设置存在用户数据目录的 ai.json 里。API Key 只给主进程用，不会发给页面。
//
// Key 的保存方式：
//   Windows：用 safeStorage（系统 DPAPI）加密，绑定当前 Windows 账户。
//   macOS：现在是本机临时签名，safeStorage 依赖钥匙串，而钥匙串按签名认 App，
//          每次自动更新签名都会变，用户每次都会被弹窗要密码。所以先以只有本人可读（0600）的文件保存，
//          等换成 Apple 开发者签名后再改用 safeStorage。

import { app, safeStorage } from 'electron';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PROVIDERS } from './ai.js';

const FILE = () => path.join(app.getPath('userData'), 'ai.json');
const USE_SAFE = () => process.platform === 'win32' && safeStorage.isEncryptionAvailable();

let cache = null;

async function read() {
  if (cache) return cache;
  try {
    cache = JSON.parse(await readFile(FILE(), 'utf8'));
  } catch {
    cache = {};
  }
  cache.provider = PROVIDERS[cache.provider] ? cache.provider : 'deepseek';
  cache.models ||= {};
  cache.keys ||= {};
  cache.baseURL ||= '';
  return cache;
}

let queue = Promise.resolve();
function write(data) {
  // 排队写，连点两次保存不会互相覆盖
  queue = queue.then(async () => {
    await writeFile(FILE(), JSON.stringify(data, null, 2), { mode: 0o600 });
    await chmod(FILE(), 0o600).catch(() => {});
  });
  return queue;
}

function seal(key) {
  if (!key) return '';
  return USE_SAFE() ? `safe:${safeStorage.encryptString(key).toString('base64')}` : `plain:${key}`;
}

function unseal(stored) {
  if (!stored) return '';
  if (stored.startsWith('safe:')) {
    try { return safeStorage.decryptString(Buffer.from(stored.slice(5), 'base64')); } catch { return ''; }
  }
  return stored.startsWith('plain:') ? stored.slice(6) : '';
}

// 给页面看的版本：不含 Key，只告诉它哪些服务已经填过。
export async function publicSettings() {
  const s = await read();
  return {
    provider: s.provider,
    baseURL: s.baseURL,
    models: s.models,
    hasKey: Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, !!unseal(s.keys[id])])),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { name: p.name, model: p.model, baseURL: p.baseURL || '', hint: p.hint || '', keyURL: p.keyURL || '' }])),
  };
}

// patch: { provider, model, baseURL, key }。key 为 undefined 表示不改，空字符串表示删掉。
export async function saveSettings(patch) {
  const s = await read();
  const provider = PROVIDERS[patch.provider] ? patch.provider : s.provider;
  s.provider = provider;
  if (typeof patch.model === 'string') s.models[provider] = patch.model.trim();
  if (typeof patch.baseURL === 'string' && provider === 'custom') s.baseURL = patch.baseURL.trim();
  if (typeof patch.key === 'string') {
    if (patch.key.trim()) s.keys[provider] = seal(patch.key.trim());
    else delete s.keys[provider];
  }
  await write(s);
  return publicSettings();
}

// 主进程调用模型时用的完整配置。draft 是设置面板里还没保存的值（测试、获取模型时用）。
export async function resolveConf(draft = {}) {
  const s = await read();
  const provider = PROVIDERS[draft.provider] ? draft.provider : s.provider;
  return {
    provider,
    model: draft.model?.trim() || s.models[provider] || PROVIDERS[provider].model,
    baseURL: provider === 'custom' ? draft.baseURL?.trim() || s.baseURL : '',
    key: draft.key?.trim() || unseal(s.keys[provider]),
  };
}
