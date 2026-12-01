'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const custom = require('../src/engine/custom');
const { buildProviders } = require('../src/engine/providers');
const { runSearch } = require('../src/engine/search');
const config = require('../src/engine/config');

const H1 = '1'.repeat(40);
const H2 = '2'.repeat(40);

const MAGNET_TABLE = `<table>
<tr class="hdr"><td>Дата</td><td>Название</td><td>Размер</td></tr>
<tr class="gai"><td>01 Янв 24</td><td><a href="magnet:?xt=urn:btih:${H1}&amp;dn=Dune.2021.1080p&amp;tr=udp://x:1"><img></a><a href="/torrent/10/dune">Дюна (2021) BDRip 1080p</a></td><td>7.5&nbsp;GB</td><td><span class="green">150</span> <span class="red">7</span></td></tr>
<tr class="gai"><td>02 Янв 24</td><td><a href="magnet:?xt=urn:btih:${H2}&amp;dn=rutor.info"><img></a><a href="/torrent/11/x">Дюна: часть вторая (2024) WEB-DL</a></td><td>3,2 GB</td><td><span class="green">20</span> <span class="red">1</span></td></tr>
</table>`;

const PHPBB_ROWS = `<table>
<tr class="tCenter hl-tr"><td class="row4 med tLeft t-title-col"><a class="med tLink bold" href="viewtopic.php?t=6543210">Побег из Шоушенка (1994) BDRip 1080p</a></td>
<td class="row4 small nowrap tor-size"><a class="small f-dl dl-stub" href="dl.php?t=6543210">1.5&nbsp;GB &darr;</a></td>
<td class="row4 nowrap"><b class="seedmed">123</b></td><td class="row4 leechmed bold">12</td></tr>
<tr class="tCenter hl-tr"><td class="row4 med tLeft t-title-col"><a class="med tLink bold" href="viewtopic.php?t=6543211">Побег (сериал) 1 сезон</a></td>
<td class="row4 small nowrap tor-size">900&nbsp;MB</td><td class="row4 nowrap"><b class="seedmed">5</b></td><td class="row4 leechmed bold">0</td></tr>
</table>`;

const DLE_ARTICLES = `<div class="list">
<article class="item"><h2><a href="/film/1-matrica.html">Матрица: Перезагрузка (2003) HDRip</a></h2><span class="info">Размер: 1.4 GB</span><a href="/engine/download.php?id=77">Скачать торрент</a></article>
<article class="item"><h2><a href="/film/2-matrica.html">Матрица: Революция (2003) HDRip</a></h2><span class="info">Размер: 1.3 GB</span><a href="/uploads/files/matrix3.torrent">Скачать</a></article>
<article class="item"><a href="/about.html">О сайте и правилах работы трекера</a></article></div>`;

test('generic: таблица с magnet-ссылками', () => {
  const r = custom.parseGeneric(MAGNET_TABLE, 'https://site.example/search?q=dune', 'Мой');
  assert.equal(r.length, 2);
  assert.equal(r[0].title, 'Dune.2021.1080p');
  assert.equal(r[0].hash, H1);
  assert.equal(r[0].size, Math.round(7.5 * 1024 ** 3));
  assert.equal(r[0].seeds, 150);
  assert.equal(r[0].peers, 7);
  assert.equal(r[0].lazy, false);
  assert.equal(r[1].title, 'Дюна: часть вторая (2024) WEB-DL', 'dn=домен не считается названием');
  assert.equal(r[1].size, Math.round(3.2 * 1024 ** 3));
});

test('generic: phpBB-трекер без magnet — ссылка на .torrent и «ленивые» строки', () => {
  const r = custom.parseGeneric(PHPBB_ROWS, 'https://tracker.example/forum/tracker.php?nm=x', 'T');
  assert.equal(r.length, 2);
  assert.equal(r[0].title, 'Побег из Шоушенка (1994) BDRip 1080p');
  assert.equal(r[0].torrentUrl, 'https://tracker.example/forum/dl.php?t=6543210');
  assert.equal(r[0].seeds, 123);
  assert.equal(r[0].peers, 12);
  assert.equal(r[1].lazy, true, 'нет прямой ссылки — нужно открыть страницу раздачи');
  assert.equal(r[1].pageUrl, 'https://tracker.example/forum/viewtopic.php?t=6543211');
  assert.equal(r[1].size, 900 * 1024 ** 2);
});

test('generic: блоки article и прямые .torrent, мусорные ссылки отбрасываются', () => {
  const r = custom.parseGeneric(DLE_ARTICLES, 'https://dle.example/index.php?do=search', 'D');
  assert.equal(r.length, 2);
  assert.equal(r[0].torrentUrl, 'https://dle.example/engine/download.php?id=77');
  assert.equal(r[1].torrentUrl, 'https://dle.example/uploads/files/matrix3.torrent');
  assert.ok(r.every((x) => !/правилах/.test(x.title)));
});

test('форма поиска на главной превращается в шаблон', () => {
  const html = '<form action="/search" method="get"><input type="hidden" name="cat" value="1"><input type="text" name="q"></form>';
  assert.equal(custom.discoverFormTemplate(html, 'https://t.example/'), 'https://t.example/search?cat=1&q={q}');
  assert.equal(custom.discoverFormTemplate('<form method="post"><input name="q"></form>', 'https://t.example/'), null);
});

test('searchCustom: находит поиск через форму, запоминает шаблон', async () => {
  custom.clearCache();
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const body = url.endsWith('/') || url === 'https://t.example/' ? '<form action="/find"><input name="s" type="text"></form>' : MAGNET_TABLE;
    return { ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => Buffer.from(body) };
  };
  const ctx = { fetch: f };
  const r1 = await custom.searchCustom({ name: 'T', url: 't.example' }, 'дюна', ctx);
  assert.equal(r1.length, 2);
  assert.ok(calls.some((u) => u.includes('/find?s=%D0%B4%D1%8E%D0%BD%D0%B0')));
  const before = calls.length;
  await custom.searchCustom({ name: 'T', url: 't.example' }, 'другое', ctx);
  assert.equal(calls.length - before, 1, 'второй поиск — один запрос по сохранённому шаблону');
});

test('searchCustom: явный шаблон с {q} и куки', async () => {
  custom.clearCache();
  let seen;
  const f = async (url, opts) => {
    seen = { url, cookie: opts.headers.Cookie };
    return { ok: true, status: 200, headers: { get: () => '' }, arrayBuffer: async () => Buffer.from(PHPBB_ROWS) };
  };
  const r = await custom.searchCustom({ name: 'RT', url: 'https://rt.example/forum/tracker.php?nm={q}', cookie: 'bb_session=abc' }, 'побег', { fetch: f });
  assert.equal(r.length, 2);
  assert.equal(seen.url, 'https://rt.example/forum/tracker.php?nm=%D0%BF%D0%BE%D0%B1%D0%B5%D0%B3');
  assert.equal(seen.cookie, 'bb_session=abc');
});

test('resolveLink: magnet, затем .torrent, затем понятная ошибка', async () => {
  const mk = (body) => ({ fetch: async () => ({ ok: true, status: 200, headers: { get: () => '' }, arrayBuffer: async () => Buffer.from(body) }) });
  assert.deepEqual(await custom.resolveLink(mk(`<a href="magnet:?xt=urn:btih:${H1}&amp;dn=a">m</a>`), 'https://x.example/t/1'), { magnet: `magnet:?xt=urn:btih:${H1}&dn=a` });
  assert.deepEqual(await custom.resolveLink(mk('<a href="/dl.php?t=1">скачать</a>'), 'https://x.example/t/1'), { torrentUrl: 'https://x.example/dl.php?t=1' });
  await assert.rejects(custom.resolveLink(mk('<p>Войдите</p>'), 'https://x.example/t/1'), /Cookie/);
});

test('свои трекеры попадают в общий поиск и в настройки', async () => {
  custom.clearCache();
  const c = config.clean({
    customTrackers: [{ name: 'Мой', url: 'https://t.example/s?q={q}', cookie: 'a=b\nc=d' }, { name: 'плохой', url: 'не адрес' }],
    announce: ['udp://tracker.example:6969/announce', 'мусор', 'udp://tracker.example:6969/announce'],
    sources: { rutor: false, tpb: false, yts: false },
  });
  assert.equal(c.customTrackers.length, 1);
  assert.equal(c.customTrackers[0].cookie, 'a=b c=d');
  assert.deepEqual(c.announce, ['udp://tracker.example:6969/announce']);
  assert.equal(buildProviders(c).length, 1);
  const f = async () => ({ ok: true, status: 200, headers: { get: () => '' }, arrayBuffer: async () => Buffer.from(MAGNET_TABLE) });
  const st = [];
  const res = await runSearch('дюна', { fetch: f, cfg: c, onStatus: (s) => st.push(s) });
  assert.equal(res.length, 2);
  assert.equal(res[0].source, 'Мой');
  assert.equal(st.filter((s) => s.state === 'ok').length, 1);
});

test('parseCards: карточки DLE без размера и ссылок — «ленивые» результаты', () => {
  const html = '<div><a href="/">Главная страница</a><div class="card"><a href="/news/119189-warhammer-dawn-of-war-iv.html"><img src="/p.webp">Warhammer 40000: Dawn of War IV (2026)</a><a href="/news/119189-warhammer-dawn-of-war-iv.html">Читать далее</a></div></div>';
  const r = custom.parseCards(html, 'https://g.example/index.php?do=search', 'G');
  assert.equal(r.length, 1);
  assert.equal(r[0].lazy, true);
  assert.equal(r[0].pageUrl, 'https://g.example/news/119189-warhammer-dawn-of-war-iv.html');
});

test('форма с полем keyword распознаётся', () => {
  const html = '<form action="/search/" method="get"><input name="keyword" value=""></form>';
  assert.equal(custom.discoverFormTemplate(html, 'http://f.example/'), 'http://f.example/search/?keyword={q}');
});
