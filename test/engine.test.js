'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRutor, parseTpb, parseYts, parseTorznab, buildProviders } = require('../src/engine/providers');
const { runSearch } = require('../src/engine/search');
const { btih, parseSize, extractTags, formatBytes } = require('../src/engine/util');
const config = require('../src/engine/config');

const HASH_A = 'a'.repeat(40);
const HASH_B = 'b'.repeat(40);

const RUTOR_HTML = `
<div id="index"><h2>Результаты поиска</h2><b>Найдено 2 результата</b>
<table width="100%"><tr class="backgr"><td>Добавлен</td><td>Название</td><td>Размер</td><td>Пиры</td></tr>
<tr class="gai"><td>29&nbsp;Окт&nbsp;24</td><td colspan="2"><a class="downgif" href="/download/111"><img src="/s/d.gif"></a><a href="magnet:?xt=urn:btih:${HASH_A}&amp;dn=rutor.info&amp;tr=udp://opentor.net:6969"><img src="/s/m.png"></a><a href="/torrent/111/matrica">Матрица (1999) BDRip 1080p [1.4GB] Дубляж</a></td><td align="right">12.34&nbsp;GB</td><td align="center"><span class="green"><img src="/s/s.gif">&nbsp;1234</span>&nbsp;<span class="red">56</span></td></tr>
<tr class="tum"><td>01&nbsp;Янв&nbsp;23</td><td><a class="downgif" href="/download/222"><img></a><a href="magnet:?xt=urn:btih:${HASH_B}&amp;dn=x"><img></a><a href="/torrent/222/prog">Программа 2023 RePack x64</a></td><td align="right"><img src="/s/com.gif"> 3</td><td align="right">850.5&nbsp;MB</td><td align="center"><span class="green"><img>&nbsp;7</span>&nbsp;<span class="red">1</span></td></tr>
</table></div>`;

test('rutor: разбор строк результатов', () => {
  const r = parseRutor(RUTOR_HTML, 'rutor.info');
  assert.equal(r.length, 2);
  assert.equal(r[0].title, 'Матрица (1999) BDRip 1080p [1.4GB] Дубляж');
  assert.equal(r[0].hash, HASH_A);
  assert.ok(r[0].magnet.includes('&dn=rutor.info'), 'amp-сущности раскодированы');
  assert.equal(r[0].size, Math.round(12.34 * 1024 ** 3), 'размер берётся из ячейки размера, а не из названия');
  assert.equal(r[0].seeds, 1234);
  assert.equal(r[0].peers, 56);
  assert.equal(r[0].date, '29 Окт 24');
  assert.equal(r[0].torrentUrl, 'https://rutor.info/download/111');
  assert.equal(r[0].pageUrl, 'https://rutor.info/torrent/111/matrica');
  assert.deepEqual(r[0].tags.slice(0, 3), ['1999', '1080p', 'BDRip']);
  assert.equal(r[1].size, Math.round(850.5 * 1024 ** 2), 'колонка комментариев не мешает');
  assert.equal(r[1].seeds, 7);
});

test('tpb: JSON и пустой ответ', () => {
  assert.deepEqual(parseTpb([{ id: '0', name: 'No results returned', info_hash: '0'.repeat(40) }]), []);
  const r = parseTpb([{ id: '5', name: 'Linux ISO x64', info_hash: HASH_A.toUpperCase(), seeders: '10', leechers: '2', size: '1048576', added: '1700000000', category: '300' }]);
  assert.equal(r.length, 1);
  assert.equal(r[0].hash, HASH_A);
  assert.equal(r[0].seeds, 10);
  assert.ok(r[0].magnet.startsWith('magnet:?xt=urn:btih:' + HASH_A));
  assert.ok(r[0].tags.includes('Программы'));
});

test('yts: по раздаче на каждое качество', () => {
  const r = parseYts({ data: { movies: [{ title_long: 'Heat (1995)', year: 1995, rating: 8.3, genres: ['Crime', 'Drama', 'Action'], url: 'https://yts.mx/movies/heat', torrents: [
    { hash: HASH_A, quality: '720p', type: 'bluray', size_bytes: 900, seeds: 5, peers: 1, url: 'https://yts.mx/t/1' },
    { hash: HASH_B, quality: '1080p', type: 'bluray', size_bytes: 1900, seeds: 9, peers: 2, url: 'https://yts.mx/t/2' },
  ] }] } });
  assert.equal(r.length, 2);
  assert.equal(r[1].title, 'Heat (1995) [1080p bluray]');
  assert.ok(r[1].tags.includes('★ 8.3'));
});

test('torznab: Jackett XML', () => {
  const xml = `<rss><channel>
  <item><title><![CDATA[Фильм 2020 WEB-DL 1080p]]></title><jackettindexer id="kinozal">Kinozal</jackettindexer>
  <link>http://jackett/dl/1.torrent</link><pubDate>Mon, 02 Jan 2023 10:00:00 +0000</pubDate><size>2147483648</size>
  <enclosure url="http://jackett/dl/1.torrent" length="2147483648" type="application/x-bittorrent"/>
  <torznab:attr name="seeders" value="40"/><torznab:attr name="peers" value="52"/><torznab:attr name="infohash" value="${HASH_A}"/></item>
  <item><title>Без ссылок</title></item></channel></rss>`;
  const r = parseTorznab(xml, 'Jackett');
  assert.equal(r.length, 1);
  assert.equal(r[0].source, 'Kinozal');
  assert.equal(r[0].seeds, 40);
  assert.equal(r[0].peers, 12);
  assert.equal(r[0].hash, HASH_A);
  assert.ok(r[0].magnet.startsWith('magnet:'), 'magnet собирается из info-hash');
  assert.equal(r[0].torrentUrl, 'http://jackett/dl/1.torrent');
});

test('runSearch: объединение, дубли, сортировка, лимит, ошибки одного источника', async () => {
  const fakeFetch = async (url) => {
    const ok = (body) => ({ ok: true, status: 200, headers: { get: () => 'text/html; charset=utf-8' }, arrayBuffer: async () => Buffer.from(body) });
    if (url.includes('rutor')) return ok(RUTOR_HTML);
    if (url.includes('apibay')) return ok(JSON.stringify([{ id: '9', name: 'Matrix dup', info_hash: HASH_A, seeders: '3', leechers: '0', size: '10', added: '1700000000', category: '200' }]));
    throw new Error('net::ERR_NAME_NOT_RESOLVED');
  };
  const statuses = [];
  const res = await runSearch('matrix', { fetch: fakeFetch, cfg: { ...config.clean({}), resultLimit: 5 }, onStatus: (s) => statuses.push(s) });
  assert.equal(res.length, 2, 'дубль по info-hash склеен');
  assert.equal(res[0].hash, HASH_A);
  assert.equal(res[0].seeds, 1234, 'оставлена раздача с большим числом сидов');
  assert.equal(res[0].source, 'Rutor');
  assert.ok(res[0].seeds >= res[1].seeds);
  const yts = statuses.filter((s) => s.id === 'yts').pop();
  assert.equal(yts.state, 'error');
  assert.match(yts.error, /DNS/);
  const limited = await runSearch('matrix', { fetch: fakeFetch, cfg: { ...config.clean({}), resultLimit: 5, sources: { rutor: true, tpb: false, yts: false } } });
  assert.equal(limited.length, 2);
});

test('зеркала Rutor: пробуется следующее, если первое недоступно', async () => {
  const seen = [];
  const f = async (url) => {
    seen.push(new URL(url).host);
    if (url.includes('rutor.info')) throw new Error('boom');
    return { ok: true, status: 200, headers: { get: () => '' }, arrayBuffer: async () => Buffer.from(RUTOR_HTML) };
  };
  const res = await runSearch('x', { fetch: f, cfg: { ...config.clean({}), sources: { rutor: true, tpb: false, yts: false } } });
  assert.equal(res.length, 2);
  assert.deepEqual(seen, ['rutor.info', 'rutor.is']);
});

test('утилиты', () => {
  assert.equal(btih('magnet:?xt=urn:btih:' + HASH_A.toUpperCase() + '&dn=x'), HASH_A);
  assert.equal(btih('magnet:?xt=urn:btih:' + 'A'.repeat(32)).length, 40, 'base32-хэш приводится к hex');
  assert.equal(parseSize('1,5 ГБ'), Math.round(1.5 * 1024 ** 3));
  assert.equal(formatBytes(0), '—');
  assert.equal(formatBytes(1536), '1,50 КБ');
  assert.ok(extractTags('Фильм 2021 WEB-DL 2160p HEVC MVO').includes('4K'));
});

test('настройки: проверка и значения по умолчанию', () => {
  const c = config.clean({ v: 2, theme: 'dark-neon', resultLimit: 999, proxy: 'не прокси', rutorHosts: ['https://rutor.is/x', 'мусор'], torznab: [{ name: 'J', url: 'ftp://x' }, { name: 'ok', url: 'http://h/api?apikey=1' }], sources: { yts: false } });
  assert.equal(c.theme, 'dark-neon');
  assert.equal(c.resultLimit, 50);
  assert.equal(c.proxy, '');
  assert.deepEqual(c.rutorHosts, ['rutor.is']);
  assert.equal(c.torznab.length, 1);
  assert.equal(c.sources.yts, false);
  assert.equal(c.sources.rutor, true);
  assert.equal(config.clean(null).resultLimit, 40);
  assert.equal(config.clean({ resultLimit: 20 }).resultLimit, 40, 'старый файл настроек без версии переходит на 40');
  assert.equal(config.clean({ v: 2, resultLimit: 25 }).resultLimit, 25, 'выбранное вручную сохраняется');
  assert.ok(buildProviders(c).length >= 3);
});
