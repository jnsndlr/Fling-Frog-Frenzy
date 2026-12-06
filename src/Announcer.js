import { getVolume } from './Heartbeat.js';
// ANNOUNCER — arena-style big-text calls with an optional spoken line.
// Reusable: announce('SPARKLEBUG!', 'Land on its pad to eat it', { say: 'Sparkle bug!' }).
let el = null, hideT = 0;

function ensureEl() {
  if (el) return el;
  el = document.createElement('div');
  el.className = 'announcer';
  el.innerHTML = '<span></span><small></small>';
  document.body.appendChild(el);
  return el;
}

/** Show `text` (+ optional `sub`) for `hold` s; `say` speaks a line, `rainbow` cycles the text colour. */
export function announce(text, sub = '', { hold = 2.2, say = null, rainbow = false } = {}) {
  const e = ensureEl();
  e.firstChild.textContent = text;
  e.lastChild.textContent = sub;
  e.classList.toggle('rainbow', rainbow);
  e.classList.remove('show');
  void e.offsetWidth; // restart the pop
  e.classList.add('show');
  clearTimeout(hideT);
  hideT = setTimeout(() => e.classList.remove('show'), hold * 1000);
  if (say) speak(say);
}

function speak(line) {
  const synth = window.speechSynthesis;
  if (!synth || window.__announcerMuted) return;
  try {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(line);
    u.rate = 0.95; u.pitch = 0.6; u.volume = 0.9 * getVolume('announcer'); // big arena voice
    synth.speak(u);
  } catch { /* speech is a nicety */ }
}

export function clearAnnouncer() { clearTimeout(hideT); el?.classList.remove('show'); }
