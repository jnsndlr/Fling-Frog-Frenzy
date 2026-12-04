// VOICE DIRECTOR — who gets to talk.
//  1. Documentarian (player-only play-by-play): top priority. Cuts rival barks. If the Announcer is
//     talking it waits up to 1 s for it to finish, otherwise the cue is skipped. One line at a time.
//  2. Arena Announcer (clock, rounds, events): over everything else; ducks to 50% under the Documentarian.
//  3. Rival barks: only while neither voice is talking (Barks asks `voices.busy()`).
import { playVoice, stopBark } from './Heartbeat.js';
import { DOC_TAKES, docFile, annFile } from './voiceLines.js';

const DOC_VOL = 1.0, ANN_VOL = 0.85, DUCK = 0.5;
const DOC_WAIT = 1.0;     // s the Documentarian waits for the Announcer before dropping a cue
const DOC_GAP = 12;       // s between ordinary Documentarian lines
const DOC_EVENT_GAP = 30; // s before the same ordinary event is narrated again
const AFTER = 0.4;        // s of quiet after a voice before rival barks resume
// Big moments: skip DOC_GAP / DOC_EVENT_GAP (still never talk over the Documentarian himself).
const MAJOR = new Set(['round', 'drown', 'burn', 'bass', 'hawk', 'sparkle', 'win', 'lose', 'eruption']);
const ANN_STALE = 3;      // s a queued announcer line may wait before it's pointless

const now = () => performance.now() / 1000;

export class Voices {
  constructor() {
    this.doc = null; this.ann = null;  // { source, gain, dur, end }
    this.quietAt = 0;                  // rival barks wait until this time
    this.docNext = 0;
    this.eventNext = new Map();
    this.bags = new Map();
    this.annQueue = [];                // [{ key, at }]
    this.docPending = null;            // { event, until }
    this.timers = [];
  }

  /** True while either voice is talking (or just finished): rival barks stay quiet. */
  busy() { return now() < this.quietAt; }

  /** Arena Announcer line. `cut` interrupts the current callout (countdown); otherwise it queues. */
  announce(key, { cut = false } = {}) {
    const t = now();
    if (this._live(this.ann)) {
      if (!cut) { this.annQueue.push({ key, at: t }); return; }
      try { this.ann.source.stop(); } catch { /* ended */ }
    }
    const v = playVoice(annFile(key), ANN_VOL * (this._live(this.doc) ? DUCK : 1));
    if (!v) return;
    stopBark();
    this.ann = { ...v, end: t + v.dur };
    this.quietAt = Math.max(this.quietAt, this.ann.end + AFTER);
  }

  /** Documentarian line about the player. Returns false if it was dropped. */
  narrate(event, { force = false } = {}) {
    const t = now();
    if (this._live(this.doc) || this.docPending) return false;
    const major = MAJOR.has(event);
    if (!force && !major && (t < this.docNext || t < (this.eventNext.get(event) ?? 0))) return false;
    if (this._live(this.ann)) {
      if (this.ann.end - t > DOC_WAIT) return false;
      this.docPending = { event, until: this.ann.end };
      return true;
    }
    return this._playDoc(event);
  }

  _playDoc(event) {
    const t = now();
    const v = playVoice(docFile(event, this._pick(event) + 1), DOC_VOL);
    if (!v) return false;
    stopBark();
    this.doc = { ...v, end: t + v.dur };
    this.docNext = this.doc.end + DOC_GAP;
    this.eventNext.set(event, t + DOC_EVENT_GAP);
    this.quietAt = Math.max(this.quietAt, this.doc.end + AFTER);
    if (this._live(this.ann)) this._duck(true);
    return true;
  }

  /** Run `fn` after `secs` (cleared on round reset). */
  later(secs, fn) { this.timers.push(setTimeout(fn, secs * 1000)); }

  /** Per frame: release a waiting Documentarian cue, play queued callouts, restore ducking. */
  update() {
    const t = now();
    if (this.docPending && !this._live(this.ann)) {
      const { event } = this.docPending; this.docPending = null;
      this._playDoc(event);
    }
    if (this.doc && t >= this.doc.end) { this.doc = null; this._duck(false); }
    if (this.ann && t >= this.ann.end) this.ann = null;
    if (!this.ann && this.annQueue.length && !this.docPending) {
      const q = this.annQueue.shift();
      if (t - q.at < ANN_STALE) this.announce(q.key);
    }
  }

  /** Stop everything (round reset / quit). */
  clear() {
    for (const v of [this.doc, this.ann]) try { v?.source.stop(); } catch { /* ended */ }
    this.timers.forEach(clearTimeout); this.timers = [];
    this.doc = this.ann = this.docPending = null; this.annQueue = [];
    this.quietAt = this.docNext = 0; this.eventNext.clear();
  }

  _live(v) { return !!v && now() < v.end; }

  _duck(on) {
    if (!this._live(this.ann)) return;
    const g = this.ann.gain.gain, c = this.ann.ctx;
    g.setTargetAtTime(ANN_VOL * (on ? DUCK : 1), c.currentTime, 0.08);
  }

  /** Shuffle bag per event: all takes once before repeats, never the same one twice running. */
  _pick(event) {
    let bag = this.bags.get(event);
    if (!bag?.length) {
      const last = bag?.last;
      bag = [...Array(DOC_TAKES).keys()].sort(() => Math.random() - 0.5);
      if (bag[bag.length - 1] === last) bag.reverse();
      this.bags.set(event, bag);
    }
    const i = bag.pop(); bag.last = i; return i;
  }
}
