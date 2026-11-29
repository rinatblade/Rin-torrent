'use strict';

const { parseSize, decodeEntities, stripTags, btih, buildMagnet, extractTags, formatBytes } = require('./util');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

async function getText(ctx, url, { timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await ctx.fetch(url, {
      signal: ctl.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.8' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    const cs = (/charset=([\w-]+)/i.exec(ct) || [])[1] || 'utf-8';
    try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────── Rutor (РФ) ─────────────────────────

function parseRutor(html, host) {
  const out = [];
  for (const row of html.split(/<tr[\s>]/)) {
    const mag = /href="(magnet:[^"]+)"/.exec(row);
    if (!mag) continue;
    const t = /<a[^>]+href="(\/torrent\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(row);
    if (!t) continue;
    const dl = /<a[^>]+class="downgif"[^>]*href="([^"]+)"/.exec(row)
      || /<a[^>]+href="(\/download\/[^"]+)"/.exec(row);

    const cells = row.split(/<td\b/).slice(1).map((c) => c.replace(/^[^>]*>/, ''));
    const date = cells.length ? stripTags(cells[0]) : '';
    // размер ищем только в ячейках, где нет ссылки на раздачу (иначе заденем «1.4GB» в названии)
    let size = 0;
    for (const c of cells) {
      if (c.includes('/torrent/')) continue;
      size = parseSize(stripTags(c));
      if (size) break;
    }
    const green = /class="green"[^>]*>([\s\S]*?)<\/span>/.exec(row);
    const red = /class="red"[^>]*>([\s\S]*?)<\/span>/.exec(row);
    const magnet = decodeEntities(mag[1]);
    const title = stripTags(t[2]);
    out.push({
      sourceId: 'rutor',
      source: 'Rutor',
      title,
      size,
      seeds: green ? parseInt(stripTags(green[1]), 10) || 0 : 0,
      peers: red ? parseInt(stripTags(red[1]), 10) || 0 : 0,
      date,
      magnet,
      hash: btih(magnet),
      torrentUrl: dl ? 'https://' + host + decodeEntities(dl[1]) : '',
      pageUrl: 'https://' + host + decodeEntities(t[1]),
      tags: extractTags(title),
    });
  }
  return out;
}

async function searchRutor(q, ctx) {
  const hosts = (ctx.cfg.rutorHosts && ctx.cfg.rutorHosts.length) ? ctx.cfg.rutorHosts : ['rutor.info'];
  let lastErr;
  for (const h of hosts) {
    try {
      const html = await getText(ctx, `https://${h}/search/0/0/000/0/${encodeURIComponent(q)}`);
      const items = parseRutor(html, h);
      if (items.length || /Результаты поиска|Найдено|ничего не найдено/i.test(html)) return items;
      lastErr = new Error('неожиданный ответ сайта');
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('нет доступных зеркал');
}

// ───────────────────────── The Pirate Bay (apibay) ─────────────────────────

const TPB_CATS = { 1: 'Аудио', 2: 'Видео', 3: 'Программы', 4: 'Игры', 5: 'Для взрослых', 6: 'Другое' };

function parseTpb(json) {
  if (!Array.isArray(json) || (json.length === 1 && String(json[0].id) === '0')) return [];
  return json
    .filter((x) => x && x.info_hash && !/^0+$/.test(x.info_hash))
    .map((x) => {
      const hash = String(x.info_hash).toLowerCase();
      const catTag = TPB_CATS[Math.floor(Number(x.category) / 100)];
      const tags = extractTags(x.name);
      if (catTag && !tags.includes(catTag)) tags.unshift(catTag);
      return {
        sourceId: 'tpb',
        source: 'Pirate Bay',
        title: String(x.name),
        size: Number(x.size) || 0,
        seeds: Number(x.seeders) || 0,
        peers: Number(x.leechers) || 0,
        date: x.added ? new Date(Number(x.added) * 1000).toLocaleDateString('ru-RU') : '',
        magnet: buildMagnet(hash, x.name),
        hash,
        torrentUrl: '',
        pageUrl: 'https://thepiratebay.org/description.php?id=' + x.id,
        tags: tags.slice(0, 6),
      };
    });
}

async function searchTpb(q, ctx) {
  const txt = await getText(ctx, `https://apibay.org/q.php?q=${encodeURIComponent(q)}&cat=0`);
  return parseTpb(JSON.parse(txt));
}

// ───────────────────────── YTS (фильмы) ─────────────────────────

function parseYts(json) {
  const movies = (json && json.data && json.data.movies) || [];
  const out = [];
  for (const m of movies) {
    for (const t of m.torrents || []) {
      if (!t.hash) continue;
      const hash = String(t.hash).toLowerCase();
      const title = `${m.title_long || m.title} [${t.quality} ${t.type || ''}]`.replace(/\s+\]/, ']');
      const tags = [String(m.year), t.quality, t.type, ...(m.genres || []).slice(0, 2)]
        .filter(Boolean);
      if (m.rating) tags.push('★ ' + m.rating);
      out.push({
        sourceId: 'yts',
        source: 'YTS',
        title,
        size: Number(t.size_bytes) || 0,
        seeds: Number(t.seeds) || 0,
        peers: Number(t.peers) || 0,
        date: t.date_uploaded ? t.date_uploaded.slice(0, 10) : '',
        magnet: buildMagnet(hash, m.title_long || m.title),
        hash,
        torrentUrl: t.url || '',
        pageUrl: m.url || '',
        tags: [...new Set(tags)].slice(0, 6),
      });
    }
  }
  return out;
}

async function searchYts(q, ctx) {
  let lastErr;
  for (const h of ['yts.mx', 'yts.lt', 'yts.am']) {
    try {
      const txt = await getText(ctx, `https://${h}/api/v2/list_movies.json?query_term=${encodeURIComponent(q)}&limit=20&sort_by=seeds`);
      return parseYts(JSON.parse(txt));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// ───────────────────────── Torznab (Jackett / Prowlarr) ─────────────────────────
// Через Jackett/Prowlarr можно подключить закрытые трекеры (RuTracker, Kinozal, NNMClub и др.),
// в том числе казахстанские, если они есть в индексаторах.

function xmlTag(block, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(block);
  if (!m) return '';
  return decodeEntities(m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')).trim();
}

function parseTorznab(xml, fallbackName) {
  const out = [];
  for (const item of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
    const attrs = {};
    item.replace(/<(?:torznab|newznab):attr\s+name="([^"]+)"\s+value="([^"]*)"/g, (_, k, v) => { attrs[k] = decodeEntities(v); return ''; });
    const title = xmlTag(item, 'title');
    const link = xmlTag(item, 'link');
    const enclosure = (/<enclosure[^>]+url="([^"]+)"/.exec(item) || [])[1];
    let magnet = attrs.magneturl || (link.startsWith('magnet:') ? link : '');
    let hash = (attrs.infohash || '').toLowerCase() || btih(magnet);
    if (!magnet && hash) magnet = buildMagnet(hash, title);
    const torrentUrl = decodeEntities(enclosure || (/^https?:/.test(link) ? link : ''));
    if (!magnet && !torrentUrl) continue;
    const indexer = xmlTag(item, 'jackettindexer') || xmlTag(item, 'prowlarrindexer') || fallbackName || 'Torznab';
    const seeds = Number(attrs.seeders) || 0;
    const peers = Number(attrs.peers) ? Math.max(0, Number(attrs.peers) - seeds) : Number(attrs.leechers) || 0;
    const pub = xmlTag(item, 'pubDate');
    out.push({
      sourceId: 'torznab',
      source: indexer,
      title,
      size: Number(xmlTag(item, 'size')) || Number(attrs.size) || 0,
      seeds,
      peers,
      date: pub ? new Date(pub).toLocaleDateString('ru-RU') : '',
      magnet,
      hash,
      torrentUrl,
      pageUrl: xmlTag(item, 'comments') || '',
      tags: extractTags(title),
    });
  }
  return out;
}

function torznabProvider(entry) {
  return {
    id: 'torznab:' + entry.name,
    name: entry.name,
    group: 'torznab',
    async run(q, ctx) {
      const base = String(entry.url).trim();
      const url = base + (base.includes('?') ? '&' : '?') + 't=search&q=' + encodeURIComponent(q);
      const xml = await getText(ctx, url, { timeout: 20000 });
      if (/<error\s/i.test(xml)) throw new Error(stripTags((/<error[^>]*description="([^"]*)"/.exec(xml) || [])[1] || 'ошибка индексатора'));
      return parseTorznab(xml, entry.name);
    },
  };
}

function buildProviders(cfg) {
  const list = [];
  const src = cfg.sources || {};
  if (src.rutor !== false) list.push({ id: 'rutor', name: 'Rutor', group: 'ru', run: searchRutor });
  if (src.tpb !== false) list.push({ id: 'tpb', name: 'Pirate Bay', group: 'intl', run: searchTpb });
  if (src.yts !== false) list.push({ id: 'yts', name: 'YTS', group: 'intl', run: searchYts });
  for (const t of cfg.torznab || []) {
    if (t && t.url && /^https?:\/\//i.test(t.url)) list.push(torznabProvider({ name: t.name || 'Jackett', url: t.url }));
  }
  return list;
}

module.exports = { buildProviders, parseRutor, parseTpb, parseYts, parseTorznab, formatBytes };
