// Рисувалка в стил MS Paint: четка, молив, кофа (заливане), гума, форми, назад, изчистване.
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
const PENCIL = [2, 4, 8]; // молив: тънки, остри (без размазани ръбове) линии
const SHAPE_W = [3, 8, 16]; // дебелина на контура на формите

// ---------- Форми (както в MS Paint) ----------
// Точки в квадрат 0..1, които се разтягат до правоъгълника, който детето издърпа.
function fitBox(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  return pts.map(([x, y]) => [(x - x0) / w, (y - y0) / h]);
}
function regular(n, inner = 0) {
  const pts = [];
  const k = inner ? n * 2 : n;
  for (let i = 0; i < k; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / k;
    const r = inner && i % 2 ? inner : 1;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return fitBox(pts);
}
const POLY = {
  tri: [[0.5, 0], [1, 1], [0, 1]],
  rtri: [[0, 0], [1, 1], [0, 1]],
  diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  penta: regular(5),
  hexa: fitBox([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]),
  arrow: [[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]],
  star: regular(5, 0.38),
};
export const SHAPES = [
  ['line', 'Линия'], ['oval', 'Елипса'], ['rect', 'Правоъгълник'], ['round', 'Заоблен правоъгълник'],
  ['tri', 'Триъгълник'], ['rtri', 'Правоъгълен триъгълник'], ['diamond', 'Ромб'], ['penta', 'Петоъгълник'],
  ['hexa', 'Шестоъгълник'], ['arrow', 'Стрелка'], ['star', 'Звезда'], ['heart', 'Сърце'],
];

// Path2D на формата в правоъгълника (x0,y0)-(x1,y1)
export function shapePath(type, x0, y0, x1, y1) {
  const p = new Path2D();
  const w = x1 - x0, h = y1 - y0;
  const X = (u) => x0 + u * w, Y = (v) => y0 + v * h;
  if (type === 'line') {
    p.moveTo(x0, y0);
    p.lineTo(x1, y1);
  } else if (type === 'rect') {
    p.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(w), Math.abs(h));
  } else if (type === 'round') {
    const l = Math.min(x0, x1), t = Math.min(y0, y1), W = Math.abs(w), H = Math.abs(h);
    const r = Math.min(W, H) * 0.22;
    p.moveTo(l + r, t);
    p.arcTo(l + W, t, l + W, t + H, r);
    p.arcTo(l + W, t + H, l, t + H, r);
    p.arcTo(l, t + H, l, t, r);
    p.arcTo(l, t, l + W, t, r);
    p.closePath();
  } else if (type === 'oval') {
    p.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2);
  } else if (type === 'heart') {
    p.moveTo(X(0.5), Y(0.22));
    p.bezierCurveTo(X(0.35), Y(-0.05), X(0), Y(0), X(0), Y(0.32));
    p.bezierCurveTo(X(0), Y(0.6), X(0.35), Y(0.78), X(0.5), Y(1));
    p.bezierCurveTo(X(0.65), Y(0.78), X(1), Y(0.6), X(1), Y(0.32));
    p.bezierCurveTo(X(1), Y(0), X(0.65), Y(-0.05), X(0.5), Y(0.22));
    p.closePath();
  } else {
    POLY[type].forEach(([u, v], i) => (i ? p.lineTo(X(u), Y(v)) : p.moveTo(X(u), Y(v))));
    p.closePath();
  }
  return p;
}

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

    this.color = '#ffeb3b'; // Цвят 1: четка, молив, кофа, контур на формите
    this.color2 = '#ffffff'; // Цвят 2: пълнеж на формите (и десен бутон на мишката)
    this.slot = 1; // кой цвят се сменя от палитрата
    this.tool = 'brush';
    this.size = SIZES[1];
    this.shape = 'oval';
    this.shapeOutline = true;
    this.shapeFill = false;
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

  sizeIndex() {
    const i = SIZES.indexOf(this.size);
    return i < 0 ? 1 : i;
  }

  // Молив: остра линия от квадратни точки (Брезенхам), както в Paint
  pencilSegment(x0, y0, x1, y1, color = this.color) {
    const ctx = this.pctx;
    const w = PENCIL[this.sizeIndex()];
    const o = Math.floor(w / 2);
    ctx.save();
    this.clipCircle(ctx);
    ctx.fillStyle = color;
    let x = Math.floor(x0), y = Math.floor(y0);
    const xe = Math.floor(x1), ye = Math.floor(y1);
    const dx = Math.abs(xe - x), dy = -Math.abs(ye - y), sx = x < xe ? 1 : -1, sy = y < ye ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 4 * S; n++) {
      ctx.fillRect(x - o, y - o, w, w);
      if (x === xe && y === ye) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    ctx.restore();
  }

  // Рисува форма: контур с цвят 1, пълнеж с цвят 2 (с десния бутон – обратно)
  drawShape(ctx, type, x0, y0, x1, y1, swap = false) {
    const c1 = swap ? this.color2 : this.color;
    const c2 = swap ? this.color : this.color2;
    const p = shapePath(type, x0, y0, x1, y1);
    const fill = type !== 'line' && this.shapeFill;
    const outline = type === 'line' || this.shapeOutline || !fill;
    ctx.save();
    this.clipCircle(ctx);
    if (fill) { ctx.fillStyle = c2; ctx.fill(p); }
    if (outline) {
      ctx.strokeStyle = c1;
      ctx.lineWidth = SHAPE_W[this.sizeIndex()];
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke(p);
    }
    ctx.restore();
  }

  strokeSegment(x0, y0, x1, y1, color = this.color) {
    const ctx = this.pctx;
    ctx.save();
    this.clipCircle(ctx);
    ctx.strokeStyle = ctx.fillStyle = this.tool === 'eraser' ? '#ffffff' : color;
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
    const preview = makeCanvas(S); // формата, докато се издърпва
    const prev = preview.getContext('2d');
    paintCanvas.className = 'layer';
    preview.className = 'layer top';
    outlineCanvas.className = 'layer top';
    const wrap = el('div', { class: 'duck-circle' }, paintCanvas, preview, outlineCanvas);
    wrap.addEventListener('contextmenu', (e) => e.preventDefault());

    // Shift: квадрат / кръг / линия през 45°
    const constrain = (a, x, y, shift) => {
      if (!shift) return [x, y];
      const dx = x - a.x, dy = y - a.y;
      if (this.shape === 'line') {
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(dx, dy);
        return [a.x + Math.cos(ang) * len, a.y + Math.sin(ang) * len];
      }
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      return [a.x + Math.sign(dx || 1) * m, a.y + Math.sign(dy || 1) * m];
    };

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
      const right = e.button === 2; // десен бутон = цвят 2, както в Paint
      const color = right ? this.color2 : this.color;
      if (this.tool === 'fill') {
        this.pushUndo();
        if (this.fillAt(x, y, color)) this.changed();
        else this.undoStack.pop();
        return;
      }
      try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      this.pushUndo();
      active = { id: e.pointerId, x, y, sx: x, sy: y, color, right };
      if (this.tool === 'shape') return;
      if (this.tool === 'pencil') this.pencilSegment(x, y, x, y, color);
      else this.strokeSegment(x, y, x, y, color);
    });
    const shapeEnd = (a, e) => {
      const [x, y] = constrain({ x: a.sx, y: a.sy }, ...toLocal(e), e.shiftKey);
      return [x, y];
    };
    wrap.addEventListener('pointermove', (e) => {
      if (!active || e.pointerId !== active.id) return;
      e.preventDefault();
      if (this.tool === 'shape') {
        const [x, y] = shapeEnd(active, e);
        active.ex = x; active.ey = y;
        prev.clearRect(0, 0, S, S);
        this.drawShape(prev, this.shape, active.sx, active.sy, x, y, active.right);
        return;
      }
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (events.length ? events : [e])) {
        const [x, y] = toLocal(ev);
        if (this.tool === 'pencil') this.pencilSegment(active.x, active.y, x, y, active.color);
        else this.strokeSegment(active.x, active.y, x, y, active.color);
        active.x = x; active.y = y;
      }
    });
    const end = (e) => {
      if (!active || e.pointerId !== active.id) return;
      const a = active;
      active = null;
      if (this.tool === 'shape') {
        prev.clearRect(0, 0, S, S);
        if (e.type === 'pointerup') {
          const [x, y] = shapeEnd(a, e);
          a.ex = x; a.ey = y;
        }
        // само докосване без издърпване – няма форма
        if (a.ex == null || Math.hypot(a.ex - a.sx, a.ey - a.sy) < 4) { this.undoStack.pop(); return; }
        this.drawShape(this.pctx, this.shape, a.sx, a.sy, a.ex, a.ey, a.right);
      }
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
      toolBtn('pencil', '✏️', 'Молив'),
      toolBtn('fill', '🪣', 'Кофа'),
      toolBtn('eraser', '🧽', 'Гума'),
      toolBtn('shape', '🔷', 'Форми'),
      el('button', { class: 'tool', title: 'Назад', onclick: () => this.undo() },
        el('span', { class: 'ico' }, '↩️'), el('span', { class: 'lbl' }, 'Назад')),
      el('button', { class: 'tool', title: 'Изчисти', onclick: () => { if (confirm('Да изчистя ли цялата рисунка?')) this.clear(); } },
        el('span', { class: 'ico' }, '🗑️'), el('span', { class: 'lbl' }, 'Изчисти')),
    );

    const sizeBtns = SIZES.map((s) => el('button', {
      class: 'size', title: 'Дебелина', onclick: () => { this.size = s; if (this.tool === 'fill') this.tool = 'brush'; refresh(); },
    }, el('span', { class: 'dot', style: `width:${Math.max(6, s * 0.75)}px;height:${Math.max(6, s * 0.75)}px` })));
    const sizes = el('div', { class: 'sizes' }, sizeBtns);

    // Форми: иконки, нарисувани със същите пътища
    const shapeBtns = SHAPES.map(([id, label]) => {
      const ic = makeCanvas(56);
      const ictx = ic.getContext('2d');
      ictx.lineWidth = 5;
      ictx.lineJoin = 'round';
      ictx.lineCap = 'round';
      ictx.strokeStyle = '#000';
      ictx.stroke(id === 'line' ? shapePath(id, 10, 46, 46, 10) : shapePath(id, 8, 10, 48, 46));
      const b = el('button', { class: 'shape-btn', title: label, 'aria-label': label,
        onclick: () => { this.shape = id; this.tool = 'shape'; refresh(); } }, ic);
      b.dataset.shape = id;
      return b;
    });
    const optOutline = el('button', { class: 'opt', onclick: () => {
      this.shapeOutline = !this.shapeOutline;
      if (!this.shapeOutline) this.shapeFill = true;
      refresh();
    } }, 'Контур');
    const optFill = el('button', { class: 'opt', onclick: () => {
      this.shapeFill = !this.shapeFill;
      if (!this.shapeFill) this.shapeOutline = true;
      refresh();
    } }, 'Пълнеж');
    const shapesPanel = el('div', { class: 'shapes-panel' },
      el('div', { class: 'shapes' }, shapeBtns),
      el('div', { class: 'shape-opts' }, optOutline, optFill));

    const setColor = (c, slot) => {
      if (slot === 2) this.color2 = c; else this.color = c;
      if (slot !== 2 && this.tool === 'eraser') this.tool = 'brush';
      refresh();
    };
    const swatches = COLORS.map((c) => {
      const b = el('button', {
        class: 'swatch', style: `background:${c}`, title: c,
        onclick: () => setColor(c, this.slot),
      });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); setColor(c, 2); });
      return b;
    });
    const palette = el('div', { class: 'palette' }, swatches);
    // Цвят 1 / Цвят 2 – като в Paint
    const slotBtn = (n) => el('button', { class: 'slot', title: `Цвят ${n}`, onclick: () => { this.slot = n; refresh(); } },
      el('span', { class: 'chip' }), el('span', { class: 'lbl' }, `Цвят ${n}`));
    const slot1 = slotBtn(1), slot2 = slotBtn(2);
    const current = el('div', { class: 'colors-pick' }, slot1, slot2);

    const refresh = () => {
      for (const [id, b] of Object.entries(toolBtns)) b.classList.toggle('on', this.tool === id);
      sizeBtns.forEach((b, i) => {
        b.classList.toggle('on', SIZES[i] === this.size);
        b.querySelector('.dot').style.background = this.tool === 'eraser' ? '#fff' : this.color;
      });
      const active = this.slot === 2 ? this.color2 : this.color;
      swatches.forEach((b, i) => b.classList.toggle('on', COLORS[i] === active));
      slot1.querySelector('.chip').style.background = this.color;
      slot2.querySelector('.chip').style.background = this.color2;
      slot1.classList.toggle('on', this.slot === 1);
      slot2.classList.toggle('on', this.slot === 2);
      shapeBtns.forEach((b) => b.classList.toggle('on', this.tool === 'shape' && b.dataset.shape === this.shape));
      optOutline.classList.toggle('on', this.shapeOutline);
      optFill.classList.toggle('on', this.shapeFill);
      shapesPanel.hidden = this.tool !== 'shape';
      wrap.dataset.tool = this.tool;
    };
    refresh();

    view.append(el('div', { class: 'paint-left' }, wrap),
      el('div', { class: 'paint-right' }, tools, shapesPanel, el('div', { class: 'row-gap' }, sizes, current), palette));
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
