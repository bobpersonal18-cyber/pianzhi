# 片纸

把日常写下的几百字，排成一张能直接发出去的卡片。排版规则沿用 [Kami](https://github.com/tw93/kami) 的 social-cards：一种底色配一个强调色，正文不缩字，放不下就拆页。

## 运行

```bash
npm install
npm run dev
```

打开 http://localhost:5173 。左边贴文字、选模板，右边实时预览，可以导出 PNG 或 PDF。

## 桌面端

```bash
npm run desktop   # 开发时直接打开桌面窗口
npm run dist      # macOS：dist/Pianzhi-<版本>-arm64.dmg
npm run dist:win  # Windows：dist/Pianzhi-Setup-<版本>-x64.exe（在 Mac 上也能打）
```

桌面端完全离线：编辑器和渲染内核都打包在应用里，出图用应用自带的 Chromium，结果和服务端一模一样。

- `⌘E` 导出 PNG，`⇧⌘E` 导出 PDF，`⇧⌘C` 复制图片（多页时复制第 1 张）。Windows 上把 `⌘` 换成 `Ctrl`
- `⌥⌘K`（Windows：`Ctrl+Alt+K`）全局快捷键：在任何地方复制一段文字，按一下，它就出现在编辑器里
- macOS 版只做了 ad-hoc 签名，没有经过苹果公证。自己打包的直接能打开；发给别人的话，对方第一次要右键 →「打开」
- Windows 版没有代码签名，第一次运行 SmartScreen 会拦一下，点「更多信息」→「仍要运行」
- 下载 Electron 走 GitHub，国内网络不通时可以加 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`
- 图标源文件是 `build/icon.html`，改完运行 `npm run icon`

### 自动更新

装好 0.6 以后的版本，应用会在启动 8 秒后、之后每 6 小时去 GitHub Releases 检查一次新版本，在后台下载。下好后工具栏出现「新版本 x.y.z · 重启更新」，点一下就完成；不点的话，下次退出时也会自动装上。手动检查：macOS 菜单「片纸 → 检查更新…」，或者点左上角的头像按钮，在弹层底部点「检查更新」。

- Windows 用 electron-updater（NSIS 安装包）
- macOS 没有苹果开发者签名，标准的更新框架不认，所以是自己写的更新器：下载 zip → 校验 SHA-512 → 检查签名完整 → 退出后替换「应用程序」里的片纸 → 重新打开。应用需要放在「应用程序」等可写的位置，直接从 dmg 里运行不会更新

### 发布新版本

```bash
npm run release -- patch
```

会依次：版本号 +0.0.1 并提交 → 打包 macOS 和 Windows → 打 tag、推送到 GitHub → 发布 Release（安装包 + 自动更新用的 `latest.yml`、`latest-mac.yml`、zip、blockmap）。改动大用 `minor`，也可以直接写版本号；`--notes 说明.md` 指定更新说明。需要先 `gh auth login`。

### 安装包大小

安装包约 126MB，其中一百多兆是 Electron 自带的 Chromium，这是本机出图和服务端结果完全一致的代价。其余部分已经尽量压缩：

- 字体只保留常用字（GB2312 简体 + Big5 常用繁体，共 8841 个汉字，外加标点和拉丁字母），全部转成 woff2，从 50MB 降到 13MB。字库里没有的生僻字会退到系统字体显示
- 思源宋体、黑体和 Inter 用可变字体，一套文件包含所有字重
- 只保留中文和英文界面语言包，压缩级别调到最高
- 仓耳今楷的原始 TTF 放在 `fonts-src/`，不进安装包。改了字符集后运行 `npm run fonts` 重新生成

## PDF

每张卡片一页的矢量 PDF：文字可以选中、搜索、复制，字体按用到的字嵌入，来源填网址时可以点击，文档标题就是卡片标题。页面宽 148mm（A5 的宽），高度跟着卡片比例走，断行和分页与 PNG 逐行一致。

命令行出图：

```bash
npm run render -- examples/multi-page.json out        # PNG
npm run render -- examples/multi-page.json out --pdf  # PDF
```

如果 `npm install` 报 `EACCES ... ~/.npm/_cacache`，说明 npm 缓存里有属于 root 的文件，执行一次 `sudo chown -R $(id -u):$(id -g) ~/.npm` 就好。

## 文字怎么写

| 写法 | 效果 |
|---|---|
| 每行一段 | 段落 |
| `# 标题` | 标题（标题框留空时，用正文第一行） |
| `## 小标题` | 小标题 |
| `**重点**` | 强调色 |
| `> 引用` | 引用 |
| `- 列表` / `1. 列表` | 列表 |
| `---` | 分隔 |
| `===` | 在这里换页（单独一行） |

来源（摘自哪里、原文链接）写在正文下面的输入框里，跟着每一篇走；填网址时，导出的 PDF 里可以点。

## 封面与最近记录

- **封面**：打开后在最前面加一张只有标题的页，不计页码，正文页不再重复标题。需要有标题，长图没有封面。8 个字以内的标题会尽量一行放下
- **手动换页**：自动分页只看放不放得下；想一页只讲一件事，就在正文里单独写一行 `===`。每页内容都很少时，所有页的字会统一放大（最多 30%）
- **单张复制 / 导出**：鼠标移到预览里的某张卡片上，右上角会出现「复制」「导出」，只处理这一张
- **最近**：左上角「最近」里保留最近 20 条文字（标题、正文、来源），打字时自动保存。桌面端按 `⌥⌘K` 粘贴会新开一条，不覆盖正在写的。只存文字，模板和配色是全局设置

## 目录

```
core/      渲染内核：模板、解析、分页。预览和导出共用
web/       编辑器，网页版和桌面端共用
desktop/   Electron 主进程（macOS / Windows）：窗口、菜单、快捷键、本机出图
server/    本地服务 + 无头 Chrome 出图（以后部署成小程序的后端）
scripts/   字体子集化、命令行出图、生成图标
fonts-src/ 仓耳今楷原始字体（不打包）
build/     应用图标
docs/      架构与路线
```

更多见 [docs/架构与路线.md](docs/架构与路线.md)。
