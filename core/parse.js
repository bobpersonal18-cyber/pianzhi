// 把用户贴进来的纯文本变成块。规则刻意保持很少：
//   每一行是一段（中文写作里单换行就是分段）
//   # 标题      ## 小标题      > 引用      - 列表      1. 有序列表      --- 分隔
//   === 换页（单独一行）
//   **重点**    用强调色标出

export function parseText(title, body) {
  const blocks = [];
  let heading = (title || '').trim();
  const lines = (body || '').replace(/\r\n?/g, '\n').split('\n');

  for (const raw of lines) {
    const line = collapseCjkSpaces(raw.trim());
    if (!line) continue;

    let m;
    if ((m = /^#\s+(.+)$/.exec(line)) && !heading && !blocks.length) {
      heading = m[1];
    } else if ((m = /^#{1,3}\s+(.+)$/.exec(line))) {
      blocks.push({ type: 'h', runs: parseInline(m[1]) });
    } else if (/^(={3,}|＝{3,})$/.test(line)) {
      blocks.push({ type: 'break' });
    } else if (/^(-{3,}|\*{3,}|—{2,}|_{3,})$/.test(line)) {
      blocks.push({ type: 'hr' });
    } else if ((m = /^[>》]\s?(.*)$/.exec(line))) {
      blocks.push({ type: 'q', runs: parseInline(m[1]) });
    } else if ((m = /^[-*•·]\s+(.+)$/.exec(line))) {
      blocks.push({ type: 'li', runs: parseInline(m[1]) });
    } else if ((m = /^(\d{1,2})[.、)）]\s*(.+)$/.exec(line))) {
      blocks.push({ type: 'li', n: +m[1], runs: parseInline(m[2]) });
    } else {
      blocks.push({ type: 'p', runs: parseInline(line) });
    }
  }
  return { title: parseInline(heading), blocks };
}

// 中文之间的空格多半是从 Markdown 或别的软件带过来的（比如 "**重点** 后文"），去掉。
// 中英文之间的间距交给 CSS 的 text-autospace。
const CJK = '[\\u3000-\\u303f\\u3400-\\u9fff\\uff00-\\uffef]';
const CJK_GAP = new RegExp(`(${CJK})(\\*\\*)?[ \\t]+(\\*\\*)?(?=${CJK})`, 'g');

function collapseCjkSpaces(s) {
  return s.replace(CJK_GAP, '$1$2$3');
}

export function parseInline(s) {
  const runs = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) runs.push({ t: s.slice(last, m.index) });
    runs.push({ t: m[1], b: true });
    last = re.lastIndex;
  }
  if (last < s.length) runs.push({ t: s.slice(last) });
  return runs;
}

// 断句：分页时一段放不下，优先在句末断开，而不是在句子中间。
// 返回句子数组，每个句子是一组 run（一句话里可能有一半是重点）。
const PIECE = /[^。！？!?；;…]*(?:[。！？!?；;…]+[」』”’）)]*|$)/g;
const ENDS = /[。！？!?；;…][」』”’）)]*$/;

export function splitSentences(runs) {
  const out = [];
  let cur = [];
  for (const run of runs) {
    for (const piece of run.t.match(PIECE) || []) {
      if (!piece) continue;
      cur.push({ t: piece, b: run.b });
      if (ENDS.test(piece)) { out.push(cur); cur = []; }
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

// 实在一句都放不下时，退到按字断开。
export function splitChars(runs) {
  const out = [];
  for (const run of runs) for (const ch of run.t) out.push([{ t: ch, b: run.b }]);
  return out;
}
