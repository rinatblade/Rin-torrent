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
    return { status: r.status, url: r.url, ct, len: buf.length, text };
  } catch (e) { return { status: 'ERR ' + e.message, url, text: '', len: 0, ct: '' }; } finally { clearTimeout(t); }
}
const short = (s, n = 220) => String(s).replace(/\s+/g, ' ').slice(0, n);
const links = (html, base, re, max = 8) => [...new Set([...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi)].map((m) => { try { return new URL(m[1].replace(/&amp;/g, '&'), base).href; } catch { return ''; } }).filter((h) => h && re.test(h)))].slice(0, max);

(async () => {
  console.log('===== FAST-TORRENT =====');
  const home = await get('http://fast-torrent.ru/');
  const form = /<form[^>]*id=["']search_form1["'][\s\S]*?<\/form>/i.exec(home.text);
  console.log('FORM:', short(form ? form[0] : 'нет', 900));
  const filmLinks = links(home.text, home.url, /fast-torrent\.ru\/(?!user|kinonews|search|news|forum)[a-z0-9_-]+\/[^\/]+\/?$/i, 12);
  console.log('ссылки на главной:', filmLinks.join(' | '));
  for (const u of ['http://fast-torrent.ru/search/?q=%D0%BC%D0%B0%D1%82%D1%80%D0%B8%D1%86%D0%B0', 'http://fast-torrent.ru/search/?text=%D0%BC%D0%B0%D1%82%D1%80%D0%B8%D1%86%D0%B0', 'http://fast-torrent.ru/search/?search=%D0%BC%D0%B0%D1%82%D1%80%D0%B8%D1%86%D0%B0', 'http://fast-torrent.ru/search/?query=%D0%BC%D0%B0%D1%82%D1%80%D0%B8%D1%86%D0%B0']) {
    const s = await get(u);
    console.log('SEARCH', u, '->', s.status, s.len, 'title:', short((/<title>([\s\S]*?)<\/title>/i.exec(s.text) || [])[1] || '', 90));
    const hits = links(s.text, s.url, /fast-torrent\.ru\/[a-z]+\/[^\/]+\/?$/i, 6);
    console.log('   ссылки:', hits.join(' | '));
    const m = /<(?:div|li|tr)\b[^>]*class=["'][^"']*(?:film|movie|item|result|search)[^"']*["'][\s\S]{0,900}/i.exec(s.text.slice(s.text.indexOf('<body')));
    console.log('   фрагмент:', m ? short(m[0], 800) : 'нет');
  }
  const film = filmLinks.find((l) => /\/(film|serial|kino|movie|multfilm)/i.test(l)) || filmLinks[0];
  if (film) {
    const f = await get(film);
    console.log('FILM', film, f.status, f.len);
    console.log('  торрент-ссылки:', links(f.text, f.url, /(torrent|download|magnet|\.torrent|get)/i, 8).join(' | '));
    console.log('  magnet:', (f.text.match(/magnet:\?[^"'\s<]{10,80}/g) || []).slice(0, 2).join(' | '));
    console.log('  og:image:', (/property=["']og:image["'][^>]*content=["']([^"']+)/i.exec(f.text) || [])[1]);
    const idx = f.text.search(/торрент/i);
    console.log('  контекст «торрент»:', short(f.text.slice(Math.max(0, idx - 300), idx + 500), 800));
  }

  console.log('\n===== TORRENT-GAMES =====');
  const s = await get('https://torrent-games.games/index.php?do=search&subaction=search&story=gta');
  console.log('SEARCH:', s.status, s.len);
  const gl = links(s.text, s.url, /torrent-games\.games\/[a-z0-9-]+\/\d+-[^"']+\.html$/i, 20);
  console.log('страницы игр:', gl.slice(0, 6).join(' | '));
  const sp = s.text.indexOf(gl[0] ? new URL(gl[0]).pathname : 'zzzz');
  console.log('контекст первой карточки:', short(s.text.slice(Math.max(0, sp - 700), sp + 900), 1500));
  if (gl[0]) {
    const g = await get(gl[0]);
    console.log('GAME', gl[0], g.status, g.len);
    console.log('  торрент-ссылки:', links(g.text, g.url, /(torrent|download|magnet|\.torrent|get|file)/i, 10).join(' | '));
    console.log('  magnet:', (g.text.match(/magnet:\?[^"'\s<]{10,80}/g) || []).slice(0, 2).join(' | '));
    console.log('  og:image:', (/property=["']og:image["'][^>]*content=["']([^"']+)/i.exec(g.text) || [])[1]);
    const ids = [...g.text.matchAll(/(?:скачать[^<]{0,40}торрент|\.torrent|data-torrent|torrent-file|magnet)/gi)].slice(0, 3).map((m) => short(g.text.slice(Math.max(0, m.index - 250), m.index + 350), 600));
    ids.forEach((x, i) => console.log('  КОНТЕКСТ', i, x));
    console.log('  требует вход (скачивание):', /только для зарегистрированных|войдите|авторизуйтесь/i.test(g.text));
  }
})().catch((e) => console.log('ОШИБКА ПРОБЫ', e && e.stack || e));
