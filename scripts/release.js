// 发布新版本：改版本号 → 提交 → 打包 macOS 和 Windows → 打 tag、推送 → 在 GitHub 上发布 Release。
// Release 里除了安装包，还有自动更新要读的 latest.yml / latest-mac.yml、mac 的 zip 和 blockmap，缺一个已安装的应用就收不到更新。
//
// 用法：
//   npm run release -- patch                 版本号 +0.0.1 后发布（也可以 minor、major 或直接写 1.2.3）
//   npm run release -- patch --notes 说明.md  用指定文件做更新说明；不给就用上个版本以来的提交标题
//   npm run release                          发布 package.json 里的当前版本（这个版本还没发过时用）
//
// 需要 gh 已登录（gh auth status）。网络要走代理时先设好 HTTPS_PROXY，并加 NODE_USE_ENV_PROXY=1。

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notesFile = notesIdx >= 0 ? args[notesIdx + 1] : null;
const bump = args.filter((a, i) => !a.startsWith('--') && !(notesIdx >= 0 && i === notesIdx + 1))[0];

const GH = [process.env.GH, path.join(os.homedir(), '.local/bin/gh'), 'gh'].find((p) => p && (p === 'gh' || existsSync(p)));
const sh = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { cwd: ROOT, stdio: 'inherit', ...opts });
const out = (cmd, argv) => execFileSync(cmd, argv, { cwd: ROOT, encoding: 'utf8' }).trim();
const step = (msg) => console.log(`\n▸ ${msg}`);

if (out('git', ['status', '--porcelain'])) {
  console.error('工作区还有没提交的改动，先提交再发布。');
  process.exit(1);
}
out(GH, ['auth', 'status']);
sh('git', ['fetch', '--tags', '--quiet', 'origin']);

if (bump) {
  step(`版本号：${bump}`);
  sh('npm', ['version', bump, '--no-git-tag-version'], { stdio: 'ignore' });
}
const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const tag = `v${version}`;
if (out('git', ['tag', '--list', tag])) {
  console.error(`${tag} 已经发布过了。要发新版本请带上 patch / minor / 版本号。`);
  process.exit(1);
}
if (bump) sh('git', ['commit', '-am', `${tag}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`]);

step('打包 macOS（arm64）和 Windows（x64）');
rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true });
sh('npx', ['electron-builder', '--mac', '--arm64', '--publish', 'never']);
sh('npx', ['electron-builder', '--win', '--x64', '--publish', 'never']);

const assets = [
  `Pianzhi-${version}-arm64.dmg`,
  `Pianzhi-${version}-arm64.dmg.blockmap`,
  `Pianzhi-${version}-arm64.zip`,
  `Pianzhi-${version}-arm64.zip.blockmap`,
  'latest-mac.yml',
  `Pianzhi-Setup-${version}-x64.exe`,
  `Pianzhi-Setup-${version}-x64.exe.blockmap`,
  'latest.yml',
].map((f) => path.join('dist', f));
const missing = assets.filter((f) => !existsSync(path.join(ROOT, f)));
if (missing.length) {
  console.error(`打包结果缺文件：\n${missing.join('\n')}`);
  process.exit(1);
}

step(`打 tag ${tag} 并推送`);
const prev = out('git', ['tag', '--list', 'v*', '--sort=-v:refname']).split('\n').filter(Boolean)[0];
sh('git', ['tag', tag]);
sh('git', ['push', 'origin', 'HEAD']);
sh('git', ['push', 'origin', tag]);

step('发布 GitHub Release');
let notes = notesFile ? readFileSync(path.resolve(notesFile), 'utf8') : '';
if (!notes) {
  const log = out('git', ['log', '--pretty=- %s', prev ? `${prev}..HEAD` : 'HEAD']).split('\n').filter((l) => l && l !== `- ${tag}`);
  notes = `## 更新内容\n\n${log.join('\n') || '- 细节改进'}\n`;
}
notes += `
## 下载

- **Windows**（64 位）：\`Pianzhi-Setup-${version}-x64.exe\`
- **macOS**（Apple 芯片）：\`Pianzhi-${version}-arm64.dmg\`

已经装了 0.6 以后版本的，会在后台自动更新，不用手动下载。
`;
const notesPath = path.join(os.tmpdir(), `pianzhi-${tag}-notes.md`);
writeFileSync(notesPath, notes);
sh(GH, ['release', 'create', tag, ...assets, '--title', `片纸 ${version}`, '--notes-file', notesPath]);
console.log(`\n✓ 已发布 https://github.com/bobpersonal18-cyber/pianzhi/releases/tag/${tag}`);
