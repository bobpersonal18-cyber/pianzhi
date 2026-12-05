// AI 排版：调用大模型，把原文整理成片纸的标记格式。
// 不依赖 Electron（fetch 由外面传入：桌面端传 net.fetch，走系统代理；测试时传假的 fetch），方便单独测。
// Claude 走官方 SDK；DeepSeek、通义千问等走 OpenAI 兼容接口。Key 由用户自己填，只存在本机。

import Anthropic, {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
} from '@anthropic-ai/sdk';
import { buildPrompt, cleanOutput } from '../core/ai-prompt.js';

export const PROVIDERS = {
  deepseek: {
    name: 'DeepSeek',
    kind: 'openai',
    baseURL: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    keyURL: 'https://platform.deepseek.com/api_keys',
  },
  claude: {
    name: 'Claude',
    kind: 'anthropic',
    model: 'claude-opus-5-5',
    keyURL: 'https://platform.claude.com/settings/keys',
  },
  qwen: {
    name: '通义千问',
    kind: 'openai',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    keyURL: 'https://bailian.console.aliyun.com/',
  },
  custom: {
    name: '自定义',
    kind: 'openai',
    baseURL: '',
    model: '',
    hint: '任何 OpenAI 兼容接口，比如 Kimi、智谱、硅基流动',
  },
};

const MAX_TOKENS = 32000;

// 带上 .code 方便界面区分（aborted 不当错误显示）。
export class AIError extends Error {
  constructor(message, code = 'error') {
    super(message);
    this.code = code;
  }
}

export function createAI({ fetch }) {
  // conf: { provider, model, baseURL, key }
  function resolve(conf) {
    const p = PROVIDERS[conf.provider];
    if (!p) throw new AIError('没有这个服务，去 AI 设置里重新选一下', 'config');
    const model = (conf.model || p.model || '').trim();
    const baseURL = normalizeBase(p.kind === 'openai' ? conf.baseURL || p.baseURL : '');
    if (!conf.key) throw new AIError(`还没有填 ${p.name} 的 API Key`, 'nokey');
    if (!model) throw new AIError('还没有填模型名', 'config');
    if (p.kind === 'openai' && !baseURL) throw new AIError('还没有填接口地址', 'config');
    return { ...p, id: conf.provider, model, baseURL, key: conf.key.trim() };
  }

  // 排版一次。onText(delta) 流式回调；onReset() 表示前面收到的字作废（Claude 换备用模型时会发生）。
  async function run(conf, req, { signal, onText = () => {}, onReset = () => {} } = {}) {
    const p = resolve(conf);
    const { system, user } = buildPrompt(req);
    try {
      const raw = p.kind === 'anthropic'
        ? await claudeStream(p, system, user, { signal, onText, onReset })
        : await openaiStream(p, system, user, { signal, onText });
      const out = cleanOutput(raw, req.mode);
      if (req.mode === 'title' ? !out.title : !out.body && !out.title) throw new AIError('模型没有返回内容，换个模型再试试', 'empty');
      return out;
    } catch (err) {
      throw friendly(err, p);
    }
  }

  // 测试：发一句很短的话，能回就算通。
  async function test(conf) {
    const p = resolve(conf);
    try {
      if (p.kind === 'anthropic') {
        await claudeCall(p, { max_tokens: 64, messages: [{ role: 'user', content: '回复「好」' }] });
      } else {
        await openaiFetch(p, '/chat/completions', {
          method: 'POST',
          body: { model: p.model, max_tokens: 8, messages: [{ role: 'user', content: '回复「好」' }] },
        });
      }
      return { ok: true, model: p.model };
    } catch (err) {
      throw friendly(err, p);
    }
  }

  // 获取可用的模型名（模型改名很快，让用户自己选）。
  async function listModels(conf) {
    const p = resolve({ ...conf, model: conf.model || 'x' });
    try {
      if (p.kind === 'anthropic') {
        const ids = [];
        for await (const m of client(p).models.list()) ids.push(m.id);
        return ids;
      }
      const data = await (await openaiFetch(p, '/models', { method: 'GET' })).json();
      return (data.data || []).map((m) => m.id).filter(Boolean).sort();
    } catch (err) {
      throw friendly(err, p);
    }
  }

  // ---------- Claude ----------

  function client(p) {
    return new Anthropic({ apiKey: p.key, fetch, maxRetries: 1, timeout: 180_000 });
  }

  // 新模型支持服务端备用模型（被安全策略拒绝时自动换一个继续）和 effort；
  // 老模型不认这些参数会回 400，那就去掉重试一次。
  function extras(model) {
    const out = {};
    if (/^claude-(opus|sonnet|fable|haiku)-5/.test(model)) out.output_config = { effort: 'low' };
    if (/^claude-(opus-5|sonnet-5-5|fable-5)/.test(model)) {
      out.betas = ['server-side-fallback-2026-07-01'];
      out.fallbacks = 'default';
    }
    return out;
  }

  async function withExtrasRetry(p, fn) {
    const ex = extras(p.model);
    try {
      return await fn(ex);
    } catch (err) {
      if (err instanceof BadRequestError && Object.keys(ex).length) return fn({});
      throw err;
    }
  }

  function claudeCall(p, params) {
    return withExtrasRetry(p, (ex) => client(p).beta.messages.create({ model: p.model, ...ex, ...params }));
  }

  async function claudeStream(p, system, user, { signal, onText, onReset }) {
    const msg = await withExtrasRetry(p, async (ex) => {
      const stream = client(p).beta.messages.stream(
        { model: p.model, max_tokens: MAX_TOKENS, system, messages: [{ role: 'user', content: user }], ...ex },
        { signal },
      );
      stream.on('text', (delta) => onText(delta));
      stream.on('streamEvent', (ev) => {
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'fallback') onReset();
      });
      return stream.finalMessage();
    });
    if (msg.stop_reason === 'refusal') throw new AIError('模型拒绝处理这段内容，换个说法或换个模型试试', 'refusal');
    // 换过备用模型时，只取最后一次接手之后的文字。
    const last = msg.content.findLastIndex((b) => b.type === 'fallback');
    return msg.content.slice(last + 1).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }

  // ---------- OpenAI 兼容 ----------

  async function openaiFetch(p, path, { method, body, signal }) {
    const res = await fetch(p.baseURL + path, {
      method,
      headers: { Authorization: `Bearer ${p.key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    if (!res.ok) {
      let detail = '';
      try { detail = await res.text(); } catch {}
      throw new HttpError(res.status, detail);
    }
    return res;
  }

  async function openaiStream(p, system, user, { signal, onText }) {
    const res = await openaiFetch(p, '/chat/completions', {
      method: 'POST',
      signal,
      body: {
        model: p.model,
        stream: true,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      },
    });
    let text = '';
    let buf = '';
    const decoder = new TextDecoder();
    const handle = (line) => {
      line = line.trim();
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') return;
      let json;
      try { json = JSON.parse(data); } catch { return; }
      if (json.error) throw new HttpError(json.error.code === 'insufficient_quota' ? 402 : 500, JSON.stringify(json.error));
      // 只要正文；思考过程（reasoning_content）不要
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) {
        text += delta;
        onText(delta);
      }
    };
    for await (const chunk of res.body) {
      signal?.throwIfAborted(); // 有的 fetch 实现中断后还会把缓冲里的数据吐完
      buf += decoder.decode(chunk, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      lines.forEach(handle);
    }
    handle(buf + decoder.decode());
    return text;
  }

  return { run, test, listModels };
}

class HttpError extends Error {
  constructor(status, detail) {
    super(`HTTP ${status} ${detail}`.slice(0, 500));
    this.status = status;
    this.detail = detail || '';
  }
}

function normalizeBase(url) {
  return (url || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

// 把各家五花八门的报错翻成能照着做的话。
export function friendly(err, p) {
  if (err instanceof AIError) return err;
  const name = p?.name || '模型服务';
  if (err instanceof APIUserAbortError || err?.name === 'AbortError') return new AIError('已停止', 'aborted');

  const status = err instanceof APIError ? err.status : err?.status;
  const text = `${err?.detail || ''} ${err?.message || ''}`;
  if (err instanceof AuthenticationError || err instanceof PermissionDeniedError || status === 401 || status === 403) {
    return new AIError(`${name} 的 API Key 不对或已失效，去 AI 设置里重新填`, 'auth');
  }
  if (err instanceof PaymentRequiredError || status === 402 || /insufficient|balance|余额|quota|arrear/i.test(text)) {
    return new AIError(`${name} 账户余额不足，充值后再试`, 'balance');
  }
  if (err instanceof NotFoundError || status === 404 || /model.{0,40}(not exist|not found|does not exist)|模型不存在/i.test(text)) {
    return new AIError(`找不到模型「${p?.model || ''}」，可能已改名；在 AI 设置里点「获取」看看能用哪些`, 'model');
  }
  if (err instanceof RateLimitError || status === 429) return new AIError('请求太频繁或额度用完了，稍等一会儿再试', 'rate');
  if (status === 400) return new AIError(`${name} 拒绝了这次请求：${shortDetail(text)}`, 'bad');
  if (status >= 500) return new AIError(`${name} 暂时繁忙，稍后再试`, 'busy');
  if (err instanceof APIConnectionError || /fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|ERR_|network|socket|timed? ?out/i.test(text)) {
    return new AIError(`连不上 ${name}，检查一下网络或代理`, 'network');
  }
  return new AIError(`AI 出错了：${shortDetail(text)}`, 'error');
}

function shortDetail(text) {
  const m = /"message"\s*:\s*"([^"]+)"/.exec(text);
  return (m ? m[1] : text.replace(/^HTTP \d+\s*/, '')).trim().slice(0, 120) || '未知错误';
}
