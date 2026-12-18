// Състезанието: всяко пате плува в своя ред с анимирани вълни.
// Победителят е случаен, а по пътя се случват изненадващи обрати.

import { sfx } from './sound.js';
import { medal } from './ui.js';
import { drawText, measure, preloadEmoji } from './emoji.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// само за тестове: ?speed=4 ускорява времето
const SPEED = Math.min(10, Number(new URLSearchParams(location.search).get('speed')) || 1);
const easeInOut = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

const ICONS = {
  turbo: '🚀', bread: '🍞', sleep: '💤', spin: '🌀', push: '', swap: '✨', fishback: '🐟', wave: '🌊', frog: '🐸',
  stun: '💫', crab: '🦀', star: '⭐', drought: '', tap: '', mega: '⚡',
};

// Препятствия във водата (появяват се от ниво 6 нататък)
const OBSTACLES = {
  rock: { icon: '🪨', minLevel: 6, good: false, text: '🪨 Удари се в камък!' },
  bread: { icon: '🍞', minLevel: 6, good: true, text: '🍞 Хапна трошички — по-бързо!' },
  whirl: { icon: '🌀', minLevel: 7, good: false, text: '🌀 Попадна във водовъртеж!' },
  log: { icon: '🪵', minLevel: 7, good: false, text: '🪵 Заседна в дънер!' },
  star: { icon: '⭐', minLevel: 7, good: true, text: '⭐ Хвана звезда — ТУРБО!' },
  crab: { icon: '🦀', minLevel: 8, good: false, text: '🦀 Рак те щипна и дръпна назад!' },
};

// Нивата са два вида:
//  - „контрол“ (4, 6, 8, 10): всички плуват еднакво, а всеки удар/верен отговор ускорява патето;
//  - смесени (11+): изненади + управление, видовете задачи се редуват; управлението решава;
//  - обикновени: с изненади. „Степента“ (tier) на обикновеното ниво казва кои изненади има.
export const CONTROL_LEVELS = { 4: 'dots', 6: 'letters', 8: 'binary', 10: 'words' };
const LAST_CONTROL = 10;
// след чистите контролни нива: изненади + смесени задачи
export function mixFor(L) {
  if (L <= LAST_CONTROL) return null;
  if (L === 11) return ['dots', 'letters'];
  if (L === 12) return ['binary', 'words'];
  return ['dots', 'letters', 'binary', 'words'];
}
const MIX_ICON = { dots: '🔴', letters: '⌨️', binary: '🔢', words: '💻' };
const MIX_NAME = { dots: 'точки', letters: 'букви', binary: 'двоични числа', words: 'компютърни думи' };
const CONTROL_INFO = {
  dots: ['Цъкай точката!', 'Всички плуват еднакво – всеки удар по червената точка ускорява патето ти. Който е най-бърз – печели!', ['🔴']],
  letters: ['Бързи пръсти', 'Натискай буквите от екрана си – всяка вярна ускорява патето ти. Който е най-бърз – печели!', ['⌨️']],
  binary: ['Двоични числа', 'Колко е 4-битовото двоично число? Всеки верен отговор ускорява патето ти!', ['🔢']],
  words: ['Компютърни думи', 'Какво значи думата? Коя буква липсва? Всеки верен отговор ускорява патето ти!', ['💻']],
};
function tierOf(L) {
  return L - Object.keys(CONTROL_LEVELS).filter((c) => Number(c) < L).length;
}

// От коя степен (обикновено ниво) се появява всяка изненада. Всяка степен добавя нещо ново.
const EVENT_LEVEL = {
  sleep: 1,
  fish: 2, mega: 2,
  drought: 3, thunder: 3,
  turbo: 4, bread: 4,
  wall: 5, spin: 5,
  frog: 6,
  bigwave: 6, storm: 6,
  swap: 7, twister: 7,
};

// Описание на обикновените нива по степен: заглавие, описание и иконки на новото
// (нива 1–3 = степени 1–3, ниво 5 = степен 4, ниво 7 = степен 5, ниво 9 = степен 6 …)
const LEVELS = {
  1: ['Загрявка', 'Спокойна вода… но патенцата понякога заспиват', ['😴']],
  2: ['Рибки', 'Внимавай! Рибки дърпат назад… и МЕГА ОБРАТ – някое от последните излита напред!', ['🐟', '⚡']],
  3: ['Суша и буря', 'Езерцето може да пресъхне… а гръмотевична буря връща патенцата назад', ['☀️', '🌧️', '⛈️']],
  4: ['Турбо', 'Ракети и трошички ускоряват патенцата', ['🚀', '🍞']],
  5: ['Стенички', 'Стенички препречват пътя — блъскай, докато се счупят! И водовъртежи', ['🧱', '🌀']],
  6: ['Камъни по пътя', 'Жаби, камъни и трошички в езерцето, буря над цялото езеро и голяма вълна', ['🐸', '🪨', '🌊']],
  7: ['Вихрушка', 'Вълшебни размени, вихрушки, дънери и звезди', ['🌪️', '✨', '🪵', '⭐']],
  8: ['Шампионско ниво', 'Всичко наведнъж, раци и двоен обрат пред финала!', ['🦀', '💫']],
};

// От тази степен нататък (след като вече са се появили всички изненади) в обикновените
// нива децата имат и червена точка за ускорение
export const DOTS_LEVEL = 9;

// Колко трудно и дълго е всяко ниво
export function levelInfo(level) {
  const L = Math.max(1, level | 0);
  const mix = mixFor(L);
  const pure = CONTROL_LEVELS[L] || null;
  const control = pure || (mix ? 'mix' : null);
  const T = pure ? Math.max(1, tierOf(L) - 1) : tierOf(L); // за вълните на контролните нива
  let [title, desc, newIcons] = pure ? CONTROL_INFO[pure]
    : LEVELS[T] || ['Шампионско ниво', 'Най-дългото и най-трудното трасе досега!', []];
  if (mix) {
    desc = `${desc}. Управляваш и ти: ${mix.map((m) => MIX_NAME[m]).join(', ')} – редуват се!`;
    newIcons = [...newIcons, ...mix.map((m) => MIX_ICON[m])];
  }
  return {
    level: L,
    tier: T,
    control,
    hybrid: !!mix,
    mix,
    title,
    desc,
    newIcons,
    duration: Math.min(27 * (1 + 0.3 * (T - 1)), 85), // секунди при нормална скорост
    // средно време между изненадите: рядко в началото, по-често после
    eventGap: Math.max(2.2, 6.5 - 1.05 * (T - 1)),
    waveK: Math.min(1 + 0.2 * (T - 1), 2.2),
    waveSpeed: Math.min(1 + 0.12 * (T - 1), 1.8),
    obstacles: pure ? 0 : Math.max(0, Math.min(T - 5, 5)), // препятствия във всеки ред
  };
}

// Контролно ниво: всички плуват с еднаква скорост (без цъкане финалът е след ~90 сек),
// а всеки удар бутва патето напред (q = 0 бавно … 1 мигновено)
const CONTROL_BASE = 1 / 90;
const CONTROL_STEP = { dots: 1 / 45, letters: 1 / 40, binary: 1 / 22, words: 1 / 22 };

const DROUGHT_LEN = 6.2; // секунди: пресъхване, суша, дъжд, пълнене
const THUNDER_LEN = 3.8; // секунди: гръмотевична буря над един ред

export class Race {
  constructor(canvas, racers, cb = {}, opts = {}) {
    this.info = levelInfo(opts.level || 1);
    preloadEmoji();
    if (SPEED !== 1) window.__race = this; // само за тестове
    this.level = this.info.tier; // степента решава кои изненади има
    this.realLevel = this.info.level; // номерът, който виждат децата
    this.control = this.info.control; // 'dots' / 'letters' / 'binary' / 'words' / 'mix' / null
    this.hybrid = this.info.hybrid; // изненади + управление
    this.mix = this.info.mix;
    this.hint = '';
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cb = cb;
    const order = racers.slice().sort(() => Math.random() - 0.5);
    // Скрит „късмет“ (от учителския екран): кой е наред да спечели и кой да се качи на стълбичката.
    // Нищо не е гарантирано – само наклонява зара.
    const plan = opts.luck || {};
    const luckOf = (id) => (id === plan.fav ? 1 : (plan.helped || []).includes(id) ? 0.5 : 0);
    this.ducks = order.map((r, i) => {
      const img = new Image();
      img.src = r.image;
      const luck = luckOf(r.id);
      return {
        id: r.id, name: r.name, img, lane: i, pos: 0, mult: 1, target: 1, retarget: 0,
        effects: [], finished: false, place: 0, bob: Math.random() * Math.PI * 2, v: 0,
        luck, obstacles: this.makeObstacles(luck),
      };
    });
    this.n = this.ducks.length;
    this.fav = this.control ? null : this.ducks.find((d) => d.luck >= 1) || null;
    this.base = 1 / this.info.duration;
    this.t = 0;
    this.wt = 0; // "време" на вълните (по-бързо на по-високите нива)
    this.stormUntil = 0;
    this.ampK = this.info.waveK;
    this.state = 'countdown';
    this.introLen = 3.2;
    this.cd = 3.6 + this.introLen;
    this.lastCd = 99;
    this.goFlash = 0;
    this.order = [];
    this.banner = null;
    this.nextEvent = 3.5;
    this.swapUsed = false;
    this.megaUsed = false;
    // мега обрат: в около 2 от 3 състезания (от ниво 2), някъде по средата на трасето
    this.megaPlan = !this.control && this.level >= EVENT_LEVEL.mega && Math.random() < 0.65 ? rand(0.32, 0.66) : null;
    this.finalDone = false;
    this.final2Done = false;
    this.firstFinishAt = null;
    this.endAt = null;
    this.reported = false;
    this.particles = [];
    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this._last = performance.now();
    this._loop = (now) => this.loop(now);
    this.raf = requestAnimationFrame(this._loop);
  }

  makeObstacles(luck = 0) {
    const count = this.info.obstacles;
    if (!count) return [];
    const types = Object.keys(OBSTACLES).filter((k) => OBSTACLES[k].minLevel <= this.info.tier);
    const bad = types.filter((k) => !OBSTACLES[k].good);
    const good = types.filter((k) => OBSTACLES[k].good);
    const list = [];
    // равномерно разпределени отсечки + случайно отместване, за да не се застъпват
    const from = 0.14, to = 0.9, seg = (to - from) / count;
    for (let i = 0; i < count; i++) {
      const type = Math.random() < 0.28 + luck * 0.3 ? pick(good) : pick(bad);
      list.push({ type, pos: from + seg * i + rand(0.15, 0.85) * seg, hit: false, hitAt: 0 });
    }
    return list;
  }

  hitObstacle(d, ob) {
    ob.hit = true;
    ob.hitAt = this.t;
    const o = OBSTACLES[ob.type];
    switch (ob.type) {
      case 'rock': this.addEffect(d, 'stun', 1.1); this.addEffect(d, 'push', 0.3, { v: -0.02 / 0.3 }); break;
      case 'bread': this.addEffect(d, 'bread', 2.2); break;
      case 'whirl': this.addEffect(d, 'spin', 1.4); break;
      case 'log': this.addEffect(d, 'stun', 1.6); break;
      case 'star': this.addEffect(d, 'turbo', 1.8); break;
      case 'crab': this.addEffect(d, 'crab', 0.7, { v: -0.06 / 0.7 }); break;
    }
    const { x, y } = this.duckXY(d);
    this.burst(x + this.duckS * 0.3, y, 14, o.good);
    this.tell(d, o.text);
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this._onResize);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.W = w; this.H = h;
    this.hdr = Math.max(64, Math.round(h * 0.1));
    this.labelW = clamp(w * 0.15, 100, 260);
    // при много патета позволяваме леко застъпване между редовете
    let top = this.hdr;
    for (let k = 0; k < 3; k++) {
      this.laneH = (h - top) / this.n;
      this.duckS = Math.min(Math.max(this.laneH * 1.25, Math.min(58, this.laneH * 1.8)), 150, w * 0.11);
      top = this.hdr + Math.max(0, this.duckS * 0.62 - this.laneH * 0.3);
    }
    this.laneTop = top;
    this.laneH = (h - top) / this.n;
    this.startX = this.labelW + this.duckS * 0.65 + 8;
    this.finishX = w - Math.max(34, w * 0.03) - this.duckS / 2;
    this.lineX = this.finishX + this.duckS / 2 + 2;
    this.amp = Math.min(this.laneH * 0.08, 10);
  }

  loop(now) {
    if (this.dead) return;
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;
    for (let i = 0; i < SPEED; i++) this.update(dt);
    this.draw();
    this.raf = requestAnimationFrame(this._loop);
  }

  // ---------- Логика ----------
  addEffect(d, type, dur, extra = {}) {
    if (type === 'swap') d.wall = null; // вълшебството прескача стеничката
    d.effects.push({ type, start: this.t, until: this.t + dur, ...extra });
  }

  say(text, ms = 2600) {
    this.banner = { text, start: this.t, until: this.t + ms / 1000 };
    sfx.event();
  }

  tell(d, text) {
    if (this.cb.onDuckEvent) this.cb.onDuckEvent(d.id, text);
  }

  sorted() {
    return this.ducks.filter((d) => !d.finished).sort((a, b) => b.pos - a.pos);
  }

  update(dt) {
    this.t += dt;
    const storm = this.t < this.stormUntil;
    this.wt += dt * this.info.waveSpeed * (storm ? 1.6 : 1);
    const ampTarget = this.info.waveK * (storm ? 1.7 : 1);
    this.ampK += (ampTarget - this.ampK) * Math.min(1, dt * 2);
    this.ampNow = this.amp * this.ampK;
    if (storm && this.t - (this.flashAt || 0) > 0.6 && Math.random() < dt * 1.5) {
      this.flashAt = this.t;
      sfx.thunder();
    }
    this.updateParticles(dt);
    if (this.goFlash > 0) this.goFlash -= dt;

    if (this.state === 'countdown') {
      this.cd -= dt;
      const s = Math.ceil(this.cd);
      if (s !== this.lastCd && s > 0 && s <= 3) { this.lastCd = s; sfx.beep(); }
      if (!this.introSound) { this.introSound = true; sfx.event(); }
      if (this.cd <= 0) {
        this.state = 'race';
        this.goFlash = 0.9;
        this.raceStart = this.t;
        sfx.go();
        if (this.cb.onStart) this.cb.onStart();
      }
      return;
    }
    if (this.state === 'done') {
      if (!this.reported && this.t >= this.endAt) {
        this.reported = true;
        if (this.cb.onFinish) this.cb.onFinish(this.order.map((d) => ({ id: d.id, name: d.name, image: d.img.src, place: d.place, taps: d.taps || 0 })));
      }
      return;
    }

    const leaderPos = Math.max(...this.ducks.map((d) => d.pos));
    for (const d of this.ducks) {
      if (d.finished) continue;
      d.retarget -= dt;
      if (d.retarget <= 0) {
        d.target = (Math.random() < 0.1 + d.luck * 0.05 ? rand(1.5, 1.9) : rand(0.55, 1.45)) + d.luck * 0.08;
        d.retarget = rand(0.5, 1.4);
      }
      d.mult += (d.target - d.mult) * Math.min(1, dt * 2.5);

      let f = 1, extraV = 0, frozen = false, megaE = null;
      d.effects = d.effects.filter((e) => e.until > this.t);
      for (const e of d.effects) {
        if (e.type === 'turbo') f *= e.power || 2.6;
        else if (e.type === 'bread') f *= 1.7;
        else if (e.type === 'tap') f *= 1.45; // детето уцели червената точка
        else if (e.type === 'mega') megaE = e;
        else if (e.type === 'sleep' || e.type === 'spin' || e.type === 'frog' || e.type === 'stun') f = 0;
        else if (e.type === 'push' || e.type === 'fishback' || e.type === 'wave' || e.type === 'crab') extraV += e.v;
        else if (e.type === 'drought') {
          const tt = this.t - e.start;
          if (tt < 5.5) f = 0; // стои, докато езерцето не се напълни
          if (!e.rained && tt >= 3.0) {
            e.rained = true;
            this.say(`🌧️ Дъжд! Езерцето на ${d.name} се пълни отново!`);
            this.tell(d, '🌧️ Вали дъжд — езерцето ти се пълни!');
          }
        }
        else if (e.type === 'thunder') {
          // бурните вълни връщат патето леко назад, на тласъци
          const tt = this.t - e.start;
          f *= 0.15;
          if (tt > 0.3 && tt < THUNDER_LEN - 0.5) extraV -= (0.05 / 3) * (0.6 + 0.8 * Math.abs(Math.sin(tt * 4)));
          if (tt >= e.nextBolt && tt < THUNDER_LEN - 0.6) {
            e.nextBolt = tt + rand(0.45, 0.95);
            e.boltAt = this.t;
            e.boltSeed = Math.random() * 1000;
            e.boltSide = Math.random() < 0.5 ? -1 : 1;
            sfx.thunder();
            // пръски там, където удари светкавицата
            const { x } = this.duckXY(d);
            const sx = x + e.boltSide * this.duckS * 0.8;
            const sy = this.surfaceY(d.lane, sx);
            for (let j = 0; j < 12; j++) {
              this.particles.push({ x: sx, y: sy, vx: rand(-160, 160), vy: rand(-280, -80), life: rand(0.4, 0.8), r: rand(2, 4.5), c: pick(['#ffffff', '#bbdefb', '#fff59d']) });
            }
          }
        }
        else if (e.type === 'swap') {
          frozen = true;
          const k = clamp((this.t - e.start) / (e.until - e.start), 0, 1);
          d.pos = e.from + (e.to - e.from) * easeInOut(k);
        }
      }
      const prev = d.pos;
      if (this.control) {
        // контролно ниво: еднаква скорост за всички + бутване при всеки удар.
        // В смесените нива изненадите само забавят/забързват общата скорост и леко
        // бутат – ударите на детето не се губят, затова пак печели този, който играе.
        let baseF = 1, push = 0, hold = false;
        if (this.hybrid) {
          baseF = clamp(f, 0, 2);
          push = extraV * 0.4;
          hold = f === 0; // заспало / спряно: стои, но ударите се трупат
        }
        d.ctl = clamp((d.ctl || 0) + CONTROL_BASE * dt * baseF + push * dt, 0, 1);
        const diff = d.ctl - d.pos;
        if (diff > 0 && !hold) d.pos = Math.min(d.ctl, 1, d.pos + Math.max(diff * dt * 9, CONTROL_BASE * dt));
        else if (diff < 0) d.pos = Math.max(0, d.pos + diff * Math.min(1, dt * 6));
      } else if (!frozen) {
        const lag = leaderPos - d.pos;
        const rb = 1 + Math.min(lag * 1.6, 0.9); // изоставащите леко наваксват
        let v = this.base * d.mult * rb * f * this.steer(d, leaderPos) + extraV;
        if (this.firstFinishAt != null && f > 0) v = Math.max(v, this.base * 1.1) * 1.35;
        if (megaE && f > 0) {
          // мега обрат: лети, докато не изпревари всички (или всички без първия)
          const others = this.ducks.filter((x) => x !== d && !x.finished).sort((a, b) => b.pos - a.pos);
          const ref = others[megaE.aim - 1] || others[0];
          const tgt = Math.min(0.97, (ref ? ref.pos : d.pos) + 0.025);
          const left = Math.max(0.35, megaE.until - this.t);
          v = Math.max(v, (tgt - d.pos) / left + this.base * 1.2);
        }
        d.pos = clamp(d.pos + v * dt, 0, 1);
      }
      d.v = (d.pos - prev) / Math.max(dt, 0.001);
      if (!frozen && d.pos > prev) {
        for (const ob of d.obstacles) {
          if (!ob.hit && prev < ob.pos && d.pos >= ob.pos) this.hitObstacle(d, ob);
        }
      }
      if (d.wall && !d.wall.brokenAt && d.pos >= d.wall.pos) this.hitWall(d);
      if (d.wall && d.wall.brokenAt && this.t - d.wall.brokenAt > 1) d.wall = null;
      if (d.pos >= 1 && !d.finished) this.finish(d);
    }

    if (!this.control || this.hybrid) this.maybeEvent();

    if (this.firstFinishAt != null && this.endAt == null) {
      const allDone = this.ducks.every((d) => d.finished);
      if (allDone || this.t - this.firstFinishAt > 9) {
        for (const d of this.sorted()) {
          d.finished = true;
          d.place = this.order.length + 1;
          this.order.push(d);
        }
        this.state = 'done';
        this.endAt = this.t + 2.5;
      }
    }
  }

  // Мега обрат: едно от най-задните патета излита и изпреварва всички (или всички без първия)
  megaComeback(s) {
    let tail = s.slice(-Math.max(2, Math.ceil(s.length / 4))).filter((x) => !x.effects.some((e) => e.type === 'swap'));
    if (!tail.length) tail = s.slice(-2);
    const d = this.pickGood(tail);
    const aim = Math.random() < 0.45 ? 1 : 2;
    d.effects = d.effects.filter((e) => !['sleep', 'spin', 'frog', 'stun', 'drought', 'thunder', 'fishback'].includes(e.type));
    d.wall = null;
    this.addEffect(d, 'mega', 3.2, { aim });
    this.say(`⚡ МЕГА ОБРАТ! ${d.name} излита от последните места!`, 3400);
    this.tell(d, '⚡ МЕГА ОБРАТ! Патето ти лети напред!');
    sfx.mega();
  }

  // Контролно ниво: детето уцели точката / буквата. q: 1 = веднага, 0 = в последния момент
  controlHit(id, q, type) {
    if (this.state !== 'race' || !this.control) return false;
    const d = this.ducks.find((x) => x.id === id);
    if (!d || d.finished) return false;
    const kind = this.mix ? (this.mix.includes(type) ? type : this.mix[0]) : this.control;
    const step = CONTROL_STEP[kind] * (0.55 + 0.45 * clamp(q, 0, 1));
    d.ctl = Math.min(1, (d.ctl || d.pos) + step);
    d.taps = (d.taps || 0) + 1;
    const { x, y } = this.duckXY(d);
    for (let i = 0; i < 8; i++) {
      this.particles.push({ x: x - this.duckS * 0.4, y: y + rand(-this.duckS * 0.2, this.duckS * 0.25), vx: rand(-240, -80), vy: rand(-140, 40), life: rand(0.3, 0.6), r: rand(2, 4.5), c: pick(kind === 'dots' ? ['#e53935', '#ff7043', '#ffd54f'] : ['#1e88e5', '#4fc3f7', '#ffffff']) });
    }
    return true;
  }

  // Детето уцели червената точка на телефона си: кратко ускорение
  boost(id) {
    if (this.state !== 'race' || this.control || this.level < DOTS_LEVEL) return false;
    const d = this.ducks.find((x) => x.id === id);
    if (!d || d.finished) return false;
    if (this.t - (d.lastTap || -9) < 0.3) return false; // не по-често от 3 пъти в секунда
    d.lastTap = this.t;
    d.taps = (d.taps || 0) + 1;
    const cur = d.effects.find((e) => e.type === 'tap');
    if (cur) cur.until = this.t + 0.6;
    else this.addEffect(d, 'tap', 0.6);
    const { x, y } = this.duckXY(d);
    for (let i = 0; i < 6; i++) {
      this.particles.push({ x: x - this.duckS * 0.4, y: y + rand(-this.duckS * 0.2, this.duckS * 0.25), vx: rand(-220, -80), vy: rand(-120, 40), life: rand(0.3, 0.6), r: rand(2, 4.5), c: pick(['#e53935', '#ff7043', '#ffd54f']) });
    }
    return true;
  }

  // Невидимо „подбутване“: във втората половина любимецът на късмета леко наваксва,
  // а тези пред него леко се уморяват. Така победителите се редуват, без да личи.
  steer(d, leaderPos) {
    const fav = this.fav;
    if (!fav || fav.finished || this.firstFinishAt != null) return 1;
    const phase = clamp((leaderPos - 0.45) / 0.4, 0, 1);
    if (!phase) return 1;
    if (d === fav) {
      const others = this.ducks.filter((x) => x !== fav && !x.finished);
      const best = others.length ? Math.max(...others.map((x) => x.pos)) : 0;
      const gap = best + 0.03 - fav.pos;
      return 1 + 0.65 * phase * clamp(gap / 0.12, 0, 1);
    }
    if (d.pos > fav.pos) {
      let k = 1 - 0.22 * phase * (1 - d.luck * 0.5);
      if (d.pos > 0.92) k *= 0.55; // да не стигне финала преди любимеца
      return k;
    }
    return 1;
  }

  late() {
    return Math.max(0, ...this.ducks.map((d) => d.pos)) > 0.55;
  }

  // кого да сполети лоша изненада: късметлиите по-рядко
  pickBad(list) {
    const late = this.late();
    const c = list.filter((d) => !(d.luck >= 1 && (late || Math.random() < 0.75))
      && !(d.luck > 0 && d.luck < 1 && Math.random() < 0.5));
    if (c.length) return pick(c);
    return late && list.some((d) => d.luck >= 1) ? null : pick(list);
  }

  // кого да зарадва хубава изненада: късметлиите по-често
  pickGood(list) {
    const lucky = list.filter((d) => d.luck > 0);
    if (lucky.length && Math.random() < 0.55) return pick(lucky);
    return pick(list);
  }

  // Патето се блъска в стеничката; след няколко удара тя се чупи
  hitWall(d) {
    const w = d.wall;
    d.pos = w.pos;
    w.hits++;
    w.shakeAt = this.t;
    const { x, y } = this.duckXY(d);
    const wx = x + this.duckS * 0.5;
    if (w.hits >= w.need) {
      w.brokenAt = this.t;
      for (let i = 0; i < 26; i++) {
        this.particles.push({
          x: wx, y: y + rand(-this.duckS * 0.4, this.duckS * 0.4), vx: rand(40, 320), vy: rand(-320, 40),
          life: rand(0.6, 1.2), r: rand(3, 7), c: pick(['#c0392b', '#a93226', '#d35400', '#ecf0f1']),
        });
      }
      this.say(`💥 ${d.name} счупи стеничката!`);
      this.tell(d, '💥 Счупи стеничката! Напред!');
      this.addEffect(d, 'turbo', 0.8, { power: 1.6 });
      sfx.crash();
    } else {
      // отскача назад и се "съвзема" за случайно време преди следващия удар
      this.addEffect(d, 'push', 0.3, { v: -0.014 / 0.3 });
      this.addEffect(d, 'stun', rand(0.15, 0.9));
      for (let i = 0; i < 8; i++) {
        this.particles.push({ x: wx, y: y + rand(-10, 10), vx: rand(-120, 20), vy: rand(-180, -40), life: rand(0.3, 0.6), r: rand(2, 4), c: '#c0392b' });
      }
      this.tell(d, '💥 Бум! Блъскай пак!');
      sfx.thump();
    }
  }

  finish(d) {
    d.finished = true;
    d.pos = 1;
    d.effects = [];
    d.wall = null;
    d.place = this.order.length + 1;
    this.order.push(d);
    const { x, y } = this.duckXY(d);
    this.burst(x, y, d.place === 1 ? 60 : 18, d.place === 1);
    if (this.cb.onDuckFinish) this.cb.onDuckFinish(d.id, d.place);
    if (d.place === 1) {
      this.firstFinishAt = this.t;
      this.banner = { text: `🏆 ${d.name} ПОБЕДИ! 🏆`, start: this.t, until: this.t + 6 };
      sfx.fanfare();
      setTimeout(() => sfx.quack(), 700);
    } else {
      sfx.finish();
    }
  }

  maybeEvent() {
    if (this.firstFinishAt != null) return;
    const s = this.sorted();
    if (!s.length) return;
    const leader = s[0];

    // Последен обрат точно преди финала (не и в смесените нива – там решава управлението)
    if (!this.hybrid && this.level >= 8 && this.finalDone && !this.final2Done && leader.pos >= 0.95) {
      this.final2Done = true;
      if (this.n >= 2 && Math.random() < 0.6) {
        this.finalTwist(s, true);
        return;
      }
    }
    if (!this.hybrid && !this.finalDone && leader.pos >= 0.86) {
      this.finalDone = true;
      const favLeads = this.fav && s[0] === this.fav;
      const chance = this.fav ? (favLeads ? 0.4 : 0.85) : (this.level === 1 ? 0.5 : 0.75);
      if (this.n >= 2 && Math.random() < chance) {
        this.finalTwist(s);
        this.nextEvent = this.t + 2.5;
        return;
      }
    }
    if (this.megaPlan != null && !this.megaUsed && s.length >= 3 && leader.pos >= this.megaPlan) {
      this.megaUsed = true;
      this.megaComeback(s);
      this.nextEvent = Math.max(this.nextEvent, this.t + 3);
      return;
    }
    if (this.t < this.nextEvent || leader.pos > 0.92) return;
    this.nextEvent = this.t + this.info.eventGap * rand(0.75, 1.25) * (this.n <= 3 ? 1.3 : 1);

    const half = Math.max(1, Math.ceil(s.length / 2));
    const front = s.slice(0, half);
    const back = s.length > 1 ? s.slice(half) : s;
    const droughtOk = s.filter((d) => d.pos < 0.85 && !d.effects.some((e) => e.type === 'drought' || e.type === 'thunder'));
    const thunderOk = s.filter((d) => d.pos > 0.06 && d.pos < 0.85 && !d.effects.some((e) => e.type === 'drought' || e.type === 'thunder' || e.type === 'swap'));
    const thunders = this.ducks.filter((d) => d.effects.some((e) => e.type === 'thunder')).length;
    const droughts = this.ducks.filter((d) => d.effects.some((e) => e.type === 'drought')).length;
    const wallOk = s.filter((d) => d.pos < 0.82 && !d.wall && !d.effects.some((e) => e.type === 'drought' || e.type === 'thunder' || e.type === 'swap'));
    const all = [
      ['sleep', 2], ['fish', 2], ['turbo', 2.5], ['bread', 2], ['spin', 2], ['frog', 1],
      ['drought', droughtOk.length && droughts < 2 ? 1.6 : 0],
      ['wall', wallOk.length ? 1.6 : 0],
      ['thunder', thunderOk.length && thunders < 2 ? 1.3 : 0],
      ['bigwave', s.length >= 3 ? 1.3 : 0],
      ['swap', s.length >= 2 && !this.swapUsed && leader.pos > 0.3 && leader.pos < 0.78 ? 1 : 0],
      ['storm', s.length >= 2 && this.t > this.stormUntil + 4 ? 1 : 0],
      ['twister', s.length >= 3 ? 1 : 0],
    ];
    // новото за това ниво идва по-често, за да се види
    // в смесените нива: без размени на местата и без обща буря (те не зависят от децата)
    const options = all.filter(([k, w]) => w > 0 && EVENT_LEVEL[k] <= this.level
      && !(this.hybrid && ['swap', 'twister', 'storm'].includes(k)))
      .map(([k, w]) => [k, EVENT_LEVEL[k] === this.level && this.level > 1 ? w * 1.8 : w]);
    if (!options.length) return;
    let total = options.reduce((a, o) => a + o[1], 0);
    let r = Math.random() * total;
    let kind = options[0][0];
    for (const [k, w] of options) { if ((r -= w) <= 0) { kind = k; break; } }

    switch (kind) {
      case 'turbo': {
        const d = this.pickGood(back.concat(this.fav && back.length > 1 && !this.fav.finished && this.fav !== s[0] ? [this.fav] : []));
        this.addEffect(d, 'turbo', 2.2);
        this.say(`🚀 ТУРБО! ${d.name} полетя напред!`);
        this.tell(d, '🚀 Твоето пате получи ТУРБО!');
        break;
      }
      case 'sleep': {
        const d = this.pickBad(front.slice(0, 3));
        if (!d) break;
        this.addEffect(d, 'sleep', 2.2);
        this.say(`😴 ${d.name} заспа насред водата!`);
        this.tell(d, '😴 О, не! Патето ти заспа!');
        break;
      }
      case 'spin': {
        const d = this.pickBad(front);
        if (!d) break;
        this.addEffect(d, 'spin', 1.8);
        this.say(`🌀 Водовъртеж завъртя ${d.name}!`);
        this.tell(d, '🌀 Водовъртеж завъртя патето ти!');
        break;
      }
      case 'fish': {
        const d = this.pickBad(front);
        if (!d) break;
        this.addEffect(d, 'fishback', 0.8, { v: -0.11 / 0.8 });
        this.say(`🐟 Риба дръпна ${d.name} назад!`);
        this.tell(d, '🐟 Риба дръпна патето ти назад!');
        break;
      }
      case 'bread': {
        const d = this.pickGood(s);
        this.addEffect(d, 'bread', 3);
        this.say(`🍞 ${d.name} хапна трошички и ускори!`);
        this.tell(d, '🍞 Патето ти хапна трошички и ускори!');
        break;
      }
      case 'frog': {
        const d = this.pickBad(s);
        if (!d) break;
        this.addEffect(d, 'frog', 1.6);
        this.say(`🐸 Жаба препречи пътя на ${d.name}!`);
        this.tell(d, '🐸 Жаба спря патето ти!');
        break;
      }
      case 'bigwave': {
        for (const d of back) {
          this.addEffect(d, 'wave', 0.9, { v: 0.08 / 0.9 });
          this.tell(d, '🌊 Голяма вълна те понесе напред!');
        }
        this.say('🌊 ГОЛЯМА ВЪЛНА! Последните се понасят напред!');
        this.bigWaveAt = this.t;
        break;
      }
      case 'wall': {
        const pool = wallOk.filter((d) => front.includes(d));
        const d = this.pickBad(pool.length ? pool : wallOk);
        if (!d) break;
        // колко удара трябват: случайно, на по-високите нива повече
        const need = 2 + Math.floor(Math.random() * Math.min(4, 2 + Math.floor(this.level / 3)));
        d.wall = { pos: Math.min(0.9, d.pos + 0.035), hits: 0, need, bornAt: this.t, shakeAt: -9, brokenAt: 0 };
        this.say(`🧱 Стеничка препречи пътя на ${d.name}!`, 2800);
        this.tell(d, '🧱 Стеничка! Блъскай, докато я счупиш!');
        break;
      }
      case 'drought': {
        const pool = droughtOk.filter((d) => front.includes(d));
        const d = this.pickBad(pool.length ? pool : droughtOk);
        if (!d) break;
        this.addEffect(d, 'drought', DROUGHT_LEN);
        this.say(`☀️ Езерцето на ${d.name} пресъхна!`, 2800);
        this.tell(d, '☀️ О, не! Езерцето ти пресъхна!');
        break;
      }
      case 'thunder': {
        const pool = thunderOk.filter((d) => front.includes(d));
        const d = this.pickBad(pool.length ? pool : thunderOk);
        if (!d) break;
        this.addEffect(d, 'thunder', THUNDER_LEN, { nextBolt: 0.35, boltAt: -9, boltSeed: 0 });
        this.say(`⛈️ Гръмотевична буря над езерцето на ${d.name}!`, 2800);
        this.tell(d, '⛈️ Буря! Вълните те връщат назад!');
        break;
      }
      case 'storm': {
        this.stormUntil = this.t + 3.5;
        for (const d of s) {
          d.target = Math.random() < 0.5 - d.luck * 0.3 ? rand(0.2, 0.5) : rand(1.5, 2.1);
          d.retarget = rand(1.5, 3);
        }
        this.say('⛈️ БУРЯ над цялото езеро! Вълните подмятат всички патета!', 3000);
        for (const d of s) this.tell(d, '⛈️ Буря! Дръж се здраво!');
        sfx.boing();
        break;
      }
      case 'twister': {
        // три случайни патета разменят местата си в кръг
        const pickN = s.slice().sort(() => Math.random() - 0.5).slice(0, 3);
        const ps = pickN.map((d) => d.pos);
        pickN.forEach((d, i) => {
          this.addEffect(d, 'swap', 1.3, { from: ps[i], to: ps[(i + 1) % pickN.length] });
          this.tell(d, '🌪️ Вихрушка те завъртя на друго място!');
        });
        this.say(`🌪️ ВИХРУШКА! ${pickN.map((d) => d.name).join(', ')} разменят местата си!`, 3200);
        sfx.boing();
        break;
      }
      case 'swap': {
        this.swapUsed = true;
        const a = s[0], b = s[s.length - 1];
        this.addEffect(a, 'swap', 1.2, { from: a.pos, to: b.pos });
        this.addEffect(b, 'swap', 1.2, { from: b.pos, to: a.pos });
        this.say(`✨ ВЪЛШЕБНА РАЗМЯНА! ${a.name} и ${b.name} си смениха местата!`, 3200);
        this.tell(a, '✨ Магия! Размени се с последното пате!');
        this.tell(b, '✨ Магия! Размени се с първото пате!');
        sfx.boing();
        break;
      }
    }
  }

  finalTwist(s, second = false) {
    // удря водача – освен ако водачът не е любимецът на късмета, тогава преследвача
    const leader = this.fav && s[0] === this.fav && s.length > 1 ? s[1] : s[0];
    if (second) {
      this.addEffect(leader, 'stun', 1.8);
      this.say(`💫 ${leader.name} се блъсна в шамандура на метри от финала!!!`, 3000);
      this.tell(leader, '💫 Шамандура точно пред финала!');
      return;
    }
    if (this.level < EVENT_LEVEL.spin || Math.random() < 0.5) {
      this.addEffect(leader, 'sleep', 2.6);
      this.say(`😴 ${leader.name} заспа точно преди финала!!!`, 3000);
      this.tell(leader, '😴 Патето ти заспа точно преди финала!');
    } else {
      this.addEffect(leader, 'spin', 2.4);
      this.say(`🌀 Водовъртеж точно пред финала завъртя ${leader.name}!!!`, 3000);
      this.tell(leader, '🌀 Водовъртеж пред самия финал!');
    }
    const favBehind = this.fav && this.fav !== s[0] && !this.fav.finished;
    if (this.level >= EVENT_LEVEL.turbo && s.length >= 3 && Math.random() < (favBehind ? 0.85 : 0.6)) {
      const backHalf = s.slice(Math.ceil(s.length / 2));
      const d = this.fav && this.fav !== s[0] && !this.fav.finished && Math.random() < 0.75 ? this.fav : this.pickGood(backHalf);
      this.addEffect(d, 'turbo', 3, { power: 3.4 });
      this.tell(d, '🚀🚀 СУПЕР ТУРБО за твоето пате!');
      setTimeout(() => {
        if (!this.dead && this.firstFinishAt == null) this.say(`🚀🚀 ${d.name} включи СУПЕР ТУРБО!`);
      }, 1400);
    }
  }

  // ---------- Частици ----------
  burst(x, y, count, gold) {
    const colors = gold ? ['#ffd54f', '#ff7043', '#4fc3f7', '#81c784', '#f06292'] : ['#ffffff', '#b3e5fc'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, sp = rand(60, gold ? 420 : 200);
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, life: rand(0.6, 1.4), r: rand(2, gold ? 6 : 4), c: pick(colors) });
    }
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 500 * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
  }

  // ---------- Рисуване ----------
  // 1 = пълно езерце, 0 = пресъхнало
  waterLevel(lane) {
    return this.waterK ? this.waterK[lane] : 1;
  }

  droughtPhase(e) {
    const t = this.t - e.start;
    let wk = 1;
    if (t < 1.0) wk = 1 - easeInOut(t / 1.0);
    else if (t < 3.4) wk = 0;
    else if (t < 5.4) wk = easeInOut((t - 3.4) / 2.0);
    const sun = t < 3.0 ? clamp(t / 0.4, 0, 1) * clamp((3.0 - t) / 0.4, 0, 1) : 0;
    const clouds = t > 2.6 ? clamp((t - 2.6) / 0.4, 0, 1) * clamp((DROUGHT_LEN - t) / 0.6, 0, 1) : 0;
    const rain = t > 3.0 && t < 5.6 ? clamp((t - 3.0) / 0.3, 0, 1) * clamp((5.6 - t) / 0.3, 0, 1) : 0;
    return { t, wk, sun, clouds, rain };
  }

  bedY(lane) {
    return this.laneTop + (lane + 1) * this.laneH - this.laneH * 0.07;
  }

  surfaceY(lane, x, t = this.wt) {
    const y0 = this.laneTop + lane * this.laneH;
    const wk = this.waterLevel(lane);
    const normal = y0 + this.laneH * 0.58;
    const bed = this.bedY(lane);
    const rk = this.rough(lane);
    let y = bed + (normal - bed) * wk + Math.sin(x * 0.022 + t * (2.4 + rk * 2) + lane * 1.3) * this.ampNow * wk * (1 + rk * 1.6);
    if (rk) y += Math.sin(x * 0.071 - this.t * 7 + lane) * Math.min(this.laneH * 0.07, this.ampNow * 0.9) * rk;
    return y;
  }

  // 0 = спокойна вода, 1 = буря в реда
  rough(lane) {
    return this.roughK ? this.roughK[lane] || 0 : 0;
  }

  duckXY(d) {
    const x = this.startX + d.pos * (this.finishX - this.startX);
    const ys = this.surfaceY(d.lane, x);
    const wk = this.waterLevel(d.lane);
    const rk = this.rough(d.lane);
    const y = ys - this.duckS * (0.28 + 0.2 * (1 - wk)) + Math.sin(this.t * (3.2 + rk * 6) + d.bob) * this.ampNow * (0.35 + rk * 0.5) * wk;
    return { x, y };
  }

  draw() {
    const { ctx, W, H, hdr } = this;
    ctx.clearRect(0, 0, W, H);

    // небе над първия ред (когато патетата са много)
    if (this.laneTop > hdr) {
      ctx.fillStyle = '#eef9ff';
      ctx.fillRect(this.labelW, hdr, W - this.labelW, this.laneTop - hdr);
    }
    // ниво на водата по редове (суша)
    this.waterK = new Array(this.n).fill(1);
    const droughts = [];
    for (const d of this.ducks) {
      const e = d.effects.find((x) => x.type === 'drought');
      if (e) {
        const ph = this.droughtPhase(e);
        this.waterK[d.lane] = ph.wk;
        droughts.push([d, ph]);
      }
    }
    // бурни редове (гръмотевична буря)
    this.roughK = new Array(this.n).fill(0);
    const thunders = [];
    for (const d of this.ducks) {
      const e = d.effects.find((x) => x.type === 'thunder');
      if (e) {
        const tt = this.t - e.start;
        const k = clamp(tt / 0.5, 0, 1) * clamp((THUNDER_LEN - tt) / 0.7, 0, 1);
        this.roughK[d.lane] = k;
        thunders.push([d, e, k]);
      }
    }
    // вода по редове
    for (let i = 0; i < this.n; i++) this.drawLaneBack(i);
    this.drawLines();

    // патета + предна вълна, ред по ред (отгоре надолу)
    const byLane = [...this.ducks].sort((a, b) => a.lane - b.lane);
    const leader = this.state === 'race' ? this.sorted()[0] : null;
    for (const d of byLane) {
      this.drawObstacles(d);
      this.drawDuck(d, d === leader && this.raceStart != null && this.t - this.raceStart > 1);
      this.drawLaneFront(d.lane);
      if (d.wall) this.drawWall(d);
    }

    // слънце, облачета и дъжд над пресъхналите езерца
    for (const [d, ph] of droughts) this.drawWeather(d, ph);
    for (const [d, e, k] of thunders) this.drawThunder(d, e, k);
    // светкавици при буря над цялото езеро
    if (this.flashAt != null && this.t - this.flashAt < 0.2) {
      ctx.fillStyle = `rgba(255,255,255,${0.45 * (1 - (this.t - this.flashAt) / 0.2)})`;
      ctx.fillRect(this.labelW, this.laneTop, W - this.labelW, H - this.laneTop);
    }

    // етикети с имената
    this.drawLabels();

    // частици
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    this.drawHeader();
    if (this.state === 'countdown' || this.goFlash > 0) this.drawCountdown();
  }

  drawLaneBack(i) {
    const { ctx, W, laneH } = this;
    const y0 = this.laneTop + i * laneH;
    ctx.fillStyle = i % 2 ? '#e1f3fd' : '#eef9ff';
    ctx.fillRect(0, y0, W, laneH);
    const rk = this.rough(i);
    if (rk) {
      ctx.fillStyle = `rgba(45, 60, 100, ${0.32 * rk})`;
      ctx.fillRect(this.labelW, y0, W - this.labelW, laneH);
    }
    const wk = this.waterLevel(i);
    const bed = this.bedY(i);
    if (wk < 1) this.drawMud(i, wk);
    if (wk < 0.02) return;
    const waterBottom = bed + (y0 + laneH - bed) * wk;
    ctx.beginPath();
    ctx.moveTo(this.labelW, waterBottom);
    for (let x = this.labelW; x <= W + 8; x += 8) ctx.lineTo(x, this.surfaceY(i, x));
    ctx.lineTo(W, waterBottom);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? '#47a7df' : '#55b4ea';
    ctx.fill();
    if (rk) {
      ctx.fillStyle = `rgba(20, 40, 80, ${0.3 * rk})`;
      ctx.fill();
    }
    // голяма вълна - ефект
    if (this.bigWaveAt != null && this.t - this.bigWaveAt < 1.2) {
      const k = (this.t - this.bigWaveAt) / 1.2;
      const wx = this.labelW + k * (W - this.labelW);
      const g = ctx.createLinearGradient(wx - 160, 0, wx, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(255,255,255,0.7)');
      ctx.fillStyle = g;
      ctx.fillRect(wx - 160, y0, 160, laneH);
    }
  }

  drawLaneFront(i) {
    const { ctx, W, laneH } = this;
    const y0 = this.laneTop + i * laneH;
    const wk = this.waterLevel(i);
    const bed = this.bedY(i);
    if (wk > 0.02) {
      const base = bed + (y0 + laneH * 0.7 - bed) * wk;
      const bottom = bed + (y0 + laneH - bed) * wk;
      const rk = this.rough(i);
      const amp = this.ampNow * 0.7 * wk * (1 + rk * 1.8);
      const sp = 1.8 + rk * 3;
      ctx.beginPath();
      ctx.moveTo(this.labelW, bottom);
      for (let x = this.labelW; x <= W + 8; x += 8) {
        ctx.lineTo(x, base + Math.sin(x * 0.03 - this.wt * sp + i * 2.1) * amp);
      }
      ctx.lineTo(W, bottom);
      ctx.closePath();
      ctx.fillStyle = 'rgba(25, 118, 210, 0.78)';
      ctx.fill();
      // пяна
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = Math.max(1.5, laneH * 0.03);
      ctx.beginPath();
      for (let x = this.labelW; x <= W + 8; x += 8) {
        const y = base + Math.sin(x * 0.03 - this.wt * sp + i * 2.1) * amp;
        if (x === this.labelW) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // разделителна линия между редовете
    ctx.fillStyle = 'rgba(13, 71, 161, 0.9)';
    ctx.fillRect(this.labelW, y0 + laneH - 1.5, W - this.labelW, 1.5);
  }

  // Тухлена стеничка през целия ред, пред патето
  drawWall(d) {
    const { ctx, laneH } = this;
    const w = d.wall;
    const S = this.duckS;
    const y0 = this.laneTop + d.lane * laneH;
    const top = y0 - Math.max(0, S - laneH) * 0.7;
    const bottom = y0 + laneH;
    const ww = Math.max(14, S * 0.26);
    let x = this.startX + w.pos * (this.finishX - this.startX) + S * 0.5 + 1;
    const grow = clamp((this.t - w.bornAt) / 0.35, 0, 1); // изниква отдолу нагоре
    const since = this.t - w.shakeAt;
    if (since < 0.3) x += Math.sin(since * 60) * 4 * (1 - since / 0.3);
    let alpha = 1;
    if (w.brokenAt) {
      alpha = clamp(1 - (this.t - w.brokenAt) / 0.25, 0, 1);
      if (alpha <= 0) return;
    }
    const h = (bottom - top) * grow;
    const yt = bottom - h;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.rect(x, yt, ww, h);
    ctx.clip();
    ctx.fillStyle = '#ecebe6'; // хоросан
    ctx.fillRect(x, yt, ww, h);
    const bh = Math.max(7, ww * 0.42);
    const gap = Math.max(1.5, ww * 0.07);
    for (let r = 0, yy = bottom; yy > yt - bh; r++, yy -= bh) {
      const off = r % 2 ? -ww / 2 : 0;
      for (let bx = x + off; bx < x + ww; bx += ww) {
        ctx.fillStyle = (r + Math.round((bx - x) / ww)) % 3 === 0 ? '#a93226' : '#c0392b';
        ctx.fillRect(bx + gap / 2, yy - bh + gap / 2, ww - gap, bh - gap);
      }
    }
    // пукнатини – по една на всеки удар
    ctx.strokeStyle = '#2b1a14';
    ctx.lineWidth = Math.max(1.5, ww * 0.08);
    ctx.lineJoin = 'round';
    for (let k = 0; k < w.hits; k++) {
      const cy = yt + h * (0.25 + 0.5 * ((k * 0.37 + 0.2) % 1));
      ctx.beginPath();
      ctx.moveTo(x, cy);
      ctx.lineTo(x + ww * 0.35, cy - bh * 0.4);
      ctx.lineTo(x + ww * 0.55, cy + bh * 0.3);
      ctx.lineTo(x + ww * 0.85, cy - bh * 0.2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, yt, ww, h);
    ctx.restore();
  }

  // Дъното на езерцето (кал с пукнатини), видимо когато водата се оттегли
  drawMud(i, wk) {
    const { ctx, W, laneH } = this;
    const y0 = this.laneTop + i * laneH;
    const bottom = y0 + laneH;
    const top = y0 + laneH * 0.56; // там, където беше водата
    const bed = top;
    // кал с леко неравен горен ръб
    ctx.beginPath();
    ctx.moveTo(this.labelW, bottom);
    for (let x = this.labelW; x <= W + 10; x += 10) ctx.lineTo(x, top + Math.sin(x * 0.05 + i) * laneH * 0.015);
    ctx.lineTo(W, bottom);
    ctx.closePath();
    ctx.fillStyle = '#c8a27a';
    ctx.fill();
    ctx.strokeStyle = '#8d6e4f';
    ctx.lineWidth = Math.max(1.5, laneH * 0.02);
    ctx.stroke();
    const cracks = clamp((0.6 - wk) / 0.6, 0, 1);
    if (cracks <= 0) return;
    ctx.save();
    ctx.globalAlpha = cracks;
    ctx.strokeStyle = '#6d4c33';
    ctx.lineWidth = Math.max(1.2, laneH * 0.02);
    ctx.lineJoin = 'round';
    const h = bottom - bed;
    for (let x = this.labelW + 25, k = 0; x < W - 20; x += 64, k++) {
      const j = ((k * 37) % 17) / 17;
      ctx.beginPath();
      ctx.moveTo(x, bed + h * 0.2);
      ctx.lineTo(x + 10 + j * 8, bed + h * 0.5);
      ctx.lineTo(x + 4, bed + h * 0.75);
      ctx.lineTo(x + 16, bed + h * 0.95);
      ctx.moveTo(x + 10 + j * 8, bed + h * 0.5);
      ctx.lineTo(x + 26, bed + h * 0.4);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Слънце при пресъхването, после облачета и дъжд, който пълни езерцето
  drawWeather(d, ph) {
    const { ctx } = this;
    const s = this.duckS;
    const { x, y } = this.duckXY(d);
    const y0 = this.laneTop + d.lane * this.laneH;
    const top = Math.min(y - s * 0.55, y0 + this.laneH * 0.1);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (ph.sun > 0) {
      const fs = Math.max(22, s * 0.6);
      ctx.globalAlpha = ph.sun;
      ctx.font = `${fs}px sans-serif`;
      ctx.save();
      ctx.translate(x + s * 0.9, top);
      ctx.rotate(this.t * 0.8);
      drawText(ctx, '☀️', 0, 0);
      ctx.restore();
    }
    if (ph.clouds > 0) {
      const fs = Math.max(22, s * 0.62);
      const cy = top - (1 - ph.clouds) * fs * 0.8;
      const xs = [x - fs * 1.05, x, x + fs * 1.05];
      // капки дъжд от облачетата до водата
      if (ph.rain > 0) {
        ctx.globalAlpha = ph.rain;
        ctx.strokeStyle = '#1e88e5';
        ctx.lineWidth = Math.max(1.5, fs * 0.05);
        ctx.lineCap = 'round';
        const from = cy + fs * 0.3;
        const span = Math.max(10, this.surfaceY(d.lane, x) - from);
        const len = Math.max(5, fs * 0.22);
        ctx.beginPath();
        for (let k = 0; k < 16; k++) {
          const dx = ((k * 53) % 100) / 100 * (xs[2] - xs[0] + fs * 0.6) + xs[0] - fs * 0.3;
          const dy = ((this.t * 2.2 + k * 0.37) % 1) * span;
          ctx.moveTo(dx, from + dy);
          ctx.lineTo(dx - len * 0.15, from + dy + len);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = ph.clouds;
      ctx.font = `${fs}px sans-serif`;
      xs.forEach((cx, k) => drawText(ctx, k === 1 ? '🌧️' : '☁️', cx, cy + Math.sin(this.t * 2 + k) * 2));
    }
    ctx.restore();
  }

  // Тъмни облаци, дъжд и светкавици над един ред
  drawThunder(d, e, k) {
    const { ctx, W } = this;
    const s = this.duckS;
    const { x, y } = this.duckXY(d);
    const y0 = this.laneTop + d.lane * this.laneH;
    const fs = Math.max(20, s * 0.5);
    const cy = Math.min(y - s * 0.5 - fs * 0.3, y0 + this.laneH * 0.05) - (1 - k) * fs;
    const xs = [x - fs * 1.4, x - fs * 0.45, x + fs * 0.5, x + fs * 1.45];
    const water = this.surfaceY(d.lane, x);
    ctx.save();
    ctx.globalAlpha = k;
    // силен дъжд под облаците
    ctx.strokeStyle = 'rgba(30, 60, 120, 0.8)';
    ctx.lineWidth = Math.max(1.5, fs * 0.05);
    ctx.lineCap = 'round';
    const from = cy + fs * 0.3;
    const span = Math.max(10, water - from + fs * 0.2);
    const len = Math.max(6, fs * 0.3);
    ctx.beginPath();
    for (let j = 0; j < 26; j++) {
      const dx = ((j * 37) % 100) / 100 * (xs[3] - xs[0] + fs * 0.6) + xs[0] - fs * 0.3;
      const dy = ((this.t * 3 + j * 0.29) % 1) * span;
      ctx.moveTo(dx, from + dy);
      ctx.lineTo(dx - len * 0.35, from + dy + len);
    }
    ctx.stroke();
    // светкавица
    const age = this.t - e.boltAt;
    if (age >= 0 && age < 0.22) {
      const a = 1 - age / 0.22;
      ctx.fillStyle = `rgba(255,255,240,${0.35 * a * k})`;
      ctx.fillRect(this.labelW, y0, W - this.labelW, this.laneH);
      let seed = e.boltSeed;
      const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
      // удря водата до патето (не през него)
      const ex = x + (e.boltSide || 1) * s * 0.8;
      const ey = this.surfaceY(d.lane, ex);
      const sx = ex + (rnd() - 0.5) * fs * 0.6;
      const pts = [[sx, cy + fs * 0.2]];
      const steps = 5;
      for (let j = 1; j <= steps; j++) {
        const k2 = j / steps;
        const py = cy + fs * 0.2 + (ey - cy - fs * 0.2) * k2;
        const px = sx + (ex - sx) * k2 + (j === steps ? 0 : (j % 2 ? 1 : -1) * fs * (0.18 + rnd() * 0.2));
        pts.push([px, py]);
      }
      ctx.globalAlpha = k * clamp(a * 1.6, 0, 1);
      ctx.lineJoin = 'miter';
      ctx.lineCap = 'butt';
      for (const [lw, col] of [[Math.max(6, fs * 0.2), '#000'], [Math.max(3, fs * 0.11), '#ffeb3b']]) {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      }
      ctx.globalAlpha = k;
    }
    // тъмни облаци
    xs.forEach((cx, j) => this.drawCloud(cx, cy + Math.sin(this.t * 2.5 + j) * 2, fs * (j % 2 ? 0.9 : 1.05)));
    ctx.restore();
  }

  drawCloud(cx, cy, w) {
    const { ctx } = this;
    ctx.fillStyle = '#4b5563';
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx - w * 0.3, cy + w * 0.05, w * 0.28, 0, Math.PI * 2);
    ctx.arc(cx + w * 0.02, cy - w * 0.12, w * 0.36, 0, Math.PI * 2);
    ctx.arc(cx + w * 0.34, cy + w * 0.06, w * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6b7280';
    ctx.beginPath();
    ctx.arc(cx - w * 0.05, cy - w * 0.2, w * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  drawObstacles(d) {
    const { ctx } = this;
    const fs = Math.max(16, this.duckS * 0.5);
    ctx.font = `${fs}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const ob of d.obstacles) {
      let alpha = 1, scale = 1;
      if (ob.hit) {
        const k = (this.t - ob.hitAt) / 0.6;
        if (k >= 1) continue;
        alpha = 1 - k;
        scale = 1 + k * 0.8;
      }
      const x = this.startX + ob.pos * (this.finishX - this.startX) + this.duckS * 0.45;
      const y = this.surfaceY(d.lane, x) - fs * 0.15;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      drawText(ctx, OBSTACLES[ob.type].icon, 0, 0);
      ctx.restore();
    }
  }

  drawLines() {
    const { ctx, H, hdr } = this;
    // старт
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    const sx = this.startX + this.duckS / 2;
    ctx.moveTo(sx, hdr);
    ctx.lineTo(sx, H);
    ctx.stroke();
    ctx.setLineDash([]);
    // финал (шах)
    const sq = 10;
    for (let y = hdr, r = 0; y < H; y += sq, r++) {
      for (let c = 0; c < 2; c++) {
        ctx.fillStyle = (r + c) % 2 ? '#000' : '#fff';
        ctx.fillRect(this.lineX + c * sq, y, sq, sq);
      }
    }
  }

  drawDuck(d, isLeader) {
    const { ctx } = this;
    const s = this.duckS;
    const { x, y } = this.duckXY(d);
    const slope = Math.cos(x * 0.022 + this.wt * 2.4 + d.lane * 1.3) * this.ampNow * 0.022;
    let rot = Math.atan(slope) * 0.9;
    let scale = 1;
    const eff = d.effects;
    const spin = eff.find((e) => e.type === 'spin');
    if (spin) rot += (this.t - spin.start) * 11;
    const sleep = eff.find((e) => e.type === 'sleep');
    if (sleep) rot += Math.sin(this.t * 2) * 0.15;
    const rk = this.rough(d.lane);
    if (rk) rot += Math.sin(this.t * 9 + d.bob) * 0.28 * rk;
    const swap = eff.find((e) => e.type === 'swap');
    if (swap) scale = 1 + Math.sin(clamp((this.t - swap.start) / 1.2, 0, 1) * Math.PI) * 0.35;

    // пръски зад бързите патета
    if (d.v > this.base * 1.6 && Math.random() < 0.6) {
      this.particles.push({ x: x - s * 0.45, y: y + s * 0.3, vx: rand(-120, -40), vy: rand(-140, -40), life: rand(0.3, 0.6), r: rand(1.5, 3.5), c: '#ffffff' });
    }

    const mega = eff.find((e) => e.type === 'mega');
    if (mega) {
      // светеща дъга зад патето и искри
      const k = clamp((this.t - mega.start) / 0.3, 0, 1) * clamp((mega.until - this.t) / 0.4, 0, 1);
      ctx.save();
      ctx.globalAlpha = 0.85 * k;
      const cols = ['#e53935', '#ff9800', '#ffeb3b', '#43a047', '#1e88e5', '#8e24aa'];
      const len = s * 2.4, bh = s * 0.11;
      cols.forEach((c, i) => {
        const yy = y - bh * 3 + i * bh + Math.sin(this.t * 14 + i) * 2;
        const g = ctx.createLinearGradient(x - len, 0, x, 0);
        g.addColorStop(0, c + '00');
        g.addColorStop(1, c);
        ctx.fillStyle = g;
        ctx.fillRect(x - len, yy, len, bh + 0.5);
      });
      ctx.globalAlpha = 0.5 * k;
      ctx.fillStyle = '#fff59d';
      ctx.beginPath();
      ctx.arc(x, y, s * (0.62 + Math.sin(this.t * 20) * 0.04), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (Math.random() < 0.8) {
        this.particles.push({ x: x - s * 0.5, y: y + rand(-s * 0.3, s * 0.3), vx: rand(-260, -120), vy: rand(-80, 80), life: rand(0.3, 0.7), r: rand(2, 4), c: pick(cols) });
      }
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(scale, scale);
    if (d.img.complete && d.img.naturalWidth) {
      ctx.drawImage(d.img, -s / 2, -s / 2, s, s);
    } else {
      ctx.fillStyle = '#ffeb3b';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = s * 0.05;
      ctx.beginPath();
      ctx.arc(0, 0, s / 2 - ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // иконки над патето
    const fs = Math.max(14, s * 0.42);
    ctx.font = `${fs}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const icons = [];
    for (const e of eff) {
      const ic = ICONS[e.type];
      if (ic && !icons.includes(ic)) icons.push(ic);
      if (e.type === 'drought') {
        const tt = this.t - e.start;
        if (tt > 0.8 && tt < 3.2) icons.push('😟');
      }
    }
    if (icons.length) {
      const bounce = Math.sin(this.t * 8) * s * 0.05;
      drawText(ctx, icons.join(''), x + s * 0.45, y - s * 0.45 + bounce);
    }
    if (eff.some((e) => e.type === 'turbo')) {
      drawText(ctx, '🔥', x - s * 0.62, y + s * 0.1);
    } else if (eff.some((e) => e.type === 'tap')) {
      // мъничко пламъче от червената точка
      ctx.save();
      ctx.font = `${fs * 0.7}px sans-serif`;
      drawText(ctx, '💨', x - s * 0.6, y + s * 0.15);
      ctx.restore();
    }
    if (isLeader) {
      drawText(ctx, '👑', x, y - s * 0.62 + Math.sin(this.t * 4) * 2);
    }
    if (d.finished && d.place) {
      const r = Math.max(10, s * 0.2);
      const bx = x - s * 0.42, by = y - s * 0.42;
      ctx.fillStyle = d.place === 1 ? '#ffd54f' : d.place === 2 ? '#e0e0e0' : d.place === 3 ? '#ffab91' : '#ffffff';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#000';
      ctx.font = `bold ${r * 1.1}px system-ui, sans-serif`;
      ctx.fillText(String(d.place), bx, by + 1);
    }
  }

  drawLabels() {
    const { ctx, laneH, labelW } = this;
    const fs = clamp(laneH * 0.34, 11, 30);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const d of this.ducks) {
      const y0 = this.laneTop + d.lane * laneH;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, y0, labelW, laneH);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, y0 + laneH - 1, labelW, 1);
      let label = d.name;
      if (d.finished && d.place <= 3) label = medal(d.place) + ' ' + label;
      else if (d.finished) label = d.place + '. ' + label;
      ctx.font = `bold ${fs}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
      let txt = label;
      while (measure(ctx, txt) > labelW - 16 && txt.length > 2) txt = txt.slice(0, -2) + '…';
      drawText(ctx, txt, 10, y0 + laneH / 2);
    }
    ctx.fillStyle = '#000';
    ctx.fillRect(labelW - 3, this.hdr, 3, this.H - this.hdr);
  }

  drawHeader() {
    const { ctx, W, hdr } = this;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, hdr);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, hdr - 3, W, 3);
    ctx.textBaseline = 'middle';
    const emoji = 'system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';

    let text = '';
    let big = false;
    if (this.banner && this.t < this.banner.until) {
      text = this.banner.text;
      big = true;
    } else if (this.state === 'countdown') {
      text = 'Готови… ';
    } else if (this.state === 'race' && this.hint) {
      text = this.hint;
    } else if (this.state === 'race') {
      const l = this.sorted()[0];
      text = l ? `👑 Води: ${l.name}` : '';
    } else if (this.state === 'done') {
      text = '🏁 Край на състезанието!';
    }

    ctx.textAlign = 'left';
    ctx.font = `bold ${Math.min(hdr * 0.3, 24)}px ${emoji}`;
    drawText(ctx, '🦆 Патешко', 12, hdr * 0.3);
    ctx.font = `900 ${Math.min(hdr * 0.42, 34)}px ${emoji}`;
    ctx.fillText(`Ниво ${this.realLevel}`, 12, hdr * 0.7);

    if (text) {
      let fs = hdr * (big ? 0.56 : 0.44);
      ctx.font = `bold ${fs}px ${emoji}`;
      const maxW = W - this.labelW - 30;
      while (measure(ctx, text) > maxW && fs > 12) {
        fs -= 2;
        ctx.font = `bold ${fs}px ${emoji}`;
      }
      ctx.textAlign = 'center';
      const cx = this.labelW + (W - this.labelW) / 2;
      if (big) {
        const k = clamp((this.t - this.banner.start) * 6, 0, 1);
        const pulse = 1 + (1 - k) * 0.3;
        ctx.save();
        ctx.translate(cx, hdr / 2);
        ctx.scale(pulse, pulse);
        ctx.fillStyle = '#000';
        drawText(ctx, text, 0, 2);
        ctx.restore();
      } else {
        drawText(ctx, text, cx, hdr / 2 + 2);
      }
    }
  }

  drawCountdown() {
    const { ctx, W, H } = this;
    let label, k;
    if (this.state === 'countdown' && this.cd > 3.4) {
      this.drawIntro();
      return;
    }
    if (this.state === 'countdown') {
      const s = Math.ceil(this.cd);
      if (s > 3) return;
      label = String(s);
      k = this.cd - Math.floor(this.cd);
    } else {
      label = 'СТАРТ!';
      k = clamp(this.goFlash / 0.9, 0, 1);
    }
    ctx.fillStyle = `rgba(255,255,255,${this.state === 'countdown' ? 0.55 : 0.4 * k})`;
    ctx.fillRect(0, this.hdr, W, H - this.hdr);
    const size = Math.min(W, H) * 0.3 * (0.8 + k * 0.4);
    ctx.save();
    ctx.globalAlpha = this.state === 'countdown' ? 1 : k;
    ctx.font = `900 ${label.length > 2 ? size * 0.55 : size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = size * 0.06;
    ctx.strokeStyle = '#fff';
    ctx.strokeText(label, W / 2, H / 2 + this.hdr / 2);
    ctx.fillStyle = '#000';
    ctx.fillText(label, W / 2, H / 2 + this.hdr / 2);
    ctx.restore();
  }

  drawIntro() {
    const { ctx, W, H } = this;
    const k = clamp((3.6 + this.introLen - this.cd) * 3, 0, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(0, this.hdr, W, H - this.hdr);
    const cx = W / 2, cy = this.hdr + (H - this.hdr) / 2;
    const size = Math.min(W * 0.14, H * 0.22) * (0.7 + 0.3 * k);
    ctx.save();
    ctx.globalAlpha = k;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000';
    ctx.font = `900 ${size}px system-ui, sans-serif`;
    ctx.fillText(`НИВО ${this.realLevel}`, cx, cy - size * 0.55);
    const fs1 = size * 0.38;
    ctx.font = `800 ${fs1}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.fillText(this.info.title, cx, cy + size * 0.2);
    let fs2 = size * 0.22;
    ctx.font = `600 ${fs2}px system-ui, sans-serif`;
    while (ctx.measureText(this.info.desc).width > W * 0.9 && fs2 > 12) {
      fs2 -= 2;
      ctx.font = `600 ${fs2}px system-ui, sans-serif`;
    }
    ctx.fillText(this.info.desc, cx, cy + size * 0.62);
    if (this.info.newIcons.length) {
      ctx.font = `800 ${size * 0.28}px system-ui, sans-serif`;
      drawText(ctx, (this.realLevel > 1 ? 'Ново: ' : '') + this.info.newIcons.join(' '), cx, cy + size * 1.0);
    }
    ctx.restore();
  }
}
