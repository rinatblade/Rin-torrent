'use strict';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
async function get(url, headers = {}, ms = 25000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'ru', ...headers }, redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || '';
    const cs = (/charset=([\w-]+)/i.exec(ct) || [])[1] || (/charset=["']?([\w-]+)/i.exec(buf.subarray(0, 4000).toString('latin1')) || [])[1] || 'utf-8';
    let text; try { text = new TextDecoder(cs).decode(buf); } catch { text = buf.toString('utf8'); }
    return { status: r.status, url: r.url, ct, len: buf.length, text, headers: Object.fromEntries(r.headers) };
  } catch (e) { return { status: 'ERR ' + e.message, url, text: '', len: 0, ct: '' }; } finally { clearTimeout(t); }
}
const short = (s, n = 220) => String(s).replace(/\s+/g, ' ').slice(0, n);
const anchors = (html, base) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => {
  const href = (/href=["']([^"']*)["']/i.exec(m[1]) || [])[1] || '';
  let abs = ''; try { abs = new URL(href.replace(/&amp;/g, '&'), base).href; } catch { /* */ }
  return { href: abs, attrs: m[1], text: m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() };
});

(async () => {
  console.log('===== FAST-TORRENT: поиск keyword =====');
  const s = await get('http://fast-torrent.ru/search/?keyword=' + encodeURIComponent('матрица'));
  console.log('SEARCH:', s.status, s.len, 'итог', s.url);
  const body = s.text.slice(s.text.indexOf('<body'));
  const seg = {};
  for (const a of anchors(body, s.url)) { try { const p = new URL(a.href).pathname.split('/')[1]; seg[p] = (seg[p] || 0) + 1; } catch { /* */ } }
  console.log('первые сегменты ссылок:', JSON.stringify(seg));
  const firstFilm = anchors(body, s.url).find((a) => /fast-torrent\.ru\/(film|serial|cartoon|anime|tv|show)[^\/]*\/[^\/]+\/?$/i.test(a.href) || /\/(film|serial)\//i.test(a.href));
  console.log('первая ссылка на фильм:', firstFilm && firstFilm.href);
  const i0 = firstFilm ? body.indexOf(firstFilm.href.replace(/^https?:\/\/[^/]+/, '')) : -1;
  console.log('КОНТЕКСТ КАРТОЧКИ:', short(body.slice(Math.max(0, i0 - 600), i0 + 1100), 1700));
  if (firstFilm) {
    const f = await get(firstFilm.href);
    console.log('\nFILM', firstFilm.href, f.status, f.len);
    const fb = f.text.slice(f.text.indexOf('<body'));
    const tl = anchors(fb, f.url).filter((a) => /torrent|download|topic|скачать|magnet/i.test(a.href + ' ' + a.text + ' ' + a.attrs)).slice(0, 12);
    tl.forEach((a) => console.log('  A', short(a.text, 50), '|', short(a.href, 100), '|', short(a.attrs, 120)));
    console.log('  magnet:', (f.text.match(/magnet:\?[^"'\s<]{10,80}/g) || []).slice(0, 2).join(' | '));
    console.log('  og:image:', (/property=["']og:image["'][^>]*content=["']([^"']+)/i.exec(f.text) || [])[1], '| h1:', short((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(f.text) || [])[1] || '', 100));
    const topic = tl.find((a) => /\/topic\//i.test(a.href));
    if (topic) {
      const t = await get(topic.href);
      console.log('  TOPIC', topic.href, t.status, t.len);
      anchors(t.text, t.url).filter((a) => /\.torrent|download|magnet|скачать/i.test(a.href + a.text + a.attrs)).slice(0, 8).forEach((a) => console.log('    A', short(a.text, 50), '|', short(a.href, 110)));
      console.log('    magnet:', (t.text.match(/magnet:\?[^"'\s<]{10,80}/g) || []).slice(0, 2).join(' | '));
    }
  }

  console.log('\n===== TORRENT-GAMES: страница игры =====');
  const g = await get('https://torrent-games.games/news/119189-warhammer-40000-dawn-of-war-iv-4-2026.html');
  console.log('GAME', g.status, g.len);
  const ga = anchors(g.text, g.url).filter((a) => /скачать|download|torrent|торрент|magnet|load\/|engine\/|\.torrent|file/i.test(a.text + ' ' + a.href + ' ' + a.attrs));
  ga.filter((a) => !/\/forum\//.test(a.href)).slice(0, 25).forEach((a) => console.log('  A', short(a.text, 50), '|', short(a.href, 110), '|', short(a.attrs, 140)));
  for (const re of [/data-(?:torrent|download|file|href|url|id)=["'][^"']+["']/gi, /onclick=["'][^"']*(?:torrent|download|magnet)[^"']*["']/gi, /\/engine\/download\.php\?[^"'\s<]+/gi, /\/engine\/ajax\/[^"'\s<]*/gi, /[^"'\s<]+\.torrent\b/gi]) {
    const found = [...new Set(g.text.match(re) || [])].slice(0, 6);
    console.log('  паттерн', String(re).slice(0, 50), '->', found.join(' | ') || '—');
  }
  const k = g.text.search(/скачать торрент|Скачать игру|torrent-button|btn-download|download-btn/i);
  console.log('  контекст кнопки:', k >= 0 ? short(g.text.slice(Math.max(0, k - 400), k + 700), 1100) : 'не найден');
  const poster = [...g.text.matchAll(/<img\b[^>]*(?:class=["'][^"']*(?:poster|cover|full|story)[^"']*["'])[^>]*>/gi)].slice(0, 3).map((m) => short(m[0], 220));
  poster.forEach((p) => console.log('  IMG', p));

  console.log('\n===== GTORRENT.CLUB / RUTRACKER через заголовки =====');
  for (const u of ['https://gtorrent.club/', 'https://rutracker.org/forum/tracker.php?nm=matrix']) {
    const r = await get(u);
    console.log(u, r.status, 'cf-mitigated=', r.headers && r.headers['cf-mitigated'], 'server=', r.headers && r.headers.server);
  }
})().catch((e) => console.log('ОШИБКА ПРОБЫ', e && e.stack || e));
