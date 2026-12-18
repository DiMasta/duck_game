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
  if (mode === 'words') return Math.round(lerp(7500, 4500, k)); // четене и мислене
  return Math.round(lerp(7000, 3500, k)); // двоични числа: трябва време за мислене
}

// ---------- Компютърни думи ----------
// Съкращение / английска дума -> какво означава
export const TERMS = [
  ['RAM', 'памет'], ['CPU', 'процесор'], ['GPU', 'видеокарта'], ['HDD', 'твърд диск'],
  ['SSD', 'бърз диск'], ['PSU', 'захранване'], ['Motherboard', 'дънна платка'],
  ['Keyboard', 'клавиатура'], ['Mouse', 'мишка'], ['Screen', 'екран'], ['Speakers', 'колонки'],
  ['Headphones', 'слушалки'], ['Microphone', 'микрофон'], ['Printer', 'принтер'],
  ['Scanner', 'скенер'], ['Webcam', 'камера'], ['Fan', 'вентилатор'], ['Battery', 'батерия'],
  ['Cable', 'кабел'], ['Router', 'рутер'], ['Flash drive', 'флашка'], ['Charger', 'зарядно'],
  ['Touchpad', 'тъчпад'], ['Laptop', 'лаптоп'], ['Folder', 'папка'], ['File', 'файл'],
  ['Button', 'бутон'], ['Window', 'прозорец'],
];
// Думи с липсваща буква
export const GAP_WORDS = [
  'ПРОЦЕСОР', 'КЛАВИАТУРА', 'МИШКА', 'МОНИТОР', 'ПАМЕТ', 'ВИДЕОКАРТА', 'ДЪННА ПЛАТКА',
  'ЗАХРАНВАНЕ', 'ВЕНТИЛАТОР', 'ПРИНТЕР', 'СКЕНЕР', 'СЛУШАЛКИ', 'МИКРОФОН', 'КОЛОНКИ',
  'ФЛАШКА', 'КАБЕЛ', 'ЕКРАН', 'КОМПЮТЪР', 'ЛАПТОП', 'ТАБЛЕТ', 'РУТЕР', 'БАТЕРИЯ',
  'КАМЕРА', 'ТВЪРД ДИСК', 'ПРОГРАМА', 'ИНТЕРНЕТ', 'ПАПКА', 'КУРСОР', 'ПРОЗОРЕЦ',
  'ТЪЧПАД', 'ДЖОЙСТИК', 'ЗАРЯДНО', 'ЖИЧКА', 'ЩЕПСЕЛ', 'ЧИП',
];
const BG = 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЮЯ';
const VOWELS = 'АЕИОУЪЮЯ';
// лесни за бъркане букви
const LOOK = {
  Ц: 'СЗЧТ', С: 'ЗЦШ', З: 'СЖЦ', Ж: 'ШЗЧ', Ш: 'ЖЩСЧ', Щ: 'ШЧЦ', Ч: 'ЦШЩ', Ф: 'ВПХ', В: 'ФБ',
  Б: 'ПВ', П: 'БФ', Д: 'ТЗ', Т: 'Д', Г: 'КХ', К: 'ГХ', Х: 'КГ', Л: 'Р', Р: 'Л', М: 'Н', Н: 'М', Й: 'И',
};
// по-интересни букви за липсващата (не винаги първата)
const TRICKY = 'ЦЖШЩЧФЮЪЯЗСВБДТЙ';

function shuffle(arr, r) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function termItem(r) {
  const [q, a] = TERMS[Math.floor(r() * TERMS.length)];
  const wrong = shuffle(TERMS.map((t) => t[1]).filter((m) => m !== a), r).slice(0, 4);
  return { kind: 'term', q, a, options: shuffle([a, ...wrong], r) };
}

function gapItem(r) {
  const word = GAP_WORDS[Math.floor(r() * GAP_WORDS.length)];
  const idx = [...word].map((c, i) => i).filter((i) => word[i] !== ' ');
  const tricky = idx.filter((i) => TRICKY.includes(word[i]) && i > 0);
  const pool = tricky.length && r() < 0.75 ? tricky : idx;
  const at = pool[Math.floor(r() * pool.length)];
  const a = word[at];
  const opts = new Set([a]);
  const similar = shuffle([...(LOOK[a] || ''), ...(VOWELS.includes(a) ? VOWELS : '')], r);
  for (const c of similar) { if (opts.size >= 3) break; if (c !== a) opts.add(c); }
  while (opts.size < 5) opts.add(BG[Math.floor(r() * BG.length)]);
  return { kind: 'gap', word, at, a, options: shuffle([...opts], r) };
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

// Смесено ниво: видовете се редуват (никога два еднакви един след друг)
function makeMix(types, seed) {
  const r = rng(seed ^ 0x5bd1e995);
  const subs = Object.fromEntries(types.map((t, k) => [t, makeSequence(t, (seed + 7919 * (k + 1)) >>> 0)]));
  let i = 0;
  let prev = null;
  return {
    get index() { return i; },
    next() {
      i++;
      const pool = types.length > 1 ? types.filter((t) => t !== prev) : types;
      const type = pool[Math.floor(r() * pool.length)];
      prev = type;
      const item = subs[type].next();
      item.type = type;
      item.i = i;
      return item;
    },
  };
}

// Поредицата за едно ниво. next() дава следващия елемент.
// mode: 'dots' / 'letters' / 'binary' / 'words' или масив от тях (смесено ниво)
export function makeSequence(mode, seed) {
  if (Array.isArray(mode)) return makeMix(mode, seed);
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
      } else if (mode === 'words') {
        // половината: какво значи думата; другата половина: коя буква липсва
        do { item = r() < 0.5 ? termItem(r) : gapItem(r); }
        while (prev && (item.q || item.word) === (prev.q || prev.word));
      } else {
        // 4-битово число и 5 отговора: верният + четирите числа, които се различават с 1 бит
        let v;
        do { v = Math.floor(r() * 16); } while (prev && v === prev.v);
        const options = [v, v ^ 1, v ^ 2, v ^ 4, v ^ 8].sort((a, b) => a - b);
        item = { v, bits: v.toString(2).padStart(4, '0'), options };
      }
      item.i = i;
      item.type = mode;
      prev = item;
      return item;
    },
  };
}
