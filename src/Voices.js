// VOICE DIRECTOR (v3): one voice, the Documentarian, does everything. One line at a time.
//  - call(key):  information the player needs (round, clock, round over). Queues behind the current
//                line (dropped if it waited too long); `cut` interrupts (countdown).
//  - quip(key):  colour about the player. Dropped if he's talking; spaced out by QUIP_GAP / QUIP_KEY_GAP
//                unless `force`.
//  - Rival barks only while he's quiet (Barks asks `voices.busy()`).
import { playVoice, stopBark } from './Heartbeat.js';
import { LINES, lineFile } from './voiceLines.js';

const VOL = 1.0;
const QUIP_GAP = 6;      // s between ordinary quips
const QUIP_KEY_GAP = 20; // s before the same quip key again
const AFTER = 0.4;       // s of quiet after a line before rival barks resume
const STALE = 3;         // s a queued call may wait

const now = () => performance.now() / 1000;

export class Voices {
  constructor() {
    this.cur = null;      // { source, gain, dur, end, key }
    this.quietAt = 0;
    this.quipNext = 0;
    this.keyNext = new Map();
    this.bags = new Map();
    this.queue = [];      // [{ key, at, stale }]
    this.timers = [];
  }

  /** True while he's talking (or just finished): rival barks stay quiet. */
  busy() { return now() < this.quietAt; }
  talking() { return this._live(); }
  has(key) { return !!LINES[key]; }

  /** Information line. Queues behind the current line unless `cut`. */
  call(key, { cut = false, stale = STALE } = {}) {
    if (!LINES[key]) return false;
    if (this._live()) {
      if (!cut) { this.queue.push({ key, at: now(), stale }); return true; }
      this._stop();
    }
    return this._play(key);
  }

  /** Colour line. Returns false if dropped. */
  quip(key, { force = false } = {}) {
    if (!LINES[key]) return false;
    const t = now();
    if (this._live() || this.queue.length) return false;
    if (!force && (t < this.quipNext || t < (this.keyNext.get(key) ?? 0))) return false;
    if (!this._play(key)) return false;
    this.quipNext = this.cur.end + QUIP_GAP;
    this.keyNext.set(key, t + QUIP_KEY_GAP);
    return true;
  }

  /** Run `fn` after `secs` (cleared by clear()). */
  later(secs, fn) { this.timers.push(setTimeout(fn, secs * 1000)); }

  /** Per frame: play queued calls. */
  update() {
    const t = now();
    if (this.cur && t >= this.cur.end) this.cur = null;
    while (!this.cur && this.queue.length) {
      const q = this.queue.shift();
      if (t - q.at < q.stale) this._play(q.key);
    }
  }

  /** Stop everything (round reset / quit). */
  clear() {
    this._stop();
    this.timers.forEach(clearTimeout); this.timers = [];
    this.queue = [];
    this.quietAt = this.quipNext = 0; this.keyNext.clear();
  }

  _play(key) {
    const v = playVoice(lineFile(key, this._pick(key) + 1), VOL);
    if (!v) return false;
    stopBark();
    const t = now();
    this.cur = { ...v, end: t + v.dur, key };
    this.quietAt = Math.max(this.quietAt, this.cur.end + AFTER);
    return true;
  }

  _stop() { try { this.cur?.source.stop(); } catch { /* ended */ } this.cur = null; }

  _live() { return !!this.cur && now() < this.cur.end; }

  /** Shuffle bag per key: all takes once before repeats, never the same one twice running. */
  _pick(key) {
    const n = LINES[key];
    if (n === 1) return 0;
    let bag = this.bags.get(key);
    if (!bag?.length) {
      const last = bag?.last;
      bag = [...Array(n).keys()].sort(() => Math.random() - 0.5);
      if (bag[bag.length - 1] === last) bag.reverse();
      this.bags.set(key, bag);
    }
    const i = bag.pop(); bag.last = i; return i;
  }
}
