'use strict';

const { buildProviders } = require('./providers');
const { shortError } = require('./util');

/**
 * Параллельный поиск по всем включённым источникам.
 * onStatus({id, name, group, state: 'loading'|'ok'|'error', count?, error?}) вызывается по мере готовности.
 */
function withTimeout(promise, ms) {
  let timer;
  const t = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('таймаут'), { name: 'AbortError' })), ms); });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}

async function runSearch(query, { fetch, cfg, onStatus, browserGet }) {
  const providers = buildProviders(cfg);
  const ctx = { fetch, cfg, browserGet };
  const notify = (s) => { try { onStatus && onStatus(s); } catch { /* UI мог закрыться */ } };

  providers.forEach((p) => notify({ id: p.id, name: p.name, group: p.group, state: 'loading' }));

  const lists = await Promise.all(providers.map(async (p) => {
    try {
      const items = await withTimeout(p.run(query, ctx), 45000);
      notify({ id: p.id, name: p.name, group: p.group, state: 'ok', count: items.length });
      return items;
    } catch (e) {
      notify({ id: p.id, name: p.name, group: p.group, state: 'error', error: shortError(e) });
      return [];
    }
  }));

  // объединяем, убираем дубли по info-hash (оставляем раздачу с большим числом сидов)
  const byKey = new Map();
  for (const it of lists.flat()) {
    if (!it.title || (!it.magnet && !it.torrentUrl)) continue;
    const key = it.hash || (it.title.toLowerCase() + '|' + it.size);
    const prev = byKey.get(key);
    if (!prev || it.seeds > prev.seeds) byKey.set(key, it);
  }
  const limit = Math.min(50, Math.max(5, Number(cfg.resultLimit) || 20));
  return [...byKey.values()]
    .sort((a, b) => (b.seeds - a.seeds) || (b.peers - a.peers) || (b.size - a.size))
    .slice(0, limit)
    .map((it, i) => ({ ...it, key: String(i) }));
}

module.exports = { runSearch };
