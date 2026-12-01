// HEARTBEAT — the bass's audio warning (Fling-Frog-style rising bubble pops that speed up),
// plus a deep boom for the strike itself. Shares its Web Audio context with the landing splat.

let ctx = null;
function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

let splatBuffer = null;
let splatLoading = false;

/** Unlock audio and prepare the landing sample on the first player input. */
export async function unlockAudio() {
  const c = audio();
  if (!c || splatBuffer || splatLoading) return;
  splatLoading = true;
  try {
    const response = await fetch(new URL('../frogsplat.mp3', import.meta.url));
    if (!response.ok) throw new Error(response.statusText);
    splatBuffer = await c.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    console.warn('Could not load landing splat', error);
  } finally {
    splatLoading = false;
  }
}

export function landingSplat() {
  if (!splatBuffer) return;
  const source = ctx.createBufferSource();
  source.buffer = splatBuffer;
  source.connect(ctx.destination);
  source.start();
}

function thump(at, gain, freq = 62, len = 0.16) {
  const c = ctx;
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(freq * 0.55, at + len);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + len + 0.02);
}

let pending = [];

// Ported from Fling-Frog's AudioManager.playFishBubbles / _playBubble: a soft sine "bloop"
// gliding up in pitch, played in pairs that quicken and brighten as the fish rises.
function bubble(at, from, to, vol) {
  const c = ctx, dur = 0.14;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.018);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(c.destination);
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur * 0.72);
  o.connect(g);
  o.start(at);
  o.stop(at + dur + 0.01);
}
function bubblePair(at, rise) {
  const p = Math.max(0, Math.min(1, rise));
  const vol = 0.22 + p * 0.06;
  bubble(at, 105 + p * 45, 205 + p * 75, vol);
  bubble(at + 0.18 - p * 0.05, 82 + p * 38, 165 + p * 65, vol * 0.88);
}

/** Fish-rising warning over `seconds`: bubble pairs that come faster and higher. */
export function heartbeat(seconds = 0.5) {
  const c = audio();
  if (!c) return;
  stopHeartbeat();
  // Pair start times squeeze together toward the strike.
  for (const f of [0, 0.36, 0.64, 0.86]) {
    const id = setTimeout(() => bubblePair(ctx.currentTime, f), f * seconds * 1000);
    pending.push(id);
  }
}

export function stopHeartbeat() { pending.forEach(clearTimeout); pending = []; }

/** Deep boom + crack for the strike. */
export function strikeBoom() {
  const c = audio();
  if (!c) return;
  stopHeartbeat();
  const at = c.currentTime;
  thump(at, 0.9, 48, 0.45);
  // Short noise burst = water crack.
  const n = c.createBuffer(1, c.sampleRate * 0.25, c.sampleRate), d = n.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  const src = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 1800;
  g.gain.value = 0.5;
  src.buffer = n;
  src.connect(f).connect(g).connect(c.destination);
  src.start(at);
}
