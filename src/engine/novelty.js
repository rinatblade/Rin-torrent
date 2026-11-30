'use strict';

const { getText } = require('./http');
const { parseRutor } = require('./providers');
const { decodeEntities } = require('./util');

/**
 * «Новинки»: свежие раздачи 2025–2026 из четырёх разделов Rutor.
 * Номера разделов проверены на живом сайте: 1 — зарубежные фильмы, 5 — наши фильмы,
 * 4 — зарубежные сериалы, 16 — наши сериалы.
 */
const CATS = {
  'foreign-movies': { id: 1, kind: 'movie' },
  'ru-movies': { id: 5, kind: 'movie' },
  'foreign-series': { id: 4, kind: 'series' },
  'ru-series': { id: 16, kind: 'series' },
};

const YEARS = ['2025', '2026'];
const MAX_GROUPS = 60;
const MONTHS = { янв: 0, фев: 1, мар: 2, апр: 3, май: 4, июн: 5, июл: 6, авг: 7, сен: 8, окт: 9, ноя: 10, дек: 11 };

function parseRuDate(s) {
  const m = /(\d{1,2})\s+([А-Яа-я]{3})\S*\s+(\d{2,4})/.exec(String(s || ''));
  if (!m || !(m[2].toLowerCase() in MONTHS)) return 0;
  const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  return Date.UTC(y, MONTHS[m[2].toLowerCase()], Number(m[1]));
}

/** Первый год в скобках: «(2026)», «(2025-2026)». Книги и сборники вида «(2013-2026)» не подходят. */
function yearOf(title) {
  const m = /\((20\d{2})(?:\s*[-–]\s*20\d{2})?\)/.exec(String(title || ''));
  return m ? m[1] : '';
}

const isNew = (title) => YEARS.includes(yearOf(title));

function norm(s) {
  return String(s).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, '');
}

function qualityOf(title) {
  if (/\b(?:CAMRip|CAM|TS|TeleSync|HDTS|TC|Telecine|DVDScr)\b/i.test(title)) return { q: 'CAM', pref: 0 };
  if (/2160[pр]|\b4K\b|\bUHD\b/i.test(title)) return { q: '4K', pref: 4 };
  if (/1080[piрi]/i.test(title)) return { q: '1080p', pref: 5 };
  if (/720[pр]/i.test(title)) return { q: '720p', pref: 3 };
  return { q: 'SD', pref: 2 };
}

function sourceOf(title) {
  if (/Remux/i.test(title)) return 'Remux';
  if (/BDRip|Blu-?Ray/i.test(title)) return 'BDRip';
  if (/WEB-?DL/i.test(title)) return 'WEB-DL';
  if (/WEBRip/i.test(title)) return 'WEBRip';
  if (/HDRip/i.test(title)) return 'HDRip';
  if (/DVDRip/i.test(title)) return 'DVDRip';
  if (/HDTV|TVRip|SATRip|IPTV/i.test(title)) return 'TV';
  return '';
}

function episodeInfo(title) {
  for (const m of String(title).matchAll(/\[([^\]]+)\]/g)) {
    if (/(?:\bS\d|\d+\s*[xх×]\s*\d|сезон|сери|из\s+\d)/i.test(m[1])) return m[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}

function describe(title) {
  const base = String(title).split(/\s*[[(]/)[0].trim();
  const parts = base.split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
  const ru = parts[0] || '';
  const en = parts.slice(1).find((p) => /[A-Za-z]/.test(p)) || '';
  const year = yearOf(title);
  return { ru, en, year, key: ru ? norm(ru) + '|' + year : '' };
}

const score = (v) => (v.seeds > 0 ? 1e6 : 0) + (v.pref > 0 ? 5e5 : 0) + v.pref * 1e4 + Math.min(v.seeds, 9999);

/** Склеивает раздачи одного фильма или сериала в карточки; лучший вариант первым. */
function groupReleases(items, kind) {
  const seen = new Set();
  const map = new Map();
  for (const it of items) {
    if (!isNew(it.title)) continue;
    if (it.hash) { if (seen.has(it.hash)) continue; seen.add(it.hash); }
    const d = describe(it.title);
    if (!d.key) continue;
    let g = map.get(d.key);
    if (!g) {
      g = { key: d.key, title: d.ru, original: d.en, year: d.year, kind, poster: '', versions: [], ts: 0 };
      map.set(d.key, g);
    }
    if (!g.original && d.en) g.original = d.en;
    const { q, pref } = qualityOf(it.title);
    const ep = episodeInfo(it.title);
    const source = sourceOf(it.title);
    const ts = parseRuDate(it.date);
    g.ts = Math.max(g.ts, ts);
    g.versions.push({
      label: [ep, q + (source ? ' ' + source : '')].filter(Boolean).join(', '),
      quality: q,
      pref,
      source,
      episode: ep,
      size: it.size,
      seeds: it.seeds,
      peers: it.peers,
      magnet: it.magnet,
      torrentUrl: it.torrentUrl,
      pageUrl: it.pageUrl,
      title: it.title,
      date: it.date,
      hash: it.hash,
    });
  }
  const groups = [...map.values()].sort((a, b) => b.ts - a.ts).slice(0, MAX_GROUPS);
  for (const g of groups) {
    g.versions.sort((a, b) => score(b) - score(a));
    g.versions = g.versions.slice(0, 6);
  }
  return groups;
}

async function loadCategory(catKey, ctx) {
  const cat = CATS[catKey];
  if (!cat) throw new Error('неизвестный раздел');
  const hosts = ctx.cfg.rutorHosts && ctx.cfg.rutorHosts.length ? ctx.cfg.rutorHosts : ['rutor.info'];
  let lastErr;
  for (const host of hosts) {
    // свежие раздачи раздела + поиск по году внутри раздела: в «Наших фильмах» много старья, и новинки иначе не видны
    const urls = [
      `https://${host}/browse/0/${cat.id}/0/0`,
      `https://${host}/browse/1/${cat.id}/0/0`,
      ...YEARS.flatMap((y) => [0, 1].map((p) => `https://${host}/search/${p}/${cat.id}/000/0/${y}`)),
    ];
    let first = null;
    const pages = await Promise.all(urls.map((u, i) => getText(ctx, u, { timeout: 15000 })
      .then((html) => parseRutor(html, host))
      .catch((e) => { if (i === 0) first = e; return []; })));
    const items = pages.flat();
    if (items.length) return groupReleases(items, cat.kind);
    lastErr = first || new Error('неожиданный ответ сайта');
  }
  throw lastErr || new Error('нет доступных зеркал');
}

/** Постер лежит первым изображением в блоке описания на странице раздачи. */
async function resolvePoster(ctx, pageUrl) {
  const html = await getText(ctx, pageUrl, { timeout: 12000 });
  const i = html.indexOf('id="details"');
  const seg = html.slice(i >= 0 ? i : 0, (i >= 0 ? i : 0) + 8000);
  for (const m of seg.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    const src = decodeEntities(m[1]);
    if (/^https?:\/\//i.test(src)) return src;
  }
  return '';
}

module.exports = { CATS, loadCategory, groupReleases, resolvePoster, parseRuDate, yearOf, qualityOf };
