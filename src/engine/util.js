'use strict';

const UNITS = {
  KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4,
  'КБ': 1024, 'МБ': 1024 ** 2, 'ГБ': 1024 ** 3, 'ТБ': 1024 ** 4,
};

const DEFAULT_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://opentor.net:6969',
];

function formatBytes(n) {
  n = Number(n);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return n.toFixed(digits).replace('.', ',') + ' ' + u[i];
}

function parseSize(text) {
  const m = /(\d+(?:[.,]\d+)?)\s*(TB|GB|MB|KB|ТБ|ГБ|МБ|КБ)/i.exec(String(text || ''));
  if (!m) return 0;
  return Math.round(parseFloat(m[1].replace(',', '.')) * UNITS[m[2].toUpperCase()]);
}

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&#x27;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return decodeEntities(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32ToHex(s) {
  let bits = '';
  for (const ch of s.toUpperCase()) {
    const v = B32.indexOf(ch);
    if (v < 0) return '';
    bits += v.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex.slice(0, 40);
}

/** Возвращает info-hash (40 hex, нижний регистр) из magnet-ссылки или ''. */
function btih(magnet) {
  const m = /xt=urn:btih:([A-Za-z0-9]+)/i.exec(String(magnet || ''));
  if (!m) return '';
  const raw = m[1];
  if (raw.length === 40) return raw.toLowerCase();
  if (raw.length === 32) return base32ToHex(raw);
  return '';
}

function buildMagnet(hash, name) {
  let m = 'magnet:?xt=urn:btih:' + hash;
  if (name) m += '&dn=' + encodeURIComponent(name);
  for (const t of DEFAULT_TRACKERS) m += '&tr=' + encodeURIComponent(t);
  return m;
}

const TAG_RULES = [
  [/\b(?:19[3-9]\d|20[0-3]\d)\b/, (m) => m[0]],
  [/\b(?:2160p|4K|UHD)\b/i, () => '4K'],
  [/\b1080[pi]\b/i, () => '1080p'],
  [/\b720p\b/i, () => '720p'],
  [/\b(?:480p|SD)\b/i, () => '480p'],
  [/BD\s?Remux/i, () => 'BDRemux'],
  [/\b(?:BDRip|BluRay|Blu-Ray|BRRip)\b/i, () => 'BDRip'],
  [/\b(?:WEB-?DL(?:Rip)?|WEBRip)\b/i, () => 'WEB-DL'],
  [/\bHDRip\b/i, () => 'HDRip'],
  [/\b(?:DVD\d?|DVDRip)\b/i, () => 'DVD'],
  [/\b(?:HDTV|TVRip|SATRip)\b/i, () => 'TV'],
  [/\b(?:CAMRip|CAM|Telesync|TS|TC)\b/i, () => 'CAM'],
  [/\b(?:HEVC|x265|H\.?265)\b/i, () => 'HEVC'],
  [/\b(?:x264|H\.?264|AVC)\b/i, () => 'H.264'],
  [/Дублирован|Дубляж|\bDub\b/i, () => 'Дубляж'],
  [/\b(?:MVO|Многоголос)/i, () => 'Многоголосый'],
  [/\b(?:DVO|Двухголос)/i, () => 'Двухголосый'],
  [/\b(?:AVO|Авторск)/i, () => 'Авторский'],
  [/Оригинал|\bOriginal\b/i, () => 'Оригинал'],
  [/Субтитр|\bSub(?:s|bed)?\b/i, () => 'Субтитры'],
  [/Лицензи/i, () => 'Лицензия'],
  [/Re-?Pack/i, () => 'RePack'],
  [/Portable/i, () => 'Portable'],
  [/\bISO\b/, () => 'ISO'],
  [/\bx64\b/i, () => 'x64'],
];

function extractTags(title, max = 6) {
  const out = [];
  for (const [re, fn] of TAG_RULES) {
    const m = re.exec(title || '');
    if (!m) continue;
    const t = fn(m);
    if (!out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function shortError(e) {
  const msg = String((e && (e.message || e)) || 'ошибка');
  if (e && e.name === 'AbortError') return 'таймаут';
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/i.test(msg)) return 'сайт недоступен (DNS)';
  if (/TIMED_OUT|ETIMEDOUT|abort/i.test(msg)) return 'таймаут';
  if (/ERR_CONNECTION_(REFUSED|RESET|CLOSED)|ECONN/i.test(msg)) return 'соединение отклонено';
  if (/HTTP (403|451)/.test(msg)) return 'доступ закрыт (' + msg.replace('HTTP ', '') + ')';
  return msg.length > 70 ? msg.slice(0, 67) + '…' : msg;
}

module.exports = {
  formatBytes, parseSize, decodeEntities, stripTags, btih, buildMagnet,
  extractTags, shortError, DEFAULT_TRACKERS,
};
