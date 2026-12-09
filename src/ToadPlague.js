// ==============================================================================
// TOAD PLAGUE — party mode (docs/DESIGN.md "Toad Plague").
//
// One random frog starts as a toad. A toad landing on a green frog stomps it as usual (stun, bugs
// coughed up); when the stun ends the victim is a toad too (a puffed green bounces the toad off
// instead, Combat's normal puff rule). Toads fling TOAD.flingMul farther, can't puff, and don't hurt
// each other. The round ends when one green frog is left, or at the buzzer. No cure.
//
// State lives on the frog states (st.toad, st.flingMul, st.infections, st.infectedAt, st.infectPend),
// so Combat, the bots, the fling maths and the snapshot all just read it. The host runs the rules;
// friends get the toad flags from the snapshot ('tp') and only draw the look.
//
// Look: a warty brown-green tint over the frog's own skin and eyelids, and glowing yellow eyes.
// The hat and the skin pattern stay. Fixed work only: materials are tinted in place, no per-frame cost.
// ==============================================================================

import * as THREE from 'three';

export const TOAD = {
  seconds: 180,        // round limit
  flingMul: 1.25,      // toads fling this much farther
  skin: '#7b7a35',     // the warty tint...
  skinMix: 0.55,       // ...and how strongly it's laid over the frog's own look
  eye: '#ffd21f',      // glowing eyes
  eyeGlow: 0.9,
  infectionCoins: 25,  // coins per infection you made
};
window.__toad = TOAD;

const _skin = new THREE.Color();

export class ToadPlague {
  constructor() {
    this.active = false;
    this.clock = 0;            // s of play since the round started
    this.zero = null;          // patient zero's view
    this.onInfect = null;      // (victim view, by state | null, patientZero) — host and friends both
    this.onGo = null;          // (patient zero's view) once play starts, for the announcement
    this._went = false;
    this._looks = new Map();   // frog state → [{ m, color, emissive }] to put back
    this._views = [];
  }

  static isToad(st) { return !!st?.toad; }

  /** Round start: everyone green, then a random frog is patient zero. */
  start(views, pickZero = true, rand = Math.random) {
    this.stop();
    this.active = true;
    this.clock = 0; this._went = false;
    this._views = views;
    for (const v of views) this._reset(v.state);
    if (!pickZero) return; // a friend's game: the host picks, and sends it
    this.zero = views[Math.floor(rand() * views.length)] ?? null;
    if (this.zero) this.infect(this.zero, null, true);
  }

  /** Back to a plain pond: every frog green, every look restored. */
  stop() {
    for (const v of this._views) this._reset(v.state);
    for (const [, rec] of this._looks) this._restore(rec);
    this._looks.clear();
    this.active = false; this.zero = null; this._views = [];
  }

  _reset(st) {
    st.toad = false; st.flingMul = 1; st.infectPend = false; st.infectBy = null;
    st.infections = 0; st.infectedAt = -1;
  }

  /** A toad's stomp landed on a green: it turns when the stun ends. (Combat's onStomp hook.) */
  mark(victim, by) {
    if (!this.active || !by?.toad || victim.toad || victim.infectPend) return;
    victim.infectPend = true; victim.infectBy = by;
  }

  infect(view, by, zero = false) {
    const st = view.state;
    if (st.toad) return;
    st.toad = true; st.flingMul = TOAD.flingMul; st.infectPend = false; st.infectBy = null;
    st.infectedAt = this.clock;
    if (by) by.infections = (by.infections ?? 0) + 1;
    this._look(view, true);
    this.onInfect?.(view, by, zero);
  }

  /** Per frame (host, after Combat.update): turn the stunned when their stun is over. */
  update(dt, views) {
    if (!this.active) return;
    if (!this._went) { this._went = true; if (this.zero) this.onGo?.(this.zero); }
    this.clock += dt;
    for (const v of views) {
      const s = v.state;
      if (s.infectPend && !(s.stunT > 0)) this.infect(v, s.infectBy);
    }
  }

  greens(views) { let n = 0; for (const v of views) if (!v.state.toad) n++; return n; }
  toads(views) { return views.length - this.greens(views); }

  /**
   * Friends' view: apply the host's toad flags ([bit 0 toad, rest = infections]) to a frog.
   * Same look and fling range as on the host; no rules run here.
   */
  applyNet(view, flags) {
    const st = view.state, toad = (flags & 1) === 1;
    st.infections = flags >> 1;
    if (toad && !st.toad) { st.toad = true; st.flingMul = TOAD.flingMul; this._look(view, true); this.onInfect?.(view, null, false); }
    else if (!toad && st.toad) { st.toad = false; st.flingMul = 1; this._look(view, false); }
  }
  static flags(st) { return (st.toad ? 1 : 0) | ((st.infections ?? 0) << 1); }

  /**
   * Final order for the results: greens first (the winners; all of them share if time ran out), then
   * toads by who held out longest. If nobody is green, the last frogs infected win, and patient zero
   * shares it (the plague took the whole pond). Returns { standings, winners }; ties on bugs.
   */
  standings(entries) {
    const st = e => e.self ?? e.state;
    const bugs = e => e.bugs ?? 0;
    const greens = entries.filter(e => !st(e).toad).sort((a, b) => bugs(b) - bugs(a));
    const toads = entries.filter(e => st(e).toad).sort((a, b) => st(b).infectedAt - st(a).infectedAt || bugs(b) - bugs(a));
    let winners;
    if (greens.length) winners = greens;
    else {
      const last = toads[0] ? st(toads[0]).infectedAt : 0;
      winners = toads.filter(e => st(e).infectedAt === last || st(e).infectedAt === 0);
    }
    return { standings: [...greens, ...toads], winners };
  }

  // ------------------------------------------------------------------ look
  _look(view, on) {
    const st = view.state;
    if (!on) { const rec = this._looks.get(st); if (rec) { this._restore(rec); this._looks.delete(st); } return; }
    if (this._looks.has(st)) return;
    const root = view.fc?.root;
    if (!root) return;
    const rec = [], seen = new Set();
    _skin.set(TOAD.skin);
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (!m || seen.has(m) || !m.color) continue;
        seen.add(m);
        if (m.name === 'Mat_Frog_Skin' || m.name === 'Mat_Frog_Eyelid') {
          rec.push({ m, color: m.color.clone(), emissive: null });
          m.color.lerp(_skin, TOAD.skinMix);
        } else if (m.name === 'Mat_Frog_Eye' && m.emissive) {
          rec.push({ m, color: null, emissive: m.emissive.clone() });
          m.emissive.set(TOAD.eye).multiplyScalar(TOAD.eyeGlow);
        }
      }
    });
    this._looks.set(st, rec);
  }

  _restore(rec) {
    for (const r of rec) { if (r.color) r.m.color.copy(r.color); if (r.emissive) r.m.emissive.copy(r.emissive); }
  }
}

/**
 * Narrator lines for the mode (text; recordings go in public/voice/doc3-<key>-1.mp3 and the keys into
 * voiceLines.js LINES). Until they're recorded Voices ignores them, so the mode is silent but works.
 * Same text as tools/doc-v3-lines.tsv.
 */
export const TOAD_LINES = {
  'call-toad': 'Toad Plague. One frog has a touch of something. By the end, rather a lot of them will.',
  't-zero': 'Patient zero. Notice how the others keep their distance.',
  't-infect': 'Another frog turns. Warts, mostly.',
  't-turned': 'Our frog has caught it. Warts and all.',
  't-last': 'One green frog remains. A remarkable constitution.',
};
