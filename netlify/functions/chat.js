/* ============================================================
   Netlify Function: DeepSeek chat proxy（星图问答的大模型代理）
   - 密钥只存在 Netlify 站点环境变量 DEEPSEEK_API_KEY，不进入任何静态文件与仓库
   - 可选 DEEPSEEK_MODEL（默认 deepseek-chat）
   - GET  /.netlify/functions/chat  → { ok, provider, model } 供前端探测是否可用
   - POST /.netlify/functions/chat  body: { messages: [{role, content}] }
         → { choices: [{ message: { role: 'assistant', content } }], model, usage }
   - 只允许本站 / GitHub Pages / 本地调试来源跨域调用
   ============================================================ */
'use strict';

const API_URL = 'https://api.deepseek.com/chat/completions';
const DEFAULT_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const MAX_BODY = 48 * 1024;        // 请求体上限 48KB
const MAX_MESSAGES = 12;           // 最多 12 条消息
const MAX_TOTAL_CHARS = 30000;     // 全部消息字符上限
const MAX_TOKENS = 720;            // 回答长度上限

function originAllowed(origin) {
  if (!origin) return true; // 非浏览器调用（curl / 测试）
  if (/^https:\/\/(arch-master-atlas\.netlify\.app|archai-han\.github\.io)$/.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
}

function corsHeaders(origin) {
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400'
  };
  if (origin) h['Access-Control-Allow-Origin'] = origin;
  if (origin) h['Vary'] = 'Origin';
  return h;
}

function reply(statusCode, obj, origin) {
  return {
    statusCode,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, corsHeaders(origin)),
    body: JSON.stringify(obj)
  };
}

function sanitizeMessages(input) {
  if (!Array.isArray(input)) return null;
  const out = [];
  let chars = 0;
  for (const m of input.slice(-MAX_MESSAGES)) {
    if (!m || typeof m.content !== 'string') continue;
    const role = (m.role === 'system' || m.role === 'assistant') ? m.role : 'user';
    const content = m.content.trim();
    if (!content) continue;
    chars += content.length;
    if (chars > MAX_TOTAL_CHARS) return null;
    out.push({ role, content });
  }
  return out.length ? out : null;
}

exports.handler = async function (event) {
  const headers = event.headers || {};
  const origin = headers.origin || headers.Origin || '';
  const method = (event.httpMethod || 'GET').toUpperCase();

  if (!originAllowed(origin)) {
    return { statusCode: 403, headers: corsHeaders(''), body: JSON.stringify({ ok: false, error: { message: 'origin not allowed' } }) };
  }
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(origin), body: '' };
  }
  if (method === 'GET') {
    return reply(200, { ok: true, provider: 'deepseek', model: DEFAULT_MODEL }, origin);
  }
  if (method !== 'POST') {
    return reply(405, { ok: false, error: { message: 'method not allowed' } }, origin);
  }

  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) {
    return reply(503, { error: { message: '服务端未配置 DEEPSEEK_API_KEY' } }, origin);
  }

  const rawBody = event.isBase64Encoded && event.body ? Buffer.from(event.body, 'base64').toString('utf8') : (event.body || '');
  if (rawBody.length > MAX_BODY) {
    return reply(413, { error: { message: '请求内容过长' } }, origin);
  }
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch (e) {
    return reply(400, { error: { message: '请求体不是合法 JSON' } }, origin);
  }
  const messages = sanitizeMessages(payload && payload.messages);
  if (!messages) {
    return reply(400, { error: { message: 'messages 不能为空或过长' } }, origin);
  }

  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key
      },
      body: JSON.stringify({
        model: DEFAULT_MODEL,
        messages,
        temperature: 0.35,
        max_tokens: MAX_TOKENS,
        stream: false
      })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (data && data.error && data.error.message) || ('DeepSeek HTTP ' + res.status);
      return reply(502, { error: { message: String(msg).slice(0, 200) } }, origin);
    }
    const choice = data && data.choices && data.choices[0];
    const content = choice && choice.message && choice.message.content;
    if (!content) {
      return reply(502, { error: { message: 'DeepSeek 未返回有效内容' } }, origin);
    }
    return reply(200, {
      id: data.id,
      model: data.model || DEFAULT_MODEL,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: choice.finish_reason || 'stop' }],
      usage: data.usage || null
    }, origin);
  } catch (e) {
    return reply(502, { error: { message: '调用 DeepSeek 失败：' + String((e && e.message) || e).slice(0, 120) } }, origin);
  }
};
