// 准备卡片用的字体，全部本地托管（Google Fonts 在国内访问不稳定，导出也不该依赖外网）。
// npm install 之后自动运行（postinstall）。
//
// 为了让安装包小，所有字体都只保留常用字，并压成 woff2：
//   GB2312 的全部汉字和符号（简体常用字，覆盖日常文本 99.7% 以上）
//   Big5 的常用字（繁体）
//   ASCII、Latin-1、常用标点、全角符号
// 字库里没有的生僻字会退到系统字体显示，不会变成方块。
//
// 1. 思源宋体 / 思源黑体 / Inter：用 Fontsource 的可变字体（一套文件包含所有字重，比每个字重各存一套小得多），
//    逐个切片子集化，复制到 core/fonts/vendor，生成 fonts.css。字体名去掉 Variable 后缀，模板里照常写 'Noto Sans SC'
// 2. 仓耳今楷：fonts-src/ 里有原始 TTF 时，子集化成 core/fonts/*.woff2（生成结果随项目提交，没有原始文件就跳过）

import { readFile, writeFile, mkdir, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'core/fonts/vendor');

const FONTS = ['noto-serif-sc', 'noto-sans-sc', 'inter'];
const TSANGER = ['TsangerJinKai02-W04', 'TsangerJinKai02-W05'];

// 中文里的引号、破折号、省略号要用中文字体的全角字形。模板的字体栈里拉丁字体排在前面（Charter、Inter），
// 这几个字符会被拉丁字体抢走，显得又窄又贴字。所以给中文字体再起一个只覆盖这几个字符的别名，
// 放在字体栈最前面（例如 'Noto Sans SC Punct'）。仓耳今楷的别名写在 cards.css 里。
const PUNCT = new Set([0x2014, 0x2015, 0x2018, 0x2019, 0x201c, 0x201d, 0x2026]);
const PUNCT_ALIAS = { 'noto-sans-sc': 'Noto Sans SC Punct' };

const CHARSET = charset();

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

let css = '/* 由 scripts/fonts.js 生成，不要手改。字体许可：SIL OFL 1.1 */\n';
let kept = 0;
let dropped = 0;
let bytes = 0;
for (const pkg of FONTS) {
  const dir = path.join(ROOT, 'node_modules/@fontsource-variable', pkg);
  const src = await readFile(path.join(dir, 'wght.css'), 'utf8');
  for (const face of src.match(/\/\*[^*]*\*\/\s*@font-face\s*{[^}]*}/g)) {
    const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(face)[1];
    const text = charsIn(/unicode-range:\s*([^;]+);/.exec(face)?.[1]);
    if (!text) {
      dropped++;
      continue;
    }
    const font = await subsetFont(await readFile(path.join(dir, 'files', file)), text, { targetFormat: 'woff2' });
    await writeFile(path.join(OUT, file), font);
    bytes += font.length;
    kept++;
    const out = face
      .replace(/font-family:\s*'([^']+) Variable'/, "font-family: '$1'")
      .replace(/font-display:\s*swap/, 'font-display: block')
      .replace(/src:\s*url\(\.\/files\/([^)]+\.woff2)\)[^;]*;/, `src: url(./vendor/${file}) format('woff2');`);
    css += out + '\n\n';
    const punct = [...text].map((c) => c.codePointAt(0)).filter((c) => PUNCT.has(c));
    if (PUNCT_ALIAS[pkg] && punct.length) {
      css += out
        .replace(/font-family:\s*'[^']+'/, `font-family: '${PUNCT_ALIAS[pkg]}'`)
        .replace(/unicode-range:\s*[^;]+;/, `unicode-range: ${punct.map((c) => `U+${c.toString(16)}`).join(',')};`) + '\n\n';
    }
  }
}
await writeFile(path.join(ROOT, 'core/fonts/fonts.css'), css);
console.log(`fonts: 思源 / Inter 保留 ${kept} 个切片（丢掉 ${dropped} 个用不到的），共 ${mb(bytes)}`);

const allText = [...CHARSET].map((c) => String.fromCodePoint(c)).join('');
for (const name of TSANGER) {
  const src = path.join(ROOT, 'fonts-src', `${name}.ttf`);
  try {
    await access(src);
  } catch {
    console.log(`fonts: 没有 fonts-src/${name}.ttf，沿用 core/fonts/${name}.woff2`);
    continue;
  }
  const font = await subsetFont(await readFile(src), allText, { targetFormat: 'woff2' });
  await writeFile(path.join(ROOT, 'core/fonts', `${name}.woff2`), font);
  console.log(`fonts: ${name} → ${mb(font.length)}`);
}

// ---------- 字符集 ----------

function charset() {
  const set = new Set();
  const add = (a, b = a) => { for (let c = a; c <= b; c++) set.add(c); };
  add(0x20, 0x7e); // ASCII
  add(0xa0, 0xff); // Latin-1
  add(0x2000, 0x206f); // 常用标点
  add(0x3000, 0x303f); // 中日韩符号和标点
  add(0xff00, 0xffef); // 全角
  const decode = (label, rows, cols) => {
    const dec = new TextDecoder(label);
    for (const hi of rows) for (const lo of cols) {
      const c = dec.decode(new Uint8Array([hi, lo]));
      const cp = c.codePointAt(0);
      if ([...c].length === 1 && c !== '�' && !(cp >= 0xe000 && cp <= 0xf8ff)) set.add(cp);
    }
  };
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  decode('gbk', [...range(0xa1, 0xa9), ...range(0xb0, 0xf7)], range(0xa1, 0xfe)); // GB2312
  decode('big5', range(0xa1, 0xc5), [...range(0x40, 0x7e), ...range(0xa1, 0xfe)]); // Big5 符号和常用字
  return set;
}

// 某个切片的 unicode-range 里落在字符集中的字。
function charsIn(ranges) {
  if (!ranges) return '';
  let text = '';
  for (const r of ranges.split(',')) {
    const [a, b = a] = r.trim().replace(/^U\+/i, '').split('-').map((x) => parseInt(x, 16));
    for (let c = a; c <= b; c++) if (CHARSET.has(c)) text += String.fromCodePoint(c);
  }
  return text;
}

function mb(n) {
  return `${(n / 1e6).toFixed(1)}MB`;
}
