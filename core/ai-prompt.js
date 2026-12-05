// AI 排版的提示词和输出清理。桌面端主进程在用；以后小程序的服务端也用同一份。
// AI 只负责结构（分页、小标题、要点、重点），美观交给片纸自己的渲染器。

import { SIZES, FONT_SCALES } from './templates.js';

export const AI_MODES = {
  layout: { label: '整理排版', hint: '保留原文，加上结构' },
  condense: { label: '提炼成卡片', hint: '压缩成要点，适合发图' },
  title: { label: '只起标题', hint: '正文不动' },
};

// 每张卡大约放多少字（标准字号、正文为主时），只是给模型一个分页的尺度。
const PAGE_CHARS = { xhs: 220, square: 150, story: 330 };

const SYSTEM = `你是「片纸」的排版编辑。片纸把一段文字排成发到小红书、朋友圈的图片卡片。你的工作是把用户给的原文整理成片纸的标记格式，让它排出来清楚、好读。

片纸的标记（只能用这些）：
- 第一行写 # 标题：整组卡片的大标题，16 个字以内。
- 每行是一段，段与段之间不用空行。
- ## 小标题：一组要点或一个小节的开头。
- **重点**：用强调色标出关键词或关键数字。每段最多一处，全文不超过 6 处，不要整句加粗。
- > 引用：引用别人的话，或一句值得单独停留的金句。
- - 列表 或 1. 编号：并列的要点、有先后的步骤。每条一行，尽量短。
- ---：同一张卡里换话题时的分隔线。
- ===：单独一行，从这里换到下一张卡。

排版原则：
- 一张卡只讲一件事，话题转换的地方换页。
- 能拆成要点的拆成列表，有先后顺序的用编号。
- 长段落拆短，每段两三句。
- 不用表格、代码块、链接、图片、emoji，也不用上面没列出的 Markdown 写法。
- 原文里的事实、数字、引语保持原样，不编造任何内容。

只输出排好的正文，不要解释，不要用代码块包起来。`;

const TITLE_SYSTEM = `你给图片卡片起标题。标题 16 个字以内，具体、有信息量，说出这段文字最核心的意思；不标题党，不用感叹号，不以标点结尾。只输出标题本身，不加引号，不加任何解释。`;

const INSTRUCTIONS = {
  layout: '保留原文的措辞，只调整结构：分段、分页，加上小标题、列表和重点，修正明显的错别字和标点。可以删掉重复的话和口水话，但不改写观点。',
  condense: '把原文提炼成适合做卡片的版本：只留最重要的观点和信息，长句改短，总字数压到原文的一半左右（原文本来就短就不用压）。保持原作者的口吻。',
};

function pageHint(size, fontSize) {
  if (size === 'long') return '这次排成一张长图，不分页：不要写 ===，用小标题或 --- 分节。';
  const scale = FONT_SCALES[fontSize]?.scale || 1;
  const chars = Math.round((PAGE_CHARS[size] || PAGE_CHARS.xhs) / (scale * scale) / 10) * 10;
  const label = SIZES[size]?.label || '小红书';
  return `这次是${label}尺寸，每张大约放 ${chars} 个字；超出的部分片纸会自动接到下一张，所以不用卡着字数，按意思换页就好。`;
}

// 返回 { system, user }，两家接口（Claude、OpenAI 兼容）都能直接用。
export function buildPrompt({ mode = 'layout', title = '', body = '', size = 'xhs', fontSize = 'm' }) {
  const text = [title.trim() && `标题：${title.trim()}`, body.trim()].filter(Boolean).join('\n');
  if (mode === 'title') {
    return { system: TITLE_SYSTEM, user: `<text>\n${text}\n</text>` };
  }
  const titleNote = title.trim()
    ? `原文已经有标题「${title.trim()}」，第一行沿用它（明显不合适时可以改得更好）。`
    : '原文没有单独的标题，请起一个，写在第一行。';
  return {
    system: SYSTEM,
    user: [INSTRUCTIONS[mode] || INSTRUCTIONS.layout, pageHint(size, fontSize), titleNote, '', '<text>', body.trim(), '</text>'].join('\n'),
  };
}

// 模型偶尔会包一层代码块、空很多行，或者在标题前后加引号。清理后拆成标题和正文。
export function cleanOutput(raw, mode = 'layout') {
  let text = String(raw || '').replace(/\r\n?/g, '\n').trim();
  text = text.replace(/^```[\w-]*\n([\s\S]*?)\n?```$/, '$1').trim();
  if (mode === 'title') {
    const line = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
    return { title: line.replace(/^#+\s*/, '').replace(/^(标题[:：])\s*/, '').replace(/^[「“"'《]+|[」”"'》]+$/g, '').replace(/[。，、；：！？.!?,;:]+$/, '').trim() };
  }
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
  let title = '';
  const first = lines.findIndex((l) => l.trim());
  const m = first >= 0 && /^#\s+(.+)$/.exec(lines[first].trim());
  if (m) {
    title = m[1].replace(/\*\*/g, '').trim();
    lines.splice(0, first + 1);
  }
  const body = lines.join('\n').replace(/\n{2,}/g, '\n').trim();
  return { title, body };
}
