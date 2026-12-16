import { el, show, toast } from './ui.js';
import { startHost } from './host.js';
import { startPlayer } from './player.js';
import { extraParams } from './net.js';
import { makeColoredDuck } from './paint.js';

const params = new URLSearchParams(location.search);

function go(extra) {
  const p = extraParams();
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  history.replaceState(null, '', location.pathname + '?' + p.toString());
}

function landing() {
  const input = el('input', {
    class: 'input big-input code-input', type: 'text', inputmode: 'numeric', maxlength: 5,
    placeholder: 'Код', autocomplete: 'off', enterkeyhint: 'go',
  });
  const join = () => {
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 5) { toast('Кодът има 5 цифри'); input.focus(); return; }
    go({ room: code });
    startPlayer(code);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 5); });

  let duckImg = null;
  try { duckImg = el('img', { class: 'my-duck bob', src: makeColoredDuck().exportImage(), alt: '' }); } catch (e) { /* ignore */ }

  show(el('div', { class: 'screen center narrow' },
    duckImg,
    el('h1', {}, 'Патешко състезание'),
    el('p', { class: 'lead' }, 'Въведи кода, който виждаш на голямия екран:'),
    input,
    el('button', { class: 'btn big primary', onclick: join }, 'Влез →'),
    el('div', { class: 'divider' }),
    el('button', { class: 'btn small', onclick: () => { go({ host: '1' }); startHost(); } }, '👩‍🏫 Създай игра (за учителя)'),
  ));
}

const room = (params.get('room') || '').replace(/\D/g, '');
if (params.has('host')) startHost();
else if (room) startPlayer(room);
else landing();
