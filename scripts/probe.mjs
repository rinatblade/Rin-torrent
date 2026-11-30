// Диагностика: какая версия WebTorrent умеет добавлять magnet и качать.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ver = (n) => { try { return require(n + '/package.json').version; } catch { return '?'; } };
console.log('webtorrent', ver('webtorrent'), '| parse-torrent', ver('parse-torrent'), '| uint8-util', ver('uint8-util'), '| node', process.version);
const mod = await import('webtorrent');
const WebTorrent = mod.default || mod;
const client = new WebTorrent({ utp: false });
client.on('error', (e) => console.log('client error:', e && e.message));
const magnet = 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Fexodus.desync.com%3A6969%2Fannounce&tr=wss%3A%2F%2Ftracker.btorrent.xyz&tr=wss%3A%2F%2Ftracker.openwebtorrent.com';
process.on('uncaughtException', (e) => { console.log('RESULT FAIL (uncaught):', e.message); process.exit(1); });
let t;
try { t = client.add(magnet, { path: './probe-dl' }); } catch (e) { console.log('RESULT FAIL (add):', e.message); process.exit(1); }
t.on('error', (e) => console.log('torrent error:', e.message));
const t0 = Date.now();
for (let i = 0; i < 75; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  if (i % 10 === 9) console.log(`[${((Date.now() - t0) / 1000) | 0}s] ready=${t.ready} peers=${t.numPeers} downloaded=${t.downloaded}`);
  if (t.downloaded > 2 * 1024 * 1024) { console.log(`RESULT OK: downloaded ${t.downloaded} bytes, peers ${t.numPeers}`); process.exit(0); }
}
console.log(`RESULT FAIL (timeout): ready=${t.ready} peers=${t.numPeers} downloaded=${t.downloaded}`);
process.exit(1);
