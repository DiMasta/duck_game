// Учителският екран: създава стаята, показва кой е влязъл,
// пуска състезанието и показва резултатите.

import { el, show, toast, medal, cleanName } from './ui.js';
import { PREFIX, peerOptions, makeCode, joinUrl, NET_ERRORS, uid } from './net.js';
import { Race } from './race.js';
import { unlockAudio, sfx } from './sound.js';
import { randomDuckImage } from './paint.js';

const HOST_KEY = 'duckgame-host';
const BOT_NAMES = ['Жълтурко', 'Пачи', 'Квак', 'Перушинка', 'Бързолет', 'Плавчо', 'Капитан Пате', 'Мими', 'Звездичка', 'Гъгъш'];

export function startHost() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(HOST_KEY) || 'null'); } catch (e) { saved = null; }
  let code = saved?.code || makeCode();
  let restoredCode = !!saved?.code;
  const players = new Map(); // id -> { id, name, image, ready, bot, conn, online }
  for (const p of saved?.players || []) players.set(p.id, { ...p, conn: null, online: false });

  let phase = 'lobby';
  let peer = null;
  let idRetries = 0;
  let netState = 'connecting';
  let race = null;
  let lastRanking = null;
  let ui = {};

  function save() {
    const data = {
      code,
      players: [...players.values()].map(({ id, name, image, ready, bot }) => ({ id, name, image, ready, bot })),
    };
    try { localStorage.setItem(HOST_KEY, JSON.stringify(data)); } catch (e) {
      // ако паметта е пълна, пазим поне имената
      try { localStorage.setItem(HOST_KEY, JSON.stringify({ code, players: [] })); } catch (e2) { /* ignore */ }
    }
  }

  // ---------- Мрежа ----------
  function createPeer() {
    const p = new Peer(PREFIX + code, peerOptions());
    peer = p;
    setNet('connecting');
    p.on('open', () => {
      if (p !== peer) return;
      idRetries = 0;
      setNet('ok');
      save();
    });
    p.on('connection', onConnection);
    p.on('disconnected', () => {
      if (p !== peer || p.destroyed) return;
      setNet('connecting');
      setTimeout(() => { if (p === peer && !p.destroyed && p.disconnected) p.reconnect(); }, 1500);
    });
    p.on('error', (err) => {
      if (p !== peer) return;
      console.warn('peer error', err.type, err);
      if (err.type === 'unavailable-id') {
        // Кодът е зает (напр. след презареждане старата връзка още не е изтекла)
        p.destroy();
        idRetries++;
        if (!restoredCode || idRetries > 20) {
          code = makeCode();
          restoredCode = false;
          idRetries = 0;
          for (const pl of players.values()) { pl.online = false; pl.conn = null; }
          save();
          if (phase === 'lobby') renderLobby();
        }
        setNet('restoring');
        setTimeout(createPeer, restoredCode ? 3000 : 200);
      } else if (NET_ERRORS.includes(err.type) || err.type === 'browser-incompatible') {
        setNet('bad');
        p.destroy();
        setTimeout(createPeer, 3000);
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
      if (typeof msg.image === 'string' && msg.image.startsWith('data:image/')) {
        p.image = msg.image;
        p.ready = true;
      } else if (phase === 'lobby') {
        p.ready = false;
      }
      save();
      renderPlayers();
      send(p, { t: 'welcome', ready: p.ready, phase: phase === 'lobby' ? 'lobby' : 'race' });
      if (phase === 'results' && lastRanking) {
        const r = lastRanking.find((x) => x.id === id);
        if (r) send(p, { t: 'result', place: r.place, total: lastRanking.length });
      }
      return;
    }
    const p = players.get(conn._pid);
    if (!p) return;
    if (msg.t === 'drawing' && typeof msg.image === 'string' && msg.image.startsWith('data:image/')) {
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
      const [t, c] = map[s] || map.connecting;
      ui.net.textContent = t;
      ui.net.className = 'net ' + c;
    }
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
    ui.start = el('button', { class: 'btn big primary', onclick: startRace }, '▶ Старт на състезанието');

    const header = el('header', { class: 'host-header' },
      el('h1', {}, '🦆 Патешко състезание'),
      el('div', { class: 'host-tools' },
        ui.net,
        el('button', { class: 'btn small', onclick: toggleFullscreen }, '⛶ Цял екран'),
      ),
    );

    const join = el('section', { class: 'join-box' },
      el('div', { class: 'join-text' },
        el('div', { class: 'join-label' }, 'Влезте от телефона/таблета:'),
        el('div', { class: 'join-url' }, url),
        el('div', { class: 'join-label' }, 'или отворете сайта и въведете код:'),
        el('div', { class: 'join-code' }, code),
      ),
      el('div', { class: 'qr', html: qrSvg }),
    );

    const footer = el('footer', { class: 'host-footer' },
      el('div', { class: 'start-row' }, ui.count, ui.start),
      el('div', { class: 'small-row' },
        el('button', { class: 'btn small', onclick: copyLink }, '📋 Копирай линка'),
        el('button', { class: 'btn small', onclick: addBot }, '➕ Тестово пате'),
        el('button', { class: 'btn small', onclick: newRoom }, '🆕 Нова стая'),
      ),
    );

    show(el('div', { class: 'host' }, header, join,
      el('h2', {}, 'Играчи'), ui.grid, footer));
    setNet(netState);
    renderPlayers();
  }

  function renderPlayers() {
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
          save();
          renderPlayers();
        },
      }, '✕'),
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
    try { localStorage.removeItem(HOST_KEY); } catch (e) { /* ignore */ }
    code = makeCode();
    restoredCode = false;
    if (peer) peer.destroy();
    save();
    renderLobby();
    createPeer();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  // ---------- Състезание ----------
  function startRace() {
    const racers = [...players.values()].filter((p) => p.ready && p.image);
    if (!racers.length) return;
    unlockAudio();
    phase = 'race';
    document.body.classList.add('racing');
    broadcast({ t: 'race' });
    const canvas = el('canvas', { class: 'race-canvas' });
    const stopBtn = el('button', { class: 'btn small race-stop', onclick: () => {
      if (!confirm('Да спра ли състезанието?')) return;
      race && race.destroy();
      race = null;
      broadcast({ t: 'lobby' });
      renderLobby();
    } }, '✕ Спри');
    show(el('div', { class: 'race-wrap' }, canvas, stopBtn));
    if (race) race.destroy();
    race = new Race(canvas, racers.map((p) => ({ id: p.id, name: p.name, image: p.image })), {
      onDuckEvent: (id, text) => send(players.get(id), { t: 'event', text }),
      onFinish: (ranking) => showResults(ranking),
    });
  }

  function showResults(ranking) {
    phase = 'results';
    lastRanking = ranking;
    const total = ranking.length;
    for (const r of ranking) send(players.get(r.id), { t: 'result', place: r.place, total });
    if (race) { race.destroy(); race = null; }
    document.body.classList.remove('racing');

    const podiumOrder = [ranking[1], ranking[0], ranking[2]].filter(Boolean);
    const podium = el('div', { class: 'podium' }, podiumOrder.map((r) =>
      el('div', { class: `step place-${r.place}` },
        el('div', { class: 'medal' }, medal(r.place)),
        el('img', { src: r.image, alt: r.name }),
        el('div', { class: 'pname' }, r.name),
        el('div', { class: 'block' }, String(r.place)),
      )));
    const rest = ranking.slice(3);
    const confetti = el('canvas', { class: 'confetti' });

    show(el('div', { class: 'results' }, confetti,
      el('h1', {}, `🏆 Победител: ${ranking[0]?.name || ''}!`),
      podium,
      rest.length ? el('ol', { class: 'rest', start: 4 }, rest.map((r) => el('li', {}, el('img', { src: r.image, alt: '' }), r.name))) : null,
      el('div', { class: 'result-buttons' },
        el('button', { class: 'btn big primary', onclick: startRace }, '🔁 Ново състезание'),
        el('button', { class: 'btn big', onclick: () => { broadcast({ t: 'lobby' }); lastRanking = null; renderLobby(); } }, '↩ Към лобито'),
      ),
    ));
    runConfetti(confetti);
  }

  window.addEventListener('beforeunload', (e) => {
    if (phase === 'race') { e.preventDefault(); e.returnValue = ''; }
  });

  renderLobby();
  createPeer();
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
