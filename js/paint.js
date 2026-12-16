// Рисувалка в стил MS Paint: четка, кофа (заливане), гума, назад, изчистване.
// Два слоя: отдолу е рисунката на детето, отгоре е контурът на патето
// (не може да се изтрие и служи за граница при заливане).

import { drawDuckOutline, DUCK_REGIONS } from './duck.js';
import { el } from './ui.js';

const S = 512;
const R = S / 2;

export const COLORS = [
  '#000000', '#7f7f7f', '#ffffff', '#795548',
  '#e53935', '#ec407a', '#ff9800', '#ffcc80',
  '#ffeb3b', '#8bc34a', '#2e7d32', '#00bcd4',
  '#1e88e5', '#3949ab', '#8e24aa', '#f8bbd0',
];

const SIZES = [6, 16, 34];

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export class Painter {
  constructor() {
    this.paint = makeCanvas(S);
    this.pctx = this.paint.getContext('2d', { willReadFrequently: true });
    this.outline = makeCanvas(S);
    const octx = this.outline.getContext('2d', { willReadFrequently: true });
    drawDuckOutline(octx, S);

    // Маска на границите: 1 = линия на контура, 2 = извън кръга
    const od = octx.getImageData(0, 0, S, S).data;
    this.barrier = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const dx = x + 0.5 - R, dy = y + 0.5 - R;
        if (dx * dx + dy * dy > (R - 1) * (R - 1)) this.barrier[i] = 2;
        else if (od[i * 4 + 3] > 90) this.barrier[i] = 1;
      }
    }

    this.color = '#ffeb3b';
    this.tool = 'brush';
    this.size = SIZES[1];
    this.undoStack = [];
    this.onChange = null;
    this.clear(false);
  }

  clear(withUndo = true) {
    if (withUndo) this.pushUndo();
    this.pctx.fillStyle = '#fff';
    this.pctx.fillRect(0, 0, S, S);
    this.changed();
  }

  changed() {
    if (this.onChange) this.onChange();
  }

  pushUndo() {
    this.undoStack.push(this.pctx.getImageData(0, 0, S, S));
    if (this.undoStack.length > 15) this.undoStack.shift();
  }

  undo() {
    const img = this.undoStack.pop();
    if (img) {
      this.pctx.putImageData(img, 0, 0);
      this.changed();
    }
  }

  clipCircle(ctx) {
    ctx.beginPath();
    ctx.arc(R, R, R, 0, Math.PI * 2);
    ctx.clip();
  }

  strokeSegment(x0, y0, x1, y1) {
    const ctx = this.pctx;
    ctx.save();
    this.clipCircle(ctx);
    ctx.strokeStyle = ctx.fillStyle = this.tool === 'eraser' ? '#ffffff' : this.color;
    ctx.lineWidth = this.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (x0 === x1 && y0 === y1) {
      ctx.arc(x0, y0, this.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Заливане (кофа). Връща true ако нещо е оцветено.
  fillAt(px, py, hex) {
    let x = Math.round(px), y = Math.round(py);
    if (x < 0 || y < 0 || x >= S || y >= S) return false;
    const bar = this.barrier;
    let start = y * S + x;
    if (bar[start] === 2) return false;
    if (bar[start] === 1) {
      // кликнато точно върху линия: търсим най-близката свободна точка
      let found = -1;
      for (let r = 1; r < 12 && found < 0; r++) {
        for (let dy = -r; dy <= r && found < 0; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
            if (!bar[ny * S + nx]) { found = ny * S + nx; break; }
          }
        }
      }
      if (found < 0) return false;
      start = found;
    }
    const img = this.pctx.getImageData(0, 0, S, S);
    const d = img.data;
    const [r, g, b] = hexToRgb(hex);
    const sr = d[start * 4], sg = d[start * 4 + 1], sb = d[start * 4 + 2];
    if (Math.abs(sr - r) + Math.abs(sg - g) + Math.abs(sb - b) < 4) return false;
    const TOL = 60;
    const filled = new Uint8Array(S * S);
    const stack = new Int32Array(S * S);
    let sp = 0;
    filled[start] = 1;
    stack[sp++] = start;
    while (sp) {
      const i = stack[--sp];
      const x0 = i % S;
      const neigh = [x0 > 0 ? i - 1 : -1, x0 < S - 1 ? i + 1 : -1, i - S, i + S];
      for (let k = 0; k < 4; k++) {
        const j = neigh[k];
        if (j < 0 || j >= S * S || filled[j] || bar[j]) continue;
        const o = j * 4;
        if (Math.abs(d[o] - sr) + Math.abs(d[o + 1] - sg) + Math.abs(d[o + 2] - sb) > TOL) continue;
        filled[j] = 1;
        stack[sp++] = j;
      }
    }
    // оцветяване + леко "разливане" под линиите на контура, за да няма бели ръбчета
    for (let i = 0; i < S * S; i++) {
      if (filled[i] !== 1) continue;
      const o = i * 4;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      const cx = i % S, cy = (i / S) | 0;
      for (let dy = -3; dy <= 3; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= S) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= S) continue;
          const j = ny * S + nx;
          if (bar[j] === 1 && !filled[j]) {
            const q = j * 4;
            d[q] = r; d[q + 1] = g; d[q + 2] = b; d[q + 3] = 255;
          }
        }
      }
    }
    this.pctx.putImageData(img, 0, 0);
    return true;
  }

  fillRegion(name, hex) {
    const p = DUCK_REGIONS[name];
    if (p) this.fillAt(p[0], p[1], hex);
  }

  // Готовата картинка: кръг с дебел черен контур, прозрачно извън кръга.
  exportImage(px = 320) {
    const c = makeCanvas(px);
    const x = c.getContext('2d');
    const bw = Math.round(px * 0.05);
    const inner = px - bw * 2;
    x.save();
    x.beginPath();
    x.arc(px / 2, px / 2, inner / 2 + 1, 0, Math.PI * 2);
    x.clip();
    x.drawImage(this.paint, bw, bw, inner, inner);
    x.drawImage(this.outline, bw, bw, inner, inner);
    x.restore();
    x.lineWidth = bw;
    x.strokeStyle = '#000';
    x.beginPath();
    x.arc(px / 2, px / 2, px / 2 - bw / 2, 0, Math.PI * 2);
    x.stroke();
    let url = '';
    try { url = c.toDataURL('image/webp', 0.9); } catch (e) { /* ignore */ }
    if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/png');
    return url;
  }

  savePaint() {
    return this.paint.toDataURL('image/png');
  }

  loadPaint(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        this.pctx.drawImage(img, 0, 0, S, S);
        this.changed();
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = url;
    });
  }

  // ---------- Интерфейс ----------
  mountUI() {
    const view = el('div', { class: 'paint-view' });
    const paintCanvas = this.paint;
    const outlineCanvas = this.outline;
    paintCanvas.className = 'layer';
    outlineCanvas.className = 'layer top';
    const wrap = el('div', { class: 'duck-circle' }, paintCanvas, outlineCanvas);

    let active = null; // { id, x, y }
    const toLocal = (e) => {
      const r = wrap.getBoundingClientRect();
      const bw = (r.width - wrap.clientWidth) / 2;
      const size = wrap.clientWidth;
      return [((e.clientX - r.left - bw) / size) * S, ((e.clientY - r.top - bw) / size) * S];
    };
    wrap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (active) return;
      const [x, y] = toLocal(e);
      if (this.tool === 'fill') {
        this.pushUndo();
        if (this.fillAt(x, y, this.color)) this.changed();
        else this.undoStack.pop();
        return;
      }
      try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      this.pushUndo();
      active = { id: e.pointerId, x, y };
      this.strokeSegment(x, y, x, y);
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!active || e.pointerId !== active.id) return;
      e.preventDefault();
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (events.length ? events : [e])) {
        const [x, y] = toLocal(ev);
        this.strokeSegment(active.x, active.y, x, y);
        active.x = x; active.y = y;
      }
    });
    const end = (e) => {
      if (!active || e.pointerId !== active.id) return;
      active = null;
      this.changed();
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
    wrap.addEventListener('lostpointercapture', end);

    // Инструменти
    const toolBtns = {};
    const toolBtn = (id, icon, label) => {
      const b = el('button', { class: 'tool', title: label, onclick: () => { this.tool = id; refresh(); } },
        el('span', { class: 'ico' }, icon), el('span', { class: 'lbl' }, label));
      toolBtns[id] = b;
      return b;
    };
    const tools = el('div', { class: 'tools' },
      toolBtn('brush', '🖌️', 'Четка'),
      toolBtn('fill', '🪣', 'Кофа'),
      toolBtn('eraser', '🧽', 'Гума'),
      el('button', { class: 'tool', title: 'Назад', onclick: () => this.undo() },
        el('span', { class: 'ico' }, '↩️'), el('span', { class: 'lbl' }, 'Назад')),
      el('button', { class: 'tool', title: 'Изчисти', onclick: () => { if (confirm('Да изчистя ли цялата рисунка?')) this.clear(); } },
        el('span', { class: 'ico' }, '🗑️'), el('span', { class: 'lbl' }, 'Изчисти')),
    );

    const sizeBtns = SIZES.map((s) => el('button', {
      class: 'size', title: 'Дебелина', onclick: () => { this.size = s; if (this.tool === 'fill') this.tool = 'brush'; refresh(); },
    }, el('span', { class: 'dot', style: `width:${Math.max(6, s * 0.75)}px;height:${Math.max(6, s * 0.75)}px` })));
    const sizes = el('div', { class: 'sizes' }, sizeBtns);

    const swatches = COLORS.map((c) => el('button', {
      class: 'swatch', style: `background:${c}`, title: c,
      onclick: () => { this.color = c; if (this.tool === 'eraser') this.tool = 'brush'; refresh(); },
    }));
    const palette = el('div', { class: 'palette' }, swatches);
    const current = el('div', { class: 'current-color' });

    const refresh = () => {
      for (const [id, b] of Object.entries(toolBtns)) b.classList.toggle('on', this.tool === id);
      sizeBtns.forEach((b, i) => {
        b.classList.toggle('on', SIZES[i] === this.size);
        b.querySelector('.dot').style.background = this.tool === 'eraser' ? '#fff' : this.color;
      });
      swatches.forEach((b, i) => b.classList.toggle('on', COLORS[i] === this.color));
      current.style.background = this.color;
      wrap.dataset.tool = this.tool;
    };
    refresh();

    view.append(el('div', { class: 'paint-left' }, wrap),
      el('div', { class: 'paint-right' }, tools, el('div', { class: 'row-gap' }, sizes, current), palette));
    return view;
  }
}

// Готово оцветено пате (за началния екран и тестови патета).
export function makeColoredDuck(colors = {}) {
  const p = new Painter();
  const c = {
    background: '#bbdefb', body: '#ffeb3b', wing: '#fdd835', head: '#ffeb3b',
    beakTop: '#ff9800', beakBottom: '#fb8c00', ...colors,
  };
  for (const [region, color] of Object.entries(c)) p.fillRegion(region, color);
  return p;
}

export function randomDuckImage() {
  const pick = () => COLORS[Math.floor(Math.random() * COLORS.length)];
  const body = pick();
  const p = makeColoredDuck({
    background: Math.random() < 0.5 ? '#bbdefb' : pick(),
    body, head: Math.random() < 0.6 ? body : pick(), wing: pick(),
    beakTop: '#ff9800', beakBottom: '#fb8c00',
  });
  // малко точки за разнообразие
  const dots = pick();
  p.color = dots;
  p.size = 14;
  for (let i = 0; i < 6; i++) {
    const x = 130 + Math.random() * 230, y = 300 + Math.random() * 100;
    p.strokeSegment(x, y, x, y);
  }
  return p.exportImage();
}
