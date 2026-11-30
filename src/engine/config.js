'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  theme: 'dark-midnight',
  font: 'Roboto',
  downloadDir: '',
  v: 2,
  resultLimit: 40,
  proxy: '',
  sources: { rutor: true, tpb: true, yts: true },
  rutorHosts: ['rutor.info', 'rutor.is', 'rutor.org'],
  torznab: [],
  customTrackers: [],
  announce: [],
  seedAfterDone: false,
};

function clean(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULTS, sources: { ...DEFAULTS.sources } };
  if (typeof s.theme === 'string' && /^[a-z0-9-]{1,40}$/.test(s.theme)) out.theme = s.theme;
  if (typeof s.font === 'string' && s.font.length <= 60) out.font = s.font;
  if (typeof s.downloadDir === 'string') out.downloadDir = s.downloadDir.slice(0, 500);
  if (Number.isFinite(Number(s.resultLimit))) out.resultLimit = Math.min(50, Math.max(5, Math.round(Number(s.resultLimit))));
  if (s.v !== 2) out.resultLimit = DEFAULTS.resultLimit; // старые настройки: переходим на 40 результатов
  if (typeof s.proxy === 'string') {
    const p = s.proxy.trim().slice(0, 200);
    out.proxy = /^(https?|socks[45]?):\/\/[^\s]+$/i.test(p) ? p : '';
  }
  if (s.sources && typeof s.sources === 'object') {
    for (const k of Object.keys(DEFAULTS.sources)) if (typeof s.sources[k] === 'boolean') out.sources[k] = s.sources[k];
  }
  if (Array.isArray(s.rutorHosts)) {
    const hosts = s.rutorHosts
      .map((h) => String(h).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''))
      .filter((h) => /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(h));
    if (hosts.length) out.rutorHosts = [...new Set(hosts)].slice(0, 10);
  }
  if (Array.isArray(s.torznab)) {
    out.torznab = s.torznab
      .filter((t) => t && typeof t.url === 'string' && /^https?:\/\//i.test(t.url.trim()))
      .map((t) => ({ name: String(t.name || 'Jackett').trim().slice(0, 40) || 'Jackett', url: t.url.trim().slice(0, 600) }))
      .slice(0, 10);
  }
  if (Array.isArray(s.customTrackers)) {
    out.customTrackers = s.customTrackers
      .map((t) => ({
        name: String((t && t.name) || '').trim().slice(0, 40),
        url: String((t && t.url) || '').trim().slice(0, 500),
        cookie: String((t && t.cookie) || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 4000),
      }))
      .filter((t) => /^(https?:\/\/)?[^\s/]+\.[^\s/]+/i.test(t.url))
      .slice(0, 20);
  }
  if (Array.isArray(s.announce)) {
    out.announce = [...new Set(s.announce.map((a) => String(a).trim()).filter((a) => /^(udp|https?|wss?):\/\/\S+$/i.test(a)))].slice(0, 30);
  }
  if (typeof s.seedAfterDone === 'boolean') out.seedAfterDone = s.seedAfterDone;
  return out;
}

function load(file) {
  try {
    return clean(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return clean({});
  }
}

function save(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8');
}

module.exports = { DEFAULTS, clean, load, save };
