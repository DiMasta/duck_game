// Нивата с пълен контрол: общи правила за учителя и за децата.
// Всяко дете получава СЪЩАТА поредица (точки / букви / числа), но минава през нея
// със своето темпо: уцели ли – веднага идва следващата.

export const CONTROL_RAMP = 60000; // за толкова милисекунди става най-трудно
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const lerp = (a, b, k) => a + (b - a) * k;
export const clamp01 = (x) => Math.min(1, Math.max(0, x));

// k: 0 в началото … 1 след минута
export function difficulty(elapsedMs) {
  return clamp01(elapsedMs / CONTROL_RAMP);
}

// Колко време стои една точка / буква / число (мс)
export function itemLife(mode, k) {
  if (mode === 'dots') return Math.round(lerp(1800, 650, k));
  if (mode === 'letters') return Math.round(lerp(2600, 1100, k));
  return Math.round(lerp(7000, 3500, k)); // двоични числа: трябва време за мислене
}

// Размер на точката (CSS пиксели)
export function dotSize(k) {
  return Math.round(lerp(110, 40, k));
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Поредицата за едно ниво. next() дава следващия елемент.
export function makeSequence(mode, seed) {
  const r = rng(seed);
  let prev = null;
  let i = 0;
  return {
    get index() { return i; },
    next() {
      i++;
      let item;
      if (mode === 'dots') {
        // нова точка – не точно до старата
        let x, y, tries = 0;
        do {
          x = 8 + r() * 84;
          y = 24 + r() * 64;
          tries++;
        } while (prev && Math.hypot(x - prev.x, (y - prev.y) * 0.8) < 22 && tries < 20);
        item = { x, y };
      } else if (mode === 'letters') {
        let ch;
        do { ch = LETTERS[Math.floor(r() * LETTERS.length)]; } while (prev && ch === prev.ch);
        item = { ch };
      } else {
        // 4-битово число и 5 отговора: верният + четирите числа, които се различават с 1 бит
        let v;
        do { v = Math.floor(r() * 16); } while (prev && v === prev.v);
        const options = [v, v ^ 1, v ^ 2, v ^ 4, v ^ 8].sort((a, b) => a - b);
        item = { v, bits: v.toString(2).padStart(4, '0'), options };
      }
      item.i = i;
      prev = item;
      return item;
    },
  };
}
