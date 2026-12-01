// 模板、配色、尺寸的元数据。编辑器（选项面板）和渲染内核（frame.js）共用这一份。
// 颜色本身写在 cards.css 里，这里只放 UI 需要的色块预览。

export const SIZES = {
  xhs:    { label: '小红书', ratio: '3:4',  w: 1242, h: 1660 },
  square: { label: '朋友圈', ratio: '1:1',  w: 1242, h: 1242 },
  story:  { label: '竖屏',   ratio: '9:16', w: 1242, h: 2208 },
  long:   { label: '长图',   ratio: '自适应', w: 1242, h: null, minH: 1660 },
};

export const FONT_SCALES = {
  s: { label: '小', scale: 0.91 },
  m: { label: '中', scale: 1 },
  l: { label: '大', scale: 1.09 },
};

// head / foot：个人元素放在卡片的哪个位置，以及顺序。
// fonts：排版前必须加载完的字体，否则分页量出来的高度不准。
export const TEMPLATES = {
  paper: {
    name: '纸',
    desc: 'Kami 羊皮纸 · 今楷',
    baseFs: 44,
    head: ['source'],
    foot: ['who', 'date'],
    date: dotDate,
    fonts: ['400 44px TsangerJinKai02', '500 44px TsangerJinKai02', '400 44px "TsangerJinKai02 Punct"', '500 44px "TsangerJinKai02 Punct"'],
    palettes: {
      parchment: { name: '羊皮纸', bg: '#f5f4ed', accent: '#1B365D' },
      ink:       { name: '墨蓝', bg: '#1B365D', accent: '#b9c6d8' },
      olive:     { name: '橄榄', bg: '#2b3326', accent: '#bdb38c' },
      espresso:  { name: '咖啡', bg: '#3a2a20', accent: '#d9b48a' },
      pine:      { name: '松绿', bg: '#1c3a29', accent: '#b5cfa4' },
      teal:      { name: '青碧', bg: '#134857', accent: '#a8d0cf' },
      crimson:   { name: '绛红', bg: '#5a1f17', accent: '#e6bca6' },
      char:      { name: '炭黑', bg: '#1e1d1b', accent: '#d4c4a0' },
    },
  },
  song: {
    name: '宋',
    desc: '书页 · 宋体',
    baseFs: 42,
    head: ['date'],
    foot: ['who', 'source'],
    date: hanDate,
    fonts: ['400 42px "Noto Serif SC"', '600 42px "Noto Serif SC"'],
    palettes: {
      xuan:    { name: '宣纸', bg: '#f8f6f1', accent: '#a33a2b' },
      mi:      { name: '米黄', bg: '#efe9dc', accent: '#8c3b2a' },
      celadon: { name: '青瓷', bg: '#e3e9e3', accent: '#2f6455' },
      mo:      { name: '墨',   bg: '#161514', accent: '#c8a46b' },
    },
  },
  plain: {
    name: '简',
    desc: '留白 · 黑体',
    baseFs: 40,
    head: ['who'],
    foot: ['date', 'source'],
    date: slashDate,
    fonts: ['400 40px "Noto Sans SC"', '600 40px "Noto Sans SC"', '400 40px "Noto Sans SC Punct"', '600 40px "Noto Sans SC Punct"', '400 40px Inter', '600 40px Inter'],
    palettes: {
      white: { name: '白',   bg: '#ffffff', accent: '#f5c518' },
      mist:  { name: '雾灰', bg: '#f3f3f0', accent: '#f5c518' },
      sky:   { name: '雾蓝', bg: '#edf1f5', accent: '#6f97c9' },
      night: { name: '夜',   bg: '#0f0f10', accent: '#ffcc4d' },
    },
  },
};

// PDF 页面：宽度固定 148mm（A5 的宽），高度按卡片比例。
// 卡片仍按 1242px 排版，打印时整体缩放到这个宽度，所以断行、分页和 PNG 完全一样，
// 在预览、Acrobat 里按 100% 打开大小也正合适。尺寸单位是英寸（Electron 和 Puppeteer 都认）。
const PDF_WIDTH_IN = 148 / 25.4;
export function pdfPage(cardWidth, cardHeight) {
  return {
    width: PDF_WIDTH_IN,
    height: (PDF_WIDTH_IN * cardHeight) / cardWidth,
    scale: (PDF_WIDTH_IN * 96) / cardWidth,
  };
}

export const DEFAULT_SPEC = {
  template: 'paper',
  palette: 'parchment',
  size: 'xhs',
  fontSize: 'm',
  cover: false,
  title: '',
  body: '',
  source: '', // 来源跟着每篇内容走（摘自哪里、原文链接），所以不放在 profile 里
  profile: { name: '', avatar: '', date: '', watermark: '' },
  show: { name: true, avatar: true, date: true, watermark: false },
};

function parseDate(s) {
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec((s || '').trim());
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return s && s.trim() ? null : new Date();
}

function pad(n) { return String(n).padStart(2, '0'); }

function dotDate(s) {
  const d = parseDate(s);
  return d ? `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}` : s;
}

function slashDate(s) {
  const d = parseDate(s);
  return d ? `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}` : s;
}

const HAN = '〇一二三四五六七八九';
function hanNum(n) {
  if (n < 10) return HAN[n];
  if (n < 20) return '十' + (n % 10 ? HAN[n % 10] : '');
  return HAN[Math.floor(n / 10)] + '十' + (n % 10 ? HAN[n % 10] : '');
}

function hanDate(s) {
  const d = parseDate(s);
  if (!d) return s;
  const y = String(d.getFullYear()).split('').map((c) => HAN[+c]).join('');
  return `${y}年${hanNum(d.getMonth() + 1)}月${hanNum(d.getDate())}日`;
}
