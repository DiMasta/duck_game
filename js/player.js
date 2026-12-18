// Екранът на детето: име -> рисуване на патето -> чакане -> състезание -> резултат.

import { el, show, toast, ordinal, medal, cleanName, setText } from './ui.js';
import { PREFIX, peerOptions, uid, NET_ERRORS, baseUrl, extraParams, VERSION } from './net.js';
import { Painter } from './paint.js';
import { RelayLink } from './relay.js';

const KEY = 'duckgame-player';

function loadStore(code) {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { s = null; }
  if (!s) s = { code, id: uid(), name: '', image: null, paint: null, ready: false };
  // С нов код (напр. учителят отвори нова стая) детето запазва името и рисунката си,
  // за да не рисува отначало: влиза направо готово, а може и да промени патето.
  if (s.code !== code) s.code = code;
  if (s.ready && !s.image) s.ready = false;
  if (!s.id) s.id = uid();
  return s;
}

export function startPlayer(code) {
  const store = loadStore(code);
  const save = () => {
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
    if (relay) return;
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
    if (relay) return;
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

  function onData(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'welcome':
        // учителят е с по-нова версия -> презареждаме (веднъж), за да вземем новите файлове
        if (msg.v && VERSION && msg.v > VERSION && ['name', 'draw', 'wait', 'result'].includes(screen)) {
          const k = 'duckgame-reload-' + msg.v;
          if (!sessionStorage.getItem(k)) {
            sessionStorage.setItem(k, '1');
            if (painter) { store.paint = painter.savePaint(); save(); }
            location.reload();
            return;
          }
        }
        if (msg.phase === 'race' && store.ready && (screen === 'wait' || screen === 'result')) {
          renderRace(msg.level, !!msg.dots, msg.control || null);
          if (msg.dots) dotsFallback(msg.go ? 200 : 3000);
        }
        if (msg.go && screen === 'race') startDots();
        break;
      case 'go':
        if (screen === 'race') startDots();
        break;
      case 'cdot':
        if (screen === 'race' && raceCtl === 'dots' && !ctlDone) showCtlDot(msg);
        break;
      case 'clet':
        if (screen === 'race' && raceCtl === 'letters' && !ctlDone) showLetter(msg);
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
        if (store.ready) {
          renderRace(msg.level, !!msg.dots, msg.control || null);
          // точката тръгва след обратното броене, дори сигналът „go“ да се изгуби
          if (msg.dots) dotsFallback(7200);
        }
        else toast('Състезанието започна без теб 😢 Довърши патето за следващото!', 5000);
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
  function renderRace(level, dots = false, control = null) {
    stopDots();
    stopControl();
    screen = 'race';
    raceLevel = level || raceLevel;
    raceBoost = dots && !control;
    raceCtl = control;
    ctlDone = false;
    hits = 0;
    eventBox = el('div', { class: 'event-box' });
    // червената точка – в контролното ниво с точки и в напредналите нива
    hitBox = dots || control ? el('div', { class: 'hit-count' }, '🎯 0') : null;
    dotLayer = dots || control === 'dots' ? el('div', { class: 'dot-layer' }) : null;
    letterBox = null;
    letterChoices = null;
    let title = '📺 Гледай големия екран!';
    let lead = dots ? 'Цъкай (или докосвай) червената точка 🔴 – всеки удар ускорява патето ти! 🚀' : 'Твоето пате плува! Стискай палци! 🤞';
    if (control === 'dots') {
      title = '🔴 Цъкай точката!';
      lead = 'Патето ти плува САМО когато уцелиш червената точка. Колкото по-бързо – толкова по-далеч! 🚀';
    } else if (control === 'letters') {
      title = '⌨️ Бързи пръсти!';
      lead = 'Натисни на клавиатурата буквата, която се появи. Само така патето ти плува! Колкото по-бързо – толкова по-далеч! 🚀';
      letterBox = el('div', { class: 'letter-box' }, el('span', { class: 'ch' }, '…'), el('span', { class: 'bar' }));
      // на телефон/таблет без клавиатура – бутони с букви
      if (window.matchMedia && matchMedia('(pointer: coarse)').matches) letterChoices = el('div', { class: 'letter-choices' });
    }
    show(el('div', { class: 'screen center race-phone' + (control ? ' control' : '') },
      level ? el('div', { class: 'level-badge' }, `Ниво ${level}`) : null,
      el('h1', {}, title),
      control ? null : el('div', { class: 'water' }, el('img', { class: 'my-duck swim', src: store.image, alt: '' })),
      letterBox,
      letterChoices,
      el('p', { class: 'lead' }, lead),
      hitBox,
      eventBox,
      dotLayer,
    ));
  }

  // ---------- Контролни нива: точки / букви, изпратени от учителя ----------
  let raceCtl = null;
  let raceBoost = false;
  let ctlDone = false;
  let ctlDot = null;
  let letterBox = null;
  let letterChoices = null;
  let curLetter = null; // { n, ch, at, done, timer }

  function stopControl() {
    if (ctlDot) { ctlDot.remove(); ctlDot = null; }
    if (curLetter) clearTimeout(curLetter.timer);
    curLetter = null;
    ctlDone = true;
  }

  function countHit() {
    hits++;
    if (hitBox) setText(hitBox, `🎯 ${hits}`);
    if (navigator.vibrate) navigator.vibrate(25);
  }

  function showCtlDot({ n, x, y, size, life }) {
    if (!dotLayer) return;
    if (ctlDot) ctlDot.remove();
    const at = performance.now();
    const dot = el('button', { class: 'red-dot', 'aria-label': 'Удари точката' });
    dot.style.width = dot.style.height = size + 'px';
    dot.style.left = `calc(${x}% - ${size / 2}px)`;
    dot.style.top = `calc(${y}% - ${size / 2}px)`;
    dot.style.animationDuration = life + 'ms';
    let done = false;
    dot.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (done) return;
      done = true;
      send({ t: 'chit', n, rt: Math.round(performance.now() - at) });
      countHit();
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
    setTimeout(() => { if (ctlDot === dot) { dot.remove(); ctlDot = null; } }, life);
  }

  function showLetter({ n, ch, life }) {
    if (!letterBox) return;
    if (curLetter) clearTimeout(curLetter.timer);
    const cur = { n, ch, at: performance.now(), done: false };
    curLetter = cur;
    letterBox.className = 'letter-box on';
    setText(letterBox.querySelector('.ch'), ch);
    const bar = letterBox.querySelector('.bar');
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = `letter-time ${life}ms linear forwards`;
    if (letterChoices) {
      const opts = new Set([ch]);
      while (opts.size < 6) opts.add('ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)]);
      letterChoices.replaceChildren(...[...opts].sort(() => Math.random() - 0.5).map((c) => {
        const b = el('button', { class: 'letter-btn' }, c);
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); answerLetter(c === ch); });
        return b;
      }));
    }
    cur.timer = setTimeout(() => {
      if (curLetter !== cur) return;
      if (!cur.done) letterBox.className = 'letter-box miss';
      curLetter = null;
    }, life);
  }

  function answerLetter(ok) {
    const cur = curLetter;
    if (!cur || cur.done || !letterBox) return;
    cur.done = true;
    if (ok) {
      send({ t: 'chit', n: cur.n, rt: Math.round(performance.now() - cur.at) });
      countHit();
      letterBox.className = 'letter-box good';
    } else {
      // грешна буква: тази се губи
      letterBox.className = 'letter-box bad';
      if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
    }
  }

  window.addEventListener('keydown', (e) => {
    if (screen !== 'race' || raceCtl !== 'letters' || !curLetter || curLetter.done) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const letterKey = /^Key[A-Z]$/.test(e.code);
    if (!letterKey && !(e.key && e.key.length === 1)) return;
    e.preventDefault();
    // e.code = физическият клавиш: работи и при българска (кирилска) подредба
    answerLetter(e.code === 'Key' + curLetter.ch || (e.key || '').toUpperCase() === curLetter.ch);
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
      const k = Math.max(0, raceLevel - 9); // точката е от ниво 9 нататък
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

  function renderResult({ place, total, level, gained, points, rank, players }) {
    stopDots();
    stopControl();
    screen = 'result';
    const title = place === 1 ? 'ПОБЕДИ! 🏆' : `${ordinal(place)} място`;
    show(el('div', { class: 'screen center' + (place === 1 ? ' winner' : '') },
      level ? el('div', { class: 'level-badge' }, `Ниво ${level}`) : null,
      el('div', { class: 'big-emoji' }, medal(place)),
      el('h1', {}, title),
      el('img', { class: 'my-duck', src: store.image, alt: '' }),
      el('p', { class: 'lead' }, place <= 3 ? `Страхотно, ${store.name}!` : `Браво, ${store.name}! Следващия път може да е твоят ред! 🍀`),
      el('p', { class: 'muted' }, `${ordinal(place)} от ${total} патета${!hits ? '' : raceCtl === 'letters'
        ? ` · ⌨️ ${hits} ${hits === 1 ? 'вярна буква' : 'верни букви'}`
        : ` · 🎯 уцели точката ${hits} ${hits === 1 ? 'път' : 'пъти'}`}`),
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
    show(el('div', { class: 'screen center' + (rank === 1 ? ' winner' : '') },
      el('div', { class: 'level-badge' }, '🏆 Голямо награждаване'),
      el('div', { class: 'big-emoji' }, medal(rank)),
      el('h1', {}, title),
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

  // старт
  if (!store.name) renderName();
  else if (store.ready && store.image) renderWait();
  else renderDraw();
  connect();
}
