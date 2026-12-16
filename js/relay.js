// Резервна връзка: когато директната WebRTC връзка не може да се отвори
// (училищни/служебни мрежи, мобилни данни, VPN), съобщенията минават през
// публичен MQTT брокер по защитен WebSocket. Съдържанието се шифрова с ключ,
// изведен от кода на стаята.

import { PREFIX } from './net.js';

const params = new URLSearchParams(location.search);
export const BROKERS = params.get('mqtt')
  ? [params.get('mqtt')]
  : ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

const TOPIC = 'pateshko-sastezanie-v1';
const topicHost = (code) => `${TOPIC}/${code}/host`;
const topicPlayer = (code, pid) => `${TOPIC}/${code}/p/${pid}`;
const rid = () => Math.random().toString(36).slice(2, 10);

let mqttLoading = null;
export function loadMqtt() {
  if (window.mqtt) return Promise.resolve(window.mqtt);
  if (!mqttLoading) {
    mqttLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/mqtt.min.js';
      s.onload = () => resolve(window.mqtt);
      s.onerror = () => { mqttLoading = null; reject(new Error('mqtt load failed')); };
      document.head.append(s);
    });
  }
  return mqttLoading;
}

// ---------- Шифроване ----------
const enc = new TextEncoder();
const dec = new TextDecoder();
const keys = new Map();
const canCrypt = () => !!(window.crypto && crypto.subtle);

function getKey(code) {
  if (!keys.has(code)) {
    keys.set(code, (async () => {
      const base = await crypto.subtle.importKey('raw', enc.encode(PREFIX + code), 'PBKDF2', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: enc.encode('pateshko-relay-v1'), iterations: 20000, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
      );
    })());
  }
  return keys.get(code);
}

async function seal(code, obj) {
  const plain = enc.encode(JSON.stringify(obj));
  if (!canCrypt()) {
    const out = new Uint8Array(plain.length + 1);
    out[0] = 0;
    out.set(plain, 1);
    return out;
  }
  const key = await getKey(code);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(1 + 12 + ct.length);
  out[0] = 1;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

async function unseal(code, payload) {
  const u = new Uint8Array(payload);
  if (u[0] === 0) return JSON.parse(dec.decode(u.slice(1)));
  if (u[0] !== 1 || !canCrypt()) throw new Error('bad payload');
  const key = await getKey(code);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(1, 13) }, key, u.slice(13));
  return JSON.parse(dec.decode(pt));
}

class Emitter {
  constructor() { this.handlers = {}; }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  emit(ev, arg) { for (const fn of this.handlers[ev] || []) { try { fn(arg); } catch (e) { console.error(e); } } }
}

// ---------- Учителят (host) ----------
// Връзка към едно дете през брокера. Има същия интерфейс като PeerJS
// DataConnection (on/send/close/open), за да не се променя логиката на играта.
class RelayConn extends Emitter {
  constructor(hub, pid, client) {
    super();
    this.hub = hub;
    this.pid = pid;
    this.client = client;
    this.open = false;
    this.lastSeen = Date.now();
    this.q = Promise.resolve();
    this.relay = true;
  }

  send(msg) {
    if (this.open) this.raw('msg', msg);
  }

  raw(k, d) {
    const { hub, pid } = this;
    this.q = this.q
      .then(() => seal(hub.code, { k, d }))
      .then((buf) => { if (this.client.connected) this.client.publish(topicPlayer(hub.code, pid), buf, { qos: k === 'msg' ? 1 : 0 }); })
      .catch((e) => console.warn('relay send', e));
  }

  close() {
    if (!this.open) return;
    this.raw('bye');
    this.drop();
  }

  drop() {
    if (!this.open) return;
    this.open = false;
    if (this.hub.conns.get(this.pid) === this) this.hub.conns.delete(this.pid);
    this.emit('close');
  }
}

export class RelayHost {
  constructor(code, onConnection, onStatus) {
    this.code = code;
    this.onConnection = onConnection;
    this.onStatus = onStatus || (() => {});
    this.conns = new Map();
    this.clients = [];
    this.dead = false;
  }

  async start() {
    let mqtt;
    try { mqtt = await loadMqtt(); } catch (e) { console.warn(e); this.onStatus(false); return; }
    if (this.dead) return;
    for (const url of BROKERS) {
      const c = mqtt.connect(url, {
        clientId: 'pateh_' + rid(), clean: true, reconnectPeriod: 4000, connectTimeout: 10000, keepalive: 30,
      });
      c.on('connect', () => {
        c.subscribe(topicHost(this.code), { qos: 1 });
        this.onStatus(this.connected);
      });
      c.on('close', () => this.onStatus(this.connected));
      c.on('error', (e) => console.warn('relay', url, e && e.message));
      c.on('message', (topic, payload) => {
        unseal(this.code, payload).then((env) => this.onEnvelope(c, env), () => {});
      });
      this.clients.push(c);
    }
    this.sweep = setInterval(() => {
      const now = Date.now();
      for (const rc of [...this.conns.values()]) if (now - rc.lastSeen > 20000) rc.drop();
    }, 5000);
  }

  get connected() {
    return this.clients.some((c) => c.connected);
  }

  onEnvelope(client, env) {
    if (this.dead || !env || typeof env.from !== 'string') return;
    const from = env.from.slice(0, 60);
    let rc = this.conns.get(from);
    if (env.k === 'bye') { if (rc) rc.drop(); return; }
    if (!rc) {
      rc = new RelayConn(this, from, client);
      this.conns.set(from, rc);
      this.onConnection(rc);
      rc.open = true;
      rc.emit('open');
    }
    rc.client = client;
    rc.lastSeen = Date.now();
    if (env.k === 'ping') {
      // "fresh" казва на детето, че учителят го вижда за първи път (напр. след
      // презареждане), за да изпрати пак името и рисунката си
      rc.raw('pong', rc.greeted ? null : { fresh: 1 });
      rc.greeted = true;
    }
    else if (env.k === 'msg') rc.emit('data', env.d);
  }

  destroy() {
    this.dead = true;
    clearInterval(this.sweep);
    for (const rc of [...this.conns.values()]) rc.close();
    setTimeout(() => { for (const c of this.clients) { try { c.end(true); } catch (e) { /* ignore */ } } }, 500);
  }
}

// ---------- Детето (player) ----------
// Събития: 'open' (учителят отговаря), 'close', 'data', 'status' (текст за детето)
export class RelayLink extends Emitter {
  constructor(code, pid) {
    super();
    this.code = code;
    this.pid = pid;
    this.open = false;
    this.client = null;
    this.brokerIndex = 0;
    this.lastHost = 0;
    this.q = Promise.resolve();
    this.dead = false;
  }

  async start() {
    try { this.mqtt = await loadMqtt(); } catch (e) {
      this.emit('status', 'Не мога да заредя резервната връзка. Опитвам пак…');
      setTimeout(() => { if (!this.dead) this.start(); }, 4000);
      return;
    }
    this.connectBroker();
    this.pinger = setInterval(() => this.tick(), 3000);
  }

  connectBroker() {
    if (this.dead) return;
    if (this.client) { try { this.client.end(true); } catch (e) { /* ignore */ } }
    const url = BROKERS[this.brokerIndex % BROKERS.length];
    const c = this.mqtt.connect(url, {
      clientId: 'patep_' + rid(), clean: true, reconnectPeriod: 3000, connectTimeout: 8000, keepalive: 30,
    });
    this.client = c;
    this.connectedAt = 0;
    this.startedAt = Date.now();
    c.on('connect', () => {
      if (c !== this.client) return;
      this.connectedAt = Date.now();
      c.subscribe(topicPlayer(this.code, this.pid), { qos: 1 }, () => this.raw('ping'));
    });
    c.on('error', (e) => console.warn('relay', url, e && e.message));
    c.on('message', (topic, payload) => {
      if (c !== this.client) return;
      unseal(this.code, payload).then((env) => this.onEnvelope(env), () => {});
    });
  }

  tick() {
    if (this.dead) return;
    const now = Date.now();
    const c = this.client;
    if (!c || !c.connected) {
      // брокерът не отговаря - пробваме следващия
      if (now - Math.max(this.startedAt, this.lastHost) > 12000) {
        this.brokerIndex++;
        this.connectBroker();
      }
      if (this.open) { this.open = false; this.emit('close'); }
      return;
    }
    this.raw('ping');
    if (this.open && now - this.lastHost > 15000) {
      this.open = false;
      this.emit('close');
    }
    if (!this.open && this.connectedAt && now - this.connectedAt > 8000 && now - this.lastHost > 8000) {
      this.emit('status', 'nohost');
    }
  }

  onEnvelope(env) {
    if (!env) return;
    this.lastHost = Date.now();
    if (!this.open && env.k !== 'bye') {
      this.open = true;
      this.emit('open');
    } else if (env.k === 'pong' && env.d && env.d.fresh) {
      this.emit('open');
    }
    if (env.k === 'msg') this.emit('data', env.d);
    else if (env.k === 'bye') {
      if (this.open) { this.open = false; this.emit('close'); }
    }
  }

  raw(k, d) {
    const c = this.client;
    this.q = this.q
      .then(() => seal(this.code, { from: this.pid, k, d }))
      .then((buf) => { if (c && c.connected) c.publish(topicHost(this.code), buf, { qos: k === 'msg' ? 1 : 0 }); })
      .catch((e) => console.warn('relay send', e));
  }

  send(msg) {
    if (!this.client || !this.client.connected) return false;
    this.raw('msg', msg);
    return true;
  }

  destroy() {
    this.dead = true;
    clearInterval(this.pinger);
    if (this.client) {
      const c = this.client;
      this.raw('bye');
      setTimeout(() => { try { c.end(true); } catch (e) { /* ignore */ } }, 300);
    }
  }
}
