// The bass's rising bubble warning and sampled effects share one Web Audio context.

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

const samples = new Map();

async function loadSample(c, file) {
  if (samples.has(file)) return;
  samples.set(file, null); // Loading; another input can arrive before decoding finishes.
  try {
    const response = await fetch(new URL('../' + file, import.meta.url));
    if (!response.ok) throw new Error(response.statusText);
    samples.set(file, await c.decodeAudioData(await response.arrayBuffer()));
  } catch (error) {
    samples.delete(file);
    console.warn('Could not load ' + file, error);
  }
}

/** Unlock audio and preload the short effects on the first player input. */
export async function unlockAudio() {
  const c = audio();
  const files = ['frogsplat.mp3', 'hawk-screech.mp3', 'swish2.mp3', 'splash.mp3', 'fish-splash.mp3'];
  if (c) await Promise.all(files.map(file => loadSample(c, file)));
}

function playSample(file, offset = 0, playbackRate = 1) {
  const buffer = samples.get(file);
  if (!buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = playbackRate;
  source.connect(ctx.destination);
  source.start(0, offset);
}

export function landingSplat() { playSample('frogsplat.mp3'); }
export function hawkScreech() { playSample('hawk-screech.mp3', 0.05); } // Skip leading silence.
export function launchSwish(power) { playSample('swish2.mp3', 0.048, 1 + 0.12 * power); }
export function waterSplash() { playSample('splash.mp3'); }
export function fishSplash() { playSample('fish-splash.mp3'); }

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
