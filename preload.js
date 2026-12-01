'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch, cb) => {
  const handler = (_e, data) => cb(data);
  ipcRenderer.on(ch, handler);
  return () => ipcRenderer.removeListener(ch, handler);
};

contextBridge.exposeInMainWorld('rin', {
  getSettings: () => call('settings:get'),
  setSettings: (patch) => call('settings:set', patch),
  chooseDir: () => call('dialog:dir'),
  openDownloadsFolder: (dir) => call('shell:folder', dir),

  search: (query, searchId) => call('search:run', query, searchId),
  onSearchStatus: (cb) => on('search:status', cb),

  add: (item) => call('dl:add', item),
  list: () => call('dl:list'),
  pause: (id) => call('dl:pause', id),
  resume: (id) => call('dl:resume', id),
  remove: (id, deleteFiles) => call('dl:remove', id, deleteFiles),
  openFolder: (id) => call('dl:open', id),
  onDownloads: (cb) => on('dl:update', cb),

  loadNovelty: (cat, force) => call('novelty:load', cat, force),
  noveltyPosters: (cat) => call('novelty:posters', cat),
  onPoster: (cb) => on('novelty:poster', cb),

  openTracker: (url) => call('tracker:open', url),
  testTracker: (entry, query) => call('tracker:test', entry, query),
  openLog: () => call('log:open'),

  openUrl: (url) => call('shell:url', url),
  copy: (text) => call('clip:copy', text),
});
