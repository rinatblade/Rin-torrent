'use strict';
// Диагностика живых источников (запускается вручную в GitHub Actions).
const { parseRutor } = require('../src/engine/providers');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
async function get(url, ms = 15000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'ru' } });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, text: new TextDecoder('utf-8').decode(buf) };
  } catch (e) { return { status: 'ERR ' + e.message, text: '' }; } finally { clearTimeout(t); }
}
(async () => {
  let host = null;
  for (const h of ['rutor.info', 'rutor.is', 'rutor.org']) {
    const r = await get(`https://${h}/browse/0/1/0/0`);
    console.log(`HOST ${h}: ${r.status}, ${r.text.length} байт, строк с magnet: ${parseRutor(r.text, h).length}`);
    if (!host && r.status === 200 && parseRutor(r.text, h).length) host = h;
  }
  if (!host) { console.log('Rutor недоступен с этого сервера'); }
  else {
    for (let cat = 1; cat <= 17; cat++) {
      const r = await get(`https://${host}/browse/0/${cat}/0/0`);
      const items = parseRutor(r.text, host);
      console.log(`CAT ${cat}: ${r.status}, ${items.length} раздач`);
      items.slice(0, 3).forEach((i) => console.log('   -', i.date, '|', i.title.slice(0, 110), '|', (i.size / 1073741824).toFixed(2) + ' GB', '| сиды', i.seeds));
    }
    const p1 = await get(`https://${host}/browse/1/1/0/0`);
    console.log('PAGE 1 cat 1:', p1.status, parseRutor(p1.text, host).length);
    const s = await get(`https://${host}/search/0/1/000/0/${encodeURIComponent('2025')}`);
    const si = parseRutor(s.text, host);
    console.log('SEARCH cat1 "2025":', s.status, si.length, si[0] && si[0].title.slice(0, 100));
    const first = parseRutor((await get(`https://${host}/browse/0/1/0/0`)).text, host)[0];
    if (first) {
      const d = await get(first.pageUrl);
      console.log('TOPIC', first.pageUrl, d.status, d.text.length);
      const i0 = d.text.indexOf('id="details"');
      const seg = d.text.slice(i0 >= 0 ? i0 : 0, (i0 >= 0 ? i0 : 0) + 6000);
      for (const m of seg.matchAll(/<img\b[^>]*>/gi)) console.log('   IMG:', m[0].slice(0, 220));
    }
  }
  const it = await get('https://itunes.apple.com/search?term=' + encodeURIComponent('Зверополис 2') + '&media=movie&country=ru&limit=5');
  console.log('ITUNES ru:', it.status);
  try { JSON.parse(it.text).results.slice(0, 4).forEach((r) => console.log('   -', r.trackName, r.releaseDate && r.releaseDate.slice(0, 4), r.artworkUrl100)); } catch (e) { console.log('   не JSON', it.text.slice(0, 120)); }
  const it2 = await get('https://itunes.apple.com/search?term=' + encodeURIComponent('Кракен') + '&media=movie&country=ru&limit=5');
  try { console.log('ITUNES ru2:', JSON.parse(it2.text).resultCount); } catch { console.log('ITUNES ru2: ошибка'); }
  const y = await get('https://yts.mx/api/v2/list_movies.json?sort_by=date_added&limit=5');
  console.log('YTS:', y.status, y.text.slice(0, 80).replace(/\n/g, ' '));
  const tm = await get('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent('Слово пацана'));
  console.log('TVMAZE:', tm.status, tm.text.slice(0, 120).replace(/\n/g, ' '));
})();
