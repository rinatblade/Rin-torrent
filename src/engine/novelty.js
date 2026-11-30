'use strict';

const { getText } = require('./http');
const { parseRutor } = require('./providers');
const { searchCustom } = require('./custom');
const { decodeEntities, shortError } = require('./util');

/**
 * «Новинки»: свежие раздачи 2025–2026 из четырёх разделов Rutor.
 * Номера разделов проверены на живом сайте: 1 — зарубежные фильмы, 5 — наши фильмы,
 * 4 — зарубежные сериалы, 16 — наши сериалы.
 */
const CATS = {
  'foreign-movies': { id: 1, kind: 'movie', origin: 'foreign' },
  'ru-movies': { id: 5, kind: 'movie', origin: 'ru' },
  'foreign-series': { id: 4, kind: 'series', origin: 'foreign' },
  'ru-series': { id: 16, kind: 'series', origin: 'ru' },
};

const YEARS = ['2025', '2026'];
const MAX_GROUPS = 60;
const MAX_EXTRA = 20; // сверх лимита берём карточки, в которых есть раздачи со своих трекеров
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

/** Чужие трекеры пишут год по-разному: «(2026)», «[2026]», «.2026.», «2026 BDRip». */
function looseYear(title) {
  const m = /(?:^|[^\d])(2025|2026)(?![\d])/.exec(String(title || ''));
  return m ? m[1] : '';
}
const yearFor = (it) => yearOf(it.title) || (it.sourceId === 'custom' ? looseYear(it.title) : '');
const isNew = (it) => YEARS.includes(yearFor(it));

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

function describe(title, forcedYear) {
  let base = String(title).split(/\s*[[(]/)[0].trim();
  if (!/\s/.test(base) && /[._]/.test(base)) {
    // «Dune.Part.Two.2026.1080p.WEB-DL»: заменяем точки и режем по году или качеству
    base = base.replace(/[._]+/g, ' ').split(/\s+(?:2025|2026|2160p|1080p|720p|480p|WEB|BDRip|BluRay|HDRip|HDTV|DVDRip)\b/i)[0].trim();
  }
  const parts = base.split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
  const ru = parts[0] || '';
  const en = parts.slice(1).find((p) => /[A-Za-z]/.test(p)) || '';
  const year = forcedYear || yearOf(title);
  return { ru, en, year, key: ru ? norm(ru) + '|' + year : '' };
}

/** Для раздач со своих трекеров, где нет разделов: фильм или сериал, наше или зарубежное. */
function classify(title) {
  const kind = /(?:\bS\d{1,2}\b|\bS\d{1,2}\s?E\d|\d+\s*[xх×]\s*\d+|сезон|сери[яиюй]|сериал|\bseason\b|\bepisodes?\b)/i.test(title) ? 'series' : 'movie';
  const base = String(title).split(/\s*[[(]/)[0];
  const parts = base.split(/\s+\/\s+/);
  const cyr = /[А-Яа-яЁё]/.test(parts[0]);
  const latinOriginal = parts.slice(1).some((p) => /[A-Za-z]/.test(p));
  const origin = cyr && !latinOriginal ? 'ru' : 'foreign';
  return { kind, origin };
}

const score = (v) => (v.seeds > 0 ? 1e6 : 0) + (v.pref > 0 ? 5e5 : 0) + v.pref * 1e4 + Math.min(v.seeds, 9999);

/** Склеивает раздачи одного фильма или сериала в карточки; лучший вариант первым. */
function groupReleases(items, kind) {
  const seen = new Set();
  const map = new Map();
  for (const it of items) {
    const year = yearFor(it);
    if (!YEARS.includes(year)) continue;
    if (it.hash) { if (seen.has(it.hash)) continue; seen.add(it.hash); }
    const d = describe(it.title, year);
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
      source: it.source || 'Rutor',
      custom: it.sourceId === 'custom',
    });
  }
  // «Уличный боец / Street Fighter» на Rutor и «Street Fighter» на другом трекере: одна карточка
  const byOriginal = new Map();
  for (const g of map.values()) if (g.original) byOriginal.set(norm(g.original) + '|' + g.year, g);
  for (const [key, g] of [...map]) {
    if (/[А-Яа-яЁё]/.test(g.title)) continue;
    const target = byOriginal.get(norm(g.title) + '|' + g.year);
    if (target && target !== g) {
      target.versions.push(...g.versions);
      target.ts = Math.max(target.ts, g.ts);
      map.delete(key);
    }
  }
  const all = [...map.values()].sort((a, b) => b.ts - a.ts);
  const groups = all.slice(0, MAX_GROUPS)
    .concat(all.slice(MAX_GROUPS).filter((g) => g.versions.some((v) => v.custom)).slice(0, MAX_EXTRA));
  for (const g of groups) {
    g.versions.sort((a, b) => score(b) - score(a));
    g.versions = g.versions.slice(0, 6);
  }
  return groups;
}

const customCache = new Map(); // трекер|год -> { at, items }: одни и те же запросы нужны всем четырём разделам

async function customItems(tracker, year, ctx) {
  const key = tracker.url + '|' + year;
  const hit = customCache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60 * 1000) return hit.items;
  const items = await searchCustom(tracker, year, ctx);
  customCache.set(key, { at: Date.now(), items });
  return items;
}

async function rutorItems(cat, ctx) {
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
    if (items.length) return items;
    lastErr = first || new Error('неожиданный ответ сайта');
  }
  throw lastErr || new Error('нет доступных зеркал');
}

/** Возвращает { groups, warnings }: warnings — какие трекеры не ответили. */
async function loadCategory(catKey, ctx) {
  const cat = CATS[catKey];
  if (!cat) throw new Error('неизвестный раздел');
  const warnings = [];
  const trackers = (ctx.cfg.customTrackers || []).filter((t) => t && t.url);

  const [rutor, ...customs] = await Promise.all([
    rutorItems(cat, ctx).then((items) => ({ items }), (error) => ({ items: [], error })),
    ...trackers.map((t) => Promise.all(YEARS.map((y) => customItems(t, y, ctx).catch((error) => ({ error }))))
      .then((lists) => ({ tracker: t, lists }))),
  ]);
  if (rutor.error) warnings.push({ source: 'Rutor', error: shortError(rutor.error) });

  const items = rutor.items.slice();
  for (const c of customs) {
    const name = c.tracker.name || c.tracker.url;
    const failed = c.lists.filter((l) => l && l.error);
    if (failed.length === c.lists.length) { warnings.push({ source: name, error: shortError(failed[0].error) }); continue; }
    for (const list of c.lists) {
      if (!Array.isArray(list)) continue;
      for (const it of list) {
        const info = classify(it.title);
        if (info.kind === cat.kind && info.origin === cat.origin) items.push({ ...it, source: name });
      }
    }
  }
  if (!items.length) throw rutor.error || new Error('нет раздач');
  return { groups: groupReleases(items, cat.kind), warnings };
}

/** Постер: первое изображение в блоке описания (Rutor), иначе og:image страницы. */
async function resolvePoster(ctx, pageUrl, headers) {
  const html = await getText(ctx, pageUrl, { timeout: 12000, headers: headers || {} });
  const i = html.indexOf('id="details"');
  if (i >= 0) {
    for (const m of html.slice(i, i + 8000).matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      const src = decodeEntities(m[1]);
      if (/^https?:\/\//i.test(src)) return src;
    }
    return '';
  }
  const og = /<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(html)
    || /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i.exec(html);
  if (og) { try { return new URL(decodeEntities(og[1]), pageUrl).href; } catch { /* битый адрес */ } }
  return '';
}

module.exports = { CATS, loadCategory, groupReleases, resolvePoster, parseRuDate, yearOf, looseYear, qualityOf, classify, customCache };
