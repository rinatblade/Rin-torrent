'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function sniffCharset(buf) {
  const head = buf.subarray(0, 3000).toString('latin1');
  const m = /charset\s*=\s*["']?([\w-]+)/i.exec(head);
  return m ? m[1] : '';
}

async function getText(ctx, url, { timeout = 12000, headers = {} } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await ctx.fetch(url, {
      signal: ctl.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.8', ...headers },
    });
    if (!res.ok) {
      // Cloudflare / вход: пробуем встроенный браузер (если приложение его даёт)
      if ([401, 403, 429, 503].includes(res.status) && ctx.browserGet) return await ctx.browserGet(url);
      throw new Error('HTTP ' + res.status);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    const cs = (/charset=([\w-]+)/i.exec(ct) || [])[1] || sniffCharset(buf) || 'utf-8';
    try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { UA, getText };
