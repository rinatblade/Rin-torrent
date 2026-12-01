(() => {
  'use strict';

  const THEMES = window.RIN_THEMES;
  const FONTS = window.RIN_FONTS;
  const rin = window.rin;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }

  function fmtBytes(n) {
    n = Number(n);
    if (!Number.isFinite(n) || n <= 0) return '—';
    const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2).replace('.', ',') + ' ' + u[i];
  }
  const fmtSpeed = (n) => fmtBytes(n) + '/с';
  function fmtEta(ms) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const s = Math.round(ms / 1000);
    const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    if (hh) return `${hh} ч ${String(mm).padStart(2, '0')} мин`;
    if (mm) return `${mm} мин ${String(ss).padStart(2, '0')} с`;
    return `${ss} с`;
  }
  function hueOf(str) {
    let x = 7;
    for (const ch of str) x = (x * 31 + ch.charCodeAt(0)) % 360;
    return x;
  }

  let settings = null;
  let searchSeq = 0;
  let activeSearch = 0;
  const chips = new Map();
  const dlView = new Map();
  const startedHashes = new Set();

  // ───────── тема и шрифт ─────────

  function applyTheme(id) {
    const t = THEMES.find((x) => x.id === id) || THEMES[0];
    const s = document.documentElement.style;
    s.setProperty('--bg-a', t.a); s.setProperty('--bg-b', t.b); s.setProperty('--bg-c', t.c);
    s.setProperty('--blob1', t.p); s.setProperty('--blob2', t.q); s.setProperty('--accent', t.accent);
    if (t.calm) s.setProperty('--blob-opacity', '.26'); else s.removeProperty('--blob-opacity');
    document.documentElement.dataset.mode = t.mode;
    $$('.swatch').forEach((el) => el.classList.toggle('active', el.dataset.id === t.id));
  }

  function applyFont(name) {
    document.documentElement.style.setProperty('--font', `"${name}", "Segoe UI", system-ui, sans-serif`);
    $$('.fontbtn').forEach((el) => el.classList.toggle('active', el.dataset.name === name));
  }

  function loadFonts() {
    // несколько небольших запросов: одно неверное имя семейства не ломает остальные
    for (let i = 0; i < FONTS.length; i += 6) {
      const fam = FONTS.slice(i, i + 6).map((f) => 'family=' + encodeURIComponent(f).replace(/%20/g, '+')).join('&');
      document.head.append(h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?${fam}&display=swap` }));
    }
  }

  // ───────── общие помощники ─────────

  let toastTimer = 0;
  function toast(msg, kind) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'toast show' + (kind === 'error' ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast' + (kind === 'error' ? ' error' : ''); }, 3200);
  }

  function switchTab(name) {
    $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    if (name === 'new' && !noveltyCat) openNovelty('foreign-movies');
  }

  async function save(patch) {
    settings = await rin.setSettings(patch);
    $('#dirPath').textContent = settings.effectiveDir;
    return settings;
  }

  // ───────── поиск ─────────

  function showEmpty(title, text) {
    const box = $('#empty');
    box.replaceChildren(h('h2', { text: title }), text ? h('p', { text }) : null);
    box.hidden = false;
  }

  function setChip(s) {
    let c = chips.get(s.id);
    if (!c) { c = h('span', { class: 'chip' }); chips.set(s.id, c); $('#statusBar').append(c); }
    c.className = 'chip ' + s.state;
    c.title = s.state === 'error' ? s.error : '';
    const tail = s.state === 'loading' ? 'ищу…' : s.state === 'ok' ? String(s.count) : s.error;
    c.replaceChildren(h('span', { class: 'dot' }), s.name + ' ', h('b', { text: tail }));
  }

  async function doSearch(query) {
    query = query.trim();
    if (!query) return;
    const id = ++searchSeq;
    activeSearch = id;
    switchTab('search');
    chips.clear();
    $('#statusBar').replaceChildren();
    $('#results').replaceChildren();
    $('#empty').hidden = true;
    $('#searching').hidden = false;
    $('#goBtn').disabled = true;
    try {
      const r = await rin.search(query, id);
      if (id !== activeSearch) return;
      renderResults(r.results, query, r.statuses);
    } catch (e) {
      if (id === activeSearch) showEmpty('Поиск не удался', e && e.message ? e.message : 'Неизвестная ошибка');
    } finally {
      if (id === activeSearch) { $('#searching').hidden = true; $('#goBtn').disabled = false; }
    }
  }

  function renderResults(list, query, statuses) {
    const box = $('#results');
    box.replaceChildren();
    if (!list.length) {
      const allFailed = statuses.length && statuses.every((s) => s.state === 'error');
      if (allFailed) {
        showEmpty('Ни один трекер не ответил', 'Проверьте интернет. Если трекеры закрыты у вашего провайдера, добавьте зеркало или прокси в настройках.');
      } else {
        showEmpty(`По запросу «${query}» ничего не найдено`, 'Попробуйте короче или без года и качества. Вверху видно, какие трекеры ответили.');
      }
      return;
    }
    for (const r of list) box.append(resultRow(r));
  }

  function resultRow(r) {
    const hue = hueOf(r.source);
    const pct = Math.min(100, Math.round((Math.log10(r.seeds + 1) / 3) * 100));
    const dl = h('button', { class: 'btn primary', type: 'button', text: 'Скачать' });
    if (r.hash && startedHashes.has(r.hash)) { dl.textContent = 'В загрузках'; dl.className = 'btn started'; dl.disabled = true; }

    dl.addEventListener('click', async () => {
      dl.disabled = true;
      dl.textContent = 'Запускаю…';
      const res = await rin.add({ title: r.title, magnet: r.magnet, torrentUrl: r.torrentUrl, pageUrl: r.pageUrl });
      if (res.ok) {
        if (r.hash) startedHashes.add(r.hash);
        dl.textContent = res.duplicate ? 'Уже в загрузках' : 'Скачивается';
        dl.className = 'btn started';
        toast(res.duplicate ? 'Эта раздача уже в загрузках' : 'Загрузка началась. Следите за ней во вкладке «Загрузки»');
      } else {
        dl.disabled = false;
        dl.textContent = 'Скачать';
        toast(res.error || 'Не удалось начать загрузку', 'error');
      }
    });

    const copy = r.magnet ? h('button', {
      class: 'btn ghost small', type: 'button', text: 'Magnet', title: 'Скопировать magnet-ссылку',
      onclick: async () => { await rin.copy(r.magnet); toast('Magnet-ссылка скопирована'); },
    }) : null;
    const page = r.pageUrl ? h('button', {
      class: 'btn ghost small', type: 'button', text: 'Страница', title: 'Открыть раздачу на сайте',
      onclick: () => rin.openUrl(r.pageUrl),
    }) : null;

    return h('article', { class: 'row', style: `--src:hsl(${hue} 72% 56%);--src-text:hsl(${hue} 70% var(--src-l))` },
      h('span', { class: 'stripe' }),
      h('div', { class: 'main' },
        h('div', { class: 'srcline' }, h('span', { class: 'src', text: r.source }), r.date ? h('span', { class: 'muted', text: r.date }) : null),
        h('div', { class: 'title', title: r.title, text: r.title }),
        r.tags && r.tags.length ? h('div', { class: 'tags' }, r.tags.map((t) => h('span', { class: 'tag', text: t }))) : null),
      h('div', { class: 'size', text: fmtBytes(r.size) }),
      h('div', { class: 'health', title: 'Сиды (раздают) и пиры (качают)' },
        h('div', { class: 'hv' }, h('span', { class: 'seed', text: '▲ ' + r.seeds }), h('span', { class: 'peer', text: '▼ ' + r.peers })),
        h('div', { class: 'meter' }, h('i', { style: `width:${pct}%` }))),
      h('div', { class: 'actions' }, dl, copy, page));
  }

  // ───────── загрузки ─────────

  function createDl(d) {
    const title = h('div', { class: 'dl-title' });
    const fill = h('div', { class: 'fill' });
    const stats = h('div', { class: 'dl-stats' });
    const pause = h('button', { class: 'btn small', type: 'button' });
    const el = h('div', { class: 'dl' },
      title,
      h('div', { class: 'bar' }, fill),
      h('div', { class: 'dl-foot' },
        stats,
        h('div', { class: 'dl-actions' },
          pause,
          h('button', { class: 'btn small', type: 'button', text: 'Показать в папке', onclick: () => rin.openFolder(d.id) }),
          h('button', { class: 'btn small', type: 'button', text: 'Убрать из списка', onclick: () => rin.remove(d.id, false) }),
          h('button', { class: 'btn small danger', type: 'button', text: 'Удалить с файлами', onclick: () => rin.remove(d.id, true) }))));
    const view = { el, last: d };
    pause.addEventListener('click', () => (view.last.paused ? rin.resume(d.id) : rin.pause(d.id)));

    view.update = (x) => {
      view.last = x;
      title.textContent = x.title;
      fill.style.width = Math.round((x.progress || 0) * 1000) / 10 + '%';
      el.classList.toggle('done', x.done);
      el.classList.toggle('paused', x.paused && !x.done);
      el.classList.toggle('error', !!x.error);
      pause.hidden = x.done;
      pause.textContent = x.paused ? 'Продолжить' : 'Пауза';
      const pct = Math.round((x.progress || 0) * 100) + '%';
      const part = (label, value) => h('span', { text: label ? label + ' ' : '' }, h('b', { text: value }));
      let items;
      if (x.error) items = [h('span', { text: 'Ошибка: ' + x.error })];
      else if (x.done) items = [part('Готово,', fmtBytes(x.length))];
      else if (!x.metadata) {
        const slow = x.waited > 60000;
        items = [h('span', { text: slow
          ? 'Раздающих пока не нашлось. Подождите ещё или выберите раздачу с большим числом сидов. Если не помогает, разрешите Rin-torrent в брандмауэре Windows и проверьте журнал в настройках.'
          : 'Ищу раздающих и получаю данные раздачи…' })];
      }
      else if (x.paused) items = [part('На паузе,', pct), part('скачано', fmtBytes(x.downloaded) + ' из ' + fmtBytes(x.length))];
      else items = [part('', pct), part('скачано', fmtBytes(x.downloaded) + ' из ' + fmtBytes(x.length)),
        part('скорость', fmtSpeed(x.downloadSpeed)), part('осталось', fmtEta(x.eta)), part('пиров', String(x.peers))];
      stats.replaceChildren(...items);
    };
    return view;
  }

  function renderDownloads(list) {
    const box = $('#dlList');
    const seen = new Set();
    for (const d of [...list].reverse()) {
      seen.add(d.id);
      let v = dlView.get(d.id);
      if (!v) { v = createDl(d); dlView.set(d.id, v); box.prepend(v.el); }
      v.update(d);
      if (d.id) startedHashes.add(d.id);
    }
    for (const [id, v] of dlView) if (!seen.has(id)) { v.el.remove(); dlView.delete(id); }
    const active = list.filter((d) => !d.done).length;
    const badge = $('#dlBadge');
    badge.textContent = String(active);
    badge.hidden = active === 0;
    $('#dlEmpty').hidden = list.length > 0;
  }


  // ───────── новинки ─────────

  const NOVELTY = [
    { key: 'foreign-movies', title: 'Новые зарубежные фильмы', sub: '2025–26' },
    { key: 'ru-movies', title: 'Новые российские фильмы', sub: '2025–26' },
    { key: 'foreign-series', title: 'Новые зарубежные сериалы', sub: '2025–26' },
    { key: 'ru-series', title: 'Новые российские сериалы', sub: '2025–26' },
  ];
  let noveltyCat = '';
  let noveltyRun = 0;
  const noveltyCards = new Map();

  function buildNoveltyCats() {
    const box = $('#newCats');
    for (const c of NOVELTY) {
      box.append(h('button', {
        class: 'cat', type: 'button', role: 'tab', 'data-cat': c.key,
        onclick: () => openNovelty(c.key),
      }, h('span', { class: 'cat-title', text: c.title }), h('span', { class: 'cat-sub', text: c.sub })));
    }
    $('#newRefresh').addEventListener('click', () => { if (noveltyCat) openNovelty(noveltyCat, true); });
    $('#newTrkForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = $('#newTrkUrl').value.trim();
      if (!url) { toast('Впишите адрес сайта', 'error'); $('#newTrkUrl').focus(); return; }
      const before = settings.customTrackers.length;
      const s2 = await save({ customTrackers: [...settings.customTrackers, { name: $('#newTrkName').value.trim(), url, cookie: '' }] });
      if (s2.customTrackers.length === before) { toast('Адрес не похож на адрес сайта. Пример: tracker.example.kz', 'error'); return; }
      $('#newTrkName').value = '';
      $('#newTrkUrl').value = '';
      syncTrackerLists();
      toast('Трекер добавлен, обновляю новинки');
      openNovelty(noveltyCat || 'foreign-movies', true);
    });
  }

  // список трекеров показывается и в «Новинках», и в настройках: оба вида держим в согласии
  function syncTrackerLists() {
    renderNewTrackers();
    if ($('#customList')) renderCustom();
    renderPresets();
  }

  function renderNewTrackers() {
    const list = settings.customTrackers;
    $('#newTrkSummary').textContent = list.length ? `Мои трекеры для новинок (${list.length})` : 'Мои трекеры для новинок';
    $('#newTrkList').replaceChildren(...list.map((t, i) => h('span', { class: 'trk-chip' },
      h('span', { text: t.name || t.url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') }),
      h('button', {
        type: 'button', title: 'Убрать трекер', 'aria-label': 'Убрать трекер',
        onclick: async () => {
          await save({ customTrackers: settings.customTrackers.filter((_, j) => j !== i) });
          syncTrackerLists();
          if (noveltyCat) openNovelty(noveltyCat, true);
        },
      }, '×'))));
  }

  function setPoster(card, url) {
    const img = $('.poster-img', card);
    if (!img || !url) return;
    img.addEventListener('error', () => img.remove(), { once: true });
    img.addEventListener('load', () => img.classList.add('ready'), { once: true });
    img.src = url;
  }

  async function startVersion(g, v, card) {
    const mark = () => { card.classList.add('started'); $('.poster-state', card).textContent = 'Скачивается'; };
    if (v.hash && startedHashes.has(v.hash)) { toast('Эта раздача уже в загрузках'); mark(); return; }
    card.classList.add('busy');
    const res = await rin.add({ title: v.title, magnet: v.magnet, torrentUrl: v.torrentUrl, pageUrl: v.pageUrl });
    card.classList.remove('busy');
    if (res.ok) {
      if (v.hash) startedHashes.add(v.hash);
      mark();
      toast(res.duplicate ? 'Эта раздача уже в загрузках' : `Загрузка началась: ${g.title}`);
    } else {
      toast(res.error || 'Не удалось начать загрузку', 'error');
    }
  }

  function noveltyCard(g) {
    const v = g.versions[0];
    const hue = hueOf(g.title);
    const img = h('img', { class: 'poster-img', alt: '', referrerpolicy: 'no-referrer', draggable: 'false' });
    const poster = h('div', { class: 'poster', style: `--h:${hue}` },
      h('div', { class: 'poster-ph' }, h('span', { text: (g.title.match(/[A-Za-zА-Яа-я0-9]/) || ['?'])[0].toUpperCase() })),
      img,
      h('span', { class: 'badge-q' + (v.quality === 'CAM' ? ' cam' : ''), text: v.quality }),
      h('span', { class: 'badge-sz', text: fmtBytes(v.size) }),
      h('span', { class: 'badge-sd', title: 'Сидов (раздающих)', text: '▲ ' + v.seeds }),
      h('span', { class: 'poster-state', text: 'Скачать' }));

    const main = h('button', { class: 'ncard-main', type: 'button', title: 'Нажмите, чтобы сразу начать скачивание' },
      poster,
      h('span', { class: 'ntitle', text: g.title }),
      g.original ? h('span', { class: 'nsub', text: g.original }) : null,
      v.episode ? h('span', { class: 'nsub', text: v.episode }) : null);

    const card = h('article', { class: 'ncard' }, main);
    main.addEventListener('click', () => startVersion(g, v, card));

    if (g.versions.length > 1) {
      card.append(h('div', { class: 'vers' }, g.versions.map((x, i) => h('button', {
        class: 'ver' + (i === 0 ? ' main' : ''), type: 'button',
        title: x.title,
        onclick: () => startVersion(g, x, card),
      }, h('span', { text: x.label }), h('small', { text: fmtBytes(x.size) + (x.custom ? ', ' + x.source : '') })))));
    }
    if (v.hash && startedHashes.has(v.hash)) { card.classList.add('started'); $('.poster-state', card).textContent = 'Скачивается'; }
    if (g.poster) setPoster(card, g.poster);
    noveltyCards.set(g.key, card);
    return card;
  }

  async function openNovelty(cat, force) {
    noveltyCat = cat;
    const run = ++noveltyRun;
    $$('.cat').forEach((b) => { const on = b.dataset.cat === cat; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    noveltyCards.clear();
    $('#newGrid').replaceChildren();
    $('#newCount').textContent = '';
    $('#newEmpty').hidden = true;
    $('#newLoading').hidden = false;
    $('#newRefresh').disabled = true;
    const r = await rin.loadNovelty(cat, !!force);
    if (run !== noveltyRun) return;
    $('#newLoading').hidden = true;
    $('#newRefresh').disabled = false;
    const box = $('#newEmpty');
    if (r.error) {
      box.replaceChildren(h('h2', { text: 'Не удалось загрузить список' }),
        h('p', { text: `Причина: ${r.error}. Проверьте интернет. Если Rutor закрыт у вашего провайдера, добавьте зеркало или прокси в настройках.` }),
        h('p', {}, h('button', { class: 'btn', type: 'button', text: 'Повторить', onclick: () => openNovelty(cat, true) })));
      box.hidden = false;
      return;
    }
    if (!r.groups.length) {
      box.replaceChildren(h('h2', { text: 'Новинок пока нет' }), h('p', { text: 'В этом разделе не нашлось раздач 2025–2026 годов. Попробуйте обновить список позже.' + ((r.warnings || []).length ? ' Не ответили: ' + r.warnings.map((w) => `${w.source} (${w.error})`).join(', ') + '.' : '') }));
      box.hidden = false;
      return;
    }
    $('#newGrid').append(...r.groups.map(noveltyCard));
    const warn = (r.warnings || []).map((w) => `${w.source} (${w.error})`).join(', ');
    $('#newCount').textContent = `Найдено: ${r.groups.length}. Нажмите на постер, и скачивание начнётся сразу.` + (warn ? ` Не ответили: ${warn}.` : '');
    // события «постер готов» могли прийти раньше карточек — докачиваем то, что готово
    for (let i = 0; i < 12 && run === noveltyRun; i++) {
      await new Promise((ok) => setTimeout(ok, i === 0 ? 400 : 2500));
      if (run !== noveltyRun) return;
      const map = await rin.noveltyPosters(cat);
      for (const [key, url] of Object.entries(map || {})) {
        const card = noveltyCards.get(key);
        if (card && !$('.poster-img.ready', card)) setPoster(card, url);
      }
      if (noveltyCards.size && [...noveltyCards.values()].every((c) => $('.poster-img.ready', c))) break;
    }
  }

  // ───────── настройки ─────────

  function buildThemeGrid() {
    for (const t of THEMES) {
      const grad = `linear-gradient(135deg, ${t.a}, ${t.b}, ${t.c})`;
      $(t.group === 'strict' ? '#strictThemes' : t.mode === 'dark' ? '#darkThemes' : '#lightThemes').append(
        h('button', {
          class: 'swatch', type: 'button', 'data-id': t.id, title: t.name,
          onclick: () => { applyTheme(t.id); save({ theme: t.id }); },
        },
        h('div', { class: 'prev', style: `background:${grad}` },
          h('i', { style: `background:${t.p}` }), h('i', { style: `background:${t.q}` })),
        h('span', { class: 'nm', text: t.name })));
    }
  }

  function buildFontGrid() {
    for (const f of FONTS) {
      $('#fontGrid').append(h('button', {
        class: 'fontbtn', type: 'button', 'data-name': f,
        onclick: () => { applyFont(f); save({ font: f }); },
      },
      h('span', { class: 'sample', style: `font-family:"${f}", sans-serif`, text: 'Скачать фильм' }),
      h('span', { class: 'fname', text: f })));
    }
  }

  function buildSearchSettings() {
    const limit = $('#limit');
    limit.value = settings.resultLimit;
    limit.addEventListener('change', () => save({ resultLimit: Number(limit.value) }).then((s) => { limit.value = s.resultLimit; }));

    const names = { rutor: 'Rutor (Россия)', tpb: 'Pirate Bay', yts: 'YTS (фильмы)' };
    for (const [key, label] of Object.entries(names)) {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = settings.sources[key] !== false;
      cb.addEventListener('change', () => save({ sources: { ...settings.sources, [key]: cb.checked } }));
      $('#sourceChecks').append(h('label', { class: 'check' }, cb, label));
    }

    const hosts = $('#hosts');
    hosts.value = settings.rutorHosts.join('\n');
    hosts.addEventListener('change', async () => {
      const s = await save({ rutorHosts: hosts.value.split(/\s+/).filter(Boolean) });
      hosts.value = s.rutorHosts.join('\n');
    });

    const proxy = $('#proxy');
    proxy.value = settings.proxy;
    proxy.addEventListener('change', async () => {
      const s = await save({ proxy: proxy.value });
      proxy.value = s.proxy;
      if (!s.proxy && proxy.value === '' ) toast('Прокси выключен');
    });

    const seed = $('#seed');
    seed.checked = settings.seedAfterDone;
    seed.addEventListener('change', () => save({ seedAfterDone: seed.checked }));

    renderCustom();
    $('#addCustom').addEventListener('click', () => {
      settings.customTrackers = [...settings.customTrackers, { name: '', url: '', cookie: '' }];
      renderCustom(true);
    });

    const announce = $('#announce');
    announce.value = settings.announce.join('\n');
    announce.addEventListener('change', async () => {
      const s2 = await save({ announce: announce.value.split(/\s+/).filter(Boolean) });
      announce.value = s2.announce.join('\n');
    });
    $('#openLog').addEventListener('click', () => rin.openLog());

    renderTorznab();
    $('#addTz').addEventListener('click', () => {
      settings.torznab = [...settings.torznab, { name: 'Jackett', url: '' }];
      renderTorznab(true);
    });
  }

  function renderCustom(focusLast) {
    const box = $('#customList');
    box.replaceChildren();
    const read = () => $$('.ct-row', box).map((r) => ({ name: $('.ct-name', r).value, url: $('.ct-url', r).value, cookie: $('.ct-cookie', r).value }));
    const commit = () => save({ customTrackers: read() }).then((r) => { renderNewTrackers(); return r; });
    settings.customTrackers.forEach((t, i) => {
      const name = h('input', { type: 'text', class: 'ct-name', placeholder: 'Название', value: t.name });
      const url = h('input', { type: 'text', class: 'ct-url', placeholder: 'rutracker.org или https://сайт.kz/search?q={q}', value: t.url, spellcheck: 'false' });
      const cookie = h('input', { type: 'text', class: 'ct-cookie', placeholder: 'Cookie (нужен только для закрытых трекеров)', value: t.cookie, spellcheck: 'false' });
      const result = h('div', { class: 'ct-result' });
      [name, url, cookie].forEach((el) => el.addEventListener('change', commit));
      const test = h('button', { class: 'btn small', type: 'button', text: 'Проверить' });
      test.addEventListener('click', async () => {
        const row = read()[i];
        result.className = 'ct-result';
        result.textContent = 'Проверяю…';
        test.disabled = true;
        const r = await rin.testTracker(row, $('#q').value.trim() || 'фильм');
        test.disabled = false;
        if (r.ok && r.count) {
          result.className = 'ct-result good';
          result.textContent = `Работает: найдено ${r.count}, например «${r.sample}»` + (r.magnets ? '' : '. Прямых magnet-ссылок нет, ссылка возьмётся со страницы раздачи при скачивании.');
        } else if (r.ok) {
          result.className = 'ct-result warn';
          result.textContent = 'Сайт открылся, но раздач не найдено. Попробуйте другое слово или вставьте адрес поиска с {q}.';
        } else {
          result.className = 'ct-result bad';
          result.textContent = 'Не получилось: ' + r.error;
        }
      });
      box.append(h('div', { class: 'ct-row' },
        h('div', { class: 'ct-top' }, name, url),
        cookie,
        h('div', { class: 'ct-bottom' }, test,
          h('button', { class: 'btn small', type: 'button', text: 'Открыть сайт', title: 'Войти или пройти проверку на сайте',
            onclick: () => { const u = read()[i].url; if (u) rin.openTracker(u); } }),
          h('button', { class: 'btn small danger', type: 'button', text: 'Убрать',
            onclick: async () => { settings.customTrackers.splice(i, 1); await commit(); renderCustom(); } }),
          result)));
    });
    if (focusLast) { const last = $$('.ct-url', box).pop(); if (last) last.focus(); }
  }

  const PRESETS = [
    { name: 'GTorrent', url: 'https://gtorrent.club/index.php?do=search&subaction=search&story={q}' },
    { name: 'Fast-Torrent', url: 'http://fast-torrent.ru/search/?keyword={q}' },
    { name: 'Torrent-Games', url: 'https://torrent-games.games/index.php?do=search&subaction=search&story={q}' },
    { name: 'RuTracker', url: 'https://rutracker.org/forum/tracker.php?nm={q}' },
  ];
  function renderPresets() {
    const box = $('#presets');
    if (!box) return;
    box.replaceChildren(h('span', { class: 'hint', text: 'Быстро добавить:' }), ...PRESETS.map((p) => {
      const host = new URL(p.url).hostname;
      const has = settings.customTrackers.some((t) => t.url.includes(host));
      return h('button', { class: 'btn small', type: 'button', text: (has ? '✓ ' : '+ ') + p.name, disabled: has,
        onclick: async () => {
          await save({ customTrackers: [...settings.customTrackers, { name: p.name, url: p.url, cookie: '' }] });
          syncTrackerLists(); renderPresets();
          toast(p.name + ' добавлен. Если сайт просит вход, нажмите «Открыть сайт»');
        } });
    }));
  }

  function renderTorznab(focusLast) {
    const box = $('#torznabList');
    box.replaceChildren();
    const commit = () => {
      const rows = $$('.tz-row', box).map((r) => ({ name: $('.tz-name', r).value, url: $('.tz-url', r).value }));
      return save({ torznab: rows });
    };
    settings.torznab.forEach((t, i) => {
      const name = h('input', { type: 'text', class: 'tz-name', placeholder: 'Название', value: t.name });
      const url = h('input', { type: 'text', class: 'tz-url', placeholder: 'http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab/api?apikey=…', value: t.url, spellcheck: 'false' });
      name.addEventListener('change', commit);
      url.addEventListener('change', commit);
      box.append(h('div', { class: 'tz-row' }, name, url,
        h('button', {
          class: 'btn small danger', type: 'button', text: 'Убрать',
          onclick: async () => { settings.torznab.splice(i, 1); await commit(); renderTorznab(); },
        })));
    });
    if (focusLast) { const last = $$('.tz-url', box).pop(); if (last) last.focus(); }
  }

  // ───────── запуск ─────────

  async function init() {
    loadFonts();
    buildThemeGrid();
    buildFontGrid();
    buildNoveltyCats();

    settings = await rin.getSettings();
    $('#dirPath').textContent = settings.effectiveDir;
    applyTheme(settings.theme);
    applyFont(settings.font);
    buildSearchSettings();
    renderNewTrackers();

    showEmpty('Что скачаем?', 'Введите название фильма, сериала, программы или игры. Rin-torrent проверит все включённые трекеры сразу и покажет лучшие раздачи.');

    $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); doSearch($('#q').value); });
    $$('.tabs button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    $('#pickDir').addEventListener('click', async () => {
      const dir = await rin.chooseDir();
      if (dir) { await save({ downloadDir: dir }); toast('Папка для закачек изменена'); }
    });
    $('#openDir').addEventListener('click', () => rin.openDownloadsFolder(settings.effectiveDir));

    rin.onSearchStatus((s) => { if (s.searchId === activeSearch) setChip(s); });
    rin.onDownloads(renderDownloads);
    rin.onPoster((d) => { if (d.cat !== noveltyCat) return; const card = noveltyCards.get(d.key); if (card) setPoster(card, d.poster); });
    renderDownloads(await rin.list());
  }

  init().catch((e) => { console.error(e); toast('Ошибка запуска: ' + (e && e.message), 'error'); });
})();
