// Малки помощни функции за интерфейса.

import { emojify, setText } from './emoji.js';

export { setText };

export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c instanceof Node ? c : emojify(String(c)));
  }
  return e;
}

export function show(...nodes) {
  const app = document.getElementById('app');
  app.replaceChildren(...nodes);
  window.scrollTo(0, 0);
}

let toastTimer = null;
export function toast(text, ms = 3000) {
  let t = document.getElementById('toast');
  if (!t) {
    t = el('div', { id: 'toast', class: 'toast' });
    document.body.append(t);
  }
  setText(t, text);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

// Български поредни числителни: 1-во, 2-ро, 3-то, 7-мо, 11-то ...
export function ordinal(n) {
  const last2 = n % 100;
  const last = n % 10;
  let s = 'то';
  if (last2 < 11 || last2 > 19) {
    if (last === 1) s = 'во';
    else if (last === 2) s = 'ро';
    else if (last === 7 || last === 8) s = 'мо';
  }
  return `${n}-${s}`;
}

export function medal(place) {
  return place === 1 ? '🥇' : place === 2 ? '🥈' : place === 3 ? '🥉' : '🦆';
}

export function cleanName(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 16);
}
