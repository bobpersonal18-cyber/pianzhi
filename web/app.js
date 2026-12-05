import { TEMPLATES, SIZES, FONT_SCALES, DEFAULT_SPEC } from '/core/templates.js';

const STORE_KEY = 'pianzhi.spec.v1';
const DRAFTS_KEY = 'pianzhi.drafts.v1';
const MAX_DRAFTS = 20;
const CARD_W = 1242;
// 预览缩放：卡片按可用高度放大，但一张卡最宽显示 600px，最窄 200px。长图按宽度放。
const MAX_SCALE = 600 / CARD_W;
const MIN_SCALE = 200 / CARD_W;

const SAMPLE = {
  title: '把字排好，是一种体贴',
  body: [
    '写东西的人常常只关心写了什么，很少关心别人怎么读。',
    '可读的人拿到的只是一块屏幕。字挤在一起，行太长，标点落在行首，读到一半就累了。',
    '**好的排版不是装饰，而是替读者省力。** 行距松一点，边距宽一点，一张图只讲一件事。',
    '所以我想做一个小工具：把日常写下的几百字，排成一张能直接发出去的卡片。',
  ].join('\n'),
};

const desktop = window.pianzhiDesktop; // 桌面端由 preload 注入，网页版没有
if (desktop) document.documentElement.classList.add('desktop', desktop.platform === 'darwin' ? 'mac' : 'win');

// 快捷键只在桌面端有（菜单里注册的），按钮的悬停提示里写出来。
const IS_MAC = desktop ? desktop.platform === 'darwin' : /Mac/.test(navigator.platform);
const KEYS = IS_MAC
  ? { copy: '⇧⌘C', png: '⌘E', pdf: '⇧⌘E' }
  : { copy: 'Ctrl+Shift+C', png: 'Ctrl+E', pdf: 'Ctrl+Shift+E' };

const $ = (id) => document.getElementById(id);
const frame = $('frame');
const box = $('frame-box');
const scroller = $('scroller');

// 跟着每条记录走的样式字段（见「最近记录」）
const STYLE_KEYS = ['template', 'palette', 'size', 'fontSize', 'cover'];
const pickStyle = (s) => Object.fromEntries(STYLE_KEYS.map((k) => [k, s[k]]));

let spec = load();
let drafts = loadDrafts();
let frameReady = false;
let lastSize = { width: CARD_W, height: 1660, pages: 1, long: false };
let renderId = 0;

// ---------- 状态 ----------

function load() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE_KEY)); } catch {}
  const base = structuredClone(DEFAULT_SPEC);
  if (!saved) return { ...base, ...SAMPLE };
  const { source: oldSource, ...profile } = saved.profile || {};
  return {
    ...base,
    ...saved,
    // 0.4 及以前来源在 profile 里，挪到 spec.source
    source: saved.source ?? (saved.show?.source === false ? '' : oldSource || ''),
    profile: { ...base.profile, ...profile },
    show: { ...base.show, ...saved.show },
  };
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(spec)); } catch {}
}

// ---------- 最近记录 ----------
// 每条记录存文字和它的样式（模板、配色、尺寸、字号、封面），切回去时还是当初的样子。
// 个人信息是全局的。drafts[0] 永远是正在编辑的这一条，打字、改样式时实时更新。


function loadDrafts() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(DRAFTS_KEY)) || []; } catch {}
  if (!Array.isArray(list) || !list.length) return [draft(spec.title, spec.body, spec.source)];
  if (list[0].source == null) list[0].source = spec.source;
  if (!list[0].style) list[0].style = pickStyle(spec); // 0.6 以前的记录没有样式，沿用当前的
  spec = { ...spec, ...list[0].style, title: list[0].title, body: list[0].body, source: list[0].source || '' };
  return list;
}

// 新的一条沿用当前的样式：接着写下一篇时，通常想要同样的样子。
function draft(title = '', body = '', source = '') {
  return { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title, body, source, style: pickStyle(spec), at: Date.now() };
}

function saveDrafts() {
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch {}
}

const isBlank = (d) => !d.title.trim() && !d.body.trim();

function editText(patch) {
  drafts[0] = { ...drafts[0], ...patch, at: Date.now() };
  saveDrafts();
  update(patch);
}

// 切到另一条（或新的一条）。空白的旧条目顺手丢掉，不占位置。
function switchTo(d) {
  stopAI({ discard: true });
  forgetAIUndo();
  drafts = [d, ...drafts.filter((x) => x.id !== d.id && !isBlank(x))].slice(0, MAX_DRAFTS);
  saveDrafts();
  $('title').value = d.title;
  $('body').value = d.body;
  $('source').value = d.source || '';
  update({ ...(d.style || {}), title: d.title, body: d.body, source: d.source || '' });
}

function newDraft(body = '') {
  switchTo(isBlank(drafts[0]) ? { ...drafts[0], body, source: '', at: Date.now() } : draft('', body));
}

function draftLabel(d) {
  if (d.title.trim()) return d.title.trim();
  const line = d.body.split('\n').map((l) => l.replace(/^(#{1,3}|>|[-*•·]|\d{1,2}[.、)）]|={3,})\s*/, '').replace(/\*\*/g, '').trim()).find(Boolean);
  return line || '空白';
}

function timeLabel(at) {
  const d = new Date(at);
  const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 864e5);
  if (diff === 0) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff === 1) return '昨天';
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function paintRecent() {
  $('recent-list').replaceChildren(
    ...drafts.map((d, i) => {
      const li = document.createElement('li');
      const b = button('', () => {
        $('recent').hidePopover();
        if (i) switchTo(d);
      });
      if (!i) b.setAttribute('aria-current', 'true');
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = draftLabel(d);
      const at = document.createElement('span');
      at.className = 'at';
      at.textContent = timeLabel(d.at);
      b.append(t, at);
      li.append(b);
      return li;
    }),
  );
}

// ---------- 设置 ----------

function update(patch) {
  spec = { ...spec, ...patch };
  save();
  if (STYLE_KEYS.some((k) => k in patch)) {
    drafts[0] = { ...drafts[0], style: pickStyle(spec) };
    saveDrafts();
  }
  paintControls();
  schedule();
}

// ---------- 预览 ----------

let timer;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(render, 180);
}

// 还没写东西时，预览里放一张浅色的示范卡：用当前的模板和配色，把写法直接排出来给人看。
const GUIDE = {
  title: '在左边写下第一句话',
  body: [
    '每行是一段。**两个星号**中间的字，会用强调色标出。',
    '## 小标题这样写',
    '> 引用这样写',
    '- 列表这样写',
    '单独一行写三个等号 ===，就在那里换页。',
  ].join('\n'),
};
const isEmpty = () => !spec.title.trim() && !spec.body.trim();

function render() {
  if (!frameReady) return;
  const shown = isEmpty() ? { ...spec, ...GUIDE, source: '', cover: false, placeholder: true } : spec;
  frame.contentWindow.postMessage({ type: 'render', id: ++renderId, spec: shown }, '*');
}

addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow) return;
  if (e.data?.type === 'ready') {
    frameReady = true;
    layoutFrame();
    render();
  } else if (e.data?.type === 'rendered') {
    lastSize = e.data;
    layoutFrame();
    paintActions(e.data.pages);
  } else if (e.data?.type === 'size') {
    lastSize = { ...lastSize, width: e.data.width, height: e.data.height };
    layoutFrame();
  } else if (e.data?.type === 'card') {
    const { action, index } = e.data;
    if (action === 'copy') copyPng(index);
    else if (action === 'export') exportPng(index);
  }
});

// 工具栏：张数和尺寸用人话说，像素尺寸放在悬停提示里；没内容时导出和复制不可用。
function paintActions(pages) {
  const size = SIZES[spec.size];
  const empty = isEmpty();
  $('info').textContent = empty ? '还没有内容' : `${pages} 张 · ${size.label} ${size.ratio}`;
  $('info').title = empty ? '' : `每张 ${size.w} × ${size.h || '自适应'} 像素`;
  $('copy').textContent = pages > 1 ? '复制第 1 张' : '复制';
  $('copy').title = `复制图片，可以直接粘贴到微信${desktop ? `（${KEYS.copy}）` : ''}${pages > 1 ? '。鼠标移到预览里的卡片上，可以复制任意一张' : ''}`;
  $('export-png-label').textContent = pages > 1 ? `PNG 图片 · ${pages} 张` : 'PNG 图片';
  for (const id of ['copy', 'export-btn']) $(id).disabled = empty || busy;
}

// 在预览卡片的按钮上显示结果。
function flashCard(index, action, text) {
  frame.contentWindow.postMessage({ type: 'flash', index, action, text }, '*');
}

let layoutKey = '';

// 卡片横排成一行（iframe 里 #stage 的宽高已经包含四周留给投影的边距）。
// 固定尺寸按窗口高度缩放，一屏放不下就横向滚动；长图按宽度缩放，竖向滚动。
function layoutFrame() {
  const { width, height, long } = lastSize;
  const availW = scroller.clientWidth;
  const availH = scroller.clientHeight;
  const fit = long ? availW / width : availH / height;
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, fit));
  const key = `${width}x${height}@${scale.toFixed(4)}`;
  if (key === layoutKey) return; // 尺寸没变就不动，免得和 ResizeObserver 互相触发
  layoutKey = key;

  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.style.transform = `scale(${scale})`;
  frame.contentWindow.postMessage({ type: 'scale', scale }, '*');
  box.style.width = `${width * scale}px`;
  box.style.height = `${height * scale}px`;
}

new ResizeObserver(() => frameReady && layoutFrame()).observe(scroller);

// ---------- 控件 ----------

function buildControls() {
  $('templates').replaceChildren(
    ...Object.entries(TEMPLATES).map(([key, t]) => {
      const b = button('tpl', () => {
        const palettes = Object.keys(TEMPLATES[key].palettes);
        update({ template: key, palette: palettes[0] });
      });
      b.dataset.key = key;
      b.innerHTML = `<span class="glyph">${t.name}</span><span class="desc">${t.desc}</span>`;
      return b;
    }),
  );

  $('sizes').replaceChildren(
    ...Object.entries(SIZES).map(([key, s]) => {
      const b = button('', () => update({ size: key }));
      b.dataset.key = key;
      b.innerHTML = `${s.label}<small>${s.ratio}</small>`;
      return b;
    }),
  );

  $('font-sizes').replaceChildren(
    ...Object.entries(FONT_SCALES).map(([key, f]) => {
      const b = button('', () => update({ fontSize: key }));
      b.dataset.key = key;
      b.textContent = f.label;
      return b;
    }),
  );

  $('title').addEventListener('input', (e) => { forgetAIUndo(); editText({ title: e.target.value }); });
  $('body').addEventListener('input', (e) => { forgetAIUndo(); editText({ body: e.target.value }); });
  $('source').addEventListener('input', (e) => editText({ source: e.target.value }));
  $('cover').addEventListener('change', (e) => update({ cover: e.target.checked }));

  $('recent').addEventListener('beforetoggle', (e) => e.newState === 'open' && paintRecent());
  $('new-draft').addEventListener('click', () => {
    $('recent').hidePopover();
    newDraft();
    $('body').focus();
  });

  for (const input of document.querySelectorAll('[data-profile]')) {
    input.addEventListener('input', () => update({ profile: { ...spec.profile, [input.dataset.profile]: input.value } }));
  }
  for (const sw of document.querySelectorAll('[data-show]')) {
    sw.addEventListener('change', () => update({ show: { ...spec.show, [sw.dataset.show]: sw.checked } }));
  }

  $('avatar-btn').addEventListener('click', () => $('avatar-file').click());
  $('avatar-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const avatar = await squareThumb(file, 240);
    update({ profile: { ...spec.profile, avatar }, show: { ...spec.show, avatar: true } });
  });
  $('avatar-clear').addEventListener('click', () => update({ profile: { ...spec.profile, avatar: '' } }));

  $('export').addEventListener('click', () => {
    $('export-menu').hidePopover();
    exportPng();
  });
  $('export-pdf').addEventListener('click', () => {
    $('export-menu').hidePopover();
    exportPdf();
  });
  $('copy').addEventListener('click', () => copyPng());
  $('export-key-png').textContent = desktop ? KEYS.png : '';
  $('export-key-pdf').textContent = desktop ? KEYS.pdf : '';

  // 文本框只在初始化时写入，之后由用户输入驱动，避免光标跳动。
  $('title').value = spec.title;
  $('body').value = spec.body;
  $('source').value = spec.source || '';
  for (const input of document.querySelectorAll('[data-profile]')) input.value = spec.profile[input.dataset.profile] || '';
}

function paintControls() {
  const tpl = TEMPLATES[spec.template];
  pressed('#templates .tpl', (b) => b.dataset.key === spec.template);
  pressed('#sizes button', (b) => b.dataset.key === spec.size);
  pressed('#font-sizes button', (b) => b.dataset.key === spec.fontSize);

  const swatches = $('palettes');
  if (swatches.dataset.tpl !== spec.template) {
    swatches.dataset.tpl = spec.template;
    swatches.replaceChildren(
      ...Object.entries(tpl.palettes).map(([key, p]) => {
        const b = button('swatch', () => update({ palette: key }));
        b.dataset.key = key;
        b.title = p.name;
        b.setAttribute('aria-label', p.name);
        b.style.background = p.bg;
        b.style.setProperty('--dot', p.accent);
        return b;
      }),
    );
  }
  pressed('#palettes .swatch', (b) => b.dataset.key === spec.palette);
  $('palette-name').textContent = tpl.palettes[spec.palette]?.name || '';

  for (const sw of document.querySelectorAll('[data-show]')) sw.checked = !!spec.show[sw.dataset.show];
  $('cover').checked = !!spec.cover;
  const hasTitle = !!(spec.title.trim() || /^#\s+\S/.test(spec.body.trimStart()));
  $('cover-hint').textContent = !spec.cover ? '在最前面加一张标题页'
    : spec.size === 'long' ? '长图没有封面'
    : !hasTitle ? '需要先写标题' : '标题页，不计页码';
  const btn = $('avatar-btn');
  btn.classList.toggle('has-img', !!spec.profile.avatar);
  $('avatar-img').src = spec.profile.avatar || '';
  $('avatar-clear').hidden = !spec.profile.avatar;
  $('me-btn').classList.toggle('has-img', !!spec.profile.avatar);
  $('me-img').src = spec.profile.avatar || '';
  $('me-initial').textContent = [...(spec.profile.name || '').trim()][0] || '我';
}

function button(cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}

function pressed(selector, test) {
  for (const b of document.querySelectorAll(selector)) b.setAttribute('aria-pressed', String(test(b)));
}

async function squareThumb(file, size) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.9);
}

// ---------- 导出 ----------

async function requestRender(format) {
  const res = await fetch('/api/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...spec, format }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '导出失败');
  return data;
}

async function renderImages() {
  return (await requestRender('png')).images;
}

function download(href, name) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
}

// 把底层报错翻成用户看得懂的话：哪一步失败了、怎么办。
function humanError(err) {
  const raw = String(err?.message || err).replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^(\w*Error):\s*/, '');
  if (/ENOSPC/.test(raw)) return '磁盘空间不够，清理一下再导出';
  if (/EACCES|EPERM|EROFS/.test(raw)) return '没有权限保存到这个位置，换个文件夹试试';
  if (/clipboard|Clipboard|剪贴板/.test(raw)) return '没能写入剪贴板，再试一次';
  if (/Failed to fetch|NetworkError|ECONNREFUSED/.test(raw)) return '连不上出图服务，确认它在运行';
  return `出图失败：${raw}`;
}

let busy = false;
let statusTimer;
async function withStatus(label, fn) {
  busy = true;
  paintActions(lastSize.pages);
  clearTimeout(statusTimer);
  const status = $('status');
  status.classList.remove('is-error');
  status.textContent = label;
  let wait = 4000;
  try {
    status.textContent = await fn();
  } catch (err) {
    status.textContent = humanError(err);
    status.classList.add('is-error');
    wait = 8000;
  } finally {
    busy = false;
    paintActions(lastSize.pages);
    statusTimer = setTimeout(() => {
      status.textContent = '';
      status.classList.remove('is-error');
    }, wait);
  }
}

function fileName() {
  return (spec.title || '片纸').replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 16) || '片纸';
}

// page 为空：导出全部；给了页码：只导出预览里点的那一张。
function exportPng(page) {
  const one = Number.isInteger(page);
  if (one) flashCard(page, 'export', '…');
  withStatus('正在出图…', async () => {
    if (desktop) {
      const n = await desktop.exportPng(spec, fileName(), one ? page : undefined);
      if (one) flashCard(page, 'export', n ? '已导出' : '导出');
      return n ? (one ? `已导出第 ${page + 1} 张` : `已导出 ${n} 张`) : '';
    }
    let images = await renderImages();
    const total = images.length;
    const names = images.map((_, i) => (total > 1 ? `${fileName()}-${i + 1}.png` : `${fileName()}.png`));
    if (one) {
      download(images[page], names[page]);
      flashCard(page, 'export', '已导出');
      return `已导出第 ${page + 1} 张`;
    }
    images.forEach((src, i) => download(src, names[i]));
    return `已导出 ${total} 张`;
  });
}

function exportPdf() {
  withStatus('正在生成 PDF…', async () => {
    if (desktop) return (await desktop.exportPdf(spec, fileName())) ? '已导出 PDF' : '';
    download((await requestRender('pdf')).pdf, `${fileName()}.pdf`);
    return '已导出 PDF';
  });
}

// 工具栏和菜单复制第 1 张；预览卡片上的「复制」复制那一张。
function copyPng(card) {
  const fromCard = Number.isInteger(card);
  const page = fromCard ? card : 0;
  if (fromCard) flashCard(page, 'copy', '…');
  withStatus('正在出图…', async () => {
    let total;
    try {
      if (desktop) {
        total = await desktop.copyPng(spec, page);
      } else {
        const images = await renderImages();
        const blob = await (await fetch(images[page] || images[0])).blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        total = images.length;
      }
    } catch (err) {
      if (fromCard) flashCard(page, 'copy', '复制');
      throw err;
    }
    if (fromCard) flashCard(page, 'copy', '已复制');
    return total > 1 ? `已复制第 ${page + 1} 张（共 ${total} 张）` : '已复制，可直接粘贴到微信';
  });
}

// ---------- 更新（桌面端） ----------
// 后台自动检查、自动下载；下好之后工具栏出现「重启更新」。手动检查时把下载进度也显示出来。

function paintUpdate(s) {
  const pill = $('update');
  $('app-version').textContent = `片纸 ${s.current}`;
  const show = (text, ready = false) => {
    pill.hidden = false;
    pill.textContent = text;
    pill.disabled = !ready;
    pill.classList.toggle('is-ready', ready);
  };
  if (s.status === 'ready') show(`新版本 ${s.version} · 重启更新`, true);
  else if (s.manual && s.status === 'checking') show('正在检查更新…');
  else if (s.manual && s.status === 'downloading') show(`正在下载 ${s.version}　${s.progress || 0}%`);
  else pill.hidden = true;
}

if (desktop) {
  $('about').hidden = false;
  desktop.updateState().then(paintUpdate);
  desktop.onUpdate(paintUpdate);
  $('update').addEventListener('click', () => desktop.installUpdate());
  $('check-update').addEventListener('click', () => {
    $('profile').hidePopover();
    desktop.checkUpdate();
  });
}

// 桌面端：菜单快捷键，以及全局快捷键把剪贴板里的文字放进来。
if (desktop) {
  const ifContent = (fn) => () => !isEmpty() && !busy && fn();
  desktop.onMenuExport(ifContent(() => exportPng()));
  desktop.onMenuExportPdf(ifContent(exportPdf));
  desktop.onMenuCopy(ifContent(() => copyPng()));
  // 新开一条记录，不覆盖正在写的内容。
  desktop.onPaste((text) => {
    newDraft(text);
    $('body').focus();
  });
}

// ---------- AI 排版（桌面端） ----------
// 主按钮永远是「整理排版」；别的方式在旁边的小菜单里，只管这一次。
// 结果直接写进编辑框（边生成边显示），之后可以手动改；改之前一直可以撤销。

const ai = desktop?.ai;
const AI_LABELS = { layout: ['正在整理排版', '已整理好'], condense: ['正在提炼', '已提炼成卡片'], title: ['正在起标题', '已起好标题'] };
let aiSettings = null;
let aiJob = null; // { id, mode, before, text, discard }
let aiUndo = null; // { title, body } AI 改之前的样子
let aiStreamTimer;

function aiSay(text, { error = false, action = null } = {}) {
  const st = $('ai-status');
  st.textContent = text;
  st.classList.toggle('is-error', error);
  st.title = error ? text : '';
  const btn = $('ai-undo');
  btn.hidden = !action;
  if (action) {
    btn.textContent = action.label;
    btn.onclick = action.run;
  }
}

function paintAIBar() {
  const running = !!aiJob;
  $('ai-bar').classList.toggle('is-running', running);
  $('ai-run').textContent = running ? '停止' : 'AI 排版';
  $('title').readOnly = $('body').readOnly = running;
}

const providerName = () => aiSettings?.providers[aiSettings.provider]?.name || 'AI';

async function loadAISettings() {
  aiSettings = await ai.settings();
  $('ai-provider-name').textContent = providerName();
}

// 用户自己改了字：撤销没有意义了（也避免把手改的内容冲掉），上一次的提示也一起收起。
function forgetAIUndo() {
  if (aiJob) return;
  aiUndo = null;
  if (ai) aiSay('');
}

async function runAI(mode = 'layout') {
  if (aiJob) return;
  if (!spec.body.trim() && !(mode === 'title' && spec.title.trim())) {
    aiSay('先在上面写点东西');
    $('body').focus();
    return;
  }
  if (!aiSettings) await loadAISettings();
  if (!aiSettings.hasKey[aiSettings.provider]) {
    aiSay(`先填一下 ${providerName()} 的 API Key`);
    openAISettings();
    return;
  }
  const before = { title: spec.title, body: spec.body };
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  aiJob = { id, mode, before, text: '', discard: false };
  aiUndo = null;
  paintAIBar();
  aiSay(`${providerName()} ${AI_LABELS[mode][0]}…`);

  const res = await ai.run(id, { mode, title: before.title, body: before.body, size: spec.size, fontSize: spec.fontSize });
  const job = aiJob;
  aiJob = null;
  clearTimeout(aiStreamTimer);
  paintAIBar();
  if (job.discard) return; // 中途切到了别的记录

  if (res.error) {
    showText(before); // 停止或出错都回到原文，不留半截
    if (res.code === 'aborted') return aiSay('已停止，原文没动');
    const fix = ['auth', 'nokey', 'model', 'config'].includes(res.code);
    return aiSay(res.error, { error: true, action: fix ? { label: '去设置', run: openAISettings } : null });
  }
  const out = res.result;
  const next = mode === 'title' ? { title: out.title, body: before.body } : { title: out.title || before.title, body: out.body };
  showText(next);
  $('body').scrollTop = 0; // 生成时一路滚到了底，排完回到开头方便从头看
  aiUndo = before;
  aiSay(AI_LABELS[mode][1], {
    action: { label: '撤销', run: () => { showText(aiUndo); aiUndo = null; aiSay('已撤销'); } },
  });
}

// 把文字写进编辑框并存进当前记录。
function showText({ title, body }) {
  $('title').value = title;
  $('body').value = body;
  editText({ title, body });
}

function stopAI({ discard = false } = {}) {
  if (!aiJob) return;
  aiJob.discard ||= discard;
  ai.stop(aiJob.id);
}

// 边生成边显示：第一行是「# 标题」就放进标题框，其余放进正文框。预览节流刷新。
function streamAI({ id, delta, reset }) {
  if (!aiJob || aiJob.id !== id || aiJob.discard) return;
  aiJob.text = reset ? '' : aiJob.text + (delta || '');
  if (aiJob.mode === 'title') return;
  let text = aiJob.text.replace(/^\s*```[\w-]*\n?/, '');
  let title = aiJob.before.title;
  const m = /^\s*#\s+([^\n]*)(\n|$)/.exec(text);
  if (m) {
    title = m[1].replace(/\*\*/g, '');
    text = text.slice(m[0].length);
  } else if (/^\s*#?$/.test(text)) {
    text = '';
  }
  const body = text.replace(/\n{2,}/g, '\n').replace(/^\n+/, '');
  $('title').value = title;
  $('body').value = body;
  $('body').scrollTop = $('body').scrollHeight;
  clearTimeout(aiStreamTimer);
  aiStreamTimer = setTimeout(() => aiJob && update({ title, body }), 250);
}

// ---- AI 设置 ----

let aiDraft = null; // 面板里还没保存的值

async function openAISettings() {
  $('ai-menu').hidePopover?.();
  await loadAISettings();
  aiDraft = { provider: aiSettings.provider };
  selectProvider(aiSettings.provider);
  $('ai-test-result').textContent = '';
  $('ai-settings').showPopover();
  (aiSettings.hasKey[aiDraft.provider] ? $('ai-model') : $('ai-key')).focus();
}

function selectProvider(id) {
  const p = aiSettings.providers[id];
  aiDraft.provider = id;
  $('ai-providers').replaceChildren(
    ...Object.entries(aiSettings.providers).map(([key, info]) => {
      const b = button('', () => selectProvider(key));
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(key === id));
      b.textContent = info.name;
      if (aiSettings.hasKey[key]) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.title = '已填 Key';
        b.append(dot);
      }
      return b;
    }),
  );
  $('ai-provider-hint').hidden = !p.hint;
  $('ai-provider-hint').textContent = p.hint;
  $('ai-base-row').hidden = id !== 'custom';
  $('ai-base').value = id === 'custom' ? aiSettings.baseURL : '';
  $('ai-model').value = aiSettings.models[id] || p.model;
  $('ai-model').placeholder = p.model || '模型名';
  $('ai-model-list').replaceChildren();
  $('ai-key').value = '';
  $('ai-key').placeholder = aiSettings.hasKey[id] ? '已保存，不改就留空' : '粘贴 API Key';
  $('ai-key-page').hidden = !p.keyURL;
  $('ai-test-result').textContent = '';
}

function draftConf() {
  return {
    provider: aiDraft.provider,
    model: $('ai-model').value.trim(),
    baseURL: $('ai-base').value.trim(),
    key: $('ai-key').value.trim(),
  };
}

function aiResult(text, error = false) {
  const el = $('ai-test-result');
  el.textContent = text;
  el.classList.toggle('is-error', error);
  el.title = text;
}

async function aiPanelAction(btn, pending, fn) {
  btn.disabled = true;
  aiResult(pending);
  try {
    await fn();
  } finally {
    btn.disabled = false;
  }
}

if (ai) {
  $('ai-bar').hidden = false;
  loadAISettings();
  ai.onChunk(streamAI);
  $('ai-run').addEventListener('click', () => (aiJob ? stopAI() : runAI('layout')));
  for (const b of document.querySelectorAll('[data-ai-mode]')) {
    b.addEventListener('click', () => {
      $('ai-menu').hidePopover();
      runAI(b.dataset.aiMode);
    });
  }
  $('ai-settings-btn').addEventListener('click', openAISettings);
  $('ai-key-page').addEventListener('click', () => ai.openKeyPage(aiDraft.provider));
  $('ai-fetch-models').addEventListener('click', (e) => aiPanelAction(e.currentTarget, '正在获取…', async () => {
    const res = await ai.models(draftConf());
    if (res.error) return aiResult(res.error, true);
    $('ai-model-list').replaceChildren(...res.result.map((m) => Object.assign(document.createElement('option'), { value: m })));
    aiResult(res.result.length ? `找到 ${res.result.length} 个，点模型框可以选` : '没有拿到模型列表，照服务商文档填写', !res.result.length);
    if (res.result.length) $('ai-model').focus();
  }));
  $('ai-test').addEventListener('click', (e) => aiPanelAction(e.currentTarget, '正在测试…', async () => {
    const res = await ai.test(draftConf());
    aiResult(res.error || `能用了：${res.result.model}`, !!res.error);
  }));
  $('ai-save').addEventListener('click', async () => {
    const conf = draftConf();
    aiSettings = await ai.save({ ...conf, key: conf.key || undefined });
    $('ai-provider-name').textContent = providerName();
    $('ai-settings').hidePopover();
    aiSay(aiSettings.hasKey[aiSettings.provider] ? `已保存，现在用 ${providerName()}` : `已保存；${providerName()} 还没填 Key`);
  });
  $('ai-key').addEventListener('keydown', (e) => e.key === 'Enter' && $('ai-save').click());
}

buildControls();
paintControls();
paintActions(1);
