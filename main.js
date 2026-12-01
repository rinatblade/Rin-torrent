'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, net, session, Menu, clipboard, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const config = require('./src/engine/config');
const { runSearch } = require('./src/engine/search');
const custom = require('./src/engine/custom');
const novelty = require('./src/engine/novelty');
const { shortError } = require('./src/engine/util');
const { Downloader } = require('./src/engine/downloader');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let settings = config.clean({});
  let downloader = null;

  const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
  const defaultDir = () => path.join(app.getPath('downloads'), 'Rin-torrent');
  const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
  const isHttp = (u) => /^https?:\/\//i.test(String(u || ''));

  async function applyProxy() {
    try {
      await session.defaultSession.setProxy(settings.proxy ? { proxyRules: settings.proxy } : { mode: 'system' });
    } catch (e) {
      console.error('proxy', e.message);
    }
  }

  function createWindow() {
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1180,
      height: 780,
      minWidth: 920,
      minHeight: 620,
      title: 'Rin-torrent',
      icon: path.join(__dirname, 'build', 'icon.png'),
      backgroundColor: '#0b1020',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.once('ready-to-show', () => win.show());
    win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isHttp(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('closed', () => { win = null; });
  }

  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  // ── IPC ──────────────────────────────────────────────

  ipcMain.handle('settings:get', () => ({ ...settings, effectiveDir: settings.downloadDir || defaultDir() }));

  ipcMain.handle('settings:set', async (_e, patch) => {
    const before = JSON.stringify([settings.customTrackers, settings.rutorHosts, settings.proxy]);
    settings = config.clean({ ...settings, ...(patch && typeof patch === 'object' ? patch : {}) });
    config.save(settingsFile(), settings);
    if (before !== JSON.stringify([settings.customTrackers, settings.rutorHosts, settings.proxy])) {
      noveltyLists.clear();
      novelty.customCache.clear();
    }
    await applyProxy();
    return { ...settings, effectiveDir: settings.downloadDir || defaultDir() };
  });

  ipcMain.handle('dialog:dir', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Папка для сохранения закачек',
      defaultPath: settings.downloadDir || defaultDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  ipcMain.handle('search:run', async (_e, query, searchId) => {
    query = String(query || '').trim().slice(0, 200);
    if (!query) return { searchId, results: [], statuses: [] };
    const statuses = new Map();
    const results = await runSearch(query, {
      fetch: smartFetch,
      browserGet,
      cfg: settings,
      onStatus: (s) => { statuses.set(s.id, s); send('search:status', { searchId, ...s }); },
    });
    return { searchId, results, statuses: [...statuses.values()] };
  });

  // ── Встроенный браузер для сайтов с Cloudflare / входом ──────────
  // Окно с постоянным разделом cookie: войдите на сайте один раз («Открыть сайт» в
  // настройках трекера), дальше поиск и скачивание идут уже с вашей сессией.
  const TRACKER_PART = 'persist:trackers';
  const trackerHost = (url) => {
    try {
      const host = new URL(url).hostname;
      return settings.customTrackers.some((t) => { const th = custom.normalizeBase(t.url).hostname; return host === th || host.endsWith('.' + th); });
    } catch { return false; }
  };
  async function browserGet(url) {
    if (!trackerHost(url)) throw new Error('HTTP 403');
    const w = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { partition: TRACKER_PART, sandbox: true, contextIsolation: true, javascript: true } });
    w.webContents.setUserAgent(require('./src/engine/http').UA);
    try {
      await Promise.race([w.loadURL(url), new Promise((_, rej) => setTimeout(() => rej(new Error('таймаут')), 25000))]).catch((e) => {
        if (!/ERR_ABORTED/.test(String(e && e.message))) throw e;
      });
      let html = '';
      for (let i = 0; i < 25; i++) {            // проверка Cloudflare занимает несколько секунд
        html = await w.webContents.executeJavaScript('document.documentElement.outerHTML');
        const title = w.webContents.getTitle();
        if (!/just a moment|checking your browser|attention required|проверка|DDoS-Guard/i.test(title + ' ' + html.slice(0, 3000))) break;
        await new Promise((ok) => setTimeout(ok, 1000));
      }
      if (/cf-challenge|Just a moment|cf-turnstile/i.test(html.slice(0, 6000)) && html.length < 60000) throw new Error('сайт просит проверку: нажмите «Открыть сайт» в настройках трекера');
      return html;
    } finally {
      if (!w.isDestroyed()) w.destroy();
    }
  }
  // сайты из списка «своих трекеров» открываем сессией встроенного браузера (cookie входа и Cloudflare)
  let uaSet = false;
  const smartFetch = (u, o) => (trackerHost(u) && (uaSet || (uaSet = !!session.fromPartition(TRACKER_PART).setUserAgent(require('./src/engine/http').UA) || true))
    ? session.fromPartition(TRACKER_PART).fetch(u, { ...(o || {}), credentials: 'include' })
    : net.fetch(u, o));
  const mkCtx = () => ({ fetch: smartFetch, cfg: settings, browserGet });

  ipcMain.handle('tracker:open', async (_e, url) => {
    if (!isHttp(url)) return { ok: false, error: 'нет адреса' };
    const base = custom.normalizeBase(url);
    const w = new BrowserWindow({ width: 1100, height: 800, title: 'Rin-torrent — ' + base.hostname, autoHideMenuBar: true, webPreferences: { partition: TRACKER_PART, sandbox: true, contextIsolation: true } });
    w.webContents.setUserAgent(require('./src/engine/http').UA);
    w.webContents.setWindowOpenHandler(({ url: u }) => { if (isHttp(u)) w.loadURL(u); return { action: 'deny' }; });
    w.loadURL(base.origin + '/').catch(() => {});
    return { ok: true };
  });

  // Cookie своего трекера, если ссылка ведёт на его сайт
  const headersFor = (url) => {
    try {
      const host = new URL(url).hostname;
      for (const t of settings.customTrackers) {
        const th = custom.normalizeBase(t.url).hostname;
        if (t.cookie && (host === th || host.endsWith('.' + th))) return { Cookie: t.cookie };
      }
    } catch { /* не адрес */ }
    return undefined;
  };

  ipcMain.handle('tracker:test', async (_e, entry, query) => {
    try {
      const cfg = config.clean({ customTrackers: [entry] });
      const t = cfg.customTrackers[0];
      if (!t) return { ok: false, error: 'Адрес сайта указан неверно. Пример: rutracker.org или https://сайт/search?q={q}' };
      custom.clearCache();
      const items = await custom.searchCustom(t, String(query || 'фильм').slice(0, 100), mkCtx());
      const magnets = items.filter((i) => i.magnet).length;
      return { ok: true, count: items.length, magnets, sample: items[0] ? items[0].title : '' };
    } catch (e) {
      return { ok: false, error: shortError(e) };
    }
  });

  ipcMain.handle('log:open', async () => {
    const f = path.join(app.getPath('userData'), 'rin-torrent.log');
    if (!fs.existsSync(f)) fs.writeFileSync(f, '');
    return shell.openPath(f);
  });


  // ── Новинки ──────────────────────────────────────────
  const posterFile = () => path.join(app.getPath('userData'), 'posters.json');
  let posterCache = {};            // страница раздачи -> адрес постера
  let posterSaveTimer = null;
  const noveltyLists = new Map();  // раздел -> { at, groups }
  let posterRun = 0;

  function loadPosterCache() {
    try { posterCache = JSON.parse(fs.readFileSync(posterFile(), 'utf8')) || {}; } catch { posterCache = {}; }
  }
  function savePosterCache() {
    clearTimeout(posterSaveTimer);
    posterSaveTimer = setTimeout(() => {
      try {
        const keys = Object.keys(posterCache);
        if (keys.length > 1500) for (const k of keys.slice(0, keys.length - 1500)) delete posterCache[k];
        fs.writeFileSync(posterFile(), JSON.stringify(posterCache), 'utf8');
      } catch { /* кэш не критичен */ }
    }, 1500);
  }

  // Картинку скачивает само приложение (без Referer, любые хосты), сжимает до миниатюры
  // и отдаёт окну как data: — так не мешают защита от хотлинка и блокировки в окне.
  const thumbCache = new Map();    // адрес картинки -> data:URL
  async function thumbnail(url) {
    if (thumbCache.has(url)) return thumbCache.get(url);
    const res = await net.fetch(url, { headers: { 'User-Agent': require('./src/engine/http').UA, Accept: 'image/*,*/*;q=0.5' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    let img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) {
      // формат, который не разбирает nativeImage (webp/avif/svg): отдаём как есть, окно покажет сам
      const ct = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (/^image\/(webp|avif|gif|png|jpeg)$/.test(ct) && buf.length < 1.5 * 1024 * 1024) {
        const raw = `data:${ct};base64,${buf.toString('base64')}`;
        thumbCache.set(url, raw);
        return raw;
      }
      throw new Error('не картинка (' + (ct || 'тип не указан') + ')');
    }
    const { width, height } = img.getSize();
    if (width < 60 || height < 60) throw new Error('слишком маленькая (значок)');
    if (width > 320) img = img.resize({ width: 320, quality: 'good' });
    const data = 'data:image/jpeg;base64,' + img.toJPEG(82).toString('base64');
    if (thumbCache.size > 400) thumbCache.delete(thumbCache.keys().next().value);
    thumbCache.set(url, data);
    return data;
  }

  // Постеры подгружаются в фоне по 4 за раз, карточки появляются сразу
  async function fillPosters(catKey, groups) {
    const run = ++posterRun;
    const queue = groups.filter((g) => !g.poster && g.versions[0] && g.versions[0].pageUrl);
    const ctx = mkCtx();
    const worker = async () => {
      while (queue.length && run === posterRun) {
        const g = queue.shift();
        const pageUrl = g.versions[0].pageUrl;
        try {
          let url = posterCache[pageUrl];
          if (!url) {
            url = await novelty.resolvePoster(ctx, pageUrl, headersFor(pageUrl));
            posterCache[pageUrl] = url || '';
            savePosterCache();
          }
          if (!url) { downloader && downloader.log('на странице нет картинки: ' + pageUrl); continue; }
          g.poster = await thumbnail(url);
          send('novelty:poster', { cat: catKey, key: g.key, poster: g.poster });
        } catch (e) { try { console.error('постер:', pageUrl, e && e.message); downloader && downloader.log('постер не загрузился: ' + pageUrl + ' — ' + (e && e.message)); } catch { /* */ } }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  ipcMain.handle('novelty:posters', (_e, catKey) => {
    const l = noveltyLists.get(catKey);
    const out = {};
    if (l) for (const g of l.groups) if (g.poster) out[g.key] = g.poster;
    return out;
  });

  ipcMain.handle('novelty:load', async (_e, catKey, force) => {
    try {
      const cached = noveltyLists.get(catKey);
      if (!force && cached && Date.now() - cached.at < 15 * 60 * 1000) {
        fillPosters(catKey, cached.groups);
        return { groups: cached.groups, warnings: cached.warnings };
      }
      const { groups, warnings } = await novelty.loadCategory(catKey, mkCtx());
      for (const g of groups) { const u = g.versions[0] && posterCache[g.versions[0].pageUrl]; g.poster = (u && thumbCache.get(u)) || ''; }
      noveltyLists.set(catKey, { at: Date.now(), groups, warnings });
      fillPosters(catKey, groups);
      return { groups, warnings };
    } catch (e) {
      return { error: shortError(e) };
    }
  });

  ipcMain.handle('dl:add', async (_e, item) => {
    try {
      let magnet = item && typeof item.magnet === 'string' && item.magnet.startsWith('magnet:?') ? item.magnet : '';
      let torrentUrl = item && isHttp(item.torrentUrl) ? item.torrentUrl : '';
      if (!magnet && !torrentUrl && item && isHttp(item.pageUrl)) {
        // у раздачи нет прямой ссылки: открываем её страницу и ищем magnet или .torrent
        const link = await custom.resolveLink(mkCtx(), item.pageUrl, headersFor(item.pageUrl) || {});
        magnet = link.magnet || '';
        torrentUrl = link.torrentUrl || '';
      }
      if (!magnet && !torrentUrl) return { ok: false, error: 'у раздачи нет ссылки' };
      const r = await downloader.add({ title: String(item.title || '').slice(0, 300), magnet, torrentUrl, headers: torrentUrl ? headersFor(torrentUrl) : undefined });
      return { ok: true, ...r };
    } catch (e) {
      return { ok: false, error: (e && e.message) || 'не удалось начать закачку' };
    }
  });

  ipcMain.handle('dl:list', () => (downloader ? downloader.list() : []));
  ipcMain.handle('dl:pause', (_e, id) => downloader && downloader.pause(String(id)));
  ipcMain.handle('dl:resume', (_e, id) => downloader && downloader.resume(String(id)));

  ipcMain.handle('dl:remove', async (_e, id, deleteFiles) => {
    if (deleteFiles) {
      const r = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Удалить вместе с файлами', 'Отмена'],
        defaultId: 1,
        cancelId: 1,
        title: 'Удаление',
        message: 'Удалить закачку и скачанные файлы с диска?',
      });
      if (r.response !== 0) return false;
    }
    downloader.remove(String(id), !!deleteFiles);
    return true;
  });

  ipcMain.handle('dl:open', (_e, id) => {
    const p = downloader && downloader.folderOf(String(id));
    if (p) shell.showItemInFolder(p);
  });

  ipcMain.handle('shell:url', (_e, url) => { if (isHttp(url)) shell.openExternal(url); });
  ipcMain.handle('shell:folder', async (_e, dir) => {
    const target = String(dir || settings.downloadDir || defaultDir());
    fs.mkdirSync(target, { recursive: true });
    return shell.openPath(target);
  });
  ipcMain.handle('clip:copy', (_e, text) => { clipboard.writeText(String(text || '')); return true; });

  // ── запуск ───────────────────────────────────────────

  app.whenReady().then(async () => {
    settings = config.load(settingsFile());
    loadPosterCache();
    await applyProxy();
    downloader = new Downloader({
      fetch: smartFetch,
      getSettings: () => settings,
      getDefaultDir: defaultDir,
      storeFile: path.join(app.getPath('userData'), 'downloads.json'),
      logFile: path.join(app.getPath('userData'), 'rin-torrent.log'),
      onChange: (list) => send('dl:update', list),
    });
    createWindow();
    if (process.env.RIN_SELFTEST) {
      downloader.start().then(() => selfTest()).catch((e) => { selfLog('РЕЗУЛЬТАТ: FAIL запуск движка: ' + ((e && e.stack) || e)); app.exit(1); });
      return;
    }
    downloader.start().catch((e) => {
      console.error('Не удалось запустить торрент-движок:', e);
      dialog.showErrorBox('Rin-torrent', 'Не удалось запустить торрент-движок:\n' + ((e && e.message) || e));
    });
  });

  // Самопроверка (запуск с RIN_SELFTEST=1): собранное приложение качает первые МБ свободного фильма Sintel.
  function selfLog(msg) {
    console.log(msg);
    try { if (process.env.RIN_SELFTEST_OUT) fs.appendFileSync(process.env.RIN_SELFTEST_OUT, msg + '\n'); } catch { /* нет файла */ }
  }
  // Интерфейс целиком: открыть «Новинки» и посчитать показанные постеры
  async function uiPosterTest() {
    const wc = win.webContents;
    if (wc.isLoading()) await new Promise((ok) => wc.once('did-finish-load', ok));
    await wc.executeJavaScript("document.querySelector('[data-tab=new]').click()");
    let st = { cards: 0, ready: 0 };
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, 1500));
      st = await wc.executeJavaScript("({cards: document.querySelectorAll('.ncard').length, ready: document.querySelectorAll('.poster-img.ready').length, err: (document.querySelector('#newEmpty')||{}).textContent||''})");
      if (st.ready >= 3) break;
    }
    selfLog(`ПОСТЕРЫ: карточек ${st.cards}, с картинкой ${st.ready} ${st.err ? '(' + String(st.err).slice(0, 120) + ')' : ''}`);
    selfLog(st.ready >= 3 ? 'ПОСТЕРЫ: OK' : 'ПОСТЕРЫ: FAIL');
  }

  async function selfTest() {
    const os = require('os');
    try { await uiPosterTest(); } catch (e) { selfLog('ПОСТЕРЫ: FAIL ' + (e && e.message)); }
    const { buildMagnet } = require('./src/engine/util');
    settings = { ...settings, downloadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'rin-app-selftest-')), announce: [] };
    const t0 = Date.now();
    const sec = () => ((Date.now() - t0) / 1000).toFixed(0) + 'с';
    const r = await downloader.add({ title: 'Sintel', magnet: buildMagnet('08ada5a7a6183aae1e09d831df6748d566095a10', 'Sintel') });
    selfLog('добавлено: ' + JSON.stringify(r));
    for (let i = 0; i < 110; i++) {
      await new Promise((res) => setTimeout(res, 1000));
      const x = downloader.list()[0];
      if (!x) break;
      if (x.error) { selfLog('РЕЗУЛЬТАТ: FAIL ' + x.error); return app.exit(1); }
      if (i % 10 === 9) selfLog(`[${sec()}] пиров ${x.peers}, скачано ${x.downloaded}, данные раздачи: ${x.metadata}`);
      if (x.downloaded > 3 * 1024 * 1024) { selfLog(`РЕЗУЛЬТАТ: OK скачано ${x.downloaded} байт за ${sec()}, пиров ${x.peers}`); return app.exit(0); }
    }
    selfLog('РЕЗУЛЬТАТ: FAIL ничего не скачано за 110 секунд');
    app.exit(1);
  }

  app.on('window-all-closed', () => { if (!process.env.RIN_SELFTEST) app.quit(); });

  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting || !downloader) return;
    e.preventDefault();
    quitting = true;
    const done = () => app.exit(0);
    downloader.shutdown().then(done, done);
    setTimeout(done, 4000);
  });
}
