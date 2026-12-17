// Мрежа: PeerJS (WebRTC). Учителският компютър е "сървърът" (host),
// а децата се свързват към него директно. Не е нужен собствен бекенд,
// затова всичко работи от GitHub Pages.

// Версията на играта (от index.html). Учителят и децата си я сравняват.
export const VERSION = Number(window.APP_VERSION) || 0;

export const PREFIX = 'pateshko-sastezanie-v1-';

const params = new URLSearchParams(location.search);

// По подразбиране се ползва безплатният публичен PeerJS сървър.
// За тестове може да се подаде собствен: ?peerhost=localhost&peerport=9000
export function peerOptions() {
  const o = { debug: 1 };
  const host = params.get('peerhost');
  if (host) {
    o.host = host;
    o.port = Number(params.get('peerport') || 9000);
    o.path = params.get('peerpath') || '/';
    o.secure = params.get('peersecure') === '1';
  }
  return o;
}

// Параметри, които трябва да се запазят в линка за децата (само за тестове).
export function extraParams() {
  const p = new URLSearchParams();
  for (const k of ['peerhost', 'peerport', 'peerpath', 'peersecure']) {
    if (params.has(k)) p.set(k, params.get(k));
  }
  return p;
}

export function baseUrl() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

// Кратък адрес за показване на екрана: без https:// и без кода на стаята
export function displayUrl() {
  return (location.host + location.pathname.replace(/index\.html$/, '')).replace(/\/$/, '');
}

export function joinUrl(code) {
  const p = extraParams();
  p.set('room', code);
  return baseUrl() + '?' + p.toString();
}

export function makeCode() {
  return String(Math.floor(10000 + Math.random() * 90000));
}

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export const NET_ERRORS = ['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'];
