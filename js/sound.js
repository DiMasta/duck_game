// Прости звуци, генерирани с WebAudio (без файлове).

let ac = null;
export let muted = false;

export function unlockAudio() {
  try {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
  } catch (e) { /* няма звук */ }
}

export function setMuted(m) { muted = m; }

function tone(freq, dur, { type = 'sine', vol = 0.18, when = 0, slide = null } = {}) {
  if (!ac || muted) return;
  const t0 = ac.currentTime + when;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ac.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

function quackOnce(when) {
  if (!ac || muted) return;
  const t0 = ac.currentTime + when;
  const o = ac.createOscillator();
  const f = ac.createBiquadFilter();
  const g = ac.createGain();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(520, t0);
  o.frequency.exponentialRampToValueAtTime(260, t0 + 0.18);
  f.type = 'bandpass';
  f.frequency.value = 1100;
  f.Q.value = 3;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
  o.connect(f).connect(g).connect(ac.destination);
  o.start(t0);
  o.stop(t0 + 0.25);
}

// Гръмотевица: шум през нискочестотен филтър
function rumble(vol = 0.35, dur = 1.3) {
  if (!ac || muted) return;
  const t0 = ac.currentTime;
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { last = last * 0.96 + (Math.random() * 2 - 1) * 0.04; data[i] = last * 6; }
  const src = ac.createBufferSource();
  src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(900, t0);
  f.frequency.exponentialRampToValueAtTime(120, t0 + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(ac.destination);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
}

export const sfx = {
  beep() { tone(660, 0.18, { type: 'square', vol: 0.12 }); },
  go() { tone(990, 0.5, { type: 'square', vol: 0.12 }); },
  event() {
    tone(500, 0.12, { type: 'triangle', vol: 0.2 });
    tone(800, 0.18, { type: 'triangle', vol: 0.2, when: 0.1 });
  },
  boing() { tone(220, 0.35, { type: 'sine', vol: 0.25, slide: 660 }); },
  finish() { tone(880, 0.15, { type: 'triangle', vol: 0.18 }); },
  quack() { quackOnce(0); quackOnce(0.26); },
  thump() { tone(140, 0.18, { type: 'square', vol: 0.18, slide: 60 }); },
  crash() {
    [400, 320, 250, 190, 150].forEach((f, i) => tone(f, 0.12, { type: 'sawtooth', vol: 0.12, when: i * 0.05, slide: f * 0.5 }));
  },
  thunder() { rumble(); },
  mega() {
    tone(200, 0.7, { type: 'sawtooth', vol: 0.1, slide: 1600 });
    [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.18, { type: 'square', vol: 0.09, when: 0.6 + i * 0.09 }));
  },
  pop() { tone(880, 0.07, { type: 'triangle', vol: 0.12, slide: 1400 }); },
  drumroll() {
    if (!ac || muted) return;
    for (let i = 0; i < 28; i++) tone(110 + (i % 2) * 8, 0.09, { type: 'triangle', vol: 0.06 + i * 0.005, when: i * 0.11 });
    tone(523, 0.5, { type: 'square', vol: 0.12, when: 3.2 });
    tone(784, 0.7, { type: 'square', vol: 0.12, when: 3.4 });
  },
  fanfare() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => tone(n, i === 3 ? 0.6 : 0.16, { type: 'square', vol: 0.1, when: i * 0.15 }));
  },
};
