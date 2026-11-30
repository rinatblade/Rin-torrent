'use strict';

// a, b, c — три цвета анимированного градиента фона; p, q — цвета «плывущих» световых пятен;
// accent — акцент интерфейса.
window.RIN_THEMES = [
  // ── тёмные: градиент + анимация ──
  { id: 'dark-midnight', name: 'Полночь', mode: 'dark', a: '#0b1020', b: '#141b3a', c: '#1d2b5e', p: '#3b5bdb', q: '#7048e8', accent: '#7c9bff' },
  { id: 'dark-sunset', name: 'Закат', mode: 'dark', a: '#1a0b1f', b: '#3a1030', c: '#5c1a2e', p: '#ff5e62', q: '#ff9966', accent: '#ff7a59' },
  { id: 'dark-aurora', name: 'Северное сияние', mode: 'dark', a: '#05141a', b: '#0a2a2f', c: '#0d3b3a', p: '#00e5a0', q: '#4d7cff', accent: '#19e3b1' },
  { id: 'dark-neon', name: 'Неон', mode: 'dark', a: '#0a0014', b: '#1a0033', c: '#2b0052', p: '#ff2bd6', q: '#00d4ff', accent: '#ff4df0' },
  { id: 'dark-forest', name: 'Лес', mode: 'dark', a: '#07140c', b: '#0f2a17', c: '#173d20', p: '#3ddc84', q: '#c6e24a', accent: '#4cd37f' },
  { id: 'dark-ocean', name: 'Океан', mode: 'dark', a: '#04121f', b: '#082c4a', c: '#0b4670', p: '#00b4ff', q: '#00ffd5', accent: '#2db9ff' },
  { id: 'dark-bordeaux', name: 'Бордо', mode: 'dark', a: '#170509', b: '#35101c', c: '#561428', p: '#e63950', q: '#b5179e', accent: '#ff4d6d' },
  { id: 'dark-cosmos', name: 'Космос', mode: 'dark', a: '#05030f', b: '#150a2e', c: '#25104a', p: '#8a5cff', q: '#00c2ff', accent: '#a183ff' },
  { id: 'dark-embers', name: 'Угли', mode: 'dark', a: '#120805', b: '#2a130a', c: '#4a1e0b', p: '#ff7b00', q: '#ffc400', accent: '#ff9a1f' },
  { id: 'dark-violet', name: 'Фиолет', mode: 'dark', a: '#0f0720', b: '#271047', c: '#3d1a6e', p: '#c77dff', q: '#7b2cbf', accent: '#cf8cff' },
  // ── тёмные строгие: приглушённая палитра, мягкий градиент и медленная анимация ──
  { id: 'strict-graphite', name: 'Графит', mode: 'dark', group: 'strict', calm: true, a: '#0b0c0f', b: '#15171c', c: '#20232b', p: '#4a5565', q: '#6b7585', accent: '#9fb0c8' },
  { id: 'strict-steel', name: 'Сталь', mode: 'dark', group: 'strict', calm: true, a: '#070b13', b: '#0f192a', c: '#182943', p: '#2b4a7a', q: '#3b6190', accent: '#74a0d6' },
  { id: 'strict-obsidian', name: 'Обсидиан', mode: 'dark', group: 'strict', calm: true, a: '#08070c', b: '#13101b', c: '#1f192d', p: '#4b3b6e', q: '#322a4d', accent: '#a99ad9' },
  { id: 'strict-bronze', name: 'Бронза', mode: 'dark', group: 'strict', calm: true, a: '#0d0a07', b: '#1a140f', c: '#291f17', p: '#8a6a3b', q: '#5d4527', accent: '#d4aa6a' },
  { id: 'strict-emerald', name: 'Изумруд', mode: 'dark', group: 'strict', calm: true, a: '#050f0d', b: '#0b1b18', c: '#112a25', p: '#1f5e51', q: '#2b7b69', accent: '#62c5aa' },
  // ── светлые ──
  { id: 'light-morning', name: 'Утро', mode: 'light', a: '#fff6e9', b: '#ffe3c2', c: '#ffd1d1', p: '#ffb37a', q: '#ff9aa8', accent: '#e8582f' },
  { id: 'light-mint', name: 'Мята', mode: 'light', a: '#eafaf1', b: '#cdf2e0', c: '#bfe9f5', p: '#7be3b5', q: '#7fd0f0', accent: '#0e9a72' },
  { id: 'light-peach', name: 'Персик', mode: 'light', a: '#fff0ea', b: '#ffd9cc', c: '#ffc2d1', p: '#ffab91', q: '#ff9db8', accent: '#d9446d' },
  { id: 'light-lavender', name: 'Лаванда', mode: 'light', a: '#f3edff', b: '#e0d4ff', c: '#d3e6ff', p: '#b9a2ff', q: '#9cc7ff', accent: '#6b4ae6' },
  { id: 'light-sky', name: 'Небо', mode: 'light', a: '#eaf5ff', b: '#cfe6ff', c: '#d9f0ff', p: '#8cc4ff', q: '#8de3ff', accent: '#1f6fe0' },
];

// 30 шрифтов с кириллицей (Google Fonts)
window.RIN_FONTS = [
  'Roboto', 'Open Sans', 'Montserrat', 'Ubuntu', 'PT Sans', 'PT Serif',
  'Playfair Display', 'Lora', 'Merriweather', 'Oswald', 'Raleway', 'Nunito',
  'Comfortaa', 'Exo 2', 'Russo One', 'Pacifico', 'Caveat', 'Marck Script',
  'Philosopher', 'Neucha', 'Bad Script', 'Amatic SC', 'Jura', 'Play',
  'Rubik', 'Fira Sans', 'Manrope', 'Lobster', 'Pangolin', 'Press Start 2P',
];
