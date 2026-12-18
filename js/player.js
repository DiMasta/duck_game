// Екранът на детето: име -> рисуване на патето -> чакане -> състезание -> резултат.

import { el, show, toast, ordinal, medal, cleanName, setText } from './ui.js';
import { PREFIX, peerOptions, uid, NET_ERRORS, baseUrl, extraParams, VERSION } from './net.js';
import { Painter } from './paint.js';
import { RelayLink } from './relay.js';
import { makeSequence, difficulty, itemLife, dotSize } from './control.js';

const KEY = 'duckgame-player';
const STALE_MS = 4 * 3600 * 1000; // след 4 часа без игра – нов час, ново пате

function loadStore(code) {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { s = null; }
  // Нова стая (друг код) или стари данни от предишен час -> всичко отначало:
  // ново име и ново пате (на същия лаптоп може вече да играе друго дете).
  const stale = s && s.savedAt && Date.now() - s.savedAt > STALE_MS;
  if (!s || s.code !== code || stale) s = { code, id: uid(), name: '', image: null, paint: null, ready: false };
  if (s.ready && !s.image) s.ready = false;
  if (!s.id) s.id = uid();
  return s;
}

export function startPlayer(code) {
  const store = loadStore(code);
  const save = () => {
    store.savedAt = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {
      try { localStorage.setItem(KEY, JSON.stringify({ ...store, paint: null })); } catch (e2) { /* ignore */ }
    }
  };
  save();

  let peer = null;
  let conn = null;
  let connected = false;
  let retryTimer = null;
  let screen = '';
  let painter = null;
  let paintView = null;
  let everConnected = false;
  let relay = null; // резервна връзка, ако директната не се отвори
  let fallbackTimer = null;
  let stopped = false; // играта е отворена в друг раздел
  let lastHostMsg = 0; // кога за последно е дошло нещо от учителя
  let hostPings = false; // учителят праща „ping“ (новите версии)
  let silentDrops = 0;

  const statusBar = el('div', { class: 'status-bar' });
  document.body.append(statusBar);
  function setStatus(text, kind = '', action = null) {
    setText(statusBar, text);
    if (action) statusBar.append(' ', action);
    statusBar.className = 'status-bar ' + kind + (text ? ' on' : '');
  }
  // бутон за въвеждане на друг код (ако учителят е с нов код)
  function otherCodeBtn() {
    const q = extraParams().toString();
    return el('button', { class: 'btn small', onclick: () => { location.href = baseUrl() + (q ? '?' + q : ''); } }, '🔢 Друг код');
  }

  // ---------- Мрежа ----------
  function scheduleRetry(ms) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, ms);
  }

  // Превключване към резервната връзка (през брокер в интернет)
  function useRelay(reason) {
    if (relay || stopped) return;
    console.info('Резервна връзка:', reason);
    clearTimeout(retryTimer);
    clearTimeout(fallbackTimer);
    const p = peer;
    peer = null;
    conn = null;
    connected = false;
    if (p) { try { p.destroy(); } catch (e) { /* ignore */ } }
    setStatus('Пробвам резервна връзка…', 'warn');
    relay = new RelayLink(code, store.id);
    relay.on('open', () => {
      connected = true;
      everConnected = true;
      lastHostMsg = Date.now();
      setStatus('');
      sayHello();
    });
    relay.on('close', () => {
      connected = false;
      if (screen === 'kicked') return;
      setStatus('Връзката прекъсна. Свързвам се отново…', 'bad');
    });
    relay.on('data', onData);
    relay.on('status', (st) => {
      if (connected) return;
      if (st === 'nohost') setStatus(`Не намирам игра с код ${code}. Провери кода на голямия екран или изчакай учителя… 🔄`, 'bad', otherCodeBtn());
      else setStatus(st, 'bad');
    });
    relay.start();
  }

  function connect() {
    clearTimeout(retryTimer);
    if (relay || stopped) return;
    if (!connected && !fallbackTimer) {
      fallbackTimer = setTimeout(() => { fallbackTimer = null; if (!connected) useRelay('timeout'); }, 7000);
    }
    if (peer && !peer.destroyed && peer.open) { openConn(); return; }
    if (peer && !peer.destroyed && peer.disconnected) { try { peer.reconnect(); } catch (e) { /* ignore */ } scheduleRetry(4000); return; }
    if (peer && !peer.destroyed) { scheduleRetry(3000); return; }
    if (typeof Peer === 'undefined') { useRelay('no-peerjs'); return; }
    const p = new Peer(peerOptions());
    peer = p;
    setStatus(everConnected ? 'Свързвам се отново…' : 'Свързване с играта…', 'warn');
    p.on('open', () => { if (p === peer) openConn(); });
    p.on('disconnected', () => {
      if (p !== peer || p.destroyed) return;
      setTimeout(() => { if (p === peer && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch (e) { /* ignore */ } } }, 1500);
    });
    p.on('error', (err) => {
      if (p !== peer) return;
      console.warn('peer error', err.type, err);
      // учителят не се вижда директно или сървърът за връзка е недостъпен -> резервна връзка
      if (err.type === 'peer-unavailable' || NET_ERRORS.includes(err.type) || err.type === 'browser-incompatible') {
        useRelay(err.type);
      }
    });
  }

  function openConn() {
    if (conn && conn.open) return;
    const c = peer.connect(PREFIX + code, { reliable: true });
    conn = c;
    const timeout = setTimeout(() => {
      if (c === conn && !c.open) useRelay('p2p-timeout');
    }, 8000);
    c.on('open', () => {
      clearTimeout(timeout);
      if (c !== conn) return;
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
      connected = true;
      everConnected = true;
      lastHostMsg = Date.now();
      setStatus('');
      sayHello();
    });
    c.on('data', onData);
    const lost = () => {
      clearTimeout(timeout);
      if (c !== conn) return;
      connected = false;
      conn = null;
      if (screen === 'kicked') return;
      setStatus('Връзката прекъсна. Свързвам се отново…', 'bad');
      scheduleRetry(2000);
    };
    c.on('close', lost);
    c.on('error', lost);
  }

  function send(msg) {
    if (relay) return connected && relay.send(msg);
    if (connected && conn && conn.open) {
      try { conn.send(msg); return true; } catch (e) { console.warn(e); }
    }
    return false;
  }

  function sayHello() {
    if (!store.name) return;
    send({ t: 'hello', id: store.id, name: store.name, image: store.ready ? store.image : null, v: VERSION });
  }

  // Презареждане с нов адрес (?v=…), за да не вземе браузърът старите файлове от кеша.
  // Веднъж за всяка версия – за да не се върти безкрайно.
  function reloadFresh(v) {
    const k = 'duckgame-reload-' + v;
    if (sessionStorage.getItem(k)) return false;
    sessionStorage.setItem(k, '1');
    if (painter) { store.paint = painter.savePaint(); save(); }
    const u = new URL(location.href);
    u.searchParams.set('v', String(v));
    location.replace(u.toString());
    return true;
  }

  // Пазач: ако връзката е „жива“, но от учителя не идва нищо (той праща „ping“
  // на всеки 3 секунди), значи е умряла тихо – свързваме се наново.
  setInterval(() => {
    if (stopped || !connected || !hostPings || Date.now() - lastHostMsg < 12000) return;
    console.info('Няма вест от учителя – свързвам се наново');
    lastHostMsg = Date.now();
    silentDrops++;
    if (relay) {
      const r = relay;
      relay = null;
      connected = false;
      try { r.destroy(); } catch (e) { /* ignore */ }
      setStatus('Връзката прекъсна. Свързвам се отново…', 'bad');
      useRelay('silent-relay');
      return;
    }
    const c = conn;
    conn = null;
    connected = false;
    try { c && c.close(); } catch (e) { /* ignore */ }
    setStatus('Връзката прекъсна. Свързвам се отново…', 'bad');
    if (silentDrops >= 2) useRelay('silent');
    else scheduleRetry(300);
  }, 2000);

  function onData(msg) {
    if (!msg || typeof msg !== 'object' || stopped) return;
    lastHostMsg = Date.now();
    switch (msg.t) {
      case 'ping':
        hostPings = true;
        send({ t: 'pong' });
        break;
      case 'reload':
        // учителят вижда, че играта ми е стара версия
        if (msg.v && VERSION && msg.v > VERSION && !reloadFresh(msg.v)) {
          setStatus('⚠️ Играта на този компютър е стара версия. Натисни Ctrl+Shift+R или затвори раздела и отвори линка отново.', 'bad');
        }
        break;
      case 'welcome':
        // учителят е с по-нова версия -> презареждаме (веднъж), за да вземем новите файлове
        if (msg.v && VERSION && msg.v > VERSION && ['name', 'draw', 'wait', 'result', 'race'].includes(screen)) {
          if (reloadFresh(msg.v)) return;
        }
        if (msg.phase === 'race' && store.ready && (screen === 'wait' || screen === 'result' || (msg.check && screen !== 'race'))) {
          renderRace(msg.level, !!msg.dots, msg.control || null, !!msg.check, msg.mix);
          if (msg.dots && !msg.check) dotsFallback(msg.go ? 200 : 3000);
        } else if (msg.check && screen === 'race' && checkDone) sendRok();
        if (msg.go && screen === 'race') { startDots(); send({ t: 'gok' }); }
        // връщане по средата на контролно ниво: продължаваме оттам, докъдето е стигнало детето
        if (msg.control && msg.elapsed != null && screen === 'race' && raceCtl) startControl(msg.seed, msg.elapsed, msg.last || 0);
        break;
      case 'go':
        // „race“ се е изгубило – показваме екрана сега
        if (screen !== 'race' && store.ready && msg.level && (msg.control || msg.dots)) renderRace(msg.level, !!msg.dots, msg.control || null, false, msg.mix);
        if (screen !== 'race') break;
        if (checkNote) { setText(checkNote, ''); checkNote.className = 'check-note'; }
        startDots();
        if (raceCtl && msg.control) startControl(msg.seed, msg.elapsed || 0, msg.last || 0);
        if (msg.control || msg.dots) send({ t: 'gok' });
        break;
      case 'finished':
        if (screen === 'race') {
          stopDots();
          stopControl();
          showEvent(msg.place === 1 ? '🏆 ПЪРВО! Чакай резултата…' : `🏁 Финишира ${ordinal(msg.place)}! Чакай резултата…`);
        }
        break;
      case 'boosted':
        break;
      case 'saved':
        break;
      case 'race':
        if (!store.ready) {
          toast('Състезанието започна без теб 😢 Довърши патето за следващото!', 5000);
          break;
        }
        // същото ниво, екранът вече е отворен: повторна проверка или край на проверката
        if (screen === 'race' && raceLevel === msg.level && raceCtl === (msg.control || null) && raceBoost === (!!msg.dots && !msg.control)) {
          if (msg.check) { if (checkDone) sendRok(); }
          else {
            endPractice();
            if (msg.dots) dotsFallback(7200);
          }
          break;
        }
        renderRace(msg.level, !!msg.dots, msg.control || null, !!msg.check, msg.mix);
        // точката тръгва след обратното броене, дори сигналът „go“ да се изгуби
        if (msg.dots && !msg.check) dotsFallback(7200);
        break;
      case 'event':
        if (screen === 'race') showEvent(msg.text);
        break;
      case 'result':
        if (store.ready) renderResult(msg);
        break;
      case 'final':
        renderFinal(msg);
        break;
      case 'lobby':
        if (screen === 'race' || screen === 'result' || screen === 'final') renderWait();
        break;
      case 'kicked':
        store.id = uid();
        store.name = '';
        store.image = null;
        store.paint = null;
        store.ready = false;
        save();
        renderKicked();
        break;
    }
  }

  // ---------- Екрани ----------
  function renderName() {
    screen = 'name';
    const input = el('input', {
      class: 'input big-input', type: 'text', maxlength: 16, placeholder: 'Твоето име',
      value: store.name || '', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'go',
    });
    const go = () => {
      const name = cleanName(input.value);
      if (!name) { input.focus(); toast('Напиши си името 🙂'); return; }
      store.name = name;
      save();
      sayHello();
      renderDraw();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    show(el('div', { class: 'screen center narrow' },
      el('div', { class: 'big-emoji' }, '🦆'),
      el('h1', {}, 'Как се казваш?'),
      input,
      el('button', { class: 'btn big', onclick: go }, 'Напред →'),
    ));
    setTimeout(() => input.focus(), 50);
  }

  function ensurePainter() {
    if (painter) return;
    painter = new Painter();
    let t = null;
    painter.onChange = () => {
      clearTimeout(t);
      t = setTimeout(() => { store.paint = painter.savePaint(); save(); }, 800);
    };
    if (store.paint) painter.loadPaint(store.paint);
    paintView = painter.mountUI();
  }

  function renderDraw() {
    screen = 'draw';
    ensurePainter();
    const done = () => {
      store.image = painter.exportImage();
      store.paint = painter.savePaint();
      store.ready = true;
      save();
      if (!send({ t: 'drawing', image: store.image })) {
        toast('Ще изпратя патето, когато връзката се появи.');
      }
      renderWait();
    };
    show(el('div', { class: 'screen draw-screen' },
      el('div', { class: 'draw-head' },
        el('h1', {}, `Нарисувай патето си, ${store.name}!`),
        el('button', { class: 'btn link', onclick: renderName }, '✏️ Смени името'),
      ),
      paintView,
      el('div', { class: 'draw-foot' },
        el('button', { class: 'btn big primary', onclick: done }, 'Готово ✔'),
      ),
    ));
  }

  function renderWait() {
    screen = 'wait';
    show(el('div', { class: 'screen center' },
      el('img', { class: 'my-duck bob', src: store.image, alt: '' }),
      el('h1', {}, `Браво, ${store.name}! 🎉`),
      el('p', { class: 'lead' }, 'Патето ти е готово. Изчакай учителя да пусне състезанието.'),
      el('button', {
        class: 'btn', onclick: () => {
          store.ready = false;
          save();
          send({ t: 'unready' });
          renderDraw();
        },
      }, '🎨 Промени рисунката'),
    ));
  }

  let eventBox = null;
  let eventTimer = null;
  let raceLevel = 1;
  const TASK_TITLE = {
    dots: ['🔴 Цъкай точката!', 'Всички плуват еднакво – всеки удар по червената точка ускорява патето ти! 🚀'],
    letters: ['⌨️ Бързи пръсти!', 'Натисни на клавиатурата буквата от екрана – всяка вярна ускорява патето ти! 🚀'],
    binary: ['🔢 Двоични числа!', 'Колко е двоичното число? Всеки верен отговор ускорява патето ти! 🚀'],
    words: ['💻 Компютърни думи!', 'Какво значи думата? Коя буква липсва? Всеки верен отговор ускорява патето ти! 🚀'],
    mix: ['🎯 Ти управляваш!', 'Задачите се сменят – реши всяка бързо! Всяка вярна ускорява патето ти! 🚀'],
  };

  function renderRace(level, dots = false, control = null, practice = false, mix = null) {
    stopDots();
    stopControl();
    screen = 'race';
    raceLevel = level || raceLevel;
    raceBoost = dots && !control;
    raceCtl = control;
    raceTypes = control ? (Array.isArray(mix) && mix.length ? mix : control === 'mix' ? ['dots', 'letters'] : [control]) : [];
    ctlSeq = null;
    hits = 0;
    eventBox = el('div', { class: 'event-box' });
    checkNote = el('div', { class: 'check-note' });
    hitBox = dots || control ? el('div', { class: 'hit-count' }, '🎯 0') : null;
    dotLayer = dots || raceTypes.includes('dots') ? el('div', { class: 'dot-layer' }) : null;
    letterBox = letterChoices = binBox = binChoices = wordBox = wordChoices = null;
    const parts = [];
    if (raceTypes.includes('letters')) {
      letterBox = el('div', { class: 'letter-box task' }, el('span', { class: 'ch' }, '…'), el('span', { class: 'bar' }));
      // на телефон/таблет без клавиатура – бутони с букви
      if (window.matchMedia && matchMedia('(pointer: coarse)').matches) letterChoices = el('div', { class: 'letter-choices task' });
      parts.push(letterBox, letterChoices);
    }
    if (raceTypes.includes('binary')) {
      binBox = el('div', { class: 'bin-box task' }, el('div', { class: 'bits' }, el('span', { class: 'wait' }, '…')), el('span', { class: 'bar' }));
      binChoices = el('div', { class: 'bin-choices task' });
      parts.push(binBox, binChoices);
    }
    if (raceTypes.includes('words')) {
      wordBox = el('div', { class: 'word-box task' }, el('div', { class: 'ask' }), el('div', { class: 'q' }, '…'), el('span', { class: 'bar' }));
      wordChoices = el('div', { class: 'word-choices task' });
      parts.push(wordBox, wordChoices);
    }
    let [title, lead] = control ? TASK_TITLE[control] || TASK_TITLE.mix
      : ['📺 Гледай големия екран!', dots ? 'Цъкай червената точка 🔴 – всеки удар ускорява патето ти! 🚀' : 'Твоето пате плува! Стискай палци! 🤞'];
    taskArea = el('div', { class: 'task-area' }, ...parts.filter(Boolean));
    show(el('div', { class: 'screen center race-phone' + (control ? ' control' : '') },
      el('div', { class: 'race-head' },
        level ? el('div', { class: 'level-badge' }, `Ниво ${level}`) : null,
        el('h1', {}, title)),
      checkNote,
      control ? null : el('div', { class: 'water' }, el('img', { class: 'my-duck swim', src: store.image, alt: '' })),
      taskArea,
      el('p', { class: 'lead' }, lead),
      el('div', { class: 'race-foot' }, hitBox, eventBox),
      dotLayer,
    ));
    activate(null);
    if (practice) startPractice();
  }

  // в смесените нива се вижда само текущата задача
  function activate(type) {
    if (!taskArea) return;
    const show = { letters: [letterBox, letterChoices], binary: [binBox, binChoices], words: [wordBox, wordChoices] };
    for (const [k, els] of Object.entries(show)) {
      for (const e of els) if (e) e.hidden = raceTypes.length > 1 ? k !== type : false;
    }
    if (type !== 'dots' && ctlDot) { ctlDot.remove(); ctlDot = null; }
  }

  // ---------- Проба преди старта ----------
  // В нивата с управление детето решава една пробна задача.
  // Така учителят вижда, че е свързано и може да играе.
  let checkNote = null;
  let checkDone = false;
  function sendRok() {
    send({ t: 'rok', level: raceLevel, v: VERSION });
  }

  const PRACTICE_TEXT = {
    dots: '👉 Проба: уцели червената точка, за да покажеш, че си готов!',
    binary: '👉 Проба: избери колко е това число, за да покажеш, че си готов!',
    words: '👉 Проба: избери какво значи думата, за да покажеш, че си готов!',
  };
  function startPractice() {
    checkDone = false;
    if (!raceCtl && !raceBoost) {
      checkDone = true;
      sendRok();
      return;
    }
    const type = raceTypes[0] || 'dots';
    let item;
    let text = PRACTICE_TEXT[type];
    if (type === 'letters') {
      const ch = 'ADFJKLS'[Math.floor(Math.random() * 7)];
      item = { ch };
      text = `👉 Проба: натисни буквата ${ch}, за да покажеш, че си готов!`;
    } else if (type === 'binary') {
      const v = 1 + Math.floor(Math.random() * 15);
      item = { v, bits: v.toString(2).padStart(4, '0'), options: [v, v ^ 1, v ^ 2, v ^ 4, v ^ 8].sort((a, b) => a - b) };
    } else if (type === 'words') {
      item = { kind: 'term', q: 'Mouse', a: 'мишка', options: ['клавиатура', 'мишка', 'екран', 'памет', 'принтер'] };
    } else {
      item = { x: 50, y: 62 };
    }
    item.i = 0;
    item.type = type;
    setText(checkNote, text);
    checkNote.className = 'check-note on';
    const cur = { item, at: performance.now(), life: 600000, done: false, practice: true };
    ctlCur = cur;
    showItem(cur, 100);
    if (type === 'dots' && ctlDot) ctlDot.classList.add('practice');
  }

  function practiceDone() {
    checkDone = true;
    sendRok();
    if (navigator.vibrate) navigator.vibrate(60);
    setText(checkNote, '✅ Готов! Чакай учителя да пусне състезанието…');
    checkNote.className = 'check-note done';
  }

  function clearBoxes() {
    if (ctlDot) { ctlDot.remove(); ctlDot = null; }
    if (letterBox) { letterBox.className = 'letter-box task'; setText(letterBox.querySelector('.ch'), '…'); restartBar(letterBox, 0); }
    if (letterChoices) letterChoices.replaceChildren();
    if (binBox) {
      binBox.className = 'bin-box task';
      binBox.querySelector('.bits').replaceChildren(el('span', { class: 'wait' }, '…'));
      binChoices.replaceChildren();
    }
    if (wordBox) {
      wordBox.className = 'word-box task';
      setText(wordBox.querySelector('.ask'), '');
      setText(wordBox.querySelector('.q'), '…');
      wordChoices.replaceChildren();
    }
  }

  // учителят пусна състезанието: махаме пробата
  function endPractice() {
    if (ctlCur && ctlCur.practice) {
      ctlCur.done = true;
      ctlCur = null;
      clearBoxes();
    }
    if (checkNote) {
      setText(checkNote, '🏁 Започваме! Гледай големия екран…');
      checkNote.className = 'check-note go';
    }
  }

  // ---------- Контролни нива: точки / букви / двоични числа / думи / смесени ----------
  // Всички деца имат една и съща поредица; уцели ли детето – веднага идва следващото.
  let raceCtl = null;
  let raceTypes = [];
  let raceBoost = false;
  let ctlDone = true;
  let ctlSeq = null;
  let ctlT0 = 0;
  let ctlCur = null; // { item, at, life, done }
  let ctlTimer = null;
  let ctlDot = null;
  let taskArea = null;
  let letterBox = null;
  let letterChoices = null;
  let binBox = null;
  let binChoices = null;
  let wordBox = null;
  let wordChoices = null;

  function stopControl() {
    clearTimeout(ctlTimer);
    if (ctlDot) { ctlDot.remove(); ctlDot = null; }
    ctlCur = null;
    ctlDone = true;
  }

  function startControl(seed, elapsed, last) {
    if (!raceCtl || ctlSeq) return; // вече тече (или е свършило) за това състезание
    ctlSeq = makeSequence(raceTypes.length > 1 ? raceTypes : raceTypes[0], seed >>> 0);
    while (ctlSeq.index < last) ctlSeq.next(); // след връщане: без повторение
    ctlT0 = performance.now() - (elapsed || 0);
    ctlDone = false;
    if (checkNote) { setText(checkNote, ''); checkNote.className = 'check-note'; }
    if (ctlCur && ctlCur.practice) { ctlCur = null; clearBoxes(); }
    nextItem(0);
  }

  function countHit() {
    hits++;
    if (hitBox) setText(hitBox, `🎯 ${hits}`);
    if (navigator.vibrate) navigator.vibrate(25);
  }

  function showItem(cur, size) {
    const type = cur.item.type;
    activate(type);
    if (type === 'dots') showDot(cur, size);
    else if (type === 'letters') showLetter(cur);
    else if (type === 'binary') showBinary(cur);
    else showWord(cur);
  }

  function boxOf(type) {
    return { letters: letterBox, binary: binBox, words: wordBox }[type] || null;
  }

  function nextItem(delay) {
    clearTimeout(ctlTimer);
    ctlTimer = setTimeout(() => {
      if (ctlDone || screen !== 'race') return;
      const k = difficulty(performance.now() - ctlT0);
      const item = ctlSeq.next();
      const life = itemLife(item.type, k);
      const cur = { item, at: performance.now(), life, done: false };
      ctlCur = cur;
      showItem(cur, dotSize(k));
      // не успя навреме – идва следващото
      ctlTimer = setTimeout(() => {
        if (ctlCur !== cur || cur.done) return;
        cur.done = true;
        if (ctlDot) { ctlDot.remove(); ctlDot = null; }
        const box = boxOf(item.type);
        if (box) box.classList.add('miss');
        nextItem(250);
      }, life);
    }, delay);
  }

  // вярно (ok) или грешно; при вярно – веднага следващото, при грешно – кратка пауза
  function answer(cur, ok) {
    if (!cur || cur.done || ctlCur !== cur) return false;
    if (cur.practice) {
      if (!ok) { if (navigator.vibrate) navigator.vibrate([40, 40, 40]); return true; } // пробвай пак
      cur.done = true;
      practiceDone();
      return true;
    }
    if (ctlDone) return false;
    cur.done = true;
    clearTimeout(ctlTimer);
    if (ok) {
      const q = 1 - Math.min(1, (performance.now() - cur.at) / cur.life);
      send({ t: 'chit', i: cur.item.i, q: Math.round(q * 1000) / 1000, k: cur.item.type });
      countHit();
      nextItem(cur.item.type === 'dots' ? 0 : 150);
    } else {
      if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
      nextItem(600);
    }
    return true;
  }

  function showDot(cur, size) {
    if (!dotLayer) return;
    if (ctlDot) ctlDot.remove();
    const { x, y } = cur.item;
    const dot = el('button', { class: 'red-dot', 'aria-label': 'Удари точката' });
    dot.style.width = dot.style.height = size + 'px';
    dot.style.left = `calc(${x}% - ${size / 2}px)`;
    dot.style.top = `calc(${y}% - ${size / 2}px)`;
    dot.style.animationDuration = cur.life + 'ms';
    dot.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!answer(cur, true)) return;
      dot.classList.add('hit');
      const plus = el('div', { class: 'dot-plus' }, '🚀');
      plus.style.left = dot.style.left;
      plus.style.top = dot.style.top;
      dotLayer.append(plus);
      setTimeout(() => plus.remove(), 600);
      setTimeout(() => dot.remove(), 180);
      if (ctlDot === dot) ctlDot = null;
    });
    ctlDot = dot;
    dotLayer.append(dot);
  }

  function restartBar(box, life) {
    const bar = box.querySelector('.bar');
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = `letter-time ${life}ms linear forwards`;
  }

  function showLetter(cur) {
    if (!letterBox) return;
    const { ch } = cur.item;
    letterBox.className = 'letter-box task on';
    setText(letterBox.querySelector('.ch'), ch);
    restartBar(letterBox, cur.life);
    if (letterChoices) {
      const opts = new Set([ch]);
      while (opts.size < 6) opts.add('ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)]);
      letterChoices.replaceChildren(...[...opts].sort(() => Math.random() - 0.5).map((c) => {
        const b = el('button', { class: 'letter-btn' }, c);
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); pressLetter(c === ch); });
        return b;
      }));
    }
  }

  function pressLetter(ok) {
    const cur = ctlCur;
    if (!answer(cur, ok) || !letterBox) return;
    letterBox.className = 'letter-box task ' + (ok ? 'good' : 'bad');
  }

  // бутони с отговори (двоични числа и думи)
  function optionButtons(cur, box, holder, cls, options, correct) {
    holder.replaceChildren(...options.map((o) => {
      const b = el('button', { class: cls }, String(o));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        pickOption(cur, box, b, o === correct);
      });
      return b;
    }));
  }

  function pickOption(cur, box, btn, ok) {
    if (!answer(cur, ok)) return;
    if (btn) btn.classList.add(ok ? 'good' : 'bad');
    box.classList.remove('on', 'good', 'bad');
    void box.offsetWidth;
    box.classList.add(ok ? 'good' : 'bad');
  }

  function showBinary(cur) {
    if (!binBox) return;
    const { bits, options, v } = cur.item;
    binBox.className = 'bin-box task on';
    binBox.querySelector('.bits').replaceChildren(...[...bits].map((b, j) =>
      el('div', { class: 'bit' }, el('small', {}, String(8 >> j)), el('span', {}, b))));
    restartBar(binBox, cur.life);
    optionButtons(cur, binBox, binChoices, 'bin-opt', options, v);
  }

  function showWord(cur) {
    if (!wordBox) return;
    const it = cur.item;
    wordBox.className = 'word-box task on';
    const q = wordBox.querySelector('.q');
    if (it.kind === 'term') {
      setText(wordBox.querySelector('.ask'), 'Какво означава?');
      q.replaceChildren(el('span', { class: 'term' }, it.q));
      optionButtons(cur, wordBox, wordChoices, 'word-opt', it.options, it.a);
    } else {
      setText(wordBox.querySelector('.ask'), 'Коя буква липсва?');
      q.replaceChildren(...[...it.word].map((c, j) => (j === it.at
        ? el('span', { class: 'gap' }, '?')
        : el('span', { class: c === ' ' ? 'sp' : 'l' }, c === ' ' ? ' ' : c))));
      optionButtons(cur, wordBox, wordChoices, 'word-opt letter', it.options, it.a);
    }
    restartBar(wordBox, cur.life);
  }

  window.addEventListener('keydown', (e) => {
    if (screen !== 'race' || !ctlCur || ctlCur.done) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const it = ctlCur.item;
    if (it.type === 'letters') {
      const letterKey = /^Key[A-Z]$/.test(e.code);
      if (!letterKey && !(e.key && e.key.length === 1)) return;
      e.preventDefault();
      // e.code = физическият клавиш: работи и при българска (кирилска) подредба
      pressLetter(e.code === 'Key' + it.ch || (e.key || '').toUpperCase() === it.ch);
    } else if (it.type === 'words' && it.kind === 'gap') {
      // липсващата буква може и да се напише (с българска подредба)
      const k = (e.key || '').toUpperCase();
      if (k.length !== 1 || !/[А-ЯЁ]/.test(k)) return;
      e.preventDefault();
      const btn = [...wordChoices.children].find((b) => b.textContent === k) || null;
      pickOption(ctlCur, wordBox, btn, k === it.a);
    }
  });

  // ---------- Червената точка ----------
  let dotLayer = null;
  let hitBox = null;
  let hits = 0;
  let dotsOn = false;
  let dotTimer = null;
  let dotEl = null;
  const rnd = (a, b) => a + Math.random() * (b - a);

  let dotsFallbackTimer = null;
  function dotsFallback(ms) {
    clearTimeout(dotsFallbackTimer);
    dotsFallbackTimer = setTimeout(() => { if (screen === 'race') startDots(); }, ms);
  }

  function startDots() {
    clearTimeout(dotsFallbackTimer);
    if (dotsOn || !dotLayer || !raceBoost) return;
    dotsOn = true;
    spawnDot(300);
  }

  function stopDots() {
    clearTimeout(dotsFallbackTimer);
    dotsOn = false;
    clearTimeout(dotTimer);
    if (dotEl) dotEl.remove();
    dotEl = null;
  }

  function spawnDot(delay) {
    clearTimeout(dotTimer);
    dotTimer = setTimeout(() => {
      if (!dotsOn || screen !== 'race' || !dotLayer) return;
      // по-високите нива: по-малка и по-бърза точка
      const k = Math.max(0, raceLevel - 12); // точката е от ниво 12 нататък
      const size = Math.max(46, 92 - k * 6);
      const life = Math.max(700, rnd(1100, 1700) - k * 70);
      const dot = el('button', { class: 'red-dot', 'aria-label': 'Удари точката' });
      dot.style.width = dot.style.height = size + 'px';
      dot.style.left = `calc(${rnd(6, 94)}% - ${size / 2}px)`;
      dot.style.top = `calc(${rnd(14, 90)}% - ${size / 2}px)`;
      dot.style.animationDuration = life + 'ms';
      let done = false;
      dot.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (done) return;
        done = true;
        send({ t: 'boost' });
        hits++;
        if (hitBox) setText(hitBox, `🎯 ${hits}`);
        if (navigator.vibrate) navigator.vibrate(25);
        dot.classList.add('hit');
        const plus = el('div', { class: 'dot-plus' }, '🚀');
        plus.style.left = dot.style.left;
        plus.style.top = dot.style.top;
        dotLayer.append(plus);
        setTimeout(() => plus.remove(), 600);
        setTimeout(() => dot.remove(), 180);
        if (dotEl === dot) dotEl = null;
        spawnDot(rnd(120, 450));
      });
      if (dotEl) dotEl.remove();
      dotEl = dot;
      dotLayer.append(dot);
      // изпусната точка: изчезва и се появява другаде
      dotTimer = setTimeout(() => {
        if (dotEl === dot) { dot.remove(); dotEl = null; }
        spawnDot(rnd(200, 700));
      }, life);
    }, delay);
  }

  function showEvent(text) {
    if (!eventBox) return;
    setText(eventBox, text);
    eventBox.classList.remove('pop');
    void eventBox.offsetWidth;
    eventBox.classList.add('pop');
    if (navigator.vibrate) navigator.vibrate(200);
    clearTimeout(eventTimer);
    eventTimer = setTimeout(() => { if (eventBox) eventBox.textContent = ''; }, 3500);
  }

  function renderResult({ place, total, level, gained, points, rank, players, taps = null }) {
    if (taps == null && raceCtl) taps = hits;
    stopDots();
    stopControl();
    screen = 'result';
    const title = place === 1 ? 'ПОБЕДИ! 🏆' : `${ordinal(place)} място`;
    show(el('div', { class: 'screen center result-screen' + (place === 1 ? ' winner' : '') },
      level ? el('div', { class: 'level-badge' }, `Ниво ${level}`) : null,
      el('h1', {}, `${medal(place)} ${title}`),
      el('img', { class: 'my-duck', src: store.image, alt: '' }),
      el('p', { class: 'lead' }, (place <= 3 ? `Страхотно, ${store.name}!` : `Браво, ${store.name}! Следващия път може да е твоят ред! 🍀`)
        + ` · ${ordinal(place)} от ${total} патета`),
      raceCtl && taps != null ? el('div', { class: 'taps-me' }, raceCtl === 'letters'
        ? `⌨️ ${taps} ${taps === 1 ? 'вярна буква' : 'верни букви'}`
        : raceCtl === 'binary' ? `🔢 ${taps} ${taps === 1 ? 'верен отговор' : 'верни отговора'}`
          : raceCtl === 'words' ? `💻 ${taps} ${taps === 1 ? 'верен отговор' : 'верни отговора'}`
            : raceCtl === 'mix' ? `🎯 ${taps} ${taps === 1 ? 'решена задача' : 'решени задачи'}`
              : `🎯 уцели точката ${taps} ${taps === 1 ? 'път' : 'пъти'}`) : null,
      gained ? el('div', { class: 'score-box' },
        el('div', { class: 'gain-big' }, `+${gained} точки`),
        el('div', {}, `Общо: ${points} т. · ${ordinal(rank)} в класирането от ${players}`),
      ) : null,
      el('p', { class: 'muted' }, 'Изчакай учителя за следващото ниво… 🦆'),
    ));
  }

  function renderFinal({ rank, players, points, wins, levels }) {
    screen = 'final';
    const title = rank === 1 ? 'ШАМПИОН! 🏆' : `${ordinal(rank)} място в турнира`;
    show(el('div', { class: 'screen center result-screen' + (rank === 1 ? ' winner' : '') },
      el('div', { class: 'level-badge' }, '🏆 Голямо награждаване'),
      el('h1', {}, `${medal(rank)} ${title}`),
      store.image ? el('img', { class: 'my-duck bob', src: store.image, alt: '' }) : null,
      el('div', { class: 'score-box' },
        el('div', { class: 'gain-big' }, `${points} точки`),
        el('div', {}, `${wins ? `🏆 Победи: ${wins} · ` : ''}${levels} ${levels === 1 ? 'ниво' : 'нива'} · ${ordinal(rank)} от ${players}`),
      ),
      el('p', { class: 'lead' }, rank <= 3 ? `Поздравления, ${store.name}! 🎉` : `Браво, ${store.name}! Беше страхотно състезание! 🦆`),
    ));
  }

  function renderKicked() {
    screen = 'kicked';
    try { conn && conn.close(); } catch (e) { /* ignore */ }
    show(el('div', { class: 'screen center' },
      el('div', { class: 'big-emoji' }, '👋'),
      el('h1', {}, 'Излезе от играта'),
      el('button', { class: 'btn big', onclick: () => location.reload() }, 'Влез отново'),
    ));
  }

  // Играта е отворена в два раздела с едно и също дете: новият раздел поема,
  // старият спира (иначе двата се изритват един друг и връзката „мига“).
  function stopHere() {
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(fallbackTimer);
    stopDots();
    stopControl();
    if (relay) { try { relay.destroy(); } catch (e) { /* ignore */ } relay = null; }
    const p = peer;
    peer = null;
    conn = null;
    connected = false;
    if (p) { try { p.destroy(); } catch (e) { /* ignore */ } }
    setStatus('');
    screen = 'kicked';
    show(el('div', { class: 'screen center narrow' },
      el('div', { class: 'big-emoji' }, '🦆'),
      el('h1', {}, 'Играта е отворена в друг раздел'),
      el('p', {}, 'Играй в другия раздел. Ако искаш да играеш тук, натисни бутона.'),
      el('button', { class: 'btn big', onclick: () => location.reload() }, '↻ Играй тук'),
    ));
  }
  try {
    const chan = new BroadcastChannel('duckgame-player');
    const tabId = uid();
    chan.onmessage = (e) => {
      const m = e.data || {};
      if (m.from !== tabId && m.t === 'takeover' && !stopped) stopHere();
    };
    chan.postMessage({ t: 'takeover', from: tabId });
  } catch (e) { /* стар браузър */ }

  // старт
  if (!store.name) renderName();
  else if (store.ready && store.image) renderWait();
  else renderDraw();
  connect();
}
