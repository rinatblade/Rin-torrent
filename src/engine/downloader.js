'use strict';

const fs = require('fs');
const path = require('path');
const { btih } = require('./util');

/**
 * Менеджер закачек поверх WebTorrent.
 * Список закачек хранится в JSON-файле: после перезапуска приложения
 * незавершённые закачки продолжаются (уже скачанные куски проверяются заново).
 */
class Downloader {
  constructor({ fetch, getSettings, getDefaultDir, storeFile, logFile, onChange }) {
    this.logFile = logFile || '';
    this.fetch = fetch;
    this.getSettings = getSettings;
    this.getDefaultDir = getDefaultDir;
    this.storeFile = storeFile;
    this.onChange = onChange || (() => {});
    this.entries = new Map();   // id(info-hash) -> запись
    this.torrents = new Map();  // id -> живой torrent WebTorrent
    this.client = null;
    this.timer = null;
  }

  async start() {
    const mod = await import('webtorrent');
    const WebTorrent = mod.default || mod;
    this.client = new WebTorrent({ utp: false });
    this.client.on('error', (e) => { console.error('[webtorrent]', e && e.message); this.log('ОШИБКА клиента: ' + (e && e.message)); });
    this.log('торрент-движок запущен, webtorrent ' + (WebTorrent.VERSION || ''));
    this._load();
    for (const e of this.entries.values()) if (!e.done && !e.paused && e.magnet) this._attach(e, e.magnet);
    this.timer = setInterval(() => this.onChange(this.list()), 1000);
  }

  log(msg) {
    if (!this.logFile) return;
    try {
      fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
      try { if (fs.statSync(this.logFile).size > 400000) fs.writeFileSync(this.logFile, ''); } catch { /* файла ещё нет */ }
      fs.appendFileSync(this.logFile, new Date().toISOString() + '  ' + msg + '\n');
    } catch { /* журнал не критичен */ }
  }

  _opts(entry) {
    const announce = (this.getSettings().announce || []).slice();
    return announce.length ? { path: entry.dir, announce } : { path: entry.dir };
  }

  _load() {
    try {
      const arr = JSON.parse(fs.readFileSync(this.storeFile, 'utf8'));
      for (const e of arr) if (e && e.id && e.dir) this.entries.set(e.id, e);
    } catch { /* первый запуск */ }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.storeFile), { recursive: true });
      fs.writeFileSync(this.storeFile, JSON.stringify([...this.entries.values()]), 'utf8');
    } catch (e) {
      console.error('[downloads] не удалось сохранить список', e.message);
    }
  }

  _targetDir() {
    const dir = this.getSettings().downloadDir || this.getDefaultDir();
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  _attach(entry, source, existing) {
    const t = existing || this.client.add(source, this._opts(entry));
    this.torrents.set(entry.id, t);
    entry.startedAt = Date.now();
    this.log(`старт «${entry.title}» (${entry.id}) в ${entry.dir}`);
    let wires = 0;
    t.on('wire', () => { wires++; if (wires === 1) this.log(`первый участник найден: ${entry.id}`); });
    t.on('metadata', () => this.log(`получены данные раздачи: ${entry.id}, файлов ${t.files ? t.files.length : '?'}`));
    t.on('noPeers', (kind) => this.log(`нет участников (${kind}): ${entry.id}`));
    t.on('ready', () => {
      entry.title = t.name || entry.title;
      entry.length = t.length;
      if (t.magnetURI) entry.magnet = t.magnetURI;
      entry.error = null;
      this._save();
    });
    t.on('done', () => {
      entry.done = true;
      entry.length = t.length;
      entry.finishedAt = Date.now();
      this._save();
      if (!this.getSettings().seedAfterDone) {
        this.torrents.delete(entry.id);
        t.destroy();
      }
      this.onChange(this.list());
    });
    t.on('error', (e) => {
      entry.error = (e && e.message) || 'ошибка торрента';
      this.log(`ОШИБКА ${entry.id}: ${entry.error}`);
      this._save();
    });
    t.on('warning', (e) => this.log(`предупреждение ${entry.id}: ${(e && e.message) || e}`));
    return t;
  }

  /** item: {title, magnet?, torrentUrl?} */
  async add(item) {
    if (!this.client) throw new Error('движок ещё запускается, попробуйте через секунду');
    const dir = this._targetDir();
    let source = item.magnet;
    let id = btih(item.magnet);

    if (!source) {
      const res = await this.fetch(item.torrentUrl, item.headers ? { headers: item.headers } : undefined);
      if (!res.ok) throw new Error('не удалось получить .torrent-файл (HTTP ' + res.status + ')');
      source = Buffer.from(await res.arrayBuffer());
      if (source.length < 20 || source[0] !== 0x64) throw new Error('сайт вернул не торрент-файл (возможно, нужна авторизация)');
    }

    if (id) {
      const existing = this.entries.get(id);
      if (existing && !existing.done) { if (existing.paused) this.resume(id); return { duplicate: true, id }; }
      if (existing && existing.done) this.entries.delete(id); // перекачать
    }

    const entry = { id: id || '', title: item.title || 'Загрузка…', magnet: item.magnet || '', dir, done: false, length: 0, addedAt: Date.now(), error: null };
    if (id) {
      this.entries.set(id, entry);
      this._attach(entry, source);
      this._save();
      this.onChange(this.list());
      return { id };
    }

    // .torrent-файл без magnet: info-hash узнаём от WebTorrent
    return await new Promise((resolve, reject) => {
      const t = this.client.add(source, this._opts(entry));
      const fail = (e) => reject(e instanceof Error ? e : new Error(String(e)));
      t.once('error', fail);
      t.once('infoHash', () => {
        t.removeListener('error', fail);
        entry.id = t.infoHash;
        if (this.entries.has(entry.id)) { t.destroy(); return resolve({ duplicate: true, id: entry.id }); }
        this.entries.set(entry.id, entry);
        this._attach(entry, source, t); // подхватываем уже созданный торрент
        this._save();
        this.onChange(this.list());
        resolve({ id: entry.id });
      });
    });
  }

  // Пауза полностью останавливает торрент (файлы остаются на диске), продолжение проверяет их и качает дальше.
  pause(id) {
    const e = this.entries.get(id);
    const t = this.torrents.get(id);
    if (!e || e.done || e.paused || !e.magnet) return;
    if (t) {
      e.length = t.length || e.length;
      e.savedDownloaded = t.downloaded;
      e.savedProgress = t.progress;
      this.torrents.delete(id);
      t.destroy();
    }
    e.paused = true;
    this.log(`пауза: ${id}`);
    this._save();
    this.onChange(this.list());
  }

  resume(id) {
    const e = this.entries.get(id);
    if (!e || e.done || !e.paused || !e.magnet) return;
    e.paused = false;
    this.log(`продолжение: ${id}`);
    this._attach(e, e.magnet);
    this._save();
    this.onChange(this.list());
  }

  remove(id, deleteFiles) {
    const e = this.entries.get(id);
    const t = this.torrents.get(id);
    let name = (t && t.name) || (e && e.title) || '';
    const dir = e && e.dir;
    if (t) { this.torrents.delete(id); t.destroy({ destroyStore: !!deleteFiles }); }
    this.entries.delete(id);
    this._save();
    if (deleteFiles && !t && e && dir && name) this._deleteDownloaded(dir, name);
    this.onChange(this.list());
  }

  _deleteDownloaded(dir, name) {
    // защита: удаляем только то, что лежит внутри папки закачки
    if (name === '.' || name === '..' || /[\\/]/.test(name)) return;
    const target = path.resolve(dir, name);
    if (!target.startsWith(path.resolve(dir) + path.sep)) return;
    fs.rm(target, { recursive: true, force: true }, () => {});
  }

  folderOf(id) {
    const e = this.entries.get(id);
    if (!e) return null;
    const t = this.torrents.get(id);
    const name = (t && t.name) || e.title;
    const full = name ? path.join(e.dir, name) : e.dir;
    return fs.existsSync(full) ? full : e.dir;
  }

  list() {
    return [...this.entries.values()]
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((e) => {
        const t = this.torrents.get(e.id);
        const done = !!e.done;
        return {
          id: e.id,
          title: (t && t.ready && t.name) || e.title,
          dir: e.dir,
          done,
          error: e.error || null,
          paused: !!e.paused,
          metadata: t ? !!t.ready : true,
          length: t && t.length ? t.length : e.length,
          downloaded: done ? e.length : (t ? t.downloaded : (e.savedDownloaded || 0)),
          progress: done ? 1 : (t ? t.progress : (e.savedProgress || 0)),
          downloadSpeed: t && !done ? t.downloadSpeed : 0,
          uploadSpeed: t ? t.uploadSpeed : 0,
          peers: t ? t.numPeers : 0,
          eta: t && !done && Number.isFinite(t.timeRemaining) ? t.timeRemaining : 0,
          waited: t && !done && e.startedAt ? Date.now() - e.startedAt : 0,
        };
      });
  }

  async shutdown() {
    clearInterval(this.timer);
    this._save();
    if (this.client) await new Promise((r) => this.client.destroy(() => r()));
  }
}

module.exports = { Downloader };
