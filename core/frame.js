// 渲染内核：spec → 一张或多张 .card。
// 同一份代码跑在两个地方：编辑器里的预览 iframe，和服务端无头 Chrome 的导出。
// 两边用同一个引擎排版、同一套字体，所以预览看到什么，导出就是什么。

import { TEMPLATES, SIZES, FONT_SCALES, DEFAULT_SPEC } from './templates.js';
import { parseText, splitSentences, splitChars } from './parse.js';

const stage = document.getElementById('stage');
const isExport = new URLSearchParams(location.search).has('export');
// 预览时跟随外层编辑器的明暗：两边配色方案不一致，浏览器会给 iframe 垫一层白底，卡片之间露出白条。
// 导出时固定为浅色，免得深色系统下 PDF 页面边缘透出深色底。卡片自己的颜色都写死了，不受影响。
document.documentElement.style.colorScheme = isExport ? 'light' : 'light dark';
let seq = 0;

export async function renderCards(input) {
  const id = ++seq;
  const spec = normalize(input);
  const tpl = TEMPLATES[spec.template];
  const size = SIZES[spec.size];
  const doc = parseText(spec.title, spec.body);

  // placeholder：编辑器在没内容时送来的示范卡，淡一点显示，不带「复制 / 导出」。
  document.body.className = [`t-${spec.template}`, `p-${spec.palette}`, `s-${spec.size}`, isExport ? 'export' : '', spec.placeholder ? 'is-placeholder' : ''].join(' ');
  const st = document.body.style;
  st.setProperty('--w', `${size.w}px`);
  st.setProperty('--h', size.h ? `${size.h}px` : 'auto');
  st.setProperty('--min-h', `${size.minH || 0}px`);
  st.setProperty('--fs-scale', FONT_SCALES[spec.fontSize].scale);

  await loadFonts(tpl, doc, spec);
  if (id !== seq) return null;

  stage.replaceChildren();
  measurePunct();
  const ctx = { spec, tpl, long: !size.h };
  const titleLen = [...plain(doc.title)].length;
  // 封面：只在固定尺寸、有标题时生效。封面不算页码，正文页不再重复标题。
  const cover = spec.cover && !ctx.long && titleLen ? addCover(ctx, doc.title, titleLen) : null;
  const pages = [addCard(ctx)];

  if (titleLen && !cover) {
    const t = el('h1', 'title', doc.title);
    if (titleLen > 16) t.classList.add('is-long');
    pages[0].body.append(t);
  }

  if (ctx.long) {
    // 长图没有页，=== 当作分隔符。
    for (const b of doc.blocks) pages[0].body.append(blockEl(b.type === 'break' ? { type: 'hr' } : b));
  } else {
    paginate(ctx, pages, doc.blocks);
    grow(pages.map((p) => p.body), FONT_SCALES[spec.fontSize].scale);
  }

  finish(pages, ctx);
  if (cover) finishCover(cover);
  // 只有一页、放大后仍然只占一小半时，把正文放到视觉中心（略高于正中），
  // 看起来是有意的留白，而不是没写完。多页时保持顶端对齐，翻页时页首对得齐。
  if (!ctx.long && pages.length === 1 && usedHeight(pages[0].body) / pages[0].body.clientHeight < 0.62) {
    pages[0].body.classList.add('is-sparse');
  }
  if (!isExport && !spec.placeholder) addCardActions();
  return { pages: pages.length + (cover ? 1 : 0) };
}

// ---------- 预览里每张卡片上的「复制 / 导出」 ----------
// 只在编辑器预览里出现，导出用的是另一次渲染（?export），不会带上。

function addCardActions() {
  [...stage.children].forEach((card, index) => {
    const bar = el('div', 'pz-actions');
    for (const [action, label] of [['copy', '复制'], ['export', '导出']]) {
      const b = el('button', '', [{ t: label }]);
      b.type = 'button';
      b.dataset.action = action;
      b.addEventListener('click', () => parent.postMessage({ type: 'card', action, index }, '*'));
      bar.append(b);
    }
    card.append(bar);
  });
}

// 外层操作完成后，在按钮上短暂显示结果（「已复制」之类）。
function flash(index, action, text) {
  const b = stage.children[index]?.querySelector(`.pz-actions [data-action="${action}"]`);
  if (!b) return;
  const label = b.dataset.label || (b.dataset.label = b.textContent);
  b.textContent = text;
  b.closest('.pz-actions').classList.add('is-on');
  clearTimeout(b.timer);
  if (text !== '…') {
    b.timer = setTimeout(() => {
      b.textContent = label;
      b.closest('.pz-actions').classList.remove('is-on');
    }, 1600);
  }
}

// ---------- 分页 ----------

function paginate(ctx, pages, blocks) {
  const queue = [...blocks];
  let page = pages[0];

  while (queue.length) {
    const b = queue.shift();
    if (b.type === 'break') {
      // 手动换页。页首、连续的 === 都忽略，不会产生空白页。
      if (page.body.children.length && queue.some((q) => q.type !== 'break')) {
        page = addCard(ctx);
        pages.push(page);
      }
      continue;
    }
    const node = blockEl(b);
    page.body.append(node);
    if (!overflows(page.body)) continue;
    node.remove();

    const empty = !page.body.children.length;
    const rest = b.runs && b.type !== 'h' ? fitPart(page.body, b, empty) : b;

    if (rest === b && empty) {
      // 一张空卡都放不下的块（超长标题之类），只能硬放。
      page.body.append(blockEl(b));
      continue;
    }

    const carry = takeDangling(page.body, rest);
    page = addCard(ctx);
    pages.push(page);
    if (rest) queue.unshift(...carry, rest);
    else queue.unshift(...carry);
  }
}

// 页尾不能留下"引出下文"的块：小标题、以冒号结尾的引导句、列表的第一条。
// 把它们挪到下一页，但当前页至少要保留一半内容。
function takeDangling(body, next) {
  const carry = [];
  while (body.children.length > 1) {
    const last = body.lastElementChild;
    const b = last.block;
    if (!b || last.partial) break;
    const nextType = (carry[0] || next || {}).type;
    const prev = last.previousElementSibling;
    const isHead = b.type === 'h';
    const isLead = b.type === 'p' && nextType === 'li' && /[：:]$/.test(plain(b.runs).trim());
    const isFirstItem = b.type === 'li' && nextType === 'li' && prev?.block?.type !== 'li';
    if (!isHead && !isLead && !isFirstItem) break;
    const prevBottom = prev.getBoundingClientRect().bottom - body.getBoundingClientRect().top;
    if (prevBottom < body.clientHeight * 0.5) break;
    carry.unshift(b);
    last.remove();
  }
  return carry;
}

// 每一页内容都很少时（单页短文，或者用 === 手动分成的几页），把字统一放大，
// 让卡片不显得空。所有页用同一个字号，最多放大 30%。自动分出来的页本来就是满的，不会触发。
function grow(bodies, base) {
  const fill = () => Math.max(...bodies.map((b) => usedHeight(b) / b.clientHeight));
  if (fill() >= 0.55) return;
  let s = base;
  while (s < base * 1.3) {
    const next = +(s + 0.03).toFixed(3);
    document.body.style.setProperty('--fs-scale', next);
    if (bodies.some(overflows)) {
      document.body.style.setProperty('--fs-scale', s);
      return;
    }
    s = next;
    if (fill() >= 0.72) return;
  }
}

// 把块的前半部分放进当前页，返回剩下的部分。优先按句断开，句子太长才按字。
function fitPart(body, b, empty) {
  const free = body.clientHeight - usedHeight(body);
  let units = splitSentences(b.runs);
  let k = maxFit(body, b, units);

  if (k === 0 && (empty || free > body.clientHeight * 0.3)) {
    units = splitChars(b.runs);
    k = maxFit(body, b, units);
  }
  if (k === 0) return b;

  const head = blockEl({ ...b, runs: units.slice(0, k).flat() });
  head.partial = true;
  body.append(head);
  const rest = trimStart(units.slice(k).flat());
  return rest.length ? { ...b, runs: rest, cont: true } : null;
}

function maxFit(body, b, units) {
  let lo = 0;
  let hi = units.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const node = blockEl({ ...b, runs: units.slice(0, mid).flat() });
    body.append(node);
    const ok = !overflows(body);
    node.remove();
    if (ok) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function usedHeight(body) {
  const last = body.lastElementChild;
  if (!last) return 0;
  return last.getBoundingClientRect().bottom - body.getBoundingClientRect().top;
}

function overflows(body) {
  return body.scrollHeight > body.clientHeight + 1;
}

function trimStart(runs) {
  const out = runs.map((r) => ({ ...r }));
  while (out.length && !out[0].t.trimStart()) out.shift();
  if (out.length) out[0].t = out[0].t.trimStart();
  return out;
}

// ---------- 收尾：页码、末行孤字、空页脚 ----------

function finish(pages, ctx) {
  const n = pages.length;
  pages.forEach((p, i) => {
    if (n > 1) p.pager.textContent = `${i + 1} / ${n}`;
    else p.pager.remove();
    if (p.footEmpty && n === 1) p.foot.remove();

    const fixed = [...p.body.querySelectorAll('.p, .q, .li .tx')].filter(fixLastLine);
    if (!ctx.long && overflows(p.body)) fixed.forEach((e) => (e.style.paddingRight = ''));
  });
}

// 一段的最后一行只剩一两个字时，给段落加右内边距，让它在别处断行。字不改。
function fixLastLine(node) {
  const fs = parseFloat(getComputedStyle(node).fontSize);
  const min = fs * 3.5;
  const w = lastLineWidth(node, fs);
  if (w >= min) return false;
  for (let em = 0.5; em <= 3; em += 0.5) {
    node.style.paddingRight = `${em * fs}px`;
    if (lastLineWidth(node, fs) >= min) return true;
  }
  node.style.paddingRight = '';
  return false;
}

function lastLineWidth(node, fs) {
  const rects = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    range.selectNodeContents(walker.currentNode);
    for (const r of range.getClientRects()) if (r.width > 0) rects.push(r);
  }
  if (!rects.length) return Infinity;
  const tops = rects.map((r) => r.top);
  const maxTop = Math.max(...tops);
  if (maxTop - Math.min(...tops) < fs * 0.5) return Infinity; // 只有一行
  return rects.filter((r) => maxTop - r.top < fs * 0.5).reduce((s, r) => s + r.width, 0);
}

// ---------- 封面 ----------

function addCover(ctx, title, len) {
  const page = addCard(ctx);
  page.el.classList.add('is-cover');
  // 正文页可能会被 grow() 统一放大，封面不跟着变，字号只看用户选的大小。
  page.el.style.setProperty('--fs-scale', FONT_SCALES[ctx.spec.fontSize].scale);
  page.pager.remove();
  const box = el('div', 'cover');
  const t = el('h1', 'cover-title', title);
  t.classList.add(len <= 8 ? 'is-short' : len > 18 ? 'is-long' : 'is-mid');
  box.append(el('span', 'cover-rule'), t);
  page.body.append(box);
  return page;
}

// 短标题（8 个字以内）尽量一行放下，最多缩到 80%；任何标题放不下时逐步缩小，最多缩到 60%。
function finishCover(page) {
  if (page.footEmpty) page.foot.remove();
  const t = page.body.querySelector('.cover-title');
  const lines = () => Math.round(t.clientHeight / parseFloat(getComputedStyle(t).lineHeight));
  const shrink = (k) => (t.style.fontSize = `calc(var(--cover-fs) * ${k.toFixed(2)})`);
  let k = 1;
  if (t.classList.contains('is-short')) {
    while (lines() > 1 && k > 0.8) shrink((k -= 0.04));
    if (lines() > 1) shrink((k = 1));
  }
  while (overflows(page.body) && k > 0.6) shrink((k -= 0.05));
}

// ---------- DOM ----------

function addCard(ctx) {
  const { spec, tpl } = ctx;
  const card = el('section', ctx.long ? 'card is-long' : 'card');
  const head = el('header', 'card-head');
  const body = el('div', 'card-body');
  const foot = el('footer', 'card-foot');
  const pager = el('span', 'pager');

  const headItems = tpl.head.map((k) => slot(k, spec, tpl)).filter(Boolean);
  const footItems = tpl.foot.map((k) => slot(k, spec, tpl)).filter(Boolean);

  head.append(...headItems);
  const [first, ...more] = footItems;
  if (first) foot.append(first);
  const right = el('div', 'foot-right');
  right.append(...more, pager);
  foot.append(right);

  if (headItems.length) card.append(head);
  card.append(body, foot);

  const wm = spec.show.watermark && spec.profile.watermark.trim();
  if (wm) card.append(el('div', 'watermark', [{ t: wm }]));

  stage.append(card);
  return { el: card, body, foot, pager, footEmpty: !footItems.length };
}

function slot(key, spec, tpl) {
  const { profile, show } = spec;
  if (key === 'who') {
    const name = show.name && profile.name.trim();
    const avatar = show.avatar && profile.avatar;
    if (!name && !avatar) return null;
    const who = el('div', 'who');
    if (avatar) {
      const img = document.createElement('img');
      img.className = 'avatar';
      img.src = avatar;
      who.append(img);
    }
    if (name) who.append(el('span', 'name', [{ t: name }]));
    return who;
  }
  if (key === 'date') return show.date ? el('span', 'date', [{ t: tpl.date(profile.date) }]) : null;
  if (key === 'source') {
    const s = (spec.source || '').trim();
    if (!s) return null;
    // 来源是网址时做成链接：图片里看不出区别，导出的 PDF 里可以点。
    if (!/^https?:\/\/\S+$/i.test(s)) return el('span', 'source', [{ t: s }]);
    const a = el('a', 'source', [{ t: s }]);
    a.href = s;
    return a;
  }
  return null;
}

function blockEl(b) {
  let node;
  if (b.type === 'hr') node = el('div', 'hr');
  else if (b.type === 'li') {
    node = el('div', 'li');
    const mk = el('span', b.n == null ? 'mk dot' : 'mk');
    if (b.cont) mk.classList.remove('dot');
    else if (b.n != null) mk.textContent = `${b.n}.`;
    node.append(mk, el('span', 'tx', b.runs));
  } else node = el(b.type === 'h' ? 'h2' : 'p', b.type, b.runs);
  node.block = b;
  return node;
}

function el(tag, cls, runs) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  for (const r of runs || []) {
    if (r.b) {
      const s = document.createElement('strong');
      s.textContent = r.t;
      node.append(s);
    } else node.append(r.t);
  }
  if (runs?.length) squeeze(node);
  return node;
}

// 标点挤压：两个全角标点挨在一起时，挤掉前一个的半个字宽。
// 简体字形里，句读、冒号、闭引号的字在左半边，右半边是空的；开引号、开括号的字在右半边。
// 所以「闭 + 闭 / 闭 + 开 / 开 + 开」都可以收掉前一个字右边的半格，不会压到字。
// 段首的开引号、开括号左边也是空的，往左收半格，让字和正文左边对齐。
// 浏览器的 text-spacing-trim 依赖字体特性，切片后的字体上不可靠，这里自己做（cards.css 里关掉了浏览器的）。
// 只挤真正全角的标点：有的字体（比如今楷）引号本来就是窄的，再挤就会压到字，所以排版前先按当前模板的字体量一遍。
const CLOSE = new Set('，。、：；）】》」』”’〕〉');
const OPEN = new Set('（【《「『“‘〔〈');
let wide = new Set();

function measurePunct() {
  const probe = el('section', 'card');
  stage.append(probe);
  const family = getComputedStyle(probe).fontFamily;
  probe.remove();
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `400 100px ${family}`;
  wide = new Set([...CLOSE, ...OPEN].filter((c) => ctx.measureText(c).width >= 90));
}

function squeeze(root) {
  const chars = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode;
    for (let i = 0; i < t.data.length; i++) chars.push([t, i]);
  }
  const marks = new Map();
  const mark = (t, i, cls) => {
    if (!marks.has(t)) marks.set(t, []);
    marks.get(t).push([i, cls]);
  };
  const first = chars.length && chars[0][0].data[chars[0][1]];
  if (OPEN.has(first) && wide.has(first)) mark(...chars[0], 'sq-start');
  for (let k = 0; k < chars.length - 1; k++) {
    const [t, i] = chars[k];
    const c = t.data[i];
    const n = chars[k + 1][0].data[chars[k + 1][1]];
    // 闭 + 标点：收前一个右边的空半格，要求前一个是全角；开 + 开：后一个的左半格是空的，要求后一个是全角。
    const closePair = CLOSE.has(c) && wide.has(c) && (CLOSE.has(n) || OPEN.has(n));
    const openPair = OPEN.has(c) && OPEN.has(n) && wide.has(n);
    if (closePair || openPair) mark(t, i, 'sq');
  }
  for (const [t, idx] of marks) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const [i, cls] of idx) {
      if (i < last) {
        frag.lastChild.classList.add(cls); // 段首的开引号后面紧跟另一个开引号：两个都要
        continue;
      }
      if (i > last) frag.append(t.data.slice(last, i));
      const s = document.createElement('span');
      s.className = cls;
      s.textContent = t.data[i];
      frag.append(s);
      last = i + 1;
    }
    if (last < t.data.length) frag.append(t.data.slice(last));
    t.replaceWith(frag);
  }
}

// ---------- 字体与参数 ----------

async function loadFonts(tpl, doc, spec) {
  const text = [
    plain(doc.title),
    ...doc.blocks.map((b) => plain(b.runs || [])),
    spec.profile.name, spec.source, spec.profile.watermark, tpl.date(spec.profile.date),
    '0123456789 /·—',
  ].join('');
  await Promise.all(tpl.fonts.map((f) => document.fonts.load(f, text).catch(() => null)));
  await document.fonts.ready;
}

function plain(runs) {
  return runs.map((r) => r.t).join('');
}

function normalize(input = {}) {
  const spec = {
    ...DEFAULT_SPEC,
    ...input,
    profile: { ...DEFAULT_SPEC.profile, ...(input.profile || {}) },
    show: { ...DEFAULT_SPEC.show, ...(input.show || {}) },
  };
  // 旧版本把来源放在 profile 里，show.source 可以关掉它。
  if (input.source == null && input.profile?.source) spec.source = input.show?.source === false ? '' : input.profile.source;
  if (!TEMPLATES[spec.template]) spec.template = DEFAULT_SPEC.template;
  if (!TEMPLATES[spec.template].palettes[spec.palette]) spec.palette = Object.keys(TEMPLATES[spec.template].palettes)[0];
  if (!SIZES[spec.size]) spec.size = DEFAULT_SPEC.size;
  if (!FONT_SCALES[spec.fontSize]) spec.fontSize = DEFAULT_SPEC.fontSize;
  return spec;
}

// ---------- 和外面通信 ----------

const ready = new Promise((r) => (document.readyState === 'complete' ? r() : addEventListener('load', r)));
window.pianzhi = { ready, render: renderCards };

ready.then(() => {
  if (isExport || parent === window) return;
  addEventListener('message', async (e) => {
    // 外层把预览缩小显示，按钮要反向放大，屏幕上看起来才是正常大小。
    if (e.data?.type === 'scale') return document.documentElement.style.setProperty('--ui', 1 / e.data.scale);
    if (e.data?.type === 'flash') return flash(e.data.index, e.data.action, e.data.text);
    if (e.data?.type !== 'render') return;
    const res = await renderCards(e.data.spec);
    if (!res) return;
    parent.postMessage({ type: 'rendered', id: e.data.id, pages: res.pages, long: !SIZES[normalize(e.data.spec).size].h, width: stage.scrollWidth, height: stage.scrollHeight }, '*');
  });
  // 字体晚到、图片解码之后尺寸可能还会变，告诉外层重新排。
  new ResizeObserver(() => parent.postMessage({ type: 'size', width: stage.scrollWidth, height: stage.scrollHeight }, '*')).observe(stage);
  parent.postMessage({ type: 'ready' }, '*');
});
