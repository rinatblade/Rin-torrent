'use strict';
const { parseRutor } = require('../src/engine/providers');
const { parseGeneric, discoverFormTemplate } = require('../src/engine/custom');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
async function get(url, headers = {}, ms = 20000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'ru', ...headers }, redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || '';
    const cs = (/charset=([\w-]+)/i.exec(ct) || [])[1] || (/charset=["']?([\w-]+)/i.exec(buf.subarray(0, 4000).toString('latin1')) || [])[1] || 'utf-8';
    let text; try { text = new TextDecoder(cs).decode(buf); } catch { text = buf.toString('utf8'); }
    return { status: r.status, url: r.url, ct, len: buf.length, text, server: r.headers.get('server') || '' };
  } catch (e) { return { status: 'ERR ' + e.message + (e.cause ? ' / ' + e.cause.code : ''), url, text: '', len: 0, ct: '' }; } finally { clearTimeout(t); }
}
const short = (s, n = 220) => String(s).replace(/\s+/g, ' ').slice(0, n);

(async () => {
  console.log('===== ЧАСТЬ 1: ПОСТЕРЫ =====');
  for (const cat of [1, 5, 4, 16]) {
    const r = await get(`https://rutor.info/browse/0/${cat}/0/0`);
    const items = parseRutor(r.text, 'rutor.info').filter((i) => /\((2025|2026)\)/.test(i.title)).slice(0, 4);
    console.log(`P cat ${cat}: страница ${r.status}, подходящих ${items.length}`);
    for (const it of items) {
      const d = await get(it.pageUrl);
      const i = d.text.indexOf('id="details"');
      const imgs = [...d.text.slice(i >= 0 ? i : 0, (i >= 0 ? i : 0) + 8000).matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]).slice(0, 3);
      console.log(`  - ${short(it.title, 70)} | страница ${d.status} | details=${i >= 0}`);
      imgs.forEach((t) => console.log('      IMG', short(t, 200)));
      const first = (imgs[0] && /src=["']([^"']+)/i.exec(imgs[0])) ? /src=["']([^"']+)/i.exec(imgs[0])[1] : '';
      if (first && /^https?:/i.test(first)) {
        for (const [label, h] of [['без Referer', {}], ['Referer rutor', { Referer: 'https://rutor.info/' }], ['Referer file', { Referer: 'file:///' }]]) {
          const im = await get(first, h, 15000);
          console.log(`      ${label}: ${im.status} ${im.ct} ${im.len} байт -> ${short(im.url, 90)}`);
        }
      }
    }
  }

  console.log('\n===== ЧАСТЬ 2: САЙТЫ =====');
  const sites = [
    ['gtorrent', 'https://gtorrent.club/', 'matrix'],
    ['fast-torrent', 'http://fast-torrent.ru/', 'матрица'],
    ['torrent-games', 'https://torrent-games.games/', 'gta'],
    ['rutracker', 'http://rutracker.org/', 'matrix'],
  ];
  for (const [name, home, q] of sites) {
    console.log(`\n##### ${name} ${home}`);
    const h = await get(home);
    console.log(`HOME: ${h.status} ${h.ct} ${h.len} байт, server=${h.server}, итоговый адрес ${h.url}`);
    const title = (/<title>([\s\S]*?)<\/title>/i.exec(h.text) || [])[1];
    console.log('TITLE:', short(title || '', 120));
    console.log('Признаки защиты:', /cloudflare|cf-chl|just a moment|captcha|ddos-guard|checking your browser/i.test(h.text) ? 'ЕСТЬ' : 'нет');
    const form = discoverFormTemplate(h.text, h.url);
    console.log('Форма поиска:', form);
    const forms = [...h.text.matchAll(/<form\b[^>]*>/gi)].slice(0, 4).map((m) => short(m[0], 160));
    forms.forEach((f) => console.log('  FORM', f));
    const inputs = [...h.text.matchAll(/<input\b[^>]*name=["'][^"']*(?:search|story|q|nm|query|keywords)[^"']*["'][^>]*>/gi)].slice(0, 4).map((m) => short(m[0], 200));
    inputs.forEach((f) => console.log('  INPUT', f));
    const base = new URL(h.url);
    const candidates = [];
    if (form) candidates.push(form.replace('{q}', encodeURIComponent(q)));
    const extra = {
      gtorrent: [`${base.origin}/index.php?do=search&subaction=search&story=${encodeURIComponent(q)}`, `${base.origin}/?s=${encodeURIComponent(q)}`],
      'fast-torrent': [`${base.origin}/search/${encodeURIComponent(q)}`, `${base.origin}/?search=${encodeURIComponent(q)}`],
      'torrent-games': [`${base.origin}/?s=${encodeURIComponent(q)}`, `${base.origin}/index.php?do=search&subaction=search&story=${encodeURIComponent(q)}`],
      rutracker: [`${base.origin}/forum/tracker.php?nm=${encodeURIComponent(q)}`],
    }[name] || [];
    candidates.push(...extra);
    for (const u of [...new Set(candidates)].slice(0, 4)) {
      const s = await get(u);
      const items = parseGeneric(s.text, s.url, name);
      console.log(`SEARCH ${u}\n   -> ${s.status} ${s.len} байт, итог ${short(s.url, 100)}, разобрано ${items.length}`);
      items.slice(0, 4).forEach((i) => console.log('     *', short(i.title, 80), '|', (i.size / 1048576).toFixed(0) + ' МБ', '| сиды', i.seeds, '| magnet', !!i.magnet, '| torrent', !!i.torrentUrl, '| page', short(i.pageUrl, 60)));
      if (!items.length && s.text) {
        const loginish = /login_username|name=["']login|вход|войдите|авториз/i.test(s.text);
        console.log('   вход/авторизация на странице:', loginish, '| title:', short((/<title>([\s\S]*?)<\/title>/i.exec(s.text) || [])[1] || '', 100));
      }
      if (s.text && (items.length === 0 || name === 'rutracker' || name === 'torrent-games')) {
        const m = /<(?:tr|div|article|li)\b[^>]*(?:class=["'][^"']*(?:tor|row|item|result|short|tCenter|hl-tr|film|game|post)[^"']*["'])[^>]*>[\s\S]{0,1400}/i.exec(s.text);
        console.log('   ФРАГМЕНТ РЕЗУЛЬТАТА:', m ? short(m[0], 1300) : 'не найден');
      }
    }
    // фрагмент с постером на главной
    const poster = /<img\b[^>]*src=["'][^"']+\.(?:jpe?g|png|webp)[^"']*["'][^>]*>/i.exec(h.text);
    console.log('IMG на главной:', poster ? short(poster[0], 200) : 'нет');
  }
})().catch((e) => { console.log('ОШИБКА ПРОБЫ', e && e.stack || e); });
