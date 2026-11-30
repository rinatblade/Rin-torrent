'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nov = require('../src/engine/novelty');
const { parseRutor } = require('../src/engine/providers');

const hx = (n) => String(n).padStart(40, '0');
const row = (date, title, n, size, seeds) => `<tr class="gai"><td>${date.replace(/ /g, '&nbsp;')}</td><td colspan="2"><a class="downgif" href="/download/${n}"><img></a><a href="magnet:?xt=urn:btih:${hx(n)}&amp;dn=rutor.info"><img></a><a href="/torrent/${n}/x-${n}">${title}</a></td><td align="right">${size}&nbsp;GB</td><td align="center"><span class="green"><img>&nbsp;${seeds}</span>&nbsp;<span class="red">1</span></td></tr>`;
const page = (...rows) => `<div id="index"><b>Найдено</b><table>${rows.join('')}</table></div>`;

const MOVIES = page(
  row('30 Ноя 26', 'Обитель Зла: Возмездие / Resident Evil: Retribution (2012) WEB-DLRip-AVC | P2 | Open Matte', 1, '1.44', 0),
  row('30 Ноя 26', 'Уличный боец / Street Fighter (2026) UHD WEB-DL 2160p | 4K | SDR | D, P2', 2, '14.84', 3),
  row('30 Ноя 26', 'Уличный боец / Street Fighter (2026) WEB-DL 1080p | D', 3, '4.30', 40),
  row('29 Ноя 26', 'Уличный боец / Street Fighter (2026) TS 720p', 4, '2.10', 500),
  row('28 Ноя 26', 'Кейт Мосс и Фрейд / Moss &amp; Freud (2025) BDRip 720p от DoMiNo', 5, '1.50', 7),
  row('27 Ноя 26', 'Сборник книг (2013-2026) FB2', 6, '0.15', 26),
);

test('год и качество', () => {
  assert.equal(nov.yearOf('Фильм (2026) WEB-DL'), '2026');
  assert.equal(nov.yearOf('Сериал (2025-2026) WEB-DL'), '2025');
  assert.equal(nov.yearOf('Книги (2013-2026) FB2'), '2013');
  assert.equal(nov.yearOf('Без года'), '');
  assert.equal(nov.qualityOf('Фильм (2026) UHD WEB-DL 2160p').q, '4K');
  assert.equal(nov.qualityOf('Фильм (2026) WEB-DL 1080p').q, '1080p');
  assert.equal(nov.qualityOf('Шоу (2026) WEB-DL 720р').q, '720p', 'кириллическая «р» в 720р');
  assert.equal(nov.qualityOf('Фильм (2026) WEB-DLRip-AVC').q, 'SD');
  assert.equal(nov.qualityOf('Фильм (2026) TS 720p').q, 'CAM');
  assert.equal(nov.parseRuDate('30 Ноя 26'), Date.UTC(2026, 10, 30));
  assert.equal(nov.parseRuDate('мусор'), 0);
});

test('группировка: старое и книги отброшены, версии склеены, лучшая первой, TS в конце', () => {
  const items = parseRutor(MOVIES, 'rutor.info');
  const groups = nov.groupReleases(items, 'movie');
  assert.equal(groups.length, 2, 'остались только 2025–2026');
  const sf = groups[0];
  assert.equal(sf.title, 'Уличный боец');
  assert.equal(sf.original, 'Street Fighter');
  assert.equal(sf.year, '2026');
  assert.equal(sf.versions.length, 3);
  assert.equal(sf.versions[0].quality, '1080p', 'лучший вариант: 1080p с сидами');
  assert.equal(sf.versions[sf.versions.length - 1].quality, 'CAM', 'экранка не выбирается главной, хоть у неё больше сидов');
  assert.equal(sf.versions[0].magnet.startsWith('magnet:?xt=urn:btih:'), true);
  assert.equal(groups[1].title, 'Кейт Мосс и Фрейд');
  assert.equal(groups[1].original, 'Moss & Freud');
});

test('сериалы: сезон и серии в названии варианта', () => {
  const html = page(
    row('30 Ноя 26', 'Король Талсы / Tulsa King [04x01-07 из 10] (2026) WEBRip 1080p | NewComers', 11, '11.97', 3),
    row('29 Ноя 26', 'Король Талсы / Tulsa King [03x01-10 из 10] (2025) WEB-DL 720p', 12, '6.00', 9),
    row('29 Ноя 26', 'Звёзды [03х04] [эфир от 28.11] (2026) WEBRip 1080p', 13, '1.50', 135),
  );
  const g = nov.groupReleases(parseRutor(html, 'rutor.info'), 'series');
  const tulsa2026 = g.find((x) => x.title === 'Король Талсы' && x.year === '2026');
  assert.ok(tulsa2026);
  assert.match(tulsa2026.versions[0].label, /04x01-07 из 10/);
  assert.match(tulsa2026.versions[0].label, /1080p WEBRip/);
  const stars = g.find((x) => x.title === 'Звёзды');
  assert.match(stars.versions[0].label, /03х04/);
});

test('loadCategory: запросы, склейка повторов, порядок по дате, запасное зеркало', async () => {
  const urls = [];
  const fake = async (url) => {
    const u = String(url);
    urls.push(u);
    const ok = (body) => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => Buffer.from(body) });
    if (u.includes('rutor.info')) return ok('<html>пусто</html>'); // основное зеркало отвечает без раздач
    if (u.includes('/browse/0/5/')) return ok(page(row('26 Ноя 26', 'Старый конь / Old Horse (2025) WEB-DL 1080p', 21, '3.0', 5)));
    if (u.includes('/search/0/5/000/0/2026')) return ok(page(row('30 Ноя 26', 'Новый фильм (2026) WEB-DL 1080p', 22, '3.5', 8), row('26 Ноя 26', 'Старый конь / Old Horse (2025) WEB-DL 1080p', 21, '3.0', 5)));
    return ok(page());
  };
  const groups = await nov.loadCategory('ru-movies', { fetch: fake, cfg: { rutorHosts: ['rutor.info', 'rutor.is'] } });
  assert.deepEqual(groups.map((g) => g.title), ['Новый фильм', 'Старый конь'], 'новее раньше, повтор по info-hash склеен');
  assert.ok(urls.some((u) => u.startsWith('https://rutor.is/browse/0/5/0/0')), 'раздел «Наши фильмы» = 5');
  assert.ok(urls.some((u) => u.startsWith('https://rutor.is/search/0/5/000/0/2025')));
  await assert.rejects(nov.loadCategory('нет', { fetch: fake, cfg: {} }), /раздел/);
});

test('постер: первая внешняя картинка в блоке описания', async () => {
  const mk = (body) => ({ fetch: async () => ({ ok: true, status: 200, headers: { get: () => '' }, arrayBuffer: async () => Buffer.from(body) }) });
  const html = '<img src="/s/logo.png"><table><tr><td id="details"><img src="http://i84.fastpic.org/big/2016/poster.jpg" /><img src="http://i84.fastpic.org/thumb/x.jpeg" /></td></tr></table>';
  assert.equal(await nov.resolvePoster(mk(html), 'https://rutor.info/torrent/1/x'), 'http://i84.fastpic.org/big/2016/poster.jpg');
  assert.equal(await nov.resolvePoster(mk('<td id="details">нет картинок <img src="/s/i.gif"></td>'), 'https://rutor.info/torrent/1/x'), '');
});
