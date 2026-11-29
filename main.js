'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, net, session, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const config = require('./src/engine/config');
const { runSearch } = require('./src/engine/search');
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
    settings = config.clean({ ...settings, ...(patch && typeof patch === 'object' ? patch : {}) });
    config.save(settingsFile(), settings);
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
      fetch: (u, o) => net.fetch(u, o),
      cfg: settings,
      onStatus: (s) => { statuses.set(s.id, s); send('search:status', { searchId, ...s }); },
    });
    return { searchId, results, statuses: [...statuses.values()] };
  });

  ipcMain.handle('dl:add', async (_e, item) => {
    try {
      const magnet = item && typeof item.magnet === 'string' && item.magnet.startsWith('magnet:?') ? item.magnet : '';
      const torrentUrl = item && isHttp(item.torrentUrl) ? item.torrentUrl : '';
      if (!magnet && !torrentUrl) return { ok: false, error: 'у раздачи нет ссылки' };
      const r = await downloader.add({ title: String(item.title || '').slice(0, 300), magnet, torrentUrl });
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
    await applyProxy();
    downloader = new Downloader({
      fetch: (u, o) => net.fetch(u, o),
      getSettings: () => settings,
      getDefaultDir: defaultDir,
      storeFile: path.join(app.getPath('userData'), 'downloads.json'),
      onChange: (list) => send('dl:update', list),
    });
    createWindow();
    downloader.start().catch((e) => {
      console.error('Не удалось запустить торрент-движок:', e);
      dialog.showErrorBox('Rin-torrent', 'Не удалось запустить торрент-движок:\n' + ((e && e.message) || e));
    });
  });

  app.on('window-all-closed', () => app.quit());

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
