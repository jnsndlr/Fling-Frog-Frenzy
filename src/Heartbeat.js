import { BARK_FILES } from './barkLines.js';
import { VOICE_FILES } from './voiceLines.js';
// The bass's rising bubble warning and sampled effects share one Web Audio context.

let ctx = null;
function context() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC(); // Starts suspended until a user gesture; decoding still works.
    for (const k of Object.keys(buses)) {
      buses[k] = ctx.createGain();
      buses[k].gain.value = volumes[k];
      buses[k].connect(ctx.destination);
    }
  }
  return ctx;
}

// --- Volume buses (Settings > Audio): every sound routes through one of these.
const VOL_KEY = 'fff-volumes';
const volumes = { music: 0.3, announcer: 1, enemies: 1, sfx: 0.5 };
try { Object.assign(volumes, JSON.parse(localStorage.getItem(VOL_KEY)) || {}); } catch { /* defaults */ }
const buses = { announcer: null, enemies: null, sfx: null };
const MUSIC_BASE = 0.55;
export function getVolume(kind) { return volumes[kind]; }
export function setVolume(kind, v) {
  volumes[kind] = Math.max(0, Math.min(1, v));
  try { localStorage.setItem(VOL_KEY, JSON.stringify(volumes)); } catch { /* private mode */ }
  if (buses[kind]) buses[kind].gain.value = volumes[kind];
  if (kind === 'music' && music) music.volume = MUSIC_BASE * volumes.music;
}
function bus(kind) { return buses[kind] || ctx.destination; }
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

const EFFECTS = ['frogsplat.mp3', 'hawk-screech.mp3', 'swish2.mp3', 'splash.mp3', 'fish-splash.mp3', 'round-chime.mp3', 'slot-spin.mp3', 'audio/reeds.m4a', ...BARK_FILES, ...VOICE_FILES];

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

function playSample(file, offset = 0, playbackRate = 1, volume = 1, kind = 'sfx', delay = 0) {
  const buffer = samples.get(file);
  if (!buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = playbackRate;
  if (volume === 1) {
    source.connect(bus(kind));
  } else {
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(bus(kind));
  }
  source.start(delay ? ctx.currentTime + delay : 0, offset);
  return source;
}

/** Rival voice line; returns its duration in seconds (0 if not loaded or audio is unavailable). */
export function playBark(file, volume = 0.9) {
  if (!ctx || ctx.state !== 'running') return 0;
  const buffer = samples.get(file);
  if (!buffer) return 0;
  barkSource = playSample(file, 0, 1, volume, 'enemies');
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
  source.connect(gain).connect(bus('announcer'));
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
  g.connect(bus('sfx'));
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

// Round music: each round has two tracks; a round starts on one at random and alternates
// between its pair until the next round (or the round number changes) swaps the set.
const ROUND_TRACKS = {
  1: ['audio/music/round1-1.mp3', 'audio/music/round1-2.mp3'],
  2: ['audio/music/round2-1.mp3', 'audio/music/round2-2.mp3'],
  3: ['audio/music/round3-1.mp3', 'audio/music/round3-2.mp3'],
};
let music = null, musicTracks = ROUND_TRACKS[1], lastTrack = -1;
function playTrack(i) {
  lastTrack = i;
  music.src = new URL('../' + musicTracks[i], import.meta.url).href;
  music.play().catch(() => {});
}
function nextRoundTrack() { playTrack((lastTrack + 1) % musicTracks.length); }
/** Start the background music for round `round` (1..3; later rounds use round 3's). */
export function startRoundMusic(round) {
  if (!music) {
    music = new Audio();
    music.volume = MUSIC_BASE * volumes.music;
    music.addEventListener('ended', nextRoundTrack);
  }
  musicTracks = ROUND_TRACKS[Math.max(1, Math.min(3, round | 0))];
  playTrack(Math.floor(Math.random() * musicTracks.length));
}

// Eating a bug: a wet "gulp" (pitch-dropping sine) plus a bright pickup blip that climbs
// with quick back-to-back catches (`streak` 0, 1, 2...).
export function eatGulp(streak = 0) {
  const c = ctx;
  if (!c || c.state !== 'running') return;
  const t = c.currentTime;
  const tone = (type, f0, f1, at, dur, vol) => {
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    g.connect(bus('sfx'));
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    o.frequency.exponentialRampToValueAtTime(f1, at + dur * 0.8);
    o.connect(g);
    o.start(at);
    o.stop(at + dur + 0.02);
  };
  tone('sine', 320, 120, t, 0.13, 0.32);           // gulp
  const p = Math.pow(2, Math.min(streak, 8) / 12);   // climb a semitone per streak step
  tone('triangle', 880 * p, 1320 * p, t + 0.05, 0.11, 0.16); // blip
  tone('sine', 1760 * p, 1760 * p, t + 0.09, 0.09, 0.07);    // sparkle
}

// --- Slot machine (SlotUI.js): synthesised so there's nothing to load. ---
function slotTone(type, f0, f1, at, dur, vol) {
  const c = ctx, g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(bus('sfx'));
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  o.frequency.exponentialRampToValueAtTime(f1, at + dur * 0.9);
  o.connect(g);
  o.start(at);
  o.stop(at + dur + 0.02);
}
const slotReady = () => ctx && ctx.state === 'running';
/** A reel face ticking past the window. */
export function slotTick() { if (slotReady()) slotTone('square', 1900, 1500, ctx.currentTime, 0.025, 0.04); }
/** A reel slamming to a stop. */
export function slotClunk() {
  if (!slotReady()) return;
  const t = ctx.currentTime;
  slotTone('sine', 150, 55, t, 0.22, 0.5);
  slotTone('square', 420, 180, t, 0.06, 0.09);
}
/** The lever pull. */
/** The reels' rattle, `delay` seconds from now (as they let go). */
export function slotSpin(delay = 0) {
  stopSlotSpin();
  if (slotReady()) spinSource = playSample('slot-spin.mp3', 0, 1, 1, 'sfx', delay);
}
let spinSource = null;
export function stopSlotSpin() { try { spinSource?.stop(); } catch { /* already ended */ } spinSource = null; }
export function slotLever() { if (slotReady()) slotTone('sawtooth', 90, 240, ctx.currentTime, 0.28, 0.12); }
/** Result fanfare, brighter for rarer results (0 common, 1 spicy, 2 nasty). */
export function slotWin(level = 0) {
  if (!slotReady()) return;
  const t = ctx.currentTime, notes = [523, 659, 784, 1047, 1319].slice(0, 3 + level);
  notes.forEach((f, i) => slotTone('triangle', f, f, t + i * 0.09, 0.22, 0.16));
}
/** Achievement unlocked: a bright three-note chime and a sparkle on top. */
export function achievementChime() {
  if (!slotReady()) return;
  const t = ctx.currentTime;
  [784, 988, 1319].forEach((f, i) => slotTone('triangle', f, f, t + i * 0.11, 0.5, 0.16));
  for (let i = 0; i < 6; i++) { const f = 2600 + i * 260; slotTone('sine', f, f * 1.02, t + 0.33 + i * 0.045, 0.12, 0.04); }
}
/** Named combo: a two-octave run up, a held major chord, and a shower of coin pings. */
export function slotJackpot() {
  if (!slotReady()) return;
  const t = ctx.currentTime;
  [523, 659, 784, 1047, 1319, 1568, 2093].forEach((f, i) => slotTone('square', f, f, t + i * 0.06, 0.12, 0.07));
  const hold = t + 0.45;
  for (const f of [523, 659, 784, 1047]) slotTone('triangle', f, f * 1.003, hold, 1.1, 0.12);
  for (let i = 0; i < 16; i++) { // coins spilling into the tray
    const f = 2400 + Math.random() * 1800, at = hold + 0.15 + i * 0.07 + Math.random() * 0.03;
    slotTone('sine', f, f * 0.98, at, 0.09, 0.05);
  }
}

// --- Thunderstorm (Storm.js): synthesised noise, nothing to load. ---
let _noise = null;
function noiseBuf() {
  if (_noise) return _noise;
  const c = ctx, n = c.sampleRate * 2;
  _noise = c.createBuffer(1, n, c.sampleRate);
  const d = _noise.getChannelData(0);
  let b = 0;
  for (let i = 0; i < n; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = b * 6; } // brown-ish
  return _noise;
}
function noiseBurst(at, dur, vol, freq, q = 0.7, attack = 0.01, kind = 'sfx') {
  const c = ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noiseBuf();
  f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f); f.connect(g); g.connect(bus(kind));
  src.start(at, Math.random()); src.stop(at + dur + 0.05);
  return src;
}
/** Electric build-up on the pad lightning is about to hit (`dur` s, rising). */
export function zapCrackle(dur = 2) {
  if (!slotReady()) return;
  const t = ctx.currentTime;
  for (let i = 0; i < 14; i++) {
    const at = t + dur * Math.pow(i / 14, 0.6); // crackles bunch up toward the strike
    slotTone('square', 2400 + Math.random() * 1800, 600, at, 0.03, 0.03 + 0.05 * i / 14);
  }
}
/** The strike: a sharp crack, then a long rolling rumble. */
export function thunderClap() {
  if (!slotReady()) return;
  const t = ctx.currentTime;
  noiseBurst(t, 0.25, 0.9, 6000, 0.5, 0.002);
  noiseBurst(t + 0.05, 2.6, 0.8, 220, 1, 0.08);
  noiseBurst(t + 0.4, 2.2, 0.45, 120, 1, 0.3);
}
/** Frozen Pond: a fish bursts up through the ice (a hard crack, then falling chunks). */
export function iceCrack() {
  if (!slotReady()) return;
  const t = ctx.currentTime;
  noiseBurst(t, 0.12, 0.9, 5200, 1, 0.002);
  noiseBurst(t + 0.03, 0.5, 0.6, 900, 1, 0.005);
  for (let i = 0; i < 6; i++) noiseBurst(t + 0.3 + i * 0.09 + Math.random() * 0.05, 0.07, 0.25, 3000 + Math.random() * 3000, 3, 0.002);
}
/** Far-off thunder between strikes. */
export function thunderRumble() { if (slotReady()) noiseBurst(ctx.currentTime, 3, 0.25, 140, 1, 0.6); }
let _rain = null;
/** Steady rain hiss while a storm is on. */
export function rainLoop(on) {
  if (!on) { if (_rain) { try { _rain.src.stop(); } catch { /* ended */ } _rain = null; } return; }
  if (_rain || !slotReady()) return;
  const c = ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; // white: rain is hiss
  src.buffer = buf; src.loop = true;
  f.type = 'bandpass'; f.frequency.value = 2500; f.Q.value = 0.4;
  g.gain.value = 0.06;
  src.connect(f); f.connect(g); g.connect(bus('sfx'));
  src.start();
  _rain = { src };
}
