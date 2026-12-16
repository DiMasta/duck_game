// Емоджитата се показват като картинки (Twemoji), а не чрез шрифта на
// устройството. Така изглеждат еднакво навсякъде и не стават на квадратчета
// на компютри със стар шрифт (напр. Windows 10).

import { AVAILABLE } from './emoji-list.js';

const BASE = 'vendor/twemoji/';
const RE = /\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu;
const available = new Set(AVAILABLE);
const cache = new Map();

// Име на файла по правилата на Twemoji
function fileName(e) {
  const cps = [...e].map((c) => c.codePointAt(0).toString(16));
  const name = e.includes('‍') ? cps : cps.filter((c) => c !== 'fe0f');
  return name.join('-');
}

function srcFor(e) {
  const n = fileName(e);
  return available.has(n) ? BASE + n + '.svg' : null;
}

// Разделя текста на парчета: { text } или { emoji, src }
export function split(text) {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(RE)) {
    const src = srcFor(m[0]);
    if (!src) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ emoji: m[0], src });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

// ---------- DOM ----------
export function emojify(text) {
  const frag = document.createDocumentFragment();
  for (const part of split(String(text))) {
    if (part.text != null) frag.append(part.text);
    else {
      const img = document.createElement('img');
      img.className = 'emoji';
      img.src = part.src;
      img.alt = part.emoji;
      img.draggable = false;
      frag.append(img);
    }
  }
  return frag;
}

export function setText(node, text) {
  node.replaceChildren(emojify(text));
}

// ---------- Canvas ----------
function image(src) {
  let img = cache.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    cache.set(src, img);
  }
  return img;
}

export function preloadEmoji() {
  for (const n of available) image(BASE + n + '.svg');
}

function fontSize(ctx) {
  const m = /(\d+(?:\.\d+)?)px/.exec(ctx.font);
  return m ? parseFloat(m[1]) : 16;
}

// Ширина на текст с емоджита
export function measure(ctx, text) {
  const size = fontSize(ctx);
  let w = 0;
  for (const part of split(String(text))) {
    w += part.text != null ? ctx.measureText(part.text).width : size * 1.2;
  }
  return w;
}

// Като ctx.fillText, но емоджитата са картинки. Вертикално центрира около y.
export function drawText(ctx, text, x, y) {
  const parts = split(String(text));
  if (parts.length === 1 && parts[0].text != null) { ctx.fillText(text, x, y); return; }
  const size = fontSize(ctx);
  const align = ctx.textAlign;
  const w = measure(ctx, text);
  let cx = align === 'center' ? x - w / 2 : (align === 'right' || align === 'end') ? x - w : x;
  ctx.save();
  ctx.textAlign = 'left';
  const base = ctx.textBaseline;
  // отместване на центъра на реда спрямо y според базовата линия
  const midY = base === 'middle' ? y : base === 'top' ? y + size * 0.5 : base === 'bottom' ? y - size * 0.5 : y - size * 0.35;
  for (const part of parts) {
    if (part.text != null) {
      ctx.fillText(part.text, cx, y);
      cx += ctx.measureText(part.text).width;
    } else {
      const img = image(part.src);
      const s = size * 1.1;
      if (img.complete && img.naturalWidth) ctx.drawImage(img, cx + size * 0.05, midY - s / 2, s, s);
      cx += size * 1.2;
    }
  }
  ctx.restore();
}
