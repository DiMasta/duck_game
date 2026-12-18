// Учителският екран: създава стаята, показва кой е влязъл,
// пуска състезанието и показва резултатите.

import { el, show, toast, medal, cleanName, setText } from './ui.js';
import { PREFIX, peerOptions, makeCode, joinUrl, displayUrl, NET_ERRORS, uid, VERSION } from './net.js';
import { Race, levelInfo, DOTS_LEVEL } from './race.js';
import { unlockAudio, sfx } from './sound.js';
import { randomDuckImage } from './paint.js';
import { RelayHost } from './relay.js';
import { difficulty, itemLife, lerp } from './control.js';

const HOST_KEY = 'duckgame-host';
// Точки за място в едно ниво; умножават се по номера на нивото (по-трудно = повече точки)
const PLACE_POINTS = [10, 8, 6, 5, 4, 3];
export function pointsFor(place, level) {
  return (PLACE_POINTS[place - 1] ?? 2) * level;
}

const freshTour = () => ({ level: 1, rounds: [], scores: {} });

const BOT_NAMES = ['Жълтурко', 'Пачи', 'Квак', 'Перушинка', 'Бързолет', 'Плавчо', 'Капитан Пате', 'Мими', 'Звездичка', 'Гъгъш'];

export function startHost() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(HOST_KEY) || 'null'); } catch (e) { saved = null; }
  // Стаята е от предишен час (няколко часа без игра) -> нова стая с нов код и без играчи
  if (saved && saved.savedAt && Date.now() - saved.savedAt > 4 * 3600 * 1000) saved = null;
  let code = saved?.code || makeCode();
  let restoredCode = !!saved?.code;
  const players = new Map(); // id -> { id, name, image, ready, bot, conn, online }
  for (const p of saved?.players || []) players.set(p.id, { ...p, conn: null, online: false });

  let phase = 'lobby';
  let peer = null;
  let idRetries = 0;
  let retryTimer = null;
  // Веднъж отворена (или възстановена след презареждане), стаята пази кода си завинаги:
  // кодът се сменя само с бутона „Нова стая“.
  let codeInUse = restoredCode;
  let netState = 'connecting'; // директна връзка (PeerJS)
  let relayHub = null; // резервна връзка през брокер
  let relayOk = false;
  let race = null;
  let raceGo = false;
  let raceDots = false; // в това ниво децата имат червената точка
  let raceControl = null; // контролно ниво: 'dots' / 'letters' / 'binary' / 'words' / 'mix'
  let raceMix = null; // смесено ниво: кои задачи се редуват
  let lastMsgs = new Map(); // id -> последното съобщение с резултат (за повторно свързване)
  let ui = {};
  // Турнир: текущо ниво, изиграни нива и точки
  let tour = saved?.tour && saved.tour.scores ? saved.tour : freshTour();

  function save() {
    const data = {
      savedAt: Date.now(),
      code,
      players: [...players.values()].map(({ id, name, image, ready, bot }) => ({ id, name, image, ready, bot })),
      tour,
    };
    try { localStorage.setItem(HOST_KEY, JSON.stringify(data)); } catch (e) {
      // ако паметта е пълна, пазим поне имената
      try { localStorage.setItem(HOST_KEY, JSON.stringify({ savedAt: Date.now(), code, players: [], tour })); } catch (e2) { /* ignore */ }
    }
  }

  // ---------- Мрежа ----------
  function startRelay() {
    if (relayHub) relayHub.destroy();
    relayOk = false;
    relayHub = new RelayHost(code, onConnection, (ok) => { relayOk = ok; setNet(netState); });
    relayHub.start();
  }

  // Следващ опит за връзка със сървъра (по-рядко след много неуспешни опити)
  function retryPeer(p) {
    clearTimeout(retryTimer);
    const ms = Math.min(1500 * 2 ** Math.min(idRetries, 3), 10000);
    idRetries++;
    retryTimer = setTimeout(() => {
      if (p !== peer || stopped) return;
      if (p.destroyed) createPeer();
      else if (p.disconnected) { try { p.reconnect(); } catch (e) { createPeer(); } }
    }, ms);
  }

  function createPeer() {
    if (stopped) return;
    if (typeof Peer === 'undefined') { setNet('bad'); return; }
    clearTimeout(retryTimer);
    const p = new Peer(PREFIX + code, peerOptions());
    peer = p;
    setNet(codeInUse ? 'restoring' : 'connecting');
    p.on('open', () => {
      if (p !== peer) return;
      idRetries = 0;
      codeInUse = true;
      setNet('ok');
      save();
    });
    p.on('connection', onConnection);
    // Връзката със сървъра прекъсна (напр. компютърът заспа или разделът беше скрит).
    // Вече свързаните деца остават свързани; само се свързваме отново със същия код.
    p.on('disconnected', () => {
      if (p !== peer || p.destroyed) return;
      setNet('restoring');
      retryPeer(p);
    });
    p.on('error', (err) => {
      if (p !== peer) return;
      console.warn('peer error', err.type, err);
      if (err.type === 'unavailable-id') {
        if (!codeInUse) {
          // съвсем нова стая и кодът случайно е зает от друга игра -> нов код
          try { p.destroy(); } catch (e) { /* ignore */ }
          code = makeCode();
          save();
          startRelay();
          if (phase === 'lobby') renderLobby();
          setTimeout(createPeer, 200);
          return;
        }
        // Сървърът още помни старата връзка на тази стая – изчакваме и пробваме пак със същия код
        setNet('restoring');
        retryPeer(p);
      } else if (NET_ERRORS.includes(err.type) || err.type === 'browser-incompatible') {
        setNet('bad');
        retryPeer(p);
      }
    });
  }

  function onConnection(conn) {
    conn.on('data', (msg) => handle(conn, msg));
    const gone = () => {
      const p = players.get(conn._pid);
      if (p && p.conn === conn) {
        p.conn = null;
        p.online = false;
        renderPlayers();
      }
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  function send(p, msg) {
    if (p && p.conn && p.conn.open) {
      try { p.conn.send(msg); } catch (e) { console.warn(e); }
    }
  }

  function broadcast(msg) {
    for (const p of players.values()) send(p, msg);
  }

  function handle(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'hello') {
      const id = String(msg.id || '').slice(0, 40);
      const name = cleanName(msg.name);
      if (!id || !name) return;
      let p = players.get(id);
      if (!p) {
        p = { id, name, image: null, ready: false };
        players.set(id, p);
      }
      if (p.conn && p.conn !== conn && p.conn.open) {
        try { p.conn.close(); } catch (e) { /* ignore */ }
      }
      conn._pid = id;
      p.conn = conn;
      p.online = true;
      p.name = name;
      p.v = Number(msg.v) || 0;
      p.lastSeen = Date.now();
      if (typeof msg.image === 'string' && msg.image.startsWith('data:image/')) {
        p.image = msg.image;
        p.ready = true;
      } else if (phase === 'lobby') {
        p.ready = false;
      }
      save();
      if (msg.v && VERSION && msg.v > VERSION) showUpdateBanner();
      const racing = phase === 'race' || phase === 'check';
      send(p, { t: 'welcome', v: VERSION, ready: p.ready, phase: phase === 'lobby' ? 'lobby' : 'race', go: phase === 'race' && raceGo && race?.state === 'race', dots: racing && raceDots, control: racing ? raceControl : null, mix: racing ? raceMix : null,
        level: phase === 'check' ? check.level : tour.level, check: phase === 'check',
        seed: ctlSeed, elapsed: ctlStart ? performance.now() - ctlStart : null, last: ctlState.get(id)?.i || 0 });
      renderPlayers();
      if ((phase === 'results' || phase === 'final') && lastMsgs.has(id)) send(p, lastMsgs.get(id));
      return;
    }
    const p = players.get(conn._pid);
    if (!p) return;
    p.lastSeen = Date.now();
    if (msg.t === 'pong') {
      p.pong = true;
    } else if (msg.t === 'rok') {
      // детето е на екрана за състезанието и е уцелило пробната точка / буква / отговор
      p.v = Number(msg.v) || p.v;
      if (phase === 'check' && check && msg.level === check.level) {
        check.ok.add(p.id);
        renderPlayers();
      }
    } else if (msg.t === 'gok') {
      goPending.delete(p.id);
    } else if (msg.t === 'drawing' && typeof msg.image === 'string' && msg.image.startsWith('data:image/')) {
      p.image = msg.image;
      p.ready = true;
      save();
      renderPlayers();
      send(p, { t: 'saved' });
    } else if (msg.t === 'unready') {
      if (phase === 'lobby') {
        p.ready = false;
        save();
        renderPlayers();
      }
    } else if (msg.t === 'chit') {
      if (phase === 'race') controlHit(p.id, msg.i, msg.q, msg.k);
    } else if (msg.t === 'boost') {
      // детето уцели червената точка
      if (race && phase === 'race' && race.boost(p.id)) send(p, { t: 'boosted' });
    } else if (msg.t === 'name') {
      const name = cleanName(msg.name);
      if (name) { p.name = name; save(); renderPlayers(); }
    }
  }

  function setNet(s) {
    netState = s;
    if (ui.net) {
      const map = {
        ok: ['🟢 Стаята е отворена', 'ok'],
        connecting: ['🟡 Свързване…', 'warn'],
        restoring: ['🟡 Възстановяване на стаята…', 'warn'],
        bad: ['🔴 Няма интернет връзка. Опитвам пак…', 'bad'],
      };
      let [t, c] = map[s] || map.connecting;
      // ако директната връзка не работи, но резервната работи, стаята пак е отворена
      if (s !== 'ok' && relayOk) [t, c] = ['🟢 Стаята е отворена (резервна връзка)', 'ok'];
      ui.net.title = `Директна връзка: ${s === 'ok' ? 'да' : 'не'} · Резервна връзка: ${relayOk ? 'да' : 'не'}`;
      setText(ui.net, t);
      ui.net.className = 'net ' + c;
    }
  }

  // Дете е с по-нова версия на играта -> учителската страница е стара (кеширана)
  let updateBanner = null;
  function showUpdateBanner() {
    if (updateBanner) return;
    updateBanner = el('div', { class: 'update-banner' },
      el('span', {}, '⚠️ Има по-нова версия на играта. Презаредете тази страница – стаята, играчите и точките се пазят.'),
      el('button', { class: 'btn small', onclick: () => {
        if (phase === 'race' && !confirm('Състезанието тече. Да презаредя ли сега?')) return;
        location.reload();
      } }, '↻ Презареди'));
    document.body.append(updateBanner);
  }

  // ---------- Лоби ----------
  function renderLobby() {
    phase = 'lobby';
    document.body.classList.remove('racing');
    const url = joinUrl(code);
    let qrSvg = '';
    try {
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      qrSvg = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    } catch (e) { console.warn(e); }

    ui.net = el('div', { class: 'net' });
    ui.grid = el('div', { class: 'player-grid' });
    ui.count = el('div', { class: 'ready-count' });
    ui.start = el('button', { class: 'btn big primary', onclick: startRace },
      tour.rounds.length ? `▶ Старт на ниво ${tour.level}` : '▶ Старт на състезанието');

    const header = el('header', { class: 'host-header' },
      el('h1', {}, '🦆 Патешко състезание'),
      el('div', { class: 'host-tools' },
        ui.net,
        el('button', { class: 'btn small', onclick: toggleFullscreen }, '🖥️ Цял екран'),
      ),
    );

    const join = el('section', { class: 'join-box' },
      el('div', { class: 'join-text' },
        el('div', { class: 'join-label' }, 'Отворете на лаптопа, телефона или таблета:'),
        el('div', { class: 'join-url' }, displayUrl()),
        el('div', { class: 'join-label' }, 'и въведете кода:'),
        el('div', { class: 'join-code' }, code),
      ),
      el('div', { class: 'qr-wrap' },
        el('div', { class: 'qr', html: qrSvg }),
        el('div', { class: 'join-label center' }, 'или сканирайте 📷'),
      ),
    );

    const footer = el('footer', { class: 'host-footer' },
      el('div', { class: 'start-row' }, ui.count, ui.start),
      el('div', { class: 'small-row' },
        el('button', { class: 'btn small', onclick: copyLink }, '📋 Копирай линк с кода'),
        el('button', { class: 'btn small', onclick: addBot }, '➕ Тестово пате'),
        tour.rounds.length ? el('button', { class: 'btn small', onclick: showFinal }, '🏆 Край и награждаване') : null,
        tour.rounds.length ? el('button', { class: 'btn small', onclick: resetTour }, '🔄 Нулирай точките') : null,
        el('button', { class: 'btn small', onclick: newRoom }, '🆕 Нова стая'),
      ),
    );

    const tourInfo = tour.rounds.length
      ? el('div', { class: 'tour-info' },
        `🏁 Изиграни нива: ${tour.rounds.length} · следва ниво ${tour.level} – „${levelInfo(tour.level).title}“. `,
        el('span', { class: 'muted' }, 'Новите играчи започват с 0 точки.'))
      : null;
    show(el('div', { class: 'host' }, header, join, tourInfo,
      el('h2', {}, 'Играчи'), ui.grid, footer));
    setNet(netState);
    renderPlayers();
  }

  function renderPlayers() {
    if (phase === 'check') { renderCheckList(); return; }
    if (phase !== 'lobby' || !ui.grid) return;
    const list = [...players.values()];
    ui.grid.replaceChildren(...(list.length ? list.map(playerCard) : [
      el('p', { class: 'muted empty' }, 'Още никой не е влязъл. Децата влизат с линка или кода отгоре. 🦆'),
    ]));
    const ready = list.filter((p) => p.ready && p.image).length;
    ui.count.textContent = `Готови: ${ready} от ${list.length}`;
    ui.start.disabled = ready === 0;
  }

  function playerCard(p) {
    const status = p.ready && p.image ? '✅ Готов' : p.online ? '🎨 Рисува…' : '⚪ Офлайн';
    return el('div', { class: 'player-card' + (p.ready ? ' ready' : '') },
      p.image && p.ready
        ? el('img', { src: p.image, alt: p.name })
        : el('div', { class: 'placeholder' }, '🎨'),
      el('div', { class: 'pname' }, p.name),
      el('div', { class: 'pstatus' }, p.bot ? '🤖 Тестово' : status),
      el('button', {
        class: 'kick', title: 'Премахни', onclick: () => {
          if (!confirm(`Да премахна ли ${p.name}?`)) return;
          send(p, { t: 'kicked' });
          const c = p.conn;
          setTimeout(() => { try { c && c.close(); } catch (e) { /* ignore */ } }, 400);
          players.delete(p.id);
          delete tour.scores[p.id];
          save();
          renderPlayers();
        },
      }, '×'),
    );
  }

  function copyLink() {
    const url = joinUrl(code);
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Линкът е копиран ✔'), () => toast(url));
    else toast(url);
  }

  function addBot() {
    const used = new Set([...players.values()].map((p) => p.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || ('Пате ' + (players.size + 1));
    const id = 'bot-' + uid();
    players.set(id, { id, name, image: randomDuckImage(), ready: true, bot: true });
    save();
    renderPlayers();
  }

  function newRoom() {
    if (!confirm('Да започна ли нова стая? Всички играчи ще трябва да влязат отново.')) return;
    broadcast({ t: 'kicked' });
    players.clear();
    tour = freshTour();
    lastMsgs.clear();
    try { localStorage.removeItem(HOST_KEY); } catch (e) { /* ignore */ }
    code = makeCode();
    restoredCode = false;
    codeInUse = false;
    idRetries = 0;
    const old = peer;
    peer = null;
    if (old) old.destroy();
    save();
    renderLobby();
    createPeer();
    startRelay();
  }

  function resetTour() {
    if (!confirm('Да нулирам ли точките и да започнем отново от ниво 1?')) return;
    tour = freshTour();
    lastMsgs.clear();
    save();
    broadcast({ t: 'lobby' });
    renderLobby();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  // ---------- Състезание ----------
  // ---------- Проверка преди старта ----------
  // Всички деца получават екрана за състезанието. В нивата с контрол всяко дете
  // уцелва пробна точка / буква / отговор – така учителят вижда кой наистина може да играе.
  let check = null; // { level, ok: Set, timer, autoAt, kicked: Set }
  const racersNow = () => [...players.values()].filter((p) => p.ready && p.image);
  const isOnline = (p) => p.bot || (p.online && p.conn && p.conn.open);

  function startRace() {
    if (!racersNow().length) return;
    unlockAudio();
    const level = tour.level;
    const info = levelInfo(level);
    lastMsgs.clear();
    stopControl();
    raceControl = info.control; // 'dots' / 'letters' / 'binary' / 'words' / 'mix' / null
    raceMix = info.mix || null;
    raceDots = !raceControl && info.tier >= DOTS_LEVEL;
    phase = 'check';
    document.body.classList.remove('racing');
    check = { level, ok: new Set(), started: Date.now(), kicked: new Map(), autoAt: 0, tap: !!(raceControl || raceDots) };
    broadcast({ t: 'race', level, dots: raceDots, control: raceControl, mix: raceMix, check: true });
    ui.checkList = el('div', { class: 'check-grid' });
    ui.checkCount = el('div', { class: 'check-count' });
    ui.checkGo = el('button', { class: 'btn big primary', onclick: () => beginRace() }, '▶ Старт');
    const what = { dots: 'да уцели пробната червена точка', letters: 'да натисне пробната буква', binary: 'да избере верния отговор на пробното число',
      words: 'да избере верния отговор на пробната дума', mix: 'да реши пробната задача' }[raceControl]
      || (raceDots ? 'да уцели пробната червена точка' : null);
    show(el('div', { class: 'host check-screen' },
      el('h1', {}, `🔍 Проверка преди ниво ${level}: „${info.title}“`),
      el('p', { class: 'lead' }, what
        ? `Всяко дете трябва ${what} на своя екран. Така знаем, че е свързано и може да управлява.`
        : 'Проверяваме дали всички са свързани…'),
      ui.checkList,
      el('div', { class: 'start-row' }, ui.checkCount, ui.checkGo),
      el('div', { class: 'small-row' },
        el('button', { class: 'btn small', onclick: () => resendCheck(true) }, '📨 Изпрати пак на чакащите'),
        el('button', { class: 'btn small', onclick: () => { endCheck(); broadcast({ t: 'lobby' }); renderLobby(); } }, '↩ Назад'),
      ),
      el('p', { class: 'muted small' }, 'Дете с ⏳ дълго време: нека презареди страницата (F5). Ако не помогне – да затвори раздела и да отвори линка отново.'),
    ));
    renderCheckList();
    check.timer = setInterval(() => { resendCheck(false); renderCheckList(); }, 2500);
  }

  function endCheck() {
    if (check) clearInterval(check.timer);
    check = null;
  }

  // статус на едно дете по време на проверката
  function checkStatus(p) {
    if (p.bot) return ['ok', '🤖 Тестово'];
    if (!isOnline(p)) return ['off', '🔌 Няма връзка'];
    if (p.v && VERSION && p.v < VERSION && !check.ok.has(p.id)) {
      return Date.now() - (check.kicked.get(p.id) || Date.now()) > 5000
        ? ['old', '⚠️ Стара версия – нека натисне Ctrl+Shift+R']
        : ['old', '🔄 Стара версия – презарежда се…'];
    }
    if (check.ok.has(p.id)) return ['ok', '✅ Готов'];
    return ['wait', check.tap ? '⏳ Чакаме да натисне' : '⏳ Чакаме…'];
  }

  function renderCheckList() {
    if (phase !== 'check' || !check || !ui.checkList) return;
    const list = racersNow();
    let ok = 0;
    ui.checkList.replaceChildren(...list.map((p) => {
      const [st, text] = checkStatus(p);
      if (st === 'ok') ok++;
      return el('div', { class: 'check-card ' + st },
        el('img', { src: p.image, alt: '' }),
        el('div', { class: 'pname' }, p.name),
        el('div', { class: 'pstatus' }, text));
    }));
    const missing = list.length - ok;
    setText(ui.checkCount, `Готови: ${ok} от ${list.length}`);
    if (!missing) {
      setText(ui.checkGo, '▶ Всички са готови! Започваме…');
      // всички са готови -> тръгваме сами след малко
      if (!check.autoAt) check.autoAt = setTimeout(() => { if (phase === 'check') beginRace(); }, 1500);
    } else {
      if (check.autoAt) { clearTimeout(check.autoAt); check.autoAt = 0; }
      setText(ui.checkGo, `▶ Старт без чакащите (${missing})`);
      // в нивата без управление не чакаме дълго – изненадите не зависят от децата
      if (!check.tap && Date.now() - check.started > 6000) beginRace();
    }
  }

  // На децата, които още не са потвърдили: пак пращаме екрана; ако са със стара
  // версия – ги караме да се презаредят.
  function resendCheck(manual) {
    if (phase !== 'check' || !check) return;
    for (const p of racersNow()) {
      if (p.bot || check.ok.has(p.id) || !isOnline(p)) continue;
      if (p.v && VERSION && p.v < VERSION) {
        if (check.kicked.has(p.id) && !manual) continue;
        check.kicked.set(p.id, Date.now());
        send(p, { t: 'reload', v: VERSION });
        // по-старите версии не знаят „reload“: връщаме ги в чакалнята и затваряме връзката –
        // при новото свързване сами се презареждат
        send(p, { t: 'lobby' });
        const c = p.conn;
        setTimeout(() => { try { c && c.close(); } catch (e) { /* ignore */ } }, 500);
        continue;
      }
      send(p, { t: 'race', level: check.level, dots: raceDots, control: raceControl, mix: raceMix, check: true });
    }
  }

  function beginRace() {
    if (phase !== 'check' || !check) return;
    const level = check.level;
    if (check.autoAt) clearTimeout(check.autoAt);
    endCheck();
    const racers = racersNow();
    if (!racers.length) { renderLobby(); return; }
    phase = 'race';
    document.body.classList.add('racing');
    // край на проверката: децата махат пробата и гледат големия екран
    broadcast({ t: 'race', level, dots: raceDots, control: raceControl, mix: raceMix, check: false });
    const canvas = el('canvas', { class: 'race-canvas' });
    const stopBtn = el('button', { class: 'btn small race-stop', onclick: () => {
      if (!confirm('Да спра ли състезанието?')) return;
      stopControl();
      race && race.destroy();
      race = null;
      broadcast({ t: 'lobby' });
      renderLobby();
    } }, '× Спри');
    show(el('div', { class: 'race-wrap' }, canvas, stopBtn));
    if (race) race.destroy();
    raceGo = false;
    race = new Race(canvas, racers.map((p) => ({ id: p.id, name: p.name, image: p.image })), {
      onDuckEvent: (id, text) => send(players.get(id), { t: 'event', text }),
      onStart: () => {
        raceGo = true;
        if (raceControl) {
          ctlSeed = Math.floor(Math.random() * 2 ** 31);
          runControl(raceMix || [raceControl], racers);
        }
        broadcast(goMsg()); // децата вече могат да цъкат
        // докато детето не потвърди „go“, му го пращаме пак (ако съобщението се е изгубило)
        if (raceControl || raceDots) {
          goPending = new Set(racers.filter((p) => !p.bot).map((p) => p.id));
          clearInterval(goTimer);
          let tries = 0;
          goTimer = setInterval(() => {
            if (!race || phase !== 'race' || !goPending.size || ++tries > 20) { clearInterval(goTimer); return; }
            for (const id of goPending) send(players.get(id), goMsg(id));
          }, 1500);
        }
      },
      onDuckFinish: (id, place) => send(players.get(id), { t: 'finished', place }),
      onFinish: (ranking) => { stopControl(); showResults(ranking, level); },
    }, { level, luck: raceControl ? null : luckPlan(racers) });
  }

  // ---------- Контролни нива ----------
  // Учителят праща на всички едно и също „семе“: всяко дете получава същата поредица
  // от точки / букви / числа, но я минава със своето темпо. Учителят само брои верните.
  let ctlStart = 0; // кога тръгна (performance.now)
  let ctlSeed = 0;
  let ctlState = new Map(); // id -> { i: последен приет номер, at }
  let botTimers = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const CONTROL_HINT = {
    dots: '🔴 Цъкайте червената точка – всеки удар ускорява патето!',
    letters: '⌨️ Натискайте буквите от екрана си!',
    binary: '🔢 Колко е двоичното число? Избирайте верния отговор!',
    words: '💻 Какво значи думата? Коя буква липсва?',
    mix: '🎯 Решавайте задачите на екрана си – всяка вярна ускорява патето!',
  };

  let goPending = new Set();
  let goTimer = null;
  function goMsg(id) {
    return { t: 'go', seed: ctlSeed, control: raceControl, mix: raceMix, dots: raceDots, level: tour.level,
      elapsed: ctlStart ? performance.now() - ctlStart : 0, last: (id && ctlState.get(id)?.i) || 0 };
  }

  function stopControl() {
    clearInterval(goTimer);
    goPending = new Set();
    botTimers.forEach(clearTimeout);
    botTimers = [];
    ctlStart = 0;
    raceControl = null;
    raceMix = null;
  }

  function runControl(mode, racers) {
    ctlStart = performance.now();
    ctlState = new Map();
    race.hint = CONTROL_HINT[mode.length > 1 ? 'mix' : mode[0]];
    // тестовите патета също „отговарят“ – с различна бързина и понякога грешат
    for (const p of racers.filter((x) => x.bot)) {
      let i = 0;
      const skill = rnd(0.35, 0.9);
      const step = () => {
        if (!race || !ctlStart) return;
        const type = mode[Math.floor(Math.random() * mode.length)];
        const life = itemLife(type, difficulty(performance.now() - ctlStart));
        const rt = life * rnd(0.25, 0.95) * (1.3 - skill * 0.6);
        const ok = rt < life && Math.random() < lerp(0.55, 0.92, skill);
        botTimers.push(setTimeout(() => {
          i++;
          if (ok) controlHit(p.id, i, 1 - rt / life, type);
          step();
        }, Math.min(rt, life) + (ok ? 0 : 400)));
      };
      step();
    }
  }

  // дете уцели (i = номер в поредицата, q = колко бързо: 1 веднага … 0 в последния момент)
  function controlHit(id, i, q, k) {
    if (!race || !raceControl || !ctlStart) return;
    i = Number(i) || 0;
    const st = ctlState.get(id) || { i: 0, at: 0 };
    const now = performance.now();
    if (i <= st.i || now - st.at < 80) return; // всеки елемент – по веднъж, без „картечница“
    st.i = i;
    st.at = now;
    ctlState.set(id, st);
    race.controlHit(id, Math.min(1, Math.max(0, Number(q) || 0)), typeof k === 'string' ? k : null);
  }

  // Тайно „редуване“: за всяко ниво избира кой е наред за победа – някой с по-малко
  // победи и точки (не миналият победител), и още няколко за стълбичката.
  // Само наклонява шансовете; в състезанието нищо не личи.
  function luckPlan(racers) {
    if (!tour.rounds.length || racers.length < 2) return null; // първото ниво е честно
    const lastWinner = tour.rounds[tour.rounds.length - 1]?.winnerId;
    const info = racers.map((p) => {
      const sc = tour.scores[p.id] || {};
      return { id: p.id, wins: sc.wins || 0, podiums: sc.podiums || 0, points: sc.points || 0, r: Math.random() };
    });
    const pool = info.filter((x) => x.id !== lastWinner);
    pool.sort((a, b) => a.wins - b.wins || a.points - b.points || a.r - b.r);
    // от най-нуждаещите се – малко лотария между първите трима
    const top = pool.filter((x) => x.wins === pool[0].wins).slice(0, 3);
    const weights = [5, 3, 2].slice(0, top.length);
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let fav = top[0];
    for (let i = 0; i < top.length; i++) { if ((r -= weights[i]) <= 0) { fav = top[i]; break; } }
    const helped = info.filter((x) => x.id !== fav.id && x.id !== lastWinner)
      .sort((a, b) => a.podiums - b.podiums || a.points - b.points || a.r - b.r)
      .slice(0, Math.min(3, Math.max(1, Math.floor(racers.length / 4))))
      .map((x) => x.id);
    return { fav: fav.id, helped };
  }

  // ---------- Точки и класиране ----------
  function standings() {
    const list = Object.entries(tour.scores).map(([id, sc]) => ({
      id, ...sc, image: players.get(id)?.image || sc.image || null,
      name: players.get(id)?.name || sc.name,
    }));
    list.sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums
      || (a.best || 99) - (b.best || 99) || a.name.localeCompare(b.name, 'bg'));
    // еднакви точки и победи = еднакво място
    let rank = 0;
    list.forEach((r, i) => {
      const prev = list[i - 1];
      if (!prev || prev.points !== r.points || prev.wins !== r.wins || prev.podiums !== r.podiums) rank = i + 1;
      r.rank = rank;
    });
    return list;
  }

  function recordRound(ranking, level) {
    const n = ranking.length;
    const gained = {};
    for (const r of ranking) {
      const sc = tour.scores[r.id] || (tour.scores[r.id] = { name: r.name, points: 0, wins: 0, podiums: 0, best: 0, places: {} });
      const pts = pointsFor(r.place, level);
      sc.name = r.name;
      sc.points += pts;
      if (r.place === 1) sc.wins++;
      if (r.place <= 3) sc.podiums++;
      sc.best = sc.best ? Math.min(sc.best, r.place) : r.place;
      sc.places[level] = r.place;
      gained[r.id] = pts;
    }
    tour.rounds.push({ level, n, winner: ranking[0]?.name, winnerId: ranking[0]?.id });
    tour.level = level + 1;
    save();
    return gained;
  }

  function standingsTable(list, gained, limit = Infinity) {
    const rows = list.slice(0, limit);
    return el('table', { class: 'standings' },
      el('thead', {}, el('tr', {},
        el('th', {}, '#'), el('th', {}, ''), el('th', { class: 'l' }, 'Име'),
        el('th', {}, 'Точки'), el('th', {}, 'Победи'),
      )),
      el('tbody', {}, rows.map((r) => el('tr', { class: r.rank <= 3 ? `top top-${r.rank}` : '' },
        el('td', {}, r.rank <= 3 ? medal(r.rank) : String(r.rank)),
        el('td', {}, r.image ? el('img', { src: r.image, alt: '' }) : ''),
        el('td', { class: 'l name' }, r.name),
        el('td', { class: 'pts' }, String(r.points),
          gained && gained[r.id] ? el('span', { class: 'gain' }, ` +${gained[r.id]}`) : ''),
        el('td', {}, r.wins ? '🏆'.repeat(Math.min(r.wins, 3)) + (r.wins > 3 ? `×${r.wins}` : '') : '–'),
      ))),
    );
  }

  function showResults(ranking, level) {
    const ctlMode = levelInfo(level).control;
    phase = 'results';
    const total = ranking.length;
    const gained = recordRound(ranking, level);
    const list = standings();
    const nextInfo = levelInfo(tour.level);
    for (const r of ranking) {
      const st = list.find((x) => x.id === r.id);
      const msg = {
        t: 'result', place: r.place, total, level, gained: gained[r.id], taps: ctlMode ? r.taps : undefined,
        points: st?.points || 0, rank: st?.rank || 0, players: list.length,
      };
      lastMsgs.set(r.id, msg);
      send(players.get(r.id), msg);
    }
    if (race) { race.destroy(); race = null; }
    document.body.classList.remove('racing');

    const podiumOrder = [ranking[1], ranking[0], ranking[2]].filter(Boolean);
    const podium = el('div', { class: 'podium' }, podiumOrder.map((r) =>
      el('div', { class: `step place-${r.place}` },
        el('div', { class: 'medal' }, medal(r.place)),
        el('img', { src: r.image, alt: r.name }),
        el('div', { class: 'pname' }, r.name),
        el('div', { class: 'block' }, `+${gained[r.id]}`),
        ctlMode ? el('div', { class: 'ptaps' }, `🎯 ${r.taps}`) : null,
      )));
    // контролно ниво: колко пъти е уцелило всяко дете
    const TAPS_LABEL = { dots: 'уцелени точки', letters: 'верни букви', binary: 'верни отговора', words: 'верни отговора', mix: 'решени задачи' };
    const tapsBox = ctlMode ? el('div', { class: 'taps-box' },
      el('h3', {}, `🎯 Колко пъти уцелиха (${TAPS_LABEL[ctlMode]})`),
      el('ol', { class: 'taps-list' + (ranking.length > 8 ? ' many' : '') }, ranking.map((r, i) => el('li', {},
        el('span', { class: 'tnum' }, `${i + 1}.`), el('span', { class: 'tname' }, r.name), el('b', {}, String(r.taps)))))) : null;
    const confetti = el('canvas', { class: 'confetti' });

    show(el('div', { class: 'results' }, confetti,
      el('h1', {}, `🏁 Ниво ${level}: победител ${ranking[0]?.name || ''}!`),
      el('div', { class: 'results-grid' },
        el('div', { class: 'results-left' }, podium,
          tapsBox,
          !ctlMode && ranking.length > 3 ? el('ol', { class: 'rest', start: 4 }, ranking.slice(3).map((r) =>
            el('li', {}, el('img', { src: r.image, alt: '' }), r.name))) : null),
        el('div', { class: 'results-right' },
          el('h2', {}, `📊 Класиране след ${tour.rounds.length} ${tour.rounds.length === 1 ? 'ниво' : 'нива'}`),
          standingsTable(list, gained, 8),
          list.length > 8 ? el('p', { class: 'more' }, `… и още ${list.length - 8}`) : null),
      ),
      // бутоните са винаги видими долу, дори при много деца
      el('div', { class: 'results-foot' },
        el('div', { class: 'result-buttons' },
          el('button', { class: 'btn big primary', onclick: startRace },
            `▶ Ниво ${tour.level}: „${nextInfo.title}“`, el('small', {}, 'по-трудно и по-дълго')),
          el('button', { class: 'btn big', onclick: showFinal }, '🏆 Край и награждаване'),
          el('button', { class: 'btn small', onclick: () => { broadcast({ t: 'lobby' }); renderLobby(); } },
            '↩ Към лобито'),
        ),
      ),
    ));
    runConfetti(confetti);
  }

  // ---------- Голямо награждаване ----------
  function showFinal() {
    const list = standings();
    if (!list.length) return;
    phase = 'final';
    const levels = tour.rounds.length;
    for (const r of list) {
      const msg = { t: 'final', rank: r.rank, players: list.length, points: r.points, wins: r.wins, levels };
      lastMsgs.set(r.id, msg);
      send(players.get(r.id), msg);
    }
    document.body.classList.remove('racing');

    const top = list.slice(0, 3);
    const order = [top[1], top[0], top[2]].filter(Boolean);
    const podium = el('div', { class: 'podium final-podium' }, order.map((r) => {
      const pos = top.indexOf(r) + 1; // позиция на пиедестала
      return el('div', { class: `step place-${pos} reveal reveal-${pos}` },
        el('div', { class: 'medal' }, medal(r.rank)),
        r.image ? el('img', { src: r.image, alt: r.name }) : el('div', { class: 'big-emoji' }, '🦆'),
        el('div', { class: 'pname' }, r.name),
        el('div', { class: 'pinfo' }, `${r.points} т.`, r.wins ? ` · 🏆×${r.wins}` : ''),
        el('div', { class: 'block' }, String(r.rank)),
      );
    }));
    const confetti = el('canvas', { class: 'confetti' });

    // таблица с местата по нива
    const lvls = tour.rounds.map((r) => r.level);
    const full = el('table', { class: 'standings full' },
      el('thead', {}, el('tr', {},
        el('th', {}, '#'), el('th', {}, ''), el('th', { class: 'l' }, 'Име'),
        lvls.map((l) => el('th', {}, `Н${l}`)),
        el('th', {}, 'Победи'), el('th', {}, 'Точки'),
      )),
      el('tbody', {}, list.map((r) => el('tr', { class: r.rank <= 3 ? `top top-${r.rank}` : '' },
        el('td', {}, r.rank <= 3 ? medal(r.rank) : String(r.rank)),
        el('td', {}, r.image ? el('img', { src: r.image, alt: '' }) : ''),
        el('td', { class: 'l name' }, r.name),
        lvls.map((l) => el('td', { class: 'lvl' }, r.places[l] ? (r.places[l] <= 3 ? medal(r.places[l]) : String(r.places[l])) : '–')),
        el('td', {}, String(r.wins)),
        el('td', { class: 'pts' }, String(r.points)),
      ))),
    );

    show(el('div', { class: 'results final' }, confetti,
      el('h1', {}, '🏆 Голямо награждаване! 🏆'),
      el('p', { class: 'lead' }, `След ${levels} ${levels === 1 ? 'ниво' : 'нива'} — шампионите са:`),
      podium,
      el('div', { class: 'reveal reveal-4' },
        el('h2', {}, '📊 Крайно класиране'),
        full,
        el('p', { class: 'muted' }, 'Точки за място: 1-во 10, 2-ро 8, 3-то 6, 4-то 5, 5-то 4, 6-то 3, останалите 2 — умножени по номера на нивото.'),
        el('div', { class: 'result-buttons' },
          el('button', { class: 'btn big primary', onclick: () => {
            if (!confirm('Нов турнир от ниво 1? Точките ще се нулират.')) return;
            tour = freshTour();
            lastMsgs.clear();
            save();
            broadcast({ t: 'lobby' });
            renderLobby();
          } }, '🆕 Нов турнир (от ниво 1)'),
          el('button', { class: 'btn big', onclick: startRace }, `▶ Продължи с ниво ${tour.level}`),
        ),
      ),
    ));
    sfx.drumroll();
    setTimeout(() => { if (confetti.isConnected) runConfetti(confetti); }, 3600);
  }

  window.addEventListener('beforeunload', (e) => {
    if (phase === 'race') { e.preventDefault(); e.returnValue = ''; }
  });

  // Само един раздел може да е домакин: два раздела с една и съща стая си пречат
  // (и двата отговарят на децата, а единият може да не успее да отвори стаята).
  let stopped = false;
  const tabId = uid();
  let chan = null;
  try { chan = new BroadcastChannel('duckgame-host'); } catch (e) { chan = null; }
  function stopHere() {
    stopped = true;
    clearTimeout(retryTimer);
    if (race) { race.destroy(); race = null; }
    if (peer) { const p = peer; peer = null; try { p.destroy(); } catch (e) { /* ignore */ } }
    if (relayHub) { relayHub.destroy(); relayHub = null; }
    document.body.classList.remove('racing');
    show(el('div', { class: 'screen center narrow' },
      el('h1', {}, '🦆 Играта е отворена в друг раздел'),
      el('p', {}, 'Тази игра вече работи в друг раздел или прозорец на този компютър. Използвайте него.'),
      el('button', { class: 'btn big', onclick: () => location.reload() }, '↻ Отвори играта тук'),
    ));
  }
  // Пулс: на всеки 3 секунди „ping“ до всички деца. Ако дете не отговаря 15 секунди,
  // връзката му е „умряла“ без да се затвори – затваряме я, за да се свърже наново.
  setInterval(() => {
    if (stopped) return;
    broadcast({ t: 'ping' });
    const now = Date.now();
    let changed = false;
    for (const p of players.values()) {
      if (!p.conn || !p.pong || now - (p.lastSeen || 0) < 15000) continue;
      const c = p.conn;
      p.conn = null;
      p.online = false;
      changed = true;
      try { c.close(); } catch (e) { /* ignore */ }
    }
    if (changed) renderPlayers();
  }, 3000);

  function begin() {
    renderLobby();
    createPeer();
    startRelay();
  }
  if (chan) {
    chan.onmessage = (e) => {
      const m = e.data || {};
      if (m.from === tabId) return;
      if (m.t === 'takeover' && !stopped) stopHere();
    };
    // новият раздел поема играта: старият спира (точките и играчите са в паметта)
    chan.postMessage({ t: 'takeover', from: tabId });
  }
  begin();
}

function runConfetti(canvas) {
  const ctx = canvas.getContext('2d');
  const colors = ['#ffd54f', '#ff7043', '#4fc3f7', '#81c784', '#f06292', '#ba68c8'];
  let w, h;
  const resize = () => {
    w = canvas.width = canvas.clientWidth || window.innerWidth;
    h = canvas.height = canvas.clientHeight || window.innerHeight;
  };
  resize();
  const parts = Array.from({ length: 160 }, () => ({
    x: Math.random() * w, y: -Math.random() * h, vy: 60 + Math.random() * 120, vx: -30 + Math.random() * 60,
    r: 4 + Math.random() * 6, a: Math.random() * 6, va: -4 + Math.random() * 8, c: colors[Math.floor(Math.random() * colors.length)],
  }));
  let last = performance.now();
  const start = last;
  const frame = (now) => {
    if (!canvas.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (canvas.clientWidth !== w) resize();
    ctx.clearRect(0, 0, w, h);
    for (const p of parts) {
      p.y += p.vy * dt; p.x += p.vx * dt; p.a += p.va * dt;
      if (p.y > h + 20 && now - start < 7000) { p.y = -10; p.x = Math.random() * w; }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.a);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  sfx.fanfare();
}
