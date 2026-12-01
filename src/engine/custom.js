'use strict';

const { getText } = require('./http');
const { parseSize, decodeEntities, stripTags, btih, extractTags } = require('./util');

/**
 * «Свой трекер»: пользователь вводит адрес сайта (или шаблон поиска с {q}).
 * Поиск на сайте определяется автоматически, выдача разбирается эвристиками.
 * Это работает не с каждым сайтом, поэтому в настройках есть кнопка «Проверить».
 */

const PATTERNS = [
  '/search/0/0/000/0/{q}',
  '/search?q={q}',
  '/index.php?do=search&subaction=search&story={q}',
  '/tracker.php?nm={q}',
  '/browse.php?search={q}',
  '/search.php?keywords={q}',
  '/search/?keyword={q}',
  '/?s={q}',
  '/?search={q}',
  '/torrents.php?search={q}',
  '/search/{q}',
];

const FIELD_RE = /^(q|s|search|query|keywords?|nm|story|text|searchstring|search_text|find|term)$/i;
const DL_RE = /(?:\.torrent(?:[?#]|$)|download\.php|dl\.php|\/download\/|\/dl\/|getfile|\/get\/|\bd\.php\?)/i;
const cache = new Map(); // origin -> найденный шаблон поиска

function normalizeBase(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('не указан адрес');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return new URL(s.replace(/\{q\}/g, 'q'));
}

function abs(href, base) {
  try { return new URL(decodeEntities(href), base).href; } catch { return ''; }
}

function discoverFormTemplate(html, baseUrl) {
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = m[1];
    const body = m[2];
    const method = (/method=["']?(\w+)/i.exec(attrs) || [])[1] || 'get';
    if (method.toLowerCase() !== 'get') continue;
    let field = null;
    const params = [];
    for (const im of body.matchAll(/<input\b([^>]*)>/gi)) {
      const a = im[1];
      const name = (/name=["']([^"']+)/i.exec(a) || [])[1];
      if (!name) continue;
      const type = (/type=["']?(\w+)/i.exec(a) || [])[1] || 'text';
      const value = decodeEntities((/value=["']([^"']*)/i.exec(a) || [])[1] || '');
      if (!field && FIELD_RE.test(name) && /^(text|search)$/i.test(type)) field = name;
      else if (/^hidden$/i.test(type)) params.push([name, value]);
    }
    if (!field) continue;
    let url;
    try { url = new URL(decodeEntities((/action=["']([^"']*)/i.exec(attrs) || [])[1] || '') || '/', baseUrl); } catch { continue; }
    const qs = [...url.searchParams.entries(), ...params].map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v));
    qs.push(encodeURIComponent(field) + '={q}');
    return url.origin + url.pathname + '?' + qs.join('&');
  }
  return null;
}

function parseGeneric(html, baseUrl, source) {
  html = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const useful = (b) => /href=["']magnet:/i.test(b) || parseSize(stripTags(b)) > 0;
  let blocks = html.split(/<tr[\s>]/i).slice(1);
  if (blocks.filter(useful).length < 2) {
    const alt = html.split(/<(?:li|article)[\s>]/i).slice(1);
    if (alt.filter(useful).length > blocks.filter(useful).length) blocks = alt;
  }
  if (!blocks.some(useful)) {
    blocks = [];
    for (const m of html.matchAll(/href=["']magnet:/gi)) blocks.push(html.slice(Math.max(0, m.index - 700), m.index + 700));
  }

  const out = [];
  const seen = new Set();
  for (const b of blocks) {
    if (b.length > 8000) continue;
    const mag = (/href=["'](magnet:[^"']+)/i.exec(b) || [])[1];
    const magnet = mag ? decodeEntities(mag) : '';

    let torrentUrl = '';
    for (const m of b.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)) {
      if (/^(magnet:|javascript:|#)/i.test(m[1])) continue;
      if (DL_RE.test(m[1])) { torrentUrl = abs(m[1], baseUrl); break; }
    }

    let title = '';
    let pageUrl = '';
    const dn = magnet && (/[?&]dn=([^&]+)/.exec(magnet) || [])[1];
    if (dn) {
      try {
        const t = decodeURIComponent(dn.replace(/\+/g, ' '));
        if (!/^[\w.-]+\.[a-z]{2,}$/i.test(t)) title = t; // dn=rutor.info и подобные не считаем названием
      } catch { /* битая кодировка */ }
    }
    let best = '';
    for (const m of b.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = (/href=["']([^"']*)/i.exec(m[1]) || [])[1];
      if (!href || /^(magnet:|javascript:|#|mailto:)/i.test(href) || DL_RE.test(href)) continue;
      const text = stripTags(m[2]);
      if (text.length > best.length && text.length <= 300) { best = text; pageUrl = abs(href, baseUrl); }
    }
    if (!title) title = best;
    if (title.length < 4) continue;

    const size = parseSize(stripTags(b).replace(title, ''));
    if (!magnet && !torrentUrl && !(pageUrl && size)) continue;

    const num = (re) => { const m = re.exec(b); return m ? parseInt(m[1], 10) || 0 : 0; };
    const seeds = num(/class=["'][^"']*(?:seed|green|\bsid\b|\bsd\b)[^"']*["'][^>]*>\s*(?:<[^>]+>\s*|&nbsp;\s*)*(\d+)/i);
    const peers = num(/class=["'][^"']*(?:leech|\bred\b|peer|\blee\b|\blch\b)[^"']*["'][^>]*>\s*(?:<[^>]+>\s*|&nbsp;\s*)*(\d+)/i);
    const hash = btih(magnet);
    const key = hash || (title.toLowerCase() + '|' + size);
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      sourceId: 'custom',
      source,
      title,
      size,
      seeds,
      peers,
      date: '',
      magnet,
      hash,
      torrentUrl,
      pageUrl,
      lazy: !magnet && !torrentUrl,
      tags: extractTags(title),
    });
    if (out.length >= 60) break;
  }
  return out;
}

/** Запасной разбор для сайтов-«новостей» (DLE): в выдаче только карточки, ссылка и размер — на странице раздачи. */
function parseCards(html, baseUrl, source) {
  html = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = (/href=["']([^"']*)/i.exec(m[1]) || [])[1];
    if (!href || !/\/\d+-[^\/?#]+\.html?$/i.test(href.split('?')[0])) continue;
    const alt = (/<img\b[^>]*\balt=["']([^"']+)/i.exec(m[2]) || [])[1] || '';
    const title = (stripTags(m[2]) || decodeEntities(alt)).replace(/\s+/g, ' ').trim();
    if (title.length < 6 || title.length > 200 || /^(читать|подробнее|скачать|далее|смотреть)/i.test(title)) continue;
    const pageUrl = abs(href, baseUrl);
    if (!pageUrl || seen.has(pageUrl)) continue;
    seen.add(pageUrl);
    out.push({ sourceId: 'custom', source, title, size: 0, seeds: 0, peers: 0, date: '', magnet: '', hash: '', torrentUrl: '', pageUrl, lazy: true, tags: extractTags(title) });
    if (out.length >= 40) break;
  }
  return out;
}

async function searchCustom(entry, query, ctx) {
  const base = normalizeBase(entry.url);
  const headers = entry.cookie ? { Cookie: entry.cookie } : {};
  const source = entry.name || base.hostname;
  const enc = encodeURIComponent(query);
  const attempt = async (tpl) => {
    const url = tpl.replace(/\{q\}/g, enc);
    const html = await getText(ctx, url, { headers });
    const items = parseGeneric(html, url, source);
    return items.length ? items : parseCards(html, url, source);
  };

  if (/\{q\}/.test(entry.url)) {
    return attempt(/^https?:/i.test(entry.url) ? entry.url.trim() : 'https://' + entry.url.trim());
  }

  const cached = cache.get(base.origin);
  if (cached) {
    try { return await attempt(cached); } catch { cache.delete(base.origin); }
  }

  // главная страница: если есть форма поиска — берём её адрес (ошибка здесь = сайт недоступен)
  const home = await getText(ctx, base.href, { headers });
  const templates = [];
  const form = discoverFormTemplate(home, base.href);
  if (form) templates.push(form);
  for (const p of PATTERNS) templates.push(base.origin + p);

  let answered = false;
  let lastErr;
  for (const tpl of templates.slice(0, 6)) {
    try {
      const items = await attempt(tpl);
      answered = true;
      if (items.length) { cache.set(base.origin, tpl); return items; }
    } catch (e) {
      lastErr = e;
    }
  }
  if (answered) return [];
  throw lastErr || new Error('не удалось найти поиск на сайте');
}

/** Для результата без прямой ссылки: открываем страницу раздачи и ищем magnet или .torrent. */
function findLink(html, pageUrl) {
  const mag = /href=["'](magnet:[^"']+)/i.exec(html);
  if (mag) return { magnet: decodeEntities(mag[1]) };
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)) {
    if (!/^(magnet:|javascript:|#)/i.test(m[1]) && DL_RE.test(m[1])) return { torrentUrl: abs(m[1], pageUrl) };
  }
  return null;
}

async function resolveLink(ctx, pageUrl, headers = {}) {
  const html = await getText(ctx, pageUrl, { headers });
  let found = findLink(html, pageUrl);
  if (!found && ctx.browserGet) {
    // ссылка может появляться скриптом: открываем страницу во встроенном браузере
    try { found = findLink(await ctx.browserGet(pageUrl), pageUrl); } catch { /* остаётся ошибка ниже */ }
  }
  if (found) return found;
  throw new Error('на странице раздачи нет ссылки на торрент. Если трекер требует вход, укажите Cookie в настройках трекера');
}

function cachedTemplate(origin) { return cache.get(origin) || ''; }
function clearCache() { cache.clear(); }

module.exports = { searchCustom, parseGeneric, parseCards, discoverFormTemplate, resolveLink, normalizeBase, cachedTemplate, clearCache };
