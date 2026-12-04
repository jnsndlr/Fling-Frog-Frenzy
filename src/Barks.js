// Rival barks: short voiced one-liners (baked offline with ElevenLabs, shipped in public/barks/)
// plus a speech bubble over the speaker. Only one bark plays at a time; each rival has a cooldown.
import * as THREE from 'three';
import { playBark } from './Heartbeat.js';

export const BARK_LINES = {
  Brutus: {
    taunt: "This pond's MINE, tadpole!", stomp: 'SQUASHED!', stunned: 'Who DARES?!', drown: 'Glub — not fair!',
    puff: "Can't sink me!", haul: 'More muscle!', round: 'Bow to Brutus!', match: 'KING of the pond!',
  },
  Sly: {
    taunt: 'Psst… nice bugs. Shame if someone took ’em.', stomp: 'Thanks for the leftovers!', stunned: 'Ow… that was rude.',
    drown: 'I meant to do that…', puff: 'Ha, missed me.', haul: 'Finders keepers.', round: 'Slick as ever.', match: 'Too clever by half. Ha!',
  },
  Gulp: {
    taunt: 'Mmm, I can smell snacks from here.', stomp: 'Cough it up, cough it UP!', stunned: 'Hey! My lunch!', drown: 'Too… heavy…',
    puff: 'Big boy coming through!', haul: 'Burp. Oh, pardon me.', round: 'Mine, all mine!', match: "The whole pond's my pantry now!",
  },
};
// Chance an event barks at all (round/match always do).
const CHANCE = { taunt: 1, stomp: 0.8, stunned: 0.6, drown: 0.7, puff: 0.6, haul: 0.5, round: 1, match: 1 };
const COOLDOWN = 6;      // s between barks from the same rival
const GAP = 0.6;         // s of silence after any bark before the next
const TAUNT_EVERY = [14, 26]; // s range between idle taunts (one rival at a time)

export class Barks {
  constructor(camera) {
    this.camera = camera;
    this.busyUntil = 0;
    this.next = new Map(); // name -> time it may bark again
    this.tauntAt = now() + 8;
    this.layer = document.getElementById('barkLayer');
    this.bubble = null;
    this._v = new THREE.Vector3();
    // Screen rects the bubble must never cover, refreshed a few times a second (not every frame).
    this._avoidEls = [...document.querySelectorAll(AVOID_SELECTOR)];
    this._avoid = this._avoidEls.map(() => ({ l: 0, t: 0, r: 0, b: 0 }));
    this._avoidAt = 0;
  }

  _refreshAvoid() {
    for (let i = 0; i < this._avoidEls.length; i++) {
      const r = this._avoidEls[i].getBoundingClientRect(), a = this._avoid[i];
      a.l = r.left - AVOID_PAD; a.t = r.top - AVOID_PAD; a.r = r.right + AVOID_PAD; a.b = r.bottom + AVOID_PAD;
      if (r.width === 0 || r.height === 0) a.r = a.l; // hidden: empty rect, never overlaps
    }
  }

  /** True if a bubble (bottom-center at x,y, size w×h) touches any avoid rect. */
  _blocked(x, y, w, h) {
    const l = x - w / 2, r = x + w / 2, t = y - h - TAIL;
    for (const a of this._avoid) {
      if (a.r > a.l && r > a.l && l < a.r && y > a.t && t < a.b) return true;
    }
    return false;
  }

  /**
   * Place a bubble (bottom-center at x,y, size w×h) as close as possible to where it wants to be
   * without covering any avoid rect: candidate x/y come from the screen edges and every rect's edges.
   */
  _dodge(x, y, w, h) {
    this._x = x; this._y = y;
    if (!this._blocked(x, y, w, h)) return;
    const n = this._avoid.length, minX = w / 2 + 4, maxX = innerWidth - w / 2 - 4;
    const minY = h + TAIL + 4, maxY = innerHeight - 4;
    let best = Infinity;
    for (let i = -1; i < 2 * n + 2; i++) {
      const cx = i === -1 ? x : i === 2 * n ? minX : i === 2 * n + 1 ? maxX
        : (i & 1) ? this._avoid[i >> 1].r + w / 2 : this._avoid[i >> 1].l - w / 2;
      if (cx < minX || cx > maxX) continue;
      for (let k = -1; k < 2 * n + 2; k++) {
        const cy = k === -1 ? y : k === 2 * n ? minY : k === 2 * n + 1 ? maxY
          : (k & 1) ? this._avoid[k >> 1].b + h + TAIL : this._avoid[k >> 1].t;
        if (cy < minY || cy > maxY) continue;
        const d = Math.hypot(cx - x, cy - y);
        if (d >= best || this._blocked(cx, cy, w, h)) continue;
        best = d; this._x = cx; this._y = cy;
      }
    }
  }

  /** speaker: { name, pos: Vector3, tint, visible?: () => bool }. force skips chance and cooldown. */
  say(speaker, event, force = false) {
    const line = BARK_LINES[speaker.name]?.[event];
    if (!line) return false;
    const t = now();
    if (t < this.busyUntil && !force) return false;
    if (!force && (t < (this.next.get(speaker.name) ?? 0) || Math.random() > CHANCE[event])) return false;
    const dur = playBark(`barks/${speaker.name.toLowerCase()}-${event}.mp3`) || 1.6 + line.length * 0.03;
    this.busyUntil = t + dur + GAP;
    this.next.set(speaker.name, t + Math.max(COOLDOWN, dur + GAP));
    this._show(speaker, line, dur + 0.5);
    return true;
  }

  _show(speaker, text, secs) {
    this.bubble?.el.remove();
    const el = document.createElement('div');
    el.className = 'bark-bubble';
    el.style.setProperty('--tint', speaker.tint);
    el.innerHTML = `<b></b><span></span>`;
    el.firstChild.textContent = speaker.name;
    el.lastChild.textContent = text;
    this.layer.appendChild(el);
    this.bubble = { el, speaker, until: now() + secs };
  }

  /** Per frame: position the bubble and fire an occasional idle taunt from `speakers`. */
  update(speakers, frozen) {
    const t = now();
    if (!frozen && t > this.tauntAt) {
      this.tauntAt = t + TAUNT_EVERY[0] + Math.random() * (TAUNT_EVERY[1] - TAUNT_EVERY[0]);
      const ok = speakers.filter(s => !s.visible || s.visible());
      if (ok.length) this.say(ok[(Math.random() * ok.length) | 0], 'taunt');
    }
    const b = this.bubble;
    if (!b) return;
    if (t > b.until) { b.el.remove(); this.bubble = null; return; }
    const v = this._v.copy(b.speaker.pos); v.y += 1.1;
    v.project(this.camera);
    const on = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
    // Off screen: pin the bubble to the nearest edge so the line is still readable.
    const w = b.el.offsetWidth, h = b.el.offsetHeight;
    let x = THREE.MathUtils.clamp((v.x * 0.5 + 0.5) * innerWidth, w / 2 + 4, innerWidth - w / 2 - 4);
    let y = THREE.MathUtils.clamp((-v.y * 0.5 + 0.5) * innerHeight, h + TAIL + 4, innerHeight - 4);
    // Never cover other UI (timer, scoreboard, panels, touch buttons): slide the bubble clear of it.
    if (t > this._avoidAt) { this._avoidAt = t + 0.25; this._refreshAvoid(); }
    this._dodge(x, y, w, h);
    x = this._x; y = this._y;
    b.el.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-100%)`;
    b.el.classList.toggle('pinned', !on);
  }

  clear() { this.bubble?.el.remove(); this.bubble = null; this.busyUntil = 0; this.tauntAt = now() + 8; }
}

const AVOID_SELECTOR = '.round-timer, .bug-counter, .score-board, .hud, .touch-btns button';
const AVOID_PAD = 6;  // px gap kept between a bubble and other UI
const TAIL = 10;      // px the bubble's pointer tail hangs below its box

const now = () => performance.now() / 1000;
