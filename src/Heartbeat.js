import { BARK_FILES } from './barkLines.js';
import { VOICE_FILES } from './voiceLines.js';
// The bass's rising bubble warning and sampled effects share one Web Audio context.

let ctx = null;
function context() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC(); // Starts suspended until a user gesture; decoding still works.
  }
  return ctx;
}
function audio() {
  const c = context();
  if (c && c.state === 'suspended') c.resume();
  return c;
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

const EFFECTS = ['frogsplat.mp3', 'hawk-screech.mp3', 'swish2.mp3', 'splash.mp3', 'fish-splash.mp3', 'round-chime.mp3', 'audio/reeds.m4a', ...BARK_FILES, ...VOICE_FILES];

/** Fetch and decode the short effects at startup, so the first play never stalls a frame. */
export async function preloadAudio() {
  const c = context();
  if (c) await Promise.all(EFFECTS.map(file => loadSample(c, file)));
}

/** Unlock audio on the first player input (and load anything the preload missed). */
export async function unlockAudio() {
  const c = audio();
  if (c) await Promise.all(EFFECTS.map(file => loadSample(c, file)));
}

function playSample(file, offset = 0, playbackRate = 1, volume = 1) {
  const buffer = samples.get(file);
  if (!buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = playbackRate;
  if (volume === 1) {
    source.connect(ctx.destination);
  } else {
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(ctx.destination);
  }
  source.start(0, offset);
  return source;
}

/** Rival voice line; returns its duration in seconds (0 if not loaded or audio is unavailable). */
export function playBark(file, volume = 0.9) {
  if (!ctx || ctx.state !== 'running') return 0;
  const buffer = samples.get(file);
  if (!buffer) return 0;
  barkSource = playSample(file, 0, 1, volume);
  return buffer.duration;
}
let barkSource = null;
/** Cut the rival bark that's playing (the Documentarian / Announcer talk over nobody). */
export function stopBark() { try { barkSource?.stop(); } catch { /* already ended */ } barkSource = null; }

/** Narrator / announcer clip through its own gain (for ducking). Returns { source, gain, dur } or null. */
export function playVoice(file, volume = 1) {
  if (!ctx || ctx.state !== 'running') return null;
  const buffer = samples.get(file);
  if (!buffer) return null;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  source.connect(gain).connect(ctx.destination);
  source.start();
  return { source, gain, dur: buffer.duration, ctx };
}

export function landingSplat() { playSample('frogsplat.mp3', 0, 1, 0.35); }
export function hawkScreech() { playSample('hawk-screech.mp3', 0.05); } // Skip leading silence.
export function launchSwish(power) { playSample('swish2.mp3', 0.048, 1 + 0.12 * power); }
export function waterSplash() { playSample('splash.mp3'); }
export function fishSplash() { playSample('fish-splash.mp3'); }
export function roundChime() { playSample('round-chime.mp3'); }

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

// Reed swish: only one at a time, so flying through a whole stand doesn't stack them.
let reedSource = null;
export function reedSwish() {
  if (reedSource || !ctx || ctx.state !== 'running') return;
  const src = playSample('audio/reeds.m4a', 0, 0.92 + Math.random() * 0.16, 0.7);
  if (!src) return;
  reedSource = src;
  src.onended = () => { if (reedSource === src) reedSource = null; };
}

// Lava music: once the lava breaks out, play the tracks in random order (no immediate repeats).
const LAVA_TRACKS = ['audio/lava1.m4a', 'audio/lava2.m4a', 'audio/lava3.m4a'];
let music = null, lastTrack = -1;
function nextLavaTrack() {
  let i;
  do i = Math.floor(Math.random() * LAVA_TRACKS.length); while (LAVA_TRACKS.length > 1 && i === lastTrack);
  lastTrack = i;
  music.src = new URL('../' + LAVA_TRACKS[i], import.meta.url).href;
  music.play().catch(() => {});
}
export function startLavaMusic() {
  if (music && !music.paused) return;
  if (!music) {
    music = new Audio();
    music.volume = 0.55;
    music.addEventListener('ended', nextLavaTrack);
  }
  nextLavaTrack();
}
export function stopLavaMusic() {
  if (!music) return;
  music.pause();
  music.removeAttribute('src');
  music.load();
}
