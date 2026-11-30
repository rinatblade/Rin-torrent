'use strict';
// Самопроверка закачки: тот же Downloader, что и в приложении.
// Скачивает первые мегабайты Sintel (открытый фильм Blender Foundation, лицензия CC BY).
const os = require('os');
const fs = require('fs');
const path = require('path');
const { Downloader } = require('../src/engine/downloader');
const { buildMagnet } = require('../src/engine/util');

const HASH = '08ada5a7a6183aae1e09d831df6748d566095a10';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rin-selftest-'));
const logFile = path.join(dir, 'selftest.log');
const t0 = Date.now();
const sec = () => ((Date.now() - t0) / 1000).toFixed(1) + 'с';

(async () => {
  const dl = new Downloader({
    fetch: (u, o) => fetch(u, o),
    getSettings: () => ({ downloadDir: dir, announce: [], seedAfterDone: false }),
    getDefaultDir: () => dir,
    storeFile: path.join(dir, 'downloads.json'),
    logFile,
    onChange: () => {},
  });
  await dl.start();
  const r = await dl.add({ title: 'Sintel', magnet: buildMagnet(HASH, 'Sintel') });
  console.log('добавлено:', JSON.stringify(r));

  let meta = false;
  let result = 'FAIL: за 120 секунд ничего не скачано';
  for (let i = 0; i < 120; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    const x = dl.list()[0];
    if (!x) { result = 'FAIL: запись пропала'; break; }
    if (x.error) { result = 'FAIL: ' + x.error; break; }
    if (x.metadata && !meta) { meta = true; console.log(`[${sec()}] данные раздачи получены: «${x.title}», ${x.length} байт`); }
    if (i % 10 === 9) console.log(`[${sec()}] пиров ${x.peers}, скачано ${x.downloaded}, метаданные: ${x.metadata}`);
    if (x.downloaded > 3 * 1024 * 1024) { result = `OK: скачано ${x.downloaded} байт за ${sec()}, пиров ${x.peers}`; break; }
  }
  console.log('---- журнал ----');
  try { console.log(fs.readFileSync(logFile, 'utf8')); } catch { console.log('(журнал пуст)'); }
  console.log('РЕЗУЛЬТАТ: ' + result);
  await dl.shutdown();
  process.exit(result.startsWith('OK') ? 0 : 1);
})().catch((e) => { console.error('РЕЗУЛЬТАТ: FAIL (исключение) ' + (e && e.stack || e)); process.exit(1); });
